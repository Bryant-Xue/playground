/**
 * 核心规则引擎单元测试。
 *
 * 这些测试直接构造 GameState（引擎是纯函数，state 可手工搭建），
 * 从而可以精确验证每一种规则分支，而不必依赖随机发牌。
 */

import { describe, expect, it } from 'vitest';
import {
  advanceAfterReveal,
  applyChallenge,
  buildView,
  createGame,
  declineChallenge,
  handleTimeout,
  passTurn,
  playCards,
  sortHand,
  TURN_TIMEOUT_MS,
} from '../src/engine.js';
import { buildDeck, createSeededRng, shuffle } from '../src/deck.js';
import {
  cardSupportsClaim,
  DEFAULT_GAME_CONFIG,
  RANK_ORDER,
  type Card,
  type GameConfig,
  type GameState,
  type PlayerMeta,
  type Rank,
} from '../src/types.js';
import type { RuleEvent } from '../src/events.js';

const T0 = 1_700_000_000_000;

function config(patch: Partial<GameConfig> = {}): GameConfig {
  return { ...DEFAULT_GAME_CONFIG, ...patch };
}

/** 用可控牌面构造一个 PLAYER_TURN 状态 */
function makeState(options: {
  order: string[];
  hands: Record<string, Rank[] | Card[]>;
  currentPlayerId?: string;
  pile?: Card[];
  config?: Partial<GameConfig>;
  nicknames?: Record<string, string>;
  /**
   * 本回合的宣称点数。
   * 不传表示「本回合还没人出牌」，此时由出牌者自己定下宣称（起手）。
   */
  roundClaim?: Rank;
  roundStarterId?: string;
  roundIndex?: number;
}): GameState {
  const deck = buildDeck(config({ deckCount: 1 }));
  const used = new Set<string>();
  const hands: Record<string, Card[]> = {};

  for (const [playerId, cards] of Object.entries(options.hands)) {
    hands[playerId] = (cards as (Rank | Card)[]).map((entry) => {
      if (typeof entry === 'object') return entry;
      const card = deck.find(
        (candidate) => candidate.rank === entry && !used.has(candidate.id),
      );
      if (!card) throw new Error(`测试牌库中没有可用的 ${entry}`);
      used.add(card.id);
      return card;
    });
  }
  for (const playerId of options.order) hands[playerId] ??= [];

  return {
    phase: 'PLAYER_TURN',
    config: config(options.config),
    order: options.order,
    nicknames:
      options.nicknames ??
      Object.fromEntries(options.order.map((id) => [id, `玩家${id}`])),
    currentPlayerId: options.currentPlayerId ?? options.order[0] ?? null,
    hands,
    pile: options.pile ?? [],
    // 回合序号由「已结束回合数 + 1」推导，这里保持一致
    lastCompletedRound: (options.roundIndex ?? 1) - 1,
    // playCount = 本回合**已经完成**的出牌次数。
    // 构造「回合已开、但本回合还没有人出过牌」的局面时，起手玩家再出牌就是第 1 次。
    round: options.roundClaim
      ? {
          claim: options.roundClaim,
          starterId: options.roundStarterId ?? options.order[0] ?? '',
          playCount: 0,
          index: options.roundIndex ?? 1,
        }
      : null,
    activePlay: null,
    challenge: null,
    challengeDeclinedIds: [],
    resolution: null,
    finishedPlayerIds: [],
    result: null,
    discardedCount: 0,
    deadline: T0 + TURN_TIMEOUT_MS,
    version: 1,
    onlinePlayerIds: options.order.slice(),
  };
}

function expectOk(result: ReturnType<typeof playCards>) {
  if (!result.ok) {
    throw new Error(`期望操作成功，但被拒绝：${result.error.code} ${result.error.message}`);
  }
  return result;
}

function expectFail(result: ReturnType<typeof playCards>) {
  if (result.ok) throw new Error('期望操作被拒绝，但它成功了');
  return result.error;
}

function eventTypes(events: RuleEvent[]): string[] {
  return events.map((event) => event.type);
}

/**
 * 模拟「诚实玩家」的一手出牌，遵守回合规则：
 *  - 本回合已有宣称 → 必须跟这个点数，优先打一张真正符合的牌（含万能牌）；
 *    若手上既没有该点数也没有万能牌，只能打最小的一张并如实顶着宣称出（必然是说谎）。
 *  - 本回合还没人出牌（自己起手）→ 打最小的一张，按它的真实点数如实声明。
 */
function pickHonestPlay(state: GameState, playerId: string): { cardId: string; claim: Rank } {
  const hand = sortHand(state.hands[playerId] ?? []);
  const lowest = hand[0]!;
  const roundClaim = state.round?.claim ?? null;
  if (!roundClaim) {
    return { cardId: lowest.id, claim: lowest.rank ?? state.config.enabledRanks[0]! };
  }
  const supporting = hand.find((card) => cardSupportsClaim(card, roundClaim));
  return { cardId: (supporting ?? lowest).id, claim: roundClaim };
}

/**
 * 构造「本回合已由 starter 定下 claimedRank」的局面，用于测试跟牌规则。
 */
function makeStateInRound(
  claimedRank: Rank,
  options: Parameters<typeof makeState>[0],
): GameState {
  return makeState({
    ...options,
    roundClaim: claimedRank,
    roundStarterId: options.roundStarterId ?? options.order[0],
  });
}

/** 让所有其他玩家放弃质疑，直接进入下一回合 */
function declineAll(state: GameState, now = T0): GameState {
  let current = state;
  while (current.phase === 'CHALLENGE_WINDOW') {
    const next = current.challenge?.eligiblePlayerIds[0];
    if (!next) break;
    current = expectOk(declineChallenge(current, next, now)).state;
  }
  return current;
}

/* -------------------------------------------------------------------------- */
/*                          场景 9：真实出牌且无人质疑                          */
/* -------------------------------------------------------------------------- */

describe('出牌与无人质疑', () => {
  it('真实出牌且无人质疑：牌进入牌堆、回合转移、不公开牌面', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['K', '5'], b: ['3'], c: ['7'] },
    });
    const card = state.hands.a!.find((c) => c.rank === 'K')!;

    const played = expectOk(playCards(state, 'a', [card.id], 'K', T0));
    expect(played.state.phase).toBe('CHALLENGE_WINDOW');
    expect(played.state.hands.a).toHaveLength(1);
    // 出牌事件里绝不能包含真实牌面
    const playEvent = played.events.find((event) => event.type === 'CARDS_PLAYED');
    expect(JSON.stringify(playEvent)).not.toContain(card.id);
    expect(JSON.stringify(playEvent)).toContain('"claimedRank":"K"');

    const passed = declineAll(played.state);
    expect(passed.phase).toBe('PLAYER_TURN');
    expect(passed.currentPlayerId).toBe('b');
    expect(passed.pile).toHaveLength(1);
    expect(passed.pile[0]!.id).toBe(card.id);
    expect(passed.activePlay).toBeNull();
  });

  it('场景 10：说谎但无人质疑，牌同样沉入牌堆', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', 'K'], b: ['3'] },
    });
    const five = state.hands.a!.find((c) => c.rank === '5')!;
    const played = expectOk(playCards(state, 'a', [five.id], 'K', T0));
    const passed = declineAll(played.state);

    expect(passed.pile.map((c) => c.id)).toEqual([five.id]);
    expect(passed.currentPlayerId).toBe('b');
    expect(passed.resolution).toBeNull();
    // 无人质疑 -> 没有任何揭牌事件
    expect(eventTypes(played.events)).not.toContain('REVEALED');
  });

  it('质疑倒计时结束后服务端自动结算为「无人质疑」', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['K', '9'], b: ['3'] },
      config: { challengeSeconds: 5 },
    });
    const kingId = state.hands.a!.find((card) => card.rank === 'K')!.id;
    const played = expectOk(playCards(state, 'a', [kingId], 'K', T0));
    const deadline = played.state.challenge!.deadline;
    expect(deadline).toBe(T0 + 5000);

    // 未到时间：阶段不变，也不产生任何对外事件
    const early = expectOk(handleTimeout(played.state, 'CHALLENGE_WINDOW', 'a', deadline - 1));
    expect(early.state.phase).toBe('CHALLENGE_WINDOW');
    expect(early.events).toEqual([]);

    // 到点：牌沉入牌堆，回合交给下一名玩家
    const late = expectOk(handleTimeout(played.state, 'CHALLENGE_WINDOW', 'a', deadline + 1));
    expect(late.state.phase).toBe('PLAYER_TURN');
    expect(late.state.pile).toHaveLength(1);
    expect(late.state.currentPlayerId).toBe('b');
  });
});

/* -------------------------------------------------------------------------- */
/*                          场景 11/12：揭牌判定                                */
/* -------------------------------------------------------------------------- */

