/**
 * Bluff Cards 核心规则引擎（纯函数）
 *
 * 设计要点：
 * 1. 本模块零副作用、零 I/O、不依赖任何框架，可被服务端与测试直接调用。
 * 2. 所有随机性通过注入的 `Rng` 提供，因此牌局可复现、可测试。
 * 3. 服务端是唯一权威：真假判定、质疑仲裁、收牌、胜负全部在此完成。
 * 4. 客户端可见数据由 `buildView()` 单独投影，其他玩家手牌在投影中不存在。
 *
 * 状态机：
 *
 *   LOBBY ──createGame──▶ DEALING ──▶ PLAYER_TURN
 *                                        │  playCards
 *                                        ▼
 *                                  CHALLENGE_WINDOW ──timeout(无人质疑)──▶ PLAYER_TURN
 *                                        │      └─下家抢先跟牌（上一手自动进牌堆）──▶ CHALLENGE_WINDOW
 *                                        │ challenge（抢答：第一个揭牌的人生效）
 *                                        ▼
 *                                   REVEAL_RESULT ──▶ PLAYER_TURN | GAME_OVER
 */

import {
  buildDeck,
  compareCards,
  computeDealPlan,
  createSeededRng,
  dealCards,
  previewDeal,
  shuffle,
  sortHand,
  type Rng,
} from './deck.js';
import {
  cardSupportsClaim,
  type ActivePlay,
  type Card,
  type GameConfig,
  type GameError,
  type GameErrorCode,
  type GameResult,
  type GameState,
  type GameView,
  type OtherPlayerView,
  type PlayResolution,
  type PlayerHand,
  type PlayerMeta,
  type Rank,
  type RoundState,
} from './types.js';
import type { RuleEvent } from './events.js';

/* -------------------------------------------------------------------------- */
/*                                  常量与工具                                 */
/* -------------------------------------------------------------------------- */

/** 出牌思考时间上限（毫秒）。超时后服务端自动帮该玩家出一手合法牌，避免游戏卡死。 */
export const TURN_TIMEOUT_MS = 60_000;

/**
 * 揭牌结果展示时长的默认值（毫秒）。
 * 实际生效值由 GameSeed.revealDurationMs 提供，方便测试与部署调优。
 */
export const REVEAL_DURATION_MS = 2_600;

export interface GameSeed {
  /** 玩家列表；顺序会在游戏内被随机打乱以决定出牌顺序 */
  players: PlayerMeta[];
  config: GameConfig;
  rng?: Rng;
  now?: number;
  /** 揭牌结果公示时长（毫秒），默认 REVEAL_DURATION_MS */
  revealDurationMs?: number;
  /** 单次出牌时限（毫秒），默认 TURN_TIMEOUT_MS */
  turnTimeoutMs?: number;
  /**
   * 固定座位：为 true 时 `players` 的顺序就是牌桌上的顺时针座位与出牌顺序
   * （服务端按入座顺序传入，房主为第 0 位），只随机决定由谁先出牌。
   * 为 false（默认）时沿用旧行为：随机打乱顺序。
   */
  fixedSeats?: boolean;
}

export type GameAction =
  | {
      type: 'PLAY';
      playerId: string;
      cardIds: string[];
      claimedRank: Rank;
      /** 幂等键：相同 requestId 只会被处理一次 */
      requestId?: string;
    }
  | { type: 'CHALLENGE'; playerId: string }
  | { type: 'DECLINE'; playerId: string };

export type TimeoutKind = 'CHALLENGE_WINDOW' | 'PLAYER_TURN' | 'REVEAL_RESULT';

export type GameResultOutcome =
  | { ok: true; state: GameState; events: RuleEvent[] }
  | { ok: false; error: GameError };

export class RuleViolation extends Error {
  readonly code: GameErrorCode;
  constructor(code: GameErrorCode, message: string) {
    super(message);
    this.name = 'RuleViolation';
    this.code = code;
  }
}

function fail(code: GameErrorCode, message: string): never {
  throw new RuleViolation(code, message);
}

function wrap(fn: () => GameResultOutcome): GameResultOutcome {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RuleViolation) {
      return { ok: false, error: { code: error.code, message: error.message } };
    }
    throw error;
  }
}

/** 浅拷贝 + 版本号自增。所有状态变更都经由它，保证 version 单调递增。 */
function withVersion(state: GameState, patch: Partial<GameState>): GameState {
  return { ...state, ...patch, version: state.version + 1 };
}

function setHand(
  state: GameState,
  playerId: string,
  cards: Card[],
): Record<string, Card[]> {
  return { ...state.hands, [playerId]: cards };
}

function cloneHands(hands: Record<string, Card[]>): Record<string, Card[]> {
  const next: Record<string, Card[]> = {};
  for (const [playerId, cards] of Object.entries(hands)) {
    next[playerId] = cards.slice();
  }
  return next;
}

/** 打乱后的顺序 + 随机首位出牌者（等价于「服务器随机决定初始出牌玩家」）。 */
function buildRandomOrder(playerIds: readonly string[], rng: Rng): string[] {
  const shuffled = shuffle(playerIds, rng);
  if (shuffled.length <= 1) return shuffled;
  // 随机旋转，使起始玩家在环上均匀分布
  const start = Math.floor(rng() * shuffled.length);
  return [...shuffled.slice(start), ...shuffled.slice(0, start)];
}

/* -------------------------------------------------------------------------- */
/*                                  创建对局                                   */
/* -------------------------------------------------------------------------- */

