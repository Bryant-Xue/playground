import { useEffect, useState } from 'react';
import {
  AI_DIFFICULTY_LABELS,
  AI_PERSONALITY_LABELS,
  type AiDifficulty,
  type AiPersonality,
  type DeckSpec,
  type SavedDeckRecord,
} from '@gitcg/shared';
import type { CatalogIndex } from '../hooks/useCatalog';
import type { PveMetaPayload } from '../hooks/usePveProgress';
import { ElementBadge } from './CardArtwork';

export function PvePracticeView({
  meta,
  loading,
  catalog,
  savedDecks,
  selectedDeckId,
  onSelectDeckId,
  nickname,
  onNicknameChange,
  connected,
  starting,
  onStartPractice,
  onGoBuilder,
}: {
  meta: PveMetaPayload | null;
  loading: boolean;
  catalog: CatalogIndex;
  savedDecks: SavedDeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  nickname: string;
  onNicknameChange: (v: string) => void;
  connected: boolean;
  starting: boolean;
  onStartPractice: (opts: {
    enemyDeckId?: string;
    enemyDeck?: DeckSpec;
    enemyName?: string;
    difficulty: AiDifficulty;
    personality: AiPersonality;
  }) => Promise<void>;
  onGoBuilder: () => void;
}) {
  const presets = meta?.practicePresets ?? [];
  const [enemyChoice, setEnemyChoice] = useState<string>('');
  const [difficulty, setDifficulty] = useState<AiDifficulty>('normal');
  const [personality, setPersonality] = useState<AiPersonality>('reaction');

  useEffect(() => {
    if (!enemyChoice && presets.length > 0) {
      setEnemyChoice(`preset:${presets[0]!.id}`);
      setPersonality(presets[0]!.recommendedPersonality);
    }
  }, [enemyChoice, presets]);

  if (loading || !meta) {
    return <div className="py-12 text-center text-sm text-white/70">正在加载自由练习模式配置…</div>;
  }

  const activePlayerDeck = savedDecks.find((d) => d.id === selectedDeckId) ?? savedDecks[0];

  const handleLaunch = async () => {
    if (enemyChoice.startsWith('saved:')) {
      const id = enemyChoice.slice('saved:'.length);
      const found = savedDecks.find((d) => d.id === id);
      if (found) {
        await onStartPractice({
          enemyDeckId: found.id,
          enemyDeck: found.deck,
          enemyName: `练习 AI · ${found.name}`,
          difficulty,
          personality,
        });
        return;
      }
    }
    const presetId = enemyChoice.startsWith('preset:') ? enemyChoice.slice('preset:'.length) : presets[0]?.id;
    const preset = presets.find((p) => p.id === presetId) ?? presets[0];
    await onStartPractice({
      enemyDeckId: preset?.id,
      enemyName: preset?.name,
      difficulty,
      personality,
    });
  };

  return (
    <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-[1.2fr_1fr]">
      <section className="space-y-4 rounded-3xl border border-[#e2b85c]/30 bg-black/55 p-5 shadow-2xl backdrop-blur-md sm:p-6">
        <div>
          <h2 className="text-xl font-black text-[#f6dc9a]">自由练习 · AI 切磋沙盒</h2>
          <p className="mt-1 text-xs text-white/65">
            自由配置己方与敌方合法牌组、AI 难度与战术风格，不限次数测试卡组与连招，对局中会实时展示 AI 公开行动战术说明。
          </p>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-white/75">你的昵称</label>
          <input
            value={nickname}
            onChange={(e) => onNicknameChange(e.target.value)}
            placeholder="输入昵称（1–12 字）"
            className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none focus:border-[#f6dc9a]"
          />
        </div>

        <div>
          <label className="mb-1 flex items-center justify-between text-xs font-semibold text-white/75">
            <span>己方出战牌组</span>
            <button type="button" onClick={onGoBuilder} className="text-[#f6dc9a] hover:underline">
              前往牌组构筑 →
            </button>
          </label>
          <select
            aria-label="选择练习己方牌组"
            value={activePlayerDeck?.id ?? ''}
            onChange={(e) => onSelectDeckId(e.target.value)}
            className="w-full rounded-xl border border-white/15 bg-[#121826] px-3 py-2.5 text-xs"
          >
            {savedDecks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.deck.characters.length}角色 / {d.deck.cards.length}张)
              </option>
            ))}
          </select>
          {activePlayerDeck && (
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
              {activePlayerDeck.deck.characters.map((cid) => {
                const ch = catalog.charMap.get(cid);
                return (
                  <span key={cid} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5">
                    {ch && <ElementBadge code={ch.element} size={12} />}
                    <span>{catalog.getName(cid)}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-white/75">敌方 AI 牌组（关卡预设 / 自定义保存牌组）</label>
          <select
            aria-label="选择练习敌方牌组"
            value={enemyChoice}
            onChange={(e) => {
              const v = e.target.value;
              setEnemyChoice(v);
              if (v.startsWith('preset:')) {
                const pid = v.slice('preset:'.length);
                const found = presets.find((p) => p.id === pid);
                if (found) setPersonality(found.recommendedPersonality);
              }
            }}
            className="w-full rounded-xl border border-white/15 bg-[#121826] px-3 py-2.5 text-xs"
          >
            <optgroup label="闯关标准阵容">
              {presets.map((p) => (
                <option key={p.id} value={`preset:${p.id}`}>
                  {p.name} · [{p.characterNames.join(' / ')}]
                </option>
              ))}
            </optgroup>
            <optgroup label="我方已保存 / 预设牌组镜像测试">
              {savedDecks.map((d) => (
                <option key={d.id} value={`saved:${d.id}`}>
                  {d.name} ({d.deck.characters.map((cid) => catalog.getName(cid)).join(' / ')})
                </option>
              ))}
            </optgroup>
          </select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-white/75">AI 难度</label>
            <select
              aria-label="选择练习AI难度"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as AiDifficulty)}
              className="w-full rounded-xl border border-white/15 bg-[#121826] px-3 py-2 text-xs"
            >
              {(Object.keys(AI_DIFFICULTY_LABELS) as AiDifficulty[]).map((k) => (
                <option key={k} value={k}>
                  {AI_DIFFICULTY_LABELS[k].label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-white/55">{AI_DIFFICULTY_LABELS[difficulty].desc}</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-white/75">AI 战术性格</label>
            <select
              aria-label="选择练习AI战术性格"
              value={personality}
              onChange={(e) => setPersonality(e.target.value as AiPersonality)}
              className="w-full rounded-xl border border-white/15 bg-[#121826] px-3 py-2 text-xs"
            >
              {(Object.keys(AI_PERSONALITY_LABELS) as AiPersonality[]).map((k) => (
                <option key={k} value={k}>
                  {AI_PERSONALITY_LABELS[k].label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-white/55">{AI_PERSONALITY_LABELS[personality].desc}</p>
          </div>
        </div>

        <button
          type="button"
          disabled={!connected || starting}
          onClick={() => void handleLaunch()}
          className="w-full rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] py-3 text-sm font-black text-[#2b1800] shadow-lg transition hover:brightness-110 disabled:opacity-45"
        >
          开始自由练习对局
        </button>
      </section>

      <aside className="flex flex-col justify-between rounded-3xl border border-white/10 bg-black/45 p-5 backdrop-blur-md">
        <div className="space-y-3 text-xs leading-relaxed text-white/75">
          <h3 className="text-base font-bold text-[#f6dc9a]">混合智能决策机制</h3>
          <p>
            • <strong>规则引擎权威性</strong>：所有合法行动、元素骰扣除、伤害与元素反应仍由服务端 Piovium 核心结算，AI 仅在合法候选中择优。
          </p>
          <p>
            • <strong>隐私与公平隔离</strong>：AI 上下文构建器仅读取 AI 自己的手牌与双方公开桌面状态，无法偷窥你手中尚未打出的牌或牌库顺序。
          </p>
          <p>
            • <strong>即时容错保护</strong>：若遇单步超时、网络波动或限流，系统将无感回退至本地启发式机器人，确保你的练牌节奏永不卡死。
          </p>
        </div>
        <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-3 text-[11px] text-white/70">
          当前引擎服务：
          {meta.aiStatus.deepseekConfigured && meta.aiStatus.enabled
            ? ' DeepSeek API 决策器已激活（服务端限流与费用保护生效中）'
            : ' 本地启发式策略机器人（配置服务端 DEEPSEEK_API_KEY 后自动启用 DeepSeek 决策）'}
        </div>
      </aside>
    </div>
  );
}
