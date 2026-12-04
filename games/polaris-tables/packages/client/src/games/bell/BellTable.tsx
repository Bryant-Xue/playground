/**
 * 夜市抢铃放在统一牌桌上：
 *  - 座位：手里剩几张；每人翻开的牌摆在自己面前（座位和桌心之间）
 *  - 桌面中央：大铃铛（手机点它，电脑按空格）
 *  - 底部操作区：翻牌按钮（F / 回车）+ 规则提示
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BellView } from '@pt/shared';
import { audio } from '../../lib/audio';
import { buzz } from '../../lib/haptics';
import { useGameEvents, useStore, type GameEvent } from '../../state/store';
import { useTableFx, type Pt, type SeatInfo } from '../../components/TableStage';
import { flyBetween, seatEl } from '../../components/fly';
import { BellCardView, bellCardHtml } from './BellCardView';

export function bellSeatInfo(raw: unknown): Record<string, Partial<SeatInfo>> {
  const v = raw as BellView;
  const out: Record<string, Partial<SeatInfo>> = {};
  const remaining = v.deadline ? v.deadline - v.serverNow : 0;
  for (const s of v.seats) {
    out[s.id] = {
      out: s.out,
      isCurrent: v.currentId === s.id && v.phase === 'PLAY',
      isWinner: v.winnerId === s.id,
      flag: '翻牌',
      timer: { remainingMs: remaining, totalMs: v.config.flipSeconds * 1000, key: `${v.version}-${v.currentId}` },
      meta: s.out ? (
        <span className="seat-tag tag-muted">出局</span>
      ) : (
        <span className="seat-cards" data-testid={`pile-${s.nickname}`}>
          <span className="seat-cards-icon" />
          {s.pile}
        </span>
      ),
    };
  }
  return out;
}

/** 每人翻开的牌摆在自己面前 */
export function bellSeatExtra(view: unknown) {
  const v = view as BellView;
  return (seat: SeatInfo, _pos: Pt, toward: (t: number) => Pt, size: { w: number; h: number }): ReactNode => {
    const s = v.seats.find((x) => x.id === seat.id);
    if (!s || (!s.top && s.out)) return null;
    const p = toward(0.44);
    const w = Math.round(Math.max(30, Math.min(48, Math.min(size.w, size.h * 1.6) * 0.085)));
    return (
      <div className="seat-extra" style={{ left: p.x, top: p.y }} data-testid={`top-${seat.nickname}`}>
        <div key={s.top?.id ?? 'none'} className="animate-flip-in">
          {s.top ? <BellCardView card={s.top} width={w} /> : <div className="table-empty-slot" style={{ width: w, height: w * 1.38 }} />}
        </div>
        {s.faceUpCount > 1 && <span className="absolute -bottom-1.5 -right-2 rounded-full bg-black/70 px-1 text-[9px] text-white/80">×{s.faceUpCount}</span>}
      </div>
    );
  };
}

/** 一次拍铃的判定结果（展示在铃铛下面，直到下一张牌翻开） */
type Verdict =
  | { kind: 'won'; id: number; playerId: string; reason: 'pair' | 'rush'; count: number; reactionMs: number | null; lags: [string, number][] }
  | { kind: 'wrong'; id: number; playerId: string; reason: 'boss' | 'none' };

