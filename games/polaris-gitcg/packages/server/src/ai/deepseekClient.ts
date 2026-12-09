/**
 * DeepSeek OpenAI 兼容接口适配器（与具体策略解耦，可替换为任意支持 JSON 输出的大模型或 Mock Provider）。
 *  - 严禁记录、回传或泄露 DEEPSEEK_API_KEY
 *  - 严禁将思考过程 reasoning_content 暴露给客户端
 */
import type { AiServerConfig } from '../config.js';
import type { ApiUsageRecord } from './metrics.js';

export interface LlmDecisionRequest {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  thinkingEnabled: boolean;
  reasoningEffort: 'low' | 'medium' | 'high';
  maxOutputTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export type LlmDecisionResponse =
  | {
      ok: true;
      content: string;
      usage: ApiUsageRecord;
    }
  | {
      ok: false;
      errorKind: 'timeout' | 'rate_limit' | 'insufficient_balance' | 'auth' | 'network' | 'aborted' | 'empty' | 'http_error';
      status?: number;
      message: string;
      latencyMs: number;
    };

export interface LlmDecisionProvider {
  readonly name: string;
  decide(req: LlmDecisionRequest): Promise<LlmDecisionResponse>;
}

interface DeepSeekChatCompletionJson {
  choices?: Array<{
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    prompt_cache_hit_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: {
      reasoning_tokens?: number;
    };
  };
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
}

function combineAbortSignals(timeoutMs: number, externalSignal?: AbortSignal): { signal: AbortSignal; cleanup: () => void; wasTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Request timeout'));
  }, Math.max(100, timeoutMs));

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Aborted'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    wasTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

export class DeepSeekHttpClient implements LlmDecisionProvider {
  readonly name = 'deepseek';

  constructor(private readonly aiConfig: AiServerConfig) {}

  async decide(req: LlmDecisionRequest): Promise<LlmDecisionResponse> {
    const apiKey = this.aiConfig.deepseekApiKey;
    if (!apiKey) {
      return {
        ok: false,
        errorKind: 'auth',
        message: 'DEEPSEEK_API_KEY not configured',
        latencyMs: 0,
      };
    }

    const t0 = performance.now();
    const endpoint = `${this.aiConfig.deepseekBaseUrl}/chat/completions`;
    const body: Record<string, unknown> = {
      model: req.model,
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: req.userPrompt },
      ],
      response_format: { type: 'json_object' },
      // DeepSeek V4 默认开启 thinking，关闭思考模式时必须显式传 disabled
      thinking: req.thinkingEnabled ? { type: 'enabled' } : { type: 'disabled' },
      max_tokens: req.thinkingEnabled ? Math.max(req.maxOutputTokens, 1024) : req.maxOutputTokens,
      stream: false,
    };

    // 思考模式下不传 temperature（官方要求避免不支持参数报错），非思考模式保持低温确定性输出
    if (req.thinkingEnabled) {
      body.reasoning_effort = req.reasoningEffort;
    } else {
      body.temperature = 0.2;
    }

    const abortBox = combineAbortSignals(req.timeoutMs, req.signal);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: abortBox.signal,
      });

      const latencyMs = Math.round(performance.now() - t0);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const lower = text.toLowerCase();
        if (res.status === 429) {
          return { ok: false, errorKind: 'rate_limit', status: res.status, message: 'DeepSeek rate limited (429)', latencyMs };
        }
        if (res.status === 402 || lower.includes('insufficient balance') || lower.includes('balance')) {
          return { ok: false, errorKind: 'insufficient_balance', status: res.status, message: 'DeepSeek insufficient balance', latencyMs };
        }
        if (res.status === 401 || res.status === 403) {
          return { ok: false, errorKind: 'auth', status: res.status, message: `DeepSeek auth failed (${res.status})`, latencyMs };
        }
        return {
          ok: false,
          errorKind: 'http_error',
          status: res.status,
          message: `DeepSeek HTTP ${res.status}`,
          latencyMs,
        };
      }

      const parsed = (await res.json()) as DeepSeekChatCompletionJson;
      const content = parsed.choices?.[0]?.message?.content?.trim() ?? '';
      if (!content) {
        return {
          ok: false,
          errorKind: 'empty',
          message: 'DeepSeek returned empty content',
          latencyMs,
        };
      }

      return {
        ok: true,
        content,
        usage: {
          model: req.model,
          latencyMs,
          inputTokens: parsed.usage?.prompt_tokens ?? 0,
          cachedInputTokens: parsed.usage?.prompt_cache_hit_tokens ?? 0,
          outputTokens: parsed.usage?.completion_tokens ?? 0,
          reasoningTokens: parsed.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
        },
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - t0);
      if (abortBox.wasTimeout()) {
        return { ok: false, errorKind: 'timeout', message: 'DeepSeek API timeout', latencyMs };
      }
      if (req.signal?.aborted) {
        return { ok: false, errorKind: 'aborted', message: 'Request aborted', latencyMs };
      }
      return {
        ok: false,
        errorKind: 'network',
        message: err instanceof Error ? err.message : 'Network error',
        latencyMs,
      };
    } finally {
      abortBox.cleanup();
    }
  }
}
