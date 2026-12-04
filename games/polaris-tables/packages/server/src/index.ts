/**
 * 房间服务端（Express + Socket.IO）。服务器是唯一权威：
 *  - 所有操作都经过纯规则引擎，失败的操作不改变任何状态；
 *  - 每个玩家只收到自己的视图（buildView），隐藏信息绝不下发；
 *  - 房间 / 邀请链接 / 断线重连（会话令牌）/ 房主离开解散；
 *  - 定时器只有一个时间来源：服务端。
 *
 * 同一份代码用 GAME=swim 或 GAME=pig 启动成两个独立服务。
 */
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import {
  BOT_LEVELS,
  BOT_NAMES,
  isGiftKind,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  validateNickname,
  type AckResponse,
  type BotLevel,
  type ChatEvent,
  type GameErrorCode,
  type GiftEvent,
  type GiftKind,
  type JoinResult,
  type RoomPlayer,
  type RoomSnapshot,
  type RoomStatus,
} from '@pt/shared';
import { adapterFor, type GameAdapter } from './adapters.js';
import { createBotDirector } from './bots.js';
import { loadConfig, type ServerConfig } from './config.js';
import { AI_BOT_NAMES } from './persona.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function cryptoRng(): number {
  return randomBytes(6).readUIntBE(0, 6) / 2 ** 48;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface PlayerRecord {
  id: string;
  nickname: string;
  tokenHash: string;
  isHost: boolean;
  isReady: boolean;
  status: 'online' | 'offline';
  joinedAt: number;
  socketIds: Set<string>;
  isBot?: boolean;
  botLevel?: BotLevel;
  avatar: number;
}

export interface RoomRecord {
  code: string;
  hostId: string;
  status: RoomStatus;
  config: Record<string, unknown>;
  players: Map<string, PlayerRecord>;
  game: unknown | null;
  createdAt: number;
  lastHumanActionAt: number;
  creatorIp: string;
  processed: Set<string>;
}

type Ack<T> = (res: AckResponse<T>) => void;
type AppSocket = Socket;

const ok = <T,>(data: T): AckResponse<T> => ({ ok: true, data });
const fail = <T,>(code: GameErrorCode, message: string): AckResponse<T> => ({ ok: false, error: { code, message } });

export interface AppInstance {
  app: express.Express;
  httpServer: ReturnType<typeof createServer>;
  io: Server;
  config: ServerConfig;
  adapter: GameAdapter;
  rooms: Map<string, RoomRecord>;
  listen(port?: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createApp(options: { config?: Partial<ServerConfig>; fetchImpl?: typeof fetch } = {}): AppInstance {
  const config: ServerConfig = { ...loadConfig(), ...options.config };
  const adapter = adapterFor(config.game);
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    transports: ['websocket', 'polling'],
    pingInterval: 20_000,
    pingTimeout: 25_000,
    maxHttpBufferSize: 1e5,
  });
  // 本地 / e2e 没有 Caddy 去掉前缀时：PATH_PREFIX=/swim 让服务端自己去掉（含 Socket.IO 的升级请求）
  const prefix = (process.env.PATH_PREFIX ?? '').replace(/\/$/, '');
  if (prefix) {
    for (const event of ['request', 'upgrade'] as const) {
      const listeners = httpServer.listeners(event).slice() as ((...args: unknown[]) => void)[];
      httpServer.removeAllListeners(event);
      httpServer.on(event, (req: { url?: string }, ...rest: unknown[]) => {
        if (req.url === prefix) req.url = '/';
        else if (req.url?.startsWith(`${prefix}/`)) req.url = req.url.slice(prefix.length);
        for (const l of listeners) l.call(httpServer, req, ...rest);
      });
    }
  }
  const rooms = new Map<string, RoomRecord>();
  const timers = new Map<string, NodeJS.Timeout>();
  const disconnectTimers = new Map<string, NodeJS.Timeout>();
  const rateBuckets = new Map<string, number[]>();
  const socialAt = new Map<string, number>();
  /** 每个连接的往返延迟（服务端自己测，客户端没法伪造），用于抢铃时补偿网速差 */
  const rttBySocket = new Map<string, number>();

