/**
 * 房间数据结构与内存仓库。
 *
 * 说明（重要）：第一版使用**内存**保存房间与对局状态。
 * 这意味着服务端进程重启会丢失所有进行中的房间。取舍与替代方案见 README
 * 「服务端重启与状态持久化」一节。
 */

import {
  createGame,
  DEFAULT_GAME_CONFIG,
  previewDeal,
  type GameConfig,
  type GameState,
  type RoomSnapshot,
  type RoomStatus,
  type BotLevel,
  type PlayerConnectionStatus,
} from '@bluff-cards/shared';
import { cryptoRng } from './ids.js';

export interface RoomPlayerRecord {
  id: string;
  nickname: string;
  /** 会话令牌的哈希（不保存明文，降低泄露风险） */
  sessionToken: string;
  isHost: boolean;
  isReady: boolean;
  status: PlayerConnectionStatus;
  joinedAt: number;
  /** 该玩家当前活跃的 socket id 集合（可能有多标签页） */
  socketIds: Set<string>;
  /** 断线时间戳，用于断线保留期判定 */
  disconnectedAt: number | null;
  /** 电脑玩家（没有 socket，由服务端调度器代为行动） */
  isBot?: boolean;
  botLevel?: BotLevel;
}

export interface RoomRecord {
  code: string;
  hostId: string;
  status: RoomStatus;
  config: GameConfig;
  /** 玩家记录，保持加入顺序 */
  players: Map<string, RoomPlayerRecord>;
  /** 当前对局状态（服务器权威，含所有真实牌面） */
  game: GameState | null;
  /** 对局是否已结束（等待房主重开或返回房间） */
  lastActivityAt: number;
  /** 最近一次「真人操作」时间（不含定时器代打），用于回收无人操作的房间 */
  lastHumanActionAt: number;
  createdAt: number;
  /** 创建者的客户端地址（用于限制单个地址同时持有的房间数） */
  creatorIp: string;
  /** 已处理过的出牌幂等键，防止重复提交造成重复出牌 */
  processedRequestIds: Set<string>;
}

export class RoomStore {
  private readonly rooms = new Map<string, RoomRecord>();

  get(code: string): RoomRecord | undefined {
    return this.rooms.get(code);
  }

  /** 房间码冲突时重新生成，最多尝试 50 次 */
  create(
    codeGenerator: () => string,
    host: RoomPlayerRecord,
    config?: Partial<GameConfig>,
    creatorIp = '',
  ): RoomRecord {
    let code = codeGenerator();
    let attempts = 0;
    while (this.rooms.has(code) && attempts < 50) {
      code = codeGenerator();
      attempts += 1;
    }
    if (this.rooms.has(code)) {
      throw new Error('无法生成唯一房间码，请稍后重试');
    }

    const now = Date.now();
    const room: RoomRecord = {
      code,
      hostId: host.id,
      status: 'waiting',
      config: { ...DEFAULT_GAME_CONFIG, ...sanitizeConfig(config) },
      players: new Map([[host.id, { ...host, isHost: true }]]),
      game: null,
      lastActivityAt: now,
      lastHumanActionAt: now,
      createdAt: now,
      creatorIp,
      processedRequestIds: new Set(),
    };
    this.rooms.set(code, room);
    return room;
  }

  delete(code: string): void {
    this.rooms.delete(code);
  }

  all(): RoomRecord[] {
    return [...this.rooms.values()];
  }

  get size(): number {
    return this.rooms.size;
  }

  /** 某个地址当前创建且仍存在的房间数 */
  countByIp(ip: string): number {
    if (!ip) return 0;
    let count = 0;
    for (const room of this.rooms.values()) if (room.creatorIp === ip) count += 1;
    return count;
  }
}

/**
 * 清洗房主提交的配置，防止非法值写入房间状态。
 * 只接受已知字段，并做类型与范围收敛；详细合法性由 `previewDeal` 判定。
 */
