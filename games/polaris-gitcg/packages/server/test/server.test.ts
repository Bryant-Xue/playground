import { afterEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { AckResponse, GitcgGameEvent, JoinRoomResult, PlayerVisibleState } from '@gitcg/shared';
import { createApp, type AppInstance } from '../src/index.js';

const apps: AppInstance[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const a of apps.splice(0)) await a.close();
});

async function boot() {
  const app = createApp({ config: { rateLimitMax: 0, maxRoomsPerIp: 0, serveClientDir: '/nonexistent' } });
  apps.push(app);
  const port = await app.listen(0, '127.0.0.1');
  return { app, url: `http://127.0.0.1:${port}` };
}

interface TestClient {
  socket: Socket;
  states: PlayerVisibleState[];
  events: GitcgGameEvent[];
  emit<T>(ev: string, payload?: unknown): Promise<AckResponse<T>>;
  lastState(): PlayerVisibleState | undefined;
}

async function openClient(url: string): Promise<TestClient> {
  const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  const c: TestClient = {
    socket,
    states: [],
    events: [],
    emit(ev, payload) {
      return new Promise((resolve) => {
        if (payload === undefined) socket.emit(ev, resolve);
        else socket.emit(ev, payload, resolve);
      });
    },
    lastState: () => c.states[c.states.length - 1],
  };
  socket.on('game:state', (p: { state: PlayerVisibleState; events: GitcgGameEvent[] }) => {
    c.states.push(p.state);
    c.events.push(...p.events);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return c;
}

async function until(fn: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('until timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('七圣召唤多人联机服务端集成测试', () => {
  it('支持健康检查、建房、加房、准备、开局、实时推进对局及断线重连恢复', async () => {
    const { url } = await boot();
    const hz = await fetch(`${url}/healthz`);
    expect(hz.status).toBe(200);
    const hzJson = (await hz.json()) as { ok: boolean; game: string; version: string };
    expect(hzJson.ok).toBe(true);
    expect(hzJson.game).toBe('gitcg');
    expect(hzJson.version).toBe('v7.1.0');

    const c0 = await openClient(url);
    const c1 = await openClient(url);

    const rCreate = await c0.emit<JoinRoomResult>('room:create', { nickname: '旅者甲', deckId: 'melt-starter' });
    expect(rCreate.ok).toBe(true);
    if (!rCreate.ok) return;
    const code = rCreate.data.room.code;

    const roomApi = await fetch(`${url}/api/room/${code}`);
    expect(roomApi.status).toBe(200);

    const rJoin = await c1.emit<JoinRoomResult>('room:join', { roomCode: code, nickname: '旅者乙', deckId: 'superconduct-starter' });
    expect(rJoin.ok).toBe(true);
    if (!rJoin.ok) return;

    expect((await c1.emit('room:ready', { ready: true })).ok).toBe(true);
    expect((await c0.emit('room:start')).ok).toBe(true);

    await until(() => Boolean(c0.lastState()?.pendingPrompt && c1.lastState()?.pendingPrompt));
    const p0 = c0.lastState()!.pendingPrompt!;
    const p1 = c1.lastState()!.pendingPrompt!;
    expect(p0.method).toBe('switchHands');
    expect(p1.method).toBe('switchHands');

    // 提交换牌，并测试同 requestId 幂等 & 过期 promptId 拒绝
    const res0 = await c0.emit<{ stateVersion: number; duplicate?: boolean }>('game:action', {
      promptId: p0.promptId,
      requestId: 'sw-0',
      submission: { method: 'switchHands', removedHandIds: [] },
    });
    expect(res0.ok).toBe(true);
    const dup0 = await c0.emit<{ stateVersion: number; duplicate?: boolean }>('game:action', {
      promptId: p0.promptId,
      requestId: 'sw-0',
      submission: { method: 'switchHands', removedHandIds: [] },
    });
    expect(dup0.ok && dup0.data.duplicate).toBe(true);

    const stale = await c0.emit('game:action', {
      promptId: p0.promptId,
      submission: { method: 'switchHands', removedHandIds: [] },
    });
    expect(stale.ok).toBe(false);

    // 断线重连：c1 断开后用 sessionToken 重连拿回同一局状态
    c1.socket.close();
    const c1Re = await openClient(url);
    const rec = await c1Re.emit<JoinRoomResult>('room:reconnect', {
      roomCode: code,
      playerId: rJoin.data.playerId,
      sessionToken: rJoin.data.sessionToken,
    });
    expect(rec.ok).toBe(true);
    if (rec.ok) {
      expect(rec.data.state?.pendingPrompt?.promptId).toBe(p1.promptId);
      expect(rec.data.state?.players[0].hands.every((h) => h.kind === 'hidden')).toBe(true);
    }

    // 投降结束对局
    expect((await c1Re.emit('game:surrender')).ok).toBe(true);
    await until(() => c0.lastState()?.winner === 0);
    expect(c0.lastState()?.winner).toBe(0);
  });
});
