/**
 * Bluff Cards 服务端主程序。
 *
 * 架构：Server-Authoritative。
 *  - 客户端只能提交「操作请求」，所有校验、判定、结算都在这里完成。
 *  - 每个客户端收到的是经过 `buildView()` 投影后的视图，其他玩家的手牌
 *    在服务端就被剔除，客户端即使被篡改也无法获取。
 *  - 所有定时（质疑倒计时、出牌超时、揭牌公示）都由服务端时钟驱动。
 */

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { Server, type Socket } from 'socket.io';

import {
  advanceAfterReveal,
  applyChallenge,
  buildView,
  declineChallenge,
  handleTimeout,
  passTurn,
  isGiftKind,
  isBotLevel,
  BOT_LEVEL_LABEL,
  BOT_NAMES,
  normalizeRoomCode,
  QUICK_PHRASES,
  TAUNT_PHRASES,
  TALK_MAX_LENGTH,
  removePlayer,
  normalizeRanks,
  playCards,
  previewDeal,
  RANKS,
  validateNickname,
  type AckResponse,
  type ClientToServerEvents,
  type GameError,
  type GameErrorCode,
  type GameState,
  type GameView,
  type GiftKind,
  type InterServerEvents,
  type JoinResult,
  type RoomSnapshot,
  type RuleEvent,
  type ServerToClientEvents,
  type SocketData,
  type TimeoutKind,
} from '@bluff-cards/shared';

import { loadConfig, type ServerConfig } from './config.js';
import { createBotDirector } from './bots.js';
import { AI_BOT_NAMES } from './persona.js';
import { newPlayerId, newRoomCode, newSessionToken, safeEqual } from './ids.js';
import {
  resetRoomToLobby,
  RoomStore,
  sanitizeConfig,
  startGameForRoom,
  toSnapshot,
  uniqueNickname,
  type RoomPlayerRecord,
  type RoomRecord,
} from './room.js';

type AppSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

type AppServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface CreateAppOptions {
  config?: ServerConfig;
  /** 是否托管前端静态文件 */
  serveClient?: boolean;
}

export interface AppInstance {
  app: express.Express;
  httpServer: ReturnType<typeof createServer>;
  io: AppServer;
  store: RoomStore;
  config: ServerConfig;
  /** 供测试使用：直接读取房间（含服务端机密信息） */
  getRoom(code: string): RoomRecord | undefined;
  /** 关闭服务器并清理所有定时器 */
  close(): Promise<void>;
  /** 测试钩子：直接构造局面后重新广播，让客户端同步到新状态 */
  rebroadcast(code: string): void;
  /** 通知所有房间服务器即将关闭 */
  notifyShutdown(): void;
}

/* -------------------------------------------------------------------------- */
/*                                   工具                                      */
/* -------------------------------------------------------------------------- */

function errorOf(code: GameErrorCode, message: string): GameError {
  return { code, message };
}

function ok<T>(data: T): AckResponse<T> {
  return { ok: true, data };
}

function fail<T>(code: GameErrorCode, message: string): AckResponse<T> {
  return { ok: false, error: errorOf(code, message) };
}

/* -------------------------------------------------------------------------- */
/*                                应用创建                                     */
/* -------------------------------------------------------------------------- */