/**
 * 创建一局新游戏。服务端负责洗牌、发牌、生成玩家顺序、随机决定首位出牌者。
 *
 * 发牌模式：
 *  - equal-random：洗牌后按人数据均分，余数牌移出本局（discardedCount 记录张数）。
 *  - identical   ：所有玩家拿到同一组 handSize 张牌；牌库实体数量约束通过
 *                  `computeDealPlan` 保证，绝不复制牌库中不存在的牌。
 */
export function createGame(seed: GameSeed): GameResultOutcome {
  return wrap(() => {
    const { players, config } = seed;
    const rng = seed.rng ?? Math.random;
    const now = seed.now ?? Date.now();
    const playerIds = players.map((player) => player.id);

    if (playerIds.length < 2) {
      fail('NOT_ENOUGH_PLAYERS', '至少需要 2 名玩家才能开始游戏');
    }
    if (playerIds.length > 6) {
      fail('TOO_MANY_PLAYERS', '房间最多容纳 6 名玩家');
    }
    const preview = previewDeal(config, playerIds.length);
    if (!preview.valid) {
      fail('INVALID_CONFIG', preview.errors.join('；'));
    }
    if (new Set(playerIds).size !== playerIds.length) {
      fail('INVALID_CONFIG', '玩家列表中存在重复 id');
    }

    const deck = buildDeck(config);
    const shuffled = shuffle(deck, rng);
    const order = seed.fixedSeats ? playerIds.slice() : buildRandomOrder(playerIds, rng);
    const { hands, discarded } = dealCards(shuffled, order, config.dealMode);
    // 固定座位时随机挑一位起手；否则沿用「顺序首位起手」
    const firstPlayerId = seed.fixedSeats
      ? (order[Math.floor(rng() * order.length) % order.length] ?? null)
      : (order[0] ?? null);

    const state: GameState = {
      phase: 'DEALING',
      config,
      order,
      nicknames: Object.fromEntries(players.map((p) => [p.id, p.nickname])),
      currentPlayerId: firstPlayerId,
      firstPlayerId,
      turnTimeoutMs: seed.turnTimeoutMs ?? TURN_TIMEOUT_MS,
      hands,
      pile: [],
      round: null,
      lastCompletedRound: 0,
      revealDurationMs: seed.revealDurationMs ?? REVEAL_DURATION_MS,
      activePlay: null,
      challenge: null,
      challengeDeclinedIds: [],
      resolution: null,
      finishedPlayerIds: [],
      result: null,
      discardedCount: discarded.length,
      deadline: now,
      version: 1,
      onlinePlayerIds: order.slice(),
    };

    const events: RuleEvent[] = [
      {
        type: 'GAME_STARTED',
        order,
        handSize: preview.handSize,
        discardedCount: discarded.length,
        firstPlayerId,
      },
    ];

    const turn = beginTurn(withVersion(state, { phase: 'TURN_TRANSITION' }), firstPlayerId, now);
    return { ok: true, state: turn.state, events: [...events, ...turn.events] };
  });
}

/* -------------------------------------------------------------------------- */
/*                                  出牌                                       */
/* -------------------------------------------------------------------------- */

/**
 * 处理出牌动作。
 *
 * 服务端在此完成全部校验：
 *  - 是否轮到该玩家
 *  - 张数是否至少为 1（本局不限单次出牌上限，可以一次打出任意张数）
 *  - 牌是否真的在该玩家手牌中且无重复
 *  - 声明点数是否在启用点数范围内
 *  - **声明点数是否与本回合的宣称一致**：回合一旦由起手玩家定下点数，
 *    后续跟牌者只能宣称同一个点数（跟牌规则），不能自行更改
 *
 * 注意：真实牌面只在服务端状态中保存，任何对外事件都不会泄露它。
 */
