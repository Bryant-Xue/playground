/**
 * 游泳31（德国民间纸牌 Schwimmen / Einunddreißig）纯规则引擎。
 *
 * 显式状态机：
 *
 *   DEALER_CHOICE ──keep/swap──▶ TURN ──(31 / 火 / 敲门后每人再走一手)──▶ SHOWDOWN
 *        ▲                        │  ▲                                       │
 *        │                        └──┘ swap / swapAll / pass / knock         │
 *        └──────────────────────── 下一轮（超时自动推进） ◀──────────────────┘
 *                                                     只剩 1 人 ──▶ GAME_OVER
 *
 * 规则摘要：
 *  - 每人 3 张手牌，桌子中间 3 张明牌。轮到你时可以：换 1 张、3 张全换、过、敲门。
 *  - 一圈下来所有人都「过」，中间三张作废，翻开新的三张。
 *  - 有人敲门后，其他每人再走一手（不能再敲），然后亮牌。
 *  - 谁手里凑到 31 分（或三张 A = 火），立即亮牌。
 *  - 亮牌时分数最低的人（并列都算）丢一条命；火：除了他以外每人丢一条命。
 *  - 命用完后进入「游泳」状态，再输一次出局。最后留下的人获胜。
 *
 * 引擎是纯函数：不读时钟、不用 Math.random；时间和随机数都由调用方传入。
 */

import { err, shuffle, type EngineResult, type Rng } from '../common/core.js';
import { cardById, fullDeck, handScore, isFire, type Card } from './cards.js';

/* -------------------------------------------------------------------------- */
/*                                    配置                                     */
/* -------------------------------------------------------------------------- */

export interface SwimConfig {
  /** 每人的命数（不含游泳那一条）。0 = 按人数自动：2–4 人 3 条，5–6 人 2 条，7–8 人 1 条 */
  lives: number;
  /** 每手思考时间（秒），超时自动「过」 */
  turnSeconds: number;
  /** 三张 A = 火（33 分，其他人各丢一条命） */
  fire: boolean;
  /** 敲门的人如果垫底，多丢一条命 */
  knockPenalty: boolean;
}

export const DEFAULT_SWIM_CONFIG: SwimConfig = {
  lives: 0,
  turnSeconds: 30,
  fire: true,
  knockPenalty: false,
};

export const SWIM_MIN_PLAYERS = 2;
export const SWIM_MAX_PLAYERS = 8;
export const SWIM_TURN_SECONDS = [15, 20, 30, 45, 60] as const;

export function autoLives(playerCount: number): number {
  if (playerCount <= 4) return 3;
  if (playerCount <= 6) return 2;
  return 1;
}

export function sanitizeSwimConfig(input: unknown): Partial<SwimConfig> {
  if (!input || typeof input !== 'object') return {};
  const raw = input as Record<string, unknown>;
  const out: Partial<SwimConfig> = {};
  if (typeof raw.lives === 'number' && Number.isFinite(raw.lives)) {
    out.lives = Math.min(5, Math.max(0, Math.trunc(raw.lives)));
  }
  if (typeof raw.turnSeconds === 'number' && (SWIM_TURN_SECONDS as readonly number[]).includes(raw.turnSeconds)) {
    out.turnSeconds = raw.turnSeconds;
  }
  if (typeof raw.fire === 'boolean') out.fire = raw.fire;
  if (typeof raw.knockPenalty === 'boolean') out.knockPenalty = raw.knockPenalty;
  return out;
}

/* -------------------------------------------------------------------------- */
/*                                    状态                                     */
/* -------------------------------------------------------------------------- */

export type SwimPhase = 'DEALER_CHOICE' | 'TURN' | 'SHOWDOWN' | 'GAME_OVER';

export interface SwimSeat {
  id: string;
  nickname: string;
}

export type ShowdownReason = 'knock' | 'thirtyone' | 'fire';

export interface SwimShowdown {
  round: number;
  reason: ShowdownReason;
  /** 敲门的人 / 凑到 31 或火的人 */
  triggerId: string;
  hands: Record<string, Card[]>;
  scores: Record<string, number>;
  losers: string[];
  lifeLoss: Record<string, number>;
  /** 这一轮开始游泳的人 */
  nowSwimming: string[];
  /** 这一轮出局的人 */
  eliminated: string[];
  /** 本该全员出局时的保护：大家都留在场上 */
  spared: boolean;
}