  const bots = createBotDirector<RoomRecord>({
    adapter,
    dispatch: (room, fn) => dispatch(room, fn),
    chat: (room, fromId, msg) => emitChat(room, fromId, msg),
    gift: (room, fromId, targetId, kind) => emitGift(room, fromId, targetId, kind),
    scale: config.botThinkScale,
    llm: config.llm,
    fetchImpl: options.fetchImpl,
  });

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  /* ------------------------------------------------------------- HTTP 接口 */

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, game: config.game, rooms: rooms.size, uptime: Math.round(process.uptime()), now: Date.now() });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      game: config.game,
      serverNow: Date.now(),
      limits: { minPlayers: adapter.minPlayers, maxPlayers: adapter.maxPlayers },
      defaults: adapter.defaultConfig,
      features: { llmBots: Boolean(config.llm) },
    });
  });

  app.get('/api/room/:code', (req, res) => {
    const room = rooms.get(normalizeRoomCode(String(req.params.code ?? '')));
    if (!room) {
      res.status(404).json({ ok: false, error: '房间不存在或已关闭' });
      return;
    }
    res.json({ ok: true, code: room.code, status: room.status, playerCount: room.players.size, maxPlayers: adapter.maxPlayers });
  });

  const clientDir = path.resolve(config.serveClientDir ?? path.resolve(here, `../../client/dist/${config.game}`));
  if (existsSync(clientDir)) {
    app.use(
      express.static(clientDir, {
        index: false,
        setHeaders(res, filePath) {
          if (/[\\/]assets[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          else res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
    console.log(`[${config.game}] 托管前端：${clientDir}`);
  } else {
    console.warn(`[${config.game}] 未找到前端构建目录 ${clientDir}，只提供 API 与 WebSocket`);
  }

  /* --------------------------------------------------------------- 工具函数 */

  function clientIp(socket: AppSocket): string {
    const direct = socket.handshake.address ?? '';
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    if (/^(::1|127\.|::ffff:127\.)/.test(direct) && typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0]!.trim();
    return direct;
  }

  function newRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      if (!rooms.has(code)) return code;
    }
    throw new Error('无法生成房间码');
  }

  function freeAvatar(room: RoomRecord | null): number {
    const used = new Set(room ? [...room.players.values()].map((p) => p.avatar) : []);
    const free = Array.from({ length: 12 }, (_, i) => i).filter((i) => !used.has(i));
    return free.length ? free[randomInt(free.length)]! : randomInt(12);
  }

  function uniqueNickname(room: RoomRecord, nickname: string): string {
    const taken = new Set([...room.players.values()].map((p) => p.nickname));
    if (!taken.has(nickname)) return nickname;
    for (let i = 2; i < 100; i += 1) {
      const c = `${nickname.slice(0, 10)}${i}`;
      if (!taken.has(c)) return c;
    }
    return nickname;
  }

  function snapshot(room: RoomRecord): RoomSnapshot {
    const players: RoomPlayer[] = [...room.players.values()].map((p) => ({
      id: p.id,
      nickname: p.nickname,
      isHost: p.isHost,
      isReady: p.isReady,
      status: p.status,
      joinedAt: p.joinedAt,
      avatar: p.avatar,
      ...(p.isBot ? { isBot: true, botLevel: p.botLevel ?? 'normal' } : {}),
    }));
    return {
      game: config.game,
      code: room.code,
      hostId: room.hostId,
      status: room.status,
      config: room.config,
      players,
      minPlayers: adapter.minPlayers,
      maxPlayers: adapter.maxPlayers,
      serverNow: Date.now(),
      invitePath: `/room/${room.code}`,
    };
  }

  function broadcastRoom(room: RoomRecord): void {
    io.to(room.code).emit('room:state', snapshot(room));
  }

  /** 每个玩家的视图不同，逐个发送 */
  function broadcastGame(room: RoomRecord): void {
    if (!room.game) return;
    const seats = adapter.seatIds(room.game);
    const now = Date.now();
    for (const p of room.players.values()) {
      if (!seats.includes(p.id) || p.socketIds.size === 0) continue;
      const view = adapter.view(room.game, p.id, now);
      for (const sid of p.socketIds) io.to(sid).emit('game:state', view);
    }
  }

  function emitChat(room: RoomRecord, fromId: string, msg: { phrase: number; taunt?: number; targetId?: string; text?: string }): void {
    if (!room.players.has(fromId)) return;
    const event: ChatEvent = { id: randomUUID(), fromId, at: Date.now(), ...msg };
    io.to(room.code).emit('player:chat', event);
  }

  function emitGift(room: RoomRecord, fromId: string, targetId: string, kind: GiftKind): void {
    if (!room.players.has(fromId) || !room.players.has(targetId)) return;
    const event: GiftEvent = { id: randomUUID(), fromId, targetId, kind, at: Date.now() };
    io.to(room.code).emit('player:gift', event);
  }

  function clearTimer(code: string): void {
    const t = timers.get(code);
    if (t) clearTimeout(t);
    timers.delete(code);
  }

  /** 按当前状态安排截止时间；断线玩家轮到时缩短等待 */
  function scheduleTimer(room: RoomRecord): void {
    clearTimer(room.code);
    const state = room.game;
    if (!state || adapter.isOver(state)) return;
    const deadline = adapter.deadline(state);
    if (deadline === null) return;
    let delay = Math.max(0, deadline - Date.now());
    const actorId = adapter.actor(state);
    const actor = actorId ? room.players.get(actorId) : undefined;
    if (actor && !actor.isBot && actor.status === 'offline') delay = Math.min(delay, config.offlineTurnMs);
    const version = (state as { version: number }).version;
    timers.set(
      room.code,
      setTimeout(() => {
        timers.delete(room.code);
        if (!room.game || (room.game as { version: number }).version !== version) return;
        dispatch(room, (s) => adapter.timeout(s, Date.now(), cryptoRng));
      }, delay),
    );
  }

  /** 唯一的「引擎 → 状态 → 广播」通道 */
  function dispatch(room: RoomRecord, fn: (state: unknown) => ReturnType<GameAdapter['apply']>): ReturnType<GameAdapter['apply']> {
    if (!room.game) return fail('INVALID_PHASE', '当前没有进行中的对局') as never;
    const result = fn(room.game);
    if (!result.ok) return result;
    room.game = result.state;
    const over = adapter.isOver(result.state);
    if (over && room.status === 'playing') {
      room.status = 'finished';
      for (const p of room.players.values()) p.isReady = Boolean(p.isBot);
    }
    for (const event of result.events) io.to(room.code).emit('game:event', event);
    broadcastGame(room);
    if (over) broadcastRoom(room);
    scheduleTimer(room);
    bots.onUpdate(room, result.events);
    return result;
  }

  function destroyRoom(room: RoomRecord, reason: string): void {
    io.to(room.code).emit('room:closed', { reason });
    clearTimer(room.code);
    bots.forgetRoom(room);
    for (const p of room.players.values()) {
      const key = `${room.code}:${p.id}`;
      const t = disconnectTimers.get(key);
      if (t) clearTimeout(t);
      disconnectTimers.delete(key);
      for (const sid of p.socketIds) {
        const s = io.sockets.sockets.get(sid);
        if (s) {
          s.data.playerId = undefined;
          s.data.roomCode = undefined;
          void s.leave(room.code);
        }
      }
    }
    rooms.delete(room.code);
    console.log(`[房间 ${room.code}] 已解散（${reason}），剩余 ${rooms.size} 个房间`);
  }

  function removePlayer(room: RoomRecord, playerId: string, reason: string): void {
    const p = room.players.get(playerId);
    if (!p) return;
    if (room.hostId === playerId) {
      destroyRoom(room, '房主已离开，房间已解散');
      return;
    }
    const key = `${room.code}:${playerId}`;
    const t = disconnectTimers.get(key);
    if (t) clearTimeout(t);
    disconnectTimers.delete(key);
    for (const sid of p.socketIds) {
      const s = io.sockets.sockets.get(sid);
      if (s) {
        s.data.playerId = undefined;
        s.data.roomCode = undefined;
        void s.leave(room.code);
      }
    }
    room.players.delete(playerId);
    console.log(`[房间 ${room.code}] ${p.nickname} 离开（${reason}）`);
    if ([...room.players.values()].every((x) => x.isBot)) {
      destroyRoom(room, '房间里没有真人了');
      return;
    }
    if (room.game && adapter.seatIds(room.game).includes(playerId)) {
      if (room.status === 'playing') dispatch(room, (s) => adapter.remove(s, playerId, Date.now(), cryptoRng));
      else {
        const r = adapter.remove(room.game, playerId, Date.now(), cryptoRng);
        if (r.ok) room.game = r.state;
        broadcastGame(room);
      }
    }
    broadcastRoom(room);
  }

  function attach(socket: AppSocket, room: RoomRecord, p: PlayerRecord): JoinResult {
    socket.data.playerId = p.id;
    socket.data.roomCode = room.code;
    p.socketIds.add(socket.id);
    p.status = 'online';
    const key = `${room.code}:${p.id}`;
    const t = disconnectTimers.get(key);
    if (t) clearTimeout(t);
    disconnectTimers.delete(key);
    void socket.join(room.code);
    if (room.game && adapter.seatIds(room.game).includes(p.id)) {
      room.game = adapter.setOnline(room.game, p.id, true);
      scheduleTimer(room);
    }
    const view = room.game && adapter.seatIds(room.game).includes(p.id) ? adapter.view(room.game, p.id, Date.now()) : null;
    return { room: snapshot(room), playerId: p.id, sessionToken: '', game: view, serverNow: Date.now() };
  }

  function rateLimited(socket: AppSocket): boolean {
    const now = Date.now();
    const bucket = (rateBuckets.get(socket.id) ?? []).filter((x) => now - x < config.rateLimitWindowMs);
    bucket.push(now);
    rateBuckets.set(socket.id, bucket);
    return bucket.length > config.rateLimitMax;
  }

  function socialThrottled(playerId: string): boolean {
    const now = Date.now();
    if (now - (socialAt.get(playerId) ?? 0) < config.socialCooldownMs) return true;
    socialAt.set(playerId, now);
    return false;
  }

  /* ------------------------------------------------------------ Socket 事件 */

  io.on('connection', (socket: AppSocket) => {
    // 定期测一次往返延迟（指数平滑）
    const measure = () => {
      const t0 = Date.now();
      socket.timeout(3000).emit('net:ping', (error: unknown) => {
        if (error) return;
        const rtt = Date.now() - t0;
        const prev = rttBySocket.get(socket.id);
        rttBySocket.set(socket.id, prev === undefined ? rtt : prev * 0.7 + rtt * 0.3);
      });
    };
    measure();
    const pinger = setInterval(measure, 5000);
    socket.on('disconnect', () => {
      clearInterval(pinger);
      rttBySocket.delete(socket.id);
    });

    function handle<T>(ack: Ack<T> | undefined, fn: () => AckResponse<T>): void {
      if (typeof ack !== 'function') ack = undefined;
      if (rateLimited(socket)) {
        ack?.(fail('RATE_LIMITED', '操作太频繁了，歇一下'));
        return;
      }
      try {
        const res = fn();
        if (res.ok) {
          const room = socket.data.roomCode ? rooms.get(socket.data.roomCode) : undefined;
          if (room) room.lastHumanActionAt = Date.now();
        }
        ack?.(res);
      } catch (error) {
        console.error('[socket 处理异常]', error);
        ack?.(fail('INTERNAL_ERROR', '服务器开小差了，请重试'));
      }
    }

    function current(): { room: RoomRecord; player: PlayerRecord } | null {
      const room = socket.data.roomCode ? rooms.get(socket.data.roomCode) : undefined;
      const player = room?.players.get(socket.data.playerId ?? '');
      return room && player ? { room, player } : null;
    }

    function leaveCurrent(): void {
      const cur = current();
      if (cur) removePlayer(cur.room, cur.player.id, '主动离开');
    }

    socket.on('room:create', (payload: { nickname?: string; config?: unknown }, ack: Ack<JoinResult>) =>
      handle(ack, () => {
        const nick = validateNickname(payload?.nickname ?? '');
        if (!nick.valid) return fail('INVALID_NICKNAME', nick.error ?? '昵称不合法');
        if (rooms.size >= config.maxRooms) return fail('TOO_MANY_ROOMS', '服务器房间已满，请稍后再试');
        const ip = clientIp(socket);
        if (config.maxRoomsPerIp > 0 && [...rooms.values()].filter((r) => r.creatorIp === ip).length >= config.maxRoomsPerIp) {
          return fail('TOO_MANY_ROOMS', '你开的房间太多了，先关掉几个吧');
        }
        leaveCurrent();
        const token = randomBytes(32).toString('hex');
        const now = Date.now();
        const host: PlayerRecord = {
          id: randomUUID(),
          nickname: nick.value,
          tokenHash: hashToken(token),
          isHost: true,
          isReady: true,
          status: 'online',
          joinedAt: now,
          socketIds: new Set(),
          avatar: freeAvatar(null),
        };
        const room: RoomRecord = {
          code: newRoomCode(),
          hostId: host.id,
          status: 'waiting',
          config: { ...adapter.defaultConfig, ...adapter.sanitizeConfig(payload?.config) },
          players: new Map([[host.id, host]]),
          game: null,
          createdAt: now,
          lastHumanActionAt: now,
          creatorIp: ip,
          processed: new Set(),
        };
        rooms.set(room.code, room);
        const res = attach(socket, room, host);
        console.log(`[房间 ${room.code}] ${host.nickname} 创建，共 ${rooms.size} 个房间`);
        return ok({ ...res, sessionToken: token });
      }),
    );

    socket.on('room:join', (payload: { roomCode?: string; nickname?: string }, ack: Ack<JoinResult>) =>
      handle(ack, () => {
        const nick = validateNickname(payload?.nickname ?? '');
        if (!nick.valid) return fail('INVALID_NICKNAME', nick.error ?? '昵称不合法');
        const room = rooms.get(normalizeRoomCode(payload?.roomCode ?? ''));
        if (!room) return fail('ROOM_NOT_FOUND', '房间不存在或已解散');
        if (room.status === 'playing') return fail('ROOM_IN_GAME', '这局已经开始了，等下一局吧');
        if (room.players.size >= adapter.maxPlayers) return fail('ROOM_FULL', '房间已满');
        leaveCurrent();
        const token = randomBytes(32).toString('hex');
        const p: PlayerRecord = {
          id: randomUUID(),
          nickname: uniqueNickname(room, nick.value),
          tokenHash: hashToken(token),
          isHost: false,
          isReady: false,
          status: 'online',
          joinedAt: Date.now(),
          socketIds: new Set(),
          avatar: freeAvatar(room),
        };
        room.players.set(p.id, p);
        const res = attach(socket, room, p);
        broadcastRoom(room);
        return ok({ ...res, sessionToken: token });
      }),
    );

    socket.on('room:resume', (payload: { roomCode?: string; playerId?: string; sessionToken?: string }, ack: Ack<JoinResult>) =>
      handle(ack, () => {
        const room = rooms.get(normalizeRoomCode(payload?.roomCode ?? ''));
        if (!room) return fail('ROOM_NOT_FOUND', '房间不存在或已解散');
        const p = room.players.get(String(payload?.playerId ?? ''));
        if (!p || p.isBot || typeof payload?.sessionToken !== 'string' || hashToken(payload.sessionToken) !== p.tokenHash) {
          return fail('INVALID_SESSION', '会话已失效，请重新加入');
        }
        const res = attach(socket, room, p);
        broadcastRoom(room);
        broadcastGame(room);
        return ok({ ...res, sessionToken: payload.sessionToken });
      }),
    );

    socket.on('room:leave', (ack?: Ack<null>) =>
      handle(ack, () => {
        leaveCurrent();
        return ok(null);
      }),
    );

    socket.on('room:config', (payload: { config?: unknown }, ack: Ack<RoomSnapshot>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        if (cur.room.hostId !== cur.player.id) return fail('NOT_HOST', '只有房主能改设置');
        if (cur.room.status === 'playing') return fail('ROOM_IN_GAME', '对局中不能改设置');
        cur.room.config = { ...cur.room.config, ...adapter.sanitizeConfig(payload?.config) };
        broadcastRoom(cur.room);
        return ok(snapshot(cur.room));
      }),
    );

    socket.on('room:ready', (payload: { ready?: boolean }, ack: Ack<RoomSnapshot>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        cur.player.isReady = Boolean(payload?.ready);
        broadcastRoom(cur.room);
        return ok(snapshot(cur.room));
      }),
    );

    socket.on('room:kick', (payload: { playerId?: string }, ack: Ack<null>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        if (cur.room.hostId !== cur.player.id) return fail('NOT_HOST', '只有房主能请人离开');
        const target = cur.room.players.get(String(payload?.playerId ?? ''));
        if (!target || target.id === cur.player.id) return fail('INVALID_ACTION', '找不到这位玩家');
        for (const sid of target.socketIds) io.to(sid).emit('room:kicked');
        removePlayer(cur.room, target.id, '被房主请离');
        return ok(null);
      }),
    );

    socket.on('room:addBot', (payload: { level?: string }, ack: Ack<RoomSnapshot>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        const { room } = cur;
        if (room.hostId !== cur.player.id) return fail('NOT_HOST', '只有房主能添加电脑玩家');
        if (room.status === 'playing') return fail('ROOM_IN_GAME', '对局中不能加人');
        if (room.players.size >= adapter.maxPlayers) return fail('ROOM_FULL', '房间已满');
        const level = (BOT_LEVELS as readonly string[]).includes(payload?.level ?? '') ? (payload!.level as BotLevel) : 'normal';
        if (level === 'ai' && !config.llm) return fail('INVALID_ACTION', '服务器没有配置大模型');
        const sameLevel = [...room.players.values()].filter((p) => p.isBot && p.botLevel === level).length;
        // 与吹牛扑克相同：电脑玩家用亲切的名字，档位显示在座位的 AI 标记和房间列表里
        const taken = new Set([...room.players.values()].map((p) => p.nickname));
        const free = BOT_NAMES.filter((n) => !taken.has(n));
        const base =
          level === 'ai'
            ? AI_BOT_NAMES[sameLevel % AI_BOT_NAMES.length]!
            : (free.length ? free[randomInt(free.length)]! : BOT_NAMES[0]);
        const bot: PlayerRecord = {
          id: randomUUID(),
          nickname: uniqueNickname(room, base),
          tokenHash: '',
          isHost: false,
          isReady: true,
          status: 'online',
          joinedAt: Date.now(),
          socketIds: new Set(),
          isBot: true,
          botLevel: level,
          avatar: freeAvatar(room),
        };
        room.players.set(bot.id, bot);
        broadcastRoom(room);
        return ok(snapshot(room));
      }),
    );

    socket.on('room:close', (ack?: Ack<null>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        if (cur.room.hostId !== cur.player.id) return fail('NOT_HOST', '只有房主能解散房间');
        destroyRoom(cur.room, '房主解散了房间');
        return ok(null);
      }),
    );

    socket.on('room:start', (ack: Ack<RoomSnapshot>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        const { room } = cur;
        if (room.hostId !== cur.player.id) return fail('NOT_HOST', '只有房主能开始');
        if (room.status === 'playing') return fail('ROOM_IN_GAME', '已经开始了');
        const players = [...room.players.values()];
        if (players.length < adapter.minPlayers) return fail('NOT_ENOUGH_PLAYERS', `至少要 ${adapter.minPlayers} 人，可以加电脑玩家`);
        const notReady = players.filter((p) => !p.isReady && !p.isHost && p.status === 'online');
        if (notReady.length) return fail('NOT_READY', `还有人没准备：${notReady.map((p) => p.nickname).join('、')}`);
        // 掉线的人不进入新的一局
        for (const p of players) if (!p.isBot && p.status === 'offline' && p.id !== room.hostId) removePlayer(room, p.id, '开局时不在线');
        const seats = [...room.players.values()].map((p) => ({ id: p.id, nickname: p.nickname }));
        if (seats.length < adapter.minPlayers) return fail('NOT_ENOUGH_PLAYERS', `至少要 ${adapter.minPlayers} 人`);
        const result = adapter.create(seats, room.config, cryptoRng, Date.now(), { showdownMs: config.showdownMs });
        if (!result.ok) return fail(result.error.code, result.error.message);
        room.game = result.state;
        for (const p of room.players.values()) if (!p.isBot && p.status === 'offline') room.game = adapter.setOnline(room.game, p.id, false);
        room.status = 'playing';
        room.processed.clear();
        io.to(room.code).emit('game:event', { type: 'GAME_STARTED' });
        for (const e of result.events) io.to(room.code).emit('game:event', e);
        broadcastRoom(room);
        broadcastGame(room);
        scheduleTimer(room);
        bots.onUpdate(room, [{ type: 'GAME_STARTED' }, ...result.events]);
        return ok(snapshot(room));
      }),
    );

    socket.on('game:action', (payload: { action?: unknown; requestId?: string }, ack: Ack<unknown>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        const { room, player } = cur;
        if (!room.game || room.status !== 'playing') return fail('INVALID_PHASE', '现在没有进行中的对局');
        const action = adapter.parseAction(payload?.action) as Record<string, unknown> | null;
        if (!action) return fail('INVALID_ACTION', '无效操作');
        // 抢铃：延迟补偿只用服务端测到的值（单程 ≈ 往返的一半）
        if (action.type === 'ring') action.latencyMs = Math.round((rttBySocket.get(socket.id) ?? 0) / 2);
        const rid = typeof payload?.requestId === 'string' ? payload.requestId.slice(0, 64) : '';
        if (rid && room.processed.has(rid)) return ok(adapter.view(room.game, player.id, Date.now()));
        const result = dispatch(room, (s) => adapter.apply(s, player.id, action, Date.now(), cryptoRng));
        if (!result.ok) return fail(result.error.code, result.error.message);
        // 只记住成功处理过的请求：失败的（例如翻牌冷却中）允许原样重试
        if (rid) {
          room.processed.add(rid);
          if (room.processed.size > 500) room.processed = new Set([...room.processed].slice(-200));
        }
        return ok(adapter.view(room.game, player.id, Date.now()));
      }),
    );

    socket.on('game:returnToLobby', (ack: Ack<RoomSnapshot>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        const { room } = cur;
        if (room.hostId !== cur.player.id) return fail('NOT_HOST', '只有房主能结束对局');
        clearTimer(room.code);
        bots.forgetRoom(room);
        room.game = null;
        room.status = 'waiting';
        for (const p of room.players.values()) p.isReady = Boolean(p.isBot) || p.isHost;
        io.to(room.code).emit('game:event', { type: 'GAME_RESET' });
        broadcastRoom(room);
        return ok(snapshot(room));
      }),
    );

    socket.on('player:chat', (payload: { phrase?: number; taunt?: number; targetId?: string }, ack: Ack<null>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        if (socialThrottled(cur.player.id)) return fail('RATE_LIMITED', '说慢一点～');
        const phrase = Number(payload?.phrase);
        if (Number.isInteger(phrase) && phrase >= 0 && phrase < adapter.phrases.length) {
          emitChat(cur.room, cur.player.id, { phrase });
          return ok(null);
        }
        const taunt = Number(payload?.taunt);
        const target = cur.room.players.get(String(payload?.targetId ?? ''));
        if (Number.isInteger(taunt) && taunt >= 0 && taunt < adapter.taunts.length && target && target.id !== cur.player.id) {
          emitChat(cur.room, cur.player.id, { phrase: -1, taunt, targetId: target.id });
          bots.onTalk(cur.room, cur.player.id, target.id, adapter.taunts[taunt]!);
          return ok(null);
        }
        return fail('INVALID_ACTION', '无效消息');
      }),
    );

    socket.on('player:talk', (payload: { targetId?: string; text?: string }, ack: Ack<null>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        const target = cur.room.players.get(String(payload?.targetId ?? ''));
        if (!target?.isBot || target.botLevel !== 'ai') return fail('INVALID_ACTION', '只能和 AI 大模型玩家打字聊天');
        const text = String(payload?.text ?? '')
          .replace(/[\u0000-\u001f\u007f<>]/g, '')
          .trim()
          .slice(0, 40);
        if (!text) return fail('INVALID_ACTION', '说点什么吧');
        if (socialThrottled(cur.player.id)) return fail('RATE_LIMITED', '说慢一点～');
        emitChat(cur.room, cur.player.id, { phrase: -1, text, targetId: target.id });
        bots.onTalk(cur.room, cur.player.id, target.id, text);
        return ok(null);
      }),
    );

    socket.on('player:gift', (payload: { targetId?: string; kind?: string }, ack: Ack<null>) =>
      handle(ack, () => {
        const cur = current();
        if (!cur) return fail('ROOM_NOT_FOUND', '你不在房间里');
        const target = cur.room.players.get(String(payload?.targetId ?? ''));
        if (!target || target.id === cur.player.id || !isGiftKind(payload?.kind)) return fail('INVALID_ACTION', '扔不过去');
        if (socialThrottled(cur.player.id)) return fail('RATE_LIMITED', '手速太快啦');
        emitGift(cur.room, cur.player.id, target.id, payload.kind);
        bots.onGift(cur.room, cur.player.id, target.id, payload.kind);
        return ok(null);
      }),
    );

    socket.on('disconnect', () => {
      rateBuckets.delete(socket.id);
      const cur = current();
      if (!cur) return;
      const { room, player } = cur;
      player.socketIds.delete(socket.id);
      if (player.socketIds.size > 0) return;
      player.status = 'offline';
      if (room.game && adapter.seatIds(room.game).includes(player.id)) {
        room.game = adapter.setOnline(room.game, player.id, false);
        broadcastGame(room);
        scheduleTimer(room);
      }
      broadcastRoom(room);
      const key = `${room.code}:${player.id}`;
      disconnectTimers.set(
        key,
        setTimeout(() => {
          disconnectTimers.delete(key);
          const r = rooms.get(room.code);
          const p = r?.players.get(player.id);
          if (r && p && p.socketIds.size === 0) removePlayer(r, p.id, '断线超时');
        }, config.disconnectGraceMs),
      );
    });
  });

  // 回收长时间没人操作的房间
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      if (now - room.lastHumanActionAt > config.roomIdleTtlMs) destroyRoom(room, '房间长时间没人操作');
    }
  }, 60_000);
  sweeper.unref();

  return {
    app,
    httpServer,
    io,
    config,
    adapter,
    rooms,
    listen(port = config.port, host = config.host) {
      return new Promise((resolve) => {
        httpServer.listen(port, host, () => {
          const addr = httpServer.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      });
    },
    async close() {
      clearInterval(sweeper);
      bots.close();
      for (const t of timers.values()) clearTimeout(t);
      for (const t of disconnectTimers.values()) clearTimeout(t);
      io.emit('room:closed', { reason: '服务器正在更新，请稍后刷新' });
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const instance = createApp();
  void instance.listen().then((port) => {
    console.log(`[${instance.config.game}] ${instance.adapter.title} 已启动：http://${instance.config.host}:${port}` + (instance.config.llm ? '（AI 大模型玩家可用）' : ''));
  });
  const shutdown = () => {
    void instance.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
