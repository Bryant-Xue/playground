import { useEffect, useMemo, useState } from 'react';
import {
  AI_DIFFICULTY_LABELS,
  AI_PERSONALITY_LABELS,
  DICE_CODE,
  resolveBoardAssets,
  resolveBuiltinIconUrl,
  resolveCharacterThumbnailAsset,
  resolveElementAsset,
  type GitcgGameEvent,
  type LegalActionView,
  type PlayerActionSubmission,
  type PlayerSide,
  type PlayerVisibleState,
  type RoomSnapshot,
  type SanitizedCharacterView,
  type SanitizedPlayerView,
} from '@gitcg/shared';
import { soundEngine } from '../audio/soundEngine';
import type { CatalogIndex } from '../hooks/useCatalog';
import { REACTION_NAMES, useEventAnimations } from '../hooks/useEventAnimations';
import { BattleEffectsOverlay } from './BattleEffectsOverlay';
import {
  ActionCardArtworkTile,
  CostBadges,
  DiceBadge,
  ElementBadge,
  SkillIconBadge,
} from './CardArtwork';
import { CardDetailModal, type DetailTarget } from './CardDetailModal';
import { HandCardZoomModal, type InspectedHandCard } from './HandCardZoomModal';

const BASE = import.meta.env.BASE_URL || '/gitcg/';

const PHASE_LABEL: Record<string, string> = {
  initHands: '起始换牌',
  initActives: '选择出战角色',
  roll: '投掷与重投元素骰',
  action: '行动阶段',
  end: '回合结束阶段',
  gameEnd: '对局结束',
};

