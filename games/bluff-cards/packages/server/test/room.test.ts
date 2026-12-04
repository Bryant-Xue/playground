/**
 * 房间系统与连接生命周期集成测试。
 *
 * 覆盖：创建 / 加入 / 满员 / 准备 / 配置权限 / 房主退出销毁 / 断开重连 /
 *       刷新页面 / 被踢 / 关闭房间。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestClient,
  prepareRoom,
  sleep,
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
  for (const client of clients) client.disconnect();
  await server.close();
});

async function client(nickname: string): Promise<TestClient> {
  const instance = await createTestClient(server.url, nickname);
  clients.push(instance);
  return instance;
}

describe('房间创建与加入', () => {
  it('创建房间：生成 6 位房间码，创建者自动成为房主', async () => {
    const host = await client('房主');
    const result = await host.createRoom();

    expect(result.room.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(result.room.hostId).toBe(result.playerId);
    expect(result.room.players).toHaveLength(1);
    expect(result.room.players[0]!.isHost).toBe(true);
    expect(result.room.status).toBe('waiting');
    expect(result.sessionToken).toMatch(/^[0-9a-f]{64}$/);
    expect(result.room.invitePath).toBe(`/room/${result.room.code}`);
  });

  it('玩家 B 可以加入房间，双方都能看到 2 人名单', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);

    await host.waitForPlayerCount(2);
    await guest.waitForPlayerCount(2);

    expect(host.room!.players.map((p) => p.nickname).sort()).toEqual(['乙', '甲']);
    expect(host.room!.hostId).toBe(host.playerId);
    expect(guest.room!.hostId).toBe(host.playerId);
  });

  it('房间最多 6 人，第 7 人被拒绝', async () => {
    const host = await client('P1');
    const created = await host.createRoom();
    const others: TestClient[] = [];
    for (let index = 2; index <= 6; index += 1) {
      const member = await client(`P${index}`);
      await member.joinRoom(created.room.code);
      others.push(member);
    }
    await host.waitForPlayerCount(6);

    const seventh = await client('P7');
    const response = await seventh.tryCall('room:join', {
      roomCode: created.room.code,
      nickname: 'P7',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.error.code).toBe('ROOM_FULL');
      expect(response.error.message).toContain('最多 6 人');
    }
  });

  it('加入不存在的房间返回明确错误', async () => {
    const guest = await client('迷路的人');
    const response = await guest.tryCall('room:join', {
      roomCode: 'ZZZZZZ',
      nickname: '迷路的人',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('ROOM_NOT_FOUND');
  });

  it('房间码大小写与空格容错', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    const response = await guest.tryCall('room:join', {
      roomCode: ` ${created.room.code.toLowerCase()} `,
      nickname: '乙',
    });
    expect(response.ok).toBe(true);
  });

  it('昵称为空时被拒绝', async () => {
    const guest = await client('  ');
    const response = await guest.tryCall('room:create', { nickname: '   ' });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('INVALID_NICKNAME');
  });

  it('昵称过长会被截断而不是报错', async () => {
    const guest = await client('x');
    const data = await guest.call<{ room: { players: { nickname: string }[] } }>(
      'room:create',
      { nickname: '一二三四五六七八九十十一十二十三' },
    );
    expect(data.room.players[0]!.nickname.length).toBeLessThanOrEqual(12);
  });
});

describe('准备与开局校验', () => {
  it('人数不足 2 人时无法开始', async () => {
    const host = await client('独狼');
    await host.createRoom();
    const response = await host.tryCall('room:start');
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('NOT_ENOUGH_PLAYERS');
  });

  it('有人未准备时无法开始，并指出是谁', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    const response = await host.tryCall('room:start');
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.error.code).toBe('NOT_READY');
      expect(response.error.message).toContain('乙');
    }
  });

  it('全体准备后可以开始，所有人收到手牌', async () => {
    const host = await client('甲');
    const created = await host.createRoom({ deckCount: 1 });
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);
    await prepareRoom([host, guest]);

    await host.startGame();
    await Promise.all([host.waitFor(() => host.game), guest.waitFor(() => guest.game)]);

    expect(host.game!.yourHand).toHaveLength(27);
    expect(guest.game!.yourHand).toHaveLength(27);
    expect(host.game!.players).toHaveLength(1);
    expect(host.room!.status).toBe('playing');
  });

  it('对局进行中不能再次开始', async () => {
    const host = await client('甲');
    const created = await host.createRoom({ deckCount: 1 });
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);
    await prepareRoom([host, guest]);
    await host.startGame();
    await host.waitFor(() => host.game);

    const response = await host.tryCall('room:start');
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('GAME_ALREADY_RUNNING');
  });

  it('对局进行中新玩家无法加入', async () => {
    const host = await client('甲');
    const created = await host.createRoom({ deckCount: 1 });
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);
    await prepareRoom([host, guest]);
    await host.startGame();
    await host.waitFor(() => host.game);

    const late = await client('丙');
    const response = await late.tryCall('room:join', {
      roomCode: created.room.code,
      nickname: '丙',
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('ROOM_IN_PROGRESS');
  });

  it('非法配置无法开始游戏，并给出具体原因', async () => {
    const host = await client('甲');
    const created = await host.createRoom({
      deckCount: 1,
      enabledRanks: ['A'],
      enableSmallJoker: false,
      enableBigJoker: false,
    });
    const guests: TestClient[] = [];
    for (let index = 0; index < 5; index += 1) {
      const member = await client(`P${index + 2}`);
      await member.joinRoom(created.room.code);
      guests.push(member);
    }
    await host.waitForPlayerCount(6);
    await prepareRoom([host, ...guests]);

    const response = await host.tryCall('room:start');
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.error.code).toBe('INVALID_CONFIG');
      expect(response.error.message).toContain('不足以');
    }
  });
});

describe('房主权限', () => {
  it('只有房主可以修改配置', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    const denied = await guest.tryCall('room:config', { config: { deckCount: 5 } });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('NOT_HOST');

    const allowed = await host.updateConfig({ deckCount: 5, challengeSeconds: 15 });
    expect(allowed.config.deckCount).toBe(5);
    expect(allowed.config.challengeSeconds).toBe(15);
    await guest.waitFor(() => guest.room?.config.deckCount === 5);
  });

  it('非法配置值被收敛到合法区间', async () => {
    const host = await client('甲');
    await host.createRoom();
    const snapshot = await host.updateConfig({
      deckCount: 999,
      challengeSeconds: 9999,
      enabledRanks: ['A', 'A', 'K', '不存在'],
      dealMode: 'hacked-mode',
    } as never);
    expect(snapshot.config.deckCount).toBe(10);
    expect(snapshot.config.enabledRanks).toEqual(['A', 'K']);
    // 非法模式被丢弃，保留原值
    expect(snapshot.config.dealMode).toBe('equal-random');
    // 越界的质疑时间不会通过配置校验
    expect(snapshot.config.challengeSeconds).toBe(9999);
    expect(snapshot.preview.valid).toBe(false);
    expect(snapshot.preview.errors.join()).toContain('质疑时间');
  });

  it('配置预览会实时反馈牌库张数与每人手牌数', async () => {
    const host = await client('甲');
    await host.createRoom({ deckCount: 2 });
    const guest = await client('乙');
    await guest.joinRoom(host.roomCode);
    await host.waitForPlayerCount(2);

    const snapshot = await host.updateConfig({ deckCount: 2, dealMode: 'equal-random' });
    expect(snapshot.preview.deckSize).toBe(108);
    expect(snapshot.preview.handSize).toBe(54);
    expect(snapshot.preview.leftover).toBe(0);
    expect(snapshot.preview.valid).toBe(true);
  });

  it('房主不能踢自己', async () => {
    const host = await client('甲');
    await host.createRoom();
    const response = await host.tryCall('room:kick', { playerId: host.playerId });
    expect(response.ok).toBe(false);
  });

  it('房主可以移除等待中的玩家', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    await host.call('room:kick', { playerId: guest.playerId });
    await host.waitForPlayerCount(1);
    await guest.waitFor(() => guest.kicked, '被踢通知');
    expect(guest.kicked).toBe(true);
  });

  it('房主可以关闭房间，所有人收到通知', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    await host.call('room:close');
    await guest.waitFor(() => guest.roomClosed, '房间关闭通知');
    expect(guest.roomClosed).toBe(true);
    expect(server.instance.getRoom(created.room.code)).toBeUndefined();
  });

  it('互动只接受有效目标与表情，并广播给全房间', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    const received = new Promise<{ fromId: string; targetId: string; kind: string }>((resolve) => {
      guest.socket.once('player:gift', resolve);
    });
    await host.call('player:gift', { targetId: guest.playerId, kind: 'rose' });
    await expect(received).resolves.toMatchObject({
      fromId: host.playerId,
      targetId: guest.playerId,
      kind: 'rose',
    });
    expect((await host.tryCall('player:gift', { targetId: guest.playerId, kind: 'invalid' })).ok).toBe(false);
    expect((await host.tryCall('player:gift', { targetId: host.playerId, kind: 'egg' })).ok).toBe(false);
  });

  it('同一连接不能同时占据多个房间席位', async () => {
    const first = await client('甲');
    const one = await first.createRoom();
    const second = await client('乙');
    const two = await second.createRoom();
    expect((await first.tryCall('room:join', { roomCode: two.room.code, nickname: '甲' })).ok).toBe(false);
    expect((await first.tryCall('room:resume', {
      roomCode: two.room.code,
      playerId: second.playerId,
      sessionToken: second.sessionToken,
    })).ok).toBe(false);
    expect(server.instance.getRoom(one.room.code)?.players.size).toBe(1);
    expect(server.instance.getRoom(two.room.code)?.players.size).toBe(1);
  });

  it('房主离开后自动销毁房间并通知其他玩家', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    await host.leave();
    await guest.waitFor(() => guest.roomClosed, '房间关闭通知');
    expect(server.instance.getRoom(created.room.code)).toBeUndefined();
    expect((await guest.tryCall('room:resume', {
      roomCode: created.room.code,
      playerId: guest.playerId,
      sessionToken: guest.sessionToken,
    })).ok).toBe(false);
  });
});

describe('断线重连与刷新页面', () => {
  it('断线后玩家被标记为离线，重连后恢复原来的手牌', async () => {
    const host = await client('甲');
    const created = await host.createRoom({ deckCount: 1 });
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);
    await prepareRoom([host, guest]);
    await host.startGame();
    await Promise.all([host.waitFor(() => host.game), guest.waitFor(() => guest.game)]);

    const handBefore = guest.game!.yourHand.map((card) => card.id).sort();
    const sessionToken = guest.sessionToken;
    const playerId = guest.playerId;

    // 模拟网络中断
    guest.disconnect();
    await host.waitFor(
      () => host.room?.players.find((p) => p.id === playerId)?.status === 'offline',
      '对手显示为离线',
    );

    // 断线期间对局状态不受影响
    expect(host.room!.status).toBe('playing');
    expect(host.game!.players.find((p) => p.id === playerId)?.online).toBe(false);

    // 重连
    const reconnected = await createTestClient(server.url, '乙');
    clients.push(reconnected);
    reconnected.playerId = playerId;
    reconnected.sessionToken = sessionToken;
    reconnected.roomCode = created.room.code;
    const result = await reconnected.resume();

    expect(result.playerId).toBe(playerId);
    expect(result.game).not.toBeNull();
    expect(result.game!.yourHand.map((card) => card.id).sort()).toEqual(handBefore);

    await host.waitFor(
      () => host.room?.players.find((p) => p.id === playerId)?.status === 'online',
      '对手恢复在线',
    );
  });

  it('刷新页面（新连接 + resume）后仍是同一个席位，不会重复加入', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    const playerId = guest.playerId;
    const token = guest.sessionToken;

    // 模拟刷新：旧连接断开，新连接用同一会话恢复
    guest.disconnect();
    const refreshed = await createTestClient(server.url, '乙');
    clients.push(refreshed);
    refreshed.playerId = playerId;
    refreshed.sessionToken = token;
    refreshed.roomCode = created.room.code;
    await refreshed.resume();

    await sleep(120);
    await refreshed.waitForPlayerCount(2);
    // 席位没有增加
    expect(refreshed.room!.players).toHaveLength(2);
    expect(refreshed.playerId).toBe(playerId);
  });

  it('同一会话开启第二个连接时，旧连接被顶掉', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const first = await client('乙');
    await first.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    const second = await createTestClient(server.url, '乙');
    clients.push(second);
    second.playerId = first.playerId;
    second.sessionToken = first.sessionToken;
    second.roomCode = created.room.code;
    await second.resume();

    await first.waitFor(() => first.errors.length > 0, '旧连接收到提示');
    expect(first.errors.some((error) => error.code === 'INVALID_SESSION')).toBe(true);
    expect(first.socket.connected).toBe(false);
    expect(second.room!.players).toHaveLength(2);
  });

  it('使用伪造的会话令牌无法恢复席位', async () => {
    const host = await client('甲');
    await host.createRoom();
    const attacker = await createTestClient(server.url, '攻击者');
    clients.push(attacker);
    attacker.roomCode = host.roomCode;
    attacker.playerId = host.playerId;
    attacker.sessionToken = 'f'.repeat(64);

    const response = await attacker.tryCall('room:resume', {
      roomCode: host.roomCode,
      playerId: host.playerId,
      sessionToken: attacker.sessionToken,
    });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('INVALID_SESSION');
  });

  it('断线保留期结束后玩家被移出房间', async () => {
    const host = await client('甲');
    const created = await host.createRoom();
    const guest = await client('乙');
    await guest.joinRoom(created.room.code);
    await host.waitForPlayerCount(2);

    guest.disconnect();
    // 测试环境的保留期被设为 400ms
    await host.waitFor(() => host.room?.players.length === 1, '断线玩家被移除', 6000);
    expect(host.room!.players.map((p) => p.nickname)).toEqual(['甲']);
  });

  it('未加入房间的玩家不能执行游戏操作', async () => {
    const stranger = await client('路人');
    const response = await stranger.tryCall('game:challenge');
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.error.code).toBe('INVALID_PHASE');

    const playResponse = await stranger.tryCall('game:play', {
      cardIds: ['d0-r5-c0'],
      claimedRank: '5',
    });
    expect(playResponse.ok).toBe(false);
  });
});