export interface SwimState {
  kind: 'swim';
  version: number;
  config: SwimConfig;
  turnMs: number;
  showdownMs: number;
  seats: SwimSeat[];
  /** 命数；0 = 正在游泳 */
  lives: Record<string, number>;
  startLives: number;
  /** 出局顺序（先出局的在前） */
  out: string[];
  /** 中途离开的玩家（也在 out 里） */
  left: string[];
  round: number;
  dealerId: string;
  phase: SwimPhase;
  deck: Card[];
  /** 公开的弃牌（被换掉的中间牌） */
  discard: Card[];
  hands: Record<string, Card[]>;
  /** 庄家的第二手牌（谁都看不到） */
  spare: Card[] | null;
  middle: Card[];
  currentId: string | null;
  deadline: number | null;
  knockerId: string | null;
  /** 敲门后还没走最后一手的人（按顺序） */
  finalQueue: string[];
  passStreak: number;
  actionsThisRound: number;
  /**
   * 公开可推断的信息：每个人从中间拿走、且还没换回去的牌。
   * 这是任何认真记牌的人都能知道的，电脑玩家和真人看到的完全一样。
   */
  tracked: Record<string, Card[]>;
  lastShowdown: SwimShowdown | null;
  winnerId: string | null;
  online: string[];
}

export type SwimAction =
  | { type: 'dealerKeep' }
  | { type: 'dealerSwap' }
  | { type: 'swap'; handCardId: string; middleCardId: string }
  | { type: 'swapAll' }
  | { type: 'pass' }
  | { type: 'knock' };

export type SwimEvent =
  | { type: 'ROUND_STARTED'; round: number; dealerId: string; lives: Record<string, number> }
  | { type: 'DEALER_CHOSE'; playerId: string; swapped: boolean; middle: Card[] }
  | { type: 'SWAPPED'; playerId: string; gave: Card; took: Card }
  | { type: 'SWAPPED_ALL'; playerId: string; gave: Card[]; took: Card[] }
  | { type: 'PASSED'; playerId: string; streak: number }
  | { type: 'MIDDLE_REFRESHED'; discarded: Card[]; middle: Card[]; reshuffled: boolean }
  | { type: 'KNOCKED'; playerId: string }
  | { type: 'TURN'; playerId: string; deadline: number; final: boolean }
  | { type: 'AUTO_ACTION'; playerId: string }
  | { type: 'SHOWDOWN'; showdown: SwimShowdown }
  | { type: 'PLAYER_LEFT'; playerId: string }
  | { type: 'GAME_OVER'; winnerId: string | null; standings: string[] };

export type SwimResult = EngineResult<SwimState, SwimEvent>;

/* -------------------------------------------------------------------------- */
/*                                    工具                                     */
/* -------------------------------------------------------------------------- */

export function isAlive(state: SwimState, id: string): boolean {
  return state.seats.some((s) => s.id === id) && !state.out.includes(id);
}

export function aliveIds(state: SwimState): string[] {
  return state.seats.filter((s) => !state.out.includes(s.id)).map((s) => s.id);
}

/** 从某个座位往后（顺时针）找下一个还在场的人 */
export function nextAlive(state: SwimState, fromId: string): string | null {
  const n = state.seats.length;
  const start = state.seats.findIndex((s) => s.id === fromId);
  for (let step = 1; step <= n; step += 1) {
    const seat = state.seats[(start + step + n) % n]!;
    if (!state.out.includes(seat.id)) return seat.id;
  }
  return null;
}

/** 最终名次：冠军在前，越晚出局越靠前，中途离开的排最后 */
export function standingsOf(state: SwimState): string[] {
  const alive = aliveIds(state);
  const outOrder = state.out.filter((id) => !state.left.includes(id)).slice().reverse();
  const left = state.left.slice().reverse();
  return [...alive, ...outOrder, ...left];
}

function clone(state: SwimState): SwimState {
  return {
    ...state,
    version: state.version + 1,
    lives: { ...state.lives },
    out: [...state.out],
    left: [...state.left],
    deck: [...state.deck],
    discard: [...state.discard],
    hands: Object.fromEntries(Object.entries(state.hands).map(([k, v]) => [k, [...v]])),
    spare: state.spare ? [...state.spare] : null,
    middle: [...state.middle],
    finalQueue: [...state.finalQueue],
    tracked: Object.fromEntries(Object.entries(state.tracked).map(([k, v]) => [k, [...v]])),
    online: [...state.online],
  };
}

