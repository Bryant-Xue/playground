/**
 * 贪心猪（公共领域骰子游戏 Pig，John Scarne 1945 年记录的民间玩法）纯规则引擎。
 *
 * 状态机：
 *
 *   TURN ──roll（没掷出 1）──▶ TURN（同一人，回合分累加）
 *    │  ──roll 掷出 1 ──────▶ 回合分清零，下一位
 *    │  ──hold ─────────────▶ 回合分存入总分，下一位
 *    └─ 有人存到目标分 ──▶ 最后一轮（其他人各再走一回合）──▶ GAME_OVER
 *
 * 双骰模式：任意一颗是 1 → 回合分清零；两颗都是 1（蛇眼）→ 总分也清零。
 */

import { err, type EngineResult, type Rng } from '../common/core.js';

export interface PigConfig {
  /** 目标分；0 = 按人数自动（2–4 人 100，5–6 人 75，7–8 人 50） */
  target: number;
  /** 骰子数：1 或 2 */
  dice: 1 | 2;
  /** 每步思考时间（秒） */
  turnSeconds: number;
}

export const DEFAULT_PIG_CONFIG: PigConfig = { target: 0, dice: 1, turnSeconds: 20 };
export const PIG_MIN_PLAYERS = 2;
export const PIG_MAX_PLAYERS = 8;
export const PIG_TARGETS = [50, 75, 100] as const;
export const PIG_TURN_SECONDS = [10, 15, 20, 30] as const;

export function autoTarget(players: number): number {
  if (players <= 4) return 100;
  if (players <= 6) return 75;
  return 50;
}

export function sanitizePigConfig(input: unknown): Partial<PigConfig> {
  if (!input || typeof input !== 'object') return {};
  const raw = input as Record<string, unknown>;
  const out: Partial<PigConfig> = {};
  if (raw.target === 0 || (PIG_TARGETS as readonly unknown[]).includes(raw.target)) out.target = raw.target as number;
  if (raw.dice === 1 || raw.dice === 2) out.dice = raw.dice;
  if ((PIG_TURN_SECONDS as readonly unknown[]).includes(raw.turnSeconds)) out.turnSeconds = raw.turnSeconds as number;
  return out;
}

export type PigPhase = 'TURN' | 'GAME_OVER';

export interface PigSeat {
  id: string;
  nickname: string;
}

export type RollOutcome = 'add' | 'bust' | 'wipe';

export interface PigState {
  kind: 'pig';
  version: number;
  config: PigConfig;
  target: number;
  turnMs: number;
  seats: PigSeat[];
  scores: Record<string, number>;
  /** 中途离开的人 */
  left: string[];
  phase: PigPhase;
  currentId: string | null;
  turnTotal: number;
  /** 本回合已掷的骰子 */
  turnRolls: number[][];
  lastRoll: { playerId: string; dice: number[]; outcome: RollOutcome } | null;
  deadline: number | null;
  /** 第几回合（每有人结束一回合 +1） */
  turnNo: number;
  /** 有人达到目标后，还要再走最后一回合的人 */
  finalQueue: string[] | null;
  triggerId: string | null;
  winnerId: string | null;
  online: string[];
  /** 每人的统计：掷骰次数、爆掉次数、最大单回合得分 */
  stats: Record<string, { rolls: number; busts: number; best: number }>;
}

export type PigAction = { type: 'roll' } | { type: 'hold' };

export type PigEvent =
  | { type: 'TURN'; playerId: string; deadline: number; final: boolean }
  | { type: 'ROLLED'; playerId: string; dice: number[]; outcome: RollOutcome; turnTotal: number; score: number }
  | { type: 'HELD'; playerId: string; gained: number; score: number }
  | { type: 'FINAL_ROUND'; triggerId: string; score: number }
  | { type: 'AUTO_ACTION'; playerId: string; action: PigAction['type'] }
  | { type: 'PLAYER_LEFT'; playerId: string }
  | { type: 'GAME_OVER'; winnerId: string | null; standings: string[]; scores: Record<string, number> };