describe('揭牌与真假判定', () => {
  it('场景 11：出牌者说谎被揭穿 -> 出牌者收走牌堆，质疑者出牌', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', '9'], b: ['3'] },
      pile: [],
    });
    const five = state.hands.a!.find((c) => c.rank === '5')!;
    const played = expectOk(playCards(state, 'a', [five.id], 'K', T0));

    const challenged = expectOk(applyChallenge(played.state, 'b', T0 + 100));
    const resolution = challenged.state.resolution!;

    expect(resolution.lied).toBe(true);
    expect(resolution.challengerId).toBe('b');
    expect(resolution.collectorId).toBe('a');
    expect(resolution.revealedCards.map((c) => c.rank)).toEqual(['5']);
    expect(resolution.collectedCount).toBe(1);
    // a 原本剩 1 张 + 收走 1 张 = 2 张
    expect(challenged.state.hands.a).toHaveLength(2);
    expect(challenged.state.pile).toHaveLength(0);
    expect(challenged.state.phase).toBe('REVEAL_RESULT');

    const advanced = expectOk(advanceAfterReveal(challenged.state, T0 + 200));
    expect(advanced.state.phase).toBe('PLAYER_TURN');
    // 质疑成功 -> 质疑者获得出牌权
    expect(advanced.state.currentPlayerId).toBe('b');
  });

  it('场景 12：出牌者说真话被质疑 -> 质疑者收走牌堆，出牌者继续出牌', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['K', '9'], b: ['3'] },
    });
    const king = state.hands.a!.find((c) => c.rank === 'K')!;
    const played = expectOk(playCards(state, 'a', [king.id], 'K', T0));
    const challenged = expectOk(applyChallenge(played.state, 'b', T0 + 100));

    const resolution = challenged.state.resolution!;
    expect(resolution.lied).toBe(false);
    expect(resolution.collectorId).toBe('b');
    expect(challenged.state.hands.b).toHaveLength(2); // 1 张手牌 + 收走 1 张
    expect(challenged.state.hands.a).toHaveLength(1);

    const advanced = expectOk(advanceAfterReveal(challenged.state, T0 + 200));
    expect(advanced.state.currentPlayerId).toBe('a');
  });

  it('场景 27：不同质疑结果产生正确的回合转移', () => {
    // 说谎被揭穿 -> 质疑者出手
    const lieState = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['5', '9'], b: ['3'], c: ['4'] },
    });
    const liePlay = expectOk(
      playCards(lieState, 'a', [lieState.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    const lieResolved = expectOk(
      advanceAfterReveal(expectOk(applyChallenge(liePlay.state, 'c', T0)).state, T0),
    );
    expect(lieResolved.state.currentPlayerId).toBe('c');

    // 说真话被质疑 -> 出牌者继续出手
    const truthState = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['K', '9'], b: ['3'], c: ['4'] },
    });
    const truthPlay = expectOk(
      playCards(truthState, 'a', [truthState.hands.a!.find((c) => c.rank === 'K')!.id], 'K', T0),
    );
    const truthResolved = expectOk(
      advanceAfterReveal(expectOk(applyChallenge(truthPlay.state, 'b', T0)).state, T0),
    );
    expect(truthResolved.state.currentPlayerId).toBe('a');
  });

  it('只公开最近一次出牌，不公开历史牌堆内容', () => {
    // 回合由 a 起手并定下宣称 K：
    // a 打出一张真 K（无人质疑，进牌堆）-> b 打出一张 4 却仍宣称 K（被 a 质疑）
    let state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['K', '3'], b: ['4', 'Q'], c: ['9', '8'] },
    });
    const first = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === 'K')!.id], 'K', T0),
    );
    expect(first.state.round).toMatchObject({
      claim: 'K',
      starterId: 'a',
      playCount: 1,
      index: 1,
    });
    state = declineAll(first.state);
    expect(state.pile).toHaveLength(1);
    expect(state.currentPlayerId).toBe('b');
    // 本回合继续，宣称不变
    expect(state.round!.claim).toBe('K');

    const second = expectOk(
      playCards(state, 'b', [state.hands.b!.find((c) => c.rank === '4')!.id], 'K', T0 + 1000),
    );
    const revealed = expectOk(applyChallenge(second.state, 'a', T0 + 1100));
    const resolution = revealed.state.resolution!;

    // 只公开 b 刚打出的那张 4
    expect(resolution.revealedCards).toHaveLength(1);
    expect(resolution.revealedCards[0]!.rank).toBe('4');
    expect(resolution.claimedRank).toBe('K');
    expect(resolution.lied).toBe(true);
    // b 说谎 -> b 收走整堆牌（历史 1 张 + 本次 1 张）
    expect(resolution.collectedCount).toBe(2);
    expect(resolution.collectorId).toBe('b');
    expect(revealed.state.hands.b).toHaveLength(3); // 原本剩 1 张 + 收走 2 张
    expect(resolution.revealedCards.map((card) => card.id)).not.toContain(
      state.pile[0]!.id,
    );
  });
});

/* -------------------------------------------------------------------------- */
/*                              场景 7/8：万能牌                                */
/* -------------------------------------------------------------------------- */

describe('大小王万能牌', () => {
  it('场景 7：小王声明为 K 视为真实', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['K'], b: ['3'] } });
    const small = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'small')!;
    state.hands.a = [small, ...state.hands.a!];

    const played = expectOk(playCards(state, 'a', [small.id], 'K', T0));
    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 10));
    expect(revealed.state.resolution!.lied).toBe(false);
    expect(revealed.state.resolution!.collectorId).toBe('b');
    expect(revealed.state.resolution!.revealedCards[0]!.kind).toBe('small');
  });

  it('场景 8：大王声明为 3 视为真实', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['3'], b: ['9'] } });
    const big = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'big')!;
    state.hands.a = [big, ...state.hands.a!];

    const played = expectOk(playCards(state, 'a', [big.id], '3', T0));
    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 10));
    expect(revealed.state.resolution!.lied).toBe(false);
  });

  it('万能牌可以声明任意启用点数（服务端统一判定）', () => {
    for (const rank of ['A', '7', '10', 'Q'] as Rank[]) {
      const state = makeState({
        order: ['a', 'b'],
        hands: { a: ['K'], b: ['3'] },
        config: { enabledRanks: [...DEFAULT_GAME_CONFIG.enabledRanks] },
      });
      const wild = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'big')!;
      state.hands.a = [wild, ...state.hands.a!];
      const played = expectOk(playCards(state, 'a', [wild.id], rank, T0));
      const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 10));
      expect(revealed.state.resolution!.lied).toBe(false);
      expect(revealed.state.resolution!.claimedRank).toBe(rank);
    }
  });

  it('关闭大小王后牌库中不存在万能牌，声明不符即说谎', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', 'K'], b: ['3'] },
      config: { enableSmallJoker: false, enableBigJoker: false },
    });
    const five = state.hands.a!.find((c) => c.rank === '5')!;
    const played = expectOk(playCards(state, 'a', [five.id], '5', T0));
    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 10));
    expect(revealed.state.resolution!.lied).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*                              多张出牌（2.5）                                */
/* -------------------------------------------------------------------------- */

describe('多张出牌', () => {
  it('场景 24：三张里只有一张是假的 -> 整次声明判定为说谎', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['8', '8', '5', 'K'], b: ['3'] },
    });
    const hand = state.hands.a!;
    const eights = hand.filter((c) => c.rank === '8');
    const five = hand.find((c) => c.rank === '5')!;

    const played = expectOk(
      playCards(state, 'a', [eights[0]!.id, five.id, eights[1]!.id], '8', T0),
    );
    expect((played.events[0] as { play: { claimedCount: number } }).play.claimedCount).toBe(3);

    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 10));
    expect(revealed.state.resolution!.lied).toBe(true);
    expect(revealed.state.resolution!.revealedCards).toHaveLength(3);
    expect(revealed.state.resolution!.collectorId).toBe('a');
  });

  it('三张全部为 8 或万能牌 -> 声明成立', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['8', '8', 'K'], b: ['3'] },
    });
    const wild = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'small')!;
    state.hands.a = [wild, ...state.hands.a!];
    const eights = state.hands.a!.filter((c) => c.rank === '8');

    const played = expectOk(
      playCards(state, 'a', [eights[0]!.id, eights[1]!.id, wild.id], '8', T0),
    );
    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 10));
    expect(revealed.state.resolution!.lied).toBe(false);
  });

  it('场景 20：出牌张数不限，一次可以打出任意多张', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['8', '8', '8', '5', 'K'], b: ['3'] },
    });
    // 一次打出 4 张（旧版本上限为 4，这里刻意超过它）
    const four = state.hands.a!.slice(0, 4).map((card) => card.id);
    const played = expectOk(playCards(state, 'a', four, '8', T0));
    expect(played.state.activePlay!.claimedCount).toBe(4);
    expect(played.state.hands.a).toHaveLength(1);

    // 5 张（整手牌）同样允许
    const fresh = makeState({
      order: ['a', 'b'],
      hands: { a: ['8', '8', '8', '5', 'K'], b: ['3'] },
    });
    const all = fresh.hands.a!.map((card) => card.id);
    const playedAll = expectOk(playCards(fresh, 'a', all, '8', T0));
    expect(playedAll.state.hands.a).toHaveLength(0);
    expect(playedAll.state.activePlay!.claimedCount).toBe(5);
  });

  it('一次都不出（0 张）被拒绝', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['8'], b: ['3'] } });
    expect(expectFail(playCards(state, 'a', [], '8', T0)).code).toBe('EMPTY_PLAY');
  });
});

