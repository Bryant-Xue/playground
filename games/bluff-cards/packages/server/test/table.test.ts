/**
 * 牌桌升级相关的集成测试：
 *  - 入座顺序 = 出牌顺序（房主第 0 位），只随机决定起手
 *  - 房主退出 -> 房间立即销毁，不残留
 *  - 对局中有人离开：出过的牌不会凭空消失，回合不会卡死
 *  - 互动道具 / 快捷语广播、校验与冷却
 *  - 单地址房间上限、同名玩家自动改名
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { QUICK_PHRASES } from '@bluff-cards/shared';
import { loadConfig } from '../src/config.js';
import { createApp, type AppInstance } from '../src/index.js';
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
const clients: TestClient[] = [];

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  for (const c of clients) c.disconnect();
  await server.close();
});

async function client(nickname: string): Promise<TestClient> {
  const instance = await createTestClient(server.url, nickname);
  clients.push(instance);
  return instance;
}

async function table(count: number): Promise<TestClient[]> {
  const host = await client('庄家');
  const created = await host.createRoom({ deckCount: 1 });
  const list = [host];
  for (let index = 1; index < count; index += 1) {
    const guest = await client(`座位${index}`);
    await guest.joinRoom(created.room.code);
    list.push(guest);
  }
  await host.waitForPlayerCount(count);
  await prepareRoom(list);
  return list;
}

describe('座位与出牌顺序', () => {
  it('出牌顺序就是入座顺序，房主坐第 0 位；起手玩家随机但必定在座', async () => {
    const players = await table(4);
    await startGame(players);
    const view = players[0]!.game!;
    expect(view.order).toEqual(players.map((p) => p.playerId));
    expect(view.order[0]).toBe(players[0]!.playerId);
    expect(view.firstPlayerId).toBe(view.currentPlayerId);
    expect(view.order).toContain(view.firstPlayerId);
    expect(view.turnTimeoutMs).toBeGreaterThan(0);
    expect(view.currentTurnRemainingMs).toBeGreaterThan(0);
    const started = players[1]!.events.find((e) => e.type === 'GAME_STARTED');
    expect(started && 'firstPlayerId' in started && started.firstPlayerId).toBe(view.firstPlayerId);
  });

  it('同名玩家加入时自动追加序号', async () => {
    const host = await client('小明');
    const created = await host.createRoom();
    const twin = await client('小明');
    const joined = await twin.joinRoom(created.room.code);
    const names = joined.room.players.map((p) => p.nickname);
    expect(names).toEqual(['小明', '小明2']);
  });
});

describe('断线重连', () => {
  it('刷新页面恢复席位后，对局内重新显示为在线（不会被当成断线缩短出牌时间）', async () => {
    const players = await table(2);
    await startGame(players);
    const guest = players[1]!;
    const code = players[0]!.room!.code;
    guest.disconnect();
    await players[0]!.waitFor(
      () => players[0]!.game?.players.find((p) => p.id === guest.playerId)?.online === false,
      '显示断线',
    );
    const again = await client('重连者');
    const res = await again.tryCall('room:resume', {
      roomCode: code,
      playerId: guest.playerId,
      sessionToken: guest.sessionToken,
    });
    expect(res.ok).toBe(true);
    await players[0]!.waitFor(
      () => players[0]!.game?.players.find((p) => p.id === guest.playerId)?.online === true,
      '恢复在线',
    );
    expect(server.instance.getRoom(code)!.game!.onlinePlayerIds).toContain(guest.playerId);
  });
});

describe('房主退出即销毁房间', () => {
  it('等待中：房主点击退出，其他人收到关闭通知，服务器不再保留该房间', async () => {
    const host = await client('房主A');
    const created = await host.createRoom();
    const guest = await client('客人A');
    await guest.joinRoom(created.room.code);
    await host.leave();
    await guest.waitFor(() => guest.roomClosed, '房间关闭');
    expect(server.instance.getRoom(created.room.code)).toBeUndefined();
    // 房主自己不会再收到「房间已关闭」弹窗（他是主动离开的）
    await sleep(50);
    expect(host.roomClosed).toBe(false);
  });

  it('对局中：房主退出同样立即销毁', async () => {
    const players = await table(3);
    await startGame(players);
    const code = players[0]!.room!.code;
    await players[0]!.leave();
    await players[1]!.waitFor(() => players[1]!.roomClosed, '房间关闭');
    expect(server.instance.getRoom(code)).toBeUndefined();
  });
});

describe('对局中有玩家离开', () => {
  it('质疑窗口中离开的是出牌者：他的牌沉入牌堆，回合继续由下家跟牌', async () => {
    const players = await table(3);
    await startGame(players);
    const code = players[0]!.room!.code;
    // 让一个非房主先出牌
    const room = server.instance.getRoom(code)!;
    const guest = players[1]!;
    room.game = { ...room.game!, currentPlayerId: guest.playerId, round: null };
    server.instance.rebroadcast(code);
    await guest.waitFor(() => guest.game?.isYourTurn, '轮到客人');

    const hand = guest.game!.yourHand;
    await guest.play([hand[0]!.id, hand[1]!.id], 'A');
    await players[0]!.waitForPhase('CHALLENGE_WINDOW');
    await guest.leave();

    const host = players[0]!;
    const view = await host.waitFor(
      () => (host.game?.phase === 'PLAYER_TURN' && host.game.order.length === 2 ? host.game : null),
      '离开后继续',
    );
    expect(view.pileCount).toBe(2); // 牌没有消失
    expect(view.roundClaim).toBe('A'); // 回合宣称保留
    expect(view.currentPlayerId).toBe(players[2]!.playerId); // 顺时针下家
    expect(host.events.some((e) => e.type === 'PLAYER_LEFT')).toBe(true);
  });

  it('质疑窗口中离开的是最后一个可质疑的人：按无人质疑结算', async () => {
    const players = await table(3);
    await startGame(players);
    const code = players[0]!.room!.code;
    const room = server.instance.getRoom(code)!;
    const host = players[0]!;
    room.game = { ...room.game!, currentPlayerId: host.playerId, round: null };
    server.instance.rebroadcast(code);
    await host.waitFor(() => host.game?.isYourTurn, '轮到房主');
    await host.play([host.game!.yourHand[0]!.id], 'K');
    await players[1]!.waitForPhase('CHALLENGE_WINDOW');
    await players[1]!.decline();
    await players[2]!.leave();
    const view = await host.waitFor(
      () => (host.game?.phase === 'PLAYER_TURN' ? host.game : null),
      '结算后进入下一手',
    );
    expect(view.pileCount).toBe(1);
    expect(view.currentPlayerId).toBe(players[1]!.playerId);
  });

  it('只剩一人时对局结束', async () => {
    const players = await table(2);
    await startGame(players);
    await players[1]!.leave();
    const view = await players[0]!.waitForPhase('GAME_OVER');
    expect(view.result?.winnerId).toBe(players[0]!.playerId);
  });
});

describe('玩家互动', () => {
  it('道具对所有人广播；非法道具 / 送给自己被拒绝', async () => {
    const players = await table(3);
    const [a, b, c] = players as [TestClient, TestClient, TestClient];
    const received = new Promise<{ kind: string; fromId: string; targetId: string }>((resolve) => {
      c.socket.once('player:gift', resolve);
    });
    await a.call('player:gift', { targetId: b.playerId, kind: 'bomb' });
    const gift = await received;
    expect(gift).toMatchObject({ kind: 'bomb', fromId: a.playerId, targetId: b.playerId });
    expect((await a.tryCall('player:gift', { targetId: b.playerId, kind: 'gun' })).ok).toBe(false);
    expect((await a.tryCall('player:gift', { targetId: a.playerId, kind: 'rose' })).ok).toBe(false);
  });

  it('快捷语只接受预设下标', async () => {
    const players = await table(2);
    const [a, b] = players as [TestClient, TestClient];
    const received = new Promise<{ phrase: number; fromId: string }>((resolve) => {
      b.socket.once('player:chat', resolve);
    });
    await a.call('player:chat', { phrase: 2 });
    expect(await received).toMatchObject({ phrase: 2, fromId: a.playerId });
    expect((await a.tryCall('player:chat', { phrase: QUICK_PHRASES.length })).ok).toBe(false);
    expect((await a.tryCall('player:chat', { phrase: 'hi' })).ok).toBe(false);
  });
});

describe('电脑玩家', () => {
  it('只有房主能添加；电脑玩家自动准备、显示为电脑，可以被移出', async () => {
    const host = await client('房主B');
    const created = await host.createRoom({ deckCount: 1 });
    const guest = await client('客人B');
    await guest.joinRoom(created.room.code);
    expect((await guest.tryCall('room:addBot', { level: 'hard' })).ok).toBe(false);
    const snap = await host.call<{ players: Array<{ id: string; isBot?: boolean; botLevel?: string; isReady: boolean }> }>(
      'room:addBot',
      { level: 'hard' },
    );
    const bot = snap.players.find((p) => p.isBot)!;
    expect(bot).toMatchObject({ isBot: true, botLevel: 'hard', isReady: true });
    // 非法难度回落为普通
    const snap2 = await host.call<{ players: Array<{ isBot?: boolean; botLevel?: string }> }>('room:addBot', { level: 'god' });
    expect(snap2.players.filter((p) => p.isBot).map((p) => p.botLevel)).toEqual(['hard', 'normal']);
    await host.call('room:kick', { playerId: bot.id });
    await host.waitFor(() => host.room?.players.filter((p) => p.isBot).length === 1, '移出电脑玩家');
  });

  it('房间满 6 人后不能再加', async () => {
    const host = await client('房主C');
    await host.createRoom({ deckCount: 2 });
    for (let i = 0; i < 5; i += 1) await host.call('room:addBot', { level: 'easy' });
    const res = await host.tryCall('room:addBot', { level: 'easy' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('ROOM_FULL');
  });

  it('真人 + 3 个电脑玩家能把一整局打完，结束后电脑仍是准备状态', async () => {
    const host = await client('房主D');
    const created = await host.createRoom({ deckCount: 1 });
    for (const level of ['easy', 'normal', 'hard']) await host.call('room:addBot', { level });
    await host.waitForPlayerCount(4);
    await host.startGame();
    await host.waitFor(() => host.game, '开局');

    let busy = false;
    const deadline = Date.now() + 25_000;
    while (host.game?.phase !== 'GAME_OVER') {
      if (Date.now() > deadline) throw new Error(`对局没有结束：${host.game?.phase}`);
      const view = host.game!;
      if (!busy && view.canPlay) {
        busy = true;
        const move = botPlay(view);
        if (move) await host.tryCall('game:play', { ...move, requestId: `${view.version}` });
        busy = false;
      } else if (!busy && view.canDecline) {
        busy = true;
        await host.tryCall('game:decline');
        busy = false;
      }
      await sleep(15);
    }
    // 电脑玩家确实出过牌、揭过牌
    expect(host.events.some((e) => e.type === 'CARDS_PLAYED' && e.play.playerId !== host.playerId)).toBe(true);
    expect(host.events.some((e) => e.type === 'CHALLENGE_MADE' && e.challengerId !== host.playerId)).toBe(true);
    await host.call('game:returnToLobby');
    const room = server.instance.getRoom(created.room.code)!;
    expect([...room.players.values()].filter((p) => p.isBot).every((p) => p.isReady)).toBe(true);
    // 房主离开 -> 带着电脑玩家的房间一起销毁
    await host.leave();
    expect(server.instance.getRoom(created.room.code)).toBeUndefined();
  });
});

describe('防刷与冷却（严格配置）', () => {
  let instance: AppInstance;
  let url = '';
  const local: TestClient[] = [];

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      RATE_LIMIT_MAX: '100000',
      MAX_ROOMS_PER_IP: '2',
      SOCIAL_COOLDOWN_MS: '1000',
    });
    instance = createApp({ config, serveClient: false });
    await new Promise<void>((resolve) => instance.httpServer.listen(0, '127.0.0.1', () => resolve()));
    url = `http://127.0.0.1:${(instance.httpServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    for (const c of local) c.disconnect();
    await instance.close();
  });

  it('单个地址同时最多持有 MAX_ROOMS_PER_IP 个房间', async () => {
    for (let index = 0; index < 2; index += 1) {
      const c = await createTestClient(url, `房主${index}`);
      local.push(c);
      await c.createRoom();
    }
    const third = await createTestClient(url, '房主3');
    local.push(third);
    const res = await third.tryCall('room:create', { nickname: '房主3' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('RATE_LIMITED');

    // 关掉一个房间后名额释放
    await local[0]!.leave();
    expect((await third.tryCall('room:create', { nickname: '房主3' })).ok).toBe(true);
  });

  it('互动冷却：连续发送第二次被拒绝', async () => {
    const host = local[1]!;
    const guest = await createTestClient(url, '客人');
    local.push(guest);
    await guest.joinRoom(host.room!.code);
    expect((await host.tryCall('player:gift', { targetId: guest.playerId, kind: 'egg' })).ok).toBe(true);
    expect((await host.tryCall('player:gift', { targetId: guest.playerId, kind: 'egg' })).ok).toBe(false);
  });
});
