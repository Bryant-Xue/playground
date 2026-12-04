/**
 * UNO 纸牌 · 纯函数规则引擎。
 *
 * 状态流转：TURN → GAME_OVER
 *  - 2–8 人标准 108 张 UNO 牌组，每人起始 5 / 7 / 9 张（默认 7 张）
 *  - 开局翻开第一张非万能牌作为首张弃牌，并按规则生效（跳过 / 反转 / +2）
 *  - 2 人局中「反转」等效于「跳过」（当前玩家继续行动）
 *  - 可配置是否允许 +2 / +4 叠加抽牌（默认开启）
 *  - 摸牌堆耗尽时自动洗入弃牌堆（保留顶部一张）
 */
import { err, shuffle, type EngineResult, type Rng } from '../common/core.js';
import {
  canPlayUnoCard,
  createUnoDeck,
  isUnoColor,
  sortUnoHand,
  unoHandPoints,
  type UnoCard,
  type UnoColor,
  type UnoWildCard,
} from './cards.js';

export const UNO_MIN_PLAYERS = 2;
export const UNO_MAX_PLAYERS = 8;

export interface UnoConfig {
  /** 每人初始手牌数 */
  handSize: 5 | 7 | 9;
  /** 每手思考时间（秒） */
  turnSeconds: 15 | 20 | 30 | 45 | 60;
  /** 允许 +2 / +4 叠加给下家 */
  stackDraw: boolean;
}

export const DEFAULT_UNO_CONFIG: UnoConfig = {
  handSize: 7,
  turnSeconds: 30,
  stackDraw: true,
};

export function sanitizeUnoConfig(input: unknown): UnoConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const handSize = ([5, 7, 9] as const).includes(raw.handSize as 5 | 7 | 9)
    ? (raw.handSize as UnoConfig['handSize'])
    : DEFAULT_UNO_CONFIG.handSize;
  const turnSeconds = ([15, 20, 30, 45, 60] as const).includes(raw.turnSeconds as 15 | 20 | 30 | 45 | 60)
    ? (raw.turnSeconds as UnoConfig['turnSeconds'])
    : DEFAULT_UNO_CONFIG.turnSeconds;
  const stackDraw = typeof raw.stackDraw === 'boolean' ? raw.stackDraw : DEFAULT_UNO_CONFIG.stackDraw;
  return { handSize, turnSeconds, stackDraw };
}

export type UnoPhase = 'TURN' | 'GAME_OVER';

export interface UnoSeat {
  id: string;
  nickname: string;
  hand: UnoCard[];
  online: boolean;
  left: boolean;
}

export interface UnoState {
  phase: UnoPhase;
  config: UnoConfig;
  seats: UnoSeat[];
  drawPile: UnoCard[];
  discardPile: UnoCard[];
  currentIdx: number;
  direction: 1 | -1;
  activeColor: UnoColor;
  pendingDraw: number;
  turnCount: number;
  deadline: number | null;
  winnerId: string | null;
  standings: string[];
  version: number;
}

export type UnoAction =
  | { type: 'play'; cardId: string; chosenColor?: UnoColor }
  | { type: 'draw' };

export type UnoEvent =
  | { type: 'GAME_STARTED'; firstCard: UnoCard; activeColor: UnoColor; firstPlayerId: string; direction: 1 | -1; pendingDraw: number }
  | { type: 'CARD_PLAYED'; playerId: string; card: UnoCard; activeColor: UnoColor; pendingDraw: number; direction: 1 | -1 }
  | { type: 'PLAYER_SKIPPED'; byId: string; targetId: string }
  | { type: 'DIRECTION_REVERSED'; byId: string; direction: 1 | -1; actedAsSkip: boolean }
  | { type: 'DREW_CARDS'; playerId: string; count: number; forced: boolean }
  | { type: 'DECK_RECYCLED'; count: number }
  | { type: 'UNO_CALLED'; playerId: string }
  | { type: 'AUTO_ACTION'; playerId: string }
  | { type: 'PLAYER_LEFT'; playerId: string }
  | { type: 'GAME_OVER'; winnerId: string | null; standings: string[] };

