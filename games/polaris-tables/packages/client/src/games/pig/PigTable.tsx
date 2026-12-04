/**
 * 贪心猪放在统一牌桌上：
 *  - 座位：总分（到目标的进度）+ 当前玩家本回合攒的分
 *  - 桌面中央：骰子 + 本回合分 + 目标 / 最后一轮提示
 *  - 底部操作区：掷骰 / 收手 + 提示
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { bustChance, type PigView } from '@pt/shared';
import { audio } from '../../lib/audio';
import { buzz } from '../../lib/haptics';
import { DICE_STAGGER_MS, useGameEvents, useStore, type GameEvent } from '../../state/store';
import { useTableFx, type SeatInfo } from '../../components/TableStage';
import { Dice3D, type Dice3DHandle } from './Dice3D';

export function pigSeatInfo(raw: unknown): Record<string, Partial<SeatInfo>> {
  const v = raw as PigView;
  const out: Record<string, Partial<SeatInfo>> = {};
  const remaining = v.deadline ? v.deadline - v.serverNow : 0;
  for (const s of v.seats) {
    const current = v.currentId === s.id && v.phase === 'TURN';
    const pct = Math.min(100, Math.round((s.score / v.target) * 100));
    out[s.id] = {
      out: s.left,
      isCurrent: current,
      isWinner: v.winnerId === s.id,
      flag: v.finalQueue ? '最后一回合' : '掷骰中',
      timer: { remainingMs: remaining, totalMs: v.config.turnSeconds * 1000, key: `${v.version}-${v.currentId}` },
      meta: (
        <>
          <span className="seat-cards" title={`总分 ${s.score} / ${v.target}`} data-testid={`score-${s.nickname}`}>
            <span className="relative inline-block h-2 w-8 overflow-hidden rounded-full bg-black/40 align-middle">
              <span className="absolute inset-y-0 left-0 rounded-full bg-gold-400" style={{ width: `${pct}%` }} />
            </span>
            {s.score}
          </span>
          {current && v.turnTotal > 0 && <span className="seat-tag tag-gold">+{v.turnTotal}</span>}
          {v.triggerId === s.id && <span className="seat-tag tag-good">🏁</span>}
        </>
      ),
    };
  }
  return out;
}

/** 底部「掷骰」按钮按住时通知桌上的骰子一起抖（摇骰子） */
const shakeListeners = new Set<(on: boolean) => void>();
function emitShake(on: boolean): void {
  for (const fn of shakeListeners) fn(on);
}

interface Burst {
  id: number;
  icons: string[];
  bad: boolean;
}