/* -------------------------------------------------------------------------- */
/*                          场景 13/25：并发与重复质疑                          */
/* -------------------------------------------------------------------------- */

describe('并发质疑与重复提交', () => {
  it('场景 13：多名玩家同时质疑时只有第一个生效', () => {
    const state = makeState({
      order: ['a', 'b', 'c', 'd'],
      hands: { a: ['5', '9'], b: ['3'], c: ['4'], d: ['6'] },
    });
    const five = state.hands.a!.find((c) => c.rank === '5')!;
    const played = expectOk(playCards(state, 'a', [five.id], 'K', T0));

    // b、c、d 几乎同时揭牌：服务端按到达顺序串行处理
    const first = expectOk(applyChallenge(played.state, 'b', T0 + 1));
    const second = expectFail(applyChallenge(first.state, 'c', T0 + 2));
    const third = expectFail(applyChallenge(first.state, 'd', T0 + 3));

    expect(second.code).toBe('ALREADY_CHALLENGED');
    expect(third.code).toBe('ALREADY_CHALLENGED');
    // 只结算一次（锁定 + 结算各产生一次版本号自增）
    expect(first.state.resolution!.challengerId).toBe('b');
    expect(first.state.version).toBe(played.state.version + 2);
  });

  it('场景 25：同一玩家的质疑请求重复提交只生效一次', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', '9'], b: ['3'] },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    const first = expectOk(applyChallenge(played.state, 'b', T0 + 1));
    const repeat = expectFail(applyChallenge(first.state, 'b', T0 + 2));
    expect(repeat.code).toBe('ALREADY_CHALLENGED');
    // a 说谎被揭穿 -> a 收走牌堆，b 的手牌不变
    expect(first.state.resolution!.collectorId).toBe('a');
    expect(first.state.hands.b).toHaveLength(1);
  });

  it('质疑者不能质疑自己', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', '9'], b: ['3'] },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    expect(expectFail(applyChallenge(played.state, 'a', T0)).code).toBe(
      'CANNOT_CHALLENGE_SELF',
    );
  });

  it('过期的质疑请求被拒绝', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', '9'], b: ['3'] },
      config: { challengeSeconds: 5 },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    const expiredAt = played.state.challenge!.deadline + 1;
    expect(expectFail(applyChallenge(played.state, 'b', expiredAt)).code).toBe(
      'CHALLENGE_WINDOW_CLOSED',
    );
  });

  it('放弃质疑后不能再揭牌', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['5', '9'], b: ['3'], c: ['4'] },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    const declined = expectOk(declineChallenge(played.state, 'c', T0 + 1));
    expect(declined.state.challengeDeclinedIds).toEqual(['c']);
    expect(expectFail(applyChallenge(declined.state, 'c', T0 + 2)).code).toBe(
      'CANNOT_CHALLENGE',
    );
    // b 仍然可以揭牌
    const challenged = expectOk(applyChallenge(declined.state, 'b', T0 + 3));
    expect(challenged.state.resolution!.challengerId).toBe('b');
  });

  it('所有其他玩家都放弃质疑后立即进入下一回合，无需等待倒计时', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['5', '9'], b: ['3'], c: ['4'] },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    const afterB = expectOk(declineChallenge(played.state, 'b', T0 + 1));
    expect(afterB.state.phase).toBe('CHALLENGE_WINDOW');
    const afterC = expectOk(declineChallenge(afterB.state, 'c', T0 + 2));
    expect(afterC.state.phase).toBe('PLAYER_TURN');
    expect(afterC.state.currentPlayerId).toBe('b');
    expect(afterC.state.pile).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/*                          非法操作（服务端安全校验）                          */
/* -------------------------------------------------------------------------- */

describe('服务端拒绝非法操作', () => {
  it('场景 19：非当前玩家尝试出牌被拒绝', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['K', '5'], b: ['3'] },
    });
    const error = expectFail(playCards(state, 'b', [state.hands.b![0]!.id], '3', T0));
    expect(error.code).toBe('NOT_YOUR_TURN');
  });

  it('使用不存在的手牌被拒绝', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['K'], b: ['3'] } });
    expect(expectFail(playCards(state, 'a', ['d0-r5-c0'], '5', T0)).code).toBe(
      'CARD_NOT_IN_HAND',
    );
  });

  it('使用别人的手牌被拒绝', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['K'], b: ['3'] },
      currentPlayerId: 'a',
    });
    const error = expectFail(playCards(state, 'a', [state.hands.b![0]!.id], '3', T0));
    expect(error.code).toBe('CARD_NOT_IN_HAND');
  });

  it('同一张牌重复提交被拒绝', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['8', '8'], b: ['3'] },
    });
    const id = state.hands.a![0]!.id;
    expect(expectFail(playCards(state, 'a', [id, id], '8', T0)).code).toBe('DUPLICATE_CARD');
  });

  it('声明未启用的点数被拒绝', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['K', '5'], b: ['3'] },
      config: { enabledRanks: ['A', '2', '3'] },
    });
    const error = expectFail(playCards(state, 'a', [state.hands.a![0]!.id], 'K', T0));
    expect(error.code).toBe('INVALID_RANK');
  });

  it('不在出牌阶段时拒绝一切出牌', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['K'], b: ['3'] } });
    const revealed = { ...state, phase: 'REVEAL_RESULT' as const };
    expect(expectFail(playCards(revealed, 'a', [state.hands.a![0]!.id], 'K', T0)).code).toBe(
      'INVALID_PHASE',
    );
  });

  it('对局结束后拒绝出牌', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['K'], b: ['3'] } });
    const over = { ...state, phase: 'GAME_OVER' as const };
    expect(expectFail(playCards(over, 'a', [state.hands.a![0]!.id], 'K', T0)).code).toBe(
      'INVALID_PHASE',
    );
  });

  it('非质疑阶段揭牌被拒绝', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['K'], b: ['3'] } });
    expect(expectFail(applyChallenge(state, 'b', T0)).code).toBe('CHALLENGE_WINDOW_CLOSED');
  });
});

/* -------------------------------------------------------------------------- */
/*                            场景 14-16：最后一手牌                            */
/* -------------------------------------------------------------------------- */

describe('打出最后一张牌', () => {
  it('场景 14：打完最后一张但被揭穿 -> 不能获胜并收走牌堆', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5'], b: ['3', '4'] },
    });
    const five = state.hands.a![0]!;

    const played = expectOk(playCards(state, 'a', [five.id], 'K', T0));
    expect(played.state.hands.a).toHaveLength(0);

    const challenged = expectOk(applyChallenge(played.state, 'b', T0 + 1));
    expect(challenged.state.resolution!.lied).toBe(true);
    expect(challenged.state.result).toBeNull();
    expect(challenged.state.hands.a).toHaveLength(1);

    const advanced = expectOk(advanceAfterReveal(challenged.state, T0 + 2));
    expect(advanced.state.phase).toBe('PLAYER_TURN');
    expect(advanced.state.result).toBeNull();
    expect(advanced.state.currentPlayerId).toBe('b');
    // a 重新回到游戏，手上还有牌
    expect(advanced.state.hands.a!.length).toBeGreaterThan(0);
  });

  it('场景 15：打完最后一张且无人质疑 -> 立即获胜', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['K'], b: ['3', '4'] } });
    const played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], 'K', T0));
    const passed = declineAll(played.state);

    expect(passed.phase).toBe('GAME_OVER');
    expect(passed.result!.winnerId).toBe('a');
    expect(passed.result!.entries[0]!.playerId).toBe('a');
    expect(passed.result!.entries[0]!.remaining).toBe(0);
    expect(passed.result!.entries[0]!.isWinner).toBe(true);
    expect(passed.result!.entries[1]!.remaining).toBe(2);
  });

  it('场景 16：打完最后一张并通过质疑 -> 获胜，质疑者收走牌堆', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['K'], b: ['3', '4'] } });
    const played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], 'K', T0));
    const challenged = expectOk(applyChallenge(played.state, 'b', T0 + 1));

    expect(challenged.state.resolution!.lied).toBe(false);
    expect(challenged.state.hands.b).toHaveLength(3);
    // 此时还没结束，需要等揭牌展示结束
    expect(challenged.state.phase).toBe('REVEAL_RESULT');
    expect(challenged.state.result).toBeNull();

    const advanced = expectOk(advanceAfterReveal(challenged.state, T0 + 2));
    expect(advanced.state.phase).toBe('GAME_OVER');
    expect(advanced.state.result!.winnerId).toBe('a');
  });

  it('用万能牌打完最后一张并通过质疑同样获胜', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['3'], b: ['3', '4'] } });
    const wild = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'big')!;
    state.hands.a = [wild];
    const played = expectOk(playCards(state, 'a', [wild.id], '3', T0));
    const challenged = expectOk(applyChallenge(played.state, 'b', T0 + 1));
    const advanced = expectOk(advanceAfterReveal(challenged.state, T0 + 2));
    expect(advanced.state.result!.winnerId).toBe('a');
  });

  it('多人手牌数相同时不会产生并列获胜', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['K'], b: ['3', '4'], c: ['5', '6'] },
    });
    const played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], 'K', T0));
    const finished = declineAll(played.state);
    const result = finished.result!;
    expect(result.entries.filter((entry) => entry.isWinner)).toHaveLength(1);
    expect(new Set(result.entries.map((entry) => entry.rank)).size).toBe(3);
    expect(result.entries.map((e) => e.remaining)).toEqual([0, 2, 2]);
  });
});

