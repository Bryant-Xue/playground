/**
 * 牌桌：玩家围绕椭圆牌桌就坐（顺时针 = 真实出牌顺序，庄家/房主坐最上方）。
 *
 * 负责的动画：
 *  - 发牌：牌从桌面中央依次飞到每位玩家头像
 *  - 出牌：牌从出牌者头像飞出，背面朝上散落在桌面中央（张数与真实牌堆一致，自然叠放）
 *  - 收牌：揭牌后整堆牌飞向收牌的玩家
 *  - 互动：道具从发送者头像抛物线飞向目标，并播放各自的命中特效
 *  - 快捷语：头像旁的对话气泡
 *
 * 等待房间（lobby）与对局（game）共用这一个组件。
 */

import { createPortal } from 'react-dom';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { QUICK_PHRASES, TALK_MAX_LENGTH, TAUNT_PHRASES, type GameView, type GiftKind } from '@bluff-cards/shared';
import { Avatar, AVATAR_PALETTE, avatarColor } from './Avatar';
import { useGame, type BusMessage } from '../state/GameContext';
import { audio } from '../lib/audio';

/* -------------------------------------------------------------------------- */
/*                                   类型                                      */
/* -------------------------------------------------------------------------- */

export interface SeatPlayer {
  id: string;
  nickname: string;
  isHost: boolean;
  isYou: boolean;
  online: boolean;
  /** 对局中的手牌数；等待房间里为 null */
  cardCount: number | null;
  ready?: boolean;
  isCurrent?: boolean;
  declined?: boolean;
  isWinner?: boolean;
  /** 电脑玩家 */
  isBot?: boolean;
  botLabel?: string;
  /** AI 大模型玩家（鲸鱼娘）：可以打字对她说话 */
  isWhale?: boolean;
}

export const GIFTS: Record<GiftKind, { icon: string; label: string; hit: boolean }> = {
  rose: { icon: '🌹', label: '送玫瑰', hit: false },
  cappuccino: { icon: '☕', label: '卡布奇诺', hit: false },
  beer: { icon: '🍺', label: '干杯', hit: false },
  kiss: { icon: '💋', label: '么么哒', hit: false },
  thumb: { icon: '👍', label: '点赞', hit: false },
  egg: { icon: '🥚', label: '丢鸡蛋', hit: true },
  tomato: { icon: '🍅', label: '扔番茄', hit: true },
  slipper: { icon: '🩴', label: '拍拖鞋', hit: true },
  bomb: { icon: '💣', label: '丢炸弹', hit: true },
};
const GIFT_ORDER: GiftKind[] = ['rose', 'cappuccino', 'beer', 'kiss', 'thumb', 'egg', 'tomato', 'slipper', 'bomb'];

interface Pt {
  x: number;
  y: number;
}

interface PileBatch {
  id: number;
  count: number;
  /** 出牌者；null 表示刷新页面后恢复的静态牌堆（不播放飞入动画） */
  fromId: string | null;
  seed: number;
  animate: boolean;
}

interface GiftFlight {
  id: string;
  kind: GiftKind;
  fromId: string;
  targetId: string;
}

interface Impact {
  id: string;
  kind: GiftKind;
  targetId: string;
}

/* -------------------------------------------------------------------------- */
/*                                   工具                                      */
/* -------------------------------------------------------------------------- */

/** 可复现的伪随机数（同一批牌每次渲染位置一致，不会乱跳） */
function rand(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function useElementSize<T extends HTMLElement>(): [React.RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 640, h: 360 });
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

let batchSeq = 1;
/** 已播放过的发牌动画序号（模块级：页面切换后重新挂载也不会重复播放） */
let handledDealSeq = 0;

/* -------------------------------------------------------------------------- */
/*                                   组件                                      */
/* -------------------------------------------------------------------------- */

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

