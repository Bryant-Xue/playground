/**
 * 夜市抢铃 —— 原创拍铃反应游戏（基于公共领域纸牌游戏 Snap 的「对子就拍」玩法，加了原创功能牌）。
 *
 * 规则：
 *  - 56 张牌：4 种小吃（烤串 / 饺子 / 糖葫芦 / 奶茶）× 数量 1–4 × 3 份 = 48 张，
 *    加 4 张「🔔 抢购」和 4 张「🧑‍🍳 老板盯着」。平均发给所有人，牌面朝下。
 *  - 轮流把自己牌堆顶的一张翻开，放在自己面前的明牌堆上（只看得到每堆最上面一张）。
 *  - 什么时候拍铃：
 *      ① 任意两堆最上面的牌一模一样（同一种小吃、同样数量）——「对子」；
 *      ② 任何一堆最上面是「🔔 抢购」。
 *    但只要有任何一堆最上面是「🧑‍🍳 老板盯着」，这时拍铃一律算错。
 *  - 拍对：收走所有明牌堆，洗进自己的牌堆底，然后由他接着翻牌。
 *  - 拍错：给其他每人各一张牌（牌不够就给到没有为止）。
 *  - 手里没牌、面前也没明牌的人出局。剩一人，或者到了时间上限时牌最多的人获胜。
 *
 * 公平：抢铃时服务端先开一个很短的判定窗口（默认 120 毫秒），窗口内所有正确的拍铃
 * 按「到达时间 − 估算的单程网络延迟」比先后，抵消一部分网速差异。
 *
 * 引擎是纯函数：时间、随机数、延迟估计都由调用方传入。
 */

import { err, shuffle, type EngineResult, type Rng } from '../common/core.js';

export const SNACKS = ['skewer', 'dumpling', 'haw', 'tea'] as const;
export type Snack = (typeof SNACKS)[number];
export const SNACK_META: Record<Snack, { emoji: string; name: string; color: string }> = {
  skewer: { emoji: '🍢', name: '烤串', color: '#e8743b' },
  dumpling: { emoji: '🥟', name: '饺子', color: '#e2b04a' },
  haw: { emoji: '🍡', name: '糖葫芦', color: '#e0457b' },
  tea: { emoji: '🧋', name: '奶茶', color: '#a8794f' },
};

export type BellCard =
  | { id: string; kind: 'snack'; snack: Snack; count: 1 | 2 | 3 | 4 }
  | { id: string; kind: 'rush' }
  | { id: string; kind: 'boss' };

export function bellDeck(): BellCard[] {
  const deck: BellCard[] = [];
  for (const snack of SNACKS)
    for (const count of [1, 2, 3, 4] as const)
      for (let copy = 0; copy < 3; copy += 1) deck.push({ id: `${snack}${count}-${copy}`, kind: 'snack', snack, count });
  for (let i = 0; i < 4; i += 1) deck.push({ id: `rush-${i}`, kind: 'rush' });
  for (let i = 0; i < 4; i += 1) deck.push({ id: `boss-${i}`, kind: 'boss' });
  return deck;
}

export function cardKey(card: BellCard): string {
  return card.kind === 'snack' ? `${card.snack}${card.count}` : card.kind;
}

export function bellCardLabel(card: BellCard): string {
  if (card.kind === 'rush') return '🔔抢购';
  if (card.kind === 'boss') return '🧑‍🍳老板盯着';
  return `${SNACK_META[card.snack].emoji}×${card.count}`;
}

/** 当前这些堆顶能不能拍；reason 说明为什么 */
export function ringStatus(tops: (BellCard | null)[]): { ok: boolean; reason: 'pair' | 'rush' | 'boss' | 'none'; pairKey?: string } {
  const visible = tops.filter((c): c is BellCard => Boolean(c));
  if (visible.some((c) => c.kind === 'boss')) return { ok: false, reason: 'boss' };
  if (visible.some((c) => c.kind === 'rush')) return { ok: true, reason: 'rush' };
  const seen = new Set<string>();
  for (const c of visible) {
    if (c.kind !== 'snack') continue;
    const k = cardKey(c);
    if (seen.has(k)) return { ok: true, reason: 'pair', pairKey: k };
    seen.add(k);
  }
  return { ok: false, reason: 'none' };
}

/* -------------------------------------------------------------------------- */
/*                                    配置                                     */
/* -------------------------------------------------------------------------- */