export function playCards(
  state: GameState,
  playerId: string,
  cardIds: string[],
  claimedRank: Rank,
  now: number,
): GameResultOutcome {
  return wrap(() => {
    // ---- 抢答规则：下家可以在质疑窗口内直接跟牌 ----
    // 跟牌即视为接受上一手，上一手立刻沉入牌堆，之后谁也不能再揭它。
    if (state.phase === 'CHALLENGE_WINDOW') {
      const nextUp = nextUpPlayerId(state);
      if (!nextUp) fail('CHALLENGE_WINDOW_CLOSED', '现在不能出牌');
      if (nextUp !== playerId) fail('NOT_YOUR_TURN', '还没有轮到你出牌');
      const locked = withVersion(state, {
        challenge: { ...state.challenge!, locked: true, eligiblePlayerIds: [] },
      });
      const closed = closeChallengeWindow(locked, now, []);
      if (!closed.ok) return closed;
      const played = playCards(closed.state, playerId, cardIds, claimedRank, now);
      if (!played.ok) return played;
      return { ok: true, state: played.state, events: [...closed.events, ...played.events] };
    }
    if (state.phase !== 'PLAYER_TURN') {
      fail('INVALID_PHASE', '当前阶段不能出牌');
    }
    if (state.currentPlayerId !== playerId) {
      fail('NOT_YOUR_TURN', '还没有轮到你出牌');
    }
    if (cardIds.length === 0) {
      fail('EMPTY_PLAY', '请至少选择 1 张牌');
    }
    if (new Set(cardIds).size !== cardIds.length) {
      fail('DUPLICATE_CARD', '出牌列表中存在重复的牌');
    }
    if (!state.config.enabledRanks.includes(claimedRank)) {
      fail('INVALID_RANK', `本局未启用点数 ${claimedRank}`);
    }

    // ---- 回合宣称锁定 ----
    // 本回合的起手玩家（第一个出牌的人）用他的声明定下本回合的点数；
    // 之后的跟牌者必须宣称同一点数，不能改口。
    const isRoundStart = state.round === null;
    if (!isRoundStart && state.round!.claim !== claimedRank) {
      fail(
        'ROUND_CLAIM_MISMATCH',
        `本回合的宣称是 ${state.round!.claim}，只能跟 ${state.round!.claim}`,
      );
    }

    const hand = state.hands[playerId] ?? [];
    const handById = new Map(hand.map((card) => [card.id, card]));
    const selected: Card[] = [];
    for (const cardId of cardIds) {
      const card = handById.get(cardId);
      if (!card) {
        fail('CARD_NOT_IN_HAND', '你选择的牌不在你的手牌中');
      }
      selected.push(card);
    }

    const remainingHand = hand.filter((card) => !cardIds.includes(card.id));
    const hands = setHand(state, playerId, remainingHand);

    const play: ActivePlay = {
      playerId,
      cards: selected,
      claimedRank,
      claimedCount: selected.length,
      at: now,
    };

    const eligible = state.order.filter((id) => id !== playerId);
    const challengeDeadline = now + state.config.challengeSeconds * 1000;

    // 起手玩家定下本回合宣称；跟牌者沿用同一个 round
    const round: RoundState = isRoundStart
      ? {
          claim: claimedRank,
          starterId: playerId,
          playCount: 1,
          index: state.lastCompletedRound + 1,
          lastPlayerId: playerId,
          passedIds: [],
        }
      : { ...state.round!, playCount: state.round!.playCount + 1, lastPlayerId: playerId, passedIds: [] };

    const nextState = withVersion(state, {
      phase: 'CHALLENGE_WINDOW',
      hands,
      round,
      activePlay: play,
      resolution: null,
      challengeDeclinedIds: [],
      challenge: {
        eligiblePlayerIds: eligible,
        deadline: challengeDeadline,
        locked: false,
      },
      deadline: challengeDeadline,
    });

    const events: RuleEvent[] = [
      {
        type: 'CARDS_PLAYED',
        play: {
          playerId,
          claimedRank,
          claimedCount: selected.length,
          at: now,
        },
        pileCount: state.pile.length + selected.length,
      },
    ];

    // 只有一名玩家时无人可质疑，直接进入下一回合
    if (eligible.length === 0) {
      return closeChallengeWindow(nextState, now, events);
    }

    events.push({
      type: 'CHALLENGE_OPENED',
      window: {
        playerId,
        claimedRank,
        claimedCount: selected.length,
        eligiblePlayerIds: eligible,
        deadline: challengeDeadline,
        serverNow: now,
      },
    });

    return { ok: true, state: nextState, events };
  });
}

/**
 * 跟牌阶段选择「不出」。
 *
 * - 起手玩家不能不出（本回合还没有宣称）；
 * - 质疑窗口里的下家也可以直接「不出」：等于认了上一手（上一手进牌堆），然后跳过自己；
 * - 自最后一手出牌以来，除了那位出牌者之外的所有人都选择不出时，
 *   牌堆里的牌进入真正的弃牌堆、不再参与本局，由最后出牌的人重新起手（新回合）。
 */
export function passTurn(state: GameState, playerId: string, now: number): GameResultOutcome {
  return wrap(() => {
    if (state.phase === 'CHALLENGE_WINDOW') {
      const nextUp = nextUpPlayerId(state);
      if (!nextUp) fail('CANNOT_PASS', '现在不能选择不出');
      if (nextUp !== playerId) fail('NOT_YOUR_TURN', '还没有轮到你');
      const locked = withVersion(state, {
        challenge: { ...state.challenge!, locked: true, eligiblePlayerIds: [] },
      });
      const closed = closeChallengeWindow(locked, now, []);
      if (!closed.ok) return closed;
      const passed = passTurn(closed.state, playerId, now);
      if (!passed.ok) return passed;
      return { ok: true, state: passed.state, events: [...closed.events, ...passed.events] };
    }
    if (state.phase !== 'PLAYER_TURN') fail('INVALID_PHASE', '当前阶段不能选择不出');
    if (state.currentPlayerId !== playerId) fail('NOT_YOUR_TURN', '还没有轮到你');
    const round = state.round;
    if (!round) fail('CANNOT_PASS', '你是本回合的起手，必须出牌');

    const passedIds = unique([...(round.passedIds ?? []), playerId]);
    const lastId = round.lastPlayerId ?? round.starterId;
    const active = state.order.filter((id) => (state.hands[id] ?? []).length > 0);
    const others = active.filter((id) => id !== lastId);
    const events: RuleEvent[] = [{ type: 'PLAYER_PASSED', playerId }];

    if (others.every((id) => passedIds.includes(id))) {
      // 所有人都不出：牌堆清进弃牌堆，最后出牌者重新起手
      const starterId = active.includes(lastId) ? lastId : nextActivePlayerId(state, playerId);
      const burnedCount = (state.burnedCount ?? 0) + state.pile.length;
      const burned = withVersion(state, {
        pile: [],
        burnedCount,
        round: null,
        lastCompletedRound: round.index,
      });
      events.push({ type: 'PILE_BURNED', count: state.pile.length, burnedCount, starterId: starterId ?? '' });
      const turn = beginTurn(burned, starterId, now);
      return { ok: true, state: turn.state, events: [...events, ...turn.events] };
    }

    const next = withVersion(state, { round: { ...round, passedIds } });
    const turn = beginTurn(next, null, now);
    return { ok: true, state: turn.state, events: [...events, ...turn.events] };
  });
}

