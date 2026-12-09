/**
 * 可替换玩家控制器抽象（HumanController / LocalBotController / DeepSeekBotController）：
 *  - 与游戏引擎解耦，仅输出经受约束校验的 PlayerActionSubmission + 脱敏简短战术注释
 *  - DeepSeek 请求支持取消、总时间预算、有限重试、JSON 校验、状态版本核对及无条件本地回退
 */
import type {
  AiDifficulty,
  AiPersonality,
  DeckSpec,
  GitcgGameEvent,
  PendingPromptView,
  PlayerActionSubmission,
  PlayerSide,
  PlayerVisibleState,
  PveTacticalNote,
} from '@gitcg/shared';
import type { GitcgCatalog } from '../cardCatalog.js';
import type { AiServerConfig } from '../config.js';
import { buildAiContext, type AiCandidateOption } from './contextBuilder.js';
import type { LlmDecisionProvider } from './deepseekClient.js';
import { pickHeuristicCandidate, tryFastLocalDecision } from './localHeuristic.js';
import type { AiBudgetGuard, AiMetricsTracker } from './metrics.js';
import { buildSystemPrompt } from './prompts/systemPrompt.js';

export interface ControllerDecisionInput {
  state: PlayerVisibleState;
  prompt: PendingPromptView;
  recentEvents: readonly GitcgGameEvent[];
  catalog: GitcgCatalog;
  side: PlayerSide;
  deck: DeckSpec;
  /** 返回当前服务端最新的 stateVersion / promptId，用于丢弃过期异步响应 */
  getLivePromptCheck?: () => { promptId: string; stateVersion: number; ended: boolean } | null;
}

export interface ControllerDecisionOutput {
  submission: PlayerActionSubmission;
  note: Omit<PveTacticalNote, 'seq'>;
  stale?: boolean;
}

export interface PlayerController {
  readonly kind: 'human' | 'local-bot' | 'deepseek-bot';
  decide(input: ControllerDecisionInput): Promise<ControllerDecisionOutput | null>;
  cancelPending(): void;
}

/** 人类玩家占位控制器：实际决策通过 Socket.IO 前端提交 */
export class HumanController implements PlayerController {
  readonly kind = 'human' as const;
  async decide(): Promise<ControllerDecisionOutput | null> {
    return null;
  }
  cancelPending(): void {
    /* noop */
  }
}

export class LocalBotController implements PlayerController {
  readonly kind = 'local-bot' as const;

  constructor(
    private readonly opts: {
      difficulty: AiDifficulty;
      personality: AiPersonality;
      stageName: string;
      metrics?: AiMetricsTracker;
      rng?: () => number;
    },
  ) {}

  async decide(input: ControllerDecisionInput): Promise<ControllerDecisionOutput | null> {
    const ctx = buildAiContext({
      state: input.state,
      prompt: input.prompt,
      recentEvents: input.recentEvents,
      catalog: input.catalog,
      aiSide: input.side,
      aiDeckSpec: input.deck,
      stageName: this.opts.stageName,
      personality: this.opts.personality,
      difficulty: this.opts.difficulty,
    });

    const fast = tryFastLocalDecision(ctx.candidates, input.state, input.prompt, input.side, input.catalog);
    if (fast) {
      this.opts.metrics?.recordFastLocal();
      return {
        submission: fast.candidate.submission,
        note: { source: 'fast', actionLabel: fast.candidate.label, reason: fast.reason },
      };
    }

    const picked = pickHeuristicCandidate({
      candidates: ctx.candidates,
      state: input.state,
      prompt: input.prompt,
      catalog: input.catalog,
      aiSide: input.side,
      personality: this.opts.personality,
      difficulty: this.opts.difficulty,
      rng: this.opts.rng,
    });
    this.opts.metrics?.recordFallback('budget');
    return {
      submission: picked.candidate.submission,
      note: { source: 'heuristic', actionLabel: picked.candidate.label, reason: picked.reason },
    };
  }