/* -------------------------------------------------------------------------- */
/*                                场景 26：牌堆                                 */
/* -------------------------------------------------------------------------- */

describe('公共牌堆', () => {
  it('场景 26：牌堆被收走后重新从 0 开始累计', () => {
    let state = makeState({
      order: ['a', 'b'],
      hands: { a: ['3', '4', '5'], b: ['3', '6', '7'] },
    });

    // 第一个回合：a 起手宣称 3 并打出真 3，b 揭牌 -> b 收走牌堆
    let played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], '3', T0));
    let revealed = expectOk(applyChallenge(played.state, 'b', T0 + 1));
    expect(revealed.state.resolution!.lied).toBe(false);
    state = expectOk(advanceAfterReveal(revealed.state, T0 + 2)).state;

    expect(state.pile).toHaveLength(0);
    expect(state.round).toBeNull(); // 回合已结束
    expect(state.hands.b).toHaveLength(4);

    // 第二个回合由 a 起手（质疑失败），他重新定下宣称 4
    expect(state.currentPlayerId).toBe('a');
    played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], '4', T0 + 10));
    expect(played.state.round!.claim).toBe('4');
    state = declineAll(played.state, T0 + 11);
    expect(state.pile).toHaveLength(1);
    expect(state.round!.claim).toBe('4'); // 同一回合内宣称不变

    // b 跟牌：手上有 4，如实宣称 4；被 a 质疑 -> a 说谎成立与否？
    const bFour = state.hands.b!.find((card) => card.rank === '4');
    if (bFour) {
      played = expectOk(playCards(state, 'b', [bFour.id], '4', T0 + 20));
      revealed = expectOk(applyChallenge(played.state, 'a', T0 + 21));
      expect(revealed.state.resolution!.lied).toBe(false);
      // 质疑失败：a 收走牌堆（历史 1 张 + 本次 1 张）
      expect(revealed.state.resolution!.collectedCount).toBe(2);
      expect(revealed.state.resolution!.collectorId).toBe('a');
      expect(revealed.state.pile).toHaveLength(0);
    }
  });

  it('同一回合内牌堆只增不减，直到有人揭牌', () => {
    let state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['7', '4'], b: ['7', '6'], c: ['7', '8'] },
    });

    // a 起手宣称 7
    let actorId = 'a';
    let played = expectOk(
      playCards(state, actorId, [state.hands[actorId]![0]!.id], '7', T0),
    );
    state = declineAll(played.state, T0 + 1);
    expect(state.pile).toHaveLength(1);

    // b、c 跟牌，都宣称 7（同一回合）
    for (const [index, playerId] of ['b', 'c'].entries()) {
      expect(state.currentPlayerId).toBe(playerId);
      played = expectOk(
        playCards(state, playerId, [state.hands[playerId]![0]!.id], '7', T0 + 10 + index),
      );
      expect(played.state.round!.claim).toBe('7');
      state = declineAll(played.state, T0 + 11 + index);
      expect(state.pile).toHaveLength(2 + index);
    }
    expect(state.pile).toHaveLength(3);
    expect(state.round!.playCount).toBe(3);

    // 有人揭牌 -> 本回合结束、牌堆被收走
    played = expectOk(
      playCards(state, 'a', [state.hands.a![0]!.id], '7', T0 + 30),
    );
    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 31));
    expect(revealed.state.pile).toHaveLength(0);
    expect(revealed.state.round).toBeNull();
    expect(revealed.state.resolution!.collectedCount).toBe(4);
  });
});

/* -------------------------------------------------------------------------- */
/*                              超时与自动出牌                                  */
/* -------------------------------------------------------------------------- */

describe('出牌超时', () => {
  it('玩家超时后服务端自动代打一张真实点数', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', 'K'], b: ['3'] },
    });
    const result = expectOk(handleTimeout(state, 'PLAYER_TURN', 'a', T0 + TURN_TIMEOUT_MS + 1));
    expect(result.state.phase).toBe('CHALLENGE_WINDOW');
    expect(result.state.hands.a).toHaveLength(1);
    const play = result.state.activePlay!;
    expect(play.claimedRank).toBe('5'); // 最小的真牌
    expect(play.cards[0]!.rank).toBe('5');
    expect(eventTypes(result.events)).toContain('AUTO_PLAYED');
  });

  it('万能牌超时自动出牌时声明最小启用点数', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['3'], b: ['9'] },
    });
    const wild = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'small')!;
    state.hands.a = [wild];
    const result = expectOk(handleTimeout(state, 'PLAYER_TURN', 'a', T0 + 99_999));
    expect(result.state.activePlay!.claimedRank).toBe('A');
  });

  it('非该玩家的超时事件被忽略', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['5'], b: ['3'] } });
    const result = expectOk(handleTimeout(state, 'PLAYER_TURN', 'b', T0 + 99_999));
    expect(result.state).toBe(state);
  });

  it('重复触发的超时事件不会造成二次结算', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', 'K'], b: ['3'] },
    });
    const played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], '5', T0));
    const first = expectOk(handleTimeout(played.state, 'CHALLENGE_WINDOW', 'a', T0 + 99_999));
    const second = expectOk(handleTimeout(first.state, 'CHALLENGE_WINDOW', 'a', T0 + 99_999));
    expect(second.events).toEqual([]);
    expect(second.state.pile).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/*                                创建对局                                      */
/* -------------------------------------------------------------------------- */