/** 玩家放弃质疑 */
export function declineChallenge(
  state: GameState,
  playerId: string,
  now: number,
): GameResultOutcome {
  return wrap(() => {
    if (state.phase !== 'CHALLENGE_WINDOW' || !state.challenge || state.challenge.locked) {
      fail('CHALLENGE_WINDOW_CLOSED', '质疑阶段已经结束');
    }
    if (state.activePlay?.playerId === playerId) {
      fail('CANNOT_CHALLENGE_SELF', '不能质疑自己');
    }
    if (!state.challenge.eligiblePlayerIds.includes(playerId)) {
      fail('ALREADY_DECLINED', '你已经放弃本次质疑');
    }

    const eligible = state.challenge.eligiblePlayerIds.filter((id) => id !== playerId);
    const nextState = withVersion(state, {
      challenge: { ...state.challenge, eligiblePlayerIds: eligible },
      challengeDeclinedIds: [...state.challengeDeclinedIds, playerId],
    });

    const events: RuleEvent[] = [{ type: 'CHALLENGE_DECLINED', playerId }];

    if (eligible.length === 0) {
      return closeChallengeWindow(nextState, now, events);
    }
    return { ok: true, state: nextState, events };
  });
}

/**
 * 玩家揭牌（质疑）。
 *
 * 并发安全的关键：本函数是唯一的质疑入口，且是同步原子的。
 * 服务端逐个处理到达的请求，第一个成功者把 `locked` 置为 true，
 * 之后到达的请求会在 `locked` 检查处被拒绝，因此一轮出牌绝不会被结算两次。
 */
export function applyChallenge(
  state: GameState,
  playerId: string,
  now: number,
): GameResultOutcome {
  return wrap(() => {
    // 已经开始结算（已有人揭牌）时，重复/迟到的请求给出明确提示
    if (state.phase === 'REVEAL_RESULT' || state.challenge?.locked) {
      fail('ALREADY_CHALLENGED', '已经有人揭牌了，你的质疑无效');
    }
    if (state.phase !== 'CHALLENGE_WINDOW' || !state.challenge || !state.activePlay) {
      fail('CHALLENGE_WINDOW_CLOSED', '质疑阶段已经结束');
    }
    if (now > state.challenge.deadline) {
      fail('CHALLENGE_WINDOW_CLOSED', '质疑时间已结束');
    }
    if (state.activePlay.playerId === playerId) {
      fail('CANNOT_CHALLENGE_SELF', '不能质疑自己');
    }
    if (!state.challenge.eligiblePlayerIds.includes(playerId)) {
      fail('CANNOT_CHALLENGE', '你无法再质疑本次出牌');
    }

    const locked = withVersion(state, {
      challenge: { ...state.challenge, locked: true, eligiblePlayerIds: [] },
    });

    const events: RuleEvent[] = [
      {
        type: 'CHALLENGE_MADE',
        challengerId: playerId,
        targetId: state.activePlay.playerId,
      },
    ];

    return resolvePlay(locked, playerId, now, events);
  });
}

/**
 * 本回合内无人质疑（倒计时结束或所有人都放弃）：
 * 本次出牌合法进入公共牌堆（保持背面朝上），出牌权按顺序交给下一名玩家，
 * **本回合继续**（宣称点数不变），直到有人揭牌才结束；
 * 若出牌者已打完手牌且无人质疑，则直接获胜。
 */
function closeChallengeWindow(
  state: GameState,
  now: number,
  events: RuleEvent[],
): GameResultOutcome {
  const play = state.activePlay;
  if (!play) fail('INVALID_PHASE', '没有待结算的出牌');

  const piledCards = [...state.pile, ...play.cards];
  const handsAfter = state.hands;
  const playedOut = (handsAfter[play.playerId] ?? []).length === 0;

  const passed = withVersion(state, {
    phase: 'TURN_TRANSITION',
    pile: piledCards,
    activePlay: null,
    challenge: null,
    challengeDeclinedIds: [],
    finishedPlayerIds: playedOut
      ? unique([...state.finishedPlayerIds, play.playerId])
      : state.finishedPlayerIds,
    deadline: null,
  });

  events.push({
    type: 'NO_CHALLENGE',
    playerId: play.playerId,
    pileCount: piledCards.length,
  });

  if (playedOut) {
    events.push({ type: 'PLAYER_FINISHED', playerId: play.playerId });
    return finishGame(passed, play.playerId, now, events);
  }

  const turn = beginTurn(passed, null, now);
  return { ok: true, state: turn.state, events: [...events, ...turn.events] };
}

/**
 * 揭牌结算。三种情况：
 *  A. 出牌者说谎  -> 出牌者收走牌堆，质疑者获得下一次出牌权
 *  B. 出牌者没说谎 -> 质疑者收走牌堆，出牌者获得下一次出牌权
 *  C. 特殊情况：出牌者打完最后一张且没说谎 -> 直接获胜
 */