export type PigResult = EngineResult<PigState, PigEvent>;

function activeIds(state: PigState): string[] {
  return state.seats.filter((s) => !state.left.includes(s.id)).map((s) => s.id);
}

function nextActive(state: PigState, fromId: string): string | null {
  const n = state.seats.length;
  const start = state.seats.findIndex((s) => s.id === fromId);
  for (let step = 1; step <= n; step += 1) {
    const seat = state.seats[(start + step) % n]!;
    if (!state.left.includes(seat.id)) return seat.id;
  }
  return null;
}

export function pigStandings(state: PigState): string[] {
  const order = state.seats.map((s) => s.id);
  const active = activeIds(state).sort((a, b) => {
    const diff = (state.scores[b] ?? 0) - (state.scores[a] ?? 0);
    if (diff !== 0) return diff;
    // 同分：先达到目标的人在前，其次按座位
    if (a === state.triggerId) return -1;
    if (b === state.triggerId) return 1;
    return order.indexOf(a) - order.indexOf(b);
  });
  return [...active, ...state.left.slice().reverse()];
}

function clone(state: PigState): PigState {
  return {
    ...state,
    version: state.version + 1,
    scores: { ...state.scores },
    left: [...state.left],
    turnRolls: state.turnRolls.map((r) => [...r]),
    finalQueue: state.finalQueue ? [...state.finalQueue] : null,
    online: [...state.online],
    stats: Object.fromEntries(Object.entries(state.stats).map(([k, v]) => [k, { ...v }])),
  };
}

export interface CreatePigOptions {
  players: PigSeat[];
  config?: Partial<PigConfig>;
  rng: Rng;
  now: number;
  firstId?: string;
}

export function createPigGame(options: CreatePigOptions): PigResult {
  const { players, rng, now } = options;
  if (players.length < PIG_MIN_PLAYERS) return err('NOT_ENOUGH_PLAYERS', `至少需要 ${PIG_MIN_PLAYERS} 名玩家`);
  if (players.length > PIG_MAX_PLAYERS) return err('ROOM_FULL', `最多 ${PIG_MAX_PLAYERS} 名玩家`);
  const config: PigConfig = { ...DEFAULT_PIG_CONFIG, ...sanitizePigConfig(options.config) };
  const firstId =
    options.firstId && players.some((p) => p.id === options.firstId)
      ? options.firstId
      : players[Math.floor(rng() * players.length)]!.id;
  const state: PigState = {
    kind: 'pig',
    version: 0,
    config,
    target: config.target > 0 ? config.target : autoTarget(players.length),
    turnMs: config.turnSeconds * 1000,
    seats: players.map((p) => ({ id: p.id, nickname: p.nickname })),
    scores: Object.fromEntries(players.map((p) => [p.id, 0])),
    left: [],
    phase: 'TURN',
    currentId: firstId,
    turnTotal: 0,
    turnRolls: [],
    lastRoll: null,
    deadline: now + config.turnSeconds * 1000,
    turnNo: 1,
    finalQueue: null,
    triggerId: null,
    winnerId: null,
    online: players.map((p) => p.id),
    stats: Object.fromEntries(players.map((p) => [p.id, { rolls: 0, busts: 0, best: 0 }])),
  };
  return { ok: true, state, events: [{ type: 'TURN', playerId: firstId, deadline: state.deadline!, final: false }] };
}

function finish(state: PigState, events: PigEvent[]): void {
  state.phase = 'GAME_OVER';
  state.currentId = null;
  state.deadline = null;
  const standings = pigStandings(state);
  state.winnerId = standings[0] ?? null;
  events.push({ type: 'GAME_OVER', winnerId: state.winnerId, standings, scores: { ...state.scores } });
}

