/**
 * 服务端配置：全部来自环境变量，都有合理默认值。
 * 生产环境由 systemd 的 EnvironmentFile 注入（~/polaris-tables/.env）。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GameId } from '@pt/shared';

export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface ServerConfig {
  game: GameId;
  port: number;
  host: string;
  serveClientDir: string | null;
  /** 断线保留期：超时仍未回来就按离开处理 */
  disconnectGraceMs: number;
  /** 房间里没有真人操作多久后回收 */
  roomIdleTtlMs: number;
  /** 断线玩家轮到他时最多等多久 */
  offlineTurnMs: number;
  maxRooms: number;
  maxRoomsPerIp: number;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  socialCooldownMs: number;
  /** 电脑玩家思考时间倍率（测试里设成 0.01） */
  botThinkScale: number;
  /** 游泳31 亮牌结果停留时间 */
  showdownMs: number;
  llm: LlmConfig | null;
}

const here = path.dirname(fileURLToPath(import.meta.url));

/** 读取仓库根目录的 .env（systemd 已注入时不会覆盖） */
function loadDotEnv(env: NodeJS.ProcessEnv): void {
  const file = path.resolve(here, '../../../.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    if (env[m[1]!] === undefined) env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
}

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, useDotEnv = env === process.env): ServerConfig {
  if (useDotEnv) loadDotEnv(env);
  const game = env.GAME === 'pig' ? 'pig' : env.GAME === 'bell' ? 'bell' : env.GAME === 'uno' ? 'uno' : 'swim';
  const key = env.DEEPSEEK_API_KEY?.trim();
  return {
    game,
    port: num(env.PORT, { swim: 3001, pig: 3002, bell: 3003, uno: 3004 }[game]),
    host: env.HOST || '127.0.0.1',
    serveClientDir: env.SERVE_CLIENT_DIR || null,
    disconnectGraceMs: num(env.DISCONNECT_GRACE_MS, 60_000),
    roomIdleTtlMs: num(env.ROOM_IDLE_TTL_MS, 30 * 60_000),
    offlineTurnMs: num(env.OFFLINE_TURN_MS, 5_000),
    maxRooms: num(env.MAX_ROOMS, 300),
    maxRoomsPerIp: num(env.MAX_ROOMS_PER_IP, 5),
    rateLimitWindowMs: num(env.RATE_LIMIT_WINDOW_MS, 10_000),
    rateLimitMax: num(env.RATE_LIMIT_MAX, 60),
    socialCooldownMs: num(env.SOCIAL_COOLDOWN_MS, 1_200),
    botThinkScale: num(env.BOT_THINK_SCALE, 1),
    showdownMs: num(env.SHOWDOWN_MS, 6_500),
    llm: key
      ? {
          apiKey: key,
          baseUrl: env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com',
          model: env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat',
        }
      : null,
  };
}