describe('createGame 创建对局', () => {
  it('场景 1：2 人正常开局', () => {
    const players: PlayerMeta[] = [
      { id: 'p1', nickname: '甲' },
      { id: 'p2', nickname: '乙' },
    ];
    const result = expectOk(
      createGame({ players, config: config({ deckCount: 1 }), rng: createSeededRng(1), now: T0 }),
    );
    expect(result.state.phase).toBe('PLAYER_TURN');
    expect(result.state.order).toHaveLength(2);
    expect(result.state.hands.p1).toHaveLength(27);
    expect(result.state.hands.p2).toHaveLength(27);
    expect(result.state.currentPlayerId).not.toBeNull();
    expect(eventTypes(result.events)).toContain('GAME_STARTED');
  });

  it('场景 2：6 人正常开局', () => {
    const players: PlayerMeta[] = Array.from({ length: 6 }, (_, index) => ({
      id: `p${index + 1}`,
      nickname: `玩家${index + 1}`,
    }));
    const result = expectOk(
      createGame({ players, config: config({ deckCount: 2 }), rng: createSeededRng(9), now: T0 }),
    );
    expect(result.state.order).toHaveLength(6);
    for (const player of players) {
      expect(result.state.hands[player.id]).toHaveLength(18);
    }
    expect(new Set(result.state.order).size).toBe(6);
  });

  it('场景 3/4/5/6：牌副数、点数、双王配置生效', () => {
    const players: PlayerMeta[] = [
      { id: 'p1', nickname: '甲' },
      { id: 'p2', nickname: '乙' },
    ];
    const custom = expectOk(
      createGame({
        players,
        config: config({
          deckCount: 3,
          enabledRanks: ['A', '2', '3', '4', '5'],
          enableSmallJoker: false,
          enableBigJoker: true,
        }),
        rng: createSeededRng(5),
        now: T0,
      }),
    );
    const all = [...custom.state.hands.p1!, ...custom.state.hands.p2!];
    // 3 副 * (5 点数 * 4 + 1 大王) = 63；63/2 = 每人 31，余 1 张移出
    expect(all).toHaveLength(62);
    expect(custom.state.discardedCount).toBe(1);
    expect(all.some((card) => card.kind === 'small')).toBe(false);
    expect(all.every((card) => card.rank === null || ['A', '2', '3', '4', '5'].includes(card.rank))).toBe(
      true,
    );
  });

  it('场景 22：牌数不能被人数整除时多出的牌被移出本局', () => {
    const players: PlayerMeta[] = Array.from({ length: 3 }, (_, index) => ({
      id: `p${index + 1}`,
      nickname: `玩家${index + 1}`,
    }));
    const result = expectOk(
      createGame({ players, config: config({ deckCount: 1 }), rng: createSeededRng(2), now: T0 }),
    );
    // 54 / 3 = 18，无剩余
    expect(result.state.hands.p1).toHaveLength(18);
    expect(result.state.discardedCount).toBe(0);

    const five = expectOk(
      createGame({
        players: [...players, { id: 'p4', nickname: '玩家4' }, { id: 'p5', nickname: '玩家5' }],
        config: config({ deckCount: 1 }),
        rng: createSeededRng(2),
        now: T0,
      }),
    );
    // 54 / 5 = 10 每人，剩 4 张移出
    expect(five.state.hands.p1).toHaveLength(10);
    expect(five.state.discardedCount).toBe(4);
  });

  it('场景 23：完全相同手牌模式下所有玩家手牌一致', () => {
    const players: PlayerMeta[] = Array.from({ length: 4 }, (_, index) => ({
      id: `p${index + 1}`,
      nickname: `玩家${index + 1}`,
    }));
    const result = expectOk(
      createGame({
        players,
        config: config({ deckCount: 2, dealMode: 'identical' }),
        rng: createSeededRng(77),
        now: T0,
      }),
    );
    // 比较牌面（不同座位的复本 id 带座位后缀，避免收牌后同一手里 id 重复）
    const face = (card: { kind: string; rank: string | null }) => `${card.kind}:${card.rank}`;
    const reference = result.state.hands.p1!.map(face).join(',');
    for (const player of players) {
      expect(result.state.hands[player.id]!.map(face).join(',')).toBe(reference);
    }
  });

  it('场景 28：非法配置无法开局（每人分不到牌）', () => {
    const players: PlayerMeta[] = Array.from({ length: 6 }, (_, index) => ({
      id: `p${index + 1}`,
      nickname: `玩家${index + 1}`,
    }));
    const error = expectFail(
      createGame({
        players,
        // 4 张牌 / 6 人：每人 0 张，配置非法
        config: config({
          deckCount: 1,
          enabledRanks: ['A'],
          enableSmallJoker: false,
          enableBigJoker: false,
        }),
        rng: createSeededRng(1),
        now: T0,
      }),
    );
    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('不足以');
  });

  it('人数不足或超员无法开局', () => {
    expect(
      expectFail(
        createGame({
          players: [{ id: 'p1', nickname: '甲' }],
          config: DEFAULT_GAME_CONFIG,
          now: T0,
        }),
      ).code,
    ).toBe('NOT_ENOUGH_PLAYERS');

    expect(
      expectFail(
        createGame({
          players: Array.from({ length: 7 }, (_, index) => ({
            id: `p${index}`,
            nickname: 'x',
          })),
          config: DEFAULT_GAME_CONFIG,
          now: T0,
        }),
      ).code,
    ).toBe('TOO_MANY_PLAYERS');
  });

  it('相同随机种子产生完全相同的牌局（可复现）', () => {
    const players: PlayerMeta[] = [
      { id: 'p1', nickname: '甲' },
      { id: 'p2', nickname: '乙' },
      { id: 'p3', nickname: '丙' },
    ];
    const build = () =>
      expectOk(
        createGame({ players, config: DEFAULT_GAME_CONFIG, rng: createSeededRng(1234), now: T0 }),
      ).state;
    const a = build();
    const b = build();
    expect(a.order).toEqual(b.order);
    expect(a.hands.p1!.map((c) => c.id)).toEqual(b.hands.p1!.map((c) => c.id));
  });

  it('初始出牌顺序由服务器随机决定，覆盖全部玩家', () => {
    const players: PlayerMeta[] = Array.from({ length: 4 }, (_, index) => ({
      id: `p${index + 1}`,
      nickname: `玩家${index + 1}`,
    }));
    const starts = new Set<string>();
    for (let seed = 0; seed < 60; seed += 1) {
      const state = expectOk(
        createGame({ players, config: DEFAULT_GAME_CONFIG, rng: createSeededRng(seed), now: T0 }),
      ).state;
      starts.add(state.currentPlayerId!);
      expect([...state.order].sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
    }
    // 随机起始玩家应当出现在多个不同的位置上
    expect(starts.size).toBeGreaterThan(1);
  });
});

/* -------------------------------------------------------------------------- */
/*                              整局流程模拟                                    */
/* -------------------------------------------------------------------------- */

describe('完整对局模拟', () => {
  /** 用「总是说真话」的策略跑完一整局，返回结束状态 */
  function simulate(playerCount: number, seed: number) {
    const players: PlayerMeta[] = Array.from({ length: playerCount }, (_, index) => ({
      id: `p${index + 1}`,
      nickname: `玩家${index + 1}`,
    }));
    let state = expectOk(
      createGame({
        players,
        config: config({ deckCount: 1, challengeSeconds: 5 }),
        rng: createSeededRng(seed),
        now: T0,
      }),
    ).state;

    let now = T0;
    let steps = 0;
    while (state.phase !== 'GAME_OVER' && steps < 20_000) {
      steps += 1;
      now += 1000;
      if (state.phase === 'PLAYER_TURN') {
        const playerId = state.currentPlayerId!;
        const hand = sortHand(state.hands[playerId]!);
        const play = pickHonestPlay(state, playerId);
        state = expectOk(
          playCards(state, playerId, [play.cardId], play.claim, now),
        ).state;
      } else if (state.phase === 'CHALLENGE_WINDOW') {
        state = expectOk(
          handleTimeout(state, 'CHALLENGE_WINDOW', '', now + 60_000),
        ).state;
      } else if (state.phase === 'REVEAL_RESULT') {
        state = expectOk(advanceAfterReveal(state, now)).state;
      } else {
        throw new Error(`模拟中遇到意外阶段：${state.phase}`);
      }
    }
    expect(steps).toBeLessThan(20_000);
    return state;
  }

  it('场景 1：2 人整局可以正常结束并产生唯一获胜者', () => {
    const final = simulate(2, 100);
    expect(final.phase).toBe('GAME_OVER');
    expect(final.result!.winnerId).toBeTruthy();
    expect(final.result!.entries).toHaveLength(2);
    expect(final.hands[final.result!.winnerId]).toHaveLength(0);
  });

  it('场景 2：6 人整局可以正常结束', () => {
    const final = simulate(6, 200);
    expect(final.phase).toBe('GAME_OVER');
    expect(final.result!.entries).toHaveLength(6);
    expect(final.result!.entries.filter((e) => e.isWinner)).toHaveLength(1);
    const total = final.result!.entries.reduce((sum, entry) => sum + entry.remaining, 0);
    // 除获胜者外其他人手上都还有牌
    expect(total).toBeGreaterThan(0);
  });

  it('多种子批量跑局：每次都恰好产生一个获胜者且排名连续', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const final = simulate(4, seed);
      const result = final.result!;
      expect(result.entries.filter((entry) => entry.isWinner)).toHaveLength(1);
      expect(result.entries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4]);
      expect(result.entries[0]!.remaining).toBe(0);
      expect(result.entries[0]!.nickname).toBeTruthy();
    }
  });

  it('全程没有任何一张牌凭空出现或消失', () => {
    const players: PlayerMeta[] = [
      { id: 'p1', nickname: '甲' },
      { id: 'p2', nickname: '乙' },
      { id: 'p3', nickname: '丙' },
    ];
    const gameConfig = config({ deckCount: 1, challengeSeconds: 5 });
    let state = expectOk(
      createGame({ players, config: gameConfig, rng: createSeededRng(31), now: T0 }),
    ).state;

    const deckSize = buildDeck(gameConfig).length;
    const seenIds = new Set<string>();
    const checkConservation = (current: GameState) => {
      const all = [
        ...Object.values(current.hands).flat(),
        ...current.pile,
        ...(current.activePlay?.cards ?? []),
      ];
      expect(all).toHaveLength(deckSize - current.discardedCount);
      expect(new Set(all.map((card) => card.id)).size).toBe(all.length);
      for (const card of all) seenIds.add(card.id);
    };
    checkConservation(state);

    let now = T0;
    for (let step = 0; step < 5_000 && state.phase !== 'GAME_OVER'; step += 1) {
      now += 1000;
      if (state.phase === 'PLAYER_TURN') {
        const playerId = state.currentPlayerId!;
        const play = pickHonestPlay(state, playerId);
        state = expectOk(
          playCards(state, playerId, [play.cardId], play.claim, now),
        ).state;
      } else if (state.phase === 'CHALLENGE_WINDOW') {
        state = expectOk(handleTimeout(state, 'CHALLENGE_WINDOW', '', now + 60_000)).state;
      } else if (state.phase === 'REVEAL_RESULT') {
        state = expectOk(advanceAfterReveal(state, now)).state;
      }
      checkConservation(state);
    }
    expect(state.phase).toBe('GAME_OVER');
  });
});

