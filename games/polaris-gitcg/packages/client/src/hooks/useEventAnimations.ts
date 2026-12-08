import { useEffect, useRef, useState } from 'react';
import type { GitcgGameEvent, PlayerSide } from '@gitcg/shared';
import { soundEngine } from '../audio/soundEngine';

export type AnimationSpeed = 'standard' | 'fast' | 'skip';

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

export const REACTION_NAMES: Record<number, { name: string; color: string }> = {
  101: { name: '融化', color: '#7dd3fc' },
  102: { name: '蒸发', color: '#60a5fa' },
  103: { name: '超载', color: '#fb7185' },
  104: { name: '超导', color: '#a5b4fc' },
  105: { name: '感电', color: '#c084fc' },
  106: { name: '冻结', color: '#67e8f9' },
  107: { name: '冰扩散', color: '#5eead4' },
  108: { name: '水扩散', color: '#5eead4' },
  109: { name: '火扩散', color: '#5eead4' },
  110: { name: '雷扩散', color: '#5eead4' },
  111: { name: '冰结晶', color: '#fbbf24' },
  112: { name: '水结晶', color: '#fbbf24' },
  113: { name: '火结晶', color: '#fbbf24' },
  114: { name: '雷结晶', color: '#fbbf24' },
  115: { name: '燃烧', color: '#fb923c' },
  116: { name: '绽放', color: '#86efac' },
  117: { name: '原激化', color: '#a3e635' },
  3001: { name: '月感电', color: '#c084fc' },
  3002: { name: '月绽放', color: '#86efac' },
  3003: { name: '月结晶', color: '#fbbf24' },
};

const STORAGE_SPEED = 'polaris:gitcg:animSpeed';

export function useEventAnimations(events: GitcgGameEvent[], mySide: PlayerSide | null) {
  const [speed, setSpeedState] = useState<AnimationSpeed>(() => {
    try {
      const s = localStorage.getItem(STORAGE_SPEED);
      if (s === 'fast' || s === 'skip' || s === 'standard') return s;
    } catch {
      /* ignore */
    }
    return 'standard';
  });
  const [floatingEffects, setFloatingEffects] = useState<FloatingCharEffect[]>([]);
  const [stageToast, setStageToast] = useState<StageToast | null>(null);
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
      return;
    }
    const fresh = events.filter((ev) => ev.seq > lastProcessedSeqRef.current);
    if (fresh.length === 0) return;
    lastProcessedSeqRef.current = fresh[fresh.length - 1]!.seq;

    // 仅在断线重连一次补发大量历史事件（>25条）时静音并只取尾部展示，正常单次技能连环结算完整触发
    const isBulkReplay = fresh.length > 25;
    const visualBatch = isBulkReplay ? fresh.slice(-3) : fresh;
    const durationMs = speed === 'skip' ? 0 : speed === 'fast' ? 650 : 1350;

    const newFloats: FloatingCharEffect[] = [];
    let nextToast: StageToast | null = null;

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
          }
          break;
        }
        case 'entity_removed': {
          if (ev.summary.includes('护盾') || ev.summary.includes('结晶')) {
            if (!isBulkReplay) soundEngine.play('shieldBreak');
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
          if (rx > 0 && REACTION_NAMES[rx]) {
            nextToast = {
              key: `rx-${ev.seq}`,
              title: `元素反应 · ${REACTION_NAMES[rx]!.name}`,
              subtitle: ev.summary,
              tone: 'reaction',
            };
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
            if (!isBulkReplay) soundEngine.play('reaction');
            nextToast = {
              key: `rx-${ev.seq}`,
              title: `元素反应 · ${REACTION_NAMES[rx]!.name}`,
              subtitle: ev.summary,
              tone: 'reaction',
            };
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

    if (nextToast) {
      const toastKey = nextToast.key;
      setStageToast(nextToast);
      setTimeout(() => {
        setStageToast((cur) => (cur?.key === toastKey ? null : cur));
      }, durationMs + 250);
    }
  }, [events, mySide, speed]);

  return { speed, setSpeed, floatingEffects, stageToast };
}
