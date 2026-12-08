/**
 * 七圣召唤独立服务端配置（支持环境变量覆盖）。
 */
export interface ServerConfig {
  port: number;
  host: string;
  serveClientDir: string | null;
  assetPackDir: string | null;
  disconnectGraceMs: number;
  roomIdleTtlMs: number;
  gcIntervalMs: number;
  maxRooms: number;
  maxRoomsPerIp: number;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  /** 网络源码公开地址（AGPL-3.0 §13） */
  sourceRepoUrl: string;
}

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    port: num(env.PORT, 3005),
    host: env.HOST || '127.0.0.1',
    serveClientDir: env.SERVE_CLIENT_DIR || null,
    assetPackDir: env.GITCG_ASSET_PACK_DIR || null,
    disconnectGraceMs: num(env.DISCONNECT_GRACE_MS, 60_000),
    roomIdleTtlMs: num(env.ROOM_IDLE_TTL_MS, 30 * 60_000),
    gcIntervalMs: num(env.GC_INTERVAL_MS, 60_000),
    maxRooms: num(env.MAX_ROOMS, 100),
    maxRoomsPerIp: num(env.MAX_ROOMS_PER_IP, 6),
    rateLimitWindowMs: num(env.RATE_LIMIT_WINDOW_MS, 10_000),
    rateLimitMax: num(env.RATE_LIMIT_MAX, 80),
    sourceRepoUrl: env.SOURCE_REPO_URL || 'https://github.com/Bryant-Xue/playground/tree/main/games/polaris-gitcg',
  };
}