function draw(state: SwimState, count: number, rng: Rng): { cards: Card[]; reshuffled: boolean } {
  let reshuffled = false;
  if (state.deck.length < count) {
    state.deck = [...state.deck, ...shuffle(state.discard, rng)];
    state.discard = [];
    reshuffled = true;
  }
  const cards = state.deck.slice(0, count);
  state.deck = state.deck.slice(count);
  return { cards, reshuffled };
}

function trackTake(state: SwimState, playerId: string, took: Card[], gave: Card[]): void {
  const gaveIds = new Set(gave.map((c) => c.id));
  const list = (state.tracked[playerId] ?? []).filter((c) => !gaveIds.has(c.id));
  state.tracked[playerId] = [...list, ...took];
}

/* -------------------------------------------------------------------------- */
/*                                  创建对局                                   */
/* -------------------------------------------------------------------------- */

export interface CreateSwimOptions {
  players: SwimSeat[];
  config?: Partial<SwimConfig>;
  rng: Rng;
  now: number;
  /** 亮牌结果展示时长 */
  showdownMs?: number;
  /** 指定第一轮庄家（测试用）；默认随机 */
  dealerId?: string;
}

export function createSwimGame(options: CreateSwimOptions): SwimResult {
  const { players, rng, now } = options;
  if (players.length < SWIM_MIN_PLAYERS) return err('NOT_ENOUGH_PLAYERS', `至少需要 ${SWIM_MIN_PLAYERS} 名玩家`);
  if (players.length > SWIM_MAX_PLAYERS) return err('ROOM_FULL', `最多 ${SWIM_MAX_PLAYERS} 名玩家`);
  const config: SwimConfig = { ...DEFAULT_SWIM_CONFIG, ...sanitizeSwimConfig(options.config) };
  const startLives = config.lives > 0 ? config.lives : autoLives(players.length);
  const dealerId =
    options.dealerId && players.some((p) => p.id === options.dealerId)
      ? options.dealerId
      : players[Math.floor(rng() * players.length)]!.id;

  const state: SwimState = {
    kind: 'swim',
    version: 0,
    config,
    turnMs: config.turnSeconds * 1000,
    showdownMs: options.showdownMs ?? 6500,
    seats: players.map((p) => ({ id: p.id, nickname: p.nickname })),
    lives: Object.fromEntries(players.map((p) => [p.id, startLives])),
    startLives,
    out: [],
    left: [],
    round: 0,
    dealerId,
    phase: 'DEALER_CHOICE',
    deck: [],
    discard: [],
    hands: {},
    spare: null,
    middle: [],
    currentId: null,
    deadline: null,
    knockerId: null,
    finalQueue: [],
    passStreak: 0,
    actionsThisRound: 0,
    tracked: {},
    lastShowdown: null,
    winnerId: null,
    online: players.map((p) => p.id),
  };
  const events: SwimEvent[] = [];
  startRound(state, dealerId, rng, now, events);
  return { ok: true, state, events };
}

function startRound(state: SwimState, dealerId: string, rng: Rng, now: number, events: SwimEvent[]): void {
  state.round += 1;
  state.dealerId = dealerId;
  state.deck = shuffle(fullDeck(), rng);
  state.discard = [];
  state.hands = {};
  state.tracked = {};
  state.middle = [];
  state.knockerId = null;
  state.finalQueue = [];
  state.passStreak = 0;
  state.actionsThisRound = 0;
  // 从庄家下家开始发牌
  const order: string[] = [];
  let cursor: string | null = dealerId;
  for (let i = 0; i < state.seats.length; i += 1) {
    cursor = nextAlive(state, cursor!);
    if (!cursor || order.includes(cursor)) break;
    order.push(cursor);
  }
  for (const id of order) {
    state.hands[id] = state.deck.slice(0, 3);
    state.deck = state.deck.slice(3);
    state.tracked[id] = [];
  }
  state.spare = state.deck.slice(0, 3);
  state.deck = state.deck.slice(3);
  state.phase = 'DEALER_CHOICE';
  state.currentId = dealerId;
  state.deadline = now + state.turnMs;
  events.push({ type: 'ROUND_STARTED', round: state.round, dealerId, lives: { ...state.lives } });
  events.push({ type: 'TURN', playerId: dealerId, deadline: state.deadline, final: false });
}

