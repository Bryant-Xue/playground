/**
 * 游泳31 放在统一牌桌上：
 *  - 座位：命（❤ / 🏊）、庄家头像上「庄」，敲门的人盖「敲门！」印章
 *  - 桌面中央：中间三张明牌（可点）+ 回合信息
 *  - 底部操作区：自己的三张手牌 + 全换 / 过 / 敲门（庄家：留下 / 盲换）
 * 换牌：点一张手牌，再点桌上一张明牌（顺序反过来也行）。
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { handScore, scoreLabel, type Card, type SwimShowdown, type SwimView } from '@pt/shared';
import { audio } from '../../lib/audio';
import { buzz } from '../../lib/haptics';
import { useGameEvents, useStore, type GameEvent } from '../../state/store';
import { useTableFx, type SeatInfo } from '../../components/TableStage';
import { flyBetween, seatEl } from '../../components/fly';
import { SwimCard, SwimCardBack, swimCardHtml } from './PlayingCard';

interface Picks {
  hand: string | null;
  mid: string | null;
  setHand(id: string | null): void;
  setMid(id: string | null): void;
  busy: boolean;
  send(action: Record<string, unknown>): Promise<void>;
  /** 刚换过位置的牌（桌上和自己手里），落地时亮一下，也让它等飞行的那张到了再出现 */
  fresh: string[];
  setFresh(ids: string[] | ((prev: string[]) => string[])): void;
}
const PickCtx = createContext<Picks | null>(null);
const usePicks = () => useContext(PickCtx)!;