  cancelPending(): void {
    /* noop */
  }
}

export function parseValidatedModelActionJson(
  rawText: string,
  candidates: readonly AiCandidateOption[],
): { ok: true; candidate: AiCandidateOption; reason: string } | { ok: false; error: string } {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // 若模型前后混入零碎文本，提取首个 JSON 对象再尝试一次
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return { ok: false, error: 'Output is not valid JSON' };
    try {
      parsed = JSON.parse(match[0]!);
    } catch {
      return { ok: false, error: 'Malformed JSON object' };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'JSON root must be an object' };
  }
  const obj = parsed as Record<string, unknown>;
  const rawActionId = obj.actionId;
  const actionId = typeof rawActionId === 'number' ? rawActionId : typeof rawActionId === 'string' && /^\d+$/.test(rawActionId.trim()) ? Number(rawActionId.trim()) : NaN;
  if (!Number.isInteger(actionId) || actionId < 0 || actionId >= candidates.length) {
    return { ok: false, error: `actionId out of bounds: ${String(rawActionId)}` };
  }

  const candidate = candidates[actionId];
  if (!candidate) {
    return { ok: false, error: `Unknown actionId: ${actionId}` };
  }

  const rawReason = typeof obj.reason === 'string' ? obj.reason.replace(/[\r\n]+/g, ' ').trim() : '';
  const safeReason = (rawReason || candidate.label).slice(0, 60);

  return { ok: true, candidate, reason: safeReason };
}

export class DeepSeekBotController implements PlayerController {
  readonly kind = 'deepseek-bot' as const;
  private inflightAbort: AbortController | null = null;
  private cancelled = false;

  constructor(
    private readonly opts: {
      aiConfig: AiServerConfig;
      provider: LlmDecisionProvider;
      budgetGuard: AiBudgetGuard;
      metrics: AiMetricsTracker;
      model: string;
      thinkingEnabled: boolean;
      difficulty: AiDifficulty;
      personality: AiPersonality;
      stageName: string;
      rng?: () => number;
    },
  ) {}

  cancelPending(): void {
    this.cancelled = true;
    if (this.inflightAbort) {
      this.inflightAbort.abort(new Error('Match cancelled or ended'));
      this.inflightAbort = null;
    }
  }

  private fallbackPick(
    ctxCandidates: readonly AiCandidateOption[],
    input: ControllerDecisionInput,
    fallbackKind: 'timeout' | 'invalid' | 'error' | 'budget',
    prefixNote?: string,
  ): ControllerDecisionOutput {
    this.opts.metrics.recordFallback(fallbackKind);
    const picked = pickHeuristicCandidate({
      candidates: ctxCandidates,
      state: input.state,
      prompt: input.prompt,
      catalog: input.catalog,
      aiSide: input.side,
      personality: this.opts.personality,
      difficulty: this.opts.difficulty,
      rng: this.opts.rng,
    });
    return {
      submission: picked.candidate.submission,
      note: {
        source: 'heuristic',
        actionLabel: picked.candidate.label,
        reason: prefixNote ? `${prefixNote}（${picked.reason}）` : picked.reason,
      },
    };
  }