export interface BellConfig {
  /** 时间上限（分钟），到时牌最多的人获胜 */
  minutes: number;
  /** 每次翻牌的时限（秒），超时自动翻 */
  flipSeconds: number;
  /** 「老板盯着」功能牌是否加入 */
  boss: boolean;
}

export const DEFAULT_BELL_CONFIG: BellConfig = { minutes: 10, flipSeconds: 4, boss: true };
export const BELL_MIN_PLAYERS = 2;
export const BELL_MAX_PLAYERS = 8;
export const BELL_MINUTES = [6, 10, 15] as const;
export const BELL_FLIP_SECONDS = [3, 4, 6] as const;
/** 抢铃判定窗口 */
export const RING_WINDOW_MS = 120;
/** 翻牌后至少隔这么久才能再翻（给大家反应时间，也防止过时的拍铃） */
export const FLIP_COOLDOWN_MS = 700;
/** 拍对后展示结果的时间 */
export const COLLECT_PAUSE_MS = 1400;
/** 最多认可的单程网络延迟补偿 */
export const MAX_LATENCY_COMP_MS = 150;

export function sanitizeBellConfig(input: unknown): Partial<BellConfig> {
  if (!input || typeof input !== 'object') return {};
  const raw = input as Record<string, unknown>;
  const out: Partial<BellConfig> = {};
  if ((BELL_MINUTES as readonly unknown[]).includes(raw.minutes)) out.minutes = raw.minutes as number;
  if ((BELL_FLIP_SECONDS as readonly unknown[]).includes(raw.flipSeconds)) out.flipSeconds = raw.flipSeconds as number;
  if (typeof raw.boss === 'boolean') out.boss = raw.boss;
  return out;
}

/* -------------------------------------------------------------------------- */
/*                                    状态                                     */
/* -------------------------------------------------------------------------- */

export type BellPhase = 'PLAY' | 'RING_WINDOW' | 'COLLECT' | 'GAME_OVER';

export interface BellSeat {
  id: string;
  nickname: string;
}

export interface RingCandidate {
  playerId: string;
  effectiveAt: number;
}

export interface BellState {
  kind: 'bell';
  version: number;
  config: BellConfig;
  seats: BellSeat[];
  /** 每人面朝下的牌堆（数组开头 = 顶） */
  piles: Record<string, BellCard[]>;
  /** 每人面朝上的明牌堆（数组末尾 = 顶） */
  faceUp: Record<string, BellCard[]>;
  out: string[];
  left: string[];
  phase: BellPhase;
  currentId: string | null;
  /** 当前阶段的截止时间 */
  deadline: number | null;
  /** 最早可以翻下一张的时间 */
  flipReadyAt: number;
  endsAt: number;
  ringWindow: { opensAt: number; candidates: RingCandidate[] } | null;
  lastCollect: { playerId: string; count: number; reason: 'pair' | 'rush' } | null;
  /** 最后一次翻牌的时间（算反应时间用） */
  flippedAt?: number | null;
  flips: number;
  winnerId: string | null;
  online: string[];
  stats: Record<string, { rings: number; wins: number; wrong: number; best: number }>;
}

export type BellAction = { type: 'flip' } | { type: 'ring'; latencyMs?: number };

export type BellEvent =
  | { type: 'FLIPPED'; playerId: string; card: BellCard; ringable: boolean }
  | { type: 'TURN'; playerId: string; deadline: number }
  | { type: 'RING_OPEN'; playerId: string }
  | {
      type: 'RING_WON';
      playerId: string;
      count: number;
      reason: 'pair' | 'rush';
      /** 同一窗口里也拍了、但慢了的人（按先后） */
      rivals: string[];
      /** 第二名比第一名慢多少毫秒（没有对手时 -1） */
      marginMs: number;
      /** 每个对手比赢家慢多少毫秒（已扣除网络延迟） */
      lags: Record<string, number>;
      /** 赢家从最后一张牌翻开到拍下的反应时间（已扣除网络延迟） */
      reactionMs: number | null;
    }
  | { type: 'RING_WRONG'; playerId: string; reason: 'boss' | 'none'; paid: Record<string, number> }
  | { type: 'PLAYER_OUT'; playerId: string }
  | { type: 'AUTO_ACTION'; playerId: string }
  | { type: 'PLAYER_LEFT'; playerId: string }
  | { type: 'GAME_OVER'; winnerId: string | null; standings: string[]; counts: Record<string, number>; reason: 'last' | 'time' };

export type BellResult = EngineResult<BellState, BellEvent>;