function VerdictPanel({ verdict, me, nameOf }: { verdict: Verdict; me: string | null; nameOf: (id: string | null | undefined) => string }) {
  const who = (id: string) => (id === me ? '你' : nameOf(id));
  if (verdict.kind === 'wrong') {
    return (
      <div key={verdict.id} className="bell-verdict is-wrong animate-pop-in" data-testid="bell-verdict">
        <div className="bell-verdict-head">❌ {who(verdict.playerId)} 拍错了</div>
        <div className="bell-verdict-sub">{verdict.reason === 'boss' ? '🧑‍🍳 老板在场，不能拍' : '桌上没有对子 / 抢购'} · 罚给每人 1 张</div>
      </div>
    );
  }
  const myLag = verdict.lags.find(([id]) => id === me)?.[1];
  return (
    <div key={verdict.id} className="bell-verdict animate-pop-in" data-testid="bell-verdict">
      <div className="bell-verdict-head">
        🔔 {who(verdict.playerId)} {verdict.reason === 'rush' ? '抢到抢购' : '拍中对子'} · 收 {verdict.count} 张
      </div>
      {verdict.reactionMs !== null && <div className="bell-verdict-sub">反应 <b>{verdict.reactionMs}</b> 毫秒</div>}
      {verdict.lags.length > 0 && (
        <div className="bell-verdict-race">
          {verdict.lags.slice(0, 3).map(([id, lag]) => (
            <span key={id} className={id === me ? 'is-me' : ''}>
              {who(id)} 慢 <b>{lag}</b>ms
            </span>
          ))}
        </div>
      )}
      {verdict.playerId === me && verdict.lags.length > 0 && <div className="bell-verdict-me is-good">险胜！比第二名快 {verdict.lags[0]![1]} 毫秒</div>}
      {myLag !== undefined && <div className="bell-verdict-me">差一点！你慢了 {myLag} 毫秒（已扣除网络延迟）</div>}
    </div>
  );
}

export function BellCenter() {
  const { view: raw, me, act, nameOf } = useStore();
  const v = raw as BellView;
  const fx = useTableFx();
  const [ringing, setRinging] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  /** 每按一下铃铛出一圈涟漪 */
  const [ripples, setRipples] = useState<number[]>([]);

  useGameEvents((e: GameEvent) => {
    switch (e.type) {
      case 'FLIPPED':
        audio.play('flip');
        setVerdict(null);
        break;
      case 'RING_OPEN':
        audio.play('bell');
        break;
      case 'RING_WON': {
        const id = e.playerId as string;
        audio.play(id === me ? 'win-ring' : 'collect');
        fx.stamp(id, e.reason === 'rush' ? '🔔 抢到了！' : '🔔 拍中！', 'good', 1800);
        fx.plus(id, e.count as number);
        for (const s of v.seats) if (s.top && s.id !== id) flyBetween(document.querySelector(`[data-testid="top-${s.nickname}"]`), seatEl(id), bellCardHtml(s.top, 32), { duration: 480 });
        if (id === me) buzz([30, 40, 30]);
        setVerdict({
          kind: 'won',
          id: Date.now(),
          playerId: id,
          reason: e.reason as 'pair' | 'rush',
          count: e.count as number,
          reactionMs: (e.reactionMs as number | null | undefined) ?? null,
          lags: Object.entries((e.lags as Record<string, number> | undefined) ?? {}).sort((a, b) => a[1] - b[1]),
        });
        break;
      }
      case 'RING_WRONG': {
        const id = e.playerId as string;
        audio.play('wrong');
        fx.stamp(id, e.reason === 'boss' ? '🧑‍🍳 老板在看！' : '❌ 拍错！', 'danger', 1800);
        fx.shake(id);
        for (const target of Object.keys((e.paid as Record<string, number>) ?? {})) flyBetween(seatEl(id), seatEl(target), bellCardHtml(null, 26), { duration: 420 });
        if (id === me) buzz([80, 50, 80]);
        setVerdict({ kind: 'wrong', id: Date.now(), playerId: id, reason: e.reason as 'boss' | 'none' });
        break;
      }
      case 'PLAYER_OUT':
        audio.play('out');
        fx.stamp(e.playerId as string, '出局', 'muted', 1800);
        break;
      default:
    }
  });

  const ring = async () => {
    if (!v.canRing || ringing) return;
    setRinging(true);
    const rid = Date.now();
    setRipples((r) => [...r.slice(-2), rid]);
    window.setTimeout(() => setRipples((r) => r.filter((x) => x !== rid)), 650);
    buzz(35);
    audio.play('bell');
    await act({ type: 'ring' });
    window.setTimeout(() => setRinging(false), 250);
  };
  const ringRef = useRef(ring);
  ringRef.current = ring;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.tagName === 'INPUT') return;
      if (ev.code === 'Space') {
        ev.preventDefault();
        void ringRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    // 判定结果挂在铃铛下方、不占布局：铃铛的位置永远不动，不会在大家伸手去拍时跳一下
    <div className="relative">
      <button
        className={`bell-button h-[clamp(72px,21vw,100px)] w-[clamp(72px,21vw,100px)] ${ringing ? 'is-pressed' : ''} ${v.ringWindowOpen ? 'animate-shake' : ''}`}
        onPointerDown={(e) => {
          e.preventDefault();
          void ring();
        }}
        disabled={!v.canRing}
        aria-label="拍铃"
        data-testid="bell"
      >
        {ripples.map((id) => (
          <span key={id} className="bell-ripple" aria-hidden="true" />
        ))}
        <span className="bell-glyph text-[clamp(30px,8.5vw,46px)] drop-shadow">🔔</span>
      </button>
      <div className="bell-verdict-slot">
        {verdict ? (
          <VerdictPanel verdict={verdict} me={me} nameOf={nameOf} />
        ) : (
          v.phase === 'COLLECT' &&
          v.lastCollect && (
            <span className="table-round-chip animate-pop-in">
              <b>{nameOf(v.lastCollect.playerId)}</b> 收走 {v.lastCollect.count} 张
            </span>
          )
        )}
      </div>
    </div>
  );
}