export interface UnoSeatView {
  id: string;
  nickname: string;
  handCount: number;
  points: number | null;
  online: boolean;
  left: boolean;
}

export interface UnoView {
  game: 'uno';
  phase: UnoPhase;
  config: UnoConfig;
  seats: UnoSeatView[];
  myId: string;
  myHand: UnoCard[];
  playableIds: string[];
  topCard: UnoCard;
  recentDiscard: UnoCard[];
  drawPileCount: number;
  activeColor: UnoColor;
  direction: 1 | -1;
  pendingDraw: number;
  turnCount: number;
  currentId: string | null;
  deadline: number | null;
  serverNow: number;
  winnerId: string | null;
  standings: string[];
  version: number;
  canAct: boolean;
}

function activeSeats(seats: readonly UnoSeat[]): UnoSeat[] {
  return seats.filter((s) => !s.left);
}

function stepSeat(seats: readonly UnoSeat[], fromIdx: number, direction: 1 | -1, steps = 1): number {
  const n = seats.length;
  let idx = fromIdx;
  let moved = 0;
  let guard = 0;
  while (moved < steps && guard < n * 4) {
    idx = (idx + direction + n) % n;
    guard += 1;
    if (!seats[idx]!.left) moved += 1;
  }
  return idx;
}

function computeStandings(seats: readonly UnoSeat[], winnerId: string | null): string[] {
  return seats
    .slice()
    .sort((a, b) => {
      if (a.id === winnerId) return -1;
      if (b.id === winnerId) return 1;
      if (a.left !== b.left) return a.left ? 1 : -1;
      if (a.hand.length !== b.hand.length) return a.hand.length - b.hand.length;
      return unoHandPoints(a.hand) - unoHandPoints(b.hand);
    })
    .map((s) => s.id);
}

function recycleIfNeeded(drawPile: UnoCard[], discardPile: UnoCard[], rng: Rng, events: UnoEvent[]): void {
  if (drawPile.length > 0 || discardPile.length <= 1) return;
  const top = discardPile[discardPile.length - 1]!;
  const rest = discardPile.slice(0, -1).map((c) =>
    c.type === 'wild' ? ({ ...c, chosenColor: null } satisfies UnoWildCard) : c,
  );
  const recycled = shuffle(rest, rng);
  drawPile.push(...recycled);
  discardPile.length = 0;
  discardPile.push(top);
  events.push({ type: 'DECK_RECYCLED', count: recycled.length });
}

function cloneState(s: UnoState): UnoState {
  return {
    ...s,
    seats: s.seats.map((seat) => ({ ...seat, hand: seat.hand.slice() })),
    drawPile: s.drawPile.slice(),
    discardPile: s.discardPile.slice(),
    standings: s.standings.slice(),
  };
}

