import http from 'node:http';
import { io as ioClient, type Socket } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import { PRESET_DECKS, type AckResponse, type JoinRoomResult, type RoomSnapshot } from '@gitcg/shared';
import { getCatalog } from '../src/cardCatalog.js';
import { loadConfig } from '../src/config.js';
import { validateDeck } from '../src/deckValidator.js';
import { GitcgMatchSession } from '../src/engineAdapter.js';
import { createApp } from '../src/index.js';
import { buildAiContext } from '../src/ai/contextBuilder.js';
import {
  DeepSeekBotController,
  LocalBotController,
  parseValidatedModelActionJson,
} from '../src/ai/controllers.js';
import { DeepSeekHttpClient, type LlmDecisionProvider, type LlmDecisionRequest } from '../src/ai/deepseekClient.js';
import { AiBudgetGuard, AiMetricsTracker } from '../src/ai/metrics.js';
import { PVE_STAGES, evaluatePveMatchSummary } from '../src/ai/pveStages.js';
import { createSeededRng, pickRandomLegalSubmission } from '../src/testBot.js';

function createHttpMockDeepSeekServer(handler: (reqBody: Record<string, unknown>, headers: http.IncomingHttpHeaders, reqCount: number) => { status?: number; body?: unknown; delayMs?: number }) {
  let count = 0;
  const server = http.createServer(async (req, res) => {
    count += 1;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
    const reply = handler(parsed, req.headers, count);
    if (reply.delayMs && reply.delayMs > 0) {
      await new Promise((r) => setTimeout(r, reply.delayMs));
    }
    res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' });
    res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {}));
  });
  return {
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind mock server');
      return `http://127.0.0.1:${addr.port}`;
    },
    close(): Promise<void> {
      return new Promise((resolve) => server.close(() => resolve()));
    },
    getCount: () => count,
  };
}

function emitAck<T>(socket: Socket, event: string, payload?: unknown): Promise<AckResponse<T>> {
  return new Promise((resolve) => {
    socket.emit(event, payload, resolve);
  });
}

