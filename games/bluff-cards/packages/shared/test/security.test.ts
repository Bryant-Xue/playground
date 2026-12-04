/**
 * 信息保密测试 —— 场景 30：玩家不能通过网络获取其他人的隐藏手牌。
 *
 * 这是本项目最重要的一条安全不变量：
 * 服务端发给某个客户端的任何数据里，都不允许出现其他玩家的真实牌面，
 * 也不允许出现公共牌堆内部的真实牌面。
 */

import { describe, expect, it } from 'vitest';
import {
  advanceAfterReveal,
  applyChallenge,
  buildView,
  createGame,
  declineChallenge,
  playCards,
} from '../src/engine.js';
import { createSeededRng } from '../src/deck.js';
import {
  DEFAULT_GAME_CONFIG,
  type Card,
  type GameConfig,
  type GameState,
  type PlayerMeta,
  type Rank,
} from '../src/types.js';
import type { RuleEvent } from '../src/events.js';

function config(patch: Partial<GameConfig> = {}): GameConfig {
  return { ...DEFAULT_GAME_CONFIG, ...patch };
}

const PLAYERS: PlayerMeta[] = [
  { id: 'p1', nickname: '甲' },
  { id: 'p2', nickname: '乙' },
  { id: 'p3', nickname: '丙' },
];

/** 按回合规则取一手合法的出牌（有回合跟宣称，无回合按真实点数） */
function nextPlay(state: GameState, playerId: string): { cardId: string; claim: Rank } {
  const hand = state.hands[playerId] ?? [];
  const lowest = hand[0]!;
  const roundClaim = state.round?.claim ?? null;
  if (!roundClaim) return { cardId: lowest.id, claim: lowest.rank ?? 'A' };
  const supporting = hand.find(
    (card) => card.kind !== 'normal' || card.rank === roundClaim,
  );
  return { cardId: (supporting ?? lowest).id, claim: roundClaim };
}

/** 收集某个玩家的手牌 id 集合 */
function idsOf(cards: readonly Card[]): Set<string> {
  return new Set(cards.map((card) => card.id));
}