export function createUnoGame(
  players: { id: string; nickname: string }[],
  rawConfig: unknown,
  rng: Rng,
  now: number,
): EngineResult<UnoState, UnoEvent> {
  if (players.length < UNO_MIN_PLAYERS || players.length > UNO_MAX_PLAYERS) {
    return err('NOT_ENOUGH_PLAYERS', `UNO 需要 ${UNO_MIN_PLAYERS}–${UNO_MAX_PLAYERS} 名玩家`);
  }
  const config = sanitizeUnoConfig(rawConfig);
  const deck = createUnoDeck(rng);
  const seats: UnoSeat[] = players.map((p) => ({
    id: p.id,
    nickname: p.nickname,
    hand: [],
    online: true,
    left: false,
  }));

  let cursor = 0;
  for (let c = 0; c < config.handSize; c += 1) {
    for (let i = 0; i < seats.length; i += 1) {
      seats[i]!.hand.push(deck[cursor++]!);
    }
  }

  // 第一张底牌尽量选非万能牌（参考 turnbased-cards-demo）
  let firstIdx = cursor;
  while (firstIdx < deck.length && deck[firstIdx]!.type === 'wild') firstIdx += 1;
  if (firstIdx >= deck.length) firstIdx = cursor;

  const firstCard = deck[firstIdx]!;
  const drawPile = [...deck.slice(cursor, firstIdx), ...deck.slice(firstIdx + 1)];
  const discardPile: UnoCard[] = [firstCard];

  let activeColor: UnoColor = firstCard.type === 'color' ? firstCard.color : 'red';
  let direction: 1 | -1 = 1;
  let currentIdx = 0;
  let pendingDraw = 0;

  if (firstCard.type === 'color') {
    if (firstCard.value === 'skip') {
      currentIdx = stepSeat(seats, 0, 1, 1);
    } else if (firstCard.value === 'reverse') {
      direction = -1;
      currentIdx = seats.length === 2 ? 1 : seats.length - 1;
    } else if (firstCard.value === 'draw2') {
      pendingDraw = 2;
    }
  } else {
    activeColor = 'red';
  }

  const state: UnoState = {
    phase: 'TURN',
    config,
    seats,
    drawPile,
    discardPile,
    currentIdx,
    direction,
    activeColor,
    pendingDraw,
    turnCount: 1,
    deadline: now + config.turnSeconds * 1000,
    winnerId: null,
    standings: [],
    version: 1,
  };

  const events: UnoEvent[] = [
    {
      type: 'GAME_STARTED',
      firstCard,
      activeColor,
      firstPlayerId: seats[currentIdx]!.id,
      direction,
      pendingDraw,
    },
  ];
  return { ok: true, state, events };
}

export function parseUnoAction(input: unknown): UnoAction | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  if (o.type === 'draw') return { type: 'draw' };
  if (o.type === 'play' && typeof o.cardId === 'string' && o.cardId.length > 0) {
    if (o.chosenColor !== undefined && !isUnoColor(o.chosenColor)) return null;
    return { type: 'play', cardId: o.cardId, chosenColor: o.chosenColor };
  }
  return null;
}