export function createApp(options: CreateAppOptions = {}): AppInstance {
  const config = options.config ?? loadConfig();
  const app = express();
  const httpServer = createServer(app);
  const store = new RoomStore();

  const io: AppServer = new Server(httpServer, {
    cors: {
      origin: config.corsOrigin,
      methods: ['GET', 'POST'],
      credentials: true,
    },
    // WebSocket 优先，长轮询兜底（部分企业网络会阻断 WS）
    transports: ['websocket', 'polling'],
    pingInterval: 20_000,
    pingTimeout: 25_000,
    maxHttpBufferSize: 1e6,
  });

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(express.json({ limit: '64kb' }));

  /** 每名玩家当前的 socket 集合（支持多标签页） */
  const roomCodeByPlayer = new Map<string, string>();
  const playerIdBySocket = new Map<string, string>();
  /** 定时器：房间码 -> 定时器句柄 */
  const timers = new Map<string, NodeJS.Timeout>();
  /** 频率限制：socket id -> 时间窗口内的调用时间戳 */
  const rateBuckets = new Map<string, number[]>();
  /** 待清理的断线玩家：`roomCode:playerId` -> 定时器 */
  const disconnectTimers = new Map<string, NodeJS.Timeout>();
  /** 互动冷却：playerId -> 上次发送时间 */
  const socialAt = new Map<string, number>();
  const talkAt = new Map<string, number>();
  /** 创建房间频率：客户端地址 -> 最近创建时间戳 */
  const createBuckets = new Map<string, number[]>();
  /** 电脑玩家调度器（dispatch 等是函数声明，已提升，可直接引用） */
  const bots = createBotDirector({
    dispatch: (room, fn) => dispatch(room, fn),
    gift: emitGift,
    chat: emitChat,
    scale: config.botThinkScale,
    llm: config.llm,
  });

  /**
   * 客户端真实地址。只有直连方是本机（Caddy / Nginx 反向代理）时才信任
   * X-Forwarded-For，避免公网客户端伪造该头绕过限制。
   */
  function clientIp(socket: AppSocket): string {
    const direct = socket.handshake.address ?? '';
    const isLoopback = /^(::1|127\.|::ffff:127\.)/.test(direct);
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    if (isLoopback && typeof forwarded === 'string' && forwarded) {
      return forwarded.split(',')[0]!.trim();
    }
    return direct;
  }

  // ---------------------------------------------------------------- 健康检查
  app.get('/healthz', (_req, res) => {
    res.json({
      ok: true,
      rooms: store.size,
      uptime: Math.round(process.uptime()),
      now: Date.now(),
    });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      serverNow: Date.now(),
      limits: {
        minPlayers: 2,
        maxPlayers: 6,
      },
      features: {
        /** 是否提供「AI 大模型」电脑玩家 */
        llmBots: Boolean(config.llm),
      },
    });
  });

  /** 房间是否存在（供邀请链接落地页提前提示） */
  app.get('/api/room/:code', (req, res) => {
    const code = normalizeRoomCode(String(req.params.code ?? ''));
    const room = store.get(code);
    if (!room) {
      res.status(404).json({ ok: false, error: '房间不存在或已关闭' });
      return;
    }
    const snapshot = toSnapshot(room);
    res.json({
      ok: true,
      code: room.code,
      status: room.status,
      playerCount: snapshot.players.length,
      maxPlayers: 6,
    });
  });

  // ------------------------------------------------------- 前端静态文件托管
  //
  // 优先级：显式传入的 serveClient 选项 > SERVE_CLIENT_DIR 环境变量 >
  // 默认构建目录（packages/client/dist）。
  // 这样 `npm run build && npm start` 开箱即可访问页面，
  // 不需要额外配置任何环境变量。
  const defaultClientDir = path.resolve(__dirname, '../../client/dist');
  const clientDir = config.serveClientDir ?? defaultClientDir;
  const serveClient = options.serveClient ?? true;

  if (serveClient && existsSync(clientDir)) {
    app.use(
      express.static(clientDir, {
        index: false,
        setHeaders(res, filePath) {
          // 带 hash 的静态资源可以长期缓存
          if (/\.(js|css|woff2?|png|svg|webp|ico)$/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          }
        },
      }),
    );
    // SPA 回退：所有非 API 路径都返回 index.html（支持 /room/XXXXXX 直接访问）
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
    console.log(`[bluff-cards] 已托管前端静态文件：${clientDir}`);
  } else if (serveClient) {
    console.warn(
      `[bluff-cards] 未找到前端构建目录（${clientDir}），仅提供 API 与 WebSocket。` +
        '请先执行 npm run build，或设置 SERVE_CLIENT_DIR 指向前端构建产物。',
    );
  }

  /* ------------------------------------------------------------------ */
  /*                          房间与广播工具                             */
  /* ------------------------------------------------------------------ */

  function requireRoom(socket: AppSocket): RoomRecord | null {
    const code = socket.data.roomCode;
    if (!code) return null;
    const room = store.get(code);
    if (!room) return null;
    if (!room.players.has(socket.data.playerId ?? '')) return null;
    return room;
  }

  function broadcastRoom(room: RoomRecord): void {
    room.lastActivityAt = Date.now();
    // 每个玩家看到的房间快照是相同的（手牌数量对所有人公开）
    const snapshot = toSnapshot(room);
    io.to(room.code).emit('room:state', snapshot);
  }

  /** 广播游戏视图：每名玩家收到的内容不同，必须逐一发送 */
  function broadcastGame(room: RoomRecord): void {
    const game = room.game;
    if (!game) return;
    const now = Date.now();
    for (const player of room.players.values()) {
      // 对局结束后才进房的玩家不在本局座位里：不给他推送对局视图，留在房间界面
      if (!game.order.includes(player.id)) continue;
      const view = buildView(game, player.id, now);
      for (const socketId of player.socketIds) {
        io.to(socketId).emit('game:state', view);
      }
    }
    // 房间快照里的手牌数量需要同步更新
    broadcastRoom(room);
    // 电脑玩家看到新局面后安排思考
    bots.onState(room);
  }

  function broadcastEvents(room: RoomRecord, events: RuleEvent[]): void {
    for (const event of events) {
      io.to(room.code).emit('game:event', event);
    }
    bots.onEvents(room, events);
  }

  function emitGift(room: RoomRecord, fromId: string, targetId: string, kind: GiftKind): void {
    io.to(room.code).emit('player:gift', { id: newPlayerId(), fromId, targetId, kind });
  }

  function emitChat(room: RoomRecord, fromId: string, phrase: number, text?: string): void {
    io.to(room.code).emit('player:chat', { id: newPlayerId(), fromId, phrase, ...(text ? { text } : {}) });
  }

  function clearTimer(code: string): void {
    const handle = timers.get(code);
    if (handle) {
      clearTimeout(handle);
      timers.delete(code);
    }
  }

  function clearDisconnectTimer(code: string, playerId: string): void {
    const key = `${code}:${playerId}`;
    const handle = disconnectTimers.get(key);
    if (handle) {
      clearTimeout(handle);
      disconnectTimers.delete(key);
    }
  }

  function destroyRoom(room: RoomRecord, reason: string): void {
    io.to(room.code).emit('room:closed', { reason });
    clearTimer(room.code);
    bots.forgetRoom(room);
    for (const player of room.players.values()) {
      clearDisconnectTimer(room.code, player.id);
      roomCodeByPlayer.delete(player.id);
      socialAt.delete(player.id);
      for (const socketId of player.socketIds) {
        playerIdBySocket.delete(socketId);
        const target = io.sockets.sockets.get(socketId);
        if (target) {
          target.data.playerId = undefined;
          target.data.roomCode = undefined;
          target.leave(room.code);
        }
      }
      player.socketIds.clear();
    }
    store.delete(room.code);
    console.log(`[房间 ${room.code}] 已销毁（${reason}），当前房间数 ${store.size}`);
  }

  /**
   * 依据当前游戏阶段安排下一个定时器。
   *
   * 时间只有一个来源：服务端。客户端只显示由 `deadline` 推导出的剩余秒数。
   */
  function scheduleTimer(room: RoomRecord): void {
    clearTimer(room.code);
    const game = room.game;
    if (!game || game.phase === 'GAME_OVER') return;

    let kind: TimeoutKind | null = null;
    let expectedPhase: GameState['phase'] | null = null;
    let playerId = '';
    let delay = 0;

    if (game.phase === 'CHALLENGE_WINDOW' && game.challenge) {
      kind = 'CHALLENGE_WINDOW';
      expectedPhase = 'CHALLENGE_WINDOW';
      delay = Math.max(0, game.challenge.deadline - Date.now());
    } else if (game.phase === 'PLAYER_TURN' && game.currentPlayerId) {
      kind = 'PLAYER_TURN';
      expectedPhase = 'PLAYER_TURN';
      playerId = game.currentPlayerId;
      const offline = !game.onlinePlayerIds.includes(playerId);
      // 断线玩家不给 60 秒：缩短为 5 秒，避免整桌干等
      const budget = offline ? Math.min(5_000, config.turnTimeoutMs) : config.turnTimeoutMs;
      delay = Math.max(0, budget);
    } else if (game.phase === 'REVEAL_RESULT') {
      kind = 'REVEAL_RESULT';
      expectedPhase = 'REVEAL_RESULT';
      delay = Math.max(0, (game.deadline ?? Date.now()) - Date.now());
    }

    if (!kind || !expectedPhase) return;

    const scheduledKind = kind;
    const scheduledPhase = expectedPhase;
    const scheduledPlayerId = playerId;
    const handle = setTimeout(() => {
      timers.delete(room.code);
      const current = room.game;
      // 状态已经变化（例如玩家抢先操作）则丢弃这次定时器
      if (!current || current.phase !== scheduledPhase) return;
      if (scheduledKind === 'PLAYER_TURN' && current.currentPlayerId !== scheduledPlayerId) {
        return;
      }
      dispatch(room, (state) =>
        handleTimeout(state, scheduledKind, scheduledPlayerId, Date.now()),
      );
    }, delay);
    timers.set(room.code, handle);
  }

  /**
   * 统一的「规则引擎 -> 服务端状态 -> 广播」通道。
   *
   * 任何来自客户端或定时器的操作都必须经过这里，保证：
   *  1. 失败的操作绝不修改房间状态；
   *  2. 成功的操作一定被广播；
   *  3. 定时器永远依据最新状态重新安排。
   */
  function dispatch(
    room: RoomRecord,
    fn: (state: GameState) => ReturnType<typeof playCards>,
  ): ReturnType<typeof playCards> {
    if (!room.game) {
      return { ok: false, error: errorOf('INVALID_PHASE', '当前没有进行中的对局') };
    }
    const result = fn(room.game);
    if (!result.ok) return result;

    room.game = result.state;
    if (result.state.phase === 'GAME_OVER') {
      room.status = 'finished';
    }
    broadcastEvents(room, result.events);
    broadcastGame(room);
    scheduleTimer(room);
    return result;
  }

  /** 发送规则事件（不改变状态的事件，例如玩家放弃质疑） */
  function emitEvents(room: RoomRecord, events: RuleEvent[]): void {
    broadcastEvents(room, events);
  }

  /* ------------------------------------------------------------------ */
  /*                        会话 / 连接管理                              */
  /* ------------------------------------------------------------------ */

  function attachPlayer(
    socket: AppSocket,
    room: RoomRecord,
    player: RoomPlayerRecord,
    isResume: boolean,
  ): JoinResult {
    socket.data.playerId = player.id;
    socket.data.roomCode = room.code;
    playerIdBySocket.set(socket.id, player.id);
    roomCodeByPlayer.set(player.id, room.code);

    player.socketIds.add(socket.id);
    player.status = 'online';
    player.disconnectedAt = null;
    clearDisconnectTimer(room.code, player.id);

    void socket.join(room.code);

    // 重连后把玩家重新标记为对局内在线：否则服务端会一直按「断线」处理
    // （出牌时限被缩短为 5 秒、其他人看到他显示为断线）
    if (room.game && room.game.order.includes(player.id) && !room.game.onlinePlayerIds.includes(player.id)) {
      room.game = {
        ...room.game,
        onlinePlayerIds: [...room.game.onlinePlayerIds, player.id],
      };
    }

    const game = room.game;
    const view: GameView | null =
      game && game.order.includes(player.id) ? buildView(game, player.id, Date.now()) : null;

    if (isResume) {
      console.log(`[房间 ${room.code}] ${player.nickname} 重新连接`);
    }

    // 有人回来/加入后可能让房间重新活跃；对局中的断线代打需要重新计时
    scheduleTimer(room);

    return {
      room: toSnapshot(room),
      playerId: player.id,
      sessionToken: player.sessionToken,
      game: view,
      serverNow: Date.now(),
    };
  }

  function detachSocket(socket: AppSocket, reason: 'disconnect' | 'leave'): void {
    const playerId = socket.data.playerId ?? playerIdBySocket.get(socket.id);
    const code = socket.data.roomCode ?? (playerId ? roomCodeByPlayer.get(playerId) : undefined);
    playerIdBySocket.delete(socket.id);
    if (!playerId || !code) return;

    const room = store.get(code);
    if (!room) return;

    const player = room.players.get(playerId);
    if (reason === 'leave') {
      // 主动退出：立即移除（房主退出 -> 整个房间销毁）
      if (player) removePlayerFromRoom(room, playerId, '主动离开');
      return;
    }
    if (player) {
      player.socketIds.delete(socket.id);
      if (player.socketIds.size === 0) {
        player.status = 'offline';
        player.disconnectedAt = Date.now();
        // 同步进游戏状态，供界面显示「断线」以及缩短代打等待
        if (room.game) {
          room.game = {
            ...room.game,
            onlinePlayerIds: room.game.onlinePlayerIds.filter((id) => id !== playerId),
          };
        }
        broadcastRoom(room);
        broadcastGame(room);
        scheduleTimer(room);

        // 断线保留期结束后仍未回来 -> 按离开处理
        clearDisconnectTimer(code, playerId);
        const handle = setTimeout(() => {
          disconnectTimers.delete(`${code}:${playerId}`);
          const current = store.get(code);
          const currentPlayer = current?.players.get(playerId);
          if (!current || !currentPlayer || currentPlayer.socketIds.size > 0) return;
          removePlayerFromRoom(current, playerId, '未在保留时间内重新连接');
        }, config.disconnectGraceMs);
        disconnectTimers.set(`${code}:${playerId}`, handle);
      }
    }
  }

  /**
   * 把玩家从房间移除，并处理房主交接、房间回收、对局中断等边界情况。
   *
   * 对局中如果有玩家离开：该玩家直接退出对局 —— 其手牌移出游戏，
   * 若轮到他则立即转移回合；若只剩 1 人则对局结束。
   */
  function removePlayerFromRoom(room: RoomRecord, playerId: string, reason: string): void {
    const player = room.players.get(playerId);
    if (!player) return;

    if (room.hostId === playerId) {
      destroyRoom(room, '房主已退出，房间已关闭');
      return;
    }

    clearDisconnectTimer(room.code, playerId);
    for (const socketId of player.socketIds) {
      playerIdBySocket.delete(socketId);
      const target = io.sockets.sockets.get(socketId);
      if (target) {
        target.data.playerId = undefined;
        target.data.roomCode = undefined;
        target.leave(room.code);
      }
    }
    player.socketIds.clear();
    room.players.delete(playerId);
    roomCodeByPlayer.delete(playerId);
    socialAt.delete(playerId);
    bots.forgetPlayer(playerId);

    console.log(
      `[房间 ${room.code}] ${player.nickname} 离开（${reason}），剩余 ${room.players.size} 人`,
    );

    if (room.players.size === 0 || [...room.players.values()].every((p) => p.isBot)) {
      clearTimer(room.code);
      bots.forgetRoom(room);
      store.delete(room.code);
      console.log(`[房间 ${room.code}] 已回收`);
      return;
    }

    if (room.game && room.status === 'playing') {
      // 交给纯规则引擎处理：牌不会凭空消失，回合也不会卡死
      dispatch(room, (state) => removePlayer(state, playerId, Date.now()));
    } else if (room.game) {
      // 已结束的对局：只把他从结果展示的座位里移除，避免残留头像
      room.game = {
        ...room.game,
        order: room.game.order.filter((id) => id !== playerId),
        version: room.game.version + 1,
      };
    }

    broadcastRoom(room);
    if (room.game) broadcastGame(room);
  }

  /* ------------------------------------------------------------------ */
  /*                            频率限制                                 */
  /* ------------------------------------------------------------------ */

  function isRateLimited(socket: AppSocket): boolean {
    const now = Date.now();
    const bucket = rateBuckets.get(socket.id) ?? [];
    const recent = bucket.filter((timestamp) => now - timestamp < config.rateLimitWindowMs);
    recent.push(now);
    rateBuckets.set(socket.id, recent);
    return recent.length > config.rateLimitMax;
  }

  /* ------------------------------------------------------------------ */
  /*                           Socket 事件                               */
  /* ------------------------------------------------------------------ */

  io.on('connection', (socket: AppSocket) => {
    console.log(`[连接] ${socket.id}`);

    /** 统一包装：限流 + 异常兜底 + 错误回执 */
    function handle<T>(
      ack: ((res: AckResponse<T>) => void) | undefined,
      fn: () => AckResponse<T>,
    ): void {
      if (isRateLimited(socket)) {
        const error = errorOf('RATE_LIMITED', '操作过于频繁，请稍后再试');
        ack?.(fail('RATE_LIMITED', error.message));
        socket.emit('app:error', error);
        return;
      }
      try {
        const result = fn();
        if (result.ok) {
          const code = socket.data.roomCode;
          const room = code ? store.get(code) : undefined;
          if (room) room.lastHumanActionAt = Date.now();
        }
        // 错误只通过 ack 回给发起者：如果同时再 emit app:error，
        // 客户端会收到两条一样的提示（界面出现重复 toast）。
        ack?.(result);
      } catch (error) {
        // 绝不静默吞掉错误：记录完整堆栈并回执客户端
        console.error('[未捕获的 socket 处理器异常]', error);
        const message = error instanceof Error ? error.message : '服务器内部错误';
        ack?.(fail('INTERNAL_ERROR', message));
        socket.emit('app:error', errorOf('INTERNAL_ERROR', message));
      }
    }

    /* ---------------------------- 创建房间 ---------------------------- */
    socket.on('room:create', (payload, ack) => {
      handle(ack, () => {
        const nickname = validateNickname(payload?.nickname ?? '');
        if (!nickname.valid) {
          return fail<JoinResult>('INVALID_NICKNAME', nickname.error ?? '昵称不合法');
        }
        if (socket.data.roomCode) {
          return fail<JoinResult>('NOT_IN_ROOM', '你已经在一个房间里了');
        }
        if (store.size >= config.maxRooms) {
          return fail<JoinResult>('RATE_LIMITED', '服务器房间数已达上限，请稍后再试');
        }
        const ip = clientIp(socket);
        if (config.maxRoomsPerIp > 0 && store.countByIp(ip) >= config.maxRoomsPerIp) {
          return fail<JoinResult>('RATE_LIMITED', '你创建的房间太多了，请先关闭不用的房间');
        }
        const now = Date.now();
        const recentCreates = (createBuckets.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
        if (config.maxRoomsPerIp > 0 && recentCreates.length >= config.maxRoomsPerIp * 3) {
          return fail<JoinResult>('RATE_LIMITED', '创建房间过于频繁，请稍后再试');
        }
        recentCreates.push(now);
        createBuckets.set(ip, recentCreates);

        const player: RoomPlayerRecord = {
          id: newPlayerId(),
          nickname: nickname.value,
          sessionToken: newSessionToken(),
          isHost: true,
          isReady: false,
          status: 'online',
          joinedAt: Date.now(),
          socketIds: new Set([socket.id]),
          disconnectedAt: null,
        };

        const room = store.create(newRoomCode, player, payload?.config, ip);
        const result = attachPlayer(socket, room, player, false);
        console.log(`[房间 ${room.code}] 由 ${player.nickname} 创建`);
        broadcastRoom(room);
        return ok(result);
      });
    });

    /* ----------------------------- 加入房间 --------------------------- */
    socket.on('room:join', (payload, ack) => {
      handle(ack, () => {
        if (socket.data.roomCode) {
          return fail<JoinResult>('INVALID_SESSION', '请先退出当前房间');
        }
        const nickname = validateNickname(payload?.nickname ?? '');
        if (!nickname.valid) {
          return fail<JoinResult>('INVALID_NICKNAME', nickname.error ?? '昵称不合法');
        }
        const code = normalizeRoomCode(String(payload?.roomCode ?? ''));
        const room = store.get(code);
        if (!room) {
          return fail<JoinResult>('ROOM_NOT_FOUND', '房间不存在或已关闭');
        }
        if (room.players.size >= 6) {
          return fail<JoinResult>('ROOM_FULL', '房间已满（最多 6 人）');
        }
        if (room.status === 'playing') {
          return fail<JoinResult>('ROOM_IN_PROGRESS', '该房间正在对局中，暂时无法加入');
        }

        const player: RoomPlayerRecord = {
          id: newPlayerId(),
          nickname: uniqueNickname(room, nickname.value),
          sessionToken: newSessionToken(),
          isHost: false,
          isReady: false,
          status: 'online',
          joinedAt: Date.now(),
          socketIds: new Set([socket.id]),
          disconnectedAt: null,
        };
        room.players.set(player.id, player);

        const result = attachPlayer(socket, room, player, false);
        console.log(`[房间 ${room.code}] ${player.nickname} 加入，共 ${room.players.size} 人`);
        broadcastRoom(room);
        return ok(result);
      });
    });

    /* ------------------------- 断线重连 / 刷新 ------------------------ */
    socket.on('room:resume', (payload, ack) => {
      handle(ack, () => {
        if (socket.data.roomCode) {
          return fail<JoinResult>('INVALID_SESSION', '请先退出当前房间');
        }
        const code = normalizeRoomCode(String(payload?.roomCode ?? ''));
        const playerId = String(payload?.playerId ?? '');
        const token = String(payload?.sessionToken ?? '');

        const room = store.get(code);
        if (!room) return fail<JoinResult>('ROOM_NOT_FOUND', '房间不存在或已关闭');

        const player = room.players.get(playerId);
        if (!player) {
          return fail<JoinResult>('INVALID_SESSION', '你的席位已失效，请重新加入房间');
        }
        // 恒定时间比较，避免时序侧信道
        if (!safeEqual(player.sessionToken, token)) {
          return fail<JoinResult>('INVALID_SESSION', '会话校验失败，请重新加入房间');
        }
        // 防止「刷新页面重复加入」造成的同一玩家多份席位：
        // 同一会话只允许保留一个活跃连接，旧的连接会被顶掉。
        if (player.socketIds.size > 0) {
          for (const oldSocketId of player.socketIds) {
            const oldSocket = io.sockets.sockets.get(oldSocketId);
            if (oldSocket) {
              oldSocket.emit('app:error', errorOf('INVALID_SESSION', '你的账号在其他标签页重新连接了'));
              oldSocket.data.playerId = undefined;
              oldSocket.data.roomCode = undefined;
              oldSocket.disconnect(true);
            }
            playerIdBySocket.delete(oldSocketId);
          }
          player.socketIds.clear();
        }

        const result = attachPlayer(socket, room, player, true);
        broadcastRoom(room);
        if (room.game) broadcastGame(room);
        return ok(result);
      });
    });

    /* ------------------------------ 离开 ------------------------------ */
    socket.on('room:leave', (ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId;
        if (!room || !playerId) {
          return fail<null>('NOT_IN_ROOM', '你当前不在任何房间中');
        }
        socket.leave(room.code);
        detachSocket(socket, 'leave');
        socket.data.playerId = undefined;
        socket.data.roomCode = undefined;
        return ok(null);
      });
    });

    /** 互动冷却：太快的连续发送直接拒绝（客户端也会做节流） */
    /** 打字对鲸鱼娘说话：每人 4 秒一句 */
    function talkThrottled(playerId: string): boolean {
      const now = Date.now();
      if (now - (talkAt.get(playerId) ?? 0) < 4_000) return true;
      talkAt.set(playerId, now);
      return false;
    }

    function socialThrottled(playerId: string): boolean {
      const now = Date.now();
      const last = socialAt.get(playerId) ?? 0;
      if (now - last < config.socialCooldownMs) return true;
      socialAt.set(playerId, now);
      return false;
    }

    socket.on('player:gift', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const fromId = socket.data.playerId;
        if (!room || !fromId) return fail<null>('NOT_IN_ROOM', '你当前不在任何房间中');
        const targetId = typeof payload?.targetId === 'string' ? payload.targetId : '';
        const kind = payload?.kind;
        if (!room.players.has(targetId) || targetId === fromId || !isGiftKind(kind)) {
          return fail<null>('INVALID_CONFIG', '互动对象或表情无效');
        }
        if (socialThrottled(fromId)) return fail<null>('RATE_LIMITED', '慢一点，手速太快啦');
        emitGift(room, fromId, targetId, kind);
        bots.onGift(room, fromId, targetId, kind);
        return ok(null);
      });
    });

    socket.on('player:chat', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const fromId = socket.data.playerId;
        if (!room || !fromId) return fail<null>('NOT_IN_ROOM', '你当前不在任何房间中');
        // 对某位玩家吐槽（预设短句）
        if (payload?.taunt !== undefined) {
          const taunt = Number(payload.taunt);
          const targetId = String(payload.targetId ?? '');
          const target = room.players.get(targetId);
          const entry = TAUNT_PHRASES[taunt];
          if (!Number.isInteger(taunt) || !entry || !target || targetId === fromId) {
            return fail<null>('INVALID_CONFIG', '吐槽对象或内容无效');
          }
          if (entry.whale && target.botLevel !== 'ai') return fail<null>('INVALID_CONFIG', '这句只能对鲸鱼娘说');
          if (socialThrottled(fromId)) return fail<null>('RATE_LIMITED', '慢一点，手速太快啦');
          io.to(room.code).emit('player:chat', { id: newPlayerId(), fromId, phrase: -1, taunt, targetId });
          bots.onTalk(room, fromId, targetId, entry.text);
          return ok(null);
        }
        const phrase = Number(payload?.phrase);
        if (!Number.isInteger(phrase) || phrase < 0 || phrase >= QUICK_PHRASES.length) {
          return fail<null>('INVALID_CONFIG', '快捷语无效');
        }
        if (socialThrottled(fromId)) return fail<null>('RATE_LIMITED', '慢一点，手速太快啦');
        io.to(room.code).emit('player:chat', { id: newPlayerId(), fromId, phrase });
        return ok(null);
      });
    });

    /* ----------------------- 打字对鲸鱼娘说话 ------------------------ */
    socket.on('player:talk', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const fromId = socket.data.playerId;
        if (!room || !fromId) return fail<null>('NOT_IN_ROOM', '你当前不在任何房间中');
        const target = room.players.get(String(payload?.targetId ?? ''));
        if (!target || target.botLevel !== 'ai' || !config.llm) {
          return fail<null>('INVALID_CONFIG', '只能打字对 AI 大模型玩家说话');
        }
        const text = String(payload?.text ?? '')
          .replace(/[\u0000-\u001f\u007f]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, TALK_MAX_LENGTH);
        if (!text) return fail<null>('INVALID_CONFIG', '说点什么吧');
        if (talkThrottled(fromId)) return fail<null>('RATE_LIMITED', '让她先回完上一句');
        io.to(room.code).emit('player:chat', { id: newPlayerId(), fromId, phrase: -1, text, targetId: target.id });
        bots.onTalk(room, fromId, target.id, text);
        return ok(null);
      });
    });

    /* --------------------------- 修改配置 ----------------------------- */
    socket.on('room:config', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room) return fail<RoomSnapshot>('NOT_IN_ROOM', '你当前不在任何房间中');
        if (room.hostId !== playerId) {
          return fail<RoomSnapshot>('NOT_HOST', '只有房主可以修改游戏配置');
        }
        if (room.status === 'playing') {
          return fail<RoomSnapshot>('GAME_ALREADY_RUNNING', '对局进行中，无法修改配置');
        }

        // 先清洗客户端的原始输入，再与现有配置合并：
        // 非法字段被丢弃，越界数值被收敛，房主无法写入破坏性配置。
        const incoming = sanitizeConfig(payload?.config);
        const merged = { ...room.config, ...incoming };
        // 规范化点数顺序与去重
        if (Array.isArray(merged.enabledRanks)) {
          merged.enabledRanks = normalizeRanks(merged.enabledRanks);
        }
        room.config = merged;
        room.lastActivityAt = Date.now();
        broadcastRoom(room);
        return ok(toSnapshot(room));
      });
    });

    /* ---------------------------- 准备状态 ---------------------------- */
    socket.on('player:ready', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const player = room?.players.get(socket.data.playerId ?? '');
        if (!room || !player) return fail<RoomSnapshot>('NOT_IN_ROOM', '你当前不在任何房间中');
        if (room.status === 'playing') {
          return fail<RoomSnapshot>('GAME_ALREADY_RUNNING', '对局进行中');
        }
        player.isReady = Boolean(payload?.ready);
        broadcastRoom(room);
        return ok(toSnapshot(room));
      });
    });

    /* ---------------------------- 移除玩家 ---------------------------- */
    socket.on('room:kick', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room) return fail<null>('NOT_IN_ROOM', '你当前不在任何房间中');
        if (room.hostId !== playerId) return fail<null>('NOT_HOST', '只有房主可以移除玩家');
        if (room.status === 'playing') {
          return fail<null>('GAME_ALREADY_RUNNING', '对局进行中无法移除玩家');
        }
        const targetId = String(payload?.playerId ?? '');
        if (targetId === playerId) return fail<null>('INVALID_CONFIG', '房主不能移除自己');
        const target = room.players.get(targetId);
        if (!target) return fail<null>('NOT_IN_ROOM', '该玩家不在房间中');

        for (const socketId of target.socketIds) {
          io.to(socketId).emit('room:kicked');
        }
        removePlayerFromRoom(room, targetId, '被房主移出');
        broadcastRoom(room);
        return ok(null);
      });
    });

    /* --------------------------- 添加电脑玩家 -------------------------- */
    socket.on('room:addBot', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room) return fail<RoomSnapshot>('NOT_IN_ROOM', '你当前不在任何房间中');
        if (room.hostId !== playerId) return fail<RoomSnapshot>('NOT_HOST', '只有房主可以添加电脑玩家');
        if (room.status === 'playing') {
          return fail<RoomSnapshot>('GAME_ALREADY_RUNNING', '对局进行中，无法添加电脑玩家');
        }
        if (room.players.size >= 6) return fail<RoomSnapshot>('ROOM_FULL', '房间已满（最多 6 人）');
        const level = isBotLevel(payload?.level) ? payload.level : 'normal';
        if (level === 'ai' && !config.llm) {
          return fail<RoomSnapshot>('INVALID_CONFIG', '服务器没有配置大模型，暂时不能添加 AI 大模型玩家');
        }
        const taken = new Set([...room.players.values()].map((p) => p.nickname));
        const pool: readonly string[] = level === 'ai' ? AI_BOT_NAMES : BOT_NAMES;
        const free = pool.filter((name) => !taken.has(name));
        const base = free[Math.floor(Math.random() * free.length)] ?? '电脑';
        const bot: RoomPlayerRecord = {
          id: newPlayerId(),
          nickname: uniqueNickname(room, base),
          sessionToken: newSessionToken(),
          isHost: false,
          isReady: true,
          status: 'online',
          joinedAt: Date.now(),
          socketIds: new Set(),
          disconnectedAt: null,
          isBot: true,
          botLevel: level,
        };
        room.players.set(bot.id, bot);
        console.log(
          `[房间 ${room.code}] 添加电脑玩家 ${bot.nickname}（${BOT_LEVEL_LABEL[level]}），共 ${room.players.size} 人`,
        );
        broadcastRoom(room);
        return ok(toSnapshot(room));
      });
    });

    /* ---------------------------- 关闭房间 ---------------------------- */
    socket.on('room:close', (ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room) return fail<null>('NOT_IN_ROOM', '你当前不在任何房间中');
        if (room.hostId !== playerId) return fail<null>('NOT_HOST', '只有房主可以关闭房间');

        destroyRoom(room, '房主关闭了房间');
        console.log(`[房间 ${room.code}] 被房主关闭`);
        return ok(null);
      });
    });

    /* ---------------------------- 开始游戏 ---------------------------- */
    socket.on('room:start', (ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room) return fail<RoomSnapshot>('NOT_IN_ROOM', '你当前不在任何房间中');
        if (room.hostId !== playerId) return fail<RoomSnapshot>('NOT_HOST', '只有房主可以开始游戏');
        if (room.status === 'playing') {
          return fail<RoomSnapshot>('GAME_ALREADY_RUNNING', '当前房间已有进行中的对局');
        }

        const players = [...room.players.values()];
        if (players.length < 2) {
          return fail<RoomSnapshot>('NOT_ENOUGH_PLAYERS', '至少需要 2 名玩家才能开始游戏');
        }
        if (players.length > 6) {
          return fail<RoomSnapshot>('TOO_MANY_PLAYERS', '房间最多容纳 6 名玩家');
        }
        const notReady = players.filter((player) => !player.isReady && !player.isHost);
        if (notReady.length > 0) {
          return fail<RoomSnapshot>(
            'NOT_READY',
            `还有玩家未准备：${notReady.map((player) => player.nickname).join('、')}`,
          );
        }

        const preview = previewDeal(room.config, players.length);
        if (!preview.valid) {
          return fail<RoomSnapshot>('INVALID_CONFIG', preview.errors.join('；'));
        }

        try {
          startGameForRoom(room, {
            revealDurationMs: config.revealDurationMs,
            turnTimeoutMs: config.turnTimeoutMs,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : '开局失败';
          return fail<RoomSnapshot>('INVALID_CONFIG', message);
        }

        console.log(
          `[房间 ${room.code}] 开始对局：${players.length} 人，${preview.deckSize} 张牌，每人 ${preview.handSize} 张`,
        );

        // 先播发牌动画事件，再下发各自的视图
        broadcastEvents(room, [
          {
            type: 'GAME_STARTED',
            order: room.game!.order,
            handSize: preview.handSize,
            discardedCount: room.game!.discardedCount,
            firstPlayerId: room.game!.firstPlayerId ?? null,
          },
        ]);
        broadcastGame(room);
        scheduleTimer(room);
        return ok(toSnapshot(room));
      });
    });

    /* ------------------------------ 出牌 ------------------------------ */
    socket.on('game:play', (payload, ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room || !room.game) {
          return fail<GameView>('INVALID_PHASE', '当前没有进行中的对局');
        }
        // 阶段与出牌权由规则引擎判断：质疑窗口中的下家也可以抢先跟牌

        // 幂等：同一 requestId 只处理一次，抵御网络重试造成的重复出牌
        const requestId =
          typeof payload?.requestId === 'string' ? payload.requestId.slice(0, 64) : '';
        if (requestId && room.processedRequestIds.has(requestId)) {
          return fail<GameView>('INVALID_PHASE', '该出牌请求已经处理过了');
        }

        // 手牌上限远小于 2000，超长数组直接截断，避免恶意大包消耗 CPU
        const cardIds = Array.isArray(payload?.cardIds)
          ? payload.cardIds.slice(0, 2000).map(String)
          : [];
        const claimedRank = payload?.claimedRank;
        if (typeof claimedRank !== 'string' || !RANKS.includes(claimedRank as never)) {
          return fail<GameView>('INVALID_RANK', '声明点数不合法');
        }
        // 回合规则：本回合的宣称由起手玩家定下，跟牌者不能改口
        const roundClaim = room.game.round?.claim;
        if (roundClaim && claimedRank !== roundClaim) {
          return fail<GameView>(
            'ROUND_CLAIM_MISMATCH',
            `本回合的宣称是 ${roundClaim}，只能跟 ${roundClaim}`,
          );
        }

        const result = dispatch(room, (state) =>
          playCards(state, playerId, cardIds, claimedRank, Date.now()),
        );
        if (!result.ok) return { ok: false as const, error: result.error };
        // 只记录成功的请求：被拒绝的出牌可以用同一个幂等键修正后重试
        if (requestId) {
          room.processedRequestIds.add(requestId);
          // 只保留最近的 200 个，避免无限增长
          if (room.processedRequestIds.size > 200) {
            const first = room.processedRequestIds.values().next().value;
            if (first) room.processedRequestIds.delete(first);
          }
        }
        return ok(buildView(room.game!, playerId, Date.now()));
      });
    });

    /* ------------------------------ 揭牌 ------------------------------ */
    socket.on('game:challenge', (ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room || !room.game) {
          return fail<GameView>('INVALID_PHASE', '当前没有进行中的对局');
        }
        // 并发安全：dispatch 同步执行，第一个有效请求立即锁定窗口，
        // 后续请求在引擎的 locked 检查处被拒绝，绝不会重复结算。
        const result = dispatch(room, (state) => applyChallenge(state, playerId, Date.now()));
        if (!result.ok) return { ok: false as const, error: result.error };
        return ok(buildView(room.game!, playerId, Date.now()));
      });
    });

    /* ---------------------------- 不揭牌 ------------------------------ */
    /* ------------------------------ 不出 ------------------------------ */
    socket.on('game:pass', (ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room || !room.game) {
          return fail<GameView>('INVALID_PHASE', '当前没有进行中的对局');
        }
        const result = dispatch(room, (state) => passTurn(state, playerId, Date.now()));
        if (!result.ok) return { ok: false as const, error: result.error };
        return ok(buildView(room.game!, playerId, Date.now()));
      });
    });

    socket.on('game:decline', (ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room || !room.game) {
          return fail<GameView>('INVALID_PHASE', '当前没有进行中的对局');
        }
        const result = dispatch(room, (state) =>
          declineChallenge(state, playerId, Date.now()),
        );
        if (!result.ok) return { ok: false as const, error: result.error };
        return ok(buildView(room.game!, playerId, Date.now()));
      });
    });

    /* -------------------------- 返回房间界面 -------------------------- */
    socket.on('game:returnToLobby', (ack) => {
      handle(ack, () => {
        const room = requireRoom(socket);
        const playerId = socket.data.playerId!;
        if (!room) return fail<RoomSnapshot>('NOT_IN_ROOM', '你当前不在任何房间中');
        if (room.hostId !== playerId) {
          return fail<RoomSnapshot>('NOT_HOST', '只有房主可以结束本局并返回房间');
        }
        if (room.status === 'playing') {
          return fail<RoomSnapshot>('GAME_ALREADY_RUNNING', '对局尚未结束');
        }
        clearTimer(room.code);
        resetRoomToLobby(room);
        // 通知所有客户端清除对局界面，回到房间等待界面
        broadcastEvents(room, [{ type: 'GAME_RESET' }]);
        broadcastRoom(room);
        return ok(toSnapshot(room));
      });
    });

    /* ---------------------------- 断开连接 ---------------------------- */
    socket.on('disconnect', (reason) => {
      console.log(`[断开] ${socket.id} (${reason})`);
      rateBuckets.delete(socket.id);
      detachSocket(socket, 'disconnect');
    });
  });

  /* ------------------------------------------------------------------ */
  /*                            房间空闲回收                              */
  /* ------------------------------------------------------------------ */

  const sweeper = setInterval(() => {
    const now = Date.now();
    // 过期的创建频率记录
    for (const [ip, times] of createBuckets) {
      if (times.every((t) => now - t > 10 * 60_000)) createBuckets.delete(ip);
    }
    for (const room of store.all()) {
      // 长时间没有任何真人操作（例如挂机、标签页忘了关）-> 自动关闭，避免残留对局
      if (now - room.lastHumanActionAt > config.roomInactiveTtlMs) {
        destroyRoom(room, '房间长时间无人操作，已自动关闭');
        continue;
      }
      const hasOnline = [...room.players.values()].some(
        (player) => player.socketIds.size > 0,
      );
      // 全部断线且超过空闲时间 -> 回收（对局状态无法恢复，只能结束）
      if (!hasOnline && now - room.lastActivityAt > config.roomIdleTtlMs) {
        clearTimer(room.code);
        bots.forgetRoom(room);
        for (const player of room.players.values()) {
          roomCodeByPlayer.delete(player.id);
          clearDisconnectTimer(room.code, player.id);
        }
        store.delete(room.code);
        console.log(`[房间 ${room.code}] 空闲超时，已回收`);
        continue;
      }
    }
  }, 60_000);
  sweeper.unref?.();

  /** 进程退出前通知所有房间（例如发布更新），避免玩家一直对着卡住的界面 */
  function notifyShutdown(): void {
    for (const room of store.all()) {
      io.to(room.code).emit('room:closed', { reason: '服务器正在更新维护，请稍后重新创建房间' });
    }
  }

  async function close(): Promise<void> {
    clearInterval(sweeper);
    bots.close();
    for (const handle of timers.values()) clearTimeout(handle);
    timers.clear();
    for (const handle of disconnectTimers.values()) clearTimeout(handle);
    disconnectTimers.clear();
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  }

  return {
    app,
    httpServer,
    io,
    store,
    config,
    getRoom: (code: string) => store.get(normalizeRoomCode(code)),
    /**
     * 把服务端状态重新广播给房间内所有客户端。
     *
     * 仅供测试使用：测试会直接构造某个局面（例如把某位玩家的手牌改成 1 张），
     * 直接改内存状态不会触发广播，客户端视图就会停在旧数据上。
     * 有了这个钩子，测试可以「改状态 → 重新广播 → 客户端拿到新局面」。
     */
    notifyShutdown,
    rebroadcast: (code: string) => {
      const room = store.get(normalizeRoomCode(code));
      if (!room) return;
      broadcastGame(room);
      broadcastRoom(room);
      scheduleTimer(room);
    },
    close,
  };
}