export function GameTable({
  mode,
  seats,
  game = null,
  youId,
}: {
  mode: 'lobby' | 'game';
  seats: SeatPlayer[];
  game?: GameView | null;
  youId: string;
}): React.ReactElement {
  const { subscribe, sendGift, sendChat, sendTaunt, talkTo, dealSeq } = useGame();
  const seatsRef = useRef(seats);
  seatsRef.current = seats;
  const [ref, size] = useElementSize<HTMLDivElement>();
  const [menuFor, setMenuFor] = useState<string | null>(null);

  /* ------------------------------- 座位坐标 ------------------------------- */
  const compact = size.w < 520;
  const seatHalfW = compact ? 38 : 50;
  const seatHalfH = compact ? 50 : 58;
  const cx = size.w / 2;
  const cy = size.h / 2;
  const rx = Math.max(60, cx - seatHalfW - 4);
  const ry = Math.max(60, cy - seatHalfH - 2);
  /** 弃牌堆的位置：桌面右侧 */
  const discardAt = { x: cx + rx * 0.6, y: cy + ry * 0.05 };

  const seatPos = useMemo(() => {
    const map = new Map<string, Pt>();
    const n = seats.length;
    seats.forEach((seat, index) => {
      // 0 号位（庄家）在正上方，之后顺时针排列
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / Math.max(1, n);
      map.set(seat.id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
    });
    return map;
  }, [seats, cx, cy, rx, ry]);
  /** 头像文字：首字重复时（例如都姓张）改用末字，保证一眼能区分 */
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
  /** 头像颜色：以昵称哈希为准，同桌撞色时顺延到下一个未使用的颜色 */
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
  const seatPosRef = useRef(seatPos);
  seatPosRef.current = seatPos;
  const feedMax = feedMaxWidth(seatPos, seatHalfW, seatHalfH);
  const feedStyle = (feedMax === undefined ? undefined : { '--feed-max': `${feedMax}px` }) as React.CSSProperties | undefined;

  /** 桌面上牌的宽度 */
  const tw = Math.round(Math.max(24, Math.min(40, Math.min(size.w, size.h * 1.7) * 0.052)));

  /* ------------------------------- 桌面牌堆 ------------------------------- */
  const pileCount = game?.pileCount ?? 0;
  const [batches, setBatches] = useState<PileBatch[]>(() =>
    pileCount > 0 ? [{ id: batchSeq++, count: pileCount, fromId: null, seed: 7, animate: false }] : [],
  );
  const [collecting, setCollecting] = useState<{ toId: string | null; key: number } | null>(null);
  const batchesRef = useRef(batches);
  batchesRef.current = batches;
  /** 所有人都不出时，牌堆飞进弃牌堆的动画 */
  const [burning, setBurning] = useState<{ batches: PileBatch[]; key: number } | null>(null);
  const burnedCount = game?.burnedCount ?? 0;
  const collectingRef = useRef(collecting);
  collectingRef.current = collecting;

  // 牌堆与服务端张数对账：保证桌面上显示的张数永远等于真实张数
  useEffect(() => {
    if (mode !== 'game' || collecting) return;
    setBatches((current) => {
      const total = current.reduce((sum, b) => sum + b.count, 0);
      if (total === pileCount) return current;
      if (pileCount > total) {
        return [
          ...current,
          { id: batchSeq++, count: pileCount - total, fromId: null, seed: batchSeq * 97, animate: false },
        ];
      }
      return pileCount > 0
        ? [{ id: batchSeq++, count: pileCount, fromId: null, seed: 11, animate: false }]
        : [];
    });
  }, [pileCount, collecting, mode]);

  /* ------------------------------- 发牌动画 ------------------------------- */
  const [dealFlights, setDealFlights] = useState<{ key: number; targets: string[]; step: number } | null>(null);
  useEffect(() => {
    if (mode !== 'game' || !game || dealSeq === 0 || handledDealSeq >= dealSeq) return;
    handledDealSeq = dealSeq;
    const total = seats.reduce((sum, s) => sum + (s.cardCount ?? 0), 0);
    const flights = Math.min(total, seats.length * 8);
    const targets = Array.from({ length: flights }, (_, k) => seats[k % seats.length]!.id);
    const step = Math.min(70, 1500 / Math.max(1, flights));
    setDealFlights({ key: dealSeq, targets, step });
    for (let k = 0; k < flights; k += 1) audio.play('deal', { delay: (k * step) / 1000 });
    const timer = window.setTimeout(() => setDealFlights(null), flights * step + 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealSeq, mode, game ? 1 : 0]);

  /* ------------------------------- 互动状态 ------------------------------- */
  const [giftFlights, setGiftFlights] = useState<GiftFlight[]>([]);
  const [impacts, setImpacts] = useState<Impact[]>([]);
  const [shaking, setShaking] = useState<Record<string, number>>({});
  const [bubbles, setBubbles] = useState<Record<string, { id: string; text: string }>>({});
  const [stamps, setStamps] = useState<Record<string, { id: number; text: string; tone: string }>>({});
  const [plusBadges, setPlusBadges] = useState<Record<string, { id: number; count: number }>>({});

  const showStamp = useCallback((playerId: string, text: string, tone: string, ms = 1600) => {
    const id = Date.now() + Math.random();
    setStamps((s) => ({ ...s, [playerId]: { id, text, tone } }));
    window.setTimeout(() => {
      setStamps((s) => (s[playerId]?.id === id ? omit(s, playerId) : s));
    }, ms);
  }, []);

  /**
   * 气泡按座位排队：同一个人还在说的话不会被新话顶掉，读完再换下一句；
   * 排队的话多了就适当缩短每句的停留时间（但至少 1.8 秒）。
   */
  const bubbleQueue = useRef(new Map<string, { text: string; ms: number }[]>());
  const bubbleBusy = useRef(new Set<string>());
  const showBubble = useCallback((playerId: string, text: string, ms = 3200) => {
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
        // 两句之间留一点空隙，让人看出来换了一句
        window.setTimeout(next, 180);
      }, stay);
    };
    next();
  }, []);

  /** 消息记录：所有说过的话按时间排在桌角，多条同时出现时也能看清是谁说的 */
  type FeedEntry = { id: number; from: string; text: string; whale: boolean; kind: 'chat' | 'action'; tone?: string };
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const addFeed = useCallback((entry: Omit<FeedEntry, 'id'>) => {
    const full = { ...entry, id: Date.now() + Math.random() };
    setFeed((list) => [...list.slice(-3), full]);
    window.setTimeout(() => setFeed((list) => list.filter((e) => e.id !== full.id)), 16_000);
  }, []);
  const seatName = (id: string | null | undefined) => {
    const seat = seatsRef.current.find((s) => s.id === id);
    return seat?.isYou ? '你' : (seat?.nickname ?? '某人');
  };
  /** 说的话 */
  const pushFeed = useCallback(
    (fromId: string, text: string) => {
      const seat = seatsRef.current.find((s) => s.id === fromId);
      addFeed({ from: seatName(fromId), text, whale: Boolean(seat?.isWhale), kind: 'chat' });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addFeed],
  );
  /** 出牌 / 揭牌等动作 */
  const pushAction = useCallback(
    (actorId: string | null | undefined, text: string, tone?: string) => {
      addFeed({ from: actorId ? seatName(actorId) : '', text, whale: false, kind: 'action', tone });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addFeed],
  );

  const shake = useCallback((playerId: string) => {
    setShaking((s) => ({ ...s, [playerId]: Date.now() }));
    window.setTimeout(() => setShaking((s) => omit(s, playerId)), 650);
  }, []);

  /* ------------------------------- 消息总线 ------------------------------- */
  const namesRef = useRef(new Map<string, string>());
  namesRef.current = new Map(seats.map((s) => [s.id, s.isYou ? '你' : s.nickname]));

  useEffect(() => {
    return subscribe((message: BusMessage) => {
      if (message.type === 'gift') {
        const { gift } = message;
        if (!seatPosRef.current.has(gift.fromId) || !seatPosRef.current.has(gift.targetId)) return;
        setGiftFlights((list) => [...list.slice(-6), gift]);
        audio.play('whoosh');
        return;
      }
      if (message.type === 'chat') {
        const chat = message.chat;
        const body =
          chat.taunt !== undefined ? TAUNT_PHRASES[chat.taunt]?.text : (chat.text ?? QUICK_PHRASES[chat.phrase]);
        if (body) {
          const target = chat.targetId ? seatsRef.current.find((s) => s.id === chat.targetId) : undefined;
          const text = target ? `@${target.nickname} ${body}` : body;
          // 字越多停留越久，留够阅读时间
          showBubble(chat.fromId, text, Math.min(7000, 2400 + text.length * 120));
          pushFeed(chat.fromId, text);
          audio.play('pop');
        }
        return;
      }
      const event = message.event;
      switch (event.type) {
        case 'CARDS_PLAYED': {
          const count = event.play.claimedCount;
          setBatches((current) => [
            ...current,
            { id: batchSeq++, count, fromId: event.play.playerId, seed: batchSeq * 131 + count, animate: true },
          ]);
          // 宣称是即时信息：这个人正在说话时不排队，改用印章显示
          if (bubbleBusy.current.has(event.play.playerId)) {
            showStamp(event.play.playerId, `${count} 张 ${event.play.claimedRank}`, 'muted', 1600);
          } else {
            showBubble(event.play.playerId, `${count} 张 ${event.play.claimedRank}！`, 2200);
          }
          pushAction(event.play.playerId, `宣称打出 ${count} 张 ${event.play.claimedRank}`);
          audio.play('throw');
          for (let j = 0; j < Math.min(count, 8); j += 1) audio.play('land', { delay: 0.42 + j * 0.055 });
          break;
        }
        case 'PLAYER_PASSED':
          showStamp(event.playerId, '不出', 'muted', 1400);
          pushAction(event.playerId, '不出');
          audio.play('pass');
          break;
        case 'PILE_BURNED': {
          const flying = batchesRef.current.length
            ? batchesRef.current
            : [{ id: batchSeq++, count: event.count, fromId: null, seed: 5, animate: false }];
          setBurning({ batches: flying, key: Date.now() });
          setBatches([]);
          audio.play('collect');
          showStamp(event.starterId, '重新起手', 'good', 1800);
          pushAction(null, `都不出，牌堆 ${event.count} 张进了弃牌堆，${seatName(event.starterId)} 重新起手`);
          window.setTimeout(() => setBurning(null), 900);
          break;
        }
        case 'CHALLENGE_DECLINED':
          showStamp(event.playerId, '不揭', 'muted', 1300);
          audio.play('pass');
          break;
        case 'CHALLENGE_MADE':
          showStamp(event.challengerId, '揭牌！', 'danger', 2000);
          pushAction(event.challengerId, `揭了 ${seatName(event.targetId)} 的牌`, 'danger');
          audio.play('challenge');
          break;
        case 'REVEALED': {
          const r = event.resolution;
          audio.play('flip', { delay: 0.25 });
          audio.play(r.lied ? 'busted' : 'truth', { delay: 0.55 });
          showStamp(r.playerId, r.lied ? '说谎！' : '属实', r.lied ? 'danger' : 'good', 2400);
          {
            const shown = r.revealedCards
              .map((c) => (c.kind === 'normal' ? c.rank : c.kind === 'big' ? '大王' : '小王'))
              .join(' ');
            pushAction(
              null,
              `亮牌 [${shown}]：${seatName(r.playerId)}${r.lied ? '说谎了' : '没说谎'}，${seatName(r.collectorId)} 收走 ${r.collectedCount} 张`,
              r.lied ? 'danger' : 'good',
            );
          }
          // 先让大家看清揭牌结果，再把整堆牌飞给收牌的人
          window.setTimeout(() => {
            setCollecting({ toId: r.collectorId, key: Date.now() });
            audio.play('collect');
            if (r.collectorId) {
              const id = Date.now();
              setPlusBadges((p) => ({ ...p, [r.collectorId!]: { id, count: r.collectedCount } }));
              window.setTimeout(
                () => setPlusBadges((p) => (p[r.collectorId!]?.id === id ? omit(p, r.collectorId!) : p)),
                1800,
              );
            }
            window.setTimeout(() => {
              setBatches([]);
              setCollecting(null);
            }, 820);
          }, 1900);
          break;
        }
        case 'GAME_RESET':
          setBatches([]);
          break;
        default:
          break;
      }
    });
  }, [subscribe, showBubble, showStamp, pushFeed, pushAction]);

  /* ------------------------------- 渲染 ------------------------------- */
  const menuSeat = seats.find((s) => s.id === menuFor) ?? null;
  const menuPos = menuSeat ? seatPos.get(menuSeat.id) : undefined;
  const turnKey = game ? `${game.version}-${game.currentPlayerId}` : '';

  return (
    <div
      ref={ref}
      data-testid="game-table"
      className={`game-table relative isolate mx-auto w-full select-none ${
        mode === 'lobby' ? 'h-[300px] sm:h-[340px]' : 'h-full min-h-[150px]'
      }`}
    >
      {/* 牌桌本体：木质包边 + 绒布 */}
      <div
        className="table-rim absolute"
        style={{ left: cx - rx * 0.9, top: cy - ry * 0.84, width: rx * 1.8, height: ry * 1.68 }}
      >
        <div className="table-felt absolute inset-[9px] sm:inset-[12px]">
          <div className="table-felt-line" />
          <div className="table-logo">BLUFF</div>
        </div>
      </div>

      {/* 回合信息 */}
      {mode === 'game' && game?.roundClaim && (
        <div
          className="pointer-events-none absolute z-[5] -translate-x-1/2 animate-fade-in"
          style={{ left: cx, top: cy - ry * 0.5 }}
        >
          <span className="table-round-chip">
            第 {game.roundIndex} 回合 · 宣称 <b>{game.roundClaim}</b>
          </span>
        </div>
      )}
      {mode === 'lobby' && (
        <div
          className="pointer-events-none absolute z-[5] -translate-x-1/2 -translate-y-1/2 text-center"
          style={{ left: cx, top: cy }}
        >
          <div className="text-[11px] tracking-[0.3em] text-white/45">等待开局</div>
          <div className="mt-1 text-xs text-white/60">{seats.length} / 6 人已入座</div>
          <div className="mt-0.5 text-[10px] text-white/35">按入座顺序顺时针出牌</div>
        </div>
      )}

      {/* 桌面牌堆（背面朝上，张数 = 真实张数） */}
      {mode === 'game' && (
        <div
          className="absolute z-10"
          style={{ left: cx, top: cy, width: 0, height: 0 }}
          data-testid="pile-cards"
          data-card-count={pileCount}
        >
          {batches.map((batch) => (
            <PileBatchView
              key={batch.id}
              batch={batch}
              tw={tw}
              spreadX={rx * 0.26}
              spreadY={ry * 0.2}
              from={batch.fromId ? seatPos.get(batch.fromId) : undefined}
              center={{ x: cx, y: cy }}
              collectTo={
                collecting
                  ? (collecting.toId ? seatPos.get(collecting.toId) : undefined) ?? { x: cx, y: cy - ry }
                  : undefined
              }
            />
          ))}
          {burning?.batches.map((batch) => (
            <PileBatchView
              key={`burn-${burning.key}-${batch.id}`}
              batch={{ ...batch, animate: false }}
              tw={tw}
              spreadX={rx * 0.26}
              spreadY={ry * 0.2}
              center={{ x: cx, y: cy }}
              collectTo={discardAt}
            />
          ))}
          {pileCount === 0 && !collecting && !burning && (
            <div
              className="table-empty-slot absolute -translate-x-1/2 -translate-y-1/2"
              style={{ width: tw * 1.15, height: tw * 1.6 }}
            />
          )}
        </div>
      )}
      {/* 弃牌堆：所有人都不出时清走的牌，不再参与本局 */}
      {mode === 'game' && burnedCount > 0 && (
        <div
          className="pointer-events-none absolute z-[9] -translate-x-1/2 -translate-y-1/2"
          style={{ left: discardAt.x, top: discardAt.y }}
        >
          <div className="relative" style={{ width: tw * 0.8, height: tw * 1.12 }}>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="discard-card card-back-face absolute inset-0"
                style={{ transform: `translate(${i * 2}px, ${-i * 2}px) rotate(${(i - 1) * 7}deg)` }}
              />
            ))}
          </div>
          <span
            key={burnedCount}
            data-testid="burned-count"
            className="discard-chip absolute left-1/2 top-full mt-1 -translate-x-1/2 animate-pop-in whitespace-nowrap"
          >
            弃牌堆 {burnedCount}
          </span>
        </div>
      )}
      {mode === 'game' && (
        <div className="pointer-events-none absolute z-20 -translate-x-1/2" style={{ left: cx, top: cy + ry * 0.36 }}>
          <span data-testid="pile-count" className={`pile-count-chip ${pileCount > 0 ? 'is-active' : ''}`}>
            共 {pileCount} 张
          </span>
        </div>
      )}

      {/* 发牌飞行 */}
      {dealFlights &&
        dealFlights.targets.map((targetId, k) => {
          const to = seatPos.get(targetId);
          if (!to) return null;
          return (
            <div
              key={`${dealFlights.key}-${k}`}
              className="card-back-face deal-flight pointer-events-none absolute z-30"
              style={
                {
                  left: cx - tw / 2,
                  top: cy - (tw * 1.4) / 2,
                  width: tw,
                  height: tw * 1.4,
                  animationDelay: `${k * dealFlights.step}ms`,
                  '--tx': `${to.x - cx}px`,
                  '--ty': `${to.y - cy}px`,
                  '--rot': `${(k * 47) % 360}deg`,
                } as React.CSSProperties
              }
            />
          );
        })}

      {/* 座位 */}
      {seats.map((seat, index) => {
        const pos = seatPos.get(seat.id)!;
        return (
          <Seat
            key={seat.id}
            seat={seat}
            index={index}
            pos={pos}
            compact={compact}
            mode={mode}
            game={game}
            initial={initials.get(seat.id)}
            color={colors.get(seat.id)}
            turnKey={turnKey}
            shaking={Boolean(shaking[seat.id])}
            onClick={() => {
              audio.play('select');
              setMenuFor((current) => (current === seat.id ? null : seat.id));
            }}
          />
        );
      })}

      {/* 座位上方的气泡 / 印章 / +N（放在座位外，保证每个座位里只有一个按钮） */}
      {seats.map((seat) => {
        const pos = seatPos.get(seat.id)!;
        const bubble = bubbles[seat.id];
        const stamp = stamps[seat.id];
        const plus = plusBadges[seat.id];
        const above = pos.y > cy; // 下半桌的气泡朝上，上半桌的朝下
        return (
          <React.Fragment key={`fx-${seat.id}`}>
            {bubble && (
              <div
                key={bubble.id}
                className={`chat-bubble ${above ? 'is-up' : 'is-down'} ${bubble.text.length > 16 ? 'is-long' : ''} ${
                  seat.isWhale ? 'is-whale' : ''
                }`}
                style={{
                  left: clamp(pos.x, bubble.text.length > 16 ? 112 : 70, size.w - (bubble.text.length > 16 ? 112 : 70)),
                  top: above ? pos.y - seatHalfH - 6 : pos.y + seatHalfH + 6,
                }}
                title={bubble.text}
              >
                <span className="chat-bubble-text">{bubble.text}</span>
              </div>
            )}
            {stamp && (
              <div key={stamp.id} className={`seat-stamp tone-${stamp.tone}`} style={{ left: pos.x, top: pos.y - 6 }}>
                {stamp.text}
              </div>
            )}
            {plus && (
              <div key={plus.id} className="seat-plus" style={{ left: pos.x + seatHalfW * 0.6, top: pos.y - seatHalfH * 0.4 }}>
                +{plus.count}
              </div>
            )}
          </React.Fragment>
        );
      })}

      {/* 互动道具飞行 */}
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
              setImpacts((list) => [...list.slice(-6), { id: flight.id, kind: flight.kind, targetId: flight.targetId }]);
              audio.play(`gift-${flight.kind}`);
              if (GIFTS[flight.kind].hit) shake(flight.targetId);
              window.setTimeout(
                () => setImpacts((list) => list.filter((i) => i.id !== flight.id)),
                flight.kind === 'egg' || flight.kind === 'tomato' ? 2300 : 1700,
              );
            }}
          />
        );
      })}
      {impacts.map((impact) => {
        const at = seatPos.get(impact.targetId);
        if (!at) return null;
        return <GiftImpact key={impact.id} impact={impact} at={at} />;
      })}

      {/* 桌角消息记录 */}
      {mode === 'game' && feed.length > 0 && (
        <div className="table-feed pointer-events-none absolute left-1 top-1 z-[38]" style={feedStyle} data-testid="table-feed">
          {feed.map((entry) => (
            <div
              key={entry.id}
              className={`table-feed-line animate-fade-in ${entry.whale ? 'is-whale' : ''} ${
                entry.kind === 'action' ? `is-action ${entry.tone ? `tone-${entry.tone}` : ''}` : ''
              }`}
            >
              {entry.from && <span className="table-feed-name">{entry.from}</span>}
              <span>{entry.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* 互动菜单 */}
      {menuSeat && menuPos && (
        <SeatMenu
          seat={menuSeat}
          anchor={menuPos}
          width={size.w}
          height={size.h}
          onClose={() => setMenuFor(null)}
          onGift={(kind) => {
            void sendGift(menuSeat.id, kind);
            setMenuFor(null);
          }}
          onChat={(phrase) => {
            void sendChat(phrase);
            setMenuFor(null);
          }}
          onTaunt={(taunt) => {
            void sendTaunt(menuSeat.id, taunt);
            setMenuFor(null);
          }}
          tableTopRef={ref}
          onTalk={async (text) => {
            if (await talkTo(menuSeat.id, text)) setMenuFor(null);
          }}
        />
      )}
      {/* 点击空白处关闭菜单 */}
      {menuSeat && (
        <button
          type="button"
          aria-label="关闭互动菜单"
          className="absolute inset-0 z-[35] cursor-default"
          onClick={() => setMenuFor(null)}
        />
      )}
      <span className="hidden" data-you={youId} />
    </div>
  );
}

function omit<T extends Record<string, unknown>>(obj: T, key: string): T {
  const next = { ...obj };
  delete next[key];
  return next;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/* -------------------------------------------------------------------------- */
/*                                   座位                                      */
/* -------------------------------------------------------------------------- */

function Seat({
  seat,
  index,
  pos,
  compact,
  mode,
  game,
  initial,
  color,
  turnKey,
  shaking,
  onClick,
}: {
  initial?: string;
  color?: string;
  seat: SeatPlayer;
  index: number;
  pos: Pt;
  compact: boolean;
  mode: 'lobby' | 'game';
  game: GameView | null;
  turnKey: string;
  shaking: boolean;
  onClick: () => void;
}): React.ReactElement {
  const avatar = compact ? 40 : 50;
  const ring = avatar + 10;
  const showRing = Boolean(mode === 'game' && seat.isCurrent && game?.phase === 'PLAYER_TURN' && game.turnTimeoutMs);
  const total = game?.turnTimeoutMs ?? 60000;
  const remaining = game?.currentTurnRemainingMs ?? 0;
  const circumference = Math.PI * (ring - 4);

  return (
    <div
      data-testid="opponent"
      data-nickname={seat.nickname}
      data-card-count={seat.cardCount ?? 0}
      data-seat={index}
      className={`seat absolute z-20 ${seat.isCurrent ? 'is-current' : ''} ${shaking ? 'is-shaking' : ''} ${
        seat.isYou ? 'is-you' : ''
      } animate-seat-in`}
      style={{ left: pos.x, top: pos.y, transitionProperty: mode === 'lobby' ? 'left, top' : 'none' }}
    >
      <button
        type="button"
        onClick={onClick}
        className="seat-button"
        aria-label={`${seat.nickname}${seat.isYou ? '（你）：点击发送快捷语' : '：点击发送互动表情'}`}
      >
        <span className="seat-avatar-wrap" style={{ width: ring, height: ring }}>
          {showRing && (
            <svg key={turnKey} className="seat-timer" width={ring} height={ring} viewBox={`0 0 ${ring} ${ring}`}>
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
                    animationDuration: `${total}ms`,
                    animationDelay: `${-(total - remaining)}ms`,
                  } as React.CSSProperties
                }
              />
            </svg>
          )}
          <Avatar nickname={seat.nickname} label={initial} color={color} size={avatar} offline={!seat.online} className="seat-avatar" />
          {seat.isHost && <span className="seat-crown" title="庄家（房主）">庄</span>}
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
              <span className="seat-cards">
                <span className="seat-cards-icon" />
                {seat.cardCount ?? 0}
              </span>
              {!seat.online && <span className="seat-tag tag-off">断线</span>}
              {seat.declined && <span className="seat-tag tag-muted">不揭</span>}
            </>
          ) : seat.isHost ? (
            <span className="seat-tag tag-gold">庄家</span>
          ) : !seat.online ? (
            <span className="seat-tag tag-off">断线</span>
          ) : seat.ready ? (
            <span className="seat-tag tag-good">✓ 已准备</span>
          ) : (
            <span className="seat-tag tag-muted">未准备</span>
          )}
        </span>
        {mode === 'game' && seat.isCurrent && game?.phase === 'PLAYER_TURN' && (
          <span className="seat-turn-flag">出牌中</span>
        )}
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 牌堆批次                                    */
/* -------------------------------------------------------------------------- */

function PileBatchView({
  batch,
  tw,
  spreadX,
  spreadY,
  from,
  center,
  collectTo,
}: {
  batch: PileBatch;
  tw: number;
  spreadX: number;
  spreadY: number;
  from?: Pt;
  center: Pt;
  collectTo?: Pt;
}): React.ReactElement {
  const th = Math.round(tw * 1.4);
  const cards = useMemo(() => {
    const r = rand(batch.seed);
    // 每一手牌落在桌面中央附近的随机位置，呈小扇形散开
    const angle = r() * Math.PI * 2;
    const dist = Math.sqrt(r());
    const bx = Math.cos(angle) * spreadX * dist;
    const by = Math.sin(angle) * spreadY * dist;
    const baseRot = r() * 80 - 40;
    const fan = Math.min(tw * 0.24, (tw * 2.4) / Math.max(1, batch.count));
    return Array.from({ length: batch.count }, (_, j) => {
      const offset = j - (batch.count - 1) / 2;
      const rad = (baseRot * Math.PI) / 180;
      return {
        x: bx + Math.cos(rad) * offset * fan + (r() - 0.5) * 3,
        y: by + Math.sin(rad) * offset * fan + (r() - 0.5) * 3,
        rot: baseRot + offset * Math.min(8, 40 / Math.max(1, batch.count)) + (r() - 0.5) * 6,
      };
    });
  }, [batch.seed, batch.count, tw, spreadX, spreadY]);

  return (
    <>
      {cards.map((card, j) => {
        const style: Record<string, string | number> = {
          width: tw,
          height: th,
          marginLeft: -tw / 2,
          marginTop: -th / 2,
          transform: `translate(${card.x}px, ${card.y}px) rotate(${card.rot}deg)`,
          '--x': `${card.x}px`,
          '--y': `${card.y}px`,
          '--r': `${card.rot}deg`,
        };
        let className = 'table-card-back card-back-face absolute left-0 top-0';
        if (collectTo) {
          className += ' pile-collect';
          style['--cx'] = `${collectTo.x - center.x}px`;
          style['--cy'] = `${collectTo.y - center.y}px`;
          style.animationDelay = `${Math.min(j, 30) * 9}ms`;
        } else if (batch.animate && from) {
          className += ' pile-fly-in';
          style['--fx'] = `${from.x - center.x}px`;
          style['--fy'] = `${from.y - center.y}px`;
          style.animationDelay = `${j * 55}ms`;
        }
        return <div key={j} className={className} style={style as React.CSSProperties} />;
      })}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  互动道具                                   */
/* -------------------------------------------------------------------------- */

function GiftProjectile({
  flight,
  from,
  to,
  onArrive,
}: {
  flight: GiftFlight;
  from: Pt;
  to: Pt;
  onArrive: () => void;
}): React.ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const arrive = useRef(onArrive);
  arrive.current = onArrive;

  useEffect(() => {
    const el = ref.current;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    const lift = Math.min(170, 50 + dist * 0.35);
    const spin = GIFTS[flight.kind].hit ? 720 : flight.kind === 'rose' ? 30 : 0;
    const frames: Keyframe[] = [];
    const steps = 14;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      // 二次贝塞尔：控制点在中点正上方
      const x = (1 - t) * (1 - t) * 0 + 2 * (1 - t) * t * (dx / 2) + t * t * dx;
      const y = 2 * (1 - t) * t * (dy / 2 - lift) + t * t * dy;
      const scale = 0.7 + Math.sin(t * Math.PI) * 0.6;
      frames.push({
        transform: `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${spin * t}deg) scale(${scale})`,
        opacity: i === 0 ? 0 : 1,
      });
    }
    const duration = 820;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      arrive.current();
    };
    if (!el || typeof el.animate !== 'function') {
      const timer = window.setTimeout(finish, duration);
      return () => window.clearTimeout(timer);
    }
    const animation = el.animate(frames, { duration, easing: 'cubic-bezier(.35,.1,.45,1)', fill: 'forwards' });
    animation.onfinish = finish;
    // 兜底：减少动画模式等情况下 onfinish 可能立即触发或不触发
    const timer = window.setTimeout(finish, duration + 200);
    return () => {
      window.clearTimeout(timer);
      animation.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight.id]);

  return (
    <div ref={ref} className="gift-flight pointer-events-none absolute z-40" style={{ left: from.x, top: from.y }}>
      {GIFTS[flight.kind].icon}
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

function GiftImpact({ impact, at }: { impact: Impact; at: Pt }): React.ReactElement {
  const particles = useMemo(() => {
    const pool = BURSTS[impact.kind] ?? ['✨'];
    const r = rand(impact.id.length * 7919 + impact.id.charCodeAt(0));
    const count = impact.kind === 'bomb' ? 10 : impact.kind === 'egg' || impact.kind === 'tomato' ? 3 : 8;
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2 + r() * 0.6;
      const dist = 34 + r() * 30;
      return {
        icon: pool[i % pool.length]!,
        tx: Math.cos(angle) * dist,
        ty: Math.sin(angle) * dist - (impact.kind === 'cappuccino' ? 30 : 0),
        rot: r() * 120 - 60,
        delay: r() * 120,
      };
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
          {kind === 'egg' ? (
            <circle cx="52" cy="52" r="15" fill="#ffb300" />
          ) : (
            <>
              <circle cx="40" cy="44" r="6" fill="#ffcdd2" opacity=".7" />
              <path d="M46 70 q4 14 1 22" stroke="#c62828" strokeWidth="6" strokeLinecap="round" fill="none" />
            </>
          )}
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
        <span
          key={i}
          className="impact-particle"
          style={
            {
              '--tx': `${p.tx}px`,
              '--ty': `${p.ty}px`,
              '--rot': `${p.rot}deg`,
              animationDelay: `${p.delay}ms`,
            } as React.CSSProperties
          }
        >
          {p.icon}
        </span>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  互动菜单                                   */
/* -------------------------------------------------------------------------- */

function SeatMenu({
  seat,
  anchor,
  width,
  height,
  onClose,
  onGift,
  onChat,
  onTaunt,
  onTalk,
  tableTopRef,
}: {
  seat: SeatPlayer;
  anchor: Pt;
  width: number;
  height: number;
  onClose: () => void;
  onGift: (kind: GiftKind) => void;
  onChat: (phrase: number) => void;
  onTaunt: (taunt: number) => void;
  onTalk: (text: string) => void;
  tableTopRef?: React.RefObject<HTMLDivElement>;
}): React.ReactElement {
  const [draft, setDraft] = useState('');
  const menuW = Math.min(300, width - 16);
  const left = clamp(anchor.x - menuW / 2, 8, width - menuW - 8);
  // 往空间大的一侧展开；两侧都放不下时改成屏幕中央的弹窗，避免被顶栏 / 操作区挡住
  // 用屏幕坐标算可用空间（牌桌可能比可见区域高）
  const tableTop = tableTopRef?.current?.getBoundingClientRect().top ?? 0;
  const screenY = tableTop + anchor.y;
  const spaceBelow = Math.min(height - anchor.y, window.innerHeight - screenY) - 56;
  const spaceAbove = Math.min(anchor.y, screenY) - 56;
  const below = spaceBelow >= spaceAbove;
  const room = Math.max(spaceBelow, spaceAbove) - 6;
  const floating = room < 230;
  const style: React.CSSProperties = floating
    ? { width: Math.min(320, window.innerWidth - 24), maxHeight: '70vh' }
    : below
      ? { left, top: anchor.y + 46, width: menuW, maxHeight: room }
      : { left, bottom: height - anchor.y + 46, width: menuW, maxHeight: room };

  const menu = (
    <div
      className={`seat-menu z-[45] flex animate-pop-in flex-col overflow-hidden ${
        floating ? 'pointer-events-auto relative' : 'absolute'
      }`}
      style={style}
      role="dialog"
      aria-label="互动菜单"
    >
      <div className="mb-1.5 flex items-center justify-between px-0.5">
        <span className="text-[11px] text-white/70">
          {seat.isYou ? '发送快捷语（所有人可见）' : `对 ${seat.nickname} 使用（所有人可见）`}
        </span>
        <button type="button" className="px-1 text-white/50 hover:text-white" onClick={onClose} aria-label="关闭">
          ×
        </button>
      </div>
      {seat.isYou ? (
        <div className="grid min-h-0 grid-cols-1 gap-1 overflow-y-auto">
          {QUICK_PHRASES.map((text, index) => (
            <button key={text} type="button" className="seat-menu-phrase" onClick={() => onChat(index)}>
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
                data-testid="whale-talk-input"
                className="min-w-0 flex-1 rounded-lg border border-violet-300/30 bg-black/40 px-2 py-1.5 text-[12px] text-white placeholder:text-white/35 focus:border-violet-300/70 focus:outline-none"
                placeholder={`对 ${seat.nickname} 说点什么…`}
                maxLength={TALK_MAX_LENGTH}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                enterKeyHint="send"
              />
              <button type="submit" data-testid="whale-talk-send" className="seat-menu-send" disabled={!draft.trim()}>
                发送
              </button>
            </form>
          )}
          <div className="flex flex-wrap gap-1" data-testid="taunt-list">
            {TAUNT_PHRASES.map((entry, index) =>
              entry.whale && !seat.isWhale ? null : (
                <button
                  key={entry.text}
                  type="button"
                  data-testid={`taunt-${index}`}
                  className={`seat-menu-taunt ${entry.whale ? 'is-whale' : ''}`}
                  onClick={() => onTaunt(index)}
                >
                  {entry.text}
                </button>
              ),
            )}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {GIFT_ORDER.map((kind) => (
              <button
                key={kind}
                type="button"
                className={`seat-menu-gift ${GIFTS[kind].hit ? 'is-hit' : ''}`}
                onClick={() => onGift(kind)}
              >
                <span className="text-xl leading-none">{GIFTS[kind].icon}</span>
                <span className="mt-0.5 text-[10px]">{GIFTS[kind].label}</span>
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
