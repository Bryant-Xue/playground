/**
 * DeepSeek API 成本、延迟追踪及服务端预算并发守卫。
 */
import type { PveMatchAiMetrics } from '@gitcg/shared';
import type { AiServerConfig, DeepSeekModelPricing } from '../config.js';

export interface ApiUsageRecord {
  model: string;
  latencyMs: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

export class AiMetricsTracker {
  private apiCalls = 0;
  private fastLocalDecisions = 0;
  private fallbackDecisions = 0;
  private timeouts = 0;
  private invalidResponses = 0;
  private inputTokens = 0;
  private cachedInputTokens = 0;
  private uncachedInputTokens = 0;
  private outputTokens = 0;
  private reasoningTokens = 0;
  private estimatedCostUsd = 0;
  private readonly latenciesMs: number[] = [];

  constructor(private readonly pricingTable: Record<string, DeepSeekModelPricing>) {}

  recordFastLocal(): void {
    this.fastLocalDecisions += 1;
  }

  recordFallback(_reason: 'timeout' | 'invalid' | 'error' | 'budget'): void {
    this.fallbackDecisions += 1;
  }

  recordApiAttemptError(kind: 'timeout' | 'invalid' | 'other'): void {
    if (kind === 'timeout') this.timeouts += 1;
    if (kind === 'invalid') this.invalidResponses += 1;
  }

  recordApiSuccess(usage: ApiUsageRecord): void {
    this.apiCalls += 1;
    this.latenciesMs.push(Math.max(0, Math.round(usage.latencyMs)));
    const hit = Math.max(0, usage.cachedInputTokens);
    const totalIn = Math.max(hit, usage.inputTokens);
    const miss = Math.max(0, totalIn - hit);
    const out = Math.max(0, usage.outputTokens);
    const reasoning = Math.max(0, usage.reasoningTokens);

    this.inputTokens += totalIn;
    this.cachedInputTokens += hit;
    this.uncachedInputTokens += miss;
    this.outputTokens += out;
    this.reasoningTokens += reasoning;

    const rate =
      this.pricingTable[usage.model] ??
      this.pricingTable['deepseek-flash'] ?? { inputHitPerM: 0.003, inputMissPerM: 0.15, outputPerM: 0.6 };

    const cost =
      (hit / 1_000_000) * rate.inputHitPerM +
      (miss / 1_000_000) * rate.inputMissPerM +
      (out / 1_000_000) * rate.outputPerM;
    this.estimatedCostUsd += cost;
  }

  getApiCallCount(): number {
    return this.apiCalls;
  }

  snapshot(): PveMatchAiMetrics {
    const count = this.latenciesMs.length;
    const avgLatencyMs =
      count > 0 ? Math.round(this.latenciesMs.reduce((s, v) => s + v, 0) / count) : 0;
    let p95LatencyMs = 0;
    if (count > 0) {
      const sorted = this.latenciesMs.slice().sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.95));
      p95LatencyMs = sorted[idx]!;
    }
    return {
      apiCalls: this.apiCalls,
      fastLocalDecisions: this.fastLocalDecisions,
      fallbackDecisions: this.fallbackDecisions,
      timeouts: this.timeouts,
      invalidResponses: this.invalidResponses,
      inputTokens: this.inputTokens,
      cachedInputTokens: this.cachedInputTokens,
      uncachedInputTokens: this.uncachedInputTokens,
      outputTokens: this.outputTokens,
      reasoningTokens: this.reasoningTokens,
      estimatedCostUsd: Number(this.estimatedCostUsd.toFixed(6)),
      avgLatencyMs,
      p95LatencyMs,
    };
  }
}

export class AiBudgetGuard {
  private activeRequests = 0;
  private dayKey = new Date().toISOString().slice(0, 10);
  private dailyCalls = 0;

  private rotateDayIfNeeded(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dayKey) {
      this.dayKey = today;
      this.dailyCalls = 0;
    }
  }

  tryAcquire(matchCallsSoFar: number, cfg: AiServerConfig): { ok: true; release: () => void } | { ok: false; reason: string } {
    this.rotateDayIfNeeded();
    if (!cfg.enabled) return { ok: false, reason: 'AI disabled' };
    if (cfg.maxCallsPerMatch > 0 && matchCallsSoFar >= cfg.maxCallsPerMatch) {
      return { ok: false, reason: 'Match API call budget exceeded' };
    }
    if (cfg.serverDailyCallBudget > 0 && this.dailyCalls >= cfg.serverDailyCallBudget) {
      return { ok: false, reason: 'Server daily API call budget exceeded' };
    }
    if (this.activeRequests >= cfg.maxConcurrentRequests) {
      return { ok: false, reason: 'Concurrent API request limit reached' };
    }
    this.activeRequests += 1;
    this.dailyCalls += 1;
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        this.activeRequests = Math.max(0, this.activeRequests - 1);
      },
    };
  }

  getStatus(cfg: AiServerConfig): { activeRequests: number; dailyCalls: number; dailyBudget: number } {
    this.rotateDayIfNeeded();
    return {
      activeRequests: this.activeRequests,
      dailyCalls: this.dailyCalls,
      dailyBudget: cfg.serverDailyCallBudget,
    };
  }
}
