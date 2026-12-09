import { useEffect, useRef, useState } from 'react';
import { DICE_CODE, resolveElementAsset, type GitcgGameEvent, type PlayerSide } from '@gitcg/shared';
import { soundEngine } from '../audio/soundEngine';
import type { CatalogIndex } from './useCatalog';

export type AnimationSpeed = 'standard' | 'fast' | 'reduced' | 'skip';

export interface FloatingCharEffect {
  key: string;
  targetId: number;
  text: string;
  kind: 'damage' | 'heal' | 'shield' | 'defeat';
}

export interface StageToast {
  key: string;
  title: string;
  subtitle?: string;
  tone: 'reaction' | 'round' | 'card' | 'victory' | 'defeat';
}

export interface AttackArcVfx {
  key: string;
  attackerSide: PlayerSide;
  accent: string;
}

export interface ReactionBurstVfx {
  key: string;
  reactionType: number;
  name: string;
  color: string;
  motif: 'melt' | 'vaporize' | 'overload' | 'superconduct' | 'electroCharged' | 'frozen' | 'swirl' | 'crystallize' | 'burning' | 'bloom' | 'quicken';
}

export interface ShieldPulseVfx {
  key: string;
  kind: 'gain' | 'break';
  label: string;
}

export interface DrawFlightVfx {
  key: string;
  side: PlayerSide;
  isSelf: boolean;
  index: number;
  total: number;
  delayMs: number;
}

export type ElementVfxMotif = 'cryo' | 'hydro' | 'pyro' | 'electro' | 'anemo' | 'geo' | 'dendro' | 'omni';

export interface PlayedCardVfx {
  key: string;
  side: PlayerSide;
  definitionId: number;
  cardName: string;
  elementCode: number;
  elementName: string;
  color: string;
  secondaryColor: string;
  motif: ElementVfxMotif;
}

const ELEMENT_TAG_TO_CODE: Record<string, number> = {
  GCG_TAG_ELEMENT_CRYO: DICE_CODE.CRYO,
  GCG_TAG_ELEMENT_HYDRO: DICE_CODE.HYDRO,
  GCG_TAG_ELEMENT_PYRO: DICE_CODE.PYRO,
  GCG_TAG_ELEMENT_ELECTRO: DICE_CODE.ELECTRO,
  GCG_TAG_ELEMENT_ANEMO: DICE_CODE.ANEMO,
  GCG_TAG_ELEMENT_GEO: DICE_CODE.GEO,
  GCG_TAG_ELEMENT_DENDRO: DICE_CODE.DENDRO,
};

const ELEMENT_VFX_THEME: Record<number, { motif: ElementVfxMotif; secondary: string }> = {
  [DICE_CODE.CRYO]: { motif: 'cryo', secondary: '#e0f2fe' },
  [DICE_CODE.HYDRO]: { motif: 'hydro', secondary: '#bfdbfe' },
  [DICE_CODE.PYRO]: { motif: 'pyro', secondary: '#fed7aa' },
  [DICE_CODE.ELECTRO]: { motif: 'electro', secondary: '#f3e8ff' },
  [DICE_CODE.ANEMO]: { motif: 'anemo', secondary: '#ccfbf1' },
  [DICE_CODE.GEO]: { motif: 'geo', secondary: '#fef08a' },
  [DICE_CODE.DENDRO]: { motif: 'dendro', secondary: '#dcfce7' },
  [DICE_CODE.OMNI]: { motif: 'omni', secondary: '#fef9c3' },
};

function resolveCardElementCode(
  definitionId: number,
  side: PlayerSide | undefined,
  catalog?: CatalogIndex,
  activeElementBySide?: Partial<Record<PlayerSide, number>>,
): number {
  const card = definitionId > 0 ? catalog?.actionCardMap.get(definitionId) : undefined;
  if (card) {
    for (const cost of card.playCost) {
      if (cost.type >= DICE_CODE.CRYO && cost.type <= DICE_CODE.DENDRO && cost.count > 0) {
        return cost.type;
      }
    }
    for (const tag of card.tags) {
      const code = ELEMENT_TAG_TO_CODE[tag];
      if (code) return code;
    }
    if (card.relatedCharacterId) {
      const ch = catalog?.charMap.get(card.relatedCharacterId);
      if (ch && ch.element >= DICE_CODE.CRYO && ch.element <= DICE_CODE.DENDRO) {
        return ch.element;
      }
    }
    if (card.tags.includes('GCG_TAG_LEGEND')) {
      return DICE_CODE.OMNI;
    }
  }
  const activeEl = side === 0 || side === 1 ? activeElementBySide?.[side] : undefined;
  if (activeEl && activeEl >= DICE_CODE.CRYO && activeEl <= DICE_CODE.DENDRO) {
    return activeEl;
  }
  return DICE_CODE.OMNI;
}

