#!/usr/bin/env node
/**
 * Polaris 游乐场 · 大厅后端（零依赖）
 *
 *  - 读取 games.json（每 30 秒检查一次文件变化，改配置不用重启）
 *  - 定时探测每个游戏的健康检查地址，汇总「在线 / 维护中」与房间数
 *  - GET /lobby-api/games            大厅列表（只含公开字段）
 *  - GET /lobby-api/resolve?code=XX  快速加入：按房间号找到对应游戏的房间地址
 *  - GET /lobby-api/healthz          自身健康检查
 *  - 每次刷新把公开快照写到 public/games.public.json，供本服务挂掉时页面兜底
 */
import http from 'node:http';
import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3100);
const HOST = process.env.HOST ?? '127.0.0.1';
const CONFIG = process.env.LOBBY_CONFIG ?? path.join(here, 'games.json');
const PUBLIC_DIR = process.env.LOBBY_PUBLIC ?? path.join(here, 'public');
const POLL_MS = Number(process.env.POLL_MS ?? 10_000);
const TIMEOUT_MS = 2500;

let config = { site: {}, games: [] };
let configMtime = 0;
/** id -> { status, rooms, checkedAt, error } */
const health = new Map();
let lastPoll = 0;

async function loadConfig(force = false) {
  try {
    const st = await stat(CONFIG);
    if (!force && st.mtimeMs === configMtime) return;
    const parsed = JSON.parse(await readFile(CONFIG, 'utf8'));
    if (!Array.isArray(parsed.games)) throw new Error('games 必须是数组');
    for (const g of parsed.games) {
      if (!g.id || !g.name || !g.path) throw new Error(`游戏缺少 id/name/path：${JSON.stringify(g).slice(0, 80)}`);
    }
    config = parsed;
    configMtime = st.mtimeMs;
    console.log(`[lobby] 已加载配置：${parsed.games.map((g) => g.id).join(', ')}`);
  } catch (err) {
    // 配置写坏了就继续用上一份，绝不让大厅挂掉
    console.error(`[lobby] 读取配置失败（继续使用旧配置）：${err.message}`);
  }
}

async function fetchJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    let body = null;
    try { body = await res.json(); } catch { /* 非 JSON */ }
    return { status: res.status, ok: res.ok, body };
  } finally {
    clearTimeout(t);
  }
}

function pick(obj, dotted) {
  return String(dotted ?? '').split('.').filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

async function checkGame(g) {
  if (g.maintenance) return { status: 'maintenance', rooms: null, checkedAt: Date.now(), error: 'manual' };
  if (!g.health?.url) return { status: 'online', rooms: null, checkedAt: Date.now() };
  try {
    const r = await fetchJson(g.health.url);
    if (!r.ok || (r.body && r.body.ok === false)) throw new Error(`HTTP ${r.status}`);
    const rooms = pick(r.body, g.health.roomsField);
    return { status: 'online', rooms: Number.isFinite(rooms) ? rooms : null, checkedAt: Date.now() };
  } catch (err) {
    return { status: 'maintenance', rooms: null, checkedAt: Date.now(), error: err.name === 'AbortError' ? 'timeout' : err.message };
  }
}

async function pollAll() {
  await loadConfig();
  const results = await Promise.all(config.games.map(async (g) => [g.id, await checkGame(g)]));
  for (const [id, h] of results) {
    const prev = health.get(id);
    if (prev && prev.status !== h.status) console.log(`[lobby] ${id}: ${prev.status} -> ${h.status}${h.error ? ` (${h.error})` : ''}`);
    health.set(id, h);
  }
  lastPoll = Date.now();
  await writeSnapshot().catch((e) => console.error('[lobby] 写快照失败：', e.message));
}

function publicGame(g) {
  const h = health.get(g.id) ?? { status: 'unknown', rooms: null };
  return {
    id: g.id,
    name: g.name,
    subtitle: g.subtitle ?? '',
    path: g.path,
    summary: g.summary ?? '',
    players: g.players ?? null,
    duration: g.duration ?? '',
    tags: Array.isArray(g.tags) ? g.tags : [],
    accent: g.accent ?? '#7c8cff',
    cover: g.cover ?? null,
    roomPattern: g.room?.pattern ?? null,
    roomUrl: g.room?.url ?? null,
    status: h.status,
    rooms: h.rooms,
  };
}

function snapshot() {
  return { site: config.site ?? {}, games: config.games.map(publicGame), updatedAt: lastPoll };
}

async function writeSnapshot() {
  const file = path.join(PUBLIC_DIR, 'games.public.json');
  // 快照只用于兜底：状态写成 unknown，避免旧的「在线」误导玩家
  const snap = snapshot();
  snap.games = snap.games.map((g) => ({ ...g, status: g.status === 'maintenance' ? 'maintenance' : 'unknown', rooms: null }));
  const body = JSON.stringify(snap, null, 2);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, body);
  await rename(tmp, file);
}

