/**
 * 牌桌（与吹牛扑克同一套）：玩家围绕椭圆牌桌就坐，0 号位（房主）在正上方，之后顺时针。
 *
 *  - 座位：头像 + 倒计时圈 + 名字 + 一行游戏信息（命 / 分数 / 张数）+ 「出牌中」小旗
 *  - 互动：点头像弹出菜单（自己：快捷语；别人：吐槽 + 道具；AI 玩家：还能打字）
 *  - 道具抛物线飞行 + 命中特效；对话气泡按座位排队；印章（敲门！/ 拍错！）与 +N
 *  - 左上角消息记录（最近几条动作与聊天，点开看完整记录）
 *
 * 各游戏只需要提供座位信息、桌面中央的内容（children）和座位旁的附加物（seatExtra）。
 * 游戏里的特效通过 useTableFx() 触发。
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { GIFT_KINDS, GIFT_META, type GiftKind } from '@pt/shared';
import { audio } from '../lib/audio';
import { PHRASES, TAUNTS, useStore } from '../state/store';
import { Avatar, AVATAR_PALETTE, avatarColor } from './Avatar';
import { LogDrawer } from './social';

export interface SeatInfo {
  id: string;
  nickname: string;
  isHost: boolean;
  isYou: boolean;
  online: boolean;
  isBot?: boolean;
  botLabel?: string;
  /** AI 大模型玩家：可以打字对她说话 */
  isWhale?: boolean;
  ready?: boolean;
  isCurrent?: boolean;
  isWinner?: boolean;
  out?: boolean;
  /** 当前行动倒计时 */
  timer?: { remainingMs: number; totalMs: number; key: string };
  /** 名字下面的一行游戏信息 */
  meta?: ReactNode;
  /** 当前行动者头像下的小旗文字 */
  flag?: string;
  /** 头像左上角的小徽章（默认：房主显示「房」） */
  crown?: string;
}

export interface Pt {
  x: number;
  y: number;
}

export interface TableFx {
  stamp(playerId: string, text: string, tone?: 'danger' | 'good' | 'muted' | 'gold', ms?: number): void;
  plus(playerId: string, count: number): void;
  bubble(playerId: string, text: string, ms?: number): void;
  shake(playerId: string): void;
  /** 座位中心点（牌桌坐标） */
  seatPos(playerId: string): Pt | undefined;
  center(): Pt;
}

const FxContext = createContext<TableFx | null>(null);
export function useTableFx(): TableFx {
  const fx = useContext(FxContext);
  if (!fx) throw new Error('useTableFx 只能在牌桌里用');
  return fx;
}