export const REACTION_NAMES: Record<
  number,
  { name: string; color: string; motif: ReactionBurstVfx['motif'] }
> = {
  101: { name: '融化', color: '#7dd3fc', motif: 'melt' },
  102: { name: '蒸发', color: '#60a5fa', motif: 'vaporize' },
  103: { name: '超载', color: '#fb7185', motif: 'overload' },
  104: { name: '超导', color: '#a5b4fc', motif: 'superconduct' },
  105: { name: '感电', color: '#c084fc', motif: 'electroCharged' },
  106: { name: '冻结', color: '#67e8f9', motif: 'frozen' },
  107: { name: '冰扩散', color: '#5eead4', motif: 'swirl' },
  108: { name: '水扩散', color: '#5eead4', motif: 'swirl' },
  109: { name: '火扩散', color: '#5eead4', motif: 'swirl' },
  110: { name: '雷扩散', color: '#5eead4', motif: 'swirl' },
  111: { name: '冰结晶', color: '#fbbf24', motif: 'crystallize' },
  112: { name: '水结晶', color: '#fbbf24', motif: 'crystallize' },
  113: { name: '火结晶', color: '#fbbf24', motif: 'crystallize' },
  114: { name: '雷结晶', color: '#fbbf24', motif: 'crystallize' },
  115: { name: '燃烧', color: '#fb923c', motif: 'burning' },
  116: { name: '绽放', color: '#86efac', motif: 'bloom' },
  117: { name: '原激化', color: '#a3e635', motif: 'quicken' },
  3001: { name: '月感电', color: '#c084fc', motif: 'electroCharged' },
  3002: { name: '月绽放', color: '#86efac', motif: 'bloom' },
  3003: { name: '月结晶', color: '#fbbf24', motif: 'crystallize' },
};

const STORAGE_SPEED = 'polaris:gitcg:animSpeed';