/* ------------------------------ 快速加入 ------------------------------ */

function normalizeCode(raw) {
  let s = String(raw ?? '').trim();
  // 允许直接粘贴整条邀请链接
  const m = /\/room\/([^/?#\s]+)/i.exec(s);
  if (m) s = decodeURIComponent(m[1]);
  return s.replace(/[\s-]/g, '').toUpperCase().slice(0, 32);
}

async function resolveRoom(rawCode) {
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false, reason: 'empty' };
  const candidates = config.games.filter((g) => {
    if (!g.room?.url) return false;
    try { return !g.room.pattern || new RegExp(g.room.pattern).test(code); } catch { return false; }
  });
  if (candidates.length === 0) return { ok: false, reason: 'invalid', code };
  let unavailable = 0;
  for (const g of candidates) {
    const h = health.get(g.id);
    if (g.maintenance || h?.status === 'maintenance') { unavailable += 1; continue; }
    const url = g.room.url.replace('{code}', encodeURIComponent(code));
    if (!g.room.lookup) return { ok: true, code, game: g.id, name: g.name, url, verified: false };
    try {
      const r = await fetchJson(g.room.lookup.replace('{code}', encodeURIComponent(code)));
      if (r.ok) return { ok: true, code, game: g.id, name: g.name, url, verified: true };
      if (r.status !== 404) unavailable += 1;
    } catch {
      unavailable += 1;
    }
  }
  return { ok: false, reason: unavailable ? 'unavailable' : 'not_found', code };
}

/* ------------------------------ HTTP ------------------------------ */

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const rec = hits.get(ip) ?? { n: 0, t: now };
  if (now - rec.t > 60_000) { rec.n = 0; rec.t = now; }
  rec.n += 1;
  hits.set(ip, rec);
  if (hits.size > 5000) hits.clear();
  return rec.n > 40;
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { ok: false });
  try {
    if (url.pathname === '/lobby-api/healthz') return send(res, 200, { ok: true, games: config.games.length, lastPoll });
    if (url.pathname === '/lobby-api/games') {
      if (Date.now() - lastPoll > POLL_MS * 1.5) await pollAll();
      return send(res, 200, snapshot());
    }
    if (url.pathname === '/lobby-api/resolve') {
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
      if (rateLimited(ip)) return send(res, 429, { ok: false, reason: 'rate_limited' });
      const r = await resolveRoom(url.searchParams.get('code'));
      return send(res, 200, r);
    }
    return send(res, 404, { ok: false, reason: 'not_found' });
  } catch (err) {
    console.error('[lobby] 请求出错：', err);
    return send(res, 500, { ok: false, reason: 'error' });
  }
});

await loadConfig(true);
await pollAll();
setInterval(() => { pollAll().catch((e) => console.error('[lobby] 轮询失败：', e)); }, POLL_MS).unref();
server.listen(PORT, HOST, () => console.log(`[lobby] 监听 http://${HOST}:${PORT}  配置：${CONFIG}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
