/**
 * 服务端集成测试：真实 HTTP + Socket.IO，多个客户端连同一个房间。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { decidePig, decideSwim, decideUno, seededRng, type PigView, type SwimView, type UnoView } from '@pt/shared';
import { createApp, type AppInstance } from '../src/index.js';
import type { ServerConfig } from '../src/config.js';

const apps: AppInstance[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const a of apps.splice(0)) await a.close();
});

async function boot(config: Partial<ServerConfig>, fetchImpl?: typeof fetch): Promise<{ app: AppInstance; url: string }> {
  const app = createApp({
    config: {
      botThinkScale: 0.01,
      disconnectGraceMs: 400,
      offlineTurnMs: 200,
      showdownMs: 30,
      rateLimitMax: 10_000,
      socialCooldownMs: 0,
      maxRoomsPerIp: 0,
      serveClientDir: '/nonexistent',
      llm: null,
      ...config,
    },
    fetchImpl,
  });
  apps.push(app);
  const port = await app.listen(0, '127.0.0.1');
  return { app, url: `http://127.0.0.1:${port}` };
}

interface Client {
  socket: Socket;
  views: unknown[];
  events: { type: string }[];
  chats: { fromId: string; text?: string }[];
  closed: string[];
  emit<T = unknown>(event: string, payload?: unknown): Promise<{ ok: boolean; data?: T; error?: { code: string; message: string } }>;
  last<V>(): V;
}

async function client(url: string): Promise<Client> {
  const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  const c: Client = {
    socket,
    views: [],
    events: [],
    chats: [],
    closed: [],
    emit(event, payload) {
      return new Promise((resolve) => {
        if (payload === undefined) socket.emit(event, resolve);
        else socket.emit(event, payload, resolve);
      });
    },
    last<V>() {
      return c.views[c.views.length - 1] as V;
    },
  };
  socket.on('game:state', (v) => c.views.push(v));
  socket.on('game:event', (e) => c.events.push(e));
  socket.on('player:chat', (m) => c.chats.push(m));
  socket.on('room:closed', (p) => c.closed.push(p.reason));
  await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
  return c;
}

const until = async (fn: () => boolean, ms = 8000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('等待超时');
    await new Promise((r) => setTimeout(r, 15));
  }
};

describe('房间流程', () => {
  it('健康检查与房间查询', async () => {
    const { url } = await boot({ game: 'swim' });
    const h = await (await fetch(`${url}/healthz`)).json();
    expect(h).toMatchObject({ ok: true, game: 'swim', rooms: 0 });
    expect((await fetch(`${url}/api/room/ABCDEF`)).status).toBe(404);
    const a = await client(url);
    const res = await a.emit<{ room: { code: string } }>('room:create', { nickname: '阿明' });
    expect(res.ok).toBe(true);
    const info = await (await fetch(`${url}/api/room/${res.data!.room.code}`)).json();
    expect(info).toMatchObject({ ok: true, playerCount: 1 });
  });

  it('昵称校验、房间不存在、人数不足都会被拒绝', async () => {
    const { url } = await boot({ game: 'pig' });
    const a = await client(url);
    expect((await a.emit('room:create', { nickname: '   ' })).ok).toBe(false);
    expect((await a.emit('room:join', { roomCode: 'ZZZZZZ', nickname: '小红' })).error?.code).toBe('ROOM_NOT_FOUND');
    await a.emit('room:create', { nickname: '阿明' });
    expect((await a.emit('room:start')).error?.code).toBe('NOT_ENOUGH_PLAYERS');
  });

  it('游泳31：每人只拿到自己的手牌', async () => {
    const { url } = await boot({ game: 'swim' });
    const a = await client(url);
    const b = await client(url);
    const created = await a.emit<{ room: { code: string } }>('room:create', { nickname: '阿明' });
    const code = created.data!.room.code;
    expect((await b.emit('room:join', { roomCode: code, nickname: '小红' })).ok).toBe(true);
    expect((await a.emit('room:start')).error?.code).toBe('NOT_READY');
    await b.emit('room:ready', { ready: true });
    expect((await a.emit('room:start')).ok).toBe(true);
    await until(() => a.views.length > 0 && b.views.length > 0);
    const va = a.last<SwimView>();
    const vb = b.last<SwimView>();
    expect(va.hand).toHaveLength(3);
    expect(vb.hand).toHaveLength(3);
    const idsA = new Set(va.hand.map((c) => c.id));
    expect(vb.hand.some((c) => idsA.has(c.id))).toBe(false);
    // b 收到的所有数据里都不含 a 的手牌（中间明牌除外）
    const middle = new Set(vb.middle.map((c) => c.id));
    const raw = JSON.stringify([b.views, b.events]);
    for (const card of va.hand) if (!middle.has(card.id)) expect(raw.includes(`"${card.id}"`)).toBe(false);
  });

  it('非法操作被拒绝且不改变状态；重复的请求只处理一次', async () => {
    const { url } = await boot({ game: 'pig' });
    const a = await client(url);
    const b = await client(url);
    const code = (await a.emit<{ room: { code: string } }>('room:create', { nickname: '阿明' })).data!.room.code;
    await b.emit('room:join', { roomCode: code, nickname: '小红' });
    await b.emit('room:ready', { ready: true });
    await a.emit('room:start');
    await until(() => a.views.length > 0);
    const v = a.last<PigView>();
    const actor = v.currentId === v.youId ? a : b;
    const other = actor === a ? b : a;
    expect((await other.emit('game:action', { action: { type: 'roll' } })).error?.code).toBe('NOT_YOUR_TURN');
    expect((await actor.emit('game:action', { action: { type: 'teleport' } })).error?.code).toBe('INVALID_ACTION');
    const before = actor.last<PigView>().version;
    const r1 = await actor.emit('game:action', { action: { type: 'roll' }, requestId: 'req-1' });
    const r2 = await actor.emit('game:action', { action: { type: 'roll' }, requestId: 'req-1' });
    expect(r1.ok && r2.ok).toBe(true);
    // 失败的请求不占用幂等键：同一个键再发一次仍然按真实情况判定（而不是直接回「成功」）
    const bad = { action: { type: 'teleport' }, requestId: 'req-2' };
    expect((await actor.emit('game:action', bad)).ok).toBe(false);
    expect((await actor.emit('game:action', bad)).ok).toBe(false);
    await until(() => actor.last<PigView>().version > before);
    expect(actor.last<PigView>().version).toBe(before + 1);
  });
});

async function playWithBots(game: 'swim' | 'pig'): Promise<void> {
  const { url } = await boot({ game });
  const a = await client(url);
  await a.emit('room:create', { nickname: '真人' });
  for (const level of ['easy', 'normal', 'hard']) expect((await a.emit('room:addBot', { level })).ok).toBe(true);
  expect((await a.emit('room:start')).ok).toBe(true);
  // 真人用「普通」打法自动操作
  let acting = false;
  const tick = setInterval(async () => {
    const v = a.last<SwimView & PigView>();
    if (!v || acting) return;
    const mine = game === 'swim' ? v.canAct : v.canRoll;
    if (!mine) return;
    acting = true;
    const action = game === 'swim' ? decideSwim(v as SwimView, 'normal', Math.random) : decidePig(v as PigView, 'normal', Math.random);
    await a.emit('game:action', { action, requestId: `${v.version}` });
    acting = false;
  }, 10);
  try {
    await until(() => a.events.some((e) => e.type === 'GAME_OVER'), 60_000);
  } finally {
    clearInterval(tick);
  }
  const over = a.events.find((e) => e.type === 'GAME_OVER') as { winnerId: string };
  expect(over.winnerId).toBeTruthy();
  // 结束后房主可以再开一局
  await until(() => a.last<{ phase: string }>().phase === 'GAME_OVER');
  expect((await a.emit('room:start')).ok).toBe(true);
}

describe('和电脑玩家打完整局', () => {
  it('游泳31：1 真人 + 新手 / 普通 / 高手', async () => playWithBots('swim'), 70_000);
  it('贪心猪：1 真人 + 新手 / 普通 / 高手', async () => playWithBots('pig'), 70_000);
});

describe('断线与离开', () => {
  it('断线后用会话令牌重连，拿回自己的手牌；错误令牌被拒', async () => {
    const { url } = await boot({ game: 'swim', disconnectGraceMs: 5000 });
    const a = await client(url);
    const created = await a.emit<{ room: { code: string }; playerId: string; sessionToken: string }>('room:create', { nickname: '阿明' });
    const { playerId, sessionToken } = created.data!;
    const code = created.data!.room.code;
    await a.emit('room:addBot', { level: 'normal' });
    await a.emit('room:start');
    await until(() => a.views.length > 0);
    const hand = a.last<SwimView>().hand.map((c) => c.id).sort();
    a.socket.close();
    const a2 = await client(url);
    expect((await a2.emit('room:resume', { roomCode: code, playerId, sessionToken: 'bad' })).error?.code).toBe('INVALID_SESSION');
    const res = await a2.emit<{ game: SwimView }>('room:resume', { roomCode: code, playerId, sessionToken });
    expect(res.ok).toBe(true);
    const v = res.data!.game;
    expect(v.hand).toHaveLength(3);
    if (v.round === 1) expect(v.hand.map((c) => c.id).sort()).toEqual(hand);
  });

  it('房主离开：房间解散，其他人收到通知', async () => {
    const { url, app } = await boot({ game: 'pig' });
    const a = await client(url);
    const b = await client(url);
    const code = (await a.emit<{ room: { code: string } }>('room:create', { nickname: '房主' })).data!.room.code;
    await b.emit('room:join', { roomCode: code, nickname: '客人' });
    await a.emit('room:leave');
    await until(() => b.closed.length > 0);
    expect(b.closed[0]).toContain('房主');
    expect(app.rooms.size).toBe(0);
  });

  it('普通玩家断线超时被移出，对局继续', async () => {
    const { url, app } = await boot({ game: 'pig', disconnectGraceMs: 200 });
    const a = await client(url);
    const b = await client(url);
    const code = (await a.emit<{ room: { code: string } }>('room:create', { nickname: '房主' })).data!.room.code;
    await b.emit('room:join', { roomCode: code, nickname: '客人' });
    await b.emit('room:ready', { ready: true });
    await a.emit('room:addBot', { level: 'normal' });
    await a.emit('room:start');
    await until(() => a.views.length > 0);
    b.socket.close();
    await until(() => a.events.some((e) => e.type === 'PLAYER_LEFT'));
    expect(app.rooms.get(code)!.players.size).toBe(2);
    expect(app.rooms.get(code)!.status).toBe('playing');
  });
});

describe('AI 大模型玩家', () => {
  it('用计算器给的候选行动，并按人设说话（模拟接口）', async () => {
    let calls = 0;
    const fakeFetch = (async (_url: string, init: { body: string }) => {
      calls += 1;
      const body = JSON.parse(init.body);
      const json = body.response_format
        ? JSON.stringify({ choice: 1, say: '这把稳了，别慌' })
        : '就这？';
      return new Response(JSON.stringify({ choices: [{ message: { content: json } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const { url } = await boot({ game: 'pig', llm: { apiKey: 'test', baseUrl: 'http://llm.test', model: 'm' } }, fakeFetch);
    const a = await client(url);
    await a.emit('room:create', { nickname: '真人' });
    const add = await a.emit('room:addBot', { level: 'ai' });
    expect(add.ok).toBe(true);
    await a.emit('room:start');
    const tick = setInterval(async () => {
      const v = a.last<PigView>();
      if (v?.canRoll) await a.emit('game:action', { action: decidePig(v, 'normal', Math.random), requestId: `${v.version}` });
    }, 20);
    try {
      await until(() => a.chats.some((m) => m.text === '这把稳了，别慌'), 20_000);
    } finally {
      clearInterval(tick);
    }
    expect(calls).toBeGreaterThan(0);
  }, 30_000);

  it('没有配置密钥时不能添加 AI 大模型玩家', async () => {
    const { url } = await boot({ game: 'swim' });
    const a = await client(url);
    await a.emit('room:create', { nickname: '真人' });
    expect((await a.emit('room:addBot', { level: 'ai' })).ok).toBe(false);
  });
});

describe('互动', () => {
  it('快捷语、吐槽、扔道具广播给全房间，非法下标被拒', async () => {
    const { url } = await boot({ game: 'swim' });
    const a = await client(url);
    const b = await client(url);
    const created = await a.emit<{ room: { code: string }; playerId: string }>('room:create', { nickname: '阿明' });
    const joined = await b.emit<{ playerId: string }>('room:join', { roomCode: created.data!.room.code, nickname: '小红' });
    const gifts: unknown[] = [];
    b.socket.on('player:gift', (g) => gifts.push(g));
    expect((await a.emit('player:chat', { phrase: 0 })).ok).toBe(true);
    expect((await a.emit('player:chat', { taunt: 0, targetId: joined.data!.playerId })).ok).toBe(true);
    expect((await a.emit('player:chat', { phrase: 999 })).ok).toBe(false);
    expect((await a.emit('player:gift', { targetId: joined.data!.playerId, kind: 'egg' })).ok).toBe(true);
    expect((await a.emit('player:gift', { targetId: joined.data!.playerId, kind: 'grenade' })).ok).toBe(false);
    await until(() => b.chats.length >= 2 && gifts.length === 1);
  });
});

describe('夜市抢铃', () => {
  it('电脑玩家会翻牌、会抢铃；真人乱拍要罚牌；客户端谎报延迟会被服务端测到的值覆盖', async () => {
    const { url, app } = await boot({ game: 'bell' });
    const a = await client(url);
    a.socket.on('net:ping', (ack: () => void) => ack());
    const code = (await a.emit<{ room: { code: string } }>('room:create', { nickname: '真人' })).data!.room.code;
    for (const level of ['easy', 'normal', 'hard']) expect((await a.emit('room:addBot', { level })).ok).toBe(true);
    expect((await a.emit('room:start')).ok).toBe(true);
    // 真人轮到就翻牌
    const tick = setInterval(async () => {
      const v = a.last<{ canFlip: boolean; version: number }>();
      if (v?.canFlip) await a.emit('game:action', { action: { type: 'flip' }, requestId: `f${v.version}` });
    }, 30);
    try {
      await until(() => a.events.some((e) => e.type === 'RING_WON' || e.type === 'RING_OPEN'), 60_000);
    } finally {
      clearInterval(tick);
    }
    expect(a.events.filter((e) => e.type === 'FLIPPED').length).toBeGreaterThan(0);
    // 真人拍一次铃：要么开判定窗口（刚好能拍），要么拍错罚牌；客户端谎报的延迟不会被采用
    const state = app.rooms.get(code)!.game as { phase: string };
    if (state.phase !== 'GAME_OVER') {
      const before = a.events.length;
      const res = await a.emit('game:action', { action: { type: 'ring', latencyMs: 99999 }, requestId: 'ring-1' });
      if (res.ok) await until(() => a.events.slice(before).some((e) => e.type === 'RING_WRONG' || e.type === 'RING_OPEN' || e.type === 'RING_WON' || e.type === 'GAME_OVER'), 5000);
      else expect(['INVALID_PHASE', 'NOT_IN_GAME']).toContain(res.error!.code);
      const win = (app.rooms.get(code)!.game as { ringWindow: { candidates: { playerId: string; effectiveAt: number }[] } | null }).ringWindow;
      // 服务端测到的本机往返延迟只有几毫秒，补偿远小于谎报的 99999
      for (const c of win?.candidates ?? []) expect(Date.now() - c.effectiveAt).toBeLessThan(5000);
    }
  }, 90_000);
});

describe('UNO 纸牌', () => {
  it('真人与电脑玩家联机打完一整局，手牌严格隔离', async () => {
    const { url } = await boot({ game: 'uno' });
    const a = await client(url);
    const created = await a.emit<{ room: { code: string } }>('room:create', { nickname: '真人' });
    expect(created.ok).toBe(true);
    for (const level of ['easy', 'normal', 'hard']) {
      expect((await a.emit('room:addBot', { level })).ok).toBe(true);
    }
    expect((await a.emit('room:start')).ok).toBe(true);
    const rng = seededRng(77);
    const tick = setInterval(async () => {
      const v = a.last<UnoView>();
      if (v?.canAct) {
        const action = decideUno(v, 'normal', rng);
        if (action) await a.emit('game:action', { action, requestId: `u${v.version}` });
      }
    }, 20);
    try {
      await until(() => a.last<UnoView>()?.phase === 'GAME_OVER', 30_000);
    } finally {
      clearInterval(tick);
    }
    const last = a.last<UnoView>();
    expect(last.phase).toBe('GAME_OVER');
    expect(last.winnerId).toBeTruthy();
    expect(last.seats.every((s) => !('hand' in s))).toBe(true);
  }, 35_000);
});