/* -------------------------------------------------------------------------- */
/*                                    工具                                     */
/* -------------------------------------------------------------------------- */

const total = (s: BellState, id: string) => (s.piles[id]?.length ?? 0) + (s.faceUp[id]?.length ?? 0);
export function bellAlive(s: BellState): string[] {
  return s.seats.map((x) => x.id).filter((id) => !s.out.includes(id));
}
function topsOf(s: BellState): (BellCard | null)[] {
  return bellAlive(s).map((id) => s.faceUp[id]?.at(-1) ?? null).concat(
    // 已出局的人面前如果还有明牌，也算在桌上
    s.out.map((id) => s.faceUp[id]?.at(-1) ?? null),
  );
}

/** 下一个手里还有牌、能翻的人 */
function nextFlipper(s: BellState, fromId: string, includeSelf = false): string | null {
  const n = s.seats.length;
  const start = s.seats.findIndex((x) => x.id === fromId);
  for (let step = includeSelf ? 0 : 1; step <= n; step += 1) {
    const id = s.seats[(start + step + n) % n]!.id;
    if (!s.out.includes(id) && (s.piles[id]?.length ?? 0) > 0) return id;
  }
  return null;
}

export function bellStandings(s: BellState): string[] {
  const alive = bellAlive(s).sort((a, b) => total(s, b) - total(s, a));
  const outOrder = s.out.filter((id) => !s.left.includes(id)).slice().reverse();
  return [...alive, ...outOrder, ...s.left.slice().reverse()];
}

function clone(s: BellState): BellState {
  return {
    ...s,
    version: s.version + 1,
    piles: Object.fromEntries(Object.entries(s.piles).map(([k, v]) => [k, [...v]])),
    faceUp: Object.fromEntries(Object.entries(s.faceUp).map(([k, v]) => [k, [...v]])),
    out: [...s.out],
    left: [...s.left],
    ringWindow: s.ringWindow ? { ...s.ringWindow, candidates: [...s.ringWindow.candidates] } : null,
    online: [...s.online],
    stats: Object.fromEntries(Object.entries(s.stats).map(([k, v]) => [k, { ...v }])),
  };
}

/* -------------------------------------------------------------------------- */
/*                                  创建对局                                   */
/* -------------------------------------------------------------------------- */

export function createBellGame(o: { players: BellSeat[]; config?: Partial<BellConfig>; rng: Rng; now: number; firstId?: string }): BellResult {
  const { players, rng, now } = o;
  if (players.length < BELL_MIN_PLAYERS) return err('NOT_ENOUGH_PLAYERS', `至少需要 ${BELL_MIN_PLAYERS} 名玩家`);
  if (players.length > BELL_MAX_PLAYERS) return err('ROOM_FULL', `最多 ${BELL_MAX_PLAYERS} 名玩家`);
  const config: BellConfig = { ...DEFAULT_BELL_CONFIG, ...sanitizeBellConfig(o.config) };
  let deck = shuffle(
    bellDeck().filter((c) => config.boss || c.kind !== 'boss'),
    rng,
  );
  // 人数除不尽时，多出来的牌不用（保证起手公平）
  deck = deck.slice(0, deck.length - (deck.length % players.length));
  const per = deck.length / players.length;
  const piles: Record<string, BellCard[]> = {};
  players.forEach((p, i) => (piles[p.id] = deck.slice(i * per, (i + 1) * per)));
  const firstId = o.firstId && players.some((p) => p.id === o.firstId) ? o.firstId : players[Math.floor(rng() * players.length)]!.id;
  const state: BellState = {
    kind: 'bell',
    version: 0,
    config,
    seats: players.map((p) => ({ id: p.id, nickname: p.nickname })),
    piles,
    faceUp: Object.fromEntries(players.map((p) => [p.id, []])),
    out: [],
    left: [],
    phase: 'PLAY',
    currentId: firstId,
    deadline: now + config.flipSeconds * 1000,
    flipReadyAt: now,
    endsAt: now + config.minutes * 60_000,
    ringWindow: null,
    lastCollect: null,
    flippedAt: null,
    flips: 0,
    winnerId: null,
    online: players.map((p) => p.id),
    stats: Object.fromEntries(players.map((p) => [p.id, { rings: 0, wins: 0, wrong: 0, best: 0 }])),
  };
  return { ok: true, state, events: [{ type: 'TURN', playerId: firstId, deadline: state.deadline! }] };
}

