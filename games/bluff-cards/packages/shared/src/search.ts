/**
 * 前瞻搜索（给「AI 大模型」玩家当计算器用）。
 *
 * 做法：只用自己能知道的信息（自己的手牌、记牌记忆、公开张数与宣称），
 * 把别人手里 / 牌堆里看不见的牌按约束随机「补全」成多种可能的完整局面，
 * 对每个候选操作在这些局面里用「高手」打法把整局打完，统计胜率。
 * 同一批补全局面用于所有候选，降低比较时的随机误差。
 *
 * 公平性：补全只用看不见的牌随机发，从不读取真实的对手手牌。
 */

import { buildDeck } from './deck.js';
import {
  advanceAfterReveal,
  applyChallenge,
  buildView,
  handleTimeout,
  passTurn,
  playCards,
} from './engine.js';
import type { RuleEvent } from './events.js';
import {
  assessClaim,
  createBotMemory,
  decideBotAction,
  observeEvent,
  rememberOwnPlay,
  type BotAction,
  type BotMemory,
  type BotView,
} from './bot.js';
import { cardSupportsClaim, type Card, type GameConfig, type GameState, type Rank } from './types.js';

type Rng = () => number;
type Kind = Rank | 'W';

export interface SearchCandidate {
  action: BotAction;
  /** 给人（和大模型）看的说明 */
  label: string;
  /** 模拟胜率 0~1 */
  winRate: number;
  samples: number;
}

export interface SearchResult {
  best: SearchCandidate;
  candidates: SearchCandidate[];
}

const kindOf = (card: Card): Kind => (card.kind === 'normal' && card.rank ? card.rank : 'W');

/** 用「点数 / 万能」造一张占位牌（只用于模拟） */
function fakeCard(kind: Kind, seq: number): Card {
  return kind === 'W'
    ? { id: `sim-${seq}`, deck: 9, kind: 'small', rank: null, copy: seq, suit: 'joker' }
    : { id: `sim-${seq}`, deck: 9, kind: 'normal', rank: kind, copy: seq, suit: 'spade' };
}