export function bellStatus(raw: unknown, nameOf: (id: string | null | undefined) => string): ReactNode {
  const v = raw as BellView;
  if (v.phase === 'GAME_OVER') return null;
  if (v.phase === 'RING_WINDOW') return '🔔 有人拍铃了！判定中…';
  if (v.phase === 'COLLECT') return `${nameOf(v.lastCollect?.playerId)} 收牌中…`;
  if (v.canFlip) return null;
  return (
    <>
      <span className="mr-1 inline-block animate-bounce-soft">⏳</span>等待 {nameOf(v.currentId)} 翻牌…
      <span className="ml-2 text-[10px] text-white/35">看到对子就拍铃！</span>
    </>
  );
}

export function BellDock() {
  const { view: raw, me, act } = useStore();
  const v = raw as BellView;
  const mine = v.seats.find((s) => s.id === me);
  // 翻牌冷却：按服务端时钟换算，冷却结束前按钮不可点
  const [offset] = useState(() => v.serverNow - Date.now());
  const [ready, setReady] = useState(true);
  useEffect(() => {
    const wait = v.flipReadyAt - (Date.now() + offset);
    if (wait <= 0) {
      setReady(true);
      return;
    }
    setReady(false);
    const t = window.setTimeout(() => setReady(true), wait + 20);
    return () => window.clearTimeout(t);
  }, [v.flipReadyAt, offset]);
  const canFlip = v.canFlip && ready;
  useEffect(() => {
    if (v.canFlip) {
      audio.play('yourTurn');
      buzz(15);
    }
  }, [v.canFlip, v.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const flip = async () => {
    if (!canFlip) return;
    buzz(10);
    await act({ type: 'flip' });
  };
  const flipRef = useRef(flip);
  flipRef.current = flip;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.tagName === 'INPUT') return;
      if (ev.code === 'KeyF' || ev.code === 'Enter') {
        ev.preventDefault();
        void flipRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const left = Math.max(0, Math.ceil((v.endsAt - v.serverNow) / 1000));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1 text-xs">
        <span className={`truncate ${v.canFlip ? 'text-gold-400' : 'text-white/55'}`} data-testid="status">
          {v.canFlip ? '轮到你翻牌！' : '对子 / 🔔抢购就拍 · 🧑‍🍳老板在场别拍'}
        </span>
        <span className="chip shrink-0 whitespace-nowrap">⏱ {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
      </div>
      <button className="btn-primary btn-touch w-full text-lg" disabled={!canFlip} onClick={() => void flip()} data-testid="flip">
        {mine?.out ? '你已出局' : v.canFlip ? `🂠 翻牌（剩 ${mine?.pile ?? 0} 张）` : `手里还有 ${mine?.pile ?? 0} 张`}
      </button>
      <div className="short-hide text-center text-[10px] text-white/40">手机：点桌上的铃铛拍铃 · 电脑：空格拍铃，F 翻牌</div>
    </div>
  );
}