/* -------------------------------------------------------------------------- */
/*                                  回合推进                                   */
/* -------------------------------------------------------------------------- */

/** 轮到某人：如果他手里已经是 31 / 火，自动亮牌 */
function beginTurn(state: SwimState, playerId: string, now: number, events: SwimEvent[]): void {
  const hand = state.hands[playerId] ?? [];
  const score = handScore(hand, state.config.fire);
  if (score >= 31) {
    showdown(state, isFire(hand) && state.config.fire ? 'fire' : 'thirtyone', playerId, now, events);
    return;
  }
  state.phase = 'TURN';
  state.currentId = playerId;
  state.deadline = now + state.turnMs;
  events.push({ type: 'TURN', playerId, deadline: state.deadline, final: state.knockerId !== null });
}

/** 某人行动完毕：检查 31，然后交给下一位 */
function afterAction(state: SwimState, actorId: string, now: number, events: SwimEvent[]): void {
  state.actionsThisRound += 1;
  const hand = state.hands[actorId] ?? [];
  if (handScore(hand, state.config.fire) >= 31) {
    showdown(state, isFire(hand) && state.config.fire ? 'fire' : 'thirtyone', actorId, now, events);
    return;
  }
  advance(state, actorId, now, events);
}

function advance(state: SwimState, fromId: string, now: number, events: SwimEvent[]): void {
  if (state.knockerId) {
    state.finalQueue = state.finalQueue.filter((id) => id !== fromId && isAlive(state, id));
    const next = state.finalQueue[0];
    if (!next) {
      showdown(state, 'knock', state.knockerId, now, events);
      return;
    }
    beginTurn(state, next, now, events);
    return;
  }
  const next = nextAlive(state, fromId);
  if (!next) {
    finishGame(state, events);
    return;
  }
  beginTurn(state, next, now, events);
}

function showdown(state: SwimState, reason: ShowdownReason, triggerId: string, now: number, events: SwimEvent[]): void {
  const alive = aliveIds(state);
  const scores: Record<string, number> = {};
  const hands: Record<string, Card[]> = {};
  for (const id of alive) {
    hands[id] = [...(state.hands[id] ?? [])];
    scores[id] = handScore(hands[id]!, state.config.fire);
  }
  let losers: string[];
  if (reason === 'fire') {
    losers = alive.filter((id) => id !== triggerId);
  } else {
    const min = Math.min(...alive.map((id) => scores[id]!));
    losers = alive.filter((id) => scores[id] === min);
  }
  const lifeLoss: Record<string, number> = {};
  for (const id of losers) {
    lifeLoss[id] = state.config.knockPenalty && reason === 'knock' && id === state.knockerId ? 2 : 1;
  }

  const before = { ...state.lives };
  const nowSwimming: string[] = [];
  let eliminated: string[] = [];
  for (const id of losers) {
    const next = (state.lives[id] ?? 0) - lifeLoss[id]!;
    if (next < 0) eliminated.push(id);
    else {
      state.lives[id] = next;
      if (next === 0 && (before[id] ?? 0) > 0) nowSwimming.push(id);
    }
  }
  let spared = false;
  if (eliminated.length > 0 && eliminated.length === alive.length) {
    // 所有人同时出局：谁也不出局，大家继续游
    spared = true;
    for (const id of eliminated) state.lives[id] = 0;
    eliminated = [];
  } else {
    for (const id of eliminated) {
      state.lives[id] = 0;
      state.out.push(id);
    }
  }

  const result: SwimShowdown = {
    round: state.round,
    reason,
    triggerId,
    hands,
    scores,
    losers,
    lifeLoss,
    nowSwimming,
    eliminated,
    spared,
  };
  state.lastShowdown = result;
  state.phase = 'SHOWDOWN';
  state.currentId = null;
  state.deadline = now + state.showdownMs;
  state.spare = null;
  events.push({ type: 'SHOWDOWN', showdown: result });
  if (aliveIds(state).length <= 1) finishGame(state, events);
}

function finishGame(state: SwimState, events: SwimEvent[]): void {
  const alive = aliveIds(state);
  state.phase = 'GAME_OVER';
  state.currentId = null;
  state.deadline = null;
  state.winnerId = alive.length === 1 ? alive[0]! : null;
  events.push({ type: 'GAME_OVER', winnerId: state.winnerId, standings: standingsOf(state) });
}