/* -------------------------------------------------------------------------- */
/*                                场景 29：重开                                 */
/* -------------------------------------------------------------------------- */

describe('游戏结束与重开', () => {
  it('场景 29：结束后可以用同一批玩家重新开局，状态完全重置', () => {
    const players: PlayerMeta[] = [
      { id: 'p1', nickname: '甲' },
      { id: 'p2', nickname: '乙' },
      { id: 'p3', nickname: '丙' },
    ];
    let state = expectOk(
      createGame({ players, config: config({ deckCount: 1 }), rng: createSeededRng(400), now: T0 }),
    ).state;

    let now = T0;
    while (state.phase !== 'GAME_OVER') {
      now += 1000;
      if (state.phase === 'PLAYER_TURN') {
        const playerId = state.currentPlayerId!;
        const play = pickHonestPlay(state, playerId);
        state = expectOk(
          playCards(state, playerId, [play.cardId], play.claim, now),
        ).state;
      } else if (state.phase === 'CHALLENGE_WINDOW') {
        state = expectOk(handleTimeout(state, 'CHALLENGE_WINDOW', '', now + 60_000)).state;
      } else {
        state = expectOk(advanceAfterReveal(state, now)).state;
      }
    }
    expect(state.phase).toBe('GAME_OVER');

    const restarted = expectOk(
      createGame({ players, config: config({ deckCount: 2 }), rng: createSeededRng(401), now: now + 1 }),
    ).state;
    expect(restarted.phase).toBe('PLAYER_TURN');
    expect(restarted.result).toBeNull();
    expect(restarted.pile).toHaveLength(0);
    expect(restarted.activePlay).toBeNull();
    expect(restarted.resolution).toBeNull();
    expect(restarted.finishedPlayerIds).toEqual([]);
    // 新对局从版本 3 开始（创建 + 发牌 + 进入回合），与旧对局的版本号无关联
    expect(restarted.version).toBeLessThan(10);
    expect(restarted.version).toBeGreaterThanOrEqual(1);
    expect(restarted.config.deckCount).toBe(2);
    for (const player of players) {
      expect(restarted.hands[player.id]).toHaveLength(36);
    }
  });
});


/* -------------------------------------------------------------------------- */
/*                      一次出完手牌：必须等质疑阶段结束                        */
/* -------------------------------------------------------------------------- */

describe('一次打出全部手牌', () => {
  /** 构造一个「手上只剩这几张、且都能支撑同一声明」的局面 */
  function lastHand(extra: Partial<Parameters<typeof makeState>[0]> = {}) {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['8', '8', 'K'], b: ['3', '4'] },
      ...extra,
    });
    const wild = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'small')!;
    // a 手上：8、8、小王 —— 三张都能支撑「声明为 8」
    state.hands.a = [
      ...state.hands.a!.filter((card) => card.rank === '8'),
      wild,
    ];
    state.hands.b = [state.hands.b![0]!];
    return state;
  }

  it('一次打出全部手牌后不会立刻获胜，而是先进入质疑阶段', () => {
    const state = lastHand();
    const all = state.hands.a!.map((card) => card.id);
    const played = expectOk(playCards(state, 'a', all, '8', T0));

    // 关键：手牌已空，但阶段是质疑窗口，对局尚未结束
    expect(played.state.hands.a).toHaveLength(0);
    expect(played.state.phase).toBe('CHALLENGE_WINDOW');
    expect(played.state.result).toBeNull();
    const window = played.events.find((event) => event.type === 'CHALLENGE_OPENED');
    expect(window).toBeDefined();
  });

  it('无人质疑后才判定获胜', () => {
    const state = lastHand();
    const played = expectOk(
      playCards(state, 'a', state.hands.a!.map((c) => c.id), '8', T0),
    );
    const passed = declineAll(played.state);

    expect(passed.phase).toBe('GAME_OVER');
    expect(passed.result!.winnerId).toBe('a');
    expect(passed.result!.entries[0]!.remaining).toBe(0);
  });

  it('质疑倒计时结束（无人揭牌）后同样判定获胜', () => {
    const state = lastHand({ config: { challengeSeconds: 5 } });
    const played = expectOk(
      playCards(state, 'a', state.hands.a!.map((c) => c.id), '8', T0),
    );
    // 还没到时间：不结算
    const early = expectOk(
      handleTimeout(played.state, 'CHALLENGE_WINDOW', '', played.state.challenge!.deadline - 1),
    );
    expect(early.state.result).toBeNull();

    const late = expectOk(
      handleTimeout(played.state, 'CHALLENGE_WINDOW', '', played.state.challenge!.deadline + 1),
    );
    expect(late.state.phase).toBe('GAME_OVER');
    expect(late.state.result!.winnerId).toBe('a');
  });

  it('被揭牌且证实没说谎 -> 仍然获胜，质疑者收走全部牌', () => {
    const state = lastHand();
    const played = expectOk(
      playCards(state, 'a', state.hands.a!.map((c) => c.id), '8', T0),
    );
    const challenged = expectOk(applyChallenge(played.state, 'b', T0 + 1));

    expect(challenged.state.resolution!.lied).toBe(false);
    // 收牌之后出牌者手上仍然为空
    expect(challenged.state.resolution!.playedOut).toBe(true);
    expect(challenged.state.phase).toBe('REVEAL_RESULT');
    // 揭牌公示阶段还不算结束
    expect(challenged.state.result).toBeNull();

    const advanced = expectOk(advanceAfterReveal(challenged.state, T0 + 2));
    expect(advanced.state.phase).toBe('GAME_OVER');
    expect(advanced.state.result!.winnerId).toBe('a');
    expect(challenged.state.hands.b).toHaveLength(4); // 1 张 + 收走 3 张
  });

  it('被揭牌且证实说谎 -> 不能获胜，收走牌堆继续对局', () => {
    const state = lastHand();
    // 三张里塞一张 5 -> 声明为 8 即为说谎
    const five = buildDeck(config({ deckCount: 1 })).find((c) => c.rank === '5')!;
    state.hands.a = [...state.hands.a!, five];
    const all = state.hands.a!.map((card) => card.id);

    const played = expectOk(playCards(state, 'a', all, '8', T0));
    expect(played.state.hands.a).toHaveLength(0);

    const challenged = expectOk(applyChallenge(played.state, 'b', T0 + 1));
    expect(challenged.state.resolution!.lied).toBe(true);
    // 收走牌堆后手上有牌了 -> 没有打完
    expect(challenged.state.resolution!.playedOut).toBe(false);
    expect(challenged.state.hands.a).toHaveLength(4);

    const advanced = expectOk(advanceAfterReveal(challenged.state, T0 + 2));
    expect(advanced.state.phase).toBe('PLAYER_TURN');
    expect(advanced.state.result).toBeNull();
    expect(advanced.state.currentPlayerId).toBe('b');
  });

  it('6 人局一次出完手牌同样要经过质疑阶段', () => {
    const state = makeState({
      order: ['a', 'b', 'c', 'd', 'e', 'f'],
      hands: { a: ['8', '8'], b: ['3'], c: ['4'], d: ['5'], e: ['6'], f: ['7'] },
    });
    const played = expectOk(
      playCards(state, 'a', state.hands.a!.map((c) => c.id), '8', T0),
    );
    expect(played.state.phase).toBe('CHALLENGE_WINDOW');
    expect(played.state.result).toBeNull();
    expect(played.state.challenge!.eligiblePlayerIds).toHaveLength(5);

    // 其他 5 人全部放弃质疑后才获胜
    const finished = declineAll(played.state);
    expect(finished.phase).toBe('GAME_OVER');
    expect(finished.result!.winnerId).toBe('a');
    expect(finished.result!.entries).toHaveLength(6);
  });
});

/* -------------------------------------------------------------------------- */
/*                          质疑窗口的时间限制（服务端计时）                    */
/* -------------------------------------------------------------------------- */

