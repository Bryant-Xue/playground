/**
 * 两款游戏共用的基础类型与工具：随机数、结果类型、房间快照、社交互动常量。
 *
 * 规则引擎全部是纯函数：同样的状态 + 同样的操作 + 同样的随机数序列 = 同样的结果。
 * 随机数一律由调用方注入（服务端用加密随机数，测试 / 模拟用可复现的种子随机数）。
 */

/** 返回 [0, 1) 的随机数 */
export type Rng = () => number;

export type GameId = 'swim' | 'pig' | 'bell' | 'uno';
export type BotLevel = 'easy' | 'normal' | 'hard' | 'ai';
export const BOT_LEVELS: readonly BotLevel[] = ['easy', 'normal', 'hard', 'ai'];
/** 电脑玩家的名字（与吹牛扑克同一套） */
export const BOT_NAMES = ['小智', '阿福', '豆包', '老K', '糖糖', '大熊', '米粒', '可乐', '团子', '石头'] as const;

export const BOT_LEVEL_LABEL: Record<BotLevel, string> = {
  easy: '新手',
  normal: '普通',
  hard: '高手',
  ai: 'AI 大模型',
};

export type GameErrorCode =
  | 'NOT_YOUR_TURN'
  | 'INVALID_PHASE'
  | 'INVALID_ACTION'
  | 'INVALID_CARD'
  | 'NOT_IN_GAME'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_IN_GAME'
  | 'NOT_HOST'
  | 'NOT_ENOUGH_PLAYERS'
  | 'NOT_READY'
  | 'INVALID_NICKNAME'
  | 'INVALID_SESSION'
  | 'RATE_LIMITED'
  | 'TOO_MANY_ROOMS'
  | 'INTERNAL_ERROR';

export interface GameError {
  code: GameErrorCode;
  message: string;
}

export type EngineResult<S, E> =
  | { ok: true; state: S; events: E[] }
  | { ok: false; error: GameError };

export function err(code: GameErrorCode, message: string): { ok: false; error: GameError } {
  return { ok: false, error: { code, message } };
}

/** mulberry32：小巧、可复现的种子随机数（只用于测试和模拟） */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates 洗牌（返回新数组） */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function randInt(rng: Rng, minInclusive: number, maxInclusive: number): number {
  return minInclusive + Math.floor(rng() * (maxInclusive - minInclusive + 1));
}

export function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)]!;
}

/* -------------------------------------------------------------------------- */
/*                                    房间                                     */
/* -------------------------------------------------------------------------- */

export type RoomStatus = 'waiting' | 'playing' | 'finished';
export type ConnectionStatus = 'online' | 'offline';

export interface RoomPlayer {
  id: string;
  nickname: string;
  isHost: boolean;
  isReady: boolean;
  status: ConnectionStatus;
  joinedAt: number;
  isBot?: boolean;
  botLevel?: BotLevel;
  /** 头像配色序号（0..11） */
  avatar: number;
}

export interface RoomSnapshot<C = unknown> {
  game: GameId;
  code: string;
  hostId: string;
  status: RoomStatus;
  config: C;
  players: RoomPlayer[];
  minPlayers: number;
  maxPlayers: number;
  serverNow: number;
  /** 邀请路径（不含站点前缀），如 /room/ABCDEF */
  invitePath: string;
}

/** 房间码字母表：去掉容易混淆的 I O 0 1 */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

export function normalizeRoomCode(input: string): string {
  return String(input ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function validateNickname(input: string): { valid: boolean; value: string; error?: string } {
  const value = String(input ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (value.length < 1) return { valid: false, value, error: '请输入昵称' };
  if ([...value].length > 12) return { valid: false, value, error: '昵称最多 12 个字符' };
  return { valid: true, value };
}

/* -------------------------------------------------------------------------- */
/*                                  社交互动                                   */
/* -------------------------------------------------------------------------- */

export const GIFT_KINDS = ['rose', 'cappuccino', 'beer', 'kiss', 'thumb', 'egg', 'tomato', 'slipper', 'bomb'] as const;
export type GiftKind = (typeof GIFT_KINDS)[number];
/** 和吹牛扑克同一套道具 */
export const GIFT_META: Record<GiftKind, { emoji: string; label: string; nice: boolean }> = {
  rose: { emoji: '🌹', label: '送玫瑰', nice: true },
  cappuccino: { emoji: '☕', label: '卡布奇诺', nice: true },
  beer: { emoji: '🍺', label: '干杯', nice: true },
  kiss: { emoji: '💋', label: '么么哒', nice: true },
  thumb: { emoji: '👍', label: '点赞', nice: true },
  egg: { emoji: '🥚', label: '丢鸡蛋', nice: false },
  tomato: { emoji: '🍅', label: '扔番茄', nice: false },
  slipper: { emoji: '🩴', label: '拍拖鞋', nice: false },
  bomb: { emoji: '💣', label: '丢炸弹', nice: false },
};

export function isGiftKind(value: unknown): value is GiftKind {
  return typeof value === 'string' && (GIFT_KINDS as readonly string[]).includes(value);
}

/** 不带对象的快捷语（各游戏共用 + 各自的专属） */
export const COMMON_PHRASES = [
  '快点吧，花儿都谢了',
  '这把稳了 😎',
  '手气不错嘛',
  '我太难了',
  '有点东西',
  '再来一局！',
] as const;

/** 点某人头像发的吐槽 */
export const COMMON_TAUNTS = ['就这？', '我盯上你了', '你是真的敢', '服了，真厉害', '演技不错', '手下留情啊'] as const;

/** 聊天消息（只发下标，服务端校验后广播；AI 大模型玩家的话用 text） */
export interface ChatEvent {
  id: string;
  fromId: string;
  /** 快捷语下标（-1 表示自由文本或吐槽） */
  phrase: number;
  taunt?: number;
  targetId?: string;
  text?: string;
  at: number;
}

export interface GiftEvent {
  id: string;
  fromId: string;
  targetId: string;
  kind: GiftKind;
  at: number;
}

export type AckResponse<T> = { ok: true; data: T } | { ok: false; error: GameError };

export interface JoinResult<C = unknown, V = unknown> {
  room: RoomSnapshot<C>;
  playerId: string;
  sessionToken: string;
  game: V | null;
  serverNow: number;
}
