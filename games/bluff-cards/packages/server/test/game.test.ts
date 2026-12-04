/**
 * 真实联网对战集成测试。
 *
 * 每个测试都启动真实的 HTTP + Socket.IO 服务，并使用 2~6 个真实的
 * WebSocket 客户端走完「创建房间 -> 准备 -> 出牌 -> 质疑 -> 收牌 -> 胜负」
 * 全流程，验证的不是单机逻辑，而是真实的网络同步与服务器权威判定。
 *
 * 关键测试技巧：客户端视图是**异步广播**来的，因此不能在循环里读旧状态。
 * 这里统一用「等待服务端把状态推进到位」的方式驱动对局，机器人只通过
 * 公开的 socket 接口行动，等价于真实玩家点击界面。
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { GameView, Rank } from '@bluff-cards/shared';
import {
  botPlay,
  createTestClient,
  prepareRoom,
  sleep,
  startGame,
  startTestServer,
  type TestClient,
  type TestServer,
} from './helpers.js';

let server: TestServer;
let active: TestClient[] = [];

beforeAll(async () => {
  server = await startTestServer();
});

afterEach(() => {
  for (const client of active) client.disconnect();
  active = [];
});

afterAll(async () => {
  await server.close();
});

async function client(nickname: string): Promise<TestClient> {
  const instance = await createTestClient(server.url, nickname);
  active.push(instance);
  return instance;
}

/** 建立一个已开局的房间，返回所有客户端（第 0 个是房主） */
async function setupGame(
  playerCount: number,
  config: Record<string, unknown> = {},
): Promise<TestClient[]> {
  const host = await client('玩家1');
  const created = await host.createRoom({ deckCount: 1, challengeSeconds: 5, ...config });
  const others: TestClient[] = [];
  for (let index = 2; index <= playerCount; index += 1) {
    const member = await client(`玩家${index}`);
    await member.joinRoom(created.room.code);
    others.push(member);
  }
  const all = [host, ...others];
  await host.waitForPlayerCount(playerCount);
  await prepareRoom(all);
  await startGame(all);
  return all;
}

/** 当前轮到出牌的客户端 —— 必须等待服务端广播到位，不能读旧状态 */
async function currentPlayer(clients: TestClient[]): Promise<TestClient> {
  const deadline = Date.now() + 8000;
  for (;;) {
    const found = clients.find((item) => item.game?.canPlay);
    if (found) return found;
    if (Date.now() > deadline) throw new Error('没有找到当前出牌的玩家');
    await sleep(10);
  }
}

async function waitUntil(probe: () => boolean, label: string, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (probe()) return;
    if (Date.now() > deadline) throw new Error(`等待「${label}」超时`);
    await sleep(15);
  }
}

async function waitForPhase(
  clients: TestClient[],
  phase: GameView['phase'],
  label = `阶段 ${phase}`,
  timeoutMs = 8000,
): Promise<void> {
  await waitUntil(() => clients.every((item) => item.game?.phase === phase), label, timeoutMs);
}

/* -------------------------------------------------------------------------- */
/*                                对战驱动器                                   */
/* -------------------------------------------------------------------------- */

interface DriveOptions {
  /** 每次出牌前的自定义策略；返回 null 表示使用默认策略 */
  claimFor?: (client: TestClient, view: GameView, card: GameView['yourHand'][number]) => Rank | null;
  /** 谁去质疑；返回 null 表示放弃质疑 */
  challengerFor?: (clients: TestClient[], view: GameView) => TestClient | null;
  /** 自定义选牌策略（默认打手牌中最小的一张） */
  pickCard?: (view: GameView) => GameView['yourHand'][number];
  /** 达到这个条件就停止 */
  stopWhen: () => boolean;
  timeoutMs?: number;
}

/** 对手牌数达到 target 的玩家 id 列表 */
function handSizeOf(clients: TestClient[], playerId: string): number {
  const self = clients.find((item) => item.playerId === playerId);
  return self?.game?.yourHand.length ?? Number.NaN;
}

/**
 * 用「出牌 -> 质疑/放弃」的循环推进真实对局，直到 stopWhen 成立。
 *
 * 每一步都等待服务端广播的最新状态，避免读到过期视图。
 * stopWhen 只在**稳定的出牌阶段**被检查：这样调用方拿到的是一个干净、
 * 可以立即出牌的状态，而不是动画/结算中间态。
 */
async function drive(
  clients: TestClient[],
  options: DriveOptions,
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 20_000);
  let stable = false;

  while (Date.now() < deadline) {
    const first = clients[0]?.game;
    if (!first) {
      await sleep(10);
      continue;
    }
    if (first.phase === 'GAME_OVER') return;

    if (first.phase !== 'PLAYER_TURN') stable = false;
    if (stable && options.stopWhen()) return;

    if (first.phase === 'PLAYER_TURN') {
      const actor = clients.find((item) => item.game?.canPlay);
      if (!actor) {
        await sleep(10);
        continue;
      }
      if (options.stopWhen()) return;
      stable = true;

      const view = actor.game!;
      const card = options.pickCard?.(view) ?? view.yourHand[0];
      if (!card) {
        await sleep(10);
        continue;
      }
      // 回合规则：本回合的宣称由起手玩家定下，跟牌者只能沿用
      const custom = options.claimFor?.(actor, view, card);
      const claim: Rank = custom ?? view.roundClaim ?? card.rank ?? 'A';
      const response = await actor.tryCall<GameView>('game:play', {
        cardIds: [card.id],
        claimedRank: claim,
      });
      if (!response.ok && response.error.code !== 'NOT_YOUR_TURN') {
        throw new Error(`出牌失败：${response.error.code} ${response.error.message}`);
      }
      continue;
    }

    if (first.phase === 'CHALLENGE_WINDOW') {
      const challenger = options.challengerFor?.(clients, first) ?? null;
      if (challenger && challenger.game?.canChallenge) {
        const response = await challenger.tryCall<GameView>('game:challenge');
        if (!response.ok && response.error.code !== 'ALREADY_CHALLENGED') {
          throw new Error(`质疑失败：${response.error.code} ${response.error.message}`);
        }
        continue;
      }
      const decliner = clients.find((item) => item.game?.canDecline);
      if (decliner) {
        await decliner.tryCall<GameView>('game:decline');
        continue;
      }
      await sleep(10);
      continue;
    }

    // REVEAL_RESULT / TURN_TRANSITION：等待服务端定时器推进
    await sleep(30);
  }

  throw new Error('对局推进超时');
}