function useElementSize<T extends HTMLElement>(): [RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 360, h: 300 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

function rand(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
function omit<T extends Record<string, unknown>>(obj: T, key: string): T {
  const next = { ...obj };
  delete next[key];
  return next;
}

interface GiftFlight {
  id: string;
  kind: GiftKind;
  fromId: string;
  targetId: string;
}

/**
 * 左上角消息记录最多能有多宽：不能伸到靠上方的座位底下（手机上最上方的座位就在正上方，以前头像会被记录盖住）。
 * 只看顶边在记录区域内（离桌面上沿 ≤ 96px）、并且左边还留得出至少 96px 的座位；吹牛扑克与 Polaris 三款游戏共用同一套规则。
 */
function feedMaxWidth(seatPos: Map<string, Pt>, seatHalfW: number, seatHalfH: number): number | undefined {
  let max = Infinity;
  for (const p of seatPos.values()) {
    if (p.y - seatHalfH > 96) continue;
    const room = p.x - seatHalfW - 4 - 8;
    if (room < 96) continue;
    max = Math.min(max, room);
  }
  return Number.isFinite(max) ? Math.floor(max) : undefined;
}

export function TableStage({
  mode,
  seats,
  logo,
  children,
  centerY = 0.5,
  seatExtra,
  lobbyText,
  className = '',
}: {
  mode: 'lobby' | 'game';
  seats: SeatInfo[];
  logo: string;
  /** 桌面中央的内容 */
  children?: ReactNode;
  /** 中央内容的纵向位置（0 = 上沿，1 = 下沿） */
  centerY?: number;
  seatExtra?: (seat: SeatInfo, pos: Pt, towardCenter: (t: number) => Pt, size: { w: number; h: number }) => ReactNode;
  lobbyText?: ReactNode;
  className?: string;
}) {
  const { onSocial, call, log, room } = useStore();
  const seatsRef = useRef(seats);
  seatsRef.current = seats;
  const [ref, size] = useElementSize<HTMLDivElement>();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);

  /* ------------------------------- 座位坐标 ------------------------------- */
  const compact = size.w < 520;
  const seatHalfW = compact ? 38 : 50;
  const seatHalfH = compact ? 50 : 58;
  const cx = size.w / 2;
  const cy = size.h / 2;
  const rx = Math.max(60, cx - seatHalfW - 4);
  const ry = Math.max(60, cy - seatHalfH - 2);

  const seatPos = useMemo(() => {
    const map = new Map<string, Pt>();
    const n = seats.length;
    seats.forEach((seat, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / Math.max(1, n);
      map.set(seat.id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
    });
    return map;
  }, [seats, cx, cy, rx, ry]);
  const seatPosRef = useRef(seatPos);
  seatPosRef.current = seatPos;
  const feedMax = feedMaxWidth(seatPos, seatHalfW, seatHalfH);
  const feedStyle = (feedMax === undefined ? undefined : { '--feed-max': `${feedMax}px` }) as CSSProperties | undefined;

  const initials = useMemo(() => {
    const first = (name: string) => (name.trim()[0] ?? '?').toUpperCase();
    const counts = new Map<string, number>();
    for (const seat of seats) counts.set(first(seat.nickname), (counts.get(first(seat.nickname)) ?? 0) + 1);
    return new Map(
      seats.map((seat) => {
        const f = first(seat.nickname);
        const chars = [...seat.nickname.trim()];
        return [seat.id, (counts.get(f) ?? 0) > 1 && chars.length > 1 ? chars[chars.length - 1]!.toUpperCase() : f];
      }),
    );
  }, [seats]);
  const colors = useMemo(() => {
    const used = new Set<string>();
    const map = new Map<string, string>();
    for (const seat of seats) {
      let color = avatarColor(seat.nickname);
      let index = AVATAR_PALETTE.indexOf(color);
      for (let i = 0; i < AVATAR_PALETTE.length && used.has(color); i += 1) {
        index = (index + 1) % AVATAR_PALETTE.length;
        color = AVATAR_PALETTE[index]!;
      }
      used.add(color);
      map.set(seat.id, color);
    }
    return map;
  }, [seats]);

  /* ------------------------------- 特效状态 ------------------------------- */
  const [giftFlights, setGiftFlights] = useState<GiftFlight[]>([]);
  const [impacts, setImpacts] = useState<GiftFlight[]>([]);
  const [shaking, setShaking] = useState<Record<string, number>>({});
  const [bubbles, setBubbles] = useState<Record<string, { id: string; text: string }>>({});
  const [stamps, setStamps] = useState<Record<string, { id: number; text: string; tone: string }>>({});
  const [plusBadges, setPlusBadges] = useState<Record<string, { id: number; count: number }>>({});

  const stamp = useCallback<TableFx['stamp']>((playerId, text, tone = 'muted', ms = 1600) => {
    const id = Date.now() + Math.random();
    setStamps((s) => ({ ...s, [playerId]: { id, text, tone } }));
    window.setTimeout(() => setStamps((s) => (s[playerId]?.id === id ? omit(s, playerId) : s)), ms);
  }, []);
  const plus = useCallback<TableFx['plus']>((playerId, count) => {
    const id = Date.now() + Math.random();
    setPlusBadges((p) => ({ ...p, [playerId]: { id, count } }));
    window.setTimeout(() => setPlusBadges((p) => (p[playerId]?.id === id ? omit(p, playerId) : p)), 1800);
  }, []);
  const shake = useCallback((playerId: string) => {
    setShaking((s) => ({ ...s, [playerId]: Date.now() }));
    window.setTimeout(() => setShaking((s) => omit(s, playerId)), 650);
  }, []);

  /** 气泡按座位排队：同一个人还在说的话不会被新话顶掉 */
  const bubbleQueue = useRef(new Map<string, { text: string; ms: number }[]>());
  const bubbleBusy = useRef(new Set<string>());
  const bubble = useCallback((playerId: string, text: string, ms = 3200) => {
    const queue = bubbleQueue.current.get(playerId) ?? [];
    queue.push({ text, ms });
    bubbleQueue.current.set(playerId, queue);
    if (bubbleBusy.current.has(playerId)) return;
    const next = () => {
      const list = bubbleQueue.current.get(playerId) ?? [];
      const item = list.shift();
      if (!item) {
        bubbleBusy.current.delete(playerId);
        return;
      }
      bubbleBusy.current.add(playerId);
      const id = `${Date.now()}-${Math.random()}`;
      setBubbles((b) => ({ ...b, [playerId]: { id, text: item.text } }));
      const stay = list.length > 1 ? Math.max(1800, item.ms * 0.7) : item.ms;
      window.setTimeout(() => {
        setBubbles((b) => (b[playerId]?.id === id ? omit(b, playerId) : b));
        window.setTimeout(next, 180);
      }, stay);
    };
    next();
  }, []);

  useEffect(
    () =>
      onSocial((message) => {
        if (message.type === 'gift') {
          const g = message.gift;
          if (!seatPosRef.current.has(g.fromId) || !seatPosRef.current.has(g.targetId)) return;
          setGiftFlights((list) => [...list.slice(-6), g]);
          audio.play('whoosh');
          return;
        }
        const target = message.chat.targetId ? seatsRef.current.find((s) => s.id === message.chat.targetId) : undefined;
        const text = target ? `@${target.nickname} ${message.text}` : message.text;
        bubble(message.chat.fromId, text, Math.min(7000, 2400 + text.length * 120));
      }),
    [onSocial, bubble],
  );

  const fx = useMemo<TableFx>(
    () => ({
      stamp,
      plus,
      bubble,
      shake,
      seatPos: (id) => seatPosRef.current.get(id),
      center: () => ({ x: cx, y: cy }),
    }),
    [stamp, plus, bubble, shake, cx, cy],
  );

  /* ------------------------------- 消息记录 ------------------------------- */
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(t);
  }, []);
  const feed = log.filter((l) => l.kind !== 'system' && now - l.at < 16_000).slice(-3);

  /* ---------------------------------- 渲染 ---------------------------------- */
  const menuSeat = seats.find((s) => s.id === menuFor) ?? null;
  const menuPos = menuSeat ? seatPos.get(menuSeat.id) : undefined;
  const centerPt = { x: cx, y: cy + (centerY - 0.5) * ry * 1.2 };

  return (
    <FxContext.Provider value={fx}>
      <div
        ref={ref}
        data-testid="game-table"
        className={`game-table relative isolate mx-auto w-full select-none ${mode === 'lobby' ? 'h-[300px] sm:h-[340px]' : 'h-full min-h-[150px]'} ${className}`}
      >
        <div className="table-rim absolute" style={{ left: cx - rx * 0.9, top: cy - ry * 0.84, width: rx * 1.8, height: ry * 1.68 }}>
          <div className="table-felt absolute inset-[9px] sm:inset-[12px]">
            <div className="table-felt-line" />
            <div className="table-logo">{logo}</div>
          </div>
        </div>

        {mode === 'lobby' && (
          <div className="pointer-events-none absolute z-[5] -translate-x-1/2 -translate-y-1/2 text-center" style={{ left: cx, top: cy }}>
            {lobbyText}
          </div>
        )}

        {mode === 'game' && children && (
          <div className="table-center" style={{ left: cx, top: centerPt.y, maxWidth: rx * 1.5 }} data-testid="table-center">
            {children}
          </div>
        )}

        {mode === 'game' &&
          seatExtra &&
          seats.map((seat) => {
            const pos = seatPos.get(seat.id)!;
            const toward = (t: number) => ({ x: pos.x + (cx - pos.x) * t, y: pos.y + (cy - pos.y) * t });
            return <FragmentKey key={`extra-${seat.id}`}>{seatExtra(seat, pos, toward, size)}</FragmentKey>;
          })}

        {seats.map((seat, index) => (
          <Seat
            key={seat.id}
            seat={seat}
            index={index}
            pos={seatPos.get(seat.id)!}
            compact={compact}
            mode={mode}
            initial={initials.get(seat.id)}
            color={colors.get(seat.id)}
            shaking={Boolean(shaking[seat.id])}
            onClick={() => {
              audio.play('select');
              setMenuFor((current) => (current === seat.id ? null : seat.id));
            }}
          />
        ))}

        {seats.map((seat) => {
          const pos = seatPos.get(seat.id)!;
          const b = bubbles[seat.id];
          const st = stamps[seat.id];
          const pl = plusBadges[seat.id];
          const above = pos.y > cy;
          return (
            <FragmentKey key={`fx-${seat.id}`}>
              {b && (
                <div
                  key={b.id}
                  className={`chat-bubble ${above ? 'is-up' : 'is-down'} ${b.text.length > 16 ? 'is-long' : ''} ${seat.isWhale ? 'is-whale' : ''}`}
                  style={{
                    left: clamp(pos.x, b.text.length > 16 ? 112 : 70, size.w - (b.text.length > 16 ? 112 : 70)),
                    top: above ? pos.y - seatHalfH - 6 : pos.y + seatHalfH + 6,
                  }}
                  title={b.text}
                >
                  <span className="chat-bubble-text">{b.text}</span>
                </div>
              )}
              {st && (
                <div key={st.id} className={`seat-stamp tone-${st.tone}`} style={{ left: pos.x, top: pos.y - 6 }} data-testid="seat-stamp">
                  {st.text}
                </div>
              )}
              {pl && (
                <div key={pl.id} className="seat-plus" style={{ left: pos.x + seatHalfW * 0.6, top: pos.y - seatHalfH * 0.4 }}>
                  {pl.count > 0 ? `+${pl.count}` : pl.count}
                </div>
              )}
            </FragmentKey>
          );
        })}

        {giftFlights.map((flight) => {
          const from = seatPos.get(flight.fromId);
          const to = seatPos.get(flight.targetId);
          if (!from || !to) return null;
          return (
            <GiftProjectile
              key={flight.id}
              flight={flight}
              from={from}
              to={to}
              onArrive={() => {
                setGiftFlights((list) => list.filter((f) => f.id !== flight.id));
                setImpacts((list) => [...list.slice(-6), flight]);
                audio.play(`gift-${flight.kind}` as Parameters<typeof audio.play>[0]);
                if (!GIFT_META[flight.kind].nice) shake(flight.targetId);
                window.setTimeout(() => setImpacts((list) => list.filter((i) => i.id !== flight.id)), flight.kind === 'egg' || flight.kind === 'tomato' ? 2300 : 1700);
              }}
            />
          );
        })}
        {impacts.map((impact) => {
          const at = seatPos.get(impact.targetId);
          return at ? <GiftImpact key={impact.id} impact={impact} at={at} /> : null;
        })}

        {mode === 'game' && (
          <button className="table-feed absolute left-1 top-1 z-[38] text-left" style={feedStyle} onClick={() => setLogOpen(true)} data-testid="log-button" aria-label="查看动作与聊天记录">
            {feed.length === 0 ? (
              <div className="table-feed-line is-action opacity-70">📜 动作与聊天记录</div>
            ) : (
              feed.map((entry) => (
                <div key={entry.id} className={`table-feed-line animate-fade-in ${entry.kind === 'action' ? 'is-action' : ''}`}>
                  <span>{entry.text}</span>
                </div>
              ))
            )}
          </button>
        )}

        {menuSeat && menuPos && (
          <SeatMenu
            seat={menuSeat}
            anchor={menuPos}
            width={size.w}
            height={size.h}
            tableRef={ref}
            onClose={() => setMenuFor(null)}
            onGift={(kind) => {
              void call('player:gift', { targetId: menuSeat.id, kind });
              setMenuFor(null);
            }}
            onChat={(phrase) => {
              void call('player:chat', { phrase });
              setMenuFor(null);
            }}
            onTaunt={(taunt) => {
              void call('player:chat', { taunt, targetId: menuSeat.id });
              setMenuFor(null);
            }}
            onTalk={async (text) => {
              const res = await call('player:talk', { targetId: menuSeat.id, text });
              if (res.ok) setMenuFor(null);
            }}
          />
        )}
        {menuSeat && <button type="button" aria-label="关闭互动菜单" className="absolute inset-0 z-[35] cursor-default" onClick={() => setMenuFor(null)} />}
        <span className="hidden" data-room={room?.code} />
      </div>
      <LogDrawer open={logOpen} onClose={() => setLogOpen(false)} />
    </FxContext.Provider>
  );
}