/* -------------------------------------------------------------------------- */
/*                                 启动入口                                    */
/* -------------------------------------------------------------------------- */

export async function startServer(): Promise<void> {
  const config = loadConfig();
  const instance = createApp({ config });

  await new Promise<void>((resolve) => {
    instance.httpServer.listen(config.port, config.host, () => resolve());
  });

  const address = instance.httpServer.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  console.log('');
  console.log('  🃏  Bluff Cards 服务端已启动');
  console.log(`      本地地址   http://localhost:${port}`);
  console.log(`      局域网     http://<你的内网IP>:${port}`);
  console.log(`      健康检查   http://localhost:${port}/healthz`);
  console.log(`      运行环境   ${config.nodeEnv}`);
  console.log(
    `      静态托管   ${
      config.serveClientDir ??
      path.resolve(__dirname, '../../client/dist') + '（默认目录）'
    }`,
  );
  console.log('');

  const shutdown = (signal: string) => {
    console.log(`\n收到 ${signal}，正在关闭服务器…`);
    instance.notifyShutdown();
    // 给广播一点时间送达，再关闭；最多 3 秒强制退出
    setTimeout(() => process.exit(0), 3000).unref();
    setTimeout(() => void instance.close().then(() => process.exit(0)), 300);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// 直接运行时启动；被测试 import 时不自动启动
const isMain = process.argv[1]
  ? path.resolve(process.argv[1]).startsWith(path.resolve(__dirname))
  : false;

if (isMain || process.env.BLUFF_CARDS_AUTOSTART === '1') {
  startServer().catch((error) => {
    console.error('服务端启动失败：', error);
    process.exit(1);
  });
}