/** 结束当前玩家的回合，交给下一位（或结算） */
function endTurn(state: PigState, fromId: string, now: number, events: PigEvent[]): void {
  state.turnTotal = 0;
  state.turnRolls = [];
  state.turnNo += 1;
  if (activeIds(state).length <= 1) {
    finish(state, events);
    return;
  }
  if (state.finalQueue) {
    state.finalQueue = state.finalQueue.filter((id) => id !== fromId && !state.left.includes(id));
    const next = state.finalQueue[0];
    if (!next) {
      finish(state, events);
      return;
    }
    state.currentId = next;
  } else {
    state.currentId = nextActive(state, fromId);
  }
  state.deadline = now + state.turnMs;
  events.push({ type: 'TURN', playerId: state.currentId!, deadline: state.deadline, final: state.finalQueue !== null });
}

export function rollDice(count: number, rng: Rng): number[] {
  return Array.from({ length: count }, () => 1 + Math.floor(rng() * 6));
}

export function applyPigAction(state: PigState, playerId: string, action: PigAction, now: number, rng: Rng): PigResult {
  if (state.phase !== 'TURN') return err('INVALID_PHASE', '对局已结束');
  if (!state.seats.some((s) => s.id === playerId) || state.left.includes(playerId)) {
    return err('NOT_IN_GAME', '你不在本局中');
  }
  if (state.currentId !== playerId) return err('NOT_YOUR_TURN', '还没轮到你');
  const next = clone(state);
  const events: PigEvent[] = [];
  const stat = next.stats[playerId]!;

  if (action?.type === 'roll') {
    const dice = rollDice(next.config.dice, rng);
    stat.rolls += 1;
    const ones = dice.filter((d) => d === 1).length;
    let outcome: RollOutcome = 'add';
    if (next.config.dice === 2 && ones === 2) outcome = 'wipe';
    else if (ones > 0) outcome = 'bust';
    next.turnRolls.push(dice);
    next.lastRoll = { playerId, dice, outcome };
    if (outcome === 'add') {
      next.turnTotal += dice.reduce((a, b) => a + b, 0);
      next.deadline = now + next.turnMs;
      events.push({ type: 'ROLLED', playerId, dice, outcome, turnTotal: next.turnTotal, score: next.scores[playerId]! });
      return { ok: true, state: next, events };
    }
    stat.busts += 1;
    if (outcome === 'wipe') next.scores[playerId] = 0;
    next.turnTotal = 0;
    events.push({ type: 'ROLLED', playerId, dice, outcome, turnTotal: 0, score: next.scores[playerId]! });
    endTurn(next, playerId, now, events);
    return { ok: true, state: next, events };
  }

  if (action?.type === 'hold') {
    if (next.turnTotal <= 0) return err('INVALID_ACTION', '至少先掷一次骰子');
    const gained = next.turnTotal;
    next.scores[playerId] = (next.scores[playerId] ?? 0) + gained;
    stat.best = Math.max(stat.best, gained);
    events.push({ type: 'HELD', playerId, gained, score: next.scores[playerId]! });
    if (!next.finalQueue && next.scores[playerId]! >= next.target) {
      // 达到目标：其他每人再走最后一回合
      next.triggerId = playerId;
      const queue: string[] = [];
      let cursor = playerId;
      for (let i = 0; i < next.seats.length; i += 1) {
        const n = nextActive(next, cursor);
        if (!n || n === playerId) break;
        queue.push(n);
        cursor = n;
      }
      next.finalQueue = [playerId, ...queue];
      events.push({ type: 'FINAL_ROUND', triggerId: playerId, score: next.scores[playerId]! });
    }
    endTurn(next, playerId, now, events);
    return { ok: true, state: next, events };
  }
  return err('INVALID_ACTION', '无效操作');
}

