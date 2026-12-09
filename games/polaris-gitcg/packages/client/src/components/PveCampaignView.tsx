import { useMemo } from 'react';
import {
  AI_DIFFICULTY_LABELS,
  AI_PERSONALITY_LABELS,
  type PveProgressStoreData,
  type PveStagePublicInfo,
  type SavedDeckRecord,
} from '@gitcg/shared';
import type { CatalogIndex } from '../hooks/useCatalog';
import type { PveMetaPayload } from '../hooks/usePveProgress';
import { ElementBadge } from './CardArtwork';

export function PveCampaignView({
  meta,
  loading,
  progress,
  isStageUnlocked,
  catalog,
  savedDecks,
  selectedDeckId,
  onSelectDeckId,
  nickname,
  onNicknameChange,
  connected,
  starting,
  onStartStage,
  onGoBuilder,
  onResetProgress,
}: {
  meta: PveMetaPayload | null;
  loading: boolean;
  progress: PveProgressStoreData;
  isStageUnlocked: (stage: PveStagePublicInfo) => boolean;
  catalog: CatalogIndex;
  savedDecks: SavedDeckRecord[];
  selectedDeckId: string;
  onSelectDeckId: (id: string) => void;
  nickname: string;
  onNicknameChange: (v: string) => void;
  connected: boolean;
  starting: boolean;
  onStartStage: (stageId: string) => Promise<void>;
  onGoBuilder: () => void;
  onResetProgress: () => void;
}) {
  const stages = meta?.stages ?? [];

  const totals = useMemo(() => {
    let cleared = 0;
    let stars = 0;
    for (const st of stages) {
      const rec = progress.stages[st.id];
      if (rec?.cleared) cleared += 1;
      stars += rec?.bestStars ?? 0;
    }
    return { cleared, total: stages.length, stars, maxStars: stages.length * 3 };
  }, [stages, progress]);

  const chapters = useMemo(() => {
    const map = new Map<number, { title: string; list: PveStagePublicInfo[] }>();
    for (const st of stages) {
      const entry = map.get(st.chapter) ?? { title: st.chapterTitle, list: [] };
      entry.list.push(st);
      map.set(st.chapter, entry);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [stages]);

  if (loading || !meta) {
    return <div className="py-12 text-center text-sm text-white/70">正在载入 PvE 冒险闯关配置…</div>;
  }

  const activeDeck = savedDecks.find((d) => d.id === selectedDeckId) ?? savedDecks[0];

  return (
    <div className="space-y-5">
      {/* 顶部闯关总览与出战配置栏 */}
      <section className="rounded-3xl border border-[#e2b85c]/30 bg-black/55 p-4 shadow-xl backdrop-blur-md sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-black text-[#f6dc9a]">冒险闯关 · PvE 试炼之路</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  meta.aiStatus.deepseekConfigured && meta.aiStatus.enabled
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40'
                    : 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40'
                }`}
              >
                {meta.aiStatus.deepseekConfigured && meta.aiStatus.enabled
                  ? '🤖 DeepSeek + 本地混合 AI 已就绪'
                  : '🤖 本地启发式战术 AI 运行中'}
              </span>
            </div>
            <p className="mt-1 text-xs text-white/65">
              3 大章节共 12 关标准规则对决，依次击败对手并完成星级条件以解锁高难冠军试炼。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="rounded-xl border border-[#f6dc9a]/35 bg-[#f6dc9a]/10 px-3 py-1.5 font-bold text-[#f6dc9a]">
              通关 {totals.cleared}/{totals.total} · 总星级 {totals.stars}/{totals.maxStars} ★
            </div>
            <button
              type="button"
              onClick={onResetProgress}
              className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-white/70 hover:bg-white/15"
            >
              重置进度
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-[220px_1fr]">
          <div>
            <label className="mb-1 block text-xs font-semibold text-white/70">挑战者昵称</label>
            <input
              value={nickname}
              onChange={(e) => onNicknameChange(e.target.value)}
              placeholder="输入昵称（1–12 字）"
              className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs outline-none focus:border-[#f6dc9a]"
            />
          </div>
          <div>
            <label className="mb-1 flex items-center justify-between text-xs font-semibold text-white/70">
              <span>我方出战牌组（仅可使用合法牌组）</span>
              <button type="button" onClick={onGoBuilder} className="text-[#f6dc9a] hover:underline">
                编辑/构筑牌组 →
              </button>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="选择闯关出战牌组"
                value={activeDeck?.id ?? ''}
                onChange={(e) => onSelectDeckId(e.target.value)}
                className="min-w-[220px] flex-1 rounded-xl border border-white/15 bg-[#121826] px-3 py-2 text-xs"
              >
                {savedDecks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.deck.characters.length}角色 / {d.deck.cards.length}张)
                  </option>
                ))}
              </select>
              {activeDeck && (
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {activeDeck.deck.characters.map((cid) => {
                    const ch = catalog.charMap.get(cid);
                    return (
                      <span key={cid} className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1">
                        {ch && <ElementBadge code={ch.element} size={13} />}
                        <span>{catalog.getName(cid)}</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 分章节展示 12 关卡 */}
      {chapters.map(([chapterNum, chapter]) => (
        <section key={chapterNum} className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-black text-[#f6dc9a]">{chapter.title}</h3>
            <span className="text-xs text-white/55">
              已通关 {chapter.list.filter((s) => progress.stages[s.id]?.cleared).length} / {chapter.list.length}
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {chapter.list.map((st) => {
              const unlocked = isStageUnlocked(st);
              const rec = progress.stages[st.id];
              const stars = rec?.bestStars ?? 0;
              const diffMeta = AI_DIFFICULTY_LABELS[st.difficulty];
              const persMeta = AI_PERSONALITY_LABELS[st.personality];
              return (
                <div
                  key={st.id}
                  data-testid={`pve-stage-${st.id}`}
                  className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                    unlocked
                      ? 'border-white/15 bg-black/50 hover:border-[#f6dc9a]/60'
                      : 'border-white/5 bg-black/30 opacity-65'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white">{st.name}</span>
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#f6dc9a]">
                            {diffMeta.label}
                          </span>
                          <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-200">
                            {persMeta.label}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-white/60">
                          对手：{st.enemyName}
                          {st.thinkingEnabled ? ' · 深度思考档' : ''}
                        </div>
                      </div>
                      <div className="text-sm tracking-widest text-amber-300" title={`最佳星级 ${stars}/3`}>
                        {[1, 2, 3].map((n) => (n <= stars ? '★' : '☆')).join('')}
                      </div>
                    </div>

                    <p className="mt-2 text-xs leading-relaxed text-white/75">{st.description}</p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-white/50">敌方阵容：</span>
                      {st.enemyCharacters.map((cid, idx) => {
                        const ch = catalog.charMap.get(cid);
                        return (
                          <span key={cid} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-white/85">
                            {ch && <ElementBadge code={ch.element} size={12} />}
                            <span>{st.enemyCharacterNames[idx] ?? catalog.getName(cid)}</span>
                          </span>
                        );
                      })}
                    </div>

                    <div className="mt-2.5 space-y-1 rounded-xl border border-white/10 bg-black/30 px-2.5 py-2 text-[11px] text-white/70">
                      {st.starCriteria.map((c) => (
                        <div key={c.star} className="flex items-center gap-1.5">
                          <span className={c.star <= stars ? 'text-amber-300' : 'text-white/35'}>
                            {c.star <= stars ? '★' : '☆'}
                          </span>
                          <span>{c.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                    <span className="text-[11px] text-white/50">
                      {rec?.cleared
                        ? `已通关 · 最佳 ${rec.bestRounds ?? '-'} 回合`
                        : unlocked
                          ? '已解锁，可随时挑战'
                          : `需先通关上一关解锁`}
                    </span>
                    <button
                      type="button"
                      disabled={!unlocked || !connected || starting}
                      onClick={() => void onStartStage(st.id)}
                      className="rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] px-4 py-1.5 text-xs font-black text-[#2b1800] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {!unlocked ? '未解锁' : rec?.cleared ? '再次挑战' : '开始挑战'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