export function BattleBoard({
  room,
  mySide,
  gameState,
  events,
  catalog,
  onSubmitPrompt,
  onSurrender,
  onLeaveRoom,
  onRestartPve,
}: {
  room: RoomSnapshot;
  mySide: PlayerSide;
  gameState: PlayerVisibleState;
  events: GitcgGameEvent[];
  catalog: CatalogIndex;
  onSubmitPrompt: (submission: PlayerActionSubmission) => Promise<void>;
  onSurrender: () => Promise<void>;
  onLeaveRoom: () => Promise<void>;
  onRestartPve?: () => Promise<void>;
}) {
  const isPve = room.mode === 'pve' && Boolean(room.pve);
  const pveInfo = room.pve;
  const oppSide: PlayerSide = mySide === 0 ? 1 : 0;
  const mePlayer = gameState.players[mySide];
  const oppPlayer = gameState.players[oppSide];
  const meRoomPlayer = room.players.find((p) => p.side === mySide);
  const oppRoomPlayer = room.players.find((p) => p.side === oppSide);
  const prompt = gameState.pendingPrompt;
  const boardAssets = useMemo(() => resolveBoardAssets(BASE), []);

  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [volume, setVolume] = useState(() => Math.round(soundEngine.getVolume() * 100));
  const [logOpen, setLogOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<DetailTarget | null>(null);
  const [zoomedHandCard, setZoomedHandCard] = useState<InspectedHandCard | null>(null);
  const [selectedMulligan, setSelectedMulligan] = useState<number[]>([]);
  const [selectedRerollIdx, setSelectedRerollIdx] = useState<number[]>([]);
  const [manualDiceMode, setManualDiceMode] = useState(false);
  const [selectedDiceIdx, setSelectedDiceIdx] = useState<number[]>([]);
  const [targetingCardId, setTargetingCardId] = useState<number | null>(null);
  const [hoveredAction, setHoveredAction] = useState<LegalActionView | null>(null);

  const activeElementBySide = useMemo<Partial<Record<PlayerSide, number>>>(() => {
    const res: Partial<Record<PlayerSide, number>> = {};
    for (const side of [0, 1] as const) {
      const p = gameState.players[side];
      const activeChar = p.characters.find((c) => c.id === p.activeCharacterId);
      if (activeChar) {
        const el = catalog.charMap.get(activeChar.definitionId)?.element;
        if (el) res[side] = el;
      }
    }
    return res;
  }, [gameState.players, catalog.charMap]);

  const {
    speed,
    setSpeed,
    floatingEffects,
    stageToast,
    attackArc,
    reactionBurst,
    shieldPulse,
    drawFlights,
    playedCardVfx,
    defeatedIds,
  } = useEventAnimations(events, mySide, { catalog, activeElementBySide });

  useEffect(() => {
    setSelectedMulligan([]);
    setSelectedRerollIdx([]);
    setSelectedDiceIdx([]);
    setTargetingCardId(null);
    setHoveredAction(null);
  }, [prompt?.promptId]);

  const actions = prompt?.method === 'action' ? prompt.actions : [];
  const validActions = useMemo(() => actions.filter((a) => a.valid), [actions]);

  const myHandCardActions = useMemo(() => {
    const byCard = new Map<number, { play: LegalActionView[]; tune: LegalActionView | null }>();
    for (const a of actions) {
      if (a.kind === 'playCard' && a.cardId) {
        const entry = byCard.get(a.cardId) ?? { play: [], tune: null };
        entry.play.push(a);
        byCard.set(a.cardId, entry);
      } else if (a.kind === 'elementalTuning' && a.cardId && a.valid) {
        const entry = byCard.get(a.cardId) ?? { play: [], tune: null };
        entry.tune = a;
        byCard.set(a.cardId, entry);
      }
    }
    return byCard;
  }, [actions]);

  const legalTargetIdSet = useMemo(() => {
    const ids = new Set<number>();
    if (!targetingCardId) return ids;
    for (const a of validActions) {
      if (a.kind === 'playCard' && a.cardId === targetingCardId) {
        for (const tid of a.targetIds ?? []) ids.add(tid);
      }
    }
    return ids;
  }, [targetingCardId, validActions]);

  const submitActionChoice = async (act: LegalActionView) => {
    const diceList = mePlayer.dice ?? [];
    const manualDice =
      manualDiceMode && selectedDiceIdx.length > 0
        ? selectedDiceIdx.map((i) => diceList[i]).filter((v): v is number => typeof v === 'number')
        : act.autoSelectedDice;
    await onSubmitPrompt({
      method: 'action',
      chosenActionIndex: act.index,
      usedDice: manualDice,
    });
  };

  const handlePlayHandCard = async (cardId: number) => {
    const entry = myHandCardActions.get(cardId);
    const validPlays = (entry?.play ?? []).filter((a) => a.valid);
    if (validPlays.length === 0) return;
    if (validPlays.length === 1 && (!validPlays[0]!.targetIds || validPlays[0]!.targetIds.length === 0)) {
      await submitActionChoice(validPlays[0]!);
      return;
    }
    if (validPlays.length === 1) {
      await submitActionChoice(validPlays[0]!);
      return;
    }
    setTargetingCardId((cur) => (cur === cardId ? null : cardId));
  };

  const handleCharacterClick = async (ch: SanitizedCharacterView, side: PlayerSide) => {
    if (targetingCardId) {
      const targetAct = validActions.find(
        (a) => a.kind === 'playCard' && a.cardId === targetingCardId && (a.targetIds?.includes(ch.id) ?? false),
      );
      if (targetAct) {
        setTargetingCardId(null);
        await submitActionChoice(targetAct);
        return;
      }
    }
    if (side === mySide && prompt?.method === 'chooseActive' && prompt.candidateIds.includes(ch.id)) {
      await onSubmitPrompt({ method: 'chooseActive', activeCharacterId: ch.id });
      return;
    }
    if (side === mySide && prompt?.method === 'action' && ch.id !== mePlayer.activeCharacterId) {
      const switchAct = validActions.find((a) => a.kind === 'switchActive' && a.characterId === ch.id);
      if (switchAct) {
        await submitActionChoice(switchAct);
        return;
      }
    }
    setDetailTarget({ kind: 'character', id: ch.definitionId });
  };

  const recommendedSet = useMemo(() => {
    if (!hoveredAction) return new Set<number>();
    const need = new Map<number, number>();
    for (const d of hoveredAction.autoSelectedDice) need.set(d, (need.get(d) ?? 0) + 1);
    const idxs = new Set<number>();
    (mePlayer.dice ?? []).forEach((d, idx) => {
      const left = need.get(d) ?? 0;
      if (left > 0) {
        need.set(d, left - 1);
        idxs.add(idx);
      }
    });
    return idxs;
  }, [hoveredAction, mePlayer.dice]);

  const skillActions = actions.filter((a) => a.kind === 'useSkill');
  const endAction = actions.find((a) => a.kind === 'declareEnd');
  const switchActions = actions.filter((a) => a.kind === 'switchActive');
  const isFinished = gameState.phase === 'gameEnd' || gameState.winner !== null;

  const extractShieldTotal = (ch: SanitizedCharacterView, player: SanitizedPlayerView, isActive: boolean): number => {
    let total = 0;
    const scanList = isActive ? [...ch.statuses, ...player.combatStatuses] : ch.statuses;
    for (const st of scanList) {
      if (!/盾|结晶|护罩|shield|barrier/i.test(st.name)) continue;
      const v = st.variables.shield ?? st.variables.barrier ?? st.variables.count ?? Object.values(st.variables)[0];
      if (typeof v === 'number' && v > 0) total += v;
    }
    return total;
  };

  const renderCharacterSlot = (ch: SanitizedCharacterView, player: SanitizedPlayerView, side: PlayerSide) => {
    const isActive = ch.id === player.activeCharacterId;
    const isChooseCandidate = side === mySide && prompt?.method === 'chooseActive' && prompt.candidateIds.includes(ch.id);
    const isLegalTarget = legalTargetIdSet.has(ch.id);
    const canSwitchTo = side === mySide && !isActive && ch.alive && switchActions.some((a) => a.valid && a.characterId === ch.id);
    const elMeta = resolveElementAsset(catalog.charMap.get(ch.definitionId)?.element ?? DICE_CODE.OMNI, BASE);
    const charThumb = resolveCharacterThumbnailAsset(ch.definitionId, BASE);
    const auraEl = ch.aura > 0 ? resolveElementAsset(ch.aura, BASE) : null;
    const floats = floatingEffects.filter((f) => f.targetId === ch.id);
    const shieldTotal = extractShieldTotal(ch, player, isActive);
    const justDefeated = defeatedIds.includes(ch.id);

    return (
      <div
        key={ch.id}
        data-testid={`char-card-p${side}-${ch.definitionId}`}
        onClick={() => void handleCharacterClick(ch, side)}
        className={`relative w-[104px] cursor-pointer select-none rounded-2xl border p-1.5 transition duration-200 sm:w-44 sm:p-2.5 ${
          !ch.alive
            ? `border-white/5 bg-black/55 opacity-45 grayscale ${justDefeated ? 'ring-2 ring-rose-500' : ''}`
            : isLegalTarget || isChooseCandidate
              ? 'border-amber-300 bg-amber-500/15 ring-2 ring-amber-300 shadow-lg shadow-amber-500/20 -translate-y-1.5'
              : isActive
                ? 'border-[#f6dc9a] bg-gradient-to-b from-[#1a2b3c] to-[#0f1726] ring-2 ring-[#f6dc9a]/75 shadow-[0_0_24px_rgba(246,220,154,0.25)] -translate-y-1.5'
                : canSwitchTo
                  ? 'border-sky-400/50 bg-[#111b2c] hover:border-sky-300 hover:-translate-y-0.5'
                  : 'border-white/15 bg-[#0f1724]/90 hover:border-white/35'
        }`}
      >
        {/* 漂浮伤害/治疗数字 */}
        {floats.map((fl) => (
          <div
            key={fl.key}
            className={`animate-float-pop pointer-events-none absolute left-1/2 top-1/3 z-20 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-black shadow-lg sm:text-sm ${
              fl.kind === 'heal'
                ? 'bg-emerald-500 text-white'
                : fl.kind === 'defeat'
                  ? 'bg-rose-700 text-amber-200 ring-2 ring-amber-300'
                  : 'bg-rose-600 text-white'
            }`}
          >
            {fl.text}
          </div>
        ))}

        {/* 顶部 HP / 护盾 / 元素附着 */}
        <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-950/90 px-1.5 py-0.5 text-[10px] font-bold text-rose-200 ring-1 ring-rose-400/40 sm:px-2 sm:text-xs">
              <img src={resolveBuiltinIconUrl('hp', BASE)} alt="HP" className="h-2.5 w-2.5 sm:h-3 sm:w-3" />
              {ch.hp}/{ch.maxHp}
            </span>
            {shieldTotal > 0 && (
              <span
                title={`护盾 ${shieldTotal}`}
                className="animate-shield-shimmer inline-flex items-center gap-0.5 rounded-full bg-amber-950/90 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 ring-1 ring-amber-300/60"
              >
                🛡{shieldTotal}
              </span>
            )}
          </div>
          {auraEl && (
            <span
              className="inline-flex items-center gap-0.5 rounded-full px-1 py-0.5 text-[9px] font-bold ring-1 ring-white/25 sm:px-1.5 sm:text-[10px]"
              style={{ backgroundColor: auraEl.bg, color: auraEl.color }}
              title={`已附着 ${auraEl.name} 元素`}
            >
              <ElementBadge code={ch.aura} size={12} />
              <span className="hidden sm:inline">{auraEl.name}</span>
            </span>
          )}
        </div>

        {/* 角色核心头像/立绘区 */}
        <div
          className="relative flex flex-col items-center overflow-hidden rounded-xl border border-white/10 py-1.5 sm:py-2"
          style={{
            background: `radial-gradient(circle at 50% 35%, ${elMeta.color}33 0%, ${elMeta.bg}66 100%)`,
          }}
        >
          {charThumb.kind === 'image' && charThumb.url ? (
            <img src={charThumb.url} alt={ch.name} loading="lazy" className="aspect-[7/12] w-12 rounded-lg object-contain shadow sm:w-16" />
          ) : (
            <ElementBadge code={elMeta.code} size={26} />
          )}
          <div className="mt-1 w-full truncate px-1 text-center text-[11px] font-bold text-white sm:text-xs">{ch.name}</div>
          <div className="mt-1 flex items-center gap-0.5 sm:gap-1">
            {Array.from({ length: ch.maxEnergy }).map((_, i) => (
              <span
                key={i}
                className={`h-2 w-2 rounded-full border sm:h-2.5 sm:w-2.5 ${
                  i < ch.energy ? 'border-amber-200 bg-amber-400 shadow shadow-amber-400/60' : 'border-white/25 bg-black/40'
                }`}
              />
            ))}
          </div>
        </div>

        {/* 装备与角色状态 */}
        <div className="mt-1.5 flex flex-wrap gap-1">
          {ch.equipments.map((eq) => (
            <button
              key={eq.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDetailTarget({ kind: 'actionCard', id: eq.definitionId });
              }}
              className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/35"
            >
              ⚔ {eq.name}
            </button>
          ))}
          {ch.statuses.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDetailTarget({ kind: 'derived', id: st.definitionId });
              }}
              className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/35"
            >
              ◈ {st.name}
              {Object.values(st.variables).length > 0 ? `(${Object.values(st.variables)[0]})` : ''}
            </button>
          ))}
        </div>

        {isActive && ch.alive && (
          <div className="mt-1.5 rounded bg-[#f6dc9a]/20 py-0.5 text-center text-[10px] font-bold text-[#f6dc9a]">
            ★ 当前出战
          </div>
        )}
        {isChooseCandidate && (
          <div className="mt-1.5 rounded bg-amber-400 py-0.5 text-center text-[10px] font-bold text-[#2b1800]">
            点击设为出战
          </div>
        )}
        {isLegalTarget && (
          <div className="mt-1.5 rounded bg-emerald-400 py-0.5 text-center text-[10px] font-bold text-[#052e16]">
            点击选择目标
          </div>
        )}
        {canSwitchTo && !isChooseCandidate && !isLegalTarget && (
          <div className="mt-1.5 rounded bg-sky-500/25 py-0.5 text-center text-[10px] text-sky-200">
            点击切换角色
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`felt-board relative overflow-hidden rounded-3xl border border-[#e2b85c]/25 p-2.5 shadow-2xl sm:p-4 ${
        speed === 'reduced' ? 'gitcg-reduced-motion' : ''
      }`}
      style={{
        backgroundImage: `linear-gradient(180deg, rgba(6,16,20,0.68), rgba(6,12,18,0.82)), url(${boardAssets.boardBackgroundUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <BattleEffectsOverlay
        mySide={mySide}
        attackArc={attackArc}
        reactionBurst={reactionBurst}
        shieldPulse={shieldPulse}
        drawFlights={drawFlights}
        playedCardVfx={playedCardVfx}
        cardBackUrl={boardAssets.cardBackUrl}
        catalog={catalog}
      />
      {/* 顶部控制 HUD */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/45 px-3 py-2 text-xs backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-[#f6dc9a] px-2.5 py-1 font-bold text-[#2b1800]">
            第 {Math.max(1, gameState.roundNumber)} 回合
          </span>
          <span className="rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 font-semibold">
            {PHASE_LABEL[gameState.phase] ?? gameState.phase}
          </span>
          <span
            data-testid="turn-indicator"
            className={`rounded-lg px-2.5 py-1 font-bold ${
              prompt ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/40' : 'bg-white/5 text-white/65'
            }`}
          >
            {isFinished ? '对局已结束' : prompt ? '轮到你决策' : '等待对手操作'}
          </span>
          {isPve && pveInfo && (
            <>
              <span className="rounded-lg border border-[#f6dc9a]/35 bg-[#f6dc9a]/15 px-2.5 py-1 font-bold text-[#f6dc9a]">
                {pveInfo.stageName}
              </span>
              <span className="rounded-lg border border-sky-400/30 bg-sky-500/15 px-2 py-1 text-[11px] text-sky-200">
                {AI_DIFFICULTY_LABELS[pveInfo.difficulty].label} · {AI_PERSONALITY_LABELS[pveInfo.personality].label}
              </span>
              {pveInfo.aiThinking && !isFinished && (
                <span
                  data-testid="ai-thinking-indicator"
                  className="animate-pulse rounded-lg border border-amber-300/45 bg-amber-500/20 px-2.5 py-1 font-bold text-amber-200"
                >
                  🤖 AI 正在思考战术…
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="动画播放速度"
            value={speed}
            onChange={(e) => setSpeed(e.target.value as typeof speed)}
            className="rounded-lg border border-white/15 bg-[#101622] px-2 py-1 text-[11px]"
          >
            <option value="standard">动画：标准</option>
            <option value="fast">动画：快速</option>
            <option value="reduced">动画：减弱</option>
            <option value="skip">动画：跳过</option>
          </select>
          <div className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-1">
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                soundEngine.setMuted(next);
                setMuted(next);
              }}
              className="hover:text-[#f6dc9a]"
              title={muted ? '取消静音' : '静音'}
            >
              {muted ? '🔇' : '🔊'}
            </button>
            <input
              aria-label="音量调节"
              type="range"
              min={0}
              max={100}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                soundEngine.setVolume(v / 100);
                if (v > 0 && muted) {
                  soundEngine.setMuted(false);
                  setMuted(false);
                }
              }}
              className="w-14 cursor-pointer accent-[#f6dc9a]"
            />
          </div>
          <button
            type="button"
            onClick={() => setLogOpen((v) => !v)}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 hover:bg-white/15"
          >
            📜 结算日志 ({events.length})
          </button>
          {!isFinished && isPve && onRestartPve && (
            <button
              type="button"
              onClick={() => void onRestartPve()}
              className="rounded-lg border border-amber-300/35 bg-amber-500/15 px-2.5 py-1 text-amber-200 hover:bg-amber-500/25"
            >
              重开本局
            </button>
          )}
          {!isFinished && (
            <button
              type="button"
              onClick={() => void onSurrender()}
              className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-rose-200 hover:bg-rose-500/25"
            >
              认输
            </button>
          )}
        </div>
      </div>

      {/* 对手区：隐藏手牌扇面 + 牌堆 + 信息条 */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <span className="font-bold text-rose-200">
            {isPve ? 'AI 对手' : '对手'}：{oppRoomPlayer?.nickname ?? `P${oppSide + 1}`}
          </span>
          <span className="rounded bg-white/10 px-2 py-0.5">手牌 {oppPlayer.handCount}</span>
          <span className="rounded bg-white/10 px-2 py-0.5">元素骰 {oppPlayer.diceCount}</span>
          {oppPlayer.declaredEnd && <span className="rounded bg-amber-500/25 px-2 py-0.5 text-amber-200">已宣布结束</span>}
          {isPve && pveInfo?.lastTacticalNote && (
            <span
              data-testid="pve-tactical-note"
              className="max-w-md truncate rounded-lg border border-sky-400/30 bg-sky-950/50 px-2 py-0.5 text-[11px] text-sky-200"
              title={`${pveInfo.lastTacticalNote.actionLabel}：${pveInfo.lastTacticalNote.reason}`}
            >
              💡 {pveInfo.lastTacticalNote.actionLabel} · {pveInfo.lastTacticalNote.reason}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center -space-x-1.5">
            {oppPlayer.hands.map((h) => (
              <img
                key={h.kind === 'hidden' ? h.slotIndex : h.id}
                src={boardAssets.cardBackUrl}
                alt="对手隐藏手牌"
                className="aspect-[7/12] h-11 rounded border border-[#e2b85c]/40 object-contain shadow"
              />
            ))}
          </div>
          <div
            data-testid="opp-deck-pile"
            title={`对手牌库剩余 ${oppPlayer.pileCount} 张`}
            className="flex items-center gap-1.5 rounded-xl border border-[#e2b85c]/35 bg-[#101827] px-2 py-1"
          >
            <img
              src={boardAssets.cardBackUrl}
              alt="对手牌堆"
              className="aspect-[7/12] h-8 rounded border border-[#e2b85c]/45 object-contain shadow"
            />
            <span className="text-[11px] font-bold text-[#f6dc9a]">牌库 {oppPlayer.pileCount}</span>
          </div>
        </div>
      </div>

      {/* 对手战场：支援区 + 角色区 + 召唤区 */}
      <div className="mb-3 grid gap-3 lg:grid-cols-[180px_1fr_180px]">
        <div className="rounded-2xl border border-white/10 bg-black/30 p-2.5 text-xs">
          <div className="mb-1.5 text-[11px] font-bold text-white/55">对手支援区 ({oppPlayer.supports.length}/4)</div>
          <div className="space-y-1">
            {oppPlayer.supports.length === 0 && <div className="text-[11px] text-white/30">无支援牌</div>}
            {oppPlayer.supports.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setDetailTarget({ kind: 'actionCard', id: s.definitionId })}
                className="flex w-full items-center justify-between rounded-lg bg-emerald-500/15 px-2 py-1 text-left text-[11px] text-emerald-200 hover:bg-emerald-500/25"
              >
                <span className="truncate">{s.name}</span>
                {Object.values(s.variables)[0] !== undefined && (
                  <span className="font-mono text-[10px]">{Object.values(s.variables)[0]}</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {oppPlayer.characters.map((ch) => renderCharacterSlot(ch, oppPlayer, oppSide))}
        </div>

        <div className="rounded-2xl border border-white/10 bg-black/30 p-2.5 text-xs">
          <div className="mb-1.5 text-[11px] font-bold text-white/55">对手召唤区 ({oppPlayer.summons.length}/4)</div>
          <div className="space-y-1">
            {oppPlayer.summons.length === 0 && oppPlayer.combatStatuses.length === 0 && (
              <div className="text-[11px] text-white/30">无召唤物或阵营状态</div>
            )}
            {oppPlayer.summons.map((sm) => (
              <button
                key={sm.id}
                type="button"
                onClick={() => setDetailTarget({ kind: 'derived', id: sm.definitionId })}
                className="flex w-full items-center justify-between rounded-lg bg-teal-500/15 px-2 py-1 text-left text-[11px] text-teal-200"
              >
                <span className="truncate">✦ {sm.name}</span>
                <span className="font-mono text-[10px]">{Object.values(sm.variables)[0] ?? ''}</span>
              </button>
            ))}
            {oppPlayer.combatStatuses.map((cs) => (
              <button
                key={cs.id}
                type="button"
                onClick={() => setDetailTarget({ kind: 'derived', id: cs.definitionId })}
                className="flex w-full items-center justify-between rounded-lg bg-amber-500/15 px-2 py-1 text-left text-[11px] text-amber-200"
              >
                <span className="truncate">◈ {cs.name}</span>
                <span className="font-mono text-[10px]">{Object.values(cs.variables)[0] ?? ''}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 中央提示与反应动画横幅 */}
      <div className="relative my-2 flex min-h-[54px] items-center justify-center">
        {stageToast && (
          <div
            key={stageToast.key}
            className={`animate-reaction-banner rounded-2xl border px-5 py-2 text-center shadow-xl backdrop-blur-md ${
              stageToast.tone === 'reaction'
                ? 'border-amber-300/60 bg-gradient-to-r from-amber-500/30 via-rose-500/30 to-purple-500/30 text-amber-100'
                : stageToast.tone === 'victory'
                  ? 'border-emerald-300/60 bg-emerald-500/30 text-emerald-100'
                  : 'border-[#f6dc9a]/40 bg-black/70 text-[#f6dc9a]'
            }`}
          >
            <div className="text-sm font-black tracking-wide">{stageToast.title}</div>
            {stageToast.subtitle && <div className="text-[11px] text-white/85">{stageToast.subtitle}</div>}
          </div>
        )}
        {!stageToast && targetingCardId && (
          <div className="flex items-center gap-3 rounded-2xl border border-emerald-400/50 bg-emerald-950/80 px-4 py-2 text-xs text-emerald-100">
            <span>请在上方高亮角色上点击选择卡牌目标</span>
            <button type="button" onClick={() => setTargetingCardId(null)} className="rounded bg-white/15 px-2 py-0.5 hover:bg-white/25">
              取消
            </button>
          </div>
        )}
      </div>

      {/* 我方战场：支援区 + 角色区 + 召唤区 */}
      <div className="mb-3 grid gap-3 lg:grid-cols-[180px_1fr_180px]">
        <div className="rounded-2xl border border-white/10 bg-black/30 p-2.5 text-xs">
          <div className="mb-1.5 text-[11px] font-bold text-white/55">我方支援区 ({mePlayer.supports.length}/4)</div>
          <div className="space-y-1">
            {mePlayer.supports.length === 0 && <div className="text-[11px] text-white/30">无支援牌</div>}
            {mePlayer.supports.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setDetailTarget({ kind: 'actionCard', id: s.definitionId })}
                className="flex w-full items-center justify-between rounded-lg bg-emerald-500/15 px-2 py-1 text-left text-[11px] text-emerald-200 hover:bg-emerald-500/25"
              >
                <span className="truncate">{s.name}</span>
                {Object.values(s.variables)[0] !== undefined && (
                  <span className="font-mono text-[10px]">{Object.values(s.variables)[0]}</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {mePlayer.characters.map((ch) => renderCharacterSlot(ch, mePlayer, mySide))}
        </div>

        <div className="rounded-2xl border border-white/10 bg-black/30 p-2.5 text-xs">
          <div className="mb-1.5 text-[11px] font-bold text-white/55">我方召唤与阵营状态</div>
          <div className="space-y-1">
            {mePlayer.summons.length === 0 && mePlayer.combatStatuses.length === 0 && (
              <div className="text-[11px] text-white/30">无召唤物或阵营状态</div>
            )}
            {mePlayer.summons.map((sm) => (
              <button
                key={sm.id}
                type="button"
                onClick={() => setDetailTarget({ kind: 'derived', id: sm.definitionId })}
                className="flex w-full items-center justify-between rounded-lg bg-teal-500/15 px-2 py-1 text-left text-[11px] text-teal-200"
              >
                <span className="truncate">✦ {sm.name}</span>
                <span className="font-mono text-[10px]">{Object.values(sm.variables)[0] ?? ''}</span>
              </button>
            ))}
            {mePlayer.combatStatuses.map((cs) => (
              <button
                key={cs.id}
                type="button"
                onClick={() => setDetailTarget({ kind: 'derived', id: cs.definitionId })}
                className="flex w-full items-center justify-between rounded-lg bg-amber-500/15 px-2 py-1 text-left text-[11px] text-amber-200"
              >
                <span className="truncate">◈ {cs.name}</span>
                <span className="font-mono text-[10px]">{Object.values(cs.variables)[0] ?? ''}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 特殊交互 Prompt：起始换牌 / 重投骰子 / 挑选卡牌 */}
      {prompt?.method === 'switchHands' && (
        <div className="mb-3 rounded-2xl border border-[#f6dc9a]/50 bg-[#121c2a]/95 p-4 shadow-xl">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-[#f6dc9a]">起始换牌阶段</h4>
              <p className="text-xs text-white/70">点击勾选你希望放回牌库并重新抽取的手牌，不选则直接确认保留全部起手牌。</p>
            </div>
            <button
              type="button"
              onClick={() => void onSubmitPrompt({ method: 'switchHands', removedHandIds: selectedMulligan })}
              className="rounded-xl bg-[#f6dc9a] px-4 py-2 text-xs font-bold text-[#2b1800] hover:brightness-110"
            >
              确认换牌（已选 {selectedMulligan.length} 张）
            </button>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {mePlayer.hands.map((h) => {
              if (h.kind !== 'visible') return null;
              const picked = selectedMulligan.includes(h.id);
              const ac = catalog.actionCardMap.get(h.definitionId);
              return (
                <button
                  key={h.id}
                  type="button"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setZoomedHandCard({ cardId: h.id, definitionId: h.definitionId, handCost: h.cost });
                  }}
                  onClick={() =>
                    setSelectedMulligan((prev) => (prev.includes(h.id) ? prev.filter((x) => x !== h.id) : [...prev, h.id]))
                  }
                  className={`flex w-24 flex-col rounded-xl border p-1.5 text-left text-xs font-semibold transition sm:w-28 ${
                    picked ? 'border-amber-300 bg-amber-400/20 text-amber-100 ring-2 ring-amber-300' : 'border-white/15 bg-black/35 text-white/85 hover:border-[#f6dc9a]/60'
                  }`}
                >
                  {ac ? (
                    <ActionCardArtworkTile card={ac} size="sm" />
                  ) : (
                    <div className="flex aspect-[7/12] w-full items-center justify-center rounded-lg bg-white/5 text-xs">{h.name}</div>
                  )}
                  <div className="mt-1.5 truncate text-[11px] font-bold">{h.name}</div>
                  <div className="mt-0.5 text-[10px] text-white/60">{picked ? '✓ 已选更换' : '点击标记更换'}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {prompt?.method === 'chooseActive' && (
        <div className="mb-3 rounded-2xl border border-amber-300/60 bg-amber-950/75 px-4 py-3 text-xs text-amber-100">
          <span className="font-bold">请选择首发 / 接替出战角色：</span>
          直接点击上方高亮的角色牌即可确认。
        </div>
      )}

      {prompt?.method === 'rerollDice' && (
        <div className="mb-3 rounded-2xl border border-[#f6dc9a]/50 bg-[#121c2a]/95 p-4 shadow-xl">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-[#f6dc9a]">元素骰重投阶段</h4>
              <p className="text-xs text-white/70">点击选择需要重投的骰子（可全部保留不选），然后点击确认重投。</p>
            </div>
            <button
              type="button"
              onClick={() =>
                void onSubmitPrompt({
                  method: 'rerollDice',
                  diceToReroll: selectedRerollIdx.map((i) => prompt.dice[i]!),
                })
              }
              className="rounded-xl bg-[#f6dc9a] px-4 py-2 text-xs font-bold text-[#2b1800] hover:brightness-110"
            >
              确认重投（{selectedRerollIdx.length} 颗）
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {prompt.dice.map((d, idx) => {
              const picked = selectedRerollIdx.includes(idx);
              return (
                <button
                  key={`${d}-${idx}`}
                  type="button"
                  onClick={() =>
                    setSelectedRerollIdx((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]))
                  }
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                    picked ? 'border-amber-300 bg-amber-400/25 ring-2 ring-amber-300' : 'border-white/15 bg-black/35'
                  }`}
                >
                  <DiceBadge code={d} size={22} />
                  <span>{resolveElementAsset(d).name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {prompt?.method === 'selectCard' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-[#f6dc9a]/50 bg-[#0f1726] p-5 shadow-2xl">
            <h4 className="mb-1 text-lg font-bold text-[#f6dc9a]">卡牌效果选择（挑选 1 项）</h4>
            <p className="mb-4 text-xs text-white/65">请从下列候选卡牌或效果中挑选 1 张执行或加入手牌：</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {prompt.candidateDefinitionIds.map((defId) => {
                const ac = catalog.actionCardMap.get(defId);
                const der = catalog.derivedMap.get(defId);
                const title = ac?.name ?? der?.name ?? catalog.getName(defId);
                const desc = ac?.description ?? der?.description ?? '';
                return (
                  <button
                    key={defId}
                    type="button"
                    onClick={() => void onSubmitPrompt({ method: 'selectCard', selectedDefinitionId: defId })}
                    className="flex flex-col justify-between rounded-2xl border border-white/15 bg-black/35 p-3 text-left transition hover:border-[#f6dc9a] hover:bg-white/[0.08]"
                  >
                    <div>
                      {ac && <ActionCardArtworkTile card={ac} size="sm" />}
                      <div className="mt-2 font-bold text-[#f6dc9a]">{title}</div>
                      <p className="mt-1 text-xs leading-relaxed text-white/80">{desc}</p>
                    </div>
                    <div className="mt-3 rounded-lg bg-[#f6dc9a]/20 py-1 text-center text-xs font-bold text-[#f6dc9a]">
                      选择此项
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 底部操作区：我方手牌 + 技能栏 + 元素骰盘 */}
      <div className="grid gap-3 lg:grid-cols-[1fr_270px]">
        <div className="min-w-0 space-y-3 rounded-2xl border border-white/10 bg-black/40 p-2.5 sm:p-3">
          {/* 技能与结束回合栏 */}
          <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
            {skillActions.map((act) => {
              const dmgPrev = act.preview?.find((p) => p.type === 'damage');
              const rxText = dmgPrev?.reactionType ? REACTION_NAMES[dmgPrev.reactionType]?.name : undefined;
              return (
                <button
                  key={act.index}
                  type="button"
                  disabled={!act.valid}
                  onMouseEnter={() => setHoveredAction(act)}
                  onMouseLeave={() => setHoveredAction(null)}
                  onClick={() => void submitActionChoice(act)}
                  title={act.valid ? '点击发动技能' : act.validityReason ?? '暂不可用'}
                  className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left text-xs transition ${
                    act.valid
                      ? 'border-[#f6dc9a]/50 bg-[#192838] hover:border-[#f6dc9a] hover:bg-[#22354a]'
                      : 'cursor-not-allowed border-white/10 bg-black/30 text-white/40'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-white">
                    {act.skillDefinitionId && <SkillIconBadge skillId={act.skillDefinitionId} size={20} />}
                    <span>{catalog.skillName(act.skillDefinitionId ?? 0)}</span>
                    {dmgPrev?.damage ? (
                      <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[10px] text-rose-200">
                        ⚔ {dmgPrev.damage}
                        {rxText ? ` · ${rxText}` : ''}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <CostBadges cost={act.requiredCost} compact />
                    {!act.valid && act.validityReason && (
                      <span className="text-[10px] text-rose-300/80">{act.validityReason}</span>
                    )}
                  </div>
                </button>
              );
            })}

            {endAction && (
              <button
                type="button"
                disabled={!endAction.valid}
                onClick={() => void submitActionChoice(endAction)}
                className="ml-auto rounded-xl border border-rose-400/50 bg-rose-500/20 px-4 py-2 text-xs font-bold text-rose-100 hover:bg-rose-500/35 disabled:opacity-35"
              >
                宣布回合结束
              </button>
            )}
          </div>

          {/* 我方手牌扇面与牌堆 */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-white/65">
              <div className="flex flex-wrap items-center gap-2">
                <span>我方：{meRoomPlayer?.nickname ?? `P${mySide + 1}`} · 手牌 {mePlayer.handCount}</span>
                <span className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-[#f6dc9a]/80">
                  右键点击手牌居中放大看详情
                </span>
                {mePlayer.declaredEnd && <span className="text-amber-300">你已宣布本回合结束</span>}
              </div>
              <div
                data-testid="my-deck-pile"
                title={`我方牌库剩余 ${mePlayer.pileCount} 张`}
                className="flex items-center gap-1.5 rounded-xl border border-[#e2b85c]/35 bg-[#101827] px-2 py-1"
              >
                <img
                  src={boardAssets.cardBackUrl}
                  alt="我方牌堆"
                  className="aspect-[7/12] h-7 rounded border border-[#e2b85c]/45 object-contain shadow"
                />
                <span className="text-[11px] font-bold text-[#f6dc9a]">牌库 {mePlayer.pileCount}</span>
              </div>
            </div>
            <div className="flex items-end gap-2 overflow-x-auto pb-2 pt-3 sm:gap-2.5 sm:px-1">
              {mePlayer.hands.map((h) => {
                if (h.kind !== 'visible') return null;
                const ac = catalog.actionCardMap.get(h.definitionId);
                const actInfo = myHandCardActions.get(h.id);
                const validPlays = (actInfo?.play ?? []).filter((a) => a.valid);
                const firstInvalid = actInfo?.play.find((a) => !a.valid);
                const canPlay = validPlays.length > 0;
                const tuneAct = actInfo?.tune ?? null;
                return (
                  <div
                    key={h.id}
                    data-testid={`hand-card-${h.id}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setZoomedHandCard({ cardId: h.id, definitionId: h.definitionId, handCost: h.cost });
                    }}
                    onMouseEnter={() => {
                      if (validPlays[0]) setHoveredAction(validPlays[0]!);
                    }}
                    onMouseLeave={() => setHoveredAction(null)}
                    title="右键点击放大查看详细效果与费用"
                    className={`group relative flex w-[116px] shrink-0 flex-col justify-between rounded-2xl border p-2 transition duration-200 hover:z-30 sm:w-[134px] sm:hover:-translate-y-3 sm:hover:scale-[1.04] ${
                      targetingCardId === h.id
                        ? 'z-20 border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-400'
                        : canPlay
                          ? 'border-[#f6dc9a]/45 bg-[#152232] shadow-lg'
                          : 'border-white/10 bg-black/50 opacity-90'
                    }`}
                  >
                    <div>
                      <div
                        className="cursor-zoom-in"
                        onClick={() => setZoomedHandCard({ cardId: h.id, definitionId: h.definitionId, handCost: h.cost })}
                      >
                        {ac ? (
                          <ActionCardArtworkTile card={ac} size="sm" />
                        ) : (
                          <div className="flex aspect-[7/12] w-full items-center justify-center rounded-lg bg-white/5 text-xs">{h.name}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setZoomedHandCard({ cardId: h.id, definitionId: h.definitionId, handCost: h.cost })}
                        className="mt-1.5 block w-full truncate text-left text-xs font-bold text-white hover:text-[#f6dc9a]"
                      >
                        {h.name}
                      </button>
                      {firstInvalid && !canPlay ? (
                        <div className="truncate text-[10px] text-rose-300/80">{firstInvalid.validityReason}</div>
                      ) : ac ? (
                        <div className="truncate text-[10px] text-white/60">{ac.description}</div>
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex gap-1">
                      <button
                        type="button"
                        disabled={!canPlay}
                        onClick={() => void handlePlayHandCard(h.id)}
                        className="flex-1 rounded-lg bg-[#f6dc9a]/25 py-1 text-[11px] font-bold text-[#f6dc9a] hover:bg-[#f6dc9a]/40 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        打出
                      </button>
                      {tuneAct && (
                        <button
                          type="button"
                          onClick={() => void submitActionChoice(tuneAct)}
                          title="弃置此牌将 1 颗异色骰调和为出战角色元素骰"
                          className="rounded-lg bg-sky-500/25 px-2 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/40"
                        >
                          调和
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 右侧元素骰托盘 */}
        <div className="flex flex-col justify-between rounded-2xl border border-white/10 bg-black/40 p-3 text-xs">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-bold text-[#f6dc9a]">元素骰（{mePlayer.dice?.length ?? 0} 颗）</span>
              <button
                type="button"
                onClick={() => {
                  setManualDiceMode((v) => !v);
                  setSelectedDiceIdx([]);
                }}
                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                  manualDiceMode ? 'bg-amber-400 text-[#2b1800]' : 'bg-white/10 text-white/75 hover:bg-white/20'
                }`}
              >
                {manualDiceMode ? '手动选骰：开' : '自动选骰'}
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(mePlayer.dice ?? []).map((d, idx) => {
                const picked = selectedDiceIdx.includes(idx);
                const recommended = recommendedSet.has(idx);
                return (
                  <button
                    key={`${d}-${idx}`}
                    type="button"
                    disabled={!manualDiceMode}
                    onClick={() =>
                      setSelectedDiceIdx((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]))
                    }
                    title={resolveElementAsset(d).name}
                    className={`flex flex-col items-center rounded-xl border p-1.5 transition ${
                      picked
                        ? 'border-amber-300 bg-amber-400/25 ring-2 ring-amber-300'
                        : recommended
                          ? 'border-emerald-300 bg-emerald-400/20 ring-1 ring-emerald-300'
                          : 'border-white/10 bg-black/35'
                    }`}
                  >
                    <DiceBadge code={d} size={26} />
                    <span className="mt-0.5 text-[10px] text-white/75">{resolveElementAsset(d).name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mt-3 text-[10px] leading-snug text-white/50">
            提示：悬停技能/手牌可预览自动推荐消耗的骰子；开启「手动选骰」后可点击具体骰子自定义支付。
          </p>
        </div>
      </div>

      {/* 结构化结算日志抽屉 */}
      {logOpen && (
        <div className="mt-3 max-h-56 overflow-y-auto rounded-2xl border border-white/15 bg-black/75 p-3 text-xs">
          <div className="mb-2 flex items-center justify-between font-bold text-[#f6dc9a]">
            <span>服务端权威结算日志</span>
            <button type="button" onClick={() => setLogOpen(false)} className="text-white/60 hover:text-white">
              收起
            </button>
          </div>
          <div className="space-y-1 font-mono text-[11px]">
            {events.slice(-40).reverse().map((ev) => (
              <div key={ev.seq} className="text-white/80">
                <span className="text-white/40">[#{ev.seq}]</span> {ev.summary}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 胜负终局弹窗 */}
      {isFinished && (
        <div
          data-testid="match-result-modal"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-[#f6dc9a]/50 bg-[#0e1624] p-6 text-center shadow-2xl">
            <div className="text-3xl font-black text-[#f6dc9a]">
              {gameState.winner === mySide ? '🏆 胜利！' : gameState.winner === null ? '🤝 平局' : '对局结束'}
            </div>
            <p className="mt-2 text-sm text-white/75">
              {gameState.winner === mySide
                ? '恭喜你在七圣召唤决斗中击败了对手！'
                : gameState.winner === oppSide
                  ? `${oppRoomPlayer?.nickname ?? '对手'} 赢得了本局胜利。`
                  : '双方打成平手。'}
            </p>

            {isPve && pveInfo?.summary && (
              <div className="mt-4 space-y-3 text-left text-xs">
                {/* PvE 星级评价 */}
                <div className="rounded-2xl border border-[#f6dc9a]/35 bg-black/40 p-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-bold text-[#f6dc9a]">
                      {pveInfo.summary.stageName} · 评价结果
                    </span>
                    <span data-testid="pve-earned-stars" className="text-base tracking-widest text-amber-300">
                      {[1, 2, 3].map((n) => (n <= pveInfo.summary!.earnedStars ? '★' : '☆')).join('')}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {pveInfo.summary.starResults.map((st) => (
                      <div key={st.star} className="flex items-center justify-between text-[11px]">
                        <span className={st.achieved ? 'text-emerald-300' : 'text-white/45'}>
                          {st.achieved ? '★' : '☆'} {st.label}
                        </span>
                        <span className={st.achieved ? 'text-emerald-300' : 'text-white/40'}>
                          {st.achieved ? '达成' : '未达成'}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 border-t border-white/10 pt-2 text-[11px] text-white/65">
                    <span>回合数：{pveInfo.summary.rounds}</span>
                    <span>己方阵亡：{pveInfo.summary.lostCharacters}</span>
                    <span>触发反应：{pveInfo.summary.reactionsTriggered}</span>
                  </div>
                </div>

                {/* AI 成本与性能统计（脱敏，仅汇总数据） */}
                <div className="rounded-2xl border border-white/10 bg-black/30 p-3 text-[11px] text-white/75">
                  <div className="mb-1 font-bold text-sky-200">AI 决策统计</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <span>API 请求：{pveInfo.summary.metrics.apiCalls} 次</span>
                    <span>本地快速/回退：{pveInfo.summary.metrics.fastLocalDecisions}/{pveInfo.summary.metrics.fallbackDecisions}</span>
                    <span>平均/P95 延迟：{pveInfo.summary.metrics.avgLatencyMs} / {pveInfo.summary.metrics.p95LatencyMs} ms</span>
                    <span>估算费用：${pveInfo.summary.metrics.estimatedCostUsd.toFixed(5)}</span>
                  </div>
                </div>

                {pveInfo.summary.recentNotes.length > 0 && (
                  <div className="max-h-28 overflow-y-auto rounded-2xl border border-white/10 bg-black/30 p-3 text-[11px] text-white/75">
                    <div className="mb-1 font-bold text-white/85">AI 关键战术摘要</div>
                    {pveInfo.summary.recentNotes.slice(-5).map((note) => (
                      <div key={note.seq} className="truncate text-white/70">
                        • [{note.source}] {note.actionLabel}：{note.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="mt-5 grid grid-cols-2 gap-3 text-xs">
              {isPve && onRestartPve && (
                <button
                  type="button"
                  onClick={() => void onRestartPve()}
                  className="rounded-xl border border-[#f6dc9a]/45 bg-[#f6dc9a]/20 py-2.5 font-bold text-[#f6dc9a] hover:bg-[#f6dc9a]/30"
                >
                  重新挑战
                </button>
              )}
              <button
                type="button"
                onClick={() => void onLeaveRoom()}
                className="rounded-xl border border-white/20 bg-white/10 py-2.5 font-bold hover:bg-white/20"
              >
                {isPve ? (pveInfo?.mode === 'practice' ? '返回自由练习' : '返回关卡列表') : '返回对局大厅'}
              </button>
              <a
                href="/"
                className={`${isPve ? 'col-span-2' : ''} rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] py-2.5 font-bold text-[#2b1800] hover:brightness-110`}
              >
                返回 Polaris 游乐场
              </a>
            </div>
          </div>
        </div>
      )}

      {(() => {
        const zInfo = zoomedHandCard ? myHandCardActions.get(zoomedHandCard.cardId) : undefined;
        const zValidPlays = (zInfo?.play ?? []).filter((a) => a.valid);
        const zFirstInvalid = zInfo?.play.find((a) => !a.valid);
        const zTune = zInfo?.tune ?? null;
        return (
          <HandCardZoomModal
            inspected={zoomedHandCard}
            catalog={catalog}
            canPlay={zValidPlays.length > 0}
            invalidReason={zFirstInvalid?.validityReason ?? (prompt ? undefined : '等待对手操作中')}
            hasTune={Boolean(zTune)}
            onPlay={zoomedHandCard && zValidPlays.length > 0 ? () => void handlePlayHandCard(zoomedHandCard.cardId) : undefined}
            onTune={zTune ? () => void submitActionChoice(zTune) : undefined}
            onOpenDerived={(id) => setDetailTarget({ kind: 'derived', id })}
            onOpenCharacter={(id) => setDetailTarget({ kind: 'character', id })}
            onClose={() => setZoomedHandCard(null)}
          />
        );
      })()}

      <CardDetailModal
        target={detailTarget}
        catalog={catalog}
        onSelectTarget={setDetailTarget}
        onClose={() => setDetailTarget(null)}
      />
    </div>
  );
}
