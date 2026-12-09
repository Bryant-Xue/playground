/**
 * 七圣召唤独立服务端配置（支持环境变量覆盖）。
 */
export interface DeepSeekModelPricing {
  inputHitPerM: number;
  inputMissPerM: number;
  outputPerM: number;
}

export interface AiServerConfig {
  enabled: boolean;
  deepseekApiKey: string | null;
  deepseekBaseUrl: string;
  defaultModel: string;
  highDifficultyModel: string;
  timeoutMs: number;
  totalDecisionBudgetMs: number;
  maxRetries: number;
  maxOutputTokens: number;
  thinkingEnabled: boolean;
  reasoningEffort: 'low' | 'medium' | 'high';
  maxCallsPerMatch: number;
  maxConcurrentRequests: number;
  maxPveRoomsPerIp: number;
  serverDailyCallBudget: number;
  pricing: Record<string, DeepSeekModelPricing>;
}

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
  ai: AiServerConfig;
}

export const DEFAULT_DEEPSEEK_PRICING: Record<string, DeepSeekModelPricing> = {
  // 参考 DeepSeek V4 官方非高峰基准价（USD / 1M tokens），可通过 DEEPSEEK_PRICING_JSON 覆盖
  'deepseek-flash': { inputHitPerM: 0.003, inputMissPerM: 0.15, outputPerM: 0.6 },
  'deepseek-v4-pro': { inputHitPerM: 0.022, inputMissPerM: 0.66, outputPerM: 1.98 },
  'deepseek-chat': { inputHitPerM: 0.003, inputMissPerM: 0.15, outputPerM: 0.6 },
  'deepseek-reasoner': { inputHitPerM: 0.022, inputMissPerM: 0.66, outputPerM: 1.98 },
};

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  const norm = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(norm)) return true;
  if (['0', 'false', 'no', 'off'].includes(norm)) return false;
  return fallback;
}

function parseReasoningEffort(value: string | undefined): 'low' | 'medium' | 'high' {
  const norm = (value ?? '').trim().toLowerCase();
  if (norm === 'medium' || norm === 'high') return norm;
  return 'low';
}

function parsePricing(raw: string | undefined): Record<string, DeepSeekModelPricing> {
  const merged: Record<string, DeepSeekModelPricing> = { ...DEFAULT_DEEPSEEK_PRICING };
  if (!raw || !raw.trim()) return merged;
  try {
    const parsed = JSON.parse(raw) as Record<string, Partial<DeepSeekModelPricing>>;
    for (const [model, item] of Object.entries(parsed)) {
      if (
        item &&
        typeof item.inputHitPerM === 'number' &&
        typeof item.inputMissPerM === 'number' &&
        typeof item.outputPerM === 'number'
      ) {
        merged[model] = {
          inputHitPerM: Math.max(0, item.inputHitPerM),
          inputMissPerM: Math.max(0, item.inputMissPerM),
          outputPerM: Math.max(0, item.outputPerM),
        };
      }
    }
  } catch {
    /* ignore malformed pricing json, keep defaults */
  }
  return merged;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawKey = env.DEEPSEEK_API_KEY?.trim() || null;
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
    ai: {
      enabled: bool(env.GITCG_AI_ENABLED, true),
      deepseekApiKey: rawKey,
      deepseekBaseUrl: (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
      defaultModel: env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash',
      highDifficultyModel: env.DEEPSEEK_HIGH_MODEL?.trim() || 'deepseek-v4-pro',
      timeoutMs: Math.max(500, num(env.DEEPSEEK_TIMEOUT_MS, 8000)),
      totalDecisionBudgetMs: Math.max(1000, num(env.GITCG_AI_TOTAL_DECISION_BUDGET_MS, 12_000)),
      maxRetries: Math.max(0, Math.min(3, Math.floor(num(env.GITCG_AI_MAX_RETRIES, 1)))),
      maxOutputTokens: Math.max(64, Math.min(2048, Math.floor(num(env.DEEPSEEK_MAX_OUTPUT_TOKENS, 256)))),
      thinkingEnabled: bool(env.DEEPSEEK_THINKING_ENABLED, false),
      reasoningEffort: parseReasoningEffort(env.DEEPSEEK_REASONING_EFFORT),
      maxCallsPerMatch: Math.max(0, Math.floor(num(env.GITCG_AI_MAX_CALLS_PER_MATCH, 60))),
      maxConcurrentRequests: Math.max(1, Math.floor(num(env.GITCG_AI_MAX_CONCURRENT_REQUESTS, 6))),
      maxPveRoomsPerIp: Math.max(0, Math.floor(num(env.GITCG_AI_MAX_PVE_ROOMS_PER_IP, 2))),
      serverDailyCallBudget: Math.max(0, Math.floor(num(env.GITCG_AI_SERVER_DAILY_CALL_BUDGET, 5000))),
      pricing: parsePricing(env.DEEPSEEK_PRICING_JSON),
    },
  };
}