/* -------------------------------------------------------------------------- */
/*                                  玩家操作                                   */
/* -------------------------------------------------------------------------- */

export function applySwimAction(
  state: SwimState,
  playerId: string,
  action: SwimAction,
  now: number,
  rng: Rng,
): SwimResult {
  if (!action || typeof action !== 'object') return err('INVALID_ACTION', '无效操作');
  if (!isAlive(state, playerId)) return err('NOT_IN_GAME', '你已不在本局中');
  if (state.currentId !== playerId) return err('NOT_YOUR_TURN', '还没轮到你');

  if (state.phase === 'DEALER_CHOICE') {
    if (action.type !== 'dealerKeep' && action.type !== 'dealerSwap') {
      return err('INVALID_PHASE', '庄家先决定：留下这手牌，还是换成另一手');
    }
    const next = clone(state);
    const events: SwimEvent[] = [];
    const hand = next.hands[playerId]!;
    const spare = next.spare ?? [];
    const swapped = action.type === 'dealerSwap';
    if (swapped) {
      next.hands[playerId] = spare;
      next.middle = hand;
    } else {
      next.middle = spare;
    }
    next.spare = null;
    events.push({ type: 'DEALER_CHOSE', playerId, swapped, middle: [...next.middle] });
    // 庄家换牌后如果直接 31，立即亮牌；否则由庄家下家开始
    const dealerHand = next.hands[playerId]!;
    if (handScore(dealerHand, next.config.fire) >= 31) {
      showdown(next, isFire(dealerHand) && next.config.fire ? 'fire' : 'thirtyone', playerId, now, events);
    } else {
      const first = nextAlive(next, playerId);
      if (first) beginTurn(next, first, now, events);
    }
    return { ok: true, state: next, events };
  }

  if (state.phase !== 'TURN') return err('INVALID_PHASE', '现在不能行动');
  const final = state.knockerId !== null;

  switch (action.type) {
    case 'swap': {
      const hand = state.hands[playerId] ?? [];
      const give = hand.find((c) => c.id === action.handCardId);
      const take = state.middle.find((c) => c.id === action.middleCardId);
      if (!give || !take) return err('INVALID_CARD', '请选择一张手牌和一张中间的牌');
      const next = clone(state);
      const events: SwimEvent[] = [];
      next.hands[playerId] = next.hands[playerId]!.map((c) => (c.id === give.id ? take : c));
      next.middle = next.middle.map((c) => (c.id === take.id ? give : c));
      trackTake(next, playerId, [take], [give]);
      next.passStreak = 0;
      events.push({ type: 'SWAPPED', playerId, gave: give, took: take });
      afterAction(next, playerId, now, events);
      return { ok: true, state: next, events };
    }
    case 'swapAll': {
      const next = clone(state);
      const events: SwimEvent[] = [];
      const gave = next.hands[playerId]!;
      const took = next.middle;
      next.hands[playerId] = [...took];
      next.middle = [...gave];
      trackTake(next, playerId, took, gave);
      next.passStreak = 0;
      events.push({ type: 'SWAPPED_ALL', playerId, gave: [...gave], took: [...took] });
      afterAction(next, playerId, now, events);
      return { ok: true, state: next, events };
    }
    case 'pass': {
      const next = clone(state);
      const events: SwimEvent[] = [];
      next.passStreak += 1;
      events.push({ type: 'PASSED', playerId, streak: next.passStreak });
      if (!final && next.passStreak >= aliveIds(next).length) {
        // 一圈都过：中间三张作废，翻新三张
        const discarded = next.middle;
        next.discard = [...next.discard, ...discarded];
        const drawn = draw(next, 3, rng);
        next.middle = drawn.cards;
        next.passStreak = 0;
        events.push({ type: 'MIDDLE_REFRESHED', discarded: [...discarded], middle: [...next.middle], reshuffled: drawn.reshuffled });
      }
      afterAction(next, playerId, now, events);
      return { ok: true, state: next, events };
    }
    case 'knock': {
      if (final) return err('INVALID_ACTION', '已经有人敲过门了');
      if (state.actionsThisRound === 0) return err('INVALID_ACTION', '每轮第一手不能敲门，先看看牌吧');
      const next = clone(state);
      const events: SwimEvent[] = [];
      next.knockerId = playerId;
      next.passStreak = 0;
      // 敲门的人之后，其他每人按顺序再走一手
      const queue: string[] = [];
      let cursor = playerId;
      for (let i = 0; i < next.seats.length; i += 1) {
        const n = nextAlive(next, cursor);
        if (!n || n === playerId) break;
        queue.push(n);
        cursor = n;
      }
      next.finalQueue = queue;
      events.push({ type: 'KNOCKED', playerId });
      next.actionsThisRound += 1;
      advance(next, playerId, now, events);
      return { ok: true, state: next, events };
    }
    default:
      return err('INVALID_ACTION', '无效操作');
  }
}

