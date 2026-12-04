/**
 * 服务端配置。全部来自环境变量，并提供安全的默认值。
 *
 * 另外会尝试加载项目根目录的 `.env`（若存在）。
 * Docker / systemd 场景下环境变量由外部注入，这里只是让
 * 「非 Docker 直接 `npm start`」也能用上 .env，行为与文档一致。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ServerConfig {
  /** 「AI 大模型」电脑玩家使用的 DeepSeek 接口；没配置密钥时为 null（不提供该模式） */
  llm: { apiKey: string; baseUrl: string; model: string } | null;
  port: number;
  host: string;
  nodeEnv: 'development' | 'production' | 'test';
  isProduction: boolean;
  sessionSecret: string;
  corsOrigin: string[] | true;
  serveClientDir: string | null;
  roomIdleTtlMs: number;
  disconnectGraceMs: number;
  turnTimeoutMs: number;
  /** 揭牌结果公示时长（毫秒） */
  revealDurationMs: number;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  /** 服务器同时存在的房间上限（防止被恶意刷房间撑爆内存） */
  maxRooms: number;
  /** 单个客户端地址同时持有的房间上限 */
  maxRoomsPerIp: number;
  /** 房间多久没有任何真人操作就自动关闭（毫秒） */
  roomInactiveTtlMs: number;
  /** 互动（表情 / 快捷语）最小间隔（毫秒） */
  socialCooldownMs: number;
  /** 电脑玩家思考时间倍率（1 = 正常；测试可设很小加快对局） */
  botThinkScale: number;
}

function num(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function str(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

/**
 * 极简 .env 解析器。
 *
 * 只支持 `KEY=value`、`#` 注释、以及两侧成对的引号；已存在的环境变量优先，
 * 因此 Docker / systemd 注入的值不会被文件覆盖。
 * 不使用 dotenv 依赖，避免为十几行逻辑引入一个包。
 */
export function loadDotEnv(
  env: NodeJS.ProcessEnv = process.env,
  filePath?: string,
): { loaded: string | null; keys: string[] } {
  const candidates = filePath
    ? [filePath]
    : [
        path.resolve(process.cwd(), '.env'),
        // 从 packages/server 目录启动时也能找到根目录的 .env
        path.resolve(fileURLToPath(new URL('../../../.env', import.meta.url))),
      ];

  const target = candidates.find((candidate) => existsSync(candidate));
  if (!target) return { loaded: null, keys: [] };

  const keys: string[] = [];
  let content: string;
  try {
    content = readFileSync(target, 'utf8');
  } catch (error) {
    console.warn(`[bluff-cards] 无法读取 ${target}：${(error as Error).message}`);
    return { loaded: null, keys: [] };
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) continue;

    const key = line.slice(0, separator).trim();
    if (!key) continue;
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    // 空值没有意义（例如示例里留白的 CORS_ORIGIN），跳过，保持默认值
    if (value === '') continue;

    // 已由真实环境注入的变量优先，不被文件覆盖
    if (env[key] === undefined || env[key] === '') {
      env[key] = value;
      keys.push(key);
    }
  }

  return { loaded: target, keys };
}

export interface LoadConfigOptions {
  /**
   * 是否从 .env 文件补全缺失变量。
   * - 正常启动（loadConfig()）为 true：让非 Docker 的 `npm start` 也能用上 .env
   * - 测试中显式传入 env 时应设为 false，避免把仓库里的 .env 混进断言
   */
  dotenv?: boolean;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: LoadConfigOptions = {},
): ServerConfig {
  // 只有「读真实环境变量」时才补 .env；显式传入 env 的场景（测试、脚本）保持纯净
  const useDotEnv = options.dotenv ?? env === process.env;
  if (useDotEnv) {
    const result = loadDotEnv(env);
    if (result.loaded) {
      console.log(`[bluff-cards] 已加载环境变量文件：${result.loaded}`);
    }
  }

  const nodeEnv = (str(env.NODE_ENV, 'development') as ServerConfig['nodeEnv']) ?? 'development';
  const corsRaw = str(env.CORS_ORIGIN, '');
  const serveClientDir = env.SERVE_CLIENT_DIR?.trim();

  return {
    port: num(env.PORT, 3000),
    host: str(env.HOST, '0.0.0.0'),
    nodeEnv,
    isProduction: nodeEnv === 'production',
    sessionSecret: str(env.SESSION_SECRET, 'dev-only-insecure-secret'),
    // 同源部署时不需要 CORS；跨域部署通过 CORS_ORIGIN 白名单控制
    corsOrigin: corsRaw ? corsRaw.split(',').map((item) => item.trim()).filter(Boolean) : true,
    serveClientDir: serveClientDir ? serveClientDir : null,
    roomIdleTtlMs: num(env.ROOM_IDLE_TTL_MS, 30 * 60 * 1000),
    disconnectGraceMs: num(env.DISCONNECT_GRACE_MS, 60 * 1000),
    turnTimeoutMs: num(env.TURN_TIMEOUT_MS, 60 * 1000),
    revealDurationMs: num(env.REVEAL_DURATION_MS, 2_600),
    rateLimitWindowMs: num(env.RATE_LIMIT_WINDOW_MS, 10_000),
    rateLimitMax: num(env.RATE_LIMIT_MAX, 80),
    maxRooms: num(env.MAX_ROOMS, 300),
    maxRoomsPerIp: num(env.MAX_ROOMS_PER_IP, 4),
    roomInactiveTtlMs: num(env.ROOM_INACTIVE_TTL_MS, 30 * 60 * 1000),
    socialCooldownMs: num(env.SOCIAL_COOLDOWN_MS, 600),
    botThinkScale: Math.max(0, num(env.BOT_THINK_SCALE, 1)),
    llm: env.DEEPSEEK_API_KEY?.trim()
      ? {
          apiKey: env.DEEPSEEK_API_KEY.trim(),
          baseUrl: str(env.DEEPSEEK_BASE_URL, 'https://api.deepseek.com'),
          model: str(env.DEEPSEEK_MODEL, 'deepseek-chat'),
        }
      : null,
  };
}