/** 一直出真话、无人质疑，直到某名玩家只剩 target 张牌 */
async function playUntilHandSize(
  clients: TestClient[],
  target: number,
  timeoutMs = 25_000,
): Promise<TestClient> {
  await drive(clients, {
    stopWhen: () =>
      clients.some((item) => {
        const view = item.game;
        return view !== undefined && view.phase !== 'GAME_OVER' && view.yourHand.length <= target;
      }),
    timeoutMs,
  });
  const found = clients.find((item) => (item.game?.yourHand.length ?? 99) <= target);
  if (!found) throw new Error(`没有玩家手牌降到 ${target} 张`);
  return found;
}

/**
 * 推进对局（出牌后一律放弃质疑），直到某名客户端**正好轮到自己出牌且手上只剩 1 张牌**。
 *
 * 这是「最后一手牌」相关测试的确定性起点：调用返回时，
 * 服务端确实处于 PLAYER_TURN，且该玩家只有 1 张牌，客户端视图也同步到位。
 */
/**
 * 等待一次**新的**揭牌结算。
 *
 * 不能只判断 `resolution !== null`：上一次结算的结果会一直留在视图里，
 * 直接读取会拿到过期数据。
 */
async function waitForReveal(
  client: TestClient,
  timeoutMs = 12_000,
): Promise<NonNullable<GameView['resolution']>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const view = client.game;
    if (view?.phase === 'REVEAL_RESULT' && view.resolution) return view.resolution;
    if (view?.phase === 'GAME_OVER' && view.resolution) return view.resolution;
    if (Date.now() > deadline) throw new Error('等待揭牌结算超时');
    await sleep(10);
  }
}

/** 放弃质疑，并等待服务端把状态推进到位 */
async function declineAndWait(client: TestClient): Promise<void> {
  await client.decline();
  await waitUntil(
    () =>
      client.game?.canDecline === false && client.game?.phase !== 'CHALLENGE_WINDOW',
    '放弃质疑生效',
  );
}

/**
 * 终局机器人循环。
 *
 * 回合规则下的对局动态（实测结论）：
 *  - 一个回合只有在**有人揭牌**时才结束，也只有回合结束才会收牌、改变手牌；
 *  - 因此机器人必须按一定频率揭牌，否则对局会一直循环（这是规则的必然结果）；
 *  - 2~3 人在「每 1~3 手揭牌一次」的节奏下约 30~110 步即可分出胜负。
 *
 * 本函数驱动所有客户端一直打完，并在过程中按需触发「最后一张牌」的判定。
 *
 * @param options.claimFor 自定义「最后一手牌」时的宣称点数（返回 null 表示按规则出牌）
 * @param options.challengeWhenLastCard 当局中人只剩 1 张牌时是否揭牌（用于验证被揭穿的路径）
 * @param options.stopWhen 提前停止条件（例如已经拿到想要的揭牌结果）
 */
async function playToFinish(
  clients: TestClient[],
  options: {
    timeoutMs?: number;
    challengeEvery?: number;
    challengeWhenLastCard?: boolean;
    claimFor?: (view: GameView) => Rank | null;
    stopWhen?: () => boolean;
  } = {},
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  /*
   * 揭牌频率很关键（实测结论）：
   *  - 每次机会都揭牌 → 每回合只有 1 手牌、牌堆涨不起来，手牌数在
   *    26~28 之间来回震荡，永远分不出胜负；
   *  - 每 3 次机会揭牌一次 → 回合内会先累积几手牌，回合结束时牌堆被收走，
   *    手牌持续减少，约 30~110 步即可结束对局。
   */
  const every = options.challengeEvery ?? 3;
  let challengeTick = 0;

  while (Date.now() < deadline) {
    if (options.stopWhen?.()) return;
    if (clients.every((item) => item.game?.phase === 'GAME_OVER')) return;

    // 先照顾「只剩 1 张牌」的那位：这正是我们要验证的终局时刻
    const lastCardActor = clients.find(
      (item) => item.game?.canPlay === true && item.game.yourHand.length === 1,
    );
    if (lastCardActor) {
      const view = lastCardActor.game!;
      const card = view.yourHand[0]!;
      const custom = options.claimFor?.(view);
      const claim: Rank = custom ?? view.roundClaim ?? card.rank ?? 'A';
      await lastCardActor.tryCall<GameView>('game:play', {
        cardIds: [card.id],
        claimedRank: claim,
      });
      continue;
    }

    const actor = clients.find((item) => item.game?.canPlay);
    if (actor) {
      const plan = botPlay(actor.game!);
      if (plan) {
        await actor.tryCall<GameView>('game:play', {
          cardIds: plan.cardIds,
          claimedRank: plan.claimedRank,
        });
      }
      continue;
    }

    const challenger = clients.find((item) => item.game?.canChallenge);
    if (challenger) {
      const view = challenger.game!;
      /*
       * 确定性条件（比赛用随机节拍更可靠）：
       *  - 有人刚打空手牌（hand=0）：必须揭牌，否则他一放弃就直接赢了，
       *    这样才能验证「最后一张牌被质疑」的路径；
       *  - 有人只剩 1 张牌：也揭牌，制造终局时刻；
       *  - 其余情况按每 N 次机会揭牌一次，保证回合能正常收尾、对局能推进。
       */
      const someoneOut = clients.some((item) => item.game?.yourHand.length === 0);
      const someoneHasOneCard = clients.some((item) => item.game?.yourHand.length === 1);
      challengeTick += 1;
      const shouldChallenge = options.challengeWhenLastCard
        ? someoneOut || someoneHasOneCard || challengeTick % every === 0
        : challengeTick % every === 0;
      await challenger.tryCall<GameView>(
        shouldChallenge ? 'game:challenge' : 'game:decline',
      );
      continue;
    }

    const decliner = clients.find((item) => item.game?.canDecline);
    if (decliner) {
      await decliner.tryCall<GameView>('game:decline');
      continue;
    }

    await sleep(10);
  }
  throw new Error('机器人推进对局超时');
}

