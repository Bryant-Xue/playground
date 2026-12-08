#!/usr/bin/env node
/**
 * 20 并发房间（40 在线玩家）与长连接压力/内存/延迟基准脚本：
 *  - 启动真实服务端实例（带 gc 友好清理统计）
 *  - 记录空载、20 房间全开局激战峰值、全部销毁后稳态（可选 --expose-gc）RSS 与 HeapUsed
 *  - 输出 p50/p95 HTTP API 延迟与房间吞吐写入 docs/perf-stats.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { PRESET_DECKS } from '@gitcg/shared';
import { createApp } from '../packages/server/src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs/perf-stats.json');

function mb(bytes) {
  return Number((bytes / 1024 / 1024).toFixed(2));
}

function snapMem() {
  const m = process.memoryUsage();
  return { rssMb: mb(m.rss), heapUsedMb: mb(m.heapUsed), heapTotalMb: mb(m.heapTotal) };
}

function connectSocket(url) {
  const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  let latestState = null;
  socket.on('game:state', (p) => {
    latestState = p.state;
  });
  const ready = new Promise((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return {
    socket,
    ready,
    getState: () => latestState,
    emit(ev, payload) {
      return new Promise((resolve) => {
        if (payload === undefined) socket.emit(ev, resolve);
        else socket.emit(ev, payload, resolve);
      });
    },
  };
}

async function sampleHttpLatencies(baseUrl, count = 40) {
  const healthMs = [];
  const catalogMs = [];
  for (let i = 0; i < count; i += 1) {
    const t0 = performance.now();
    await fetch(`${baseUrl}/healthz`).then((r) => r.text());
    healthMs.push(performance.now() - t0);

    const t1 = performance.now();
    await fetch(`${baseUrl}/api/catalog`).then((r) => r.text());
    catalogMs.push(performance.now() - t1);
  }
  healthMs.sort((a, b) => a - b);
  catalogMs.sort((a, b) => a - b);
  const pct = (arr, q) => Number((arr[Math.min(arr.length - 1, Math.floor(arr.length * q))] ?? 0).toFixed(2));
  return {
    healthzP50Ms: pct(healthMs, 0.5),
    healthzP95Ms: pct(healthMs, 0.95),
    catalogP50Ms: pct(catalogMs, 0.5),
    catalogP95Ms: pct(catalogMs, 0.95),
  };
}

const app = createApp({
  config: {
    rateLimitMax: 0,
    maxRoomsPerIp: 0,
    serveClientDir: path.join(ROOT, 'packages/client/dist'),
  },
});

const port = await app.listen(0, '127.0.0.1');
const baseUrl = `http://127.0.0.1:${port}`;
const memIdle = snapMem();

const roomCount = 20;
const socketsToClose = [];
const tBenchStart = performance.now();
let actionsSubmitted = 0;

try {
  // 并发创建 20 间房，共 40 位在线客户端同时建房、加房、准备并开局推进首回合行动
  const roomTasks = Array.from({ length: roomCount }, async (_, idx) => {
    const c0 = connectSocket(baseUrl);
    const c1 = connectSocket(baseUrl);
    socketsToClose.push(c0.socket, c1.socket);
    await Promise.all([c0.ready, c1.ready]);

    const r0 = await c0.emit('room:create', { nickname: `压测P0-${idx}`, deckId: PRESET_DECKS[idx % PRESET_DECKS.length].id });
    if (!r0.ok) throw new Error(`Room ${idx} create failed: ${r0.error?.message}`);
    const code = r0.data.room.code;

    const r1 = await c1.emit('room:join', { roomCode: code, nickname: `压测P1-${idx}`, deckId: PRESET_DECKS[(idx + 1) % PRESET_DECKS.length].id });
    if (!r1.ok) throw new Error(`Room ${idx} join failed: ${r1.error?.message}`);

    await c1.emit('room:ready', { ready: true });
    await c0.emit('room:start');

    // 推进双方换牌 -> 选首发 -> 重投 -> 各自行动 2 步
    const clients = [c0, c1];
    for (let tick = 0; tick < 25; tick += 1) {
      let progressed = false;
      for (const c of clients) {
        const st = c.getState();
        const pr = st?.pendingPrompt;
        if (!pr) continue;
        let sub = null;
        if (pr.method === 'switchHands') sub = { method: 'switchHands', removedHandIds: [] };
        else if (pr.method === 'chooseActive') sub = { method: 'chooseActive', activeCharacterId: pr.candidateIds[0] };
        else if (pr.method === 'rerollDice') sub = { method: 'rerollDice', diceToReroll: [] };
        else if (pr.method === 'action') {
          const valid = pr.actions.filter((a) => a.valid);
          const pick = valid.find((a) => a.kind === 'useSkill') ?? valid.find((a) => a.kind === 'declareEnd') ?? valid[0];
          sub = { method: 'action', chosenActionIndex: pick.index, usedDice: pick.autoSelectedDice };
        }
        if (sub) {
          const res = await c.emit('game:action', {
            promptId: pr.promptId,
            requestId: `perf-${idx}-${tick}`,
            expectedStateVersion: pr.stateVersion,
            submission: sub,
          });
          if (res.ok) {
            actionsSubmitted += 1;
            progressed = true;
          }
        }
      }
      if (!progressed) await new Promise((r) => setTimeout(r, 25));
      if (c0.getState()?.roundNumber >= 1 && c0.getState()?.phase === 'action' && tick > 8) break;
    }
    return code;
  });

  const codes = await Promise.all(roomTasks);
  const memPeak = snapMem();
  const httpStats = await sampleHttpLatencies(baseUrl, 40);

  // 全部认输/退出清理，观察回收后内存
  for (const sk of socketsToClose) sk.close();
  await new Promise((r) => setTimeout(r, 200));
  if (typeof global.gc === 'function') global.gc();
  const memAfterClose = snapMem();

  const stats = {
    generatedAt: new Date().toISOString(),
    concurrentRooms: codes.length,
    concurrentClients: codes.length * 2,
    actionsSubmitted,
    elapsedMs: Number((performance.now() - tBenchStart).toFixed(1)),
    httpLatency: httpStats,
    memory: {
      idle: memIdle,
      peak20Rooms: memPeak,
      afterSocketsClosed: memAfterClose,
    },
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(stats, null, 2)}\n`, 'utf8');
  console.log('[perf] summary:', JSON.stringify(stats, null, 2));
} finally {
  for (const sk of socketsToClose) sk.close();
  await app.close();
}