export function SwimProvider({ children }: { children: ReactNode }) {
  const { view, act } = useStore();
  const v = view as SwimView;
  const [hand, setHand] = useState<string | null>(null);
  const [mid, setMid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<string[]>([]);
  useEffect(() => {
    setHand(null);
    setMid(null);
  }, [v.version]);
  const send = async (action: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    buzz();
    await act(action);
    setBusy(false);
  };
  // 一手一桌各选一张就立刻换
  useEffect(() => {
    if (hand && mid && v.canAct && v.phase === 'TURN') {
      void send({ type: 'swap', handCardId: hand, middleCardId: mid });
      setHand(null);
      setMid(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hand, mid]);
  return <PickCtx.Provider value={{ hand, mid, setHand, setMid, busy, send, fresh, setFresh }}>{children}</PickCtx.Provider>;
}

function Hearts({ lives, max }: { lives: number; max: number }) {
  return (
    <span className="seat-hearts" aria-label={`${lives} 条命`}>
      {Array.from({ length: Math.max(max, lives) }, (_, i) => (
        <span key={i} className={i < lives ? 'text-red-400' : 'text-white/20'}>
          ❤
        </span>
      ))}
    </span>
  );
}

export function swimSeatInfo(raw: unknown): Record<string, Partial<SeatInfo>> {
  const v = raw as SwimView;
  const out: Record<string, Partial<SeatInfo>> = {};
  const remaining = v.deadline ? v.deadline - v.serverNow : 0;
  for (const s of v.seats) {
    out[s.id] = {
      out: s.out,
      isCurrent: v.currentId === s.id && (v.phase === 'TURN' || v.phase === 'DEALER_CHOICE'),
      isWinner: v.winnerId === s.id,
      crown: v.dealerId === s.id && !s.out ? '庄' : '',
      flag: v.phase === 'DEALER_CHOICE' ? '选牌中' : v.knockerId ? '最后一手' : '思考中',
      timer: { remainingMs: remaining, totalMs: v.config.turnSeconds * 1000, key: `${v.version}-${v.currentId}` },
      meta: s.out ? (
        <span className="seat-tag tag-muted">出局</span>
      ) : (
        <>
          {s.swimming ? <span className="seat-swim">🏊 游泳</span> : <Hearts lives={s.lives} max={v.startLives} />}
          {v.knockerId === s.id && <span className="seat-tag tag-gold">敲门</span>}
        </>
      ),
    };
  }
  return out;
}

export function SwimCenter() {
  const { view: raw, me, nameOf } = useStore();
  const v = raw as SwimView;
  const picks = usePicks();
  const fx = useTableFx();
  const [sd, setSd] = useState<SwimShowdown | null>(null);
  const { fresh, setFresh } = picks;
  const canSwap = v.canAct && v.phase === 'TURN';

  useGameEvents((e: GameEvent) => {
    switch (e.type) {
      case 'ROUND_STARTED':
        audio.play('deal');
        setSd(null);
        break;
      case 'DEALER_CHOSE':
        audio.play('flip');
        fx.stamp(e.playerId as string, e.swapped ? '盲换！' : '留牌', 'muted', 1400);
        break;
      case 'SWAPPED':
      case 'SWAPPED_ALL': {
        audio.play('swap');
        const pid = e.playerId as string;
        if (e.type === 'SWAPPED_ALL') fx.stamp(pid, '全换', 'gold', 1300);
        const took = (e.type === 'SWAPPED' ? [e.took] : e.took) as Card[];
        const gave = (e.type === 'SWAPPED' ? [e.gave] : e.gave) as Card[];
        // 事件先于新局面到达：此刻页面上还是换之前的牌，可以按真实位置起飞
        const slot = (sel: string) => document.querySelector(sel);
        const middle = slot('[data-testid="middle"]');
        if (pid === me) {
          // 自己换：桌上的牌飞进手里对应的位置，手里的牌飞到桌上它要占的位置，两张交叉而过
          took.forEach((c, i) => flyBetween(slot(`[data-mid="${c.id}"]`) ?? middle, slot(`[data-hand="${gave[i]?.id}"]`), swimCardHtml(c, 54), { duration: 420, arc: 34, delay: i * 70, className: 'fly-card' }));
          gave.forEach((c, i) => flyBetween(slot(`[data-hand="${c.id}"]`), slot(`[data-mid="${took[i]?.id}"]`) ?? middle, swimCardHtml(c, 46), { duration: 420, arc: -46, delay: i * 70, className: 'fly-card' }));
        } else {
          took.forEach((c, i) => flyBetween(slot(`[data-mid="${c.id}"]`) ?? middle, seatEl(pid), swimCardHtml(null, 30), { delay: i * 80 }));
          gave.forEach((c, i) => flyBetween(seatEl(pid), slot(`[data-mid="${took[i]?.id}"]`) ?? middle, swimCardHtml(c, 40), { delay: 200 + i * 80, arc: 30, className: 'fly-card' }));
        }
        const ids = [...gave.map((c) => c.id), ...(pid === me ? took.map((c) => c.id) : [])];
        setFresh(ids);
        window.setTimeout(() => setFresh((f) => (f === ids ? [] : f)), 1800);
        break;
      }
      case 'PASSED':
        audio.play('pass');
        fx.stamp(e.playerId as string, '过', 'muted', 1100);
        break;
      case 'MIDDLE_REFRESHED':
        audio.play('refresh');
        setFresh([]);
        break;
      case 'KNOCKED':
        audio.play('knock');
        fx.stamp(e.playerId as string, '✊ 敲门！', 'danger', 2200);
        buzz([30, 60, 30]);
        break;
      case 'SHOWDOWN': {
        const s = e.showdown as SwimShowdown;
        setSd(s);
        audio.play(s.reason === 'knock' ? 'showdown' : 'thirtyone');
        fx.stamp(s.triggerId, s.reason === 'fire' ? '🔥 火！' : s.reason === 'thirtyone' ? '31！' : '亮牌', s.reason === 'knock' ? 'muted' : 'good', 2400);
        // 和亮牌弹窗的节奏一致：所有人的牌都翻开之后再扣命
        const verdictMs = showdownVerdictMs(Object.keys(s.hands).length);
        for (const id of s.losers) window.setTimeout(() => fx.plus(id, -(s.lifeLoss[id] ?? 1)), verdictMs);
        const at = verdictMs / 1000;
        if (me && s.eliminated.includes(me)) audio.play('out', { delay: at });
        else if (me && s.nowSwimming.includes(me)) audio.play('splash', { delay: at });
        else if (me && s.losers.includes(me)) audio.play('lifeLost', { delay: at });
        else if (s.nowSwimming.length) audio.play('splash', { delay: at, volume: 0.6 });
        break;
      }
      default:
    }
  });

  return (
    <>
      <span className="table-round-chip">
        第 <b>{v.round}</b> 轮 · 牌堆 {v.deckCount}
        {v.passStreak > 0 && !v.knockerId ? ` · 连过 ${v.passStreak}/${v.seats.filter((s) => !s.out).length}` : ''}
      </span>
      <div className="flex items-center gap-1.5" data-testid="middle">
        {v.middle.length === 0
          ? [0, 1, 2].map((i) => <SwimCardBack key={i} width={44} className="opacity-70" />)
          : v.middle.map((c) => {
              const selected = picks.mid === c.id;
              const preview = canSwap && picks.hand ? scoreLabel(handScore(v.hand.map((h) => (h.id === picks.hand ? c : h)), v.config.fire)) : null;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`mid-slot relative ${fresh.includes(c.id) ? 'is-fresh' : 'animate-deal-in'} ${selected ? 'is-selected' : ''}`}
                  disabled={!canSwap}
                  onClick={() => {
                    audio.play('select');
                    picks.setMid(selected ? null : c.id);
                  }}
                  data-mid={c.id}
                  data-testid={`mid-${c.id}`}
                  aria-label={`中间的牌 ${c.suit}${c.rank}`}
                >
                  <SwimCard card={c} width={44} />
                  {preview && <span className="preview-badge">→{preview}</span>}
                </button>
              );
            })}
      </div>
      {v.knockerId && <span className="table-round-chip">✊ {nameOf(v.knockerId)} 敲门了 · 最后一手</span>}
      {/* 挂到 body 上：桌面中央的容器带 transform，fixed 定位会被困在它里面（以前亮牌弹窗只有一百来像素宽） */}
      {sd && v.phase !== 'GAME_OVER' && createPortal(<ShowdownOverlay sd={sd} onClose={() => setSd(null)} />, document.body)}
    </>
  );
}

/** 亮牌弹窗里每人间隔多久翻牌；全部翻完再过一会儿宣布扣命 */
const showdownStepMs = (n: number) => Math.min(420, 2400 / Math.max(1, n));
const showdownVerdictMs = (n: number) => n * showdownStepMs(n) + 250;

function ShowdownOverlay({ sd, onClose }: { sd: SwimShowdown; onClose: () => void }) {
  const { nameOf } = useStore();
  // 从分数最低的开始逐个亮牌，最后亮最高的；全部亮完再宣布谁掉命
  const ids = Object.keys(sd.hands).sort((a, b) => sd.scores[b]! - sd.scores[a]!);
  const order = [...ids].reverse();
  const step = showdownStepMs(ids.length);
  const verdictAt = showdownVerdictMs(ids.length);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    const timers = order.map((_, i) => window.setTimeout(() => {
      setShown(i + 1);
      audio.play('flip', { volume: 0.6 });
    }, i * step));
    timers.push(window.setTimeout(() => setShown(order.length + 1), verdictAt));
    return () => timers.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sd]);
  const done = shown > order.length;
  const head = sd.reason === 'fire' ? `🔥 ${nameOf(sd.triggerId)} 三张 A——火！` : sd.reason === 'thirtyone' ? `✨ ${nameOf(sd.triggerId)} 凑到 31！` : `✊ ${nameOf(sd.triggerId)} 敲门，亮牌`;
  return (
    <div className="reveal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3" onClick={onClose} data-testid="showdown">
      <div className="reveal-card w-full max-w-sm animate-pop-in rounded-2xl border border-gold-400/40 p-3 shadow-float" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-bold text-gold-400">{head}</div>
          <button className="btn-ghost px-2 py-1 text-xs" onClick={onClose}>
            收起
          </button>
        </div>
        <div className="max-h-[56vh] space-y-1 overflow-y-auto">
          {ids.map((id) => {
            const lost = sd.losers.includes(id) && done;
            const open = order.indexOf(id) < shown;
            return (
              <div key={id} className={`flex items-center gap-2 rounded-xl px-2 py-1 transition-colors duration-300 ${lost ? 'bg-red-500/15' : 'bg-white/[0.04]'}`} data-revealed={open || undefined}>
                <span className="w-16 truncate text-xs font-semibold">{nameOf(id)}</span>
                <div className="flex gap-1">
                  {sd.hands[id]!.map((c, k) =>
                    open ? (
                      <SwimCard key={c.id} card={c} width={28} className="reveal-flip" style={{ animationDelay: `${k * 70}ms` }} />
                    ) : (
                      <SwimCardBack key={c.id} width={28} />
                    ),
                  )}
                </div>
                <span className={`ml-auto font-card text-base font-black transition-opacity duration-200 ${lost ? 'text-red-300' : 'text-gold-400'} ${open ? 'opacity-100' : 'opacity-0'}`} style={{ transitionDelay: open ? '210ms' : '0ms' }}>
                  {scoreLabel(sd.scores[id]!)}
                </span>
                <span className={`w-14 text-right text-[11px] ${done ? 'animate-pop-in' : 'invisible'}`}>
                  {sd.eliminated.includes(id) ? '💀 出局' : sd.nowSwimming.includes(id) ? '🏊 下水' : sd.losers.includes(id) ? `💔 -${sd.lifeLoss[id]}` : ''}
                </span>
              </div>
            );
          })}
        </div>
        {sd.spared && done && <div className="mt-2 text-center text-xs text-gold-400">所有人都要出局——这轮作废，大家接着游！</div>}
        <div className="mt-2 text-center text-[11px] text-white/45">马上开始下一轮…（点空白处收起）</div>
      </div>
    </div>
  );
}