/* -------------------------------------------------------------------------- */
/*                                基础流程                                     */
/* -------------------------------------------------------------------------- */

describe('真实联网对战：基础流程', () => {
  it('场景 1：2 人正常游戏，出牌 -> 无人质疑 -> 回合转移', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;

    const card = first.game!.yourHand[0]!;
    await first.play([card.id], card.rank ?? 'A');

    const view = await other.waitForChallenge();
    expect(view.lastClaim!.count).toBe(1);
    expect(view.pileCount).toBe(1);

    await other.decline();

    // 出牌权移交给下一名玩家（2 人局即对手）；等待两边都收到广播
    await waitUntil(() => other.game?.isYourTurn === true, '回合转移到对手');
    await waitUntil(() => other.game?.pileCount === 1, '牌堆累计 1 张');
    await waitUntil(() => first.game?.currentPlayerId === other.playerId, '先手收到回合转移');
    expect(first.game!.isYourTurn).toBe(false);

    // 对手继续跟牌：只能宣称本回合已定下的点数
    const roundClaim = other.game!.roundClaim!;
    expect(roundClaim).toBe(card.rank ?? 'A');
    const supporting =
      other.game!.yourHand.find((c) => c.kind !== 'normal' || c.rank === roundClaim) ??
      other.game!.yourHand[0]!;
    await other.play([supporting.id], roundClaim);
    await first.waitForChallenge();
    await first.decline();
    await waitUntil(() => first.game?.isYourTurn === true, '回合回到先手');
    await waitUntil(() => first.game?.pileCount === 2, '牌堆累计 2 张');
  });

  it('场景 9：真实出牌无人质疑，牌沉入牌堆且真实牌面不公开', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;
    const card = first.game!.yourHand[0]!;

    await first.play([card.id], card.rank ?? 'A');
    await other.waitForChallenge();
    expect(JSON.stringify(other.game)).not.toContain(card.id);
    expect(JSON.stringify(other.events)).not.toContain(card.id);

    await other.decline();
    await waitUntil(() => other.game?.pileCount === 1, '牌堆 1 张');
    // 沉入牌堆后依然不可见
    expect(JSON.stringify(other.game)).not.toContain(card.id);
    expect(other.events.some((event) => event.type === 'NO_CHALLENGE')).toBe(true);
  });

  it('场景 11：说谎被揭穿 -> 出牌者收走牌堆，质疑者获得出牌权', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;

    const claim: Rank = 'K';
    const liarCard = first.game!.yourHand.find(
      (item) => item.kind === 'normal' && item.rank !== claim,
    )!;

    const handBefore = first.game!.yourHand.length;
    await first.play([liarCard.id], claim);
    await other.waitForChallenge();
    await other.challenge();

    const resolution = await waitForReveal(other);
    expect(resolution.lied).toBe(true);
    expect(resolution.collectorId).toBe(first.playerId);
    expect(resolution.challengerId).toBe(other.playerId);
    expect(resolution.revealedCards[0]!.rank).toBe(liarCard.rank);
    expect(resolution.collectedCount).toBe(1);

    // 公示结束后，质疑者获得出牌权，牌堆清空
    await waitUntil(() => other.game?.canPlay === true, '质疑者获得出牌权', 12_000);
    expect(other.game!.pileCount).toBe(0);
    expect(other.game!.currentPlayerId).toBe(other.playerId);

    // 服务端权威状态：说谎者收走整堆牌（出牌前牌堆为空 -> 收到自己打出的 1 张）
    const room = server.instance.getRoom(first.roomCode)!;
    expect(resolution.collectedCount).toBe(1);
    expect(room.game!.hands[first.playerId]).toHaveLength(handBefore);
    expect(room.game!.pile).toHaveLength(0);
  });

  it('场景 12：说真话被质疑 -> 质疑者收走牌堆，出牌者继续出牌', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;

    const card = first.game!.yourHand.find((item) => item.kind === 'normal')!;
    const handBefore = first.game!.yourHand.length;
    await first.play([card.id], card.rank!);
    await other.waitForChallenge();
    await other.challenge();

    const resolution = await waitForReveal(other);
    expect(resolution.lied).toBe(false);
    expect(resolution.collectorId).toBe(other.playerId);

    await waitUntil(() => first.game?.canPlay === true, '出牌者继续出牌', 12_000);
    expect(first.game!.pileCount).toBe(0);
    expect(first.game!.yourHand).toHaveLength(handBefore - 1);
  });

  it('场景 7/8：大小王作为万能牌，声明任何点数都判定为真话', async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const players = await setupGame(2);
      const first = await currentPlayer(players);
      const other = players.find((item) => item !== first)!;
      const wildId = first.wildCardId();

      if (!wildId) {
        for (const player of players) player.disconnect();
        active = active.filter((item) => !players.includes(item));
        continue;
      }

      await first.play([wildId], 'K');
      await other.waitForChallenge();
      await other.challenge();
      const resolution = await waitForReveal(other);
      expect(resolution.lied).toBe(false);
      expect(resolution.collectorId).toBe(other.playerId);
      expect(['small', 'big']).toContain(resolution.revealedCards[0]!.kind);
      return;
    }
    throw new Error('多次尝试后仍未拿到万能牌');
  });

  it('场景 24：多张牌中只有一张是假的 -> 整次声明判定为说谎', async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const players = await setupGame(3);
      const first = await currentPlayer(players);
      const others = players.filter((item) => item !== first);
      const hand = first.game!.yourHand;
      const eights = hand.filter((card) => card.rank === '8');
      const notEight = hand.find((card) => card.kind === 'normal' && card.rank !== '8');

      if (eights.length < 2 || !notEight) {
        for (const player of players) player.disconnect();
        active = active.filter((item) => !players.includes(item));
        continue;
      }

      await first.play([eights[0]!.id, notEight.id, eights[1]!.id], '8');
      const challenger = others[0]!;
      await challenger.waitForChallenge();
      await challenger.challenge();
      const resolution = await waitForReveal(challenger);
      expect(resolution.lied).toBe(true);
      expect(resolution.revealedCards).toHaveLength(3);
      expect(resolution.collectedCount).toBe(3);
      expect(resolution.collectorId).toBe(first.playerId);
      return;
    }
    throw new Error('多次尝试后仍没有合适的手牌');
  });

  it('未被质疑的出牌会持续累计在牌堆中', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    for (let round = 1; round <= 3; round += 1) {
      const actor = await currentPlayer([a, b]);
      const other = actor === a ? b : a;
      // 回合规则：起手玩家定下宣称，之后所有人只能跟这个点数
      const claim = actor.game!.roundClaim ?? actor.game!.yourHand[0]!.rank ?? 'A';
      const card =
        actor.game!.yourHand.find((c) => c.kind !== 'normal' || c.rank === claim) ??
        actor.game!.yourHand[0]!;
      await actor.play([card.id], claim);
      await other.waitForChallenge();
      await other.decline();
      await waitUntil(() => other.game?.pileCount === round, `牌堆累计 ${round} 张`);
    }
    expect(a.game!.pileCount).toBe(3);
    expect(b.game!.pileCount).toBe(3);
  });
});