function FragmentKey({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/* ---------------------------------- 座位 ---------------------------------- */

function Seat({
  seat,
  index,
  pos,
  compact,
  mode,
  initial,
  color,
  shaking,
  onClick,
}: {
  seat: SeatInfo;
  index: number;
  pos: Pt;
  compact: boolean;
  mode: 'lobby' | 'game';
  initial?: string;
  color?: string;
  shaking: boolean;
  onClick: () => void;
}) {
  const avatar = compact ? 40 : 50;
  const ring = avatar + 10;
  const circumference = Math.PI * (ring - 4);
  const timer = mode === 'game' && seat.isCurrent ? seat.timer : undefined;
  return (
    <div
      data-testid={`seat-${seat.nickname}`}
      data-seat-id={seat.id}
      data-seat={index}
      className={`seat absolute z-20 ${seat.isCurrent ? 'is-current' : ''} ${shaking ? 'is-shaking' : ''} ${seat.isYou ? 'is-you' : ''} ${seat.out ? 'is-out' : ''} animate-seat-in`}
      style={{ left: pos.x, top: pos.y, transitionProperty: mode === 'lobby' ? 'left, top' : 'none' }}
    >
      <button type="button" onClick={onClick} className="seat-button" aria-label={`${seat.nickname}${seat.isYou ? '（你）：点击发送快捷语' : '：点击互动'}`}>
        <span className="seat-avatar-wrap" style={{ width: ring, height: ring }}>
          {timer && timer.totalMs > 0 && (
            <svg key={timer.key} className="seat-timer" width={ring} height={ring} viewBox={`0 0 ${ring} ${ring}`}>
              <circle cx={ring / 2} cy={ring / 2} r={(ring - 4) / 2} className="seat-timer-track" />
              <circle
                cx={ring / 2}
                cy={ring / 2}
                r={(ring - 4) / 2}
                className="seat-timer-bar"
                style={
                  {
                    strokeDasharray: circumference,
                    '--circ': circumference,
                    animationDuration: `${timer.totalMs}ms`,
                    animationDelay: `${-(timer.totalMs - Math.max(0, timer.remainingMs))}ms`,
                  } as CSSProperties
                }
              />
            </svg>
          )}
          <Avatar nickname={seat.nickname} label={initial} color={color} size={avatar} offline={!seat.online} className="seat-avatar" />
          {(seat.crown ?? (seat.isHost ? '房' : '')) && (
            <span className="seat-crown" title={seat.crown ? seat.crown : '房主'}>
              {seat.crown ?? '房'}
            </span>
          )}
          {seat.isBot && (
            <span className="seat-bot" title={`电脑玩家 · ${seat.botLabel ?? ''}`} data-testid="seat-bot">
              AI
            </span>
          )}
          {seat.isWinner && <span className="seat-trophy">🏆</span>}
        </span>
        <span className="seat-name">
          {seat.nickname}
          {seat.isYou && <span className="text-gold-400"> (你)</span>}
        </span>
        <span className="seat-meta">
          {mode === 'game' ? (
            <>
              {seat.meta}
              {!seat.online && !seat.isBot && <span className="seat-tag tag-off">断线</span>}
            </>
          ) : seat.isHost ? (
            <span className="seat-tag tag-gold">房主</span>
          ) : !seat.online ? (
            <span className="seat-tag tag-off">断线</span>
          ) : seat.ready ? (
            <span className="seat-tag tag-good">✓ 已准备</span>
          ) : (
            <span className="seat-tag tag-muted">未准备</span>
          )}
        </span>
        {mode === 'game' && seat.isCurrent && seat.flag && <span className="seat-turn-flag">{seat.flag}</span>}
      </button>
    </div>
  );
}

/* -------------------------------- 互动道具 -------------------------------- */

function GiftProjectile({ flight, from, to, onArrive }: { flight: GiftFlight; from: Pt; to: Pt; onArrive: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const arrive = useRef(onArrive);
  arrive.current = onArrive;
  useEffect(() => {
    const el = ref.current;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const lift = Math.min(170, 50 + Math.hypot(dx, dy) * 0.35);
    const spin = !GIFT_META[flight.kind].nice ? 720 : flight.kind === 'rose' ? 30 : 0;
    const frames: Keyframe[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const t = i / 14;
      const x = 2 * (1 - t) * t * (dx / 2) + t * t * dx;
      const y = 2 * (1 - t) * t * (dy / 2 - lift) + t * t * dy;
      frames.push({ transform: `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${spin * t}deg) scale(${0.7 + Math.sin(t * Math.PI) * 0.6})`, opacity: i === 0 ? 0 : 1 });
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      arrive.current();
    };
    if (!el || typeof el.animate !== 'function') {
      const timer = window.setTimeout(finish, 820);
      return () => window.clearTimeout(timer);
    }
    const animation = el.animate(frames, { duration: 820, easing: 'cubic-bezier(.35,.1,.45,1)', fill: 'forwards' });
    animation.onfinish = finish;
    const timer = window.setTimeout(finish, 1020);
    return () => {
      window.clearTimeout(timer);
      animation.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight.id]);
  return (
    <div ref={ref} className="gift-flight pointer-events-none absolute z-40" style={{ left: from.x, top: from.y }}>
      {GIFT_META[flight.kind].emoji}
    </div>
  );
}

const BURSTS: Partial<Record<GiftKind, string[]>> = {
  rose: ['❤️', '🌸', '💗', '🌹'],
  kiss: ['💕', '💗', '❤️'],
  thumb: ['✨', '⭐', '✨'],
  beer: ['🫧', '🫧', '✨'],
  cappuccino: ['♨️', '🤍', '✨'],
  bomb: ['💨', '🔥', '💨'],
  egg: ['🥚'],
  tomato: ['🍅'],
  slipper: ['💢'],
};

function GiftImpact({ impact, at }: { impact: GiftFlight; at: Pt }) {
  const particles = useMemo(() => {
    const pool = BURSTS[impact.kind] ?? ['✨'];
    const r = rand(impact.id.length * 7919 + impact.id.charCodeAt(0));
    const count = impact.kind === 'bomb' ? 10 : impact.kind === 'egg' || impact.kind === 'tomato' ? 3 : 8;
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2 + r() * 0.6;
      const dist = 34 + r() * 30;
      return { icon: pool[i % pool.length]!, tx: Math.cos(angle) * dist, ty: Math.sin(angle) * dist - (impact.kind === 'cappuccino' ? 30 : 0), rot: r() * 120 - 60, delay: r() * 120 };
    });
  }, [impact.id, impact.kind]);
  const kind = impact.kind;
  return (
    <div className={`gift-impact impact-${kind} pointer-events-none absolute z-40`} style={{ left: at.x, top: at.y }}>
      {(kind === 'egg' || kind === 'tomato') && (
        <svg className="impact-splat" viewBox="0 0 100 100" width="78" height="78" aria-hidden="true">
          <path
            d="M50 14c8 0 9 10 16 9s14-6 17 1-6 12-3 18 12 6 10 14-12 5-14 12 3 15-6 17-10-8-17-6-11 12-18 8 0-12-5-17-15-3-15-11 11-8 9-15-12-9-7-16 13 0 18-4 7-12 15-12z"
            fill={kind === 'egg' ? '#fff8e1' : '#e53935'}
            opacity="0.95"
          />
          {kind === 'egg' ? <circle cx="52" cy="52" r="15" fill="#ffb300" /> : <circle cx="40" cy="44" r="6" fill="#ffcdd2" opacity=".7" />}
        </svg>
      )}
      {kind === 'bomb' && <span className="impact-main impact-boom">💥</span>}
      {kind === 'rose' && <span className="impact-main">🌹</span>}
      {kind === 'kiss' && <span className="impact-main impact-stamp">💋</span>}
      {kind === 'thumb' && <span className="impact-main">👍</span>}
      {kind === 'beer' && (
        <span className="impact-cheers">
          <span className="cheer-l">🍺</span>
          <span className="cheer-r">🍺</span>
        </span>
      )}
      {kind === 'cappuccino' && <span className="impact-main impact-cup">☕</span>}
      {kind === 'slipper' && (
        <>
          <span className="impact-main impact-slap">🩴</span>
          <span className="impact-text">啪！</span>
        </>
      )}
      {kind === 'egg' && <span className="impact-text impact-text-sm">啪叽</span>}
      {particles.map((p, i) => (
        <span key={i} className="impact-particle" style={{ '--tx': `${p.tx}px`, '--ty': `${p.ty}px`, '--rot': `${p.rot}deg`, animationDelay: `${p.delay}ms` } as CSSProperties}>
          {p.icon}
        </span>
      ))}
    </div>
  );
}

/* -------------------------------- 互动菜单 -------------------------------- */

function SeatMenu({
  seat,
  anchor,
  width,
  height,
  tableRef,
  onClose,
  onGift,
  onChat,
  onTaunt,
  onTalk,
}: {
  seat: SeatInfo;
  anchor: Pt;
  width: number;
  height: number;
  tableRef: RefObject<HTMLDivElement>;
  onClose: () => void;
  onGift: (kind: GiftKind) => void;
  onChat: (phrase: number) => void;
  onTaunt: (taunt: number) => void;
  onTalk: (text: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const menuW = Math.min(300, width - 16);
  const left = clamp(anchor.x - menuW / 2, 8, width - menuW - 8);
  const tableTop = tableRef.current?.getBoundingClientRect().top ?? 0;
  const screenY = tableTop + anchor.y;
  const spaceBelow = Math.min(height - anchor.y, window.innerHeight - screenY) - 56;
  const spaceAbove = Math.min(anchor.y, screenY) - 56;
  const below = spaceBelow >= spaceAbove;
  const room = Math.max(spaceBelow, spaceAbove) - 6;
  const floating = room < 230;
  const style: CSSProperties = floating
    ? { width: Math.min(320, window.innerWidth - 24), maxHeight: '70vh' }
    : below
      ? { left, top: anchor.y + 46, width: menuW, maxHeight: room }
      : { left, bottom: height - anchor.y + 46, width: menuW, maxHeight: room };

  const menu = (
    <div className={`seat-menu z-[45] flex animate-pop-in flex-col overflow-hidden ${floating ? 'pointer-events-auto relative' : 'absolute'}`} style={style} role="dialog" aria-label="互动菜单">
      <div className="mb-1.5 flex items-center justify-between px-0.5">
        <span className="text-[11px] text-white/70">{seat.isYou ? '发送快捷语（所有人可见）' : `对 ${seat.nickname} 使用（所有人可见）`}</span>
        <button type="button" className="px-1 text-white/50 hover:text-white" onClick={onClose} aria-label="关闭">
          ×
        </button>
      </div>
      {seat.isYou ? (
        <div className="grid min-h-0 grid-cols-1 gap-1 overflow-y-auto">
          {PHRASES.map((text, index) => (
            <button key={text} type="button" className="seat-menu-phrase" onClick={() => onChat(index)} data-testid={`phrase-${index}`}>
              {text}
            </button>
          ))}
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {seat.isWhale && (
            <form
              className="flex gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                const text = draft.trim();
                if (text) onTalk(text);
              }}
            >
              <input
                className="min-w-0 flex-1 rounded-lg border border-violet-300/30 bg-black/40 px-2 py-1.5 text-[12px] text-white placeholder:text-white/35 focus:border-violet-300/70 focus:outline-none"
                placeholder={`对 ${seat.nickname} 说点什么…`}
                maxLength={40}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                enterKeyHint="send"
              />
              <button type="submit" className="seat-menu-send" disabled={!draft.trim()}>
                发送
              </button>
            </form>
          )}
          <div className="flex flex-wrap gap-1" data-testid="taunt-list">
            {TAUNTS.map((text, index) => (
              <button key={text} type="button" className="seat-menu-taunt" onClick={() => onTaunt(index)} data-testid={`taunt-${index}`}>
                {text}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {GIFT_KINDS.map((kind) => (
              <button key={kind} type="button" className={`seat-menu-gift ${GIFT_META[kind].nice ? '' : 'is-hit'}`} onClick={() => onGift(kind)} data-testid={`gift-${kind}`}>
                <span className="text-xl leading-none">{GIFT_META[kind].emoji}</span>
                <span className="mt-0.5 text-[10px]">{GIFT_META[kind].label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
  if (!floating) return menu;
  return createPortal(
    <>
      <button type="button" aria-label="关闭互动菜单" className="fixed inset-0 z-[69] bg-black/40" onClick={onClose} />
      <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center p-3">{menu}</div>
    </>,
    document.body,
  );
}