  async decide(input: ControllerDecisionInput): Promise<ControllerDecisionOutput | null> {
    this.cancelled = false;
    const ctx = buildAiContext({
      state: input.state,
      prompt: input.prompt,
      recentEvents: input.recentEvents,
      catalog: input.catalog,
      aiSide: input.side,
      aiDeckSpec: input.deck,
      stageName: this.opts.stageName,
      personality: this.opts.personality,
      difficulty: this.opts.difficulty,
    });

    // 1. 确定性快速决策（单一行动 / 唯一目标 / 无需重投）不调用 DeepSeek
    const fast = tryFastLocalDecision(ctx.candidates, input.state, input.prompt, input.side, input.catalog);
    if (fast) {
      this.opts.metrics.recordFastLocal();
      return {
        submission: fast.candidate.submission,
        note: { source: 'fast', actionLabel: fast.candidate.label, reason: fast.reason },
      };
    }

    // 2. 若未启用、缺少密钥或预算/并发受限，立即回退到本地启发式策略
    if (!this.opts.aiConfig.enabled || !this.opts.aiConfig.deepseekApiKey) {
      return this.fallbackPick(ctx.candidates, input, 'budget');
    }

    const systemPrompt = buildSystemPrompt(this.opts.personality, this.opts.difficulty);
    const maxAttempts = 1 + this.opts.aiConfig.maxRetries;
    const deadlineMs = Date.now() + this.opts.aiConfig.totalDecisionBudgetMs;
    let lastFailureKind: 'timeout' | 'invalid' | 'error' | 'budget' = 'error';

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (this.cancelled) return null;
      const liveBefore = input.getLivePromptCheck?.();
      if (liveBefore && (liveBefore.ended || liveBefore.promptId !== input.prompt.promptId || liveBefore.stateVersion !== input.prompt.stateVersion)) {
        return null;
      }

      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 300) {
        lastFailureKind = 'timeout';
        break;
      }

      const permit = this.opts.budgetGuard.tryAcquire(this.opts.metrics.getApiCallCount(), this.opts.aiConfig);
      if (!permit.ok) {
        lastFailureKind = 'budget';
        break;
      }

      const abortController = new AbortController();
      this.inflightAbort = abortController;
      const callTimeout = Math.min(this.opts.aiConfig.timeoutMs, remainingMs);

      let apiRes;
      try {
        apiRes = await this.opts.provider.decide({
          model: this.opts.model,
          systemPrompt,
          userPrompt: ctx.userPayloadJson,
          thinkingEnabled: this.opts.thinkingEnabled,
          reasoningEffort: this.opts.aiConfig.reasoningEffort,
          maxOutputTokens: this.opts.aiConfig.maxOutputTokens,
          timeoutMs: callTimeout,
          signal: abortController.signal,
        });
      } finally {
        permit.release();
        if (this.inflightAbort === abortController) {
          this.inflightAbort = null;
        }
      }

      if (this.cancelled || (!apiRes.ok && apiRes.errorKind === 'aborted')) {
        return null;
      }

      const liveAfter = input.getLivePromptCheck?.();
      if (liveAfter && (liveAfter.ended || liveAfter.promptId !== input.prompt.promptId || liveAfter.stateVersion !== input.prompt.stateVersion)) {
        // 引擎状态已变化，安全丢弃过期 AI 响应
        return {
          submission: ctx.candidates[0]!.submission,
          note: { source: 'heuristic', actionLabel: '', reason: '' },
          stale: true,
        };
      }

      if (!apiRes.ok) {
        if (apiRes.errorKind === 'timeout') {
          this.opts.metrics.recordApiAttemptError('timeout');
          lastFailureKind = 'timeout';
        } else if (apiRes.errorKind === 'empty') {
          this.opts.metrics.recordApiAttemptError('invalid');
          lastFailureKind = 'invalid';
        } else {
          this.opts.metrics.recordApiAttemptError('other');
          lastFailureKind = 'error';
        }
        // 余额不足、认证错误直接停止重试并安全回退本地决策
        if (apiRes.errorKind === 'insufficient_balance' || apiRes.errorKind === 'auth') {
          break;
        }
        continue;
      }

      this.opts.metrics.recordApiSuccess(apiRes.usage);
      const validated = parseValidatedModelActionJson(apiRes.content, ctx.candidates);
      if (!validated.ok) {
        this.opts.metrics.recordApiAttemptError('invalid');
        lastFailureKind = 'invalid';
        continue;
      }

      return {
        submission: validated.candidate.submission,
        note: {
          source: 'deepseek',
          actionLabel: validated.candidate.label,
          reason: validated.reason,
        },
      };
    }

    return this.fallbackPick(ctx.candidates, input, lastFailureKind);
  }
}