export function applyUnoAction(
  prev: UnoState,
  playerId: string,
  action: UnoAction,
  now: number,
  rng: Rng,
): EngineResult<UnoState, UnoEvent> {
  if (prev.phase !== 'TURN') return err('INVALID_PHASE', '对局已结束');
  const current = prev.seats[prev.currentIdx];
  if (!current || current.id !== playerId) return err('NOT_YOUR_TURN', '还没轮到你');

  const s = cloneState(prev);
  const events: UnoEvent[] = [];
  const seat = s.seats[s.currentIdx]!;
  const topCard = s.discardPile[s.discardPile.length - 1]!;

  if (action.type === 'draw') {
    const forced = s.pendingDraw > 0;
    const count = forced ? s.pendingDraw : 1;
    let drawn = 0;
    for (let i = 0; i < count; i += 1) {
      recycleIfNeeded(s.drawPile, s.discardPile, rng, events);
      const card = s.drawPile.pop();
      if (!card) break;
      seat.hand.push(card);
      drawn += 1;
    }
    s.pendingDraw = 0;
    s.currentIdx = stepSeat(s.seats, s.currentIdx, s.direction, 1);
    s.turnCount += 1;
    s.deadline = now + s.config.turnSeconds * 1000;
    s.version += 1;
    events.push({ type: 'DREW_CARDS', playerId, count: drawn, forced });
    return { ok: true, state: s, events };
  }

  // action.type === 'play'
  const handIdx = seat.hand.findIndex((c) => c.id === action.cardId);
  if (handIdx === -1) return err('INVALID_CARD', '手里没有这张牌');
  const rawCard = seat.hand[handIdx]!;
  if (!canPlayUnoCard(rawCard, topCard, s.activeColor, s.pendingDraw, s.config.stackDraw)) {
    return err('INVALID_CARD', s.pendingDraw > 0 ? '当前必须摸牌或叠加同级罚牌' : '这张牌和桌面花色或点数不匹配');
  }

  let played: UnoCard;
  if (rawCard.type === 'wild') {
    const color = action.chosenColor;
    if (!color || !isUnoColor(color)) return err('INVALID_ACTION', '出万能牌需要指定颜色');
    played = { ...rawCard, chosenColor: color };
    s.activeColor = color;
  } else {
    played = rawCard;
    s.activeColor = rawCard.color;
  }

  seat.hand.splice(handIdx, 1);
  s.discardPile.push(played);

  // 赢牌判定
  if (seat.hand.length === 0) {
    s.phase = 'GAME_OVER';
    s.winnerId = playerId;
    s.standings = computeStandings(s.seats, playerId);
    s.deadline = null;
    s.pendingDraw = 0;
    s.version += 1;
    events.push({
      type: 'CARD_PLAYED',
      playerId,
      card: played,
      activeColor: s.activeColor,
      pendingDraw: 0,
      direction: s.direction,
    });
    events.push({ type: 'GAME_OVER', winnerId: playerId, standings: s.standings });
    return { ok: true, state: s, events };
  }

  const aliveCount = activeSeats(s.seats).length;
  let nextIdx = stepSeat(s.seats, s.currentIdx, s.direction, 1);
  let skippedId: string | null = null;
  let reversedInfo: { actedAsSkip: boolean } | null = null;

  if (played.type === 'color') {
    if (played.value === 'reverse') {
      s.direction = (s.direction === 1 ? -1 : 1) as 1 | -1;
      if (aliveCount === 2) {
        // 两人局反转等效跳过，当前玩家继续出牌
        nextIdx = s.currentIdx;
        reversedInfo = { actedAsSkip: true };
      } else {
        nextIdx = stepSeat(s.seats, s.currentIdx, s.direction, 1);
        reversedInfo = { actedAsSkip: false };
      }
    } else if (played.value === 'skip') {
      const targetIdx = stepSeat(s.seats, s.currentIdx, s.direction, 1);
      skippedId = s.seats[targetIdx]!.id;
      nextIdx = stepSeat(s.seats, s.currentIdx, s.direction, 2);
    } else if (played.value === 'draw2') {
      s.pendingDraw += 2;
      nextIdx = stepSeat(s.seats, s.currentIdx, s.direction, 1);
    }
  } else if (played.wildType === 'wild_draw4') {
    s.pendingDraw += 4;
    nextIdx = stepSeat(s.seats, s.currentIdx, s.direction, 1);
  }

  s.currentIdx = nextIdx;
  s.turnCount += 1;
  s.deadline = now + s.config.turnSeconds * 1000;
  s.version += 1;

  events.push({
    type: 'CARD_PLAYED',
    playerId,
    card: played,
    activeColor: s.activeColor,
    pendingDraw: s.pendingDraw,
    direction: s.direction,
  });
  if (reversedInfo) {
    events.push({ type: 'DIRECTION_REVERSED', byId: playerId, direction: s.direction, actedAsSkip: reversedInfo.actedAsSkip });
  }
  if (skippedId) {
    events.push({ type: 'PLAYER_SKIPPED', byId: playerId, targetId: skippedId });
  }
  if (seat.hand.length === 1) {
    events.push({ type: 'UNO_CALLED', playerId });
  }

  return { ok: true, state: s, events };
}

export function handleUnoTimeout(prev: UnoState, now: number, rng: Rng): EngineResult<UnoState, UnoEvent> {
  if (prev.phase !== 'TURN') return { ok: true, state: prev, events: [] };
  const current = prev.seats[prev.currentIdx];
  if (!current) return { ok: true, state: prev, events: [] };
  const res = applyUnoAction(prev, current.id, { type: 'draw' }, now, rng);
  if (!res.ok) return res;
  return { ok: true, state: res.state, events: [{ type: 'AUTO_ACTION', playerId: current.id }, ...res.events] };
}