/* -------------------------------------------------------------------------- */
/*                                   推进                                     */
/* -------------------------------------------------------------------------- */

function finish(s: BellState, reason: 'last' | 'time', events: BellEvent[]): void {
  s.phase = 'GAME_OVER';
  s.currentId = null;
  s.deadline = null;
  s.ringWindow = null;
  const standings = bellStandings(s);
  s.winnerId = standings[0] ?? null;
  events.push({
    type: 'GAME_OVER',
    winnerId: s.winnerId,
    standings,
    counts: Object.fromEntries(s.seats.map((x) => [x.id, total(s, x.id)])),
    reason,
  });
}

/** 检查出局；只剩一人（或没人能翻牌）就结束 */
function checkOuts(s: BellState, events: BellEvent[]): boolean {
  for (const id of bellAlive(s)) {
    if (total(s, id) === 0) {
      s.out.push(id);
      events.push({ type: 'PLAYER_OUT', playerId: id });
    }
  }
  const alive = bellAlive(s);
  if (alive.length <= 1) {
    finish(s, 'last', events);
    return true;
  }
  return false;
}

function setTurn(s: BellState, playerId: string | null, now: number, events: BellEvent[]): void {
  if (!playerId) {
    // 谁也翻不了牌了（所有人的牌都摊在桌上）：把桌上的明牌洗回给各自，继续
    for (const id of bellAlive(s)) {
      s.piles[id] = shuffle(s.faceUp[id] ?? [], () => 0.5);
      s.faceUp[id] = [];
    }
    playerId = nextFlipper(s, s.seats[0]!.id, true);
    if (!playerId) {
      finish(s, 'last', events);
      return;
    }
  }
  s.phase = 'PLAY';
  s.currentId = playerId;
  s.deadline = Math.min(Math.max(now, s.flipReadyAt) + s.config.flipSeconds * 1000, s.endsAt);
  events.push({ type: 'TURN', playerId, deadline: s.deadline });
}

function payPenalty(s: BellState, from: string): Record<string, number> {
  const paid: Record<string, number> = {};
  for (const id of bellAlive(s)) {
    if (id === from) continue;
    // 先从手里的牌付，手里没了从明牌堆底付
    const card = s.piles[from]!.length > 0 ? s.piles[from]!.pop() : s.faceUp[from]!.shift();
    if (!card) break;
    s.piles[id]!.push(card);
    paid[id] = 1;
  }
  return paid;
}

function resolveWindow(s: BellState, now: number, rng: Rng, events: BellEvent[]): void {
  const win = s.ringWindow!;
  const sorted = [...win.candidates].sort((a, b) => a.effectiveAt - b.effectiveAt);
  const winner = sorted[0]!;
  const status = ringStatus(topsOf(s));
  const reason = status.reason === 'rush' ? 'rush' : 'pair';
  const collected: BellCard[] = [];
  for (const id of s.seats.map((x) => x.id)) {
    collected.push(...(s.faceUp[id] ?? []));
    s.faceUp[id] = [];
  }
  s.piles[winner.playerId] = [...s.piles[winner.playerId]!, ...shuffle(collected, rng)];
  const st = s.stats[winner.playerId]!;
  st.wins += 1;
  st.best = Math.max(st.best, collected.length);
  s.ringWindow = null;
  s.lastCollect = { playerId: winner.playerId, count: collected.length, reason };
  events.push({
    type: 'RING_WON',
    playerId: winner.playerId,
    count: collected.length,
    reason,
    rivals: sorted.slice(1).map((c) => c.playerId),
    marginMs: sorted[1] ? Math.round(sorted[1].effectiveAt - winner.effectiveAt) : -1,
    lags: Object.fromEntries(sorted.slice(1).map((c) => [c.playerId, Math.max(0, Math.round(c.effectiveAt - winner.effectiveAt))])),
    reactionMs: s.flippedAt != null ? Math.max(0, Math.round(winner.effectiveAt - s.flippedAt)) : null,
  });
  if (checkOuts(s, events)) return;
  // 展示一下收牌，然后由拍对的人接着翻
  s.phase = 'COLLECT';
  s.currentId = winner.playerId;
  s.deadline = now + COLLECT_PAUSE_MS;
  s.flipReadyAt = now + COLLECT_PAUSE_MS;
}

/* -------------------------------------------------------------------------- */
/*                                  玩家操作                                   */
/* -------------------------------------------------------------------------- */