export function useEventAnimations(
  events: GitcgGameEvent[],
  mySide: PlayerSide | null,
  options?: {
    catalog?: CatalogIndex;
    activeElementBySide?: Partial<Record<PlayerSide, number>>;
  },
) {
  const catalog = options?.catalog;
  const activeElementBySide = options?.activeElementBySide;

  const [speed, setSpeedState] = useState<AnimationSpeed>(() => {
    try {
      const s = localStorage.getItem(STORAGE_SPEED);
      if (s === 'fast' || s === 'skip' || s === 'reduced' || s === 'standard') return s;
      if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        return 'reduced';
      }
    } catch {
      /* ignore */
    }
    return 'standard';
  });
  const [floatingEffects, setFloatingEffects] = useState<FloatingCharEffect[]>([]);
  const [stageToast, setStageToast] = useState<StageToast | null>(null);
  const [attackArc, setAttackArc] = useState<AttackArcVfx | null>(null);
  const [reactionBurst, setReactionBurst] = useState<ReactionBurstVfx | null>(null);
  const [shieldPulse, setShieldPulse] = useState<ShieldPulseVfx | null>(null);
  const [drawFlights, setDrawFlights] = useState<DrawFlightVfx[]>([]);
  const [playedCardVfx, setPlayedCardVfx] = useState<PlayedCardVfx | null>(null);
  const [defeatedIds, setDefeatedIds] = useState<number[]>([]);
  const lastProcessedSeqRef = useRef<number>(0);

  const setSpeed = (next: AnimationSpeed) => {
    setSpeedState(next);
    try {
      localStorage.setItem(STORAGE_SPEED, next);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (events.length === 0) {
      lastProcessedSeqRef.current = 0;
      setFloatingEffects([]);
      setStageToast(null);
      setAttackArc(null);
      setReactionBurst(null);
      setShieldPulse(null);
      setDrawFlights([]);
      setPlayedCardVfx(null);
      setDefeatedIds([]);
      return;
    }
    const fresh = events.filter((ev) => ev.seq > lastProcessedSeqRef.current);
    if (fresh.length === 0) return;
    lastProcessedSeqRef.current = fresh[fresh.length - 1]!.seq;

    const isBulkReplay = fresh.length > 25;
    const visualBatch = isBulkReplay ? fresh.slice(-3) : fresh;
    const durationMs = speed === 'skip' ? 0 : speed === 'reduced' ? 450 : speed === 'fast' ? 650 : 1350;

    const newFloats: FloatingCharEffect[] = [];
    const newDrawEvents: GitcgGameEvent[] = [];
    const newDefeated: number[] = [];
    let nextToast: StageToast | null = null;
    let nextArc: AttackArcVfx | null = null;
    let nextBurst: ReactionBurstVfx | null = null;
    let nextShield: ShieldPulseVfx | null = null;
    let nextPlayedCard: PlayedCardVfx | null = null;

    for (const ev of visualBatch) {
      switch (ev.type) {
        case 'round_started':
          if (!isBulkReplay) soundEngine.play('roundStart');
          if (nextToast?.tone !== 'reaction' && nextToast?.tone !== 'victory') {
            nextToast = { key: `toast-${ev.seq}`, title: '新回合开始', tone: 'round' };
          }
          break;
        case 'dice_updated':
          if (!isBulkReplay) soundEngine.play('diceRoll');
          break;
        case 'active_switched':
          if (!isBulkReplay) soundEngine.play('switchActive');
          break;
        case 'skill_used': {
          if (!isBulkReplay) soundEngine.play('skillCast');
          if (speed !== 'reduced' && (ev.side === 0 || ev.side === 1)) {
            const activeEl = activeElementBySide?.[ev.side];
            const accent = activeEl ? resolveElementAsset(activeEl).color : '#f6dc9a';
            nextArc = { key: `arc-${ev.seq}`, attackerSide: ev.side, accent };
          }
          if (nextToast?.tone !== 'reaction' && nextToast?.tone !== 'victory') {
            nextToast = { key: `toast-${ev.seq}`, title: ev.summary, tone: 'card' };
          }
          break;
        }
        case 'card_played': {
          // 跳过换牌放回牌库等非出牌移动（toWhere === PILE(1)）
          if (ev.data?.toWhere === 1) break;
          const defId = Number(ev.data?.definitionId ?? 0);
          const isExplicitPlay = ev.data?.reason === 1 || defId > 0 || ev.data?.fromWhere === 2;
          if (!isExplicitPlay) break;
          if (!isBulkReplay) soundEngine.play('playCard');
          if (ev.summary && !ev.data?.hidden && nextToast?.tone !== 'reaction' && nextToast?.tone !== 'victory') {
            nextToast = { key: `toast-${ev.seq}`, title: ev.summary, tone: 'card' };
          }
          if (!ev.data?.hidden && defId > 0 && (ev.side === 0 || ev.side === 1)) {
            const elementCode = resolveCardElementCode(defId, ev.side, catalog, activeElementBySide);
            const elMeta = resolveElementAsset(elementCode);
            const theme = ELEMENT_VFX_THEME[elementCode] ?? ELEMENT_VFX_THEME[DICE_CODE.OMNI]!;
            const cardName =
              (defId > 0 ? catalog?.actionCardMap.get(defId)?.name : undefined) ??
              ev.summary?.replace(/^P\d+\s*(?:打出|移动)\s*/, '').trim() ??
              '行动牌';
            nextPlayedCard = {
              key: `play-${ev.seq}`,
              side: ev.side,
              definitionId: defId,
              cardName,
              elementCode,
              elementName: elMeta.name,
              color: elMeta.color,
              secondaryColor: theme.secondary,
              motif: theme.motif,
            };
          }
          break;
        }
        case 'entity_created': {
          const isDrawToHand = ev.data?.toWhere === 2 || ev.data?.where === 2;
          if (isDrawToHand && (ev.side === 0 || ev.side === 1)) {
            newDrawEvents.push(ev);
          } else if (ev.summary.includes('护盾') || ev.summary.includes('结晶')) {
            if (!isBulkReplay) soundEngine.play('shieldGain');
            nextShield = { key: `sh-${ev.seq}`, kind: 'gain', label: '护盾生成' };
          } else if (ev.summary.includes('召唤')) {
            nextToast = nextToast ?? { key: `sm-${ev.seq}`, title: ev.summary, tone: 'card' };
          }
          break;
        }
        case 'entity_removed': {
          if (ev.summary.includes('护盾') || ev.summary.includes('结晶')) {
            if (!isBulkReplay) soundEngine.play('shieldBreak');
            nextShield = { key: `shb-${ev.seq}`, kind: 'break', label: '护盾消耗 / 破碎' };
          } else if (ev.data?.where === 2) {
            if (!isBulkReplay) soundEngine.play('discard');
          }
          break;
        }
        case 'damage': {
          const val = Number(ev.data?.value ?? 0);
          const targetId = Number(ev.data?.targetId ?? 0);
          const rx = Number(ev.data?.reactionType ?? 0);
          const defeated = Boolean(ev.data?.causeDefeated);
          if (!isBulkReplay) {
            if (defeated) soundEngine.play('defeat');
            else if (rx > 0) soundEngine.play('reaction');
            else soundEngine.play('damage');
          }
          if (targetId && val > 0) {
            newFloats.push({
              key: `dmg-${ev.seq}-${targetId}`,
              targetId,
              text: defeated ? `-${val} 击倒!` : `-${val}`,
              kind: defeated ? 'defeat' : 'damage',
            });
          }
          if (defeated && targetId) newDefeated.push(targetId);
          if (rx > 0 && REACTION_NAMES[rx]) {
            const meta = REACTION_NAMES[rx]!;
            nextToast = {
              key: `rx-${ev.seq}`,
              title: `元素反应 · ${meta.name}`,
              subtitle: ev.summary,
              tone: 'reaction',
            };
            if (speed !== 'reduced') {
              nextBurst = { key: `burst-${ev.seq}`, reactionType: rx, name: meta.name, color: meta.color, motif: meta.motif };
            }
          }
          break;
        }
        case 'heal': {
          const val = Number(ev.data?.value ?? 0);
          const targetId = Number(ev.data?.targetId ?? 0);
          if (!isBulkReplay) soundEngine.play('heal');
          if (targetId && val > 0) {
            newFloats.push({
              key: `heal-${ev.seq}-${targetId}`,
              targetId,
              text: `+${val}`,
              kind: 'heal',
            });
          }
          break;
        }
        case 'aura_applied': {
          const rx = Number(ev.data?.reactionType ?? 0);
          if (rx > 0 && REACTION_NAMES[rx]) {
            const meta = REACTION_NAMES[rx]!;
            if (!isBulkReplay) soundEngine.play('reaction');
            nextToast = {
              key: `rx-${ev.seq}`,
              title: `元素反应 · ${meta.name}`,
              subtitle: ev.summary,
              tone: 'reaction',
            };
            if (speed !== 'reduced') {
              nextBurst = { key: `burst-${ev.seq}`, reactionType: rx, name: meta.name, color: meta.color, motif: meta.motif };
            }
          }
          break;
        }
        case 'game_ended': {
          const winner = ev.side ?? ev.data?.winner;
          const isWin = mySide !== null && winner === mySide;
          if (!isBulkReplay) soundEngine.play(isWin ? 'victory' : 'defeatMatch');
          nextToast = {
            key: `end-${ev.seq}`,
            title: isWin ? '对局胜利！' : '对局结束',
            subtitle: ev.summary,
            tone: isWin ? 'victory' : 'defeat',
          };
          break;
        }
        default:
          break;
      }
    }

    if (newDrawEvents.length > 0 && !isBulkReplay) {
      soundEngine.play('draw');
    }

    if (durationMs === 0) return;

    if (newDrawEvents.length > 0 && speed !== 'reduced') {
      const capped = newDrawEvents.slice(-5);
      const staggerMs = speed === 'fast' ? 55 : 95;
      const flights: DrawFlightVfx[] = capped.map((ev, idx) => ({
        key: `draw-${ev.seq}-${idx}`,
        side: ev.side as PlayerSide,
        isSelf: mySide !== null && ev.side === mySide,
        index: idx,
        total: capped.length,
        delayMs: idx * staggerMs,
      }));
      setDrawFlights((prev) => [...prev, ...flights].slice(-8));
      const flightKeys = new Set(flights.map((f) => f.key));
      setTimeout(() => {
        setDrawFlights((prev) => prev.filter((f) => !flightKeys.has(f.key)));
      }, durationMs + capped.length * staggerMs);
    }

    if (nextPlayedCard) {
      const playKey = nextPlayedCard.key;
      setPlayedCardVfx(nextPlayedCard);
      setTimeout(() => setPlayedCardVfx((cur) => (cur?.key === playKey ? null : cur)), durationMs);
    }

    if (newFloats.length > 0) {
      setFloatingEffects((prev) => [...prev, ...newFloats].slice(-12));
      const keys = new Set(newFloats.map((f) => f.key));
      setTimeout(() => {
        setFloatingEffects((prev) => prev.filter((f) => !keys.has(f.key)));
      }, durationMs);
    }

    if (newDefeated.length > 0) {
      setDefeatedIds(newDefeated);
      setTimeout(() => setDefeatedIds([]), durationMs);
    }

    if (nextArc) {
      const arcKey = nextArc.key;
      setAttackArc(nextArc);
      setTimeout(() => setAttackArc((cur) => (cur?.key === arcKey ? null : cur)), Math.min(700, durationMs));
    }

    if (nextBurst) {
      const burstKey = nextBurst.key;
      setReactionBurst(nextBurst);
      setTimeout(() => setReactionBurst((cur) => (cur?.key === burstKey ? null : cur)), durationMs);
    }

    if (nextShield) {
      const shKey = nextShield.key;
      setShieldPulse(nextShield);
      setTimeout(() => setShieldPulse((cur) => (cur?.key === shKey ? null : cur)), durationMs);
    }

    if (nextToast) {
      const toastKey = nextToast.key;
      setStageToast(nextToast);
      setTimeout(() => {
        setStageToast((cur) => (cur?.key === toastKey ? null : cur));
      }, durationMs + 250);
    }
  }, [events, mySide, speed, catalog, activeElementBySide]);

  return {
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
  };
}