function shuffleInPlace<T>(list: T[], rng: Rng): T[] {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

function takeKinds(pool: Kind[], wanted: Kind[]): Kind[] {
  const taken: Kind[] = [];
  for (const kind of wanted) {
    const i = pool.indexOf(kind);
    if (i >= 0) taken.push(pool.splice(i, 1)[0]!);
  }
  return taken;
}

/** 全场所有牌的点数构成 */
function universe(config: GameConfig, memory: BotMemory): Kind[] {
  if (config.dealMode === 'identical' && memory.initialHand) {
    const out: Kind[] = [];
    for (let i = 0; i < Math.max(1, memory.playerCount); i += 1) out.push(...memory.initialHand);
    return out;
  }
  return buildDeck(config).map(kindOf);
}

/**
 * 按自己的信息随机补全一个完整局面。
 * activeLie：质疑窗口里那手牌是否按「说谎」来补全（由说谎概率抽样决定）。
 */
function determinize(
  view: BotView & { config: GameConfig },
  memory: BotMemory,
  rng: Rng,
  activeLie: boolean,
): { state: GameState; pileOwners: Record<string, Kind[]> } {
  let seq = 0;
  const make = (kinds: Kind[]) => kinds.map((k) => fakeCard(k, seq++));
  const pool = universe(view.config, memory);
  takeKinds(pool, view.yourHand.map(kindOf));
  takeKinds(pool, memory.pileMine);
  takeKinds(pool, memory.burnedMine);
  const knownTaken: Record<string, Kind[]> = {};
  for (const [id, list] of Object.entries(memory.known)) knownTaken[id] = takeKinds(pool, list);
  shuffleInPlace(pool, rng);

  const claim = view.phase === 'CHALLENGE_WINDOW' ? view.lastClaim : null;
  let activeCards: Kind[] = [];
  if (claim) {
    const supports = (k: Kind) => k === claim.rank || k === 'W';
    if (activeLie) {
      // 至少一张不符合宣称，其余随机
      const bad = pool.findIndex((k) => !supports(k));
      if (bad >= 0) activeCards.push(pool.splice(bad, 1)[0]!);
      activeCards.push(...pool.splice(0, Math.max(0, claim.count - activeCards.length)));
    } else {
      for (let i = 0; i < pool.length && activeCards.length < claim.count; ) {
        if (supports(pool[i]!)) activeCards.push(pool.splice(i, 1)[0]!);
        else i += 1;
      }
      // 理论上不够时（概率估计偏差），用随机牌补足
      activeCards.push(...pool.splice(0, Math.max(0, claim.count - activeCards.length)));
    }
  }

  const hands: Record<string, Card[]> = { [view.youId]: view.yourHand.slice() };
  for (const p of view.players) {
    const known = knownTaken[p.id] ?? [];
    const need = Math.max(0, p.cardCount - known.length);
    hands[p.id] = make([...known.slice(0, p.cardCount), ...pool.splice(0, need)]);
  }
  const pileOthers = Math.max(0, view.pileCount - activeCards.length - memory.pileMine.length);
  const othersInPile = pool.splice(0, pileOthers);
  const pile = make([...memory.pileMine, ...othersInPile]);
  // 牌堆里别人那部分按「谁出过几张」分给他们，让模拟里的对手也记得自己放进去的牌
  const pileOwners: Record<string, Kind[]> = {};
  let cursor = 0;
  for (const play of memory.pilePlays) {
    const part = othersInPile.slice(cursor, cursor + play.count);
    cursor += play.count;
    (pileOwners[play.playerId] ??= []).push(...part);
  }
  if (cursor < othersInPile.length) {
    const rest = othersInPile.slice(cursor);
    const opponents = view.players.map((p) => p.id);
    rest.forEach((k, i) => (pileOwners[opponents[i % Math.max(1, opponents.length)]!] ??= []).push(k));
  }
  if (claim && activeCards.length > 0) (pileOwners[claim.playerId] ??= []).push(...activeCards);

  const order = view.order.slice();
  const nicknames = Object.fromEntries(order.map((id) => [id, id]));
  const activePlay =
    claim && activeCards.length > 0
      ? { playerId: claim.playerId, cards: make(activeCards), claimedRank: claim.rank, claimedCount: claim.count, at: 0 }
      : null;
  const state: GameState = {
    phase: activePlay ? 'CHALLENGE_WINDOW' : 'PLAYER_TURN',
    config: view.config,
    order,
    nicknames,
    currentPlayerId: view.currentPlayerId,
    hands,
    pile,
    round: view.roundClaim
      ? {
          claim: view.roundClaim,
          starterId: view.roundStarterId ?? order[0]!,
          playCount: view.roundPlayCount,
          index: Math.max(1, view.roundIndex),
          lastPlayerId: view.roundLastPlayerId ?? undefined,
          passedIds: view.passedPlayerIds.slice(),
        }
      : null,
    lastCompletedRound: Math.max(0, view.roundIndex - 1),
    revealDurationMs: 0,
    activePlay,
    challenge: activePlay
      ? { eligiblePlayerIds: order.filter((id) => id !== claim!.playerId), deadline: Number.MAX_SAFE_INTEGER, locked: false }
      : null,
    challengeDeclinedIds: [],
    resolution: null,
    finishedPlayerIds: [],
    result: null,
    discardedCount: view.discardedCount,
    burnedCount: view.burnedCount,
    deadline: null,
    version: 1,
    onlinePlayerIds: order.slice(),
  };
  return { state, pileOwners };
}

/** 对一个已经补全的局面，执行第一步（候选操作），然后用高手打法打完整局；返回我是否赢 */
function rollout(
  start: GameState,
  selfId: string,
  first: BotAction,
  selfMemory: BotMemory,
  rng: Rng,
  _pileOwners: Record<string, Kind[]> = {},
): number {
  const memories: Record<string, BotMemory> = {};
  // 对手的记忆：只保留公开可推出的部分（回合进度、谁跟过几次、揭牌学到的习惯），
  // 去掉只有我知道的私有信息（我放进牌堆的牌、我认识的别人手牌）
  const publicPart = JSON.parse(JSON.stringify(selfMemory)) as BotMemory;
  for (const id of start.order) {
    if (id === selfId) {
      memories[id] = JSON.parse(JSON.stringify(selfMemory)) as BotMemory;
    } else {
      memories[id] = {
        ...createBotMemory(),
        ...JSON.parse(JSON.stringify(publicPart)),
        // 注：试过让模拟对手记得自己放进牌堆的牌，实测对高手胜率反而从 73% 降到 62%，所以保持空白
        pileMine: [],
        burnedMine: [],
        known: {},
        lastHand: null,
        collect: null,
        initialHand: start.config.dealMode === 'identical' ? publicPart.initialHand : null,
      } as BotMemory;
    }
  }
  const feed = (events: RuleEvent[]) => {
    for (const e of events) for (const id of start.order) observeEvent(memories[id]!, e, id);
  };
  let state = start;
  let now = 1;
  const apply = (id: string, action: BotAction | null): boolean => {
    let result: ReturnType<typeof playCards> | null = null;
    if (!action) return false;
    if (action.type === 'play') {
      const cards = (state.hands[id] ?? []).filter((c) => action.cardIds.includes(c.id));
      result = playCards(state, id, action.cardIds, action.claimedRank, now);
      if (result.ok) rememberOwnPlay(memories[id]!, cards);
    } else if (action.type === 'pass') result = passTurn(state, id, now);
    else if (action.type === 'challenge') result = applyChallenge(state, id, now);
    if (!result || !result.ok) return false;
    state = result.state;
    feed(result.events);
    return true;
  };

  // 第一步：候选操作
  if (first.type === 'decline') {
    // 不揭：交给其他人（模拟里先让别人决定，再由下家行动）
  } else if (!apply(selfId, first)) {
    return 0;
  }

  for (let steps = 0; state.phase !== 'GAME_OVER' && steps < 800; steps += 1) {
    now += 10;
    if (state.phase === 'PLAYER_TURN') {
      const id = state.currentPlayerId!;
      const view = { ...buildView(state, id, now), config: state.config };
      if (!apply(id, decideBotAction(view, memories[id]!, 'hard', rng))) {
        // 兜底：随便出一张
        const card = state.hands[id]![0]!;
        apply(id, { type: 'play', cardIds: [card.id], claimedRank: state.round?.claim ?? card.rank ?? state.config.enabledRanks[0]! });
      }
      continue;
    }
    if (state.phase === 'CHALLENGE_WINDOW') {
      const eligible = shuffleInPlace(state.challenge!.eligiblePlayerIds.slice(), rng);
      let acted = false;
      for (const id of eligible) {
        // 第一步选了「不揭」的自己，这一窗口内不再揭
        if (id === selfId && first.type === 'decline' && steps === 0) continue;
        const view = { ...buildView(state, id, now), config: state.config };
        const action = decideBotAction(view, memories[id]!, 'hard', rng);
        if (action && action.type !== 'decline' && apply(id, action)) {
          acted = true;
          break;
        }
      }
      if (!acted) {
        const nextUp = buildView(state, selfId, now).nextUpPlayerId;
        if (nextUp) {
          const view = { ...buildView(state, nextUp, now), config: state.config };
          const decision = decideBotAction(view, memories[nextUp]!, 'hard', rng);
          if (decision && decision.type !== 'challenge' && apply(nextUp, decision)) continue;
        }
        const r = handleTimeout(state, 'CHALLENGE_WINDOW', '', Number.MAX_SAFE_INTEGER);
        if (!r.ok) return 0;
        state = r.state;
        feed(r.events);
      }
      continue;
    }
    if (state.phase === 'REVEAL_RESULT') {
      const r = advanceAfterReveal(state, now);
      if (!r.ok) return 0;
      state = r.state;
      feed(r.events);
      continue;
    }
    break;
  }
  if (state.phase !== 'GAME_OVER') {
    // 没打完：按手牌少的一方近似
    const mine = state.hands[selfId]?.length ?? 99;
    const best = Math.min(...state.order.map((id) => state.hands[id]?.length ?? 99));
    return mine === best ? 0.5 : 0;
  }
  return state.result?.winnerId === selfId ? 1 : 0;
}

/* -------------------------------------------------------------------------- */
/*                                  候选生成                                   */
/* -------------------------------------------------------------------------- */

function junk(hand: Card[], exclude: Rank | null, count: number): Card[] {
  const groups = new Map<Rank, Card[]>();
  for (const c of hand) {
    if (c.kind !== 'normal' || !c.rank || c.rank === exclude) continue;
    groups.set(c.rank, [...(groups.get(c.rank) ?? []), c]);
  }
  return [...groups.values()].sort((a, b) => a.length - b.length).flat().slice(0, count);
}

function candidatesFor(view: BotView & { config: GameConfig }): SearchCandidate[] {
  const out: SearchCandidate[] = [];
  const seen = new Set<string>();
  const add = (action: BotAction, label: string) => {
    const key = action.type === 'play' ? `p:${action.claimedRank}:${action.cardIds.slice().sort().join(',')}` : action.type;
    if (seen.has(key)) return;
    if (action.type === 'play' && action.cardIds.length === 0) return;
    seen.add(key);
    out.push({ action, label, winRate: 0, samples: 0 });
  };
  const hand = view.yourHand as Card[];
  const ids = (cards: Card[]) => cards.map((c) => c.id);

  if (view.canChallenge) {
    add({ type: 'challenge' }, '揭牌');
    if (!view.isNextUp) add({ type: 'decline' }, '不揭，等别人');
  }
  if (!view.canPlay || hand.length === 0) return out;

  const claim = view.roundClaim;
  if (claim) {
    const natural = hand.filter((c) => c.kind === 'normal' && c.rank === claim);
    const wild = hand.filter((c) => c.kind !== 'normal');
    if (natural.length + wild.length === hand.length) add({ type: 'play', cardIds: ids(hand), claimedRank: claim }, `全部 ${hand.length} 张打出（全是真的，直接出完）`);
    if (natural.length) {
      add({ type: 'play', cardIds: ids(natural), claimedRank: claim }, `如实打出 ${natural.length} 张 ${claim}`);
      add({ type: 'play', cardIds: ids(natural.slice(0, 1)), claimedRank: claim }, `如实只打 1 张 ${claim}（留着其余的）`);
      const pad = junk(hand, claim, 1);
      if (pad.length) add({ type: 'play', cardIds: ids([...natural, ...pad]), claimedRank: claim }, `${natural.length} 张真 ${claim} 掺 1 张假牌`);
      const pad2 = junk(hand, claim, 2);
      if (pad2.length === 2) add({ type: 'play', cardIds: ids([...natural, ...pad2]), claimedRank: claim }, `${natural.length} 张真 ${claim} 掺 2 张假牌`);
    }
    if (wild.length) add({ type: 'play', cardIds: ids(wild.slice(0, 1)), claimedRank: claim }, `打 1 张万能牌充当 ${claim}（真的）`);
    for (const n of [1, 2, 3]) {
      const j = junk(hand, claim, n);
      if (j.length === n) add({ type: 'play', cardIds: ids(j), claimedRank: claim }, `撒谎：用 ${n} 张别的牌冒充 ${claim}`);
    }
    if (view.canPass) add({ type: 'pass' }, '不出');
    return out;
  }

  // 起手：选点数
  const groups = new Map<Rank, Card[]>();
  for (const c of hand) if (c.kind === 'normal' && c.rank) groups.set(c.rank, [...(groups.get(c.rank) ?? []), c]);
  const wild = hand.filter((c) => c.kind !== 'normal');
  if (groups.size <= 1) {
    const rank = groups.size === 1 ? [...groups.keys()][0]! : (view.config.enabledRanks[0] as Rank);
    add({ type: 'play', cardIds: ids(hand), claimedRank: rank }, `全部打出，宣称 ${rank}（全是真的，直接出完）`);
    return out;
  }
  const ranked = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 4);
  for (const [rank, cards] of ranked) {
    add({ type: 'play', cardIds: ids(cards), claimedRank: rank }, `起手如实打出 ${cards.length} 张 ${rank}`);
    const pad = junk(hand, rank, 1);
    if (pad.length) add({ type: 'play', cardIds: ids([...cards, ...pad]), claimedRank: rank }, `起手 ${cards.length} 张真 ${rank} 掺 1 张假牌`);
    if (wild.length) add({ type: 'play', cardIds: ids([...cards, ...wild]), claimedRank: rank }, `起手 ${cards.length} 张 ${rank} 加上万能牌（真的）`);
  }
  // 起手只打 1 张最少的点数（试探）
  const smallest = [...groups.entries()].sort((a, b) => a[1].length - b[1].length)[0]!;
  add({ type: 'play', cardIds: ids(smallest[1].slice(0, 1)), claimedRank: smallest[0] }, `起手只打 1 张 ${smallest[0]} 试探`);
  return out;
}