export function applyBellAction(state: BellState, playerId: string, action: BellAction, now: number, rng: Rng): BellResult {
  if (state.phase === 'GAME_OVER') return err('INVALID_PHASE', '对局已结束');
  if (!state.seats.some((x) => x.id === playerId) || state.out.includes(playerId)) return err('NOT_IN_GAME', '你已经出局了');

  if (action?.type === 'flip') {
    if (state.phase !== 'PLAY') return err('INVALID_PHASE', '先等抢铃结果');
    if (state.currentId !== playerId) return err('NOT_YOUR_TURN', '还没轮到你翻牌');
    if (now < state.flipReadyAt) return err('INVALID_ACTION', '慢一点，让大家看清楚');
    const s = clone(state);
    const events: BellEvent[] = [];
    const card = s.piles[playerId]!.shift();
    if (!card) return err('INVALID_ACTION', '你手里没牌了');
    s.faceUp[playerId]!.push(card);
    s.flips += 1;
    s.flippedAt = now;
    s.flipReadyAt = now + FLIP_COOLDOWN_MS;
    s.lastCollect = null;
    events.push({ type: 'FLIPPED', playerId, card, ringable: ringStatus(topsOf(s)).ok });
    if (now >= s.endsAt) {
      finish(s, 'time', events);
      return { ok: true, state: s, events };
    }
    setTurn(s, nextFlipper(s, playerId), now, events);
    return { ok: true, state: s, events };
  }

  if (action?.type === 'ring') {
    if (state.phase === 'COLLECT') return err('INVALID_PHASE', '已经有人拍到了');
    const s = clone(state);
    const events: BellEvent[] = [];
    const st = s.stats[playerId]!;
    st.rings += 1;
    const latency = Math.max(0, Math.min(MAX_LATENCY_COMP_MS, Number(action.latencyMs) || 0));
    const effectiveAt = now - latency;
    if (s.phase === 'RING_WINDOW') {
      // 窗口里：同一局面，记为候选
      if (!s.ringWindow!.candidates.some((c) => c.playerId === playerId)) s.ringWindow!.candidates.push({ playerId, effectiveAt });
      return { ok: true, state: s, events };
    }
    const status = ringStatus(topsOf(s));
    if (!status.ok) {
      st.wrong += 1;
      const paid = payPenalty(s, playerId);
      events.push({ type: 'RING_WRONG', playerId, reason: status.reason === 'boss' ? 'boss' : 'none', paid });
      if (checkOuts(s, events)) return { ok: true, state: s, events };
      // 拍错的人如果正好轮到他却没牌了，交给下一位
      if (s.currentId && (s.piles[s.currentId]?.length ?? 0) === 0) setTurn(s, nextFlipper(s, s.currentId), now, events);
      return { ok: true, state: s, events };
    }
    s.phase = 'RING_WINDOW';
    s.ringWindow = { opensAt: now, candidates: [{ playerId, effectiveAt }] };
    s.deadline = now + RING_WINDOW_MS;
    events.push({ type: 'RING_OPEN', playerId });
    return { ok: true, state: s, events };
  }
  return err('INVALID_ACTION', '无效操作');
}

/** 截止时间到：翻牌超时自动翻；抢铃窗口结束结算；收牌展示结束轮到拍对的人 */
export function handleBellTimeout(state: BellState, now: number, rng: Rng): BellResult {
  if (state.phase === 'GAME_OVER') return err('INVALID_PHASE', '对局已结束');
  const s = clone(state);
  const events: BellEvent[] = [];
  if (now >= s.endsAt && s.phase === 'PLAY') {
    finish(s, 'time', events);
    return { ok: true, state: s, events };
  }
  if (s.phase === 'RING_WINDOW') {
    resolveWindow(s, now, rng, events);
    return { ok: true, state: s, events };
  }
  if (s.phase === 'COLLECT') {
    const who = s.currentId && (s.piles[s.currentId]?.length ?? 0) > 0 ? s.currentId : nextFlipper(s, s.currentId ?? s.seats[0]!.id);
    setTurn(s, who, now, events);
    return { ok: true, state: s, events };
  }
  const id = s.currentId!;
  const r = applyBellAction({ ...state, flipReadyAt: Math.min(state.flipReadyAt, now) }, id, { type: 'flip' }, now, rng);
  if (!r.ok) return r;
  return { ok: true, state: r.state, events: [{ type: 'AUTO_ACTION', playerId: id }, ...r.events] };
}

