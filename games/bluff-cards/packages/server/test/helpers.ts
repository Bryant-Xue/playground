/**
 * 集成测试辅助工具：启动真实 HTTP + Socket.IO 服务，并创建真实客户端连接。
 *
 * 这些测试验证的是**真实联网路径**（WebSocket 消息收发），
 * 而不是直接调用游戏逻辑，因此可以覆盖同步、重连、并发等网络行为。
 */

import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import type { AddressInfo } from 'node:net';

import type {
  AckResponse,
  ClientToServerEvents,
  GameView,
  JoinResult,
  RoomSnapshot,
  RuleEvent,
  ServerToClientEvents,
} from '@bluff-cards/shared';

import { createApp, type AppInstance } from '../src/index.js';
import { loadConfig } from '../src/config.js';

export type TestClientSocket = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

export interface TestServer {
  instance: AppInstance;
  url: string;
  close(): Promise<void>;
}

/** 启动一个监听随机端口的测试服务端 */
export async function startTestServer(): Promise<TestServer> {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    HOST: '127.0.0.1',
    // 测试里会高频收发消息，放宽限流以免误伤（限流本身单独测试）
    RATE_LIMIT_MAX: '100000',
    DISCONNECT_GRACE_MS: '400',
    ROOM_IDLE_TTL_MS: '60000',
    // 揭牌公示默认 2.6 秒，几十个回合会把测试拖到超时，这里压到 60ms
    REVEAL_DURATION_MS: '60',
    // 所有测试客户端都来自 127.0.0.1，放宽单地址房间上限与互动冷却
    MAX_ROOMS_PER_IP: '0',
    MAX_ROOMS: '100000',
    SOCIAL_COOLDOWN_MS: '0',
    // 电脑玩家几乎不「思考」，让整局在测试里几秒内跑完
    BOT_THINK_SCALE: '0.01',
  });
  const instance = createApp({ config, serveClient: false });

  await new Promise<void>((resolve) => {
    instance.httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const address = instance.httpServer.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;

  return {
    instance,
    url,
    async close() {
      await instance.close();
    },
  };
}

/** 包装一个客户端 socket，提供 Promise 化的操作与状态收集 */
export class TestClient {
  readonly socket: TestClientSocket;
  playerId = '';
  sessionToken = '';
  roomCode = '';
  nickname: string;
  room: RoomSnapshot | null = null;
  game: GameView | null = null;
  events: RuleEvent[] = [];
  errors: { code: string; message: string }[] = [];
  kicked = false;
  roomClosed = false;
  /** 收到 GAME_RESET 时的处理（模拟前端清空对局界面） */
  resetHandler: (() => void) | null = null;
  private readonly listeners: { event: string; handler: (...args: never[]) => void }[] = [];

  constructor(url: string, nickname: string) {
    this.nickname = nickname;
    this.socket = ioClient(url, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    }) as TestClientSocket;

    this.socket.on('room:state', (room) => {
      this.room = room;
    });
    this.socket.on('game:state', (view) => {
      this.game = view;
    });
    this.socket.on('game:event', (event) => {
      this.events.push(event);
      if (event.type === 'GAME_RESET') {
        this.game = null;
        this.resetHandler?.();
      }
    });
    this.socket.on('app:error', (error) => {
      this.errors.push({ code: error.code, message: error.message });
    });
    this.socket.on('room:kicked', () => {
      this.kicked = true;
    });
    this.socket.on('room:closed', () => {
      this.roomClosed = true;
    });
  }

  async connect(): Promise<void> {
    if (this.socket.connected) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接超时')), 8000);
      this.socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.once('connect_error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  /** 等待某个条件成立（用于等待广播到达） */
  async waitFor<T>(probe: () => T | undefined | null | false, label = '条件', timeoutMs = 8000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = probe();
      if (value) return value as T;
      if (Date.now() > deadline) throw new Error(`等待「${label}」超时`);
      await sleep(10);
    }
  }

  /** 等待游戏视图进入指定阶段 */
  async waitForPhase(phase: GameView['phase'], timeoutMs = 8000): Promise<GameView> {
    return this.waitFor(
      () => (this.game?.phase === phase ? this.game : null),
      `阶段 ${phase}`,
      timeoutMs,
    );
  }

  /** 等待轮到该玩家出牌 */
  async waitForYourTurn(timeoutMs = 8000): Promise<GameView> {
    return this.waitFor(
      () => (this.game?.canPlay ? this.game : null),
      '轮到自己出牌',
      timeoutMs,
    );
  }

  /** 等待质疑窗口，并且自己可以质疑 */
  async waitForChallenge(timeoutMs = 8000): Promise<GameView> {
    return this.waitFor(
      () => (this.game?.canChallenge ? this.game : null),
      '可以进行质疑',
      timeoutMs,
    );
  }

  /** 等待房间内玩家数量 */
  async waitForPlayerCount(count: number, timeoutMs = 8000): Promise<RoomSnapshot> {
    return this.waitFor(
      () => (this.room && this.room.players.length === count ? this.room : null),
      `房间人数为 ${count}`,
      timeoutMs,
    );
  }

  private emitAck<T>(event: string, payload?: unknown): Promise<AckResponse<T>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${event} 响应超时`)), 8000);
      const done = (response: AckResponse<T>) => {
        clearTimeout(timer);
        resolve(response);
      };
      if (payload === undefined) {
        (this.socket as unknown as { emit: (e: string, cb: unknown) => void }).emit(event, done);
      } else {
        (this.socket as unknown as { emit: (e: string, p: unknown, cb: unknown) => void }).emit(
          event,
          payload,
          done,
        );
      }
    });
  }

  /** 发起操作并断言成功 */
  async call<T>(event: string, payload?: unknown): Promise<T> {
    const response = await this.emitAck<T>(event, payload);
    if (!response.ok) {
      throw new Error(`${event} 被拒绝：[${response.error.code}] ${response.error.message}`);
    }
    return response.data;
  }

  /** 发起操作并返回结果（不抛错），用于断言失败场景 */
  async tryCall<T>(event: string, payload?: unknown): Promise<AckResponse<T>> {
    return this.emitAck<T>(event, payload);
  }

  async createRoom(config?: Record<string, unknown>): Promise<JoinResult> {
    const data = await this.call<JoinResult>('room:create', {
      nickname: this.nickname,
      config,
    });
    this.applyJoin(data);
    return data;
  }

  async joinRoom(roomCode: string): Promise<JoinResult> {
    const data = await this.call<JoinResult>('room:join', {
      nickname: this.nickname,
      roomCode,
    });
    this.applyJoin(data);
    return data;
  }

  async resume(): Promise<JoinResult> {
    const data = await this.call<JoinResult>('room:resume', {
      roomCode: this.roomCode,
      playerId: this.playerId,
      sessionToken: this.sessionToken,
    });
    this.applyJoin(data);
    return data;
  }

  private applyJoin(data: JoinResult): void {
    this.playerId = data.playerId;
    this.sessionToken = data.sessionToken;
    this.roomCode = data.room.code;
    this.room = data.room;
    this.game = data.game;
  }

  async ready(ready: boolean): Promise<RoomSnapshot> {
    return this.call<RoomSnapshot>('player:ready', { ready });
  }

  async updateConfig(config: Record<string, unknown>): Promise<RoomSnapshot> {
    return this.call<RoomSnapshot>('room:config', { config });
  }

  async startGame(): Promise<RoomSnapshot> {
    return this.call<RoomSnapshot>('room:start');
  }

  async play(cardIds: string[], claimedRank: string, requestId?: string): Promise<GameView> {
    return this.call<GameView>('game:play', { cardIds, claimedRank, requestId });
  }

  async challenge(): Promise<GameView> {
    return this.call<GameView>('game:challenge');
  }

  async decline(): Promise<GameView> {
    return this.call<GameView>('game:decline');
  }

  async returnToLobby(): Promise<RoomSnapshot> {
    return this.call<RoomSnapshot>('game:returnToLobby');
  }

  async leave(): Promise<void> {
    await this.tryCall<null>('room:leave');
  }

  /** 拿到自己手牌中指定点数的第一张牌 id */
  cardIdOfRank(rank: string): string | undefined {
    return this.game?.yourHand.find((card) => card.rank === rank)?.id;
  }

  /** 找一张「打出后必然说谎」的牌：真实点数不是 rank 的普通牌 */
  cardIdNotOfRank(rank: string): string | undefined {
    return this.game?.yourHand.find(
      (card) => card.kind === 'normal' && card.rank !== rank,
    )?.id;
  }

  /** 找一张万能牌（大小王） */
  wildCardId(): string | undefined {
    return this.game?.yourHand.find((card) => card.kind === 'small' || card.kind === 'big')?.id;
  }

  /** 找一张真实点数为 rank 的普通牌 */
  honestCardId(rank: string): string | undefined {
    return this.cardIdOfRank(rank);
  }

  disconnect(): void {
    this.socket.removeAllListeners();
    this.socket.disconnect();
  }
}

export async function createTestClient(url: string, nickname: string): Promise<TestClient> {
  const client = new TestClient(url, nickname);
  await client.connect();
  return client;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 计算机器人的一手合法出牌（遵守回合规则）：
 *  - 本回合已有宣称 → 必须跟这个点数，优先打一张真正符合的牌（含万能牌）
 *  - 本回合还没人出牌（自己起手）→ 打最小的一张，按真实点数如实声明
 */
export function botPlay(view: GameView): { cardIds: string[]; claimedRank: string } | null {
  const hand = view.yourHand;
  if (hand.length === 0) return null;
  const claim = view.roundClaim;
  if (!claim) {
    const card = hand[0]!;
    return { cardIds: [card.id], claimedRank: card.rank ?? 'A' };
  }
  const supporting = hand.find((card) => card.kind !== 'normal' || card.rank === claim);
  return { cardIds: [(supporting ?? hand[0]!).id], claimedRank: claim };
}

/**
 * 让房间进入「可以开始游戏」的状态：所有人准备（房主无需准备）。
 */
export async function prepareRoom(clients: TestClient[]): Promise<void> {
  for (const client of clients) {
    if (client.room?.hostId === client.playerId) continue;
    await client.ready(true);
  }
  // 等待所有客户端都收到最新的房间快照
  const last = clients[clients.length - 1]!;
  await last.waitFor(
    () =>
      last.room?.players.every(
        (player) => player.isReady || player.isHost,
      )
        ? last.room
        : null,
    '所有人已准备',
  );
}

/** 开始游戏并等待所有客户端拿到手牌 */
export async function startGame(clients: TestClient[]): Promise<void> {
  const host = clients.find((client) => client.room?.hostId === client.playerId)!;
  await host.startGame();
  await Promise.all(clients.map((client) => client.waitFor(() => client.game, '收到游戏视图')));
}