/**
 * 给当前局面的每个候选操作估一个胜率。
 * timeBudgetMs：总计算时间上限；samples：每个候选最多模拟多少局。
 */
export function searchBestAction(
  view: BotView & { config: GameConfig },
  memory: BotMemory,
  rng: Rng,
  options: { samples?: number; timeBudgetMs?: number } = {},
): SearchResult | null {
  const candidates = candidatesFor(view);
  // 把「高手」打法自己的选择也放进候选：搜索至少不会比它差
  const expert = decideBotAction(view, JSON.parse(JSON.stringify(memory)) as BotMemory, 'hard', () => 0.5);
  if (expert) {
    const key = (a: BotAction) =>
      a.type === 'play' ? `p:${a.claimedRank}:${a.cardIds.slice().sort().join(',')}` : a.type;
    if (!candidates.some((c) => key(c.action) === key(expert))) {
      const label =
        expert.type === 'play'
          ? `按常规打法出 ${expert.cardIds.length} 张，宣称 ${expert.claimedRank}`
          : expert.type === 'pass'
            ? '不出'
            : expert.type === 'challenge'
              ? '揭牌'
              : '不揭，等别人';
      candidates.push({ action: expert, label, winRate: 0, samples: 0 });
    }
  }
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return { best: { ...candidates[0]!, winRate: 0.5 }, candidates };
  const maxSamples = options.samples ?? 40;
  const deadline = Date.now() + (options.timeBudgetMs ?? 600);
  const pLie =
    view.canChallenge && view.lastClaim
      ? assessClaim(view, memory, view.lastClaim.playerId, view.lastClaim.rank, view.lastClaim.count, 'hard').pLie
      : 0;
  const wins = candidates.map(() => 0);
  let samples = 0;
  while (samples < maxSamples && (samples < 6 || Date.now() < deadline)) {
    const lie = rng() < pLie;
    const seed = Math.floor(rng() * 2 ** 31);
    for (let i = 0; i < candidates.length; i += 1) {
      // 同一个补全局面 + 同一串随机数，公平比较各候选
      const local = seeded(seed);
      const { state, pileOwners } = determinize(view, memory, local, lie);
      wins[i]! += rollout(state, view.youId, candidates[i]!.action, memory, local, pileOwners);
    }
    samples += 1;
  }
  for (let i = 0; i < candidates.length; i += 1) {
    candidates[i]!.winRate = wins[i]! / samples;
    candidates[i]!.samples = samples;
  }
  const sorted = candidates.slice().sort((a, b) => b.winRate - a.winRate);
  return { best: sorted[0]!, candidates: sorted };
}

/** 可复现的随机数（mulberry32） */
function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 判断某手牌在宣称下是否为真（测试与分析用） */
export function isTruthful(cards: Card[], claim: Rank): boolean {
  return cards.every((c) => cardSupportsClaim(c, claim));
}