export function removeBellPlayer(state: BellState, playerId: string, now: number, rng: Rng): BellResult {
  if (!state.seats.some((x) => x.id === playerId)) return err('NOT_IN_GAME', '玩家不在本局');
  if (state.left.includes(playerId)) return { ok: true, state, events: [] };
  const s = clone(state);
  const events: BellEvent[] = [{ type: 'PLAYER_LEFT', playerId }];
  s.left.push(playerId);
  s.online = s.online.filter((x) => x !== playerId);
  if (s.phase === 'GAME_OVER') return { ok: true, state: s, events };
  if (!s.out.includes(playerId)) s.out.push(playerId);
  // 他的手牌分给其他人（明牌留在桌上，谁拍到归谁）
  const cards = s.piles[playerId] ?? [];
  s.piles[playerId] = [];
  const alive = bellAlive(s);
  cards.forEach((c, i) => s.piles[alive[i % alive.length]!]!.push(c));
  if (s.ringWindow) s.ringWindow.candidates = s.ringWindow.candidates.filter((c) => c.playerId !== playerId);
  if (alive.length <= 1) {
    finish(s, 'last', events);
    return { ok: true, state: s, events };
  }
  if (s.phase === 'RING_WINDOW' && s.ringWindow!.candidates.length === 0) {
    s.ringWindow = null;
    setTurn(s, nextFlipper(s, playerId), now, events);
  } else if (s.currentId === playerId) {
    setTurn(s, nextFlipper(s, playerId), now, events);
  }
  void rng;
  return { ok: true, state: s, events };
}

export function setBellOnline(state: BellState, playerId: string, online: boolean): BellState {
  const has = state.online.includes(playerId);
  if (has === online) return state;
  return { ...state, online: online ? [...state.online, playerId] : state.online.filter((x) => x !== playerId) };
}

/* -------------------------------------------------------------------------- */
/*                                   视图                                     */
/* -------------------------------------------------------------------------- */

export interface BellSeatView {
  id: string;
  nickname: string;
  pile: number;
  faceUpCount: number;
  top: BellCard | null;
  out: boolean;
  left: boolean;
  online: boolean;
}

export interface BellView {
  kind: 'bell';
  version: number;
  phase: BellPhase;
  youId: string;
  seats: BellSeatView[];
  currentId: string | null;
  deadline: number | null;
  flipReadyAt: number;
  endsAt: number;
  serverNow: number;
  canFlip: boolean;
  canRing: boolean;
  ringWindowOpen: boolean;
  lastCollect: BellState['lastCollect'];
  winnerId: string | null;
  standings: string[];
  stats: BellState['stats'];
  config: BellConfig;
}

/** 牌面朝下的牌谁都看不到（包括自己）；所有人看到的明牌一样 */
export function buildBellView(s: BellState, viewerId: string, now: number): BellView {
  const inGame = s.seats.some((x) => x.id === viewerId) && !s.out.includes(viewerId);
  return {
    kind: 'bell',
    version: s.version,
    phase: s.phase,
    youId: viewerId,
    seats: s.seats.map((x) => ({
      id: x.id,
      nickname: x.nickname,
      pile: s.piles[x.id]?.length ?? 0,
      faceUpCount: s.faceUp[x.id]?.length ?? 0,
      top: s.faceUp[x.id]?.at(-1) ?? null,
      out: s.out.includes(x.id),
      left: s.left.includes(x.id),
      online: s.online.includes(x.id),
    })),
    currentId: s.currentId,
    deadline: s.deadline,
    flipReadyAt: s.flipReadyAt,
    endsAt: s.endsAt,
    serverNow: now,
    canFlip: inGame && s.phase === 'PLAY' && s.currentId === viewerId,
    canRing: inGame && (s.phase === 'PLAY' || s.phase === 'RING_WINDOW'),
    ringWindowOpen: s.phase === 'RING_WINDOW',
    lastCollect: s.lastCollect,
    winnerId: s.winnerId,
    standings: s.phase === 'GAME_OVER' ? bellStandings(s) : [],
    stats: s.stats,
    config: s.config,
  };
}

export function parseBellAction(input: unknown): BellAction | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  if (raw.type === 'flip') return { type: 'flip' };
  if (raw.type === 'ring') {
    const latency = Number(raw.latencyMs);
    return { type: 'ring', latencyMs: Number.isFinite(latency) ? latency : 0 };
  }
  return null;
}

export function bellTops(view: BellView): (BellCard | null)[] {
  return view.seats.map((x) => x.top);
}