function resolvePlay(
  state: GameState,
  challengerId: string,
  now: number,
  events: RuleEvent[],
): GameResultOutcome {
  const play = state.activePlay;
  if (!play) fail('INVALID_PHASE', '没有待结算的出牌');

  // 真话判定：每张牌都必须支持所声明的点数（大小王为万能牌，永远支持）
  const lied = play.cards.some(
    (card) => !cardSupportsClaim(card, play.claimedRank),
  );

  // 质疑失败的收牌方：说谎 -> 出牌者；没说谎 -> 质疑者
  const collectorId = lied ? play.playerId : challengerId;
  const pileToCollect = [...state.pile, ...play.cards];

  const hands = cloneHands(state.hands);
  hands[collectorId] = [...(hands[collectorId] ?? []), ...pileToCollect];
  // 手牌保持排序，便于前端展示与自动出牌
  hands[collectorId] = hands[collectorId]!.slice().sort(compareCards);
  if (!lied) {
    // 出牌者本次打出的牌已被质疑者收走，但其手牌其余部分保持不变
    hands[play.playerId] = (hands[play.playerId] ?? []).slice().sort(compareCards);
  }

  const playedOut = (hands[play.playerId] ?? []).length === 0;

  /**
   * 本回合到此结束（有人揭牌）。下一回合由谁起手：
   *  - 揭牌成功（出牌者说谎）→ 质疑者起手，并由他决定新回合的宣称点数
   *  - 揭牌失败（出牌者没说谎）→ 被质疑的出牌者起手，并由他决定
   */
  const nextRoundStarterId = lied ? challengerId : play.playerId;

  const resolution: PlayResolution = {
    playerId: play.playerId,
    claimedRank: play.claimedRank,
    claimedCount: play.claimedCount,
    revealedCards: play.cards.slice(),
    lied,
    challengerId,
    collectorId,
    collectedCount: pileToCollect.length,
    collectorHandSize: hands[collectorId]!.length,
    playedOut,
    roundIndex: state.round?.index ?? 1,
    roundStarterId: state.round?.starterId ?? play.playerId,
    nextRoundStarterId,
    at: now,
  };

  const revealedState = withVersion(state, {
    phase: 'REVEAL_RESULT',
    hands,
    pile: [],
    // 回合已结束：清空 round 并累加已结束回合数，
    // 等下一回合的起手玩家出牌时重新确立（序号 = lastCompletedRound + 1）
    round: null,
    lastCompletedRound: state.round?.index ?? state.lastCompletedRound,
    resolution,
    finishedPlayerIds: playedOut
      ? unique([...state.finishedPlayerIds, play.playerId])
      : state.finishedPlayerIds,
    deadline: now + state.revealDurationMs,
  });

  events.push({
    type: 'REVEALED',
    resolution,
    pileCount: 0,
    serverNow: now,
  });
  events.push({
    type: 'PILE_COLLECTED',
    collectorId,
    count: pileToCollect.length,
    handSize: hands[collectorId]!.length,
  });

  return { ok: true, state: revealedState, events };
}

/* -------------------------------------------------------------------------- */
/*                                回合与结束                                   */
/* -------------------------------------------------------------------------- */

/** REVEAL_RESULT 展示结束，由服务端定时器触发，决定下一回合归属。 */
export function advanceAfterReveal(
  state: GameState,
  now: number,
  events: RuleEvent[] = [],
): GameResultOutcome {
  return wrap(() => {
    if (state.phase !== 'REVEAL_RESULT' || !state.resolution) {
      fail('INVALID_PHASE', '当前没有待推进的揭牌结果');
    }
    const resolution = state.resolution;

    // 出牌者打完最后一张牌且被证实没说谎 -> 立即获胜
    if (resolution.playedOut && !resolution.lied) {
      const finished = withVersion(state, {
        phase: 'TURN_TRANSITION',
        activePlay: null,
        challenge: null,
        challengeDeclinedIds: [],
        deadline: null,
      });
      events.push({ type: 'PLAYER_FINISHED', playerId: resolution.playerId });
      return finishGame(finished, resolution.playerId, now, events);
    }

    // 质疑成功 -> 质疑者起手新回合；质疑失败 -> 原出牌者起手新回合
    const nextPlayerId = resolution.nextRoundStarterId;

    const next = withVersion(state, {
      phase: 'TURN_TRANSITION',
      activePlay: null,
      challenge: null,
      challengeDeclinedIds: [],
      resolution: null,
      deadline: null,
    });

    const turn = beginTurn(next, nextPlayerId, now);
    return { ok: true, state: turn.state, events: [...events, ...turn.events] };
  });
}

/**
 * 把出牌权交给下一名手上还有牌的玩家。
 *
 * `preferredPlayerId` 为期望的出牌者（例如质疑成功后的质疑者、
 * 无人质疑时按顺序轮到的下一位）；若该玩家已经没有手牌，
 * 或该位置无效，则按玩家顺序顺延到下一个仍有手牌的人。
 * 传 null 表示「从当前玩家之后按顺序找下一位」。
 * 本函数是全函数：任何情况下都能给出一个合法状态，绝不会让对局卡死。
 */
function beginTurn(
  state: GameState,
  preferredPlayerId: string | null,
  now: number,
): { state: GameState; events: RuleEvent[] } {
  const candidate =
    preferredPlayerId && (state.hands[preferredPlayerId] ?? []).length > 0
      ? preferredPlayerId
      : null;

  const nextPlayerId =
    candidate ?? nextActivePlayerId(state, candidate ?? state.currentPlayerId);

  const nextState = withVersion(state, {
    phase: 'PLAYER_TURN',
    currentPlayerId: nextPlayerId,
    challenge: null,
    activePlay: null,
    challengeDeclinedIds: [],
    deadline: nextPlayerId ? now + (state.turnTimeoutMs ?? TURN_TIMEOUT_MS) : null,
  });

  return {
    state: nextState,
    events: [
      {
        type: 'TURN_CHANGED',
        playerId: nextPlayerId ?? '',
        deadline: nextState.deadline,
      },
    ],
  };
}

/**
 * 质疑窗口中「可以抢先跟牌」的下家。
 * 上一手已经出完手牌时没有人能抢跟（否则等于直接认输），只能揭牌或等窗口结束。
 */
export function nextUpPlayerId(state: GameState): string | null {
  if (state.phase !== 'CHALLENGE_WINDOW' || !state.challenge || state.challenge.locked) return null;
  const play = state.activePlay;
  if (!play || (state.hands[play.playerId] ?? []).length === 0) return null;
  const next = nextActivePlayerId(state, play.playerId);
  return next && next !== play.playerId ? next : null;
}