/* -------------------------------------------------------------------------- */
/*                              超时 / 离开 / 在线                             */
/* -------------------------------------------------------------------------- */

/** 当前阶段的截止时间到了：庄家默认留牌、玩家默认「过」、亮牌展示结束后开下一轮 */
export function handleSwimTimeout(state: SwimState, now: number, rng: Rng): SwimResult {
  if (state.phase === 'GAME_OVER') return err('INVALID_PHASE', '对局已结束');
  if (state.phase === 'SHOWDOWN') {
    const next = clone(state);
    const events: SwimEvent[] = [];
    const prevDealer = state.dealerId;
    const dealer = isAlive(next, prevDealer) ? nextAlive(next, prevDealer) : nextAlive(next, prevDealer);
    if (!dealer || aliveIds(next).length <= 1) {
      finishGame(next, events);
    } else {
      startRound(next, dealer, rng, now, events);
    }
    return { ok: true, state: next, events };
  }
  const playerId = state.currentId;
  if (!playerId) return err('INVALID_PHASE', '没有需要超时处理的玩家');
  const action: SwimAction = state.phase === 'DEALER_CHOICE' ? { type: 'dealerKeep' } : { type: 'pass' };
  const result = applySwimAction(state, playerId, action, now, rng);
  if (!result.ok) return result;
  return { ok: true, state: result.state, events: [{ type: 'AUTO_ACTION', playerId }, ...result.events] };
}

/** 玩家中途离开：手牌作废，回合不会卡住；只剩 1 人时对局结束 */
export function removeSwimPlayer(state: SwimState, playerId: string, now: number, rng: Rng): SwimResult {
  if (!state.seats.some((s) => s.id === playerId)) return err('NOT_IN_GAME', '玩家不在本局');
  if (state.left.includes(playerId)) return { ok: true, state, events: [] };
  const next = clone(state);
  const events: SwimEvent[] = [{ type: 'PLAYER_LEFT', playerId }];
  next.left.push(playerId);
  next.online = next.online.filter((id) => id !== playerId);
  if (next.phase === 'GAME_OVER' || next.out.includes(playerId)) {
    if (!next.out.includes(playerId)) next.out.push(playerId);
    return { ok: true, state: next, events };
  }
  const wasCurrent = next.currentId === playerId;
  const phase = next.phase;
  next.out.push(playerId);
  next.discard = [...next.discard, ...(next.hands[playerId] ?? [])];
  delete next.hands[playerId];
  next.finalQueue = next.finalQueue.filter((id) => id !== playerId);

  if (aliveIds(next).length <= 1) {
    finishGame(next, events);
    return { ok: true, state: next, events };
  }
  if (phase === 'DEALER_CHOICE' && wasCurrent) {
    // 庄家走了：第二手牌翻成中间的牌，从他下家开始
    next.middle = next.spare ?? [];
    next.spare = null;
    events.push({ type: 'DEALER_CHOSE', playerId, swapped: false, middle: [...next.middle] });
    beginTurn(next, nextAlive(next, playerId)!, now, events);
  } else if (phase === 'TURN' && wasCurrent) {
    advance(next, playerId, now, events);
  } else if (phase === 'TURN' && next.knockerId && next.finalQueue.length === 0 && next.currentId === null) {
    showdown(next, 'knock', next.knockerId, now, events);
  }
  void rng;
  return { ok: true, state: next, events };
}

export function setSwimOnline(state: SwimState, playerId: string, online: boolean): SwimState {
  const has = state.online.includes(playerId);
  if (has === online) return state;
  return {
    ...state,
    online: online ? [...state.online, playerId] : state.online.filter((id) => id !== playerId),
  };
}

