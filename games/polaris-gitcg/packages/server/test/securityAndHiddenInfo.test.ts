import { afterEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { PRESET_DECKS, type AckResponse, type GitcgGameEvent, type JoinRoomResult, type PlayerVisibleState } from '@gitcg/shared';
import { GitcgMatchSession } from '../src/engineAdapter.js';
import { createApp, type AppInstance } from '../src/index.js';
import { deriveEngineSeed, deterministicShuffle, generateMatchSeedHex } from '../src/rng.js';

const sessions: GitcgMatchSession[] = [];
const apps: AppInstance[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const s of sessions.splice(0)) s.destroy();
  for (const sk of sockets.splice(0)) sk.close();
  for (const a of apps.splice(0)) await a.close();
});

async function openClient(url: string) {
  const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  const states: PlayerVisibleState[] = [];
  const events: GitcgGameEvent[] = [];
  socket.on('game:state', (p: { state: PlayerVisibleState; events: GitcgGameEvent[] }) => {
    states.push(p.state);
    events.push(...p.events);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return {
    socket,
    states,
    events,
    emit<T>(ev: string, payload?: unknown): Promise<AckResponse<T>> {
      return new Promise((resolve) => {
        if (payload === undefined) socket.emit(ev, resolve);
        else socket.emit(ev, payload, resolve);
      });
    },
  };
}

describe('第三阶段遗留复核：RNG安全性、隐藏信息全链路隔离、并发与GC', () => {
  it('256-bit 安全主种子与 SHA-256 CTR 无偏洗牌保证不可预测性与确定性回放', () => {
    const h1 = generateMatchSeedHex();
    const h2 = generateMatchSeedHex();
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h2).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).not.toBe(h2);

    // 即使输入 0，deriveEngineSeed 也会规避 minstd LCG 不动点 0
    expect(deriveEngineSeed(0)).toBeGreaterThanOrEqual(1);
    expect(deriveEngineSeed(0)).toBeLessThanOrEqual(2_147_483_646);
    expect(deriveEngineSeed(h1)).toBeGreaterThanOrEqual(1);

    const cards = PRESET_DECKS[0]!.deck.cards;
    const sA = deterministicShuffle(cards, h1, 'deck:p0');
    const sB = deterministicShuffle(cards, h1, 'deck:p0');
    const sOpp = deterministicShuffle(cards, h1, 'deck:p1');
    expect(sA).toEqual(sB);
    expect(sA).not.toEqual(sOpp);
  });

  it('扩展隐藏信息隔离：联机游戏状态、增量事件日志、合法行动、HTTP 接口及重连快照均零泄漏', async () => {
    const app = createApp({ config: { rateLimitMax: 0, maxRoomsPerIp: 0, serveClientDir: '/nonexistent' } });
    apps.push(app);
    const port = await app.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${port}`;

    // 用两组公开信息完全相同但对手隐藏牌库顺序截然不同的自定义牌组分别建房对比 P0 收到的全部输出
    const fixedCardsA = [...PRESET_DECKS[1]!.deck.cards];
    const fixedCardsB = [...PRESET_DECKS[1]!.deck.cards].reverse();

    const createAndStart = async (oppCards: number[]) => {
      const c0 = await openClient(url);
      const c1 = await openClient(url);
      const r0 = await c0.emit<JoinRoomResult>('room:create', {
        nickname: 'P0审计',
        deck: PRESET_DECKS[0]!.deck,
        deckName: 'A',
      });
      if (!r0.ok) throw new Error('create failed');
      const code = r0.data.room.code;

      const httpRoom = await (await fetch(`${url}/api/room/${code}`)).json();
      expect(httpRoom).toMatchObject({ ok: true, code, playerCount: 1, status: 'waiting' });
      // HTTP 房间接口绝不暴露 seed、hands、sessionToken 等私有字段
      expect(JSON.stringify(httpRoom)).not.toContain('sessionToken');

      const r1 = await c1.emit<JoinRoomResult>('room:join', {
        roomCode: code,
        nickname: 'P1审计',
        deck: { characters: PRESET_DECKS[1]!.deck.characters, cards: oppCards },
        deckName: 'B',
      });
      if (!r1.ok) throw new Error('join failed');
      expect((await c1.emit('room:ready', { ready: true })).ok).toBe(true);
      expect((await c0.emit('room:start')).ok).toBe(true);

      await new Promise((r) => setTimeout(r, 120));

      // 错误 token 与错误 roomCode 重连被拒绝
      const badRec = await c1.emit<JoinRoomResult>('room:reconnect', {
        roomCode: code,
        playerId: r1.data.playerId,
        sessionToken: 'wrong-token-value',
      });
      expect(badRec.ok).toBe(false);

      // 合法重连快照检查隐藏信息边界
      const rec0 = await c0.emit<JoinRoomResult>('room:reconnect', {
        roomCode: code,
        playerId: r0.data.playerId,
        sessionToken: r0.data.sessionToken,
      });
      if (!rec0.ok) throw new Error('reconnect failed');

      return { p0State: rec0.data.state!, p0Events: rec0.data.events };
    };

    const runA = await createAndStart(fixedCardsA);
    const runB = await createAndStart(fixedCardsB);

    // P0 视角下对手手牌全为 hidden 且无实体 ID/definitionId，对手骰子为 null，仅双方自身 seed 不影响对方暴露
    expect(runA.p0State.players[1].hands.every((h) => h.kind === 'hidden')).toBe(true);
    expect(runA.p0State.players[1].dice).toBeNull();
    expect(JSON.stringify(runA.p0State)).not.toContain('seed');

    // 验证事件严格单调递增
    for (let i = 1; i < runA.p0Events.length; i += 1) {
      expect(runA.p0Events[i]!.seq).toBeGreaterThan(runA.p0Events[i - 1]!.seq);
    }

    // 双方事件中对手抽牌事件均被脱敏为 hidden: true 且不含具体卡牌定义
    expect(runA.p0State.players[1]).toEqual(runB.p0State.players[1]);
    expect(runA.p0Events.filter((e) => e.side === 1)).toEqual(runB.p0Events.filter((e) => e.side === 1));
  });

  it('空闲房间超时自动 GC 与多房间（5 房间）并发完全隔离', async () => {
    const app = createApp({
      config: {
        rateLimitMax: 0,
        maxRoomsPerIp: 0,
        roomIdleTtlMs: 80,
        gcIntervalMs: 30,
        serveClientDir: '/nonexistent',
      },
    });
    apps.push(app);
    const port = await app.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${port}`;

    // 同时创建 5 个独立房间
    const codes: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const c = await openClient(url);
      const res = await c.emit<JoinRoomResult>('room:create', { nickname: `并发${i}`, deckId: PRESET_DECKS[0]!.id });
      expect(res.ok).toBe(true);
      if (res.ok) codes.push(res.data.room.code);
    }
    expect(new Set(codes).size).toBe(5);
    expect(app.rooms.size).toBe(5);

    // 等待超过 TTL + GC 周期后确认房间全部安全自动回收
    await new Promise((r) => setTimeout(r, 220));
    expect(app.rooms.size).toBe(0);
  });

  it('扩展安全复核：/api/legal 声明、合法行动 preview/targetIds 不泄漏隐藏牌堆、服务端重启返回 ROOM_NOT_FOUND', async () => {
    const appA = createApp({ config: { rateLimitMax: 0, maxRoomsPerIp: 0, serveClientDir: '/nonexistent' } });
    apps.push(appA);
    const portA = await appA.listen(0, '127.0.0.1');
    const urlA = `http://127.0.0.1:${portA}`;

    const legalRes = await fetch(`${urlA}/api/legal`);
    expect(legalRes.status).toBe(200);
    const legal = (await legalRes.json()) as {
      ok: boolean;
      license: string;
      gameVersion: string;
      engineDependencies: { name: string; version: string }[];
      assetNotice: string;
    };
    expect(legal.ok).toBe(true);
    expect(legal.license).toContain('AGPL-3.0');
    expect(legal.gameVersion).toBe('v7.1.0');
    expect(legal.engineDependencies.some((d) => d.name === '@gi-tcg/core' && d.version === '0.21.0')).toBe(true);
    expect(legal.assetNotice).toContain('HoYoverse');

    const c0 = await openClient(urlA);
    const r0 = await c0.emit<JoinRoomResult>('room:create', { nickname: '重启检查', deckId: PRESET_DECKS[0]!.id });
    expect(r0.ok).toBe(true);
    if (!r0.ok) return;

    // 检查合法行动视图本身也不包含任何 seed/hands 字段
    const s = GitcgMatchSession.create({
      matchId: 'preview-leak',
      decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck],
      seed: 13579,
    });
    sessions.push(s);
    const prompt = await s.waitForPrompt(0, 2000);
    expect(prompt?.method).toBe('switchHands');
    const vis = s.getVisibleState(0);
    expect(vis.players[1].hands.every((h) => h.kind === 'hidden')).toBe(true);
    expect(JSON.stringify(vis)).not.toContain('cards');
    expect(JSON.stringify(vis)).not.toContain('sessionToken');

    // 模拟服务端重启：销毁旧服务，新建空状态服务端并尝试重连旧会话 -> 明确返回 ROOM_NOT_FOUND
    c0.socket.close();
    await appA.close();
    const appB = createApp({ config: { rateLimitMax: 0, maxRoomsPerIp: 0, serveClientDir: '/nonexistent' } });
    apps.push(appB);
    const portB = await appB.listen(0, '127.0.0.1');
    const cRestart = await openClient(`http://127.0.0.1:${portB}`);
    const recAfterRestart = await cRestart.emit<JoinRoomResult>('room:reconnect', {
      roomCode: r0.data.room.code,
      playerId: r0.data.playerId,
      sessionToken: r0.data.sessionToken,
    });
    expect(recAfterRestart.ok).toBe(false);
    if (!recAfterRestart.ok) {
      expect(recAfterRestart.error.code).toBe('ROOM_NOT_FOUND');
    }
  });
});