/** 环状查找下一个手上还有牌的玩家 */
function nextActivePlayerId(state: GameState, fromPlayerId: string | null): string | null {
  if (state.order.length === 0) return null;
  const startIndex = fromPlayerId ? state.order.indexOf(fromPlayerId) : -1;
  for (let step = 1; step <= state.order.length; step += 1) {
    const index = (startIndex + step + state.order.length * 2) % state.order.length;
    const candidate = state.order[index];
    if (!candidate) continue;
    if ((state.hands[candidate] ?? []).length > 0) return candidate;
  }
  return null;
}

/**
 * 结束对局。
 *
 * 排名规则：先按剩余手牌升序，再按距离获胜者之后的出牌顺序排列。
 * 同一剩余张数不会产生并列获胜——获胜者永远只有手牌为 0 的那一位。
 */
function finishGame(
  state: GameState,
  winnerId: string,
  now: number,
  events: RuleEvent[],
): GameResultOutcome {
  const entries = state.order.map((playerId) => ({
    playerId,
    remaining: (state.hands[playerId] ?? []).length,
  }));

  const orderIndex = new Map(state.order.map((id, index) => [id, index]));
  entries.sort((a, b) => {
    if (a.playerId === winnerId) return -1;
    if (b.playerId === winnerId) return 1;
    if (a.remaining !== b.remaining) return a.remaining - b.remaining;
    return (orderIndex.get(a.playerId) ?? 0) - (orderIndex.get(b.playerId) ?? 0);
  });

  const result: GameResult = {
    winnerId,
    winnerNickname: state.nicknames[winnerId] ?? '未知玩家',
    reason: 'emptied-hand',
    entries: entries.map((entry, index) => ({
      playerId: entry.playerId,
      nickname: state.nicknames[entry.playerId] ?? '未知玩家',
      remaining: entry.remaining,
      rank: index + 1,
      isWinner: entry.playerId === winnerId,
    })),
  };

  const finalState = withVersion(state, {
    phase: 'GAME_OVER',
    result,
    currentPlayerId: null,
    challenge: null,
    activePlay: null,
    challengeDeclinedIds: [],
    deadline: null,
  });

  events.push({ type: 'GAME_OVER', result });
  return { ok: true, state: finalState, events };
}

/* -------------------------------------------------------------------------- */
/*                                  超时处理                                   */
/* -------------------------------------------------------------------------- */

/**
 * 服务端定时器到点后调用。
 *
 * - CHALLENGE_WINDOW：无人质疑（或没人及时质疑）-> 牌进牌堆，回合转移
 * - PLAYER_TURN     ：玩家超时未出牌 -> 服务端代为出一手合法牌（说真话），避免卡死
 * - REVEAL_RESULT   ：公示结束 -> 进入下一回合
 */
export function handleTimeout(
  state: GameState,
  kind: TimeoutKind,
  playerId: string,
  now: number,
): GameResultOutcome {
  return wrap(() => {
    if (kind === 'CHALLENGE_WINDOW') {
      if (state.phase !== 'CHALLENGE_WINDOW' || !state.challenge) {
        return { ok: true, state, events: [] };
      }
      // 由服务端时钟兜底：没到截止时间就什么也不做，
      // 避免定时器抖动提前关闭质疑窗口。
      if (now < state.challenge.deadline) {
        return { ok: true, state, events: [] };
      }
      if (state.challenge.locked) return { ok: true, state, events: [] };
      const locked = withVersion(state, {
        challenge: { ...state.challenge, locked: true, eligiblePlayerIds: [] },
      });
      return closeChallengeWindow(locked, now, []);
    }

    if (kind === 'PLAYER_TURN') {
      if (state.phase !== 'PLAYER_TURN' || state.currentPlayerId !== playerId) {
        return { ok: true, state, events: [] };
      }
      return autoPlay(state, playerId, now);
    }

    // REVEAL_RESULT
    if (state.phase !== 'REVEAL_RESULT') {
      return { ok: true, state, events: [] };
    }
    return advanceAfterReveal(state, now, []);
  });
}

/**
 * 自动出牌（仅在玩家超时时使用）。
 *
 * 策略：
 *  - 如果本回合已经由起手玩家定下宣称点数，就必须跟着宣称那个点数
 *    （跟牌规则不允许改口），此时优先打出一张真正支持该点数的牌；
 *    若手上既没有该点数也没有万能牌，只能打最小的一张并如实"顶"上去
 *    —— 这是超时代打无法避免的情况，会在事件里标注。
 *  - 如果本回合还没人出牌（他自己就是起手），则取手牌中最小的一张，
 *    按它的真实点数如实声明，绝不替玩家冒险撒谎。
 */
export function autoPlay(
  state: GameState,
  playerId: string,
  now: number,
): GameResultOutcome {
  const hand = sortHand(state.hands[playerId] ?? []);
  if (hand.length === 0) fail('INVALID_PHASE', '该玩家已经没有手牌');

  const roundClaim = state.round?.claim ?? null;

  let card = hand[0]!;
  let claimedRank: Rank;

  if (roundClaim) {
    // 跟牌：只能宣称本回合的点数，尽量选一张真正符合的牌（含万能牌）
    const supporting = hand.find((item) => cardSupportsClaim(item, roundClaim));
    card = supporting ?? hand[0]!;
    claimedRank = roundClaim;
  } else {
    // 起手：如实声明最小那张的真实点数（万能牌则取最小启用点数）
    claimedRank = card.rank ?? state.config.enabledRanks[0]!;
  }

  const played = playCards(state, playerId, [card.id], claimedRank, now);
  if (!played.ok) return played;

  return {
    ok: true,
    state: played.state,
    events: [{ type: 'AUTO_PLAYED', playerId }, ...played.events],
  };
}