export function setUnoOnline(prev: UnoState, playerId: string, online: boolean): UnoState {
  const idx = prev.seats.findIndex((s) => s.id === playerId);
  if (idx === -1 || prev.seats[idx]!.online === online) return prev;
  const s = cloneState(prev);
  s.seats[idx]!.online = online;
  s.version += 1;
  return s;
}

export function removeUnoPlayer(prev: UnoState, playerId: string, now: number): EngineResult<UnoState, UnoEvent> {
  const idx = prev.seats.findIndex((s) => s.id === playerId);
  if (idx === -1 || prev.seats[idx]!.left) return { ok: true, state: prev, events: [] };
  const s = cloneState(prev);
  s.seats[idx]!.left = true;
  s.seats[idx]!.online = false;
  // 把离开玩家的手牌放回摸牌堆底部，避免卡死牌量
  const returned = s.seats[idx]!.hand.splice(0).map((c) =>
    c.type === 'wild' ? ({ ...c, chosenColor: null } satisfies UnoWildCard) : c,
  );
  s.drawPile.unshift(...returned);

  const events: UnoEvent[] = [{ type: 'PLAYER_LEFT', playerId }];
  const alive = activeSeats(s.seats);
  if (s.phase !== 'GAME_OVER' && alive.length <= 1) {
    s.phase = 'GAME_OVER';
    s.winnerId = alive[0]?.id ?? null;
    s.standings = computeStandings(s.seats, s.winnerId);
    s.deadline = null;
    s.pendingDraw = 0;
    s.version += 1;
    events.push({ type: 'GAME_OVER', winnerId: s.winnerId, standings: s.standings });
    return { ok: true, state: s, events };
  }

  if (s.phase === 'TURN' && s.currentIdx === idx) {
    s.currentIdx = stepSeat(s.seats, idx, s.direction, 1);
    s.deadline = now + s.config.turnSeconds * 1000;
  }
  s.version += 1;
  return { ok: true, state: s, events };
}

/** 构造发给指定玩家的视图：严格隐藏其他玩家手牌与摸牌堆顺序 */
export function buildUnoView(state: UnoState, playerId: string, now: number): UnoView {
  const me = state.seats.find((s) => s.id === playerId);
  const myHand = me ? sortUnoHand(me.hand) : [];
  const topCard = state.discardPile[state.discardPile.length - 1]!;
  const currentId = state.phase === 'TURN' ? (state.seats[state.currentIdx]?.id ?? null) : null;
  const canAct = state.phase === 'TURN' && currentId === playerId && !!me && !me.left;
  const playableIds = canAct
    ? myHand.filter((c) => canPlayUnoCard(c, topCard, state.activeColor, state.pendingDraw, state.config.stackDraw)).map((c) => c.id)
    : [];

  return {
    game: 'uno',
    phase: state.phase,
    config: state.config,
    seats: state.seats.map((s) => ({
      id: s.id,
      nickname: s.nickname,
      handCount: s.hand.length,
      points: state.phase === 'GAME_OVER' ? unoHandPoints(s.hand) : null,
      online: s.online,
      left: s.left,
    })),
    myId: playerId,
    myHand,
    playableIds,
    topCard,
    recentDiscard: state.discardPile.slice(-3),
    drawPileCount: state.drawPile.length,
    activeColor: state.activeColor,
    direction: state.direction,
    pendingDraw: state.pendingDraw,
    turnCount: state.turnCount,
    currentId,
    deadline: state.deadline,
    serverNow: now,
    winnerId: state.winnerId,
    standings: state.standings,
    version: state.version,
    canAct,
  };
}