describe('PvE AI 决策系统、安全隔离与容错测试（Mock）', () => {
  it('1. 全部 12 关 PvE 敌方牌组均严格符合 v7.1.0 构筑规则', () => {
    const catalog = getCatalog();
    expect(PVE_STAGES).toHaveLength(12);
    const ids = new Set<string>();
    for (const st of PVE_STAGES) {
      expect(ids.has(st.id)).toBe(false);
      ids.add(st.id);
      const res = validateDeck(st.deck, catalog);
      expect(res.ok, `${st.id} 构筑校验失败：${res.message}`).toBe(true);
    }
  });

  it('2. AIContextBuilder 严格隔离隐藏信息，不泄露对手手牌、牌库顺序、种子或全量 629 卡库', async () => {
    const catalog = getCatalog();
    const session = GitcgMatchSession.create({
      matchId: 'ai-ctx-iso',
      decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck],
      seed: 'secret-seed-do-not-leak-001',
    });
    const prompt = (await session.waitForPrompt(1))!;
    const state = session.getVisibleState(1);
    const ctx = buildAiContext({
      state,
      prompt,
      recentEvents: session.eventsFor(1),
      catalog,
      aiSide: 1,
      aiDeckSpec: PRESET_DECKS[1]!.deck,
      stageName: '测试关卡',
      personality: 'reaction',
      difficulty: 'normal',
    });

    expect(ctx.userPayloadJson).not.toContain('secret-seed-do-not-leak-001');
    expect(ctx.userPayloadJson).not.toContain('sessionToken');
    const parsedPayload = JSON.parse(ctx.userPayloadJson) as {
      self: { hands: Array<{ name: string }> };
      opponent: Record<string, unknown>;
    };
    expect(parsedPayload.opponent.hands).toBeUndefined();
    const selfHandNames = new Set(parsedPayload.self.hands.map((h) => h.name));
    // 玩家 0 手中若有 AI 自己手里不存在的卡名，绝不能出现在上下文中
    const p0Hands = session.getVisibleState(0).players[0].hands;
    for (const h of p0Hands) {
      if (h.kind === 'visible' && !selfHandNames.has(h.name)) {
        expect(ctx.userPayloadJson).not.toContain(h.name);
      }
    }
    expect(ctx.userPayloadJson.length).toBeLessThan(12_000);
    session.destroy();
  });

  it('3. DeepSeekHttpClient 正确发送 thinking 开关、JSON Mode，且处理超时/限流/余额不足/空响应与取消', async () => {
    const capturedBodies: Record<string, unknown>[] = [];
    const mock = createHttpMockDeepSeekServer((body, _headers, n) => {
      capturedBodies.push(body);
      if (n === 1) {
        return {
          body: {
            choices: [{ message: { content: '{"actionId":0,"reason":"保留核心起手牌"}' } }],
            usage: { prompt_tokens: 400, prompt_cache_hit_tokens: 150, completion_tokens: 18 },
          },
        };
      }
      if (n === 2) return { status: 429, body: { error: { message: 'Rate limit exceeded' } } };
      if (n === 3) return { status: 402, body: { error: { message: 'Insufficient Balance' } } };
      if (n === 4) return { body: { choices: [{ message: { content: '   ' } }] } };
      return { delayMs: 800, body: { choices: [{ message: { content: '{"actionId":0}' } }] } };
    });

    const baseUrl = await mock.listen();
    try {
      const cfg = loadConfig({
        DEEPSEEK_API_KEY: 'sk-test-secret-do-not-leak',
        DEEPSEEK_BASE_URL: baseUrl,
      }).ai;
      const client = new DeepSeekHttpClient(cfg);

      // 非思考模式
      const r1 = await client.decide({
        model: 'deepseek-flash',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        thinkingEnabled: false,
        reasoningEffort: 'low',
        maxOutputTokens: 256,
        timeoutMs: 3000,
      });
      expect(r1.ok).toBe(true);
      expect(capturedBodies[0]!.response_format).toEqual({ type: 'json_object' });
      expect(capturedBodies[0]!.thinking).toEqual({ type: 'disabled' });
      expect(capturedBodies[0]!.temperature).toBe(0.2);

      // 思考模式不传 temperature，传入 reasoning_effort
      const r2 = await client.decide({
        model: 'deepseek-v4-pro',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        thinkingEnabled: true,
        reasoningEffort: 'high',
        maxOutputTokens: 256,
        timeoutMs: 3000,
      });
      expect(r2.ok).toBe(false);
      if (!r2.ok) expect(r2.errorKind).toBe('rate_limit');
      expect(capturedBodies[1]!.thinking).toEqual({ type: 'enabled' });
      expect(capturedBodies[1]!.reasoning_effort).toBe('high');
      expect(capturedBodies[1]!.temperature).toBeUndefined();

      const r3 = await client.decide({
        model: 'deepseek-flash',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        thinkingEnabled: false,
        reasoningEffort: 'low',
        maxOutputTokens: 256,
        timeoutMs: 3000,
      });
      expect(r3.ok).toBe(false);
      if (!r3.ok) expect(r3.errorKind).toBe('insufficient_balance');

      const r4 = await client.decide({
        model: 'deepseek-flash',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        thinkingEnabled: false,
        reasoningEffort: 'low',
        maxOutputTokens: 256,
        timeoutMs: 3000,
      });
      expect(r4.ok).toBe(false);
      if (!r4.ok) expect(r4.errorKind).toBe('empty');

      const r5 = await client.decide({
        model: 'deepseek-flash',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        thinkingEnabled: false,
        reasoningEffort: 'low',
        maxOutputTokens: 256,
        timeoutMs: 120,
      });
      expect(r5.ok).toBe(false);
      if (!r5.ok) expect(r5.errorKind).toBe('timeout');

      // 验证外部 AbortSignal 取消
      const ac = new AbortController();
      const pending = client.decide({
        model: 'deepseek-flash',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        thinkingEnabled: false,
        reasoningEffort: 'low',
        maxOutputTokens: 256,
        timeoutMs: 5000,
        signal: ac.signal,
      });
      setTimeout(() => ac.abort(), 30);
      const r6 = await pending;
      expect(r6.ok).toBe(false);
      if (!r6.ok) expect(r6.errorKind).toBe('aborted');
    } finally {
      await mock.close();
    }
  });

  it('4. JSON 解析校验非法 actionId / 畸形文本并自动容错回退；状态过期时安全丢弃响应', async () => {
    const catalog = getCatalog();
    const session = GitcgMatchSession.create({
      matchId: 'ai-ctrl-fallback',
      decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck],
      seed: 1024,
    });
    const prompt = (await session.waitForPrompt(1))!;
    const state = session.getVisibleState(1);
    const ctx = buildAiContext({
      state,
      prompt,
      recentEvents: [],
      catalog,
      aiSide: 1,
      aiDeckSpec: PRESET_DECKS[1]!.deck,
      stageName: '校验测试',
      personality: 'reaction',
      difficulty: 'normal',
    });

    expect(parseValidatedModelActionJson('{"actionId":999}', ctx.candidates).ok).toBe(false);
    expect(parseValidatedModelActionJson('{"actionId":-1}', ctx.candidates).ok).toBe(false);
    expect(parseValidatedModelActionJson('not json', ctx.candidates).ok).toBe(false);
    expect(parseValidatedModelActionJson('```json\n{"actionId":0,"reason":"保留"}\n```', ctx.candidates).ok).toBe(true);

    // 测试模型返回非法编号与畸形 JSON 时自动回退本地启发式策略
    const badProvider: LlmDecisionProvider = {
      name: 'bad-mock',
      async decide() {
        return {
          ok: true,
          content: '{"actionId": 99999, "reason": "非法编号"}',
          usage: { model: 'deepseek-flash', latencyMs: 12, inputTokens: 200, cachedInputTokens: 0, outputTokens: 10, reasoningTokens: 0 },
        };
      },
    };
    const cfg = loadConfig({ DEEPSEEK_API_KEY: 'sk-mock', GITCG_AI_MAX_RETRIES: '0' }).ai;
    const metrics = new AiMetricsTracker(cfg.pricing);
    const bot = new DeepSeekBotController({
      aiConfig: cfg,
      provider: badProvider,
      budgetGuard: new AiBudgetGuard(),
      metrics,
      model: 'deepseek-flash',
      thinkingEnabled: false,
      difficulty: 'normal',
      personality: 'reaction',
      stageName: '回退测试',
    });
    const out = await bot.decide({
      state,
      prompt,
      recentEvents: [],
      catalog,
      side: 1,
      deck: PRESET_DECKS[1]!.deck,
    });
    expect(out).not.toBeNull();
    expect(out!.note.source).toBe('heuristic');
    expect(metrics.snapshot().invalidResponses).toBe(1);
    expect(metrics.snapshot().fallbackDecisions).toBe(1);

    // 测试状态过期（promptId 已变）时安全丢弃过时 AI 结果
    const delayedProvider: LlmDecisionProvider = {
      name: 'delayed-mock',
      async decide() {
        return {
          ok: true,
          content: '{"actionId": 0, "reason": "迟到响应"}',
          usage: { model: 'deepseek-flash', latencyMs: 5, inputTokens: 100, cachedInputTokens: 0, outputTokens: 8, reasoningTokens: 0 },
        };
      },
    };
    const botStale = new DeepSeekBotController({
      aiConfig: cfg,
      provider: delayedProvider,
      budgetGuard: new AiBudgetGuard(),
      metrics: new AiMetricsTracker(cfg.pricing),
      model: 'deepseek-flash',
      thinkingEnabled: false,
      difficulty: 'normal',
      personality: 'reaction',
      stageName: '过期测试',
    });
    // 请求前已过期：不发请求直接返回 null
    const preStaleOut = await botStale.decide({
      state,
      prompt,
      recentEvents: [],
      catalog,
      side: 1,
      deck: PRESET_DECKS[1]!.deck,
      getLivePromptCheck: () => ({ promptId: 'different-prompt', stateVersion: 999, ended: false }),
    });
    expect(preStaleOut).toBeNull();

    // 请求期间状态变化：返回 stale: true 并安全丢弃响应
    let checkCalls = 0;
    const staleOut = await botStale.decide({
      state,
      prompt,
      recentEvents: [],
      catalog,
      side: 1,
      deck: PRESET_DECKS[1]!.deck,
      getLivePromptCheck: () => {
        checkCalls += 1;
        return checkCalls === 1
          ? { promptId: prompt.promptId, stateVersion: prompt.stateVersion, ended: false }
          : { promptId: 'different-prompt', stateVersion: 999, ended: false };
      },
    });
    expect(staleOut?.stale).toBe(true);
    session.destroy();
  });

  it('5. 覆盖所有玩家请求类型：随机合法玩家 vs Mock DeepSeekBot 完成整局对决且零错误', async () => {
    const catalog = getCatalog();
    const cfg = loadConfig({ DEEPSEEK_API_KEY: 'sk-mock', GITCG_AI_MAX_CALLS_PER_MATCH: '80' }).ai;
    const metrics = new AiMetricsTracker(cfg.pricing);
    const smartMockProvider: LlmDecisionProvider = {
      name: 'mock-deepseek',
      async decide(req: LlmDecisionRequest) {
        const parsed = JSON.parse(req.userPrompt) as { candidates: Array<{ actionId: number; kind: string }> };
        const skillCand = parsed.candidates.find((c) => c.kind === 'useSkill');
        const playCand = parsed.candidates.find((c) => c.kind === 'playCard');
        const chosen = skillCand ?? playCand ?? parsed.candidates[0]!;
        return {
          ok: true,
          content: JSON.stringify({ actionId: chosen.actionId, reason: '执行高收益合法动作' }),
          usage: { model: req.model, latencyMs: 15, inputTokens: 320, cachedInputTokens: 120, outputTokens: 16, reasoningTokens: 0 },
        };
      },
    };

    const aiBot = new DeepSeekBotController({
      aiConfig: cfg,
      provider: smartMockProvider,
      budgetGuard: new AiBudgetGuard(),
      metrics,
      model: 'deepseek-flash',
      thinkingEnabled: false,
      difficulty: 'normal',
      personality: 'reaction',
      stageName: '全请求闭环',
    });

    const session = GitcgMatchSession.create({
      matchId: 'full-ai-match',
      decks: [PRESET_DECKS[0]!.deck, PVE_STAGES[0]!.deck],
      seed: 4242,
      catalog,
    });
    const rng = createSeededRng(777);
    const seenMethods = new Set<string>();
    let steps = 0;

    while (!session.isEnded() && steps < 600) {
      const p0 = session.getLegalActions(0);
      if (p0 && !session.isEnded()) {
        seenMethods.add(p0.method);
        const sub = pickRandomLegalSubmission(p0, rng);
        const res = session.submitAction(0, { promptId: p0.promptId, submission: sub });
        expect(res.ok).toBe(true);
        steps += 1;
      }
      const p1 = session.getLegalActions(1);
      if (p1 && !session.isEnded()) {
        seenMethods.add(p1.method);
        const decision = await aiBot.decide({
          state: session.getVisibleState(1),
          prompt: p1,
          recentEvents: session.eventsFor(1).slice(-10),
          catalog,
          side: 1,
          deck: PVE_STAGES[0]!.deck,
        });
        expect(decision).not.toBeNull();
        const res = session.submitAction(1, { promptId: p1.promptId, submission: decision!.submission });
        expect(res.ok).toBe(true);
        steps += 1;
      }
      if (!session.getLegalActions(0) && !session.getLegalActions(1) && !session.isEnded()) {
        await Promise.race([
          session.waitForPrompt(0, 1000).catch(() => null),
          session.waitForPrompt(1, 1000).catch(() => null),
        ]);
      }
    }

    expect(session.isEnded()).toBe(true);
    expect(seenMethods.has('switchHands')).toBe(true);
    expect(seenMethods.has('chooseActive')).toBe(true);
    expect(seenMethods.has('rerollDice')).toBe(true);
    expect(seenMethods.has('action')).toBe(true);
    const snap = metrics.snapshot();
    expect(snap.apiCalls).toBeGreaterThan(0);
    expect(snap.estimatedCostUsd).toBeGreaterThan(0);
    session.destroy();
  });

  it('6. 服务端 /api/pve/stages 不含密钥，pve:start / pve:restart / 并发 PvP 互不阻塞与星级评定', async () => {
    const mockProvider: LlmDecisionProvider = {
      name: 'mock-server-ai',
      async decide(req) {
        const parsed = JSON.parse(req.userPrompt) as { candidates: Array<{ actionId: number }> };
        // 故意延迟 40ms 验证异步调度不阻塞其他房间
        await new Promise((r) => setTimeout(r, 40));
        return {
          ok: true,
          content: JSON.stringify({ actionId: parsed.candidates[0]!.actionId, reason: '稳健应对' }),
          usage: { model: req.model, latencyMs: 40, inputTokens: 300, cachedInputTokens: 100, outputTokens: 14, reasoningTokens: 0 },
        };
      },
    };

    const app = createApp({
      config: {
        rateLimitMax: 0,
        maxRoomsPerIp: 0,
        ai: {
          ...loadConfig().ai,
          deepseekApiKey: 'sk-super-secret-never-expose',
          maxPveRoomsPerIp: 5,
        },
      },
      aiProvider: mockProvider,
    });
    const port = await app.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${port}`;
    const clients: Socket[] = [];

    try {
      const res = await fetch(`${url}/api/pve/stages`);
      expect(res.status).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain('sk-super-secret-never-expose');
      const json = JSON.parse(rawText) as { ok: boolean; stages: unknown[]; aiStatus: { deepseekConfigured: boolean } };
      expect(json.ok).toBe(true);
      expect(json.stages).toHaveLength(12);
      expect(json.aiStatus.deepseekConfigured).toBe(true);

      const pveSocket = ioClient(url, { transports: ['websocket'] });
      clients.push(pveSocket);
      await new Promise<void>((resolve) => pveSocket.on('connect', () => resolve()));

      // 注册状态监听以便等待异步派发的首个 switchHands 与后续 chooseActive 提示
      const waitForMethod = (targetMethod: string) =>
        new Promise<{ promptId: string; method: string }>((resolve) => {
          const handler = (p: { state: { pendingPrompt: { promptId: string; method: string } | null } }) => {
            if (p.state.pendingPrompt?.method === targetMethod) {
              pveSocket.off('game:state', handler);
              resolve(p.state.pendingPrompt);
            }
          };
          pveSocket.on('game:state', handler);
        });

      const firstPromptWait = waitForMethod('switchHands');
      const startRes = await emitAck<JoinRoomResult>(pveSocket, 'pve:start', {
        mode: 'campaign',
        stageId: 'ch1-1',
        nickname: '闯关测试者',
        deckId: PRESET_DECKS[0]!.id,
      });
      expect(startRes.ok).toBe(true);
      if (!startRes.ok) return;
      expect(startRes.data.room.mode).toBe('pve');
      expect(startRes.data.room.pve?.stageId).toBe('ch1-1');

      // 与此同时并行建一个 PvP 房间，确认 AI 延迟绝不阻塞 PvP
      const pvpHost = ioClient(url, { transports: ['websocket'] });
      clients.push(pvpHost);
      await new Promise<void>((resolve) => pvpHost.on('connect', () => resolve()));
      const pvpRes = await emitAck<JoinRoomResult>(pvpHost, 'room:create', { nickname: 'PvP玩家' });
      expect(pvpRes.ok).toBe(true);

      // 推动 PvE 人类玩家确认起手换牌 -> AI 自动完成换牌并进入选择首发角色
      const prompt1 = startRes.data.state?.pendingPrompt ?? (await firstPromptWait);
      expect(prompt1.method).toBe('switchHands');
      const chooseActiveWait = waitForMethod('chooseActive');
      await emitAck(pveSocket, 'game:action', {
        promptId: prompt1.promptId,
        submission: { method: 'switchHands', removedHandIds: [] },
      });
      await chooseActiveWait;

      // 重开本局
      const restartPromptWait = waitForMethod('switchHands');
      const restartRes = await emitAck<JoinRoomResult>(pveSocket, 'pve:restart');
      expect(restartRes.ok).toBe(true);
      if (restartRes.ok) {
        const rp = restartRes.data.state?.pendingPrompt ?? (await restartPromptWait);
        expect(rp.method).toBe('switchHands');
      }

      // 星级评价计算单元测试
      const summary = evaluatePveMatchSummary({
        mode: 'campaign',
        stage: PVE_STAGES[0]!,
        enemyName: PVE_STAGES[0]!.enemyName,
        winner: 0,
        rounds: 5,
        lostCharacters: 1,
        reactionsTriggered: 2,
        metrics: new AiMetricsTracker({}).snapshot(),
        recentNotes: [],
      });
      expect(summary.earnedStars).toBe(3);

      const latestSnap: RoomSnapshot | undefined = restartRes.ok ? restartRes.data.room : undefined;
      expect(latestSnap?.mode).toBe('pve');
    } finally {
      for (const s of clients) s.close();
      await app.close();
    }
  });
});