/* -------------------------------------------------------------------------- */
/*                                信息投影                                     */
/* -------------------------------------------------------------------------- */

/**
 * 构造发给某个客户端的游戏视图。
 *
 * 这是「信息保密」的唯一出口：
 *  - 自己的手牌：完整下发
 *  - 其他玩家：只下发数量、在线状态等公开信息
 *  - 公共牌堆：只下发累计张数（含本次尚未结算的出牌，
 *    因为「宣称打出了几张」本身就是公开信息，不构成泄露）
 *  - 最近一次出牌：只下发公开声明；只有在揭牌结算后才下发真实牌面
 */
export function buildView(
  state: GameState,
  forPlayerId: string,
  now: number,
): GameView {
  const nicknameOf = new Map(Object.entries(state.nicknames));
  const online = new Set(state.onlinePlayerIds);
  const isYourTurn = state.currentPlayerId === forPlayerId;
  const activePlay = state.activePlay;
  const nextUp = nextUpPlayerId(state);
  const canChallenge =
    state.phase === 'CHALLENGE_WINDOW' &&
    !!state.challenge &&
    !state.challenge.locked &&
    activePlay?.playerId !== forPlayerId &&
    state.challenge.eligiblePlayerIds.includes(forPlayerId);

  const otherPlayers: OtherPlayerView[] = state.order
    .filter((playerId) => playerId !== forPlayerId)
    .map((playerId) => ({
      id: playerId,
      nickname: nicknameOf.get(playerId) ?? '未知玩家',
      cardCount: (state.hands[playerId] ?? []).length,
      online: online.has(playerId),
      isCurrentPlayer: state.currentPlayerId === playerId,
      hasDeclinedChallenge: state.challengeDeclinedIds.includes(playerId),
      isWinner: state.result?.winnerId === playerId,
    }));

  const lastClaim =
    activePlay && state.phase === 'CHALLENGE_WINDOW'
      ? {
          playerId: activePlay.playerId,
          rank: activePlay.claimedRank,
          count: activePlay.claimedCount,
        }
      : null;

  // 桌面可见张数 = 已沉入牌堆的张数 + 本次已打出但尚未结算的张数
  // （「宣称打出了几张」本身就是公开信息，计入可见张数不构成泄露）
  const pendingCount =
    activePlay && state.phase === 'CHALLENGE_WINDOW' ? activePlay.cards.length : 0;

  return {
    phase: state.phase,
    order: state.order,
    youId: forPlayerId,
    firstPlayerId: state.firstPlayerId ?? null,
    yourHand: sortHand(state.hands[forPlayerId] ?? []),
    canPlay: (state.phase === 'PLAYER_TURN' && isYourTurn) || nextUp === forPlayerId,
    isNextUp: nextUp === forPlayerId,
    canPass:
      !!state.round &&
      ((state.phase === 'PLAYER_TURN' && isYourTurn) || nextUp === forPlayerId),
    passedPlayerIds: state.round?.passedIds ?? [],
    roundLastPlayerId: state.round?.lastPlayerId ?? null,
    canChallenge,
    canDecline: canChallenge,
    currentPlayerId: state.currentPlayerId,
    currentPlayerNickname: state.currentPlayerId
      ? (nicknameOf.get(state.currentPlayerId) ?? null)
      : null,
    pileCount: state.pile.length + pendingCount,
    lastClaim,
    isYourTurn,
    challengeRemainingMs:
      state.phase === 'CHALLENGE_WINDOW' && state.challenge
        ? Math.max(0, state.challenge.deadline - now)
        : 0,
    turnRemainingMs:
      state.phase === 'PLAYER_TURN' && isYourTurn && state.deadline
        ? Math.max(0, state.deadline - now)
        : 0,
    currentTurnRemainingMs:
      state.phase === 'PLAYER_TURN' && state.currentPlayerId && state.deadline
        ? Math.max(0, state.deadline - now)
        : 0,
    turnTimeoutMs: state.turnTimeoutMs ?? TURN_TIMEOUT_MS,
    players: otherPlayers,
    roundClaim: state.round?.claim ?? null,
    roundStarterId: state.round?.starterId ?? null,
    roundIndex: state.round?.index ?? 0,
    roundPlayCount: state.round?.playCount ?? 0,
    nextUpPlayerId: nextUp,
    eligiblePlayerIds: state.challenge?.eligiblePlayerIds ?? [],
    declinedPlayerIds: state.challengeDeclinedIds,
    resolution: state.resolution,
    discardedCount: state.discardedCount,
    burnedCount: state.burnedCount ?? 0,
    result: state.result,
    version: state.version,
    serverNow: now,
  };
}

/* -------------------------------------------------------------------------- */
/*                                玩家中途离开                                 */
/* -------------------------------------------------------------------------- */

/**
 * 对局进行中有玩家离开（主动退出 / 断线保留期结束）。
 *
 * 处理原则：**绝不破坏剩余玩家的对局**，也绝不让牌凭空消失或卡死。
 *  - 离开者的手牌移出本局；
 *  - 若离开者刚出的牌还在质疑窗口中：这些牌按「无人质疑」沉入牌堆，
 *    回合（宣称点数）继续，由其顺时针下家接着跟牌；
 *  - 若离开者只是质疑窗口中的一名候选人：把他从候选人中移除，
 *    若因此再无人可以质疑，则按无人质疑结算；
 *  - 若轮到离开者出牌：出牌权交给顺时针下家，本回合宣称不变；
 *  - 若离开者是揭牌结果里「下一回合的起手」：改由其下家起手；
 *  - 场上只剩 1 名玩家（或只剩 1 人还有手牌）时，本局直接结束。
 */
