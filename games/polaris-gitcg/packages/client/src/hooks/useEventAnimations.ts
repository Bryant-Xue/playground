import { useEffect, useRef, useState } from 'react';
import type { GitcgGameEvent, PlayerSide } from '@gitcg/shared';
import { soundEngine } from '../audio/soundEngine';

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

export function useEventAnimations(events: GitcgGameEvent[], mySide: PlayerSide | null) {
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
    const newDefeated: number[] = [];
    let nextToast: StageToast | null = null;
    let nextArc: AttackArcVfx | null = null;
    let nextBurst: ReactionBurstVfx | null = null;
    let nextShield: ShieldPulseVfx | null = null;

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
        case 'skill_used':
          if (!isBulkReplay) soundEngine.play('skillCast');
          if (speed !== 'reduced' && (ev.side === 0 || ev.side === 1)) {
            nextArc = { key: `arc-${ev.seq}`, attackerSide: ev.side, accent: '#f6dc9a' };
          }
          if (nextToast?.tone !== 'reaction' && nextToast?.tone !== 'victory') {
            nextToast = { key: `toast-${ev.seq}`, title: ev.summary, tone: 'card' };
          }
          break;
        case 'card_played': {
          if (!isBulkReplay) soundEngine.play('playCard');
          if (ev.summary && !ev.data?.hidden && nextToast?.tone !== 'reaction' && nextToast?.tone !== 'victory') {
            nextToast = { key: `toast-${ev.seq}`, title: ev.summary, tone: 'card' };
          }
          break;
        }
        case 'entity_created': {
          if (ev.data?.where === 2 && ev.data?.hidden) {
            if (!isBulkReplay) soundEngine.play('draw');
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

    if (durationMs === 0) return;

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
  }, [events, mySide, speed]);

  return { speed, setSpeed, floatingEffects, stageToast, attackArc, reactionBurst, shieldPulse, defeatedIds };
}