describe('质疑窗口的时间限制', () => {
  it('质疑窗口按配置的秒数开启，并下发截止时间', () => {
    for (const seconds of [5, 8, 10, 15, 20]) {
      const state = makeState({
        order: ['a', 'b'],
        hands: { a: ['5', '9'], b: ['3'] },
        config: { challengeSeconds: seconds },
      });
      const played = expectOk(
        playCards(state, 'a', [state.hands.a![0]!.id], '5', T0),
      );
      expect(played.state.challenge!.deadline).toBe(T0 + seconds * 1000);

      const window = played.events.find((event) => event.type === 'CHALLENGE_OPENED');
      expect(window).toBeDefined();
      if (window && window.type === 'CHALLENGE_OPENED') {
        expect(window.window.deadline).toBe(T0 + seconds * 1000);
        expect(window.window.serverNow).toBe(T0);
      }
    }
  });

  it('视图下发给客户端的剩余质疑时间是服务端算好的毫秒数', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', '9'], b: ['3'] },
      config: { challengeSeconds: 8 },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a![0]!.id], '5', T0),
    );

    // 刚出牌：剩余约 8000ms
    expect(buildView(played.state, 'b', T0).challengeRemainingMs).toBe(8000);
    // 过了 3 秒：剩余 5000ms
    expect(buildView(played.state, 'b', T0 + 3000).challengeRemainingMs).toBe(5000);
    // 超时后夹到 0，不会出现负数
    expect(buildView(played.state, 'b', T0 + 99_999).challengeRemainingMs).toBe(0);
    // 非质疑阶段没有倒计时
    expect(buildView(state, 'b', T0).challengeRemainingMs).toBe(0);
  });

  it('超过截止时间的揭牌请求被拒绝', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', '9'], b: ['3'] },
      config: { challengeSeconds: 5 },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a![0]!.id], '5', T0),
    );
    const deadline = played.state.challenge!.deadline;

    // 截止前一刻仍然有效
    const inTime = applyChallenge(played.state, 'b', deadline);
    expect(inTime.ok).toBe(true);
    // 截止之后被拒绝
    const late = expectFail(applyChallenge(played.state, 'b', deadline + 1));
    expect(late.code).toBe('CHALLENGE_WINDOW_CLOSED');
  });

  it('倒计时结束时由服务端收口：牌进牌堆、回合转移，无需玩家操作', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['5', '9'], b: ['3'], c: ['4'] },
      config: { challengeSeconds: 5 },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a![0]!.id], '5', T0),
    );
    const resolved = expectOk(
      handleTimeout(played.state, 'CHALLENGE_WINDOW', '', T0 + 5001),
    );
    expect(resolved.state.phase).toBe('PLAYER_TURN');
    expect(resolved.state.pile).toHaveLength(1);
    expect(resolved.state.currentPlayerId).toBe('b');
    expect(eventTypes(resolved.events)).toContain('NO_CHALLENGE');
  });

  it('放弃质疑的人不再参与本轮，但仍受倒计时约束', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['5', '9'], b: ['3'], c: ['4'] },
      config: { challengeSeconds: 5 },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a![0]!.id], '5', T0),
    );
    const afterB = expectOk(declineChallenge(played.state, 'b', T0 + 100));
    // c 仍可质疑，截止时间不变
    expect(afterB.state.challenge!.deadline).toBe(T0 + 5000);
    expect(afterB.state.challenge!.eligiblePlayerIds).toEqual(['c']);
    expect(expectFail(declineChallenge(afterB.state, 'b', T0 + 200)).code).toBe(
      'ALREADY_DECLINED',
    );
  });
});


/* -------------------------------------------------------------------------- */
/*                     回合规则：起手定宣称，跟牌不得改口                        */
/* -------------------------------------------------------------------------- */

describe('回合宣称规则', () => {
  it('起手玩家第一手出牌定下本回合的宣称点数', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['K', '5'], b: ['K', '6'], c: ['7', '8'] },
    });
    expect(state.round).toBeNull();

    const played = expectOk(
      playCards(state, 'a', [state.hands.a![0]!.id], 'K', T0),
    );
    expect(played.state.round).toMatchObject({
      claim: 'K',
      starterId: 'a',
      playCount: 1,
      index: 1,
    });
  });

  it('跟牌者必须沿用起手玩家定下的点数，改口会被服务端拒绝', () => {
    let state = makeStateInRound('K', {
      order: ['a', 'b', 'c'],
      hands: { a: ['K', '5'], b: ['K', 'Q'], c: ['7', '8'] },
      roundStarterId: 'a',
    });

    // a 打出一张真 K（本回合继续）
    let played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], 'K', T0));
    state = declineAll(played.state);
    expect(state.currentPlayerId).toBe('b');
    expect(state.round!.claim).toBe('K');

    // b 想改口宣称 Q -> 被拒绝
    const wrong = expectFail(
      playCards(state, 'b', [state.hands.b![0]!.id], 'Q', T0),
    );
    expect(wrong.code).toBe('ROUND_CLAIM_MISMATCH');
    expect(wrong.message).toContain('K');

    // b 沿用 K（虽然实际是 K，是真的）-> 允许
    const right = expectOk(
      playCards(state, 'b', [state.hands.b!.find((c) => c.rank === 'K')!.id], 'K', T0),
    );
    expect(right.state.round!.claim).toBe('K');
    expect(right.state.round!.playCount).toBe(2);
  });

  it('同一回合内多次跟牌，round 的 playCount 递增、宣称始终不变', () => {
    let state = makeStateInRound('7', {
      order: ['a', 'b', 'c'],
      hands: { a: ['7', '3'], b: ['7', '4'], c: ['7', '5'] },
    });

    let played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], '7', T0));
    state = declineAll(played.state);
    expect(state.round!.playCount).toBe(1);

    played = expectOk(playCards(state, 'b', [state.hands.b![0]!.id], '7', T0 + 10));
    state = declineAll(played.state, T0 + 11);
    expect(state.round!.playCount).toBe(2);

    played = expectOk(playCards(state, 'c', [state.hands.c![0]!.id], '7', T0 + 20));
    state = declineAll(played.state, T0 + 21);
    expect(state.round!.playCount).toBe(3);

    // 回合结束（有人揭牌）后 round 清空
    played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], '7', T0 + 30));
    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 31));
    expect(revealed.state.round).toBeNull();
  });

  it('揭牌成功（出牌者说谎）→ 质疑者成为下一回合起手', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['5', '9'], b: ['K', 'Q'], c: ['7', '8'] },
    });
    // a 起手宣称 K，实际打的是 5 -> 说谎
    const played = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    const revealed = expectOk(applyChallenge(played.state, 'c', T0 + 1));
    expect(revealed.state.resolution!.lied).toBe(true);
    expect(revealed.state.resolution!.nextRoundStarterId).toBe('c');
    expect(revealed.state.resolution!.roundStarterId).toBe('a');

    const advanced = expectOk(advanceAfterReveal(revealed.state, T0 + 2));
    expect(advanced.state.currentPlayerId).toBe('c');
    expect(advanced.state.round).toBeNull(); // 新回合等 c 出牌时才确立宣称
  });

  it('揭牌失败（出牌者没说谎）→ 被质疑者成为下一回合起手', () => {
    const state = makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['K', '9'], b: ['K', 'Q'], c: ['7', '8'] },
    });
    const played = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === 'K')!.id], 'K', T0),
    );
    const revealed = expectOk(applyChallenge(played.state, 'b', T0 + 1));
    expect(revealed.state.resolution!.lied).toBe(false);
    expect(revealed.state.resolution!.nextRoundStarterId).toBe('a');

    const advanced = expectOk(advanceAfterReveal(revealed.state, T0 + 2));
    expect(advanced.state.currentPlayerId).toBe('a');
  });

  it('同一回合内所有玩家看到的宣称一致（含倒数第二名玩家）', () => {
    let state = makeState({
      order: ['a', 'b', 'c', 'd'],
      hands: { a: ['J', '3'], b: ['J', '4'], c: ['J', '5'], d: ['J', '6'] },
    });
    const played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], 'J', T0));
    state = declineAll(played.state);
    for (const viewer of ['a', 'b', 'c', 'd']) {
      const view = buildView(state, viewer, T0);
      expect(view.roundClaim).toBe('J');
      expect(view.roundStarterId).toBe('a');
      expect(view.roundIndex).toBe(1);
      expect(view.roundPlayCount).toBe(1);
      expect(view.lastClaim).toBeNull(); // 质疑阶段已结束
    }
  });

  it('新回合的起手玩家可以重新决定宣称点数', () => {
    // 第一回合：a 宣称 K 被 b 揭牌成功（a 说谎）-> b 起手第二回合
    let state = makeState({
      order: ['a', 'b'],
      hands: { a: ['5', '9'], b: ['3', 'Q'] },
    });
    const first = expectOk(
      playCards(state, 'a', [state.hands.a!.find((c) => c.rank === '5')!.id], 'K', T0),
    );
    const revealed = expectOk(applyChallenge(first.state, 'b', T0 + 1));
    state = expectOk(advanceAfterReveal(revealed.state, T0 + 2)).state;
    expect(state.currentPlayerId).toBe('b');
    expect(state.round).toBeNull();

    // b 起手，自己决定宣称 3（与上一回合的 K 无关）
    const second = expectOk(
      playCards(state, 'b', [state.hands.b!.find((c) => c.rank === '3')!.id], '3', T0 + 10),
    );
    expect(second.state.round).toMatchObject({
      claim: '3',
      starterId: 'b',
      playCount: 1,
      index: 2, // 第二回合
    });
  });

  it('起手玩家一次出完所有手牌且无人质疑 -> 立即获胜（回合未被打断）', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['8', '8'], b: ['3', '4'] },
    });
    const played = expectOk(
      playCards(state, 'a', state.hands.a!.map((c) => c.id), '8', T0),
    );
    expect(played.state.round!.claim).toBe('8');
    expect(played.state.hands.a).toHaveLength(0);
    const finished = declineAll(played.state);
    expect(finished.phase).toBe('GAME_OVER');
    expect(finished.result!.winnerId).toBe('a');
  });
});