describe('信息保密', () => {
  it('视图结构中根本不存在其他玩家手牌字段', () => {
    const state = createGameState();
    const view = buildView(state, 'p1', Date.now());
    // 只有 yourHand，没有任何 allHands / hands / opponents.cards 之类的字段
    expect(Object.keys(view)).not.toContain('hands');
    expect(Object.keys(view)).not.toContain('allHands');
    for (const player of view.players) {
      expect(Object.keys(player)).not.toContain('cards');
      expect(Object.keys(player)).not.toContain('hand');
      expect(player.cardCount).toBeGreaterThan(0);
    }
  });

  it('自己的手牌完整下发，其他人只能看到数量', () => {
    const state = createGameState();
    const view = buildView(state, 'p1', Date.now());
    expect(view.yourHand.map((c) => c.id).sort()).toEqual(
      state.hands.p1!.map((c) => c.id).sort(),
    );
    const p2View = view.players.find((player) => player.id === 'p2')!;
    expect(p2View.cardCount).toBe(state.hands.p2!.length);
  });

  it('序列化后的视图不包含其他玩家的任何牌 id', () => {
    const state = createGameState();
    const view = buildView(state, 'p1', Date.now());
    const serialized = JSON.stringify(view);
    for (const playerId of ['p2', 'p3']) {
      for (const card of state.hands[playerId]!) {
        expect(serialized).not.toContain(card.id);
      }
    }
  });

  it('出牌事件不泄露真实牌面（只含公开声明）', () => {
    let state = createGameState();
    const playerId = state.currentPlayerId!;
    const hand = state.hands[playerId]!;
    const card = hand[0]!;
    const claimed: Rank = card.rank ?? 'A';

    const result = playCards(state, playerId, [card.id], claimed, Date.now());
    if (!result.ok) throw new Error('出牌应当成功');
    state = result.state;

    const serialized = JSON.stringify(result.events);
    expect(serialized).not.toContain(card.id);
    // 出牌者自己的手牌变化只能通过自己的视图得知
    for (const other of ['p1', 'p2', 'p3']) {
      if (other === playerId) continue;
      const otherView = buildView(state, other, Date.now());
      expect(JSON.stringify(otherView)).not.toContain(card.id);
    }
  });

  it('质疑窗口期间，除出牌者外没有任何客户端能看到刚打出的牌', () => {
    let state = createGameState();
    const playerId = state.currentPlayerId!;
    const card = state.hands[playerId]![0]!;
    const played = playCards(state, playerId, [card.id], card.rank ?? 'A', Date.now());
    if (!played.ok) throw new Error('出牌应当成功');
    state = played.state;
    expect(state.phase).toBe('CHALLENGE_WINDOW');

    for (const viewer of ['p1', 'p2', 'p3']) {
      const view = buildView(state, viewer, Date.now());
      const serialized = JSON.stringify(view);
      if (viewer === playerId) {
        // 出牌者自己当然知道（但那张牌已经不在手牌里了）
        expect(idsOf(view.yourHand).has(card.id)).toBe(false);
      } else {
        expect(serialized).not.toContain(card.id);
      }
      // 公共牌堆只暴露数量
      expect(view.pileCount).toBe(1);
      expect(Object.keys(view)).not.toContain('pile');
    }
  });

  it('未揭牌的公共牌堆内容不会出现在任何人的视图里', () => {
    let state = createGameState();
    const piledIds: string[] = [];
    // 连续三轮无人质疑，牌堆累计 3 张
    for (let round = 0; round < 3; round += 1) {
      const playerId = state.currentPlayerId!;
      const play = nextPlay(state, playerId);
      piledIds.push(play.cardId);
      const played = playCards(state, playerId, [play.cardId], play.claim, Date.now());
      if (!played.ok) throw new Error(`出牌应当成功：${played.error.message}`);
      state = played.state;
      // 让所有人放弃质疑
      while (state.phase === 'CHALLENGE_WINDOW') {
        const next = state.challenge!.eligiblePlayerIds[0]!;
        const declined = declineChallenge(state, next, Date.now());
        if (!declined.ok) throw new Error('放弃质疑应当成功');
        state = declined.state;
      }
    }
    expect(state.pile).toHaveLength(3);

    for (const viewer of ['p1', 'p2', 'p3']) {
      const serialized = JSON.stringify(buildView(state, viewer, Date.now()));
      for (const id of piledIds) {
        expect(serialized).not.toContain(id);
      }
    }
  });

  it('揭牌后只公开本次出牌，不公开牌堆里的历史牌', () => {
    let state = createGameState();
    const historyIds: string[] = [];

    const firstPlayer = state.currentPlayerId!;
    const firstPlay = nextPlay(state, firstPlayer);
    historyIds.push(firstPlay.cardId);
    let played = playCards(state, firstPlayer, [firstPlay.cardId], firstPlay.claim, Date.now());
    if (!played.ok) throw new Error(`出牌应当成功：${played.error.message}`);
    state = played.state;
    while (state.phase === 'CHALLENGE_WINDOW') {
      const next = state.challenge!.eligiblePlayerIds[0]!;
      const declined = declineChallenge(state, next, Date.now());
      if (!declined.ok) throw new Error('放弃质疑应当成功');
      state = declined.state;
    }

    const secondPlayer = state.currentPlayerId!;
    // 本回合已有宣称，跟牌必须沿用同一个点数（这里故意打一张不符的牌 -> 说谎）
    const secondCard = state.hands[secondPlayer]![0]!;
    const roundClaim = state.round!.claim;
    played = playCards(state, secondPlayer, [secondCard.id], roundClaim, Date.now());
    if (!played.ok) throw new Error(`出牌应当成功：${played.error.message}`);
    state = played.state;

    const challenger = state.challenge!.eligiblePlayerIds.find((id) => id !== secondPlayer)!;
    const challenged = applyChallenge(state, challenger, Date.now());
    if (!challenged.ok) throw new Error('揭牌应当成功');
    state = challenged.state;

    const revealedIds = new Set(state.resolution!.revealedCards.map((card) => card.id));
    expect(revealedIds.has(secondCard.id)).toBe(true);
    for (const id of historyIds) {
      expect(revealedIds.has(id)).toBe(false);
    }
  });

  it('对局结束后，结果里只有剩余张数，没有未公开的牌面', () => {
    const state = createGameState();
    const view = buildView(state, 'p1', Date.now());
    expect(view.result).toBeNull();
    // 结果结构本身只包含昵称与张数
    const finished = { ...state, result: { winnerId: 'p1', winnerNickname: '甲', reason: 'emptied-hand' as const, entries: [] } };
    const serialized = JSON.stringify(buildView(finished, 'p2', Date.now()).result);
    for (const playerId of ['p1', 'p2', 'p3']) {
      for (const card of state.hands[playerId]!) {
        expect(serialized).not.toContain(card.id);
      }
    }
  });

  it('所有客户端看到的公开信息（牌堆数、当前玩家、阶段）完全一致', () => {
    const state = createGameState();
    const views = ['p1', 'p2', 'p3'].map((id) => buildView(state, id, Date.now()));
    const publicFields = views.map((view) => ({
      phase: view.phase,
      pileCount: view.pileCount,
      currentPlayerId: view.currentPlayerId,
      version: view.version,
    }));
    expect(publicFields[1]).toEqual(publicFields[0]);
    expect(publicFields[2]).toEqual(publicFields[0]);
  });

  it('每个客户端的手牌 id 集合互不相交', () => {
    const state = createGameState();
    const sets = ['p1', 'p2', 'p3'].map((id) => idsOf(buildView(state, id, Date.now()).yourHand));
    expect(sets[0]!.size).toBeGreaterThan(0);
    for (let i = 0; i < sets.length; i += 1) {
      for (let j = i + 1; j < sets.length; j += 1) {
        for (const id of sets[i]!) {
          expect(sets[j]!.has(id)).toBe(false);
        }
      }
    }
  });

  it('质疑窗口只对「非出牌者」开放', () => {
    let state = createGameState();
    const playerId = state.currentPlayerId!;
    const played = playCards(
      state,
      playerId,
      [state.hands[playerId]![0]!.id],
      state.hands[playerId]![0]!.rank ?? 'A',
      Date.now(),
    );
    if (!played.ok) throw new Error('出牌应当成功');
    state = played.state;

    const own = buildView(state, playerId, Date.now());
    expect(own.canChallenge).toBe(false);
    expect(own.eligiblePlayerIds).not.toContain(playerId);

    for (const other of state.order.filter((id) => id !== playerId)) {
      const view = buildView(state, other, Date.now());
      expect(view.canChallenge).toBe(true);
    }
  });

  it('放弃质疑后该玩家的 canChallenge 变为 false，其余玩家不受影响', () => {
    let state = createGameState();
    const playerId = state.currentPlayerId!;
    const played = playCards(
      state,
      playerId,
      [state.hands[playerId]![0]!.id],
      state.hands[playerId]![0]!.rank ?? 'A',
      Date.now(),
    );
    if (!played.ok) throw new Error('出牌应当成功');
    state = played.state;

    const decliner = state.challenge!.eligiblePlayerIds[0]!;
    const declined = declineChallenge(state, decliner, Date.now());
    if (!declined.ok) throw new Error('放弃质疑应当成功');
    state = declined.state;

    expect(buildView(state, decliner, Date.now()).canChallenge).toBe(false);
    expect(buildView(state, decliner, Date.now()).canDecline).toBe(false);
    const others = state.challenge!.eligiblePlayerIds;
    for (const other of others) {
      expect(buildView(state, other, Date.now()).canChallenge).toBe(true);
    }
    expect(buildView(state, decliner, Date.now()).declinedPlayerIds).toContain(decliner);
  });

  it('REVEAL_RESULT 阶段客户端不能继续质疑', () => {
    let state = createGameState();
    const playerId = state.currentPlayerId!;
    const played = playCards(
      state,
      playerId,
      [state.hands[playerId]![0]!.id],
      state.hands[playerId]![0]!.rank ?? 'A',
      Date.now(),
    );
    if (!played.ok) throw new Error('出牌应当成功');
    state = played.state;
    const challenger = state.challenge!.eligiblePlayerIds[0]!;
    const challenged = applyChallenge(state, challenger, Date.now());
    if (!challenged.ok) throw new Error('揭牌应当成功');
    state = challenged.state;

    for (const viewer of state.order) {
      const view = buildView(state, viewer, Date.now());
      expect(view.canChallenge).toBe(false);
      expect(view.phase).toBe('REVEAL_RESULT');
    }
  });

  it('整个对局过程中持续检查：任意时刻视图都不含他人未公开的牌面', () => {
    let state = createGameState();
    let now = Date.now();
    const check = () => {
      // 揭牌公示中的牌是「本轮已公开」的牌，属于合法公开信息
      const publiclyRevealed = new Set(
        (state.resolution?.revealedCards ?? []).map((card) => card.id),
      );
      for (const viewer of state.order) {
        const serialized = JSON.stringify(buildView(state, viewer, now));
        for (const other of state.order) {
          if (other === viewer) continue;
          for (const card of state.hands[other]!) {
            if (publiclyRevealed.has(card.id)) continue;
            expect(serialized).not.toContain(card.id);
          }
        }
        // 除出牌者本人外，任何人都不应看到本次尚未结算的出牌
        const pending = state.activePlay;
        if (pending && pending.playerId !== viewer && state.phase === 'CHALLENGE_WINDOW') {
          for (const card of pending.cards) {
            expect(serialized).not.toContain(card.id);
          }
        }
      }
    };

    /*
     * 步数上限说明：新回合规则下，一次成功的诈唬会让说谎者"连续坐庄"
     * （他收走牌堆 → 他起手下一回合 → 他再定一个宣称），对局长度差异很大。
     * 这里给足上限，并且每 3 步揭牌一次，保证流程能收敛到 GAME_OVER。
     */
    for (let step = 0; step < 20_000 && state.phase !== 'GAME_OVER'; step += 1) {
      now += 1000;
      check();
      if (state.phase === 'PLAYER_TURN') {
        const playerId = state.currentPlayerId!;
        const play = nextPlay(state, playerId);
        const result = playCards(state, playerId, [play.cardId], play.claim, now);
        if (!result.ok) throw new Error(`出牌失败：${result.error.message}`);
        state = result.state;
      } else if (state.phase === 'CHALLENGE_WINDOW') {
        const next = state.challenge!.eligiblePlayerIds[0]!;
        // 交替使用「放弃」与「揭牌」，覆盖两条分支
        const useChallenge = step % 3 === 0;
        if (useChallenge) {
          const result = applyChallenge(state, next, now);
          if (!result.ok) throw new Error(`揭牌失败：${result.error.message}`);
          state = result.state;
        } else {
          const result = declineChallenge(state, next, now);
          if (!result.ok) throw new Error(`放弃失败：${result.error.message}`);
          state = result.state;
        }
      } else if (state.phase === 'REVEAL_RESULT') {
        const result = advanceAfterReveal(state, now);
        if (!result.ok) throw new Error(`推进失败：${result.error.message}`);
        state = result.state;
      } else {
        throw new Error(`意外阶段：${state.phase}`);
      }
    }
    expect(state.phase).toBe('GAME_OVER');
  });
});

/** 构造一个合法且可预测的对局状态 */
function createGameState(): GameState {
  const result = createGame({
    players: PLAYERS,
    config: config({ deckCount: 1 }),
    rng: createSeededRng(20240921),
    now: 1_700_000_000_000,
  });
  if (!result.ok) throw new Error(`创建对局失败：${result.error.message}`);
  return result.state;
}

export type { RuleEvent };