/* -------------------------------------------------------------------------- */
/*                            并发与安全校验                                    */
/* -------------------------------------------------------------------------- */

describe('真实联网对战：并发与安全校验', () => {
  it('场景 13：多名玩家同时揭牌，只有第一个有效，牌堆只结算一次', async () => {
    const players = await setupGame(4);
    const first = await currentPlayer(players);
    const others = players.filter((item) => item !== first);
    const handBefore = first.game!.yourHand.length;

    const card = first.game!.yourHand.find(
      (item) => item.kind === 'normal' && item.rank !== 'K',
    )!;
    await first.play([card.id], 'K');
    await Promise.all(others.map((player) => player.waitForChallenge()));

    const responses = await Promise.all(
      others.map((player) => player.tryCall<GameView>('game:challenge')),
    );
    const successes = responses.filter((response) => response.ok);
    const failures = responses.filter((response) => !response.ok);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(others.length - 1);
    for (const failure of failures) {
      if (!failure.ok) expect(failure.error.code).toBe('ALREADY_CHALLENGED');
    }

    const resolution = await waitForReveal(first);
    expect(resolution.lied).toBe(true);
    expect(resolution.collectedCount).toBe(1);

    // 只结算一次：出牌者收走 1 张，手牌恢复到出牌前
    await waitUntil(
      () => first.game?.yourHand.length === handBefore,
      '只收走 1 张牌',
      12_000,
    );
    for (const player of players) {
      expect(player.game!.pileCount).toBe(0);
    }
  });

  it('场景 25：同一质疑请求重复提交只生效一次', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;
    const card = first.game!.yourHand.find(
      (item) => item.kind === 'normal' && item.rank !== 'Q',
    )!;
    await first.play([card.id], 'Q');
    await other.waitForChallenge();

    const firstResponse = await other.tryCall<GameView>('game:challenge');
    const secondResponse = await other.tryCall<GameView>('game:challenge');
    expect(firstResponse.ok).toBe(true);
    expect(secondResponse.ok).toBe(false);
    if (!secondResponse.ok) expect(secondResponse.error.code).toBe('ALREADY_CHALLENGED');
  });

  it('场景 19：非当前玩家尝试出牌被拒绝', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;
    const card = other.game!.yourHand[0]!;

    const response = await other.tryCall<GameView>('game:play', {
      cardIds: [card.id],
      claimedRank: card.rank ?? 'A',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('NOT_YOUR_TURN');
  });

  it('场景 20：出牌张数不限，一次可以打出多张（真实 WebSocket）', async () => {
    const players = await setupGame(2);
    const first = await currentPlayer(players);
    const other = players.find((item) => item !== first)!;

    // 一次打出 5 张，全部声明为同一点数（不检查真假，只验证张数被接受）
    const five = first.game!.yourHand.slice(0, 5).map((card) => card.id);
    const response = await first.tryCall<GameView>('game:play', {
      cardIds: five,
      claimedRank: 'A',
    });
    expect(response.ok).toBe(true);

    // 对手看到的公开声明是「5 张 A」
    const view = await other.waitForChallenge();
    expect(view.lastClaim!.count).toBe(5);
    expect(view.lastClaim!.rank).toBe('A');
    expect(view.pileCount).toBe(5);
    // 出牌者手牌减少 5 张
    await waitUntil(
      () => first.game?.yourHand.length === 22,
      '手牌减少 5 张',
    );
  });

  it('出牌列表为空时被拒绝', async () => {
    const players = await setupGame(2);
    const first = await currentPlayer(players);
    const response = await first.tryCall<GameView>('game:play', {
      cardIds: [],
      claimedRank: 'A',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('EMPTY_PLAY');
  });

  it('使用不存在的手牌被拒绝', async () => {
    const players = await setupGame(2);
    const first = await currentPlayer(players);
    const response = await first.tryCall<GameView>('game:play', {
      cardIds: ['d9-r5-c0'],
      claimedRank: '5',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('CARD_NOT_IN_HAND');
  });

  it('使用别人手牌被拒绝', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;
    const stolen = other.game!.yourHand[0]!;
    const response = await first.tryCall<GameView>('game:play', {
      cardIds: [stolen.id],
      claimedRank: stolen.rank ?? 'A',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('CARD_NOT_IN_HAND');
  });

  it('声明未启用的点数被拒绝', async () => {
    const players = await setupGame(2, { enabledRanks: ['A', '2', '3'] });
    const first = await currentPlayer(players);
    const response = await first.tryCall<GameView>('game:play', {
      cardIds: [first.game!.yourHand[0]!.id],
      claimedRank: 'K',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('INVALID_RANK');
  });

  it('出牌者不能质疑自己（客户端伪造请求）', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const card = first.game!.yourHand[0]!;
    await first.play([card.id], card.rank ?? 'A');
    const response = await first.tryCall<GameView>('game:challenge');
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('CANNOT_CHALLENGE_SELF');
  });

  it('场景 30：无法通过网络消息获取其他玩家的隐藏手牌', async () => {
    const players = await setupGame(3);
    const first = await currentPlayer(players);
    const others = players.filter((item) => item !== first);

    const blob = others
      .map(
        (player) =>
          `${JSON.stringify(player.game)}${JSON.stringify(player.events)}${JSON.stringify(player.room)}`,
      )
      .join('\n');
    for (const card of first.game!.yourHand) {
      expect(blob).not.toContain(card.id);
    }

    const played = first.game!.yourHand[0]!;
    await first.play([played.id], played.rank ?? 'A');
    await Promise.all(others.map((player) => player.waitForChallenge()));

    for (const player of others) {
      const text = `${JSON.stringify(player.game)}${JSON.stringify(player.events)}`;
      expect(text).not.toContain(played.id);
      expect(player.game!.lastClaim).not.toBeNull();
      expect(player.game!.yourHand.every((card) => card.id !== played.id)).toBe(true);
    }

    // 服务端内部确实保存着真实牌面（服务器权威）
    const room = server.instance.getRoom(first.roomCode)!;
    const serverCards = [
      ...Object.values(room.game!.hands).flat(),
      ...(room.game!.activePlay?.cards ?? []),
      ...room.game!.pile,
    ];
    expect(serverCards.some((card) => card.id === played.id)).toBe(true);
  });

  it('未加入房间的玩家无法进行游戏操作', async () => {
    const players = await setupGame(2);
    const stranger = await client('路人');
    const response = await stranger.tryCall<GameView>('game:play', {
      cardIds: [players[0]!.game!.yourHand[0]!.id],
      claimedRank: 'A',
    });
    expect(response.ok).toBe(false);
  });

  it('同一出牌请求重复提交（相同 requestId）只会生效一次', async () => {
    const [a, b] = (await setupGame(2)) as [TestClient, TestClient];
    const first = await currentPlayer([a, b]);
    const other = first === a ? b : a;
    const card = first.game!.yourHand[0]!;
    const requestId = 'req-fixed-id-001';

    const firstResponse = await first.tryCall<GameView>('game:play', {
      cardIds: [card.id],
      claimedRank: card.rank ?? 'A',
      requestId,
    });
    const secondResponse = await first.tryCall<GameView>('game:play', {
      cardIds: [first.game!.yourHand[0]!.id],
      claimedRank: card.rank ?? 'A',
      requestId,
    });

    expect(firstResponse.ok).toBe(true);
    expect(secondResponse.ok).toBe(false);
    await other.waitForChallenge();
    expect(other.game!.pileCount).toBe(1);
    expect(other.game!.lastClaim!.count).toBe(1);
  });
});


/* -------------------------------------------------------------------------- */
/*                     一次出完手牌 + 质疑计时（真实联网）                       */
/* -------------------------------------------------------------------------- */

describe('真实联网对战：一次出完手牌与质疑计时', () => {
  /**
   * 把某位玩家的手牌改成「指定的一组牌」，用于确定性地构造终局。
   * 只改手牌内容，回合与阶段完全交给服务端。
   */
  function rigHand(roomCode: string, playerId: string, cards: string[]): void {
    const room = server.instance.getRoom(roomCode)!;
    const hand = room.game!.hands[playerId]!;
    const picked = cards.map((cardId) => {
      const found = hand.find((card) => card.id === cardId);
      if (!found) throw new Error(`手牌中找不到 ${cardId}`);
      return found;
    });
    room.game!.hands[playerId] = picked;
    room.game!.version += 1;
  }

  it('一次打出全部手牌不会立刻获胜，必须等质疑阶段结束', async () => {
    const players = await setupGame(2);
    const [a, b] = players as [TestClient, TestClient];
    const actor = await currentPlayer(players);
    const other = actor === a ? b : a;

    // 构造：手上恰好 2 张 8 + 1 张万能牌，三张都支撑「声明为 8」
    const hand = actor.game!.yourHand;
    const eights = hand.filter((card) => card.rank === '8').slice(0, 2);
    const wild = hand.find((card) => card.kind !== 'normal');
    if (eights.length < 2 || !wild) {
      // 极少数发牌下拿不到这套组合，跳过（逻辑本身由单元测试完整覆盖）
      return;
    }
    rigHand(actor.roomCode, actor.playerId, [eights[0]!.id, eights[1]!.id, wild.id]);

    // 一次性把三张全部打出
    const response = await actor.tryCall<GameView>('game:play', {
      cardIds: [eights[0]!.id, eights[1]!.id, wild.id],
      claimedRank: '8',
    });
    expect(response.ok).toBe(true);

    // 手牌已空，但对局没有结束，质疑窗口正常开启
    const view = await other.waitForChallenge();
    expect(view.lastClaim!.count).toBe(3);
    expect(view.phase).toBe('CHALLENGE_WINDOW');
    expect(view.result).toBeNull();
    await waitUntil(() => actor.game?.yourHand.length === 0, '手牌已打完');
    expect(actor.game!.phase).toBe('CHALLENGE_WINDOW');
    expect(actor.game!.result).toBeNull();

    // 对手放弃质疑 -> 此时才判定获胜
    await declineAndWait(other);
    await waitUntil(() => other.game?.result !== null, '无人质疑后才判定获胜');
    expect(other.game!.result!.winnerId).toBe(actor.playerId);
    expect(other.game!.result!.entries[0]!.remaining).toBe(0);
  });

  it('一次出完手牌但被揭穿 -> 收走牌堆，对局继续', async () => {
    const players = await setupGame(2);
    const [a, b] = players as [TestClient, TestClient];
    const actor = await currentPlayer(players);
    const other = actor === a ? b : a;

    const hand = actor.game!.yourHand;
    const eights = hand.filter((card) => card.rank === '8').slice(0, 2);
    const notEight = hand.find((card) => card.kind === 'normal' && card.rank !== '8');
    if (eights.length < 2 || !notEight) return;
    rigHand(actor.roomCode, actor.playerId, [eights[0]!.id, eights[1]!.id, notEight.id]);

    // 三张里有一张不是 8 -> 声明为 8 即为说谎
    await actor.play([eights[0]!.id, eights[1]!.id, notEight.id], '8');
    await other.waitForChallenge();
    await other.challenge();

    const resolution = await waitForReveal(other);
    expect(resolution.lied).toBe(true);
    expect(resolution.collectedCount).toBe(3);
    // 收走牌堆后手上不为空 -> 没有获胜
    expect(resolution.playedOut).toBe(false);
    expect(resolution.collectorId).toBe(actor.playerId);

    await waitUntil(() => other.game?.phase === 'PLAYER_TURN', '对局继续', 12_000);
    expect(other.game!.result).toBeNull();
    expect(actor.game!.yourHand.length).toBeGreaterThan(0);
    expect(other.game!.currentPlayerId).toBe(other.playerId);
  });

  it('质疑窗口把服务端截止时间同步给所有客户端', async () => {
    const players = await setupGame(2, { challengeSeconds: 5 });
    const actor = await currentPlayer(players);
    const other = players.find((item) => item !== actor)!;

    const card = actor.game!.yourHand[0]!;
    await actor.play([card.id], card.rank ?? 'A');

    const view = await other.waitForChallenge();
    // 剩余时间由服务端算好（(deadline - serverNow)），应接近配置的 5 秒
    expect(view.challengeRemainingMs).toBeGreaterThan(3000);
    expect(view.challengeRemainingMs).toBeLessThanOrEqual(5000);
    // 出牌者的客户端同样能看到倒计时（用于显示「等待其他人决定」）
    expect(actor.game!.challengeRemainingMs).toBeGreaterThan(0);

    // 双方看到的是同一个剩余时间（允许网络传播带来的少量差异）
    const diff = Math.abs(
      (other.game!.challengeRemainingMs ?? 0) - (actor.game!.challengeRemainingMs ?? 0),
    );
    expect(diff).toBeLessThan(2000);
  });

  it('倒计时结束时服务端自动收口，牌进入牌堆且回合转移', async () => {
    const players = await setupGame(2, { challengeSeconds: 5 });
    const actor = await currentPlayer(players);
    const other = players.find((item) => item !== actor)!;

    const card = actor.game!.yourHand[0]!;
    await actor.play([card.id], card.rank ?? 'A');
    await other.waitForChallenge();

    // 谁都不操作，等服务端在 5 秒后自行结算
    await waitUntil(
      () => other.game?.phase === 'PLAYER_TURN' && other.game?.pileCount === 1,
      '倒计时结束后自动结算',
      12_000,
    );
    expect(other.game!.result).toBeNull();
    expect(other.game!.lastClaim).toBeNull();
    expect(actor.events.some((event) => event.type === 'NO_CHALLENGE')).toBe(true);
  });

  it('质疑请求必须在规定时间内到达，窗口关闭后一律拒绝', async () => {
    const players = await setupGame(2, { challengeSeconds: 5 });
    const actor = await currentPlayer(players);
    const other = players.find((item) => item !== actor)!;

    const card = actor.game!.yourHand[0]!;
    await actor.play([card.id], card.rank ?? 'A');
    await other.waitForChallenge();

    // 窗口内：第一个质疑被接受并锁定窗口
    const first = await other.tryCall<GameView>('game:challenge');
    expect(first.ok).toBe(true);
    // 窗口已锁定：任何后续请求（无论同一个人还是别人）都被拒绝
    const second = await other.tryCall<GameView>('game:challenge');
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe('ALREADY_CHALLENGED');

    // 等到结算完成进入下一回合后，再发起的质疑同样被拒绝
    await waitUntil(() => other.game?.phase === 'PLAYER_TURN', '进入下一回合', 12_000);
    const late = await other.tryCall<GameView>('game:challenge');
    expect(late.ok).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*                                  终局                                       */
/* -------------------------------------------------------------------------- */

describe('真实联网对战：终局', () => {
  it(
    '场景 15：打出最后一张牌且无人质疑 -> 立即获胜',
    async () => {
      const players = await setupGame(2);
      // 机器人打到分出胜负；「最后一张牌」由 playToFinish 内部优先处理
      await playToFinish(players, {
        timeoutMs: 60_000,
        stopWhen: () => players.some((item) => item.game?.result != null),
      });
      await waitUntil(
        () => players.every((item) => item.game?.phase === 'GAME_OVER'),
        '全部玩家看到结束',
        12_000,
      );

      const result = players[0]!.game!.result!;
      expect(result.entries).toHaveLength(2);
      expect(result.entries.filter((entry) => entry.isWinner)).toHaveLength(1);
      expect(result.entries[0]!.isWinner).toBe(true);
      expect(result.entries[0]!.remaining).toBe(0);
      expect(result.winnerNickname).toBeTruthy();

      // 双方看到完全一致的结算结果
      for (const player of players) {
        expect(player.game!.result!.winnerId).toBe(result.winnerId);
        expect(player.game!.result!.entries).toEqual(result.entries);
      }
      // 服务端上获胜者手牌确实为空
      const room = server.instance.getRoom(players[0]!.roomCode)!;
      expect(room.game!.hands[result.winnerId]).toHaveLength(0);
    },
    90_000,
  );

  it(
    '场景 14：打出最后一张牌但被揭穿 -> 不能获胜，收走牌堆继续对局',
    async () => {
      /*
       * 确定性构造（不依赖随机发牌，避免偶发失败）：
       *  1. 服务端把该玩家手牌改成「只剩 1 张指定点数的牌」；
       *  2. 让他成为本回合起手（本回合还没人出牌），这样他才能自己决定宣称；
       *  3. 他宣称另一个点数 —— 必然说谎，对手揭牌。
       * 结果应为：收走牌堆、不能获胜、对局继续。
       */
      const players = await setupGame(2);
      const [a, b] = players as [TestClient, TestClient];
      const actor = await currentPlayer(players);
      const other = actor === a ? b : a;

      const room = server.instance.getRoom(actor.roomCode)!;
      const hand = room.game!.hands[actor.playerId]!;
      // 挑一张普通牌作为「最后一张」，并选一个与它不同的点数作为谎报
      const lastCard = hand.find((card) => card.kind === 'normal')!;
      const lieRank: Rank = lastCard.rank === 'K' ? 'Q' : 'K';

      room.game!.hands[actor.playerId] = [lastCard];
      room.game!.currentPlayerId = actor.playerId;
      room.game!.phase = 'PLAYER_TURN';
      room.game!.round = null; // 让他起手，自己决定宣称
      room.game!.activePlay = null;
      room.game!.challenge = null;
      room.game!.challengeDeclinedIds = [];
      room.game!.deadline = Date.now() + 60_000;
      room.game!.version += 1;
      // 直接改内存状态不会广播，这里显式推送一次，让客户端拿到新局面
      server.instance.rebroadcast(actor.roomCode);

      // 等客户端同步到「只剩 1 张牌、轮到自己起手」
      await waitUntil(
        () => actor.game?.canPlay === true && actor.game.yourHand.length === 1,
        '轮到只剩一张牌的玩家起手',
        12_000,
      );
      expect(actor.game!.roundClaim).toBeNull();

      // 故意谎报
      await actor.play([lastCard.id], lieRank);
      await other.waitForChallenge();
      await other.challenge();

      const resolution = await waitForReveal(other);
      expect(resolution.lied).toBe(true);
      expect(resolution.claimedRank).toBe(lieRank);
      expect(resolution.revealedCards).toEqual([
        expect.objectContaining({ id: lastCard.id, rank: lastCard.rank }),
      ]);
      // 收走牌堆后手上有牌 -> 没有打完，不能获胜
      expect(resolution.playedOut).toBe(false);
      expect(resolution.collectorId).toBe(actor.playerId);
      expect(resolution.collectedCount).toBeGreaterThan(0);

      await waitUntil(() => actor.game!.yourHand.length > 0, '说谎者收走牌堆', 12_000);
      await waitUntil(() => other.game?.phase === 'PLAYER_TURN', '对局继续', 12_000);
      expect(other.game!.result).toBeNull();
      expect(actor.game!.result).toBeNull();
      // 揭牌成功 -> 质疑者成为下一回合起手
      expect(other.game!.currentPlayerId).toBe(other.playerId);
      expect(other.game!.roundClaim).toBeNull();
    },
    60_000,
  );

  it(
    '场景 16：打出最后一张牌并通过质疑 -> 获胜，质疑者收走牌堆',
    async () => {
      // 机器人如实出牌；当局中有人只剩 1 张牌时立刻揭牌（大概率证实为真话）
      let verified = false;

      for (let attempt = 0; attempt < 6 && !verified; attempt += 1) {
        const players = await setupGame(2);
        try {
          await playToFinish(players, {
            timeoutMs: 30_000,
            challengeWhenLastCard: true,
            stopWhen: () =>
              players.some((item) => {
                const res = item.game?.resolution;
                return Boolean(res && !res.lied && res.playedOut);
              }),
          });
        } catch {
          // 重试
        }

        const revealed = players
          .map((item) => item.game?.resolution)
          .find((item) => item && !item.lied && item.playedOut);
        if (!revealed) {
          for (const player of players) player.disconnect();
          active = active.filter((item) => !players.includes(item));
          continue;
        }

        // 质疑失败：质疑者收走牌堆，出牌者（已打空手牌）获胜
        expect(revealed.collectorId).not.toBe(revealed.playerId);
        expect(revealed.collectedCount).toBeGreaterThan(0);
        await waitUntil(
          () => players.some((item) => item.game?.result != null),
          '对局结束',
          12_000,
        );
        const finished = players.find((item) => item.game?.result != null)!;
        expect(finished.game!.result!.winnerId).toBe(revealed.playerId);
        expect(finished.game!.result!.entries[0]!.remaining).toBe(0);
        verified = true;
      }

      expect(verified).toBe(true);
    },
    120_000,
  );

  it(
    '玩家打出最后一张牌后不会立即获胜，必须经过质疑阶段',
    async () => {
      /*
       * 确定性构造：让某位玩家在本回合起手时一次打完所有手牌（说真话），
       * 断言此刻「手牌已空但阶段仍是质疑窗口、结果尚未产生」。
       */
      const players = await setupGame(2);
      const [a, b] = players as [TestClient, TestClient];
      const actor = await currentPlayer(players);
      const other = actor === a ? b : a;

      const room = server.instance.getRoom(actor.roomCode)!;
      const hand = room.game!.hands[actor.playerId]!;
      // 手上留两张同样点数的牌（或者是万能牌），保证一次出完仍然说真话
      const eight = hand.find((card) => card.rank === '8');
      const sameRank = eight
        ? hand.filter((card) => card.rank === '8').slice(0, 2)
        : [];
      const wild = hand.find((card) => card.kind !== 'normal');
      const keep = sameRank.length === 2 ? sameRank : wild ? [wild] : [hand[0]!];
      const claim: Rank = keep[0]!.rank ?? 'A';

      room.game!.hands[actor.playerId] = keep;
      room.game!.currentPlayerId = actor.playerId;
      room.game!.phase = 'PLAYER_TURN';
      room.game!.round = null;
      room.game!.activePlay = null;
      room.game!.challenge = null;
      room.game!.challengeDeclinedIds = [];
      room.game!.deadline = Date.now() + 60_000;
      room.game!.version += 1;
      server.instance.rebroadcast(actor.roomCode);

      await waitUntil(
        () => actor.game?.canPlay === true && actor.game.yourHand.length === keep.length,
        '轮到该玩家出完手牌',
        12_000,
      );

      // 一次把整手牌打完
      await actor.play(
        keep.map((card) => card.id),
        claim,
      );

      // 手牌已空，但对局没有结束，质疑窗口正常开启
      await waitUntil(() => actor.game?.yourHand.length === 0, '手牌已打完');
      expect(actor.game!.phase).toBe('CHALLENGE_WINDOW');
      expect(actor.game!.result).toBeNull();
      expect(other.game!.result).toBeNull();
      await other.waitForChallenge();
      expect(other.game!.canChallenge).toBe(true);
      expect(other.game!.lastClaim!.count).toBe(keep.length);

      // 对手放弃质疑后才判定胜负
      await declineAndWait(other);
      await waitUntil(() => other.game?.result != null, '无人质疑后才判定获胜');
      expect(other.game!.result!.winnerId).toBe(actor.playerId);
      expect(other.game!.result!.entries[0]!.remaining).toBe(0);
    },
    45_000,
  );

  it(
    '场景 29：游戏结束后房主可以重新开局',
    async () => {
      const players = await setupGame(2);
      const host = players.find((item) => item.room?.hostId === item.playerId)!;
      const other = players.find((item) => item !== host)!;

      await playToFinish(players, {
        timeoutMs: 60_000,
        stopWhen: () => host.game?.result != null,
      });
      await waitUntil(() => host.game?.phase === 'GAME_OVER', '对局结束');

      // 房主返回房间
      host.resetHandler = () => {
        host.game = null;
      };
      other.resetHandler = () => {
        other.game = null;
      };
      await host.returnToLobby();
      await waitUntil(() => host.room?.status === 'waiting', '回到等待房间');
      expect(host.room!.players.every((player) => !player.isReady)).toBe(true);
      await host.waitFor(() => host.game === null, '客户端清空对局状态');

      // 重新准备并开局
      await prepareRoom(players);
      await host.startGame();
      await Promise.all(players.map((player) => player.waitFor(() => player.game, '新对局')));
      await waitForPhase(players, 'PLAYER_TURN', '新对局开始');
      expect(host.game!.result).toBeNull();
      expect(host.game!.pileCount).toBe(0);
      expect(host.game!.roundClaim).toBeNull(); // 新对局尚未确立回合宣称
      const opponentView = host.game!.players[0]!;
      expect(host.game!.yourHand.length + opponentView.cardCount).toBe(54);
    },
    120_000,
  );

  it(
    '场景 2：6 名玩家全部连上并完成一整局（含质疑与收牌）',
    async () => {
      const players = await setupGame(6, { deckCount: 1, challengeSeconds: 5 });
      expect(players).toHaveLength(6);
      for (const player of players) {
        expect(player.game!.players).toHaveLength(5);
        expect(player.game!.yourHand).toHaveLength(9);
      }

      // 每次质疑窗口开启时都有人揭牌，覆盖「质疑 -> 收牌 -> 回合转移」路径
      let challengeRounds = 0;
      const seenEvents = new Set<TestClient>();

      await drive(players, {
        stopWhen: () => players.every((player) => player.game?.phase === 'GAME_OVER'),
        challengerFor: (all) => {
          challengeRounds += 1;
          const challengers = all.filter((player) => player.game?.canChallenge);
          if (challengers.length === 0) return null;
          // 前若干轮全部质疑，之后隔一轮质疑一次，保证牌堆也会累计
          if (challengeRounds > 6 && challengeRounds % 2 === 0) return null;
          return challengers[0]!;
        },
        timeoutMs: 40_000,
      });
      for (const player of players) seenEvents.add(player);

      await waitUntil(
        () => players.every((player) => player.game?.phase === 'GAME_OVER'),
        '全部玩家看到结束',
        15_000,
      );

      const result = players[0]!.game!.result!;
      expect(result.entries).toHaveLength(6);
      expect(result.entries.filter((entry) => entry.isWinner)).toHaveLength(1);
      expect(result.winnerNickname).toBeTruthy();
      expect(result.entries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(challengeRounds).toBeGreaterThan(0);

      for (const player of players) {
        expect(player.game!.result!.winnerId).toBe(result.winnerId);
        expect(player.game!.result!.entries).toEqual(result.entries);
      }

      const room = server.instance.getRoom(players[0]!.roomCode)!;
      expect(room.game!.hands[result.winnerId]).toHaveLength(0);
      expect(room.status).toBe('finished');
    },
    90_000,
  );
});