export function sanitizeConfig(input: Partial<GameConfig> | undefined): Partial<GameConfig> {
  if (!input || typeof input !== 'object') return {};
  const result: Partial<GameConfig> = {};

  if (typeof input.deckCount === 'number' && Number.isFinite(input.deckCount)) {
    result.deckCount = Math.min(10, Math.max(1, Math.trunc(input.deckCount)));
  }
  if (Array.isArray(input.enabledRanks)) {
    result.enabledRanks = input.enabledRanks.slice(0, 13);
  }
  if (typeof input.enableSmallJoker === 'boolean') {
    result.enableSmallJoker = input.enableSmallJoker;
  }
  if (typeof input.enableBigJoker === 'boolean') {
    result.enableBigJoker = input.enableBigJoker;
  }
  if (input.dealMode === 'equal-random' || input.dealMode === 'identical') {
    result.dealMode = input.dealMode;
  }
  if (typeof input.challengeSeconds === 'number' && Number.isFinite(input.challengeSeconds)) {
    result.challengeSeconds = Math.trunc(input.challengeSeconds);
  }
  return result;
}

/** 把房间内部记录投影成可以安全下发给客户端的快照 */
export function toSnapshot(room: RoomRecord, now = Date.now()): RoomSnapshot {
  const players = [...room.players.values()];
  const preview = previewDeal(room.config, players.length);

  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    config: room.config,
    players: players.map((player) => ({
      id: player.id,
      nickname: player.nickname,
      isHost: player.isHost,
      isReady: player.isReady,
      status: player.status,
      joinedAt: player.joinedAt,
      cardCount: room.game ? (room.game.hands[player.id]?.length ?? 0) : 0,
      ...(player.isBot ? { isBot: true, botLevel: player.botLevel ?? 'normal' } : {}),
    })),
    serverNow: now,
    preview,
    invitePath: `/room/${room.code}`,
  };
}

/** 开始一局：调用纯规则引擎创建对局状态 */
export function startGameForRoom(
  room: RoomRecord,
  options: { revealDurationMs?: number; turnTimeoutMs?: number } = {},
): GameState {
  const players = [...room.players.values()].map((player) => ({
    id: player.id,
    nickname: player.nickname,
  }));

  const result = createGame({
    players,
    config: room.config,
    rng: cryptoRng,
    now: Date.now(),
    revealDurationMs: options.revealDurationMs,
    turnTimeoutMs: options.turnTimeoutMs,
    // 入座顺序就是牌桌上的顺时针顺序（房主第 0 位，坐在最上方），只随机决定谁先出
    fixedSeats: true,
  });

  if (!result.ok) {
    throw new Error(result.error.message);
  }

  room.game = result.state;
  room.status = 'playing';
  room.processedRequestIds.clear();
  return result.state;
}

/** 清空对局，回到等待房间 */
export function resetRoomToLobby(room: RoomRecord): void {
  room.game = null;
  room.status = 'waiting';
  room.processedRequestIds.clear();
  for (const player of room.players.values()) {
    // 电脑玩家永远是准备好的
    player.isReady = Boolean(player.isBot);
  }
}

/** 房主交接：优先交给最早加入的在线玩家 */
export function reassignHost(room: RoomRecord): void {
  const candidates = [...room.players.values()].sort((a, b) => a.joinedAt - b.joinedAt);
  const next = candidates.find((player) => player.status === 'online') ?? candidates[0];
  for (const player of room.players.values()) {
    player.isHost = player.id === next?.id;
  }
  if (next) room.hostId = next.id;
}

/** 同一房间内昵称重复时自动追加序号，避免牌桌上出现两个一模一样的名字 */
export function uniqueNickname(room: RoomRecord, nickname: string, exceptId?: string): string {
  const taken = new Set(
    [...room.players.values()].filter((p) => p.id !== exceptId).map((p) => p.nickname),
  );
  if (!taken.has(nickname)) return nickname;
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${nickname.slice(0, 14)}${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return nickname;
}