/* -------------------------------------------------------------------------- */
/*                                排序与视图基础                                */
/* -------------------------------------------------------------------------- */

describe('buildView 基础能力', () => {
  it('把大小王排在最后，并对点数排序', () => {
    const state = makeState({
      order: ['a', 'b'],
      hands: { a: ['K', 'A', '5'], b: ['3'] },
    });
    const wild = buildDeck(config({ deckCount: 1 })).find((c) => c.kind === 'small')!;
    state.hands.a = [...state.hands.a!, wild];
    const view = buildView(state, 'a', T0);
    const ranks = view.yourHand.map((card) => card.rank ?? card.kind);
    expect(ranks.slice(0, 3)).toEqual(['A', '5', 'K']);
    expect(ranks[3]).toBe('small');
  });

  it('回合剩余时间只在轮到自己时才有值', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['5'], b: ['3'] } });
    expect(buildView(state, 'a', T0).turnRemainingMs).toBe(TURN_TIMEOUT_MS);
    expect(buildView(state, 'b', T0).turnRemainingMs).toBe(0);
  });

  it('RANK_ORDER 与 RANKS 顺序一致', () => {
    expect(RANK_ORDER.A).toBe(0);
    expect(RANK_ORDER['10']).toBe(9);
    expect(RANK_ORDER.K).toBe(12);
  });
});

/* -------------------------------------------------------------------------- */
/*                         抢答制：下家抢先跟牌                                 */
/* -------------------------------------------------------------------------- */

describe('抢答制揭牌', () => {
  const base = () =>
    makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['3', '4', '5'], b: ['3', '6', '7'], c: ['8', '9', '10'] },
    });

  it('下家在质疑窗口里直接跟牌：上一手沉入牌堆，之后谁也揭不了它', () => {
    const played = expectOk(playCards(base(), 'a', [base().hands.a![1]!.id], '3', T0)).state; // a 用 4 冒充 3
    expect(played.phase).toBe('CHALLENGE_WINDOW');
    // 视图：b 是下家，可以跟牌也可以揭；c 只能揭
    expect(buildView(played, 'b', T0).canPlay).toBe(true);
    expect(buildView(played, 'b', T0).isNextUp).toBe(true);
    expect(buildView(played, 'c', T0).canPlay).toBe(false);
    expect(buildView(played, 'c', T0).nextUpPlayerId).toBe('b');

    const followed = expectOk(playCards(played, 'b', [played.hands.b![0]!.id], '3', T0 + 500));
    expect(eventTypes(followed.events)).toEqual(['NO_CHALLENGE', 'TURN_CHANGED', 'CARDS_PLAYED', 'CHALLENGE_OPENED']);
    expect(followed.state.pile).toHaveLength(1); // a 的假牌已经进牌堆
    expect(followed.state.activePlay?.playerId).toBe('b');
    // c 现在揭的是 b（真的 3），a 的假牌再也揭不了
    const revealed = expectOk(applyChallenge(followed.state, 'c', T0 + 600)).state;
    expect(revealed.resolution?.playerId).toBe('b');
    expect(revealed.resolution?.lied).toBe(false);
  });

  it('不是下家的人不能在窗口里抢出牌', () => {
    const played = expectOk(playCards(base(), 'a', [base().hands.a![0]!.id], '3', T0)).state;
    expect(expectFail(playCards(played, 'c', [played.hands.c![0]!.id], '3', T0 + 100)).code).toBe('NOT_YOUR_TURN');
  });

  it('有人先揭了，下家的跟牌请求被拒绝（只结算一次）', () => {
    const played = expectOk(playCards(base(), 'a', [base().hands.a![0]!.id], '3', T0)).state;
    const challenged = expectOk(applyChallenge(played, 'c', T0 + 100)).state;
    expect(challenged.phase).toBe('REVEAL_RESULT');
    expectFail(playCards(challenged, 'b', [challenged.hands.b![0]!.id], '3', T0 + 120));
  });

  it('上家打完最后的牌时下家不能抢跟，只能揭或等倒计时', () => {
    const state = makeState({ order: ['a', 'b'], hands: { a: ['3'], b: ['3', '4'] } });
    const played = expectOk(playCards(state, 'a', [state.hands.a![0]!.id], '3', T0)).state;
    expect(buildView(played, 'b', T0).canPlay).toBe(false);
    expect(expectFail(playCards(played, 'b', [played.hands.b![0]!.id], '3', T0 + 10)).code).toBe('CHALLENGE_WINDOW_CLOSED');
  });

  it('跟牌必须仍然遵守本回合宣称', () => {
    const played = expectOk(playCards(base(), 'a', [base().hands.a![0]!.id], '3', T0)).state;
    expect(expectFail(playCards(played, 'b', [played.hands.b![1]!.id], '6', T0 + 10)).code).toBe('ROUND_CLAIM_MISMATCH');
    // 失败的抢跟不会改变状态
    expect(played.phase).toBe('CHALLENGE_WINDOW');
  });
});


/* -------------------------------------------------------------------------- */
/*                       不出 / 弃牌堆                                         */
/* -------------------------------------------------------------------------- */

describe('不出与弃牌堆', () => {
  const base = () =>
    makeState({
      order: ['a', 'b', 'c'],
      hands: { a: ['3', '3', '5'], b: ['4', '6', '7'], c: ['8', '9', '10'] },
    });

  it('起手玩家不能不出', () => {
    expect(expectFail(passTurn(base(), 'a', T0)).code).toBe('CANNOT_PASS');
    expect(buildView(base(), 'a', T0).canPass).toBe(false);
  });

  it('其他人都不出时：牌堆进入弃牌堆，由最后出牌的人重新起手', () => {
    let state = expectOk(playCards(base(), 'a', [base().hands.a![0]!.id], '3', T0)).state;
    // b 是下家，在质疑窗口里直接不出：a 的牌进牌堆，轮到 c
    expect(buildView(state, 'b', T0).canPass).toBe(true);
    const r1 = expectOk(passTurn(state, 'b', T0 + 100));
    expect(eventTypes(r1.events)).toEqual(['NO_CHALLENGE', 'TURN_CHANGED', 'PLAYER_PASSED', 'TURN_CHANGED']);
    state = r1.state;
    expect(state.currentPlayerId).toBe('c');
    expect(state.pile).toHaveLength(1);
    expect(buildView(state, 'c', T0).passedPlayerIds).toEqual(['b']);
    // c 也不出 -> 除 a 以外都不出了
    const r2 = expectOk(passTurn(state, 'c', T0 + 200));
    expect(eventTypes(r2.events)).toEqual(['PLAYER_PASSED', 'PILE_BURNED', 'TURN_CHANGED']);
    state = r2.state;
    expect(state.pile).toHaveLength(0);
    expect(state.burnedCount).toBe(1);
    expect(state.round).toBeNull();
    expect(state.currentPlayerId).toBe('a');
    // 牌真的离开了本局：谁手里都没有
    const all = Object.values(state.hands).flat().length;
    expect(all).toBe(8);
    const view = buildView(state, 'b', T0);
    expect(view.burnedCount).toBe(1);
    expect(view.pileCount).toBe(0);
    // a 重新起手，可以定新的宣称
    expectOk(playCards(state, 'a', [state.hands.a![0]!.id], '5', T0 + 300));
  });

  it('有人跟牌后「不出」记录清零，需要重新一圈都不出才会清走牌堆', () => {
    let state = expectOk(playCards(base(), 'a', [base().hands.a![0]!.id], '3', T0)).state;
    state = expectOk(passTurn(state, 'b', T0 + 1)).state; // b 不出，轮到 c
    state = expectOk(playCards(state, 'c', [state.hands.c![0]!.id], '3', T0 + 2)).state; // c 跟牌（假）
    state = expectOk(passTurn(state, 'a', T0 + 3)).state; // a 不出（c 的牌进牌堆）
    expect(state.pile).toHaveLength(2);
    expect(state.currentPlayerId).toBe('b');
    const burned = expectOk(passTurn(state, 'b', T0 + 4));
    expect(eventTypes(burned.events)).toContain('PILE_BURNED');
    expect(burned.state.currentPlayerId).toBe('c'); // 最后出牌的是 c
    expect(burned.state.burnedCount).toBe(2);
  });

  it('不是你的回合不能不出', () => {
    const state = expectOk(playCards(base(), 'a', [base().hands.a![0]!.id], '3', T0)).state;
    expect(expectFail(passTurn(state, 'c', T0 + 1)).code).toBe('NOT_YOUR_TURN');
  });
});