export function handlePigTimeout(state: PigState, now: number, rng: Rng): PigResult {
  if (state.phase !== 'TURN' || !state.currentId) return err('INVALID_PHASE', '对局已结束');
  const playerId = state.currentId;
  const action: PigAction = state.turnTotal > 0 ? { type: 'hold' } : { type: 'roll' };
  const result = applyPigAction(state, playerId, action, now, rng);
  if (!result.ok) return result;
  return { ok: true, state: result.state, events: [{ type: 'AUTO_ACTION', playerId, action: action.type }, ...result.events] };
}

export function removePigPlayer(state: PigState, playerId: string, now: number, _rng: Rng): PigResult {
  if (!state.seats.some((s) => s.id === playerId)) return err('NOT_IN_GAME', '玩家不在本局');
  if (state.left.includes(playerId)) return { ok: true, state, events: [] };
  const next = clone(state);
  const events: PigEvent[] = [{ type: 'PLAYER_LEFT', playerId }];
  const wasCurrent = next.currentId === playerId;
  next.left.push(playerId);
  next.online = next.online.filter((id) => id !== playerId);
  if (next.phase === 'GAME_OVER') return { ok: true, state: next, events };
  if (next.finalQueue) next.finalQueue = next.finalQueue.filter((id) => id !== playerId || wasCurrent);
  if (activeIds(next).length <= 1) {
    finish(next, events);
  } else if (wasCurrent) {
    endTurn(next, playerId, now, events);
  }
  return { ok: true, state: next, events };
}

export function setPigOnline(state: PigState, playerId: string, online: boolean): PigState {
  const has = state.online.includes(playerId);
  if (has === online) return state;
  return { ...state, online: online ? [...state.online, playerId] : state.online.filter((id) => id !== playerId) };
}

export interface PigView {
  kind: 'pig';
  version: number;
  phase: PigPhase;
  youId: string;
  seats: { id: string; nickname: string; score: number; left: boolean; online: boolean }[];
  target: number;
  dice: 1 | 2;
  currentId: string | null;
  turnTotal: number;
  turnRolls: number[][];
  lastRoll: PigState['lastRoll'];
  deadline: number | null;
  serverNow: number;
  turnNo: number;
  finalQueue: string[] | null;
  triggerId: string | null;
  winnerId: string | null;
  standings: string[];
  canRoll: boolean;
  canHold: boolean;
  stats: PigState['stats'];
  config: PigConfig;
}

/** 贪心猪没有隐藏信息：每个人的视图只有 youId 和可操作按钮不同 */
export function buildPigView(state: PigState, viewerId: string, now: number): PigView {
  const yourTurn = state.phase === 'TURN' && state.currentId === viewerId;
  return {
    kind: 'pig',
    version: state.version,
    phase: state.phase,
    youId: viewerId,
    seats: state.seats.map((s) => ({
      id: s.id,
      nickname: s.nickname,
      score: state.scores[s.id] ?? 0,
      left: state.left.includes(s.id),
      online: state.online.includes(s.id),
    })),
    target: state.target,
    dice: state.config.dice,
    currentId: state.currentId,
    turnTotal: state.turnTotal,
    turnRolls: state.turnRolls.map((r) => [...r]),
    lastRoll: state.lastRoll,
    deadline: state.deadline,
    serverNow: now,
    turnNo: state.turnNo,
    finalQueue: state.finalQueue ? [...state.finalQueue] : null,
    triggerId: state.triggerId,
    winnerId: state.winnerId,
    standings: state.phase === 'GAME_OVER' ? pigStandings(state) : [],
    canRoll: yourTurn,
    canHold: yourTurn && state.turnTotal > 0,
    stats: state.stats,
    config: state.config,
  };
}

export function parsePigAction(input: unknown): PigAction | null {
  if (!input || typeof input !== 'object') return null;
  const type = (input as Record<string, unknown>).type;
  if (type === 'roll' || type === 'hold') return { type };
  return null;
}