export function removePlayer(
  state: GameState,
  playerId: string,
  now: number,
): GameResultOutcome {
  return wrap(() => {
    if (!state.order.includes(playerId) || state.phase === 'GAME_OVER') {
      return { ok: true, state, events: [] };
    }

    const oldOrder = state.order;
    const leaveIndex = oldOrder.indexOf(playerId);
    const order = oldOrder.filter((id) => id !== playerId);
    const hands = cloneHands(state.hands);
    delete hands[playerId];

    /** 离开者顺时针方向的下一位仍有手牌的玩家 */
    const successor = (() => {
      for (let step = 1; step < oldOrder.length; step += 1) {
        const candidate = oldOrder[(leaveIndex + step) % oldOrder.length]!;
        if (candidate !== playerId && (hands[candidate] ?? []).length > 0) return candidate;
      }
      return null;
    })();

    const events: RuleEvent[] = [
      { type: 'PLAYER_LEFT', playerId, nickname: state.nicknames[playerId] ?? '玩家' },
    ];

    let next = withVersion(state, {
      order,
      hands,
      onlinePlayerIds: state.onlinePlayerIds.filter((id) => id !== playerId),
      finishedPlayerIds: state.finishedPlayerIds.filter((id) => id !== playerId),
      challengeDeclinedIds: state.challengeDeclinedIds.filter((id) => id !== playerId),
      firstPlayerId: state.firstPlayerId === playerId ? null : state.firstPlayerId,
    });

    // 人数不足：直接结束（手牌最少者获胜；同张数按座位顺序）
    const holding = order.filter((id) => (hands[id] ?? []).length > 0);
    if (order.length < 2 || holding.length === 0) {
      const ranked = [...order].sort((a, b) => {
        const diff = (hands[a] ?? []).length - (hands[b] ?? []).length;
        return diff !== 0 ? diff : order.indexOf(a) - order.indexOf(b);
      });
      const winner = ranked[0];
      if (!winner) {
        // 已经没有任何玩家：返回一个结束态，由上层回收房间
        return {
          ok: true,
          state: withVersion(next, {
            phase: 'GAME_OVER',
            currentPlayerId: null,
            activePlay: null,
            challenge: null,
            deadline: null,
          }),
          events,
        };
      }
      return finishGame(
        withVersion(next, { activePlay: null, challenge: null, resolution: null }),
        winner,
        now,
        events,
      );
    }

    switch (state.phase) {
      case 'CHALLENGE_WINDOW': {
        const play = state.activePlay;
        if (play && play.playerId === playerId) {
          // 离开者的出牌：按无人质疑沉入牌堆，回合继续，由下家跟牌
          next = withVersion(next, {
            phase: 'TURN_TRANSITION',
            pile: [...state.pile, ...play.cards],
            activePlay: null,
            challenge: null,
            challengeDeclinedIds: [],
            deadline: null,
          });
          events.push({ type: 'NO_CHALLENGE', playerId, pileCount: next.pile.length });
          const turn = beginTurn(next, successor, now);
          return { ok: true, state: turn.state, events: [...events, ...turn.events] };
        }
        if (state.challenge && !state.challenge.locked) {
          const eligible = state.challenge.eligiblePlayerIds.filter((id) => id !== playerId);
          next = withVersion(next, { challenge: { ...state.challenge, eligiblePlayerIds: eligible } });
          if (eligible.length === 0) {
            const locked = withVersion(next, {
              challenge: { ...next.challenge!, locked: true, eligiblePlayerIds: [] },
            });
            return closeChallengeWindow(locked, now, events);
          }
        }
        return { ok: true, state: next, events };
      }

      case 'REVEAL_RESULT': {
        const resolution = state.resolution;
        if (resolution) {
          const patched: PlayResolution = { ...resolution };
          if (patched.nextRoundStarterId === playerId) {
            patched.nextRoundStarterId = successor ?? order[0]!;
          }
          // 离开者原本将因「打完且属实」获胜：他已离开，取消这次获胜
          if (patched.playerId === playerId && patched.playedOut) {
            patched.playedOut = false;
          }
          next = withVersion(next, { resolution: patched });
        }
        return { ok: true, state: next, events };
      }

      default: {
        if (state.currentPlayerId === playerId) {
          const turn = beginTurn(
            withVersion(next, { phase: 'TURN_TRANSITION' }),
            successor,
            now,
          );
          return { ok: true, state: turn.state, events: [...events, ...turn.events] };
        }
        return { ok: true, state: next, events };
      }
    }
  });
}

/* -------------------------------------------------------------------------- */
/*                                   查询工具                                  */
/* -------------------------------------------------------------------------- */

/** 手牌张数列表（用于排名展示） */
export function handSizes(state: GameState): PlayerHand[] {
  return state.order.map((playerId) => ({
    playerId,
    cards: state.hands[playerId] ?? [],
  }));
}

/** 该玩家当前是否可以出牌（供服务端快速判断，不做完整校验） */
export function canPlayerAct(state: GameState, playerId: string): boolean {
  return state.phase === 'PLAYER_TURN' && state.currentPlayerId === playerId;
}

function unique<T>(items: readonly T[]): T[] {
  return Array.from(new Set(items));
}

export { computeDealPlan, createSeededRng, previewDeal, shuffle, sortHand };
export type { PlayerMeta };