export function PigCenter() {
  const { view: raw, me, nameOf } = useStore();
  const v = raw as PigView;
  const fx = useTableFx();
  const dice = [useRef<Dice3DHandle>(null), useRef<Dice3DHandle>(null)];
  const [landing, setLanding] = useState(false);
  const [shownTotal, setShownTotal] = useState(v.turnTotal);
  const [popKey, setPopKey] = useState(0);
  const [bad, setBad] = useState(false);
  const [burst, setBurst] = useState<Burst | null>(null);
  // 每一掷一个序号：被下一掷打断的旧动画，它的落地回调不再出声 / 揭晓
  const rollSeq = useRef(0);
  // 最近一次完整停稳的一掷（序号:点数），端到端测试用它在停稳的那一刻核对朝上的面
  const [settled, setSettled] = useState('');
  const size = v.dice === 2 ? 50 : 60;
  const initial = v.lastRoll?.dice ?? (v.dice === 2 ? [6, 5] : [6]);

  // 没在播动画时，回合分以服务端为准
  useEffect(() => {
    if (!landing) setShownTotal(v.turnTotal);
  }, [v.turnTotal, landing]);

  // 按住掷骰：骰子被拿起来在手里摇。哗啦声和震动由骰子的动作触发（手腕每次折返一下），越摇越响
  useEffect(() => {
    const onShake = (on: boolean) => {
      const two = Boolean(dice[1]?.current);
      dice.forEach((d, i) =>
        d.current?.shake(on, {
          index: i,
          spread: two ? (i ? 1 : -1) : 0,
          onTick:
            i === 0
              ? (charge) => {
                  audio.play('dieRattle', { volume: 0.5 + 0.5 * charge });
                  buzz(6 + Math.round(6 * charge));
                }
              : undefined,
        }),
      );
      if (on) audio.play('dieRattle', { volume: 0.5 });
    };
    shakeListeners.add(onShake);
    return () => {
      shakeListeners.delete(onShake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showBurst = (icons: string[], isBad: boolean) => {
    const id = Date.now();
    setBurst({ id, icons, bad: isBad });
    window.setTimeout(() => setBurst((b) => (b?.id === id ? null : b)), 1000);
  };

  useGameEvents((e: GameEvent) => {
    if (e.type === 'ROLLED') {
      const values = e.dice as number[];
      const outcome = e.outcome as string;
      const pid = e.playerId as string;
      const total = e.turnTotal as number;
      // 从掷骰人的座位方向飞进来
      const seat = fx.seatPos(pid);
      const c = fx.center();
      const from = seat ? { x: (seat.x - c.x) * 0.8, y: (seat.y - c.y) * 0.8 } : { x: 0, y: 120 };
      const seq = (rollSeq.current += 1);
      setLanding(true);
      setBad(false);
      audio.play('dieThrow');
      const two = values.length === 2;
      const jitter = (n: number) => (Math.random() - 0.5) * 2 * n;
      values.forEach((value, i) => {
        // 停稳的位置略有随机；双骰第一次落地往中间靠、碰一下再弹开
        const rest = { x: jitter(4) + (two ? (i ? 3 : -3) : 0), y: jitter(4) };
        const meet = two ? { x: (i ? -1 : 1) * (9 + size * 0.1), y: jitter(3) } : { x: rest.x + jitter(9), y: rest.y + jitter(5) };
        void dice[i]?.current?.throw(value, { x: from.x + (i ? 24 : -10), y: from.y + (i ? -16 : 8) }, {
          delay: i * DICE_STAGGER_MS,
          rest,
          meet,
          onLand: (k) => {
            if (seq !== rollSeq.current) return;
            if (k < 2) {
              if (i === 0) audio.play('dieBounce', { volume: k === 0 ? 1 : 0.55 });
              else if (k === 0) audio.play('dieClack');
              if (i === 0 && k === 0 && pid === me) buzz(12);
              return;
            }
            if (i !== values.length - 1) return;
            // 全部停稳：揭晓
            audio.play('diceLand', { param: Math.max(...values) === 1 || outcome !== 'add' ? 1 : Math.max(...values) });
            setLanding(false);
            setSettled(`${seq}:${values.join(',')}`);
            if (outcome === 'bust' || outcome === 'wipe') {
              setBad(true);
              audio.play(outcome === 'wipe' ? 'wipe' : 'bust', { delay: 0.05 });
              showBurst(['🐽', '💨', '🐽', '💢', '🐽', '💨'], true);
              fx.stamp(pid, outcome === 'wipe' ? '蛇眼！清零' : '🐽 白干！', 'danger', 2000);
              fx.shake(pid);
              if (pid === me) buzz([60, 40, 90]);
              setShownTotal(0);
            } else {
              const sum = values.reduce((a, b) => a + b, 0);
              const doubles = values.length === 2 && values[0] === values[1];
              if (sum >= (values.length === 2 ? 10 : 6) || doubles) {
                audio.play('hold', { volume: 0.5 });
                showBurst(doubles ? ['✨', '⭐', '✨', '🌟', '✨', '⭐'] : ['✨', '⭐', '✨', '✨'], false);
              } else showBurst([], false);
              setShownTotal(total);
              setPopKey((k) => k + 1);
            }
          },
        });
      });
    } else if (e.type === 'HELD') {
      audio.play('hold');
      fx.plus(e.playerId as string, e.gained as number);
      fx.stamp(e.playerId as string, '收手', 'good', 1300);
    } else if (e.type === 'FINAL_ROUND') {
      audio.play('finalRound');
      fx.stamp(e.triggerId as string, '🏁 到终点！', 'good', 2400);
    }
  });

  return (
    <>
      <span className="table-round-chip">
        {v.finalQueue ? (
          <>
            🏁 <b>最后一轮</b> · {nameOf(v.triggerId)} 已到终点
          </>
        ) : (
          <>
            目标 <b>{v.target}</b> 分 · {v.dice === 2 ? '双骰' : '单骰'}
          </>
        )}
      </span>
      <div className="relative flex items-center gap-4 py-2" data-testid="dice" data-settled={settled}>
        {initial.slice(0, v.dice).map((d, i) => (
          <Dice3D key={i} ref={dice[i]} size={size} initial={d} bad={bad && (v.lastRoll?.dice[i] === 1 || v.dice === 1)} />
        ))}
        {burst && (
          <div key={burst.id}>
            <div className={`dice-ring ${burst.bad ? 'is-bad' : ''}`} />
            <div className="dice-burst">
              {burst.icons.map((icon, i) => {
                const angle = (i / Math.max(1, burst.icons.length)) * Math.PI * 2;
                return (
                  <span key={i} style={{ '--tx': `${Math.cos(angle) * 58}px`, '--ty': `${Math.sin(angle) * 40 - 18}px`, '--rot': `${(i % 2 ? 1 : -1) * 40}deg`, animationDelay: `${i * 25}ms` } as CSSProperties}>
                    {icon}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <span className={`pile-count-chip ${shownTotal > 0 && !landing ? 'is-active' : ''}`}>
        本回合{' '}
        <span key={popKey} className={popKey ? 'count-pop' : ''} data-testid="turn-total">
          {landing ? '…' : shownTotal}
        </span>{' '}
        分
      </span>
    </>
  );
}

export function pigStatus(raw: unknown, nameOf: (id: string | null | undefined) => string): ReactNode {
  const v = raw as PigView;
  if (v.phase === 'GAME_OVER' || v.canRoll) return null;
  return (
    <>
      <span className="mr-1 inline-block animate-bounce-soft">⏳</span>等待 {nameOf(v.currentId)} 掷骰…
      <span className="ml-2 text-[10px] text-white/35">点头像可以互动</span>
    </>
  );
}

export function PigDock() {
  const { view: raw, me, act, rolling } = useStore();
  const v = raw as PigView;
  const [busy, setBusy] = useState(false);
  // 骰子还在空中时画面是落地前的旧局面，不能据此再掷
  const myTurn = v.canRoll && !rolling;

  useEffect(() => {
    if (myTurn && v.turnTotal === 0) {
      audio.play('yourTurn');
      buzz([20, 40, 20]);
    }
  }, [myTurn, v.turnNo]); // eslint-disable-line react-hooks/exhaustive-deps

  const [holding, setHolding] = useState(false);
  const send = async (type: 'roll' | 'hold') => {
    if (busy) return;
    setBusy(true);
    buzz();
    await act({ type });
    // 骰子飞行 + 落地约 1.3 秒，播完再允许下一掷
    window.setTimeout(() => setBusy(false), type === 'roll' ? 1350 : 250);
  };
  const startShake = () => {
    if (!myTurn || busy || holding) return;
    setHolding(true);
    emitShake(true);
  };
  const release = (roll: boolean) => {
    if (!holding) return;
    setHolding(false);
    emitShake(false);
    if (roll) void send('roll');
  };
  const best = Math.max(0, ...v.seats.filter((s) => s.id !== me && !s.left).map((s) => s.score));
  const myScore = v.seats.find((s) => s.id === me)?.score ?? 0;
  let hint = '轮到别人时，点头像可以起哄';
  if (myTurn) {
    if (v.finalQueue) hint = myScore + v.turnTotal > best ? '已经超过最高分了，可以收手' : `最后一回合：要超过 ${best} 分`;
    else if (myScore + v.turnTotal >= v.target) hint = '收手就到终点了！';
    else hint = `按住摇一摇，松手掷出 · 爆掉概率 ${Math.round(bustChance(v.dice) * 100)}%`;
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1 text-xs">
        <span className={`min-w-0 ${myTurn ? 'text-gold-400' : 'text-white/55'}`} data-testid="status">
          {hint}
        </span>
        <span className="chip shrink-0 whitespace-nowrap">
          我的总分 <b className="ml-1 font-card text-gold-400">{myScore}</b>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          className="btn-primary btn-touch select-none text-lg"
          disabled={!myTurn || busy}
          onPointerDown={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            startShake();
          }}
          onPointerUp={() => release(true)}
          onPointerCancel={() => release(false)}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
              e.preventDefault();
              if (myTurn && !busy) void send('roll');
            }
          }}
          onContextMenu={(e) => e.preventDefault()}
          data-testid="roll"
        >
          <span className={holding ? 'roll-hold inline-block' : 'inline-block'}>🎲</span> {holding ? '松手掷出！' : '按住摇骰'}
        </button>
        <button className="challenge-btn btn-touch text-lg disabled:opacity-40" style={v.canHold ? undefined : { animation: 'none' }} disabled={!v.canHold || busy || rolling} onClick={() => void send('hold')} data-testid="hold">
          💰 收手{v.canHold ? ` +${v.turnTotal}` : ''}
        </button>
      </div>
      <div className="text-center text-[10px] text-white/40">{v.dice === 2 ? '双骰：一个 1 回合清零，两个 1 总分也清零' : '掷出 1（猪鼻子）本回合清零'}</div>
    </div>
  );
}