export function swimStatus(raw: unknown, nameOf: (id: string | null | undefined) => string): ReactNode {
  const v = raw as SwimView;
  if (v.phase === 'SHOWDOWN') return '亮牌结算中…';
  if (v.phase === 'GAME_OVER' || v.canAct) return null;
  return (
    <>
      <span className="mr-1 inline-block animate-bounce-soft">⏳</span>
      {v.phase === 'DEALER_CHOICE' ? `${nameOf(v.dealerId)} 是庄家，正在选牌…` : `等待 ${nameOf(v.currentId)}${v.knockerId ? ' 走最后一手' : ' 换牌'}…`}
      <span className="ml-2 text-[10px] text-white/35">点头像可以互动</span>
    </>
  );
}

export function SwimDock() {
  const { view: raw, me } = useStore();
  const v = raw as SwimView;
  const picks = usePicks();
  const mine = v.seats.find((s) => s.id === me);
  const canSwap = v.canAct && v.phase === 'TURN';

  useEffect(() => {
    if (v.canAct) {
      audio.play('yourTurn');
      buzz([20, 40, 20]);
    }
  }, [v.canAct, v.round, v.currentId]);

  if (!mine || mine.out) {
    return <div className="py-4 text-center text-sm text-white/60">{mine?.out ? '你已出局，看看谁能游到最后 👀' : '你在观战'}</div>;
  }
  const allPreview = canSwap ? scoreLabel(handScore(v.middle, v.config.fire)) : null;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs text-white/60" data-testid="status">
          {v.canAct ? (v.phase === 'DEALER_CHOICE' ? '你是庄家：留下这手，还是盲换另一手？' : v.knockerId ? '有人敲门了——这是你的最后一手！' : '轮到你：点手牌 + 桌上的明牌即可换') : '你的手牌'}
        </span>
        <span className="chip font-card text-sm font-black text-gold-400" data-testid="my-score">
          {scoreLabel(v.handScore)} 分
        </span>
      </div>
      <div className="flex justify-center gap-3" data-testid="hand">
        {v.hand.map((c) => {
          const selected = picks.hand === c.id;
          const midCard = picks.mid ? v.middle.find((m) => m.id === picks.mid) : undefined;
          const preview = canSwap && midCard && !picks.hand ? scoreLabel(handScore(v.hand.map((h) => (h.id === c.id ? midCard : h)), v.config.fire)) : null;
          return (
            <button
              key={c.id}
              type="button"
              className={`hand-pick relative ${picks.fresh.includes(c.id) ? 'is-fresh' : 'animate-deal-in'} ${selected ? 'is-selected' : ''}`}
              disabled={!canSwap}
              onClick={() => {
                audio.play('select');
                picks.setHand(selected ? null : c.id);
              }}
              data-hand={c.id}
              data-testid={`hand-${c.id}`}
            >
              <SwimCard card={c} width={66} />
              {preview && <span className="preview-badge">→{preview}</span>}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {v.phase === 'DEALER_CHOICE' && v.canAct ? (
          <>
            <button className="btn-primary btn-touch col-span-2" disabled={picks.busy} onClick={() => void picks.send({ type: 'dealerKeep' })} data-testid="dealer-keep">
              留下这手
            </button>
            <button className="btn-secondary btn-touch" disabled={picks.busy} onClick={() => void picks.send({ type: 'dealerSwap' })} data-testid="dealer-swap">
              盲换
            </button>
          </>
        ) : (
          <>
            <button className="btn-secondary btn-touch whitespace-nowrap px-2" disabled={!canSwap || picks.busy} onClick={() => void picks.send({ type: 'swapAll' })} data-testid="swap-all">
              全换{allPreview ? <span className="text-[11px] opacity-70">→{allPreview}</span> : null}
            </button>
            <button className="btn-secondary btn-touch" disabled={!canSwap || picks.busy} onClick={() => void picks.send({ type: 'pass' })} data-testid="pass">
              过
            </button>
            <button
              className="challenge-btn btn-touch disabled:opacity-40"
              disabled={!v.canKnock || picks.busy}
              onClick={() => void picks.send({ type: 'knock' })}
              data-testid="knock"
              style={v.canKnock ? undefined : { animation: 'none' }}
            >
              ✊ 敲门
            </button>
          </>
        )}
      </div>
    </div>
  );
}