/* -------------------------------------------------------------------------- */
/*                                  玩家视图                                   */
/* -------------------------------------------------------------------------- */

export interface SwimSeatView {
  id: string;
  nickname: string;
  lives: number;
  swimming: boolean;
  out: boolean;
  left: boolean;
  online: boolean;
  cardCount: number;
}

export interface SwimView {
  kind: 'swim';
  version: number;
  phase: SwimPhase;
  youId: string;
  round: number;
  dealerId: string;
  seats: SwimSeatView[];
  startLives: number;
  middle: Card[];
  /** 只有自己的手牌 */
  hand: Card[];
  handScore: number;
  currentId: string | null;
  deadline: number | null;
  serverNow: number;
  knockerId: string | null;
  finalQueue: string[];
  passStreak: number;
  deckCount: number;
  discard: Card[];
  /** 公开可推断的「谁手里拿着从中间换走的哪张牌」 */
  tracked: Record<string, Card[]>;
  actionsThisRound: number;
  canAct: boolean;
  canKnock: boolean;
  lastShowdown: SwimShowdown | null;
  winnerId: string | null;
  standings: string[];
  config: SwimConfig;
}

export function buildSwimView(state: SwimState, viewerId: string, now: number): SwimView {
  const inGame = state.seats.some((s) => s.id === viewerId);
  const hand = inGame && isAlive(state, viewerId) ? [...(state.hands[viewerId] ?? [])] : [];
  const yourTurn = state.currentId === viewerId && (state.phase === 'TURN' || state.phase === 'DEALER_CHOICE');
  return {
    kind: 'swim',
    version: state.version,
    phase: state.phase,
    youId: viewerId,
    round: state.round,
    dealerId: state.dealerId,
    seats: state.seats.map((s) => ({
      id: s.id,
      nickname: s.nickname,
      lives: state.lives[s.id] ?? 0,
      swimming: !state.out.includes(s.id) && (state.lives[s.id] ?? 0) === 0,
      out: state.out.includes(s.id),
      left: state.left.includes(s.id),
      online: state.online.includes(s.id),
      cardCount: state.hands[s.id]?.length ?? 0,
    })),
    startLives: state.startLives,
    middle: [...state.middle],
    hand,
    handScore: handScore(hand, state.config.fire),
    currentId: state.currentId,
    deadline: state.deadline,
    serverNow: now,
    knockerId: state.knockerId,
    finalQueue: [...state.finalQueue],
    passStreak: state.passStreak,
    deckCount: state.deck.length,
    discard: [...state.discard],
    tracked: Object.fromEntries(
      Object.entries(state.tracked)
        .filter(([id]) => id !== viewerId)
        .map(([id, cards]) => [id, [...cards]]),
    ),
    actionsThisRound: state.actionsThisRound,
    canAct: yourTurn,
    canKnock: yourTurn && state.phase === 'TURN' && state.knockerId === null && state.actionsThisRound > 0,
    lastShowdown: state.lastShowdown,
    winnerId: state.winnerId,
    standings: state.phase === 'GAME_OVER' ? standingsOf(state) : [],
    config: state.config,
  };
}

/** 校验并解析客户端传来的操作（防止伪造字段） */
export function parseSwimAction(input: unknown): SwimAction | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  switch (raw.type) {
    case 'dealerKeep':
    case 'dealerSwap':
    case 'swapAll':
    case 'pass':
    case 'knock':
      return { type: raw.type };
    case 'swap':
      if (typeof raw.handCardId !== 'string' || typeof raw.middleCardId !== 'string') return null;
      if (!cardById(raw.handCardId) || !cardById(raw.middleCardId)) return null;
      return { type: 'swap', handCardId: raw.handCardId, middleCardId: raw.middleCardId };
    default:
      return null;
  }
}

/** 某个玩家此刻所有合法操作（给电脑玩家和测试用） */
export function legalSwimActions(view: SwimView): SwimAction[] {
  if (!view.canAct) return [];
  if (view.phase === 'DEALER_CHOICE') return [{ type: 'dealerKeep' }, { type: 'dealerSwap' }];
  const out: SwimAction[] = [{ type: 'pass' }, { type: 'swapAll' }];
  for (const h of view.hand) for (const m of view.middle) out.push({ type: 'swap', handCardId: h.id, middleCardId: m.id });
  if (view.canKnock) out.push({ type: 'knock' });
  return out;
}
