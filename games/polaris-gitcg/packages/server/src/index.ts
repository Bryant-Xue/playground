/**
 * 七圣召唤独立进程服务端（Express + Socket.IO，服务器唯一权威）：
 *  - 使用与 Polaris 游乐场一致的 6 位房间码与 SHA-256 sessionToken 断线重连机制
 *  - 每场对局由独立的 GitcgMatchSession 实例隔离托管，异常边界保证单局崩溃不影响其他房间或主进程
 *  - 支持 PATH_PREFIX=/gitcg 与 SERVE_CLIENT_DIR 静态资源托管
 */
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import {
  AI_DIFFICULTY_LABELS,
  AI_PERSONALITY_LABELS,
  GITCG_GAME_VERSION,
  PRESET_DECKS,
  ROOM_CODE_ALPHABET,
  computeAssetCoverage,
  findPresetDeck,
  normalizeRoomCode,
  validateNickname,
  type AckResponse,
  type AiDifficulty,
  type AiPersonality,
  type AssetPackOverrides,
  type DeckSpec,
  type ErrorCode,
  type JoinRoomResult,
  type PlayerActionSubmission,
  type PlayerSide,
  type PveMatchSummary,
  type PveMode,
  type PveTacticalNote,
  type RoomPlayer,
  type RoomSnapshot,
  type RoomStatus,
} from '@gitcg/shared';
import {
  DeepSeekBotController,
  LocalBotController,
  type PlayerController,
} from './ai/controllers.js';
import { DeepSeekHttpClient, type LlmDecisionProvider } from './ai/deepseekClient.js';
import { AiBudgetGuard, AiMetricsTracker } from './ai/metrics.js';
import {
  PVE_STAGES,
  evaluatePveMatchSummary,
  findPveStage,
  listPracticeEnemyPresets,
  listPublicPveStages,
  type PveStageConfig,
} from './ai/pveStages.js';
import { getCatalog } from './cardCatalog.js';
import { loadConfig, type ServerConfig } from './config.js';
import { validateDeck } from './deckValidator.js';
import { GitcgMatchSession } from './engineAdapter.js';
import { decodeDeckShareCode, encodeDeckShareCode } from './shareCode.js';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokenHashesMatch(expectedHex: string, candidateToken: string): boolean {
  const actualHex = hashToken(candidateToken);
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(actualHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface PlayerRecord {
  id: string;
  nickname: string;
  side: PlayerSide;
  tokenHash: string;
  isHost: boolean;
  isReady: boolean;
  isAi?: boolean;
  status: 'online' | 'offline';
  socketIds: Set<string>;
  deckId: string;
  deckName: string;
  deck: DeckSpec;
}

export interface RoomPveRuntime {
  mode: PveMode;
  stage: PveStageConfig | null;
  stageName: string;
  enemyName: string;
  difficulty: AiDifficulty;
  personality: AiPersonality;
  model: string;
  thinkingEnabled: boolean;
  aiBackend: 'deepseek' | 'heuristic';
  aiThinking: boolean;
  aiController: PlayerController;
  metrics: AiMetricsTracker;
  aiRunningPromptId: string | null;
  noteSeq: number;
  recentNotes: PveTacticalNote[];
  lastTacticalNote: PveTacticalNote | null;
  summary: PveMatchSummary | null;
  reactionsTriggered: number;
  countedReactionEventSeq: number;
}

export interface RoomRecord {
  code: string;
  hostId: string;
  mode: 'pvp' | 'pve';
  status: RoomStatus;
  players: Map<string, PlayerRecord>;
  match: GitcgMatchSession | null;
  pve?: RoomPveRuntime;
  createdAt: number;
  lastActivityAt: number;
  creatorIp: string;
  sentEventSeq: [number, number];
  disconnectTimers: Map<string, NodeJS.Timeout>;
}

type Ack<T> = (res: AckResponse<T>) => void;
const ok = <T,>(data: T): AckResponse<T> => ({ ok: true, data });
const fail = <T,>(code: ErrorCode, message: string): AckResponse<T> => ({ ok: false, error: { code, message } });

export interface AppInstance {
  app: express.Express;
  httpServer: ReturnType<typeof createServer>;
  io: Server;
  config: ServerConfig;
  rooms: Map<string, RoomRecord>;
  listen(port?: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createApp(options: { config?: Partial<ServerConfig>; aiProvider?: LlmDecisionProvider } = {}): AppInstance {
  const baseCfg = loadConfig();
  const config: ServerConfig = {
    ...baseCfg,
    ...options.config,
    ai: { ...baseCfg.ai, ...options.config?.ai },
  };
  const catalog = getCatalog();
  const budgetGuard = new AiBudgetGuard();
  const aiProvider: LlmDecisionProvider = options.aiProvider ?? new DeepSeekHttpClient(config.ai);
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    transports: ['websocket', 'polling'],
    pingInterval: 20_000,
    pingTimeout: 25_000,
    maxHttpBufferSize: 1e5,
  });

  const prefix = (process.env.PATH_PREFIX ?? '').replace(/\/$/, '');
  if (prefix) {
    for (const event of ['request', 'upgrade'] as const) {
      const listeners = httpServer.listeners(event).slice() as ((...args: unknown[]) => void)[];
      httpServer.removeAllListeners(event);
      httpServer.on(event, (req: { url?: string }, ...rest: unknown[]) => {
        if (req.url === prefix) req.url = '/';
        else if (req.url?.startsWith(`${prefix}/`)) req.url = req.url.slice(prefix.length);
        for (const l of listeners) l.call(httpServer, req, ...rest);
      });
    }
  }

  const rooms = new Map<string, RoomRecord>();
  const socketIndex = new Map<string, { code: string; playerId: string }>();
  const startedAt = Date.now();
  const rateHits = new Map<string, { count: number; resetAt: number }>();

  function isRateLimited(ip: string): boolean {
    if (config.rateLimitMax <= 0) return false;
    const now = Date.now();
    const rec = rateHits.get(ip);
    if (!rec || now >= rec.resetAt) {
      rateHits.set(ip, { count: 1, resetAt: now + config.rateLimitWindowMs });
      if (rateHits.size > 5000) rateHits.clear();
      return false;
    }
    rec.count += 1;
    return rec.count > config.rateLimitMax;
  }

  function genRoomCode(): string {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return randomBytes(3).toString('hex').toUpperCase();
  }

  function snapshotOf(room: RoomRecord): RoomSnapshot {
    const players: RoomPlayer[] = [...room.players.values()].map((p) => ({
      id: p.id,
      nickname: p.nickname,
      side: p.side,
      isHost: p.isHost,
      isReady: p.isReady,
      isAi: p.isAi,
      status: p.status,
      deckId: p.deckId,
      deckName: p.deckName,
    }));
    return {
      game: 'gitcg',
      gameVersion: GITCG_GAME_VERSION,
      code: room.code,
      hostId: room.hostId,
      status: room.status,
      players,
      invitePath: `/room/${room.code}`,
      serverNow: Date.now(),
      ...(room.mode === 'pve' && room.pve
        ? {
            mode: 'pve' as const,
            pve: {
              mode: room.pve.mode,
              stageId: room.pve.stage?.id ?? null,
              stageName: room.pve.stageName,
              enemyName: room.pve.enemyName,
              difficulty: room.pve.difficulty,
              personality: room.pve.personality,
              aiBackend: room.pve.aiBackend,
              aiThinking: room.pve.aiThinking,
              lastTacticalNote:
                room.pve.mode === 'practice' || room.status === 'finished' ? room.pve.lastTacticalNote : null,
              summary: room.pve.summary,
            },
          }
        : {}),
    };
  }

  function broadcastRoom(room: RoomRecord): void {
    io.to(room.code).emit('room:update', snapshotOf(room));
  }

  function updatePveReactionStats(room: RoomRecord): void {
    const pve = room.pve;
    const match = room.match;
    if (!pve || !match) return;
    const st = match.getVisibleState(0);
    const oppCharIds = new Set(st.players[1].characters.map((c) => c.id));
    const events = match.eventsFor(0, pve.countedReactionEventSeq);
    for (const ev of events) {
      pve.countedReactionEventSeq = Math.max(pve.countedReactionEventSeq, ev.seq);
      if ((ev.type === 'damage' || ev.type === 'aura_applied') && Number(ev.data?.reactionType ?? 0) > 0) {
        const targetId = Number(ev.data?.targetId ?? 0);
        if (oppCharIds.has(targetId)) {
          pve.reactionsTriggered += 1;
        }
      }
    }
  }

  function finalizePveMatchSummary(room: RoomRecord, winner: PlayerSide | null): void {
    const pve = room.pve;
    const match = room.match;
    if (!pve || !match || pve.summary) return;
    updatePveReactionStats(room);
    const st = match.getVisibleState(0);
    const lostCharacters = st.players[0].characters.filter((c) => !c.alive).length;
    pve.summary = evaluatePveMatchSummary({
      mode: pve.mode,
      stage: pve.stage,
      enemyName: pve.enemyName,
      winner,
      rounds: Math.max(1, st.roundNumber),
      lostCharacters,
      reactionsTriggered: pve.reactionsTriggered,
      metrics: pve.metrics.snapshot(),
      recentNotes: pve.recentNotes.slice(-10),
    });
  }

  function scheduleAiStep(room: RoomRecord): void {
    const pve = room.pve;
    const match = room.match;
    if (!pve || !match || match.isEnded() || match.isDisposed()) return;
    const prompt = match.getLegalActions(1);
    if (!prompt) return;
    if (pve.aiRunningPromptId === prompt.promptId) return;

    pve.aiRunningPromptId = prompt.promptId;
    pve.aiThinking = true;
    broadcastRoom(room);

    queueMicrotask(() => {
      void (async () => {
        const aiPlayer = [...room.players.values()].find((p) => p.side === 1);
        if (!aiPlayer || room.match !== match || match.isEnded() || match.isDisposed()) {
          if (room.pve === pve && pve.aiRunningPromptId === prompt.promptId) {
            pve.aiRunningPromptId = null;
            pve.aiThinking = false;
          }
          return;
        }

        try {
          const recent = match.eventsFor(1, 0).slice(-10);
          const decision = await pve.aiController.decide({
            state: match.getVisibleState(1),
            prompt,
            recentEvents: recent,
            catalog,
            side: 1,
            deck: aiPlayer.deck,
            getLivePromptCheck: () => {
              if (!room.match || room.match !== match || match.isEnded() || match.isDisposed()) {
                return { promptId: '', stateVersion: -1, ended: true };
              }
              const cur = match.getLegalActions(1);
              return cur
                ? { promptId: cur.promptId, stateVersion: cur.stateVersion, ended: false }
                : { promptId: '', stateVersion: match.getStateVersion(), ended: false };
            },
          });

          if (!decision || decision.stale || room.match !== match || match.isEnded() || match.isDisposed()) {
            return;
          }

          const res = match.submitAction(1, {
            promptId: prompt.promptId,
            requestId: `ai-${prompt.promptId}`,
            expectedStateVersion: prompt.stateVersion,
            submission: decision.submission,
          });

          if (res.ok) {
            const note: PveTacticalNote = {
              seq: ++pve.noteSeq,
              source: decision.note.source,
              actionLabel: decision.note.actionLabel,
              reason: decision.note.reason,
            };
            pve.lastTacticalNote = note;
            pve.recentNotes.push(note);
            if (pve.recentNotes.length > 20) pve.recentNotes.shift();
          }
        } catch (err) {
          console.error(`[gitcg][${room.code}] AI decision error:`, err);
        } finally {
          if (room.pve === pve && pve.aiRunningPromptId === prompt.promptId) {
            pve.aiRunningPromptId = null;
            pve.aiThinking = false;
            if (!match.isDisposed() && rooms.has(room.code)) {
              broadcastRoom(room);
              if (!match.isEnded() && match.getLegalActions(1)) {
                scheduleAiStep(room);
              }
            }
          }
        }
      })();
    });
  }

  function broadcastGameState(room: RoomRecord): void {
    const match = room.match;
    if (!match) return;
    if (room.mode === 'pve') updatePveReactionStats(room);
    for (const p of room.players.values()) {
      if (p.isAi || p.socketIds.size === 0) continue;
      const state = match.getVisibleState(p.side);
      const newEvents = match.eventsFor(p.side, room.sentEventSeq[p.side]!);
      if (newEvents.length > 0) {
        room.sentEventSeq[p.side] = newEvents[newEvents.length - 1]!.seq;
      }
      for (const sid of p.socketIds) {
        io.to(sid).emit('game:state', { state, events: newEvents });
      }
    }
  }

  function cleanupRoom(code: string, reason?: string): void {
    const room = rooms.get(code);
    if (!room) return;
    for (const timer of room.disconnectTimers.values()) clearTimeout(timer);
    room.disconnectTimers.clear();
    if (room.pve) {
      room.pve.aiController.cancelPending();
      room.pve.aiThinking = false;
    }
    if (room.match) {
      room.match.destroy();
      room.match = null;
    }
    if (reason) {
      io.to(code).emit('room:closed', { reason });
    }
    for (const p of room.players.values()) {
      for (const sid of p.socketIds) socketIndex.delete(sid);
    }
    rooms.delete(code);
  }

  function buildPveController(params: {
    difficulty: AiDifficulty;
    personality: AiPersonality;
    stageName: string;
    modelTier: 'flash' | 'pro';
    thinkingEnabled: boolean;
    metrics: AiMetricsTracker;
  }): { controller: PlayerController; backend: 'deepseek' | 'heuristic'; model: string; thinkingEnabled: boolean } {
    const hasProviderKey =
      config.ai.enabled &&
      (Boolean(config.ai.deepseekApiKey) || options.aiProvider !== undefined);
    const model = params.modelTier === 'pro' ? config.ai.highDifficultyModel : config.ai.defaultModel;
    const thinking = params.thinkingEnabled || config.ai.thinkingEnabled;

    if (!hasProviderKey) {
      return {
        controller: new LocalBotController({
          difficulty: params.difficulty,
          personality: params.personality,
          stageName: params.stageName,
          metrics: params.metrics,
        }),
        backend: 'heuristic',
        model,
        thinkingEnabled: thinking,
      };
    }

    return {
      controller: new DeepSeekBotController({
        aiConfig: {
          ...config.ai,
          deepseekApiKey: config.ai.deepseekApiKey ?? (options.aiProvider ? 'mock-key' : null),
        },
        provider: aiProvider,
        budgetGuard,
        metrics: params.metrics,
        model,
        thinkingEnabled: thinking,
        difficulty: params.difficulty,
        personality: params.personality,
        stageName: params.stageName,
      }),
      backend: 'deepseek',
      model,
      thinkingEnabled: thinking,
    };
  }

  function startMatchForRoom(room: RoomRecord): void {
    const p0 = [...room.players.values()].find((p) => p.side === 0);
    const p1 = [...room.players.values()].find((p) => p.side === 1);
    if (!p0 || !p1) throw new Error('Missing players for match');
    if (room.match) room.match.destroy();
    if (room.pve) {
      room.pve.aiController.cancelPending();
      room.pve.aiRunningPromptId = null;
      room.pve.aiThinking = false;
      room.pve.summary = null;
      room.pve.reactionsTriggered = 0;
      room.pve.countedReactionEventSeq = 0;
      room.pve.noteSeq = 0;
      room.pve.recentNotes = [];
      room.pve.lastTacticalNote = null;
    }

    const testAlwaysOmni =
      (process.env.NODE_ENV === 'test' || process.env.GITCG_ALLOW_TEST_FLAGS === '1') &&
      process.env.GITCG_TEST_ALWAYS_OMNI === '1';

    room.sentEventSeq = [0, 0];
    room.status = 'playing';
    room.match = GitcgMatchSession.create({
      matchId: `${room.code}-${Date.now()}`,
      decks: [p0.deck, p1.deck],
      alwaysOmni: testAlwaysOmni ? [true, true] : undefined,
      catalog,
      onUpdate: () => {
        try {
          broadcastGameState(room);
          if (room.mode === 'pve') scheduleAiStep(room);
        } catch (err) {
          console.error(`[gitcg][${room.code}] broadcast error:`, err);
        }
      },
      onEnd: (winner) => {
        if (room.pve) {
          room.pve.aiController.cancelPending();
          room.pve.aiThinking = false;
          finalizePveMatchSummary(room, winner);
        }
        room.status = 'finished';
        broadcastRoom(room);
        broadcastGameState(room);
      },
      onError: (err) => {
        console.error(`[gitcg][${room.code}] match isolated error:`, err);
        if (room.pve) {
          room.pve.aiController.cancelPending();
          room.pve.aiThinking = false;
        }
        room.status = 'finished';
        io.to(room.code).emit('game:error', { code: 'INTERNAL_ERROR', message: '本局引擎发生异常，已安全结束' });
        broadcastRoom(room);
      },
    });
    broadcastRoom(room);
    broadcastGameState(room);
    if (room.mode === 'pve') scheduleAiStep(room);
  }

  const gcInterval = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (now - room.lastActivityAt > config.roomIdleTtlMs) {
        cleanupRoom(code, '房间长时间未操作，已自动回收');
      }
    }
  }, Math.max(20, config.gcIntervalMs));
  gcInterval.unref();

  const defaultAssetPackDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets-pack');
  const resolvedAssetPackDir =
    config.assetPackDir ??
    (existsSync(path.join(defaultAssetPackDir, 'manifest.json')) ? defaultAssetPackDir : null);

  let localAssetManifest: AssetPackOverrides = {};
  if (resolvedAssetPackDir && existsSync(resolvedAssetPackDir)) {
    const manifestPath = path.join(resolvedAssetPackDir, 'manifest.json');
    if (existsSync(manifestPath)) {
      try {
        localAssetManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AssetPackOverrides;
      } catch (err) {
        console.warn('[gitcg] 读取本地扩展素材包 manifest.json 失败:', err);
      }
    }
    app.use('/assets-pack', express.static(resolvedAssetPackDir, { maxAge: '1d' }));
  }

  function logEvent(level: 'info' | 'warn' | 'error', event: string, extra: Record<string, unknown> = {}): void {
    if (process.env.LOG_FORMAT === 'json') {
      console[level](JSON.stringify({ ts: new Date().toISOString(), service: 'polaris-gitcg', level, event, ...extra }));
    }
  }

  /* ------------------------------ HTTP API ------------------------------ */

  app.use(express.json({ limit: '64kb' }));

  app.get('/healthz', (_req, res) => {
    let activeMatches = 0;
    for (const r of rooms.values()) {
      if (r.status === 'playing' && r.match && !r.match.isEnded()) activeMatches += 1;
    }
    res.json({
      ok: true,
      game: 'gitcg',
      version: GITCG_GAME_VERSION,
      rooms: rooms.size,
      activeMatches,
      uptime: Math.floor((Date.now() - startedAt) / 1000),
      now: Date.now(),
    });
  });

  app.get('/api/room/:code', (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ ok: false, error: 'ROOM_NOT_FOUND' });
      return;
    }
    res.json({
      ok: true,
      code: room.code,
      status: room.status,
      playerCount: room.players.size,
      maxPlayers: 2,
    });
  });

  app.get('/api/presets', (_req, res) => {
    res.json({
      ok: true,
      version: GITCG_GAME_VERSION,
      presets: PRESET_DECKS.map((p) => ({
        ...p,
        characterNames: p.deck.characters.map((id) => catalog.characterName(id)),
      })),
    });
  });

  app.get('/api/cards/summary', (_req, res) => {
    res.json({
      ok: true,
      audit: catalog.audit(),
      sourceRepoUrl: config.sourceRepoUrl,
    });
  });

  app.get('/api/catalog', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      ok: true,
      catalog: catalog.toPublicCatalog(),
    });
  });

  app.post('/api/deck/validate', (req, res) => {
    const deck = req.body?.deck as DeckSpec | undefined;
    if (!deck) {
      res.status(400).json({ ok: false, error: { code: 'INVALID_DECK', message: '缺少牌组数据' } });
      return;
    }
    const validation = validateDeck(deck, catalog);
    res.json({ ok: validation.ok, validation });
  });

  app.post('/api/deck/encode', (req, res) => {
    const deck = req.body?.deck as DeckSpec | undefined;
    if (!deck) {
      res.status(400).json({ ok: false, error: { code: 'INVALID_DECK', message: '缺少牌组数据' } });
      return;
    }
    try {
      const data = encodeDeckShareCode(deck, catalog);
      res.json({ ok: true, data });
    } catch (err) {
      res.status(400).json({ ok: false, error: { code: 'INVALID_DECK', message: (err as Error).message } });
    }
  });

  app.post('/api/deck/decode', (req, res) => {
    const code = String(req.body?.code ?? '');
    try {
      const data = decodeDeckShareCode(code, catalog);
      res.json({ ok: true, data });
    } catch (err) {
      res.status(400).json({ ok: false, error: { code: 'INVALID_DECK', message: (err as Error).message } });
    }
  });

  app.get('/api/assets/manifest', (_req, res) => {
    res.json({
      ok: true,
      pack: localAssetManifest,
    });
  });

  app.get('/api/assets/coverage', (_req, res) => {
    const pub = catalog.toPublicCatalog();
    const summonIds: number[] = [];
    const statusIds: number[] = [];
    for (const ent of Object.values(pub.derivedEntities)) {
      if (ent.type === 'summon') summonIds.push(ent.id);
      else if (ent.type === 'status' || ent.type === 'combatStatus') statusIds.push(ent.id);
    }
    const skillIds = [...new Set(pub.characters.flatMap((c) => c.skills.map((s) => s.id)))];
    const artifactCardIds = pub.actionCards
      .filter((c) => c.tags.includes('GCG_TAG_ARTIFACT'))
      .map((c) => c.id);
    const coverage = computeAssetCoverage({
      standardCharacterIds: pub.characters.map((c) => c.id),
      standardActionCardIds: pub.actionCards.map((c) => c.id),
      skillIds,
      summonIds,
      statusIds,
      artifactCardIds,
      pack: localAssetManifest,
    });
    res.json({ ok: true, coverage });
  });

  app.get('/api/pve/stages', (_req, res) => {
    res.json({
      ok: true,
      version: GITCG_GAME_VERSION,
      aiStatus: {
        enabled: config.ai.enabled,
        deepseekConfigured: Boolean(config.ai.deepseekApiKey) || options.aiProvider !== undefined,
        budget: budgetGuard.getStatus(config.ai),
      },
      stages: listPublicPveStages(catalog),
      practicePresets: listPracticeEnemyPresets(catalog),
      difficulties: AI_DIFFICULTY_LABELS,
      personalities: AI_PERSONALITY_LABELS,
    });
  });

  app.get('/api/legal', (_req, res) => {
    res.json({
      ok: true,
      service: 'polaris-gitcg',
      gameVersion: GITCG_GAME_VERSION,
      license: 'AGPL-3.0-or-later',
      correspondingSourceUrl: config.sourceRepoUrl,
      engineDependencies: [
        { name: '@gi-tcg/core', version: '0.21.0', license: 'AGPL-3.0-or-later', upstream: 'https://github.com/piovium/genius-invokation' },
        { name: '@gi-tcg/data', version: '0.21.0', license: 'AGPL-3.0-or-later', upstream: 'https://github.com/piovium/genius-invokation' },
        { name: '@gi-tcg/assets-manager', version: '0.21.0', license: 'AGPL-3.0-or-later', upstream: 'https://github.com/piovium/genius-invokation' },
        { name: '@gi-tcg/typings', version: '0.21.0', license: 'AGPL-3.0-or-later', upstream: 'https://github.com/piovium/genius-invokation' },
      ],
      assetNotice: '内置矢量主题与 Web Audio 音效均为 Polaris 原创；原神官方原画版权归 HoYoverse 所有，默认不包含版权图像，仅支持管理员或玩家在本地自行加载授权素材包。',
      statePersistenceNote: '对局状态仅驻留于服务端内存中；若服务端进程重启，原进行中的房间无法恢复，玩家将收到明确的重启/失效提示并可立即重建房间。',
    });
  });

  if (config.serveClientDir && existsSync(config.serveClientDir)) {
    app.use(express.static(config.serveClientDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/socket.io') || req.path.startsWith('/api/') || req.path === '/healthz') {
        next();
        return;
      }
      res.sendFile(path.join(config.serveClientDir!, 'index.html'));
    });
  }

  /* ------------------------------ Socket.IO ------------------------------ */

  io.on('connection', (socket: Socket) => {
    const ip = String(socket.handshake.headers['x-forwarded-for'] ?? socket.handshake.address ?? '').split(',')[0]!.trim();

    function guarded<P, R = unknown>(handler: (payload: P, ack: Ack<R>) => void): (...args: unknown[]) => void {
      return (...args: unknown[]) => {
        const maybeAck = args.length > 0 && typeof args[args.length - 1] === 'function' ? (args[args.length - 1] as Ack<R>) : undefined;
        const payload = (typeof args[0] === 'function' ? undefined : args[0]) as P;
        const reply: Ack<R> = maybeAck ?? (() => {});
        if (isRateLimited(ip)) {
          reply(fail('INVALID_ACTION', '请求过于频繁，请稍后再试'));
          return;
        }
        try {
          handler(payload, reply);
        } catch (err) {
          console.error('[gitcg] socket handler error:', err);
          reply(fail('INTERNAL_ERROR', '服务器处理请求时出现异常'));
        }
      };
    }

    function detachSocket(sock: Socket, graceful: boolean): void {
      const link = socketIndex.get(sock.id);
      if (!link) return;
      socketIndex.delete(sock.id);
      const room = rooms.get(link.code);
      if (!room) return;
      const player = room.players.get(link.playerId);
      if (!player) return;
      player.socketIds.delete(sock.id);
      if (player.socketIds.size > 0) return;

      if (graceful) {
        if (room.mode === 'pve') {
          if (room.pve) room.pve.aiController.cancelPending();
          cleanupRoom(room.code);
          return;
        }
        if (room.status === 'waiting') {
          if (player.isHost) {
            cleanupRoom(room.code, '房主已离开，房间关闭');
          } else {
            room.players.delete(player.id);
            broadcastRoom(room);
          }
          return;
        }
        if (room.match && !room.match.isEnded()) {
          room.match.surrender(player.side);
          broadcastRoom(room);
          broadcastGameState(room);
        }
        return;
      }

      player.status = 'offline';
      broadcastRoom(room);
      const timer = setTimeout(() => {
        room.disconnectTimers.delete(player.id);
        if (player.status !== 'offline') return;
        if (room.mode === 'pve') {
          if (room.pve) room.pve.aiController.cancelPending();
          cleanupRoom(room.code);
          return;
        }
        if (room.status === 'waiting') {
          if (player.isHost) cleanupRoom(room.code, '房主长时间掉线，房间关闭');
          else {
            room.players.delete(player.id);
            broadcastRoom(room);
          }
        } else if (room.match && !room.match.isEnded()) {
          room.match.surrender(player.side);
          broadcastRoom(room);
          broadcastGameState(room);
        }
      }, config.disconnectGraceMs);
      timer.unref();
      room.disconnectTimers.set(player.id, timer);
    }

    function resolveRequestedDeck(payload?: { deckId?: string; deck?: DeckSpec; deckName?: string }):
      | { ok: true; deckId: string; deckName: string; deck: DeckSpec }
      | { ok: false; message: string } {
      if (payload?.deck) {
        const check = validateDeck(payload.deck, catalog);
        if (!check.ok) {
          return { ok: false, message: check.message ?? '自定义牌组不合法' };
        }
        return {
          ok: true,
          deckId: payload.deckId ? String(payload.deckId).slice(0, 40) : 'custom',
          deckName: String(payload.deckName || '自定义牌组').trim().slice(0, 32) || '自定义牌组',
          deck: {
            characters: [...payload.deck.characters],
            cards: [...payload.deck.cards],
          },
        };
      }
      const preset = findPresetDeck(String(payload?.deckId ?? PRESET_DECKS[0]!.id));
      return { ok: true, deckId: preset.id, deckName: preset.name, deck: preset.deck };
    }

    socket.on(
      'room:create',
      guarded<{ nickname: string; deckId?: string; deck?: DeckSpec; deckName?: string }>((payload, ack: Ack<JoinRoomResult>) => {
        const nick = validateNickname(payload?.nickname);
        if (!nick.valid) return ack(fail('INVALID_NICKNAME', nick.error!));
        if (rooms.size >= config.maxRooms) return ack(fail('ROOM_FULL', '服务器房间已满'));
        if (config.maxRoomsPerIp > 0) {
          let ipCount = 0;
          for (const r of rooms.values()) if (r.creatorIp === ip) ipCount += 1;
          if (ipCount >= config.maxRoomsPerIp) return ack(fail('ROOM_FULL', '当前网络创建的房间过多'));
        }

        const resolvedDeck = resolveRequestedDeck(payload);
        if (!resolvedDeck.ok) return ack(fail('INVALID_DECK', resolvedDeck.message));
        if (socketIndex.has(socket.id)) detachSocket(socket, true);
        const code = genRoomCode();
        const playerId = randomUUID();
        const sessionToken = randomBytes(24).toString('hex');
        const player: PlayerRecord = {
          id: playerId,
          nickname: nick.value,
          side: 0,
          tokenHash: hashToken(sessionToken),
          isHost: true,
          isReady: true,
          status: 'online',
          socketIds: new Set([socket.id]),
          deckId: resolvedDeck.deckId,
          deckName: resolvedDeck.deckName,
          deck: resolvedDeck.deck,
        };
        const room: RoomRecord = {
          code,
          hostId: playerId,
          mode: 'pvp',
          status: 'waiting',
          players: new Map([[playerId, player]]),
          match: null,
          createdAt: Date.now(),
          lastActivityAt: Date.now(),
          creatorIp: ip,
          sentEventSeq: [0, 0],
          disconnectTimers: new Map(),
        };
        rooms.set(code, room);
        socketIndex.set(socket.id, { code, playerId });
        void socket.join(code);
        logEvent('info', 'room_created', { code, deckId: resolvedDeck.deckId });

        ack(
          ok({
            room: snapshotOf(room),
            playerId,
            side: 0,
            sessionToken,
            state: null,
            events: [],
          }),
        );
      }),
    );

    socket.on(
      'room:join',
      guarded<{ roomCode: string; nickname: string; deckId?: string; deck?: DeckSpec; deckName?: string }>((payload, ack: Ack<JoinRoomResult>) => {
        const code = normalizeRoomCode(payload?.roomCode);
        const room = rooms.get(code);
        if (!room) return ack(fail('ROOM_NOT_FOUND', '房间不存在或已解散'));
        if (room.status !== 'waiting') return ack(fail('ROOM_IN_GAME', '对局已开始，无法加入'));
        if (room.players.size >= 2) return ack(fail('ROOM_FULL', '房间人数已满（七圣召唤为 2 人对战）'));
        const nick = validateNickname(payload?.nickname);
        if (!nick.valid) return ack(fail('INVALID_NICKNAME', nick.error!));

        const resolvedDeck = resolveRequestedDeck({
          deckId: payload?.deckId ?? PRESET_DECKS[1]!.id,
          deck: payload?.deck,
          deckName: payload?.deckName,
        });
        if (!resolvedDeck.ok) return ack(fail('INVALID_DECK', resolvedDeck.message));
        if (socketIndex.has(socket.id)) detachSocket(socket, true);

        const usedSides = new Set([...room.players.values()].map((p) => p.side));
        const side: PlayerSide = usedSides.has(0) ? 1 : 0;
        const playerId = randomUUID();
        const sessionToken = randomBytes(24).toString('hex');

        const player: PlayerRecord = {
          id: playerId,
          nickname: nick.value,
          side,
          tokenHash: hashToken(sessionToken),
          isHost: false,
          isReady: false,
          status: 'online',
          socketIds: new Set([socket.id]),
          deckId: resolvedDeck.deckId,
          deckName: resolvedDeck.deckName,
          deck: resolvedDeck.deck,
        };
        room.players.set(playerId, player);
        room.lastActivityAt = Date.now();
        socketIndex.set(socket.id, { code, playerId });
        void socket.join(code);

        broadcastRoom(room);
        ack(
          ok({
            room: snapshotOf(room),
            playerId,
            side,
            sessionToken,
            state: null,
            events: [],
          }),
        );
      }),
    );

    socket.on(
      'room:reconnect',
      guarded<{ roomCode: string; playerId: string; sessionToken: string }>((payload, ack: Ack<JoinRoomResult>) => {
        const code = normalizeRoomCode(payload?.roomCode);
        const room = rooms.get(code);
        if (!room) {
          return ack(fail('ROOM_NOT_FOUND', '房间不存在或服务端已重启，原对局状态无法恢复，请重新创建房间'));
        }
        const player = room.players.get(String(payload?.playerId ?? ''));
        if (!player || !tokenHashesMatch(player.tokenHash, String(payload?.sessionToken ?? ''))) {
          return ack(fail('INVALID_SESSION', '会话令牌无效'));
        }

        const timer = room.disconnectTimers.get(player.id);
        if (timer) {
          clearTimeout(timer);
          room.disconnectTimers.delete(player.id);
        }
        player.status = 'online';
        player.socketIds.add(socket.id);
        room.lastActivityAt = Date.now();
        socketIndex.set(socket.id, { code, playerId: player.id });
        void socket.join(code);

        const state = room.match ? room.match.getVisibleState(player.side) : null;
        const events = room.match ? room.match.eventsFor(player.side, 0) : [];
        broadcastRoom(room);
        ack(
          ok({
            room: snapshotOf(room),
            playerId: player.id,
            side: player.side,
            sessionToken: payload.sessionToken,
            state,
            events,
          }),
        );
      }),
    );

    socket.on(
      'room:selectDeck',
      guarded<{ deckId?: string; deck?: DeckSpec; deckName?: string }>((payload, ack: Ack<RoomSnapshot>) => {
        const link = socketIndex.get(socket.id);
        if (!link) return ack(fail('ROOM_NOT_FOUND', '未加入房间'));
        const room = rooms.get(link.code);
        if (!room) return ack(fail('ROOM_NOT_FOUND', '房间不存在'));
        if (room.status !== 'waiting') return ack(fail('ROOM_IN_GAME', '对局进行中无法更换牌组'));
        const player = room.players.get(link.playerId);
        if (!player) return ack(fail('INVALID_SESSION', '玩家不存在'));

        if (payload?.deck) {
          const check = validateDeck(payload.deck, catalog);
          if (!check.ok) return ack(fail('INVALID_DECK', check.message ?? '牌组不合法'));
          player.deckId = 'custom';
          player.deckName = String(payload.deckName || '自定义牌组').slice(0, 32);
          player.deck = payload.deck;
        } else {
          const preset = findPresetDeck(String(payload?.deckId ?? PRESET_DECKS[0]!.id));
          player.deckId = preset.id;
          player.deckName = preset.name;
          player.deck = preset.deck;
        }
        room.lastActivityAt = Date.now();
        broadcastRoom(room);
        ack(ok(snapshotOf(room)));
      }),
    );

    socket.on(
      'room:ready',
      guarded<{ ready: boolean }>((payload, ack: Ack<RoomSnapshot>) => {
        const link = socketIndex.get(socket.id);
        if (!link) return ack(fail('ROOM_NOT_FOUND', '未加入房间'));
        const room = rooms.get(link.code);
        if (!room) return ack(fail('ROOM_NOT_FOUND', '房间不存在'));
        if (room.status !== 'waiting') return ack(fail('ROOM_IN_GAME', '对局已开始'));
        const player = room.players.get(link.playerId);
        if (!player) return ack(fail('INVALID_SESSION', '玩家不存在'));
        player.isReady = Boolean(payload?.ready);
        room.lastActivityAt = Date.now();
        broadcastRoom(room);
        ack(ok(snapshotOf(room)));
      }),
    );

    socket.on(
      'room:start',
      guarded<unknown>((_payload, ack: Ack<RoomSnapshot>) => {
        const link = socketIndex.get(socket.id);
        if (!link) return ack(fail('ROOM_NOT_FOUND', '未加入房间'));
        const room = rooms.get(link.code);
        if (!room) return ack(fail('ROOM_NOT_FOUND', '房间不存在'));
        if (room.status === 'playing') return ack(fail('ROOM_IN_GAME', '对局已在进行中'));
        const player = room.players.get(link.playerId);
        if (!player || !player.isHost) return ack(fail('NOT_HOST', '只有房主可以开始对局'));
        if (room.players.size < 2) return ack(fail('NOT_ENOUGH_PLAYERS', '需要 2 名玩家才能开始'));
        for (const p of room.players.values()) {
          if (!p.isHost && !p.isReady) return ack(fail('NOT_READY', `${p.nickname} 尚未准备`));
          const check = validateDeck(p.deck, catalog);
          if (!check.ok) return ack(fail('INVALID_DECK', `${p.nickname} 的牌组不合法：${check.message}`));
        }
        room.lastActivityAt = Date.now();
        startMatchForRoom(room);
        ack(ok(snapshotOf(room)));
      }),
    );

    socket.on(
      'pve:start',
      guarded<{
        mode?: PveMode;
        stageId?: string;
        nickname?: string;
        deckId?: string;
        deck?: DeckSpec;
        deckName?: string;
        enemyDeckId?: string;
        enemyDeck?: DeckSpec;
        enemyName?: string;
        difficulty?: AiDifficulty;
        personality?: AiPersonality;
      }>((payload, ack: Ack<JoinRoomResult>) => {
        const nick = validateNickname(payload?.nickname || '旅行者');
        if (!nick.valid) return ack(fail('INVALID_NICKNAME', nick.error!));
        if (rooms.size >= config.maxRooms) return ack(fail('ROOM_FULL', '服务器房间已满'));
        if (config.maxRoomsPerIp > 0) {
          let ipCount = 0;
          for (const r of rooms.values()) if (r.creatorIp === ip) ipCount += 1;
          if (ipCount >= config.maxRoomsPerIp) return ack(fail('ROOM_FULL', '当前网络创建的房间过多'));
        }
        if (config.ai.maxPveRoomsPerIp > 0) {
          let pveIpCount = 0;
          for (const r of rooms.values()) if (r.mode === 'pve' && r.creatorIp === ip) pveIpCount += 1;
          if (pveIpCount >= config.ai.maxPveRoomsPerIp) {
            return ack(fail('AI_BUDGET_EXCEEDED', '当前网络进行中的 PvE 对局数量已达上限'));
          }
        }

        const resolvedPlayerDeck = resolveRequestedDeck(payload);
        if (!resolvedPlayerDeck.ok) return ack(fail('INVALID_DECK', resolvedPlayerDeck.message));

        const pveMode: PveMode = payload?.mode === 'practice' ? 'practice' : 'campaign';
        let stage: PveStageConfig | null = null;
        let stageName = '自由练习';
        let enemyName = '练习 AI 牌手';
        let enemyDeck: DeckSpec;
        let enemyDeckId = PRESET_DECKS[1]!.id;
        let enemyDeckName = PRESET_DECKS[1]!.name;
        let difficulty: AiDifficulty = 'normal';
        let personality: AiPersonality = 'reaction';
        let modelTier: 'flash' | 'pro' = 'flash';
        let thinkingEnabled = false;

        if (pveMode === 'campaign') {
          stage = findPveStage(String(payload?.stageId ?? PVE_STAGES[0]!.id));
          if (!stage) return ack(fail('INVALID_STAGE', '指定的 PvE 关卡不存在'));
          stageName = stage.name;
          enemyName = stage.enemyName;
          enemyDeck = { characters: [...stage.deck.characters], cards: [...stage.deck.cards] };
          enemyDeckId = stage.id;
          enemyDeckName = stage.name;
          difficulty = stage.difficulty;
          personality = stage.personality;
          modelTier = stage.modelTier;
          thinkingEnabled = stage.thinkingEnabled;
        } else {
          const validDiffs: AiDifficulty[] = ['novice', 'normal', 'hard', 'master'];
          const validPers: AiPersonality[] = ['aggressive', 'defensive', 'control', 'summon', 'reaction', 'tempo'];
          if (payload?.difficulty && validDiffs.includes(payload.difficulty)) {
            difficulty = payload.difficulty;
          }
          if (payload?.personality && validPers.includes(payload.personality)) {
            personality = payload.personality;
          }
          // 服务端控制模型档位，不允许前端直接传入任意模型名或 maxOutputTokens
          modelTier = difficulty === 'master' ? 'pro' : 'flash';
          thinkingEnabled = difficulty === 'master';

          if (payload?.enemyDeck) {
            const check = validateDeck(payload.enemyDeck, catalog);
            if (!check.ok) return ack(fail('INVALID_DECK', `敌方牌组不合法：${check.message}`));
            enemyDeck = { characters: [...payload.enemyDeck.characters], cards: [...payload.enemyDeck.cards] };
            enemyDeckId = payload.enemyDeckId ? String(payload.enemyDeckId).slice(0, 40) : 'custom-enemy';
            enemyDeckName = String(payload.enemyName || '自定义敌方阵容').slice(0, 32);
            enemyName = enemyDeckName;
          } else {
            const presets = listPracticeEnemyPresets(catalog);
            const matchedPreset = presets.find((p) => p.id === payload?.enemyDeckId || p.sourceStageId === payload?.enemyDeckId);
            if (matchedPreset) {
              enemyDeck = matchedPreset.deck;
              enemyDeckId = matchedPreset.id;
              enemyDeckName = matchedPreset.name;
              enemyName = String(payload?.enemyName || matchedPreset.name).slice(0, 32);
            } else {
              const preset = findPresetDeck(String(payload?.enemyDeckId ?? PRESET_DECKS[1]!.id));
              enemyDeck = preset.deck;
              enemyDeckId = preset.id;
              enemyDeckName = preset.name;
              enemyName = String(payload?.enemyName || `AI · ${preset.name}`).slice(0, 32);
            }
          }
        }

        if (socketIndex.has(socket.id)) detachSocket(socket, true);
        const code = genRoomCode();
        const playerId = randomUUID();
        const aiId = `ai-${randomUUID()}`;
        const sessionToken = randomBytes(24).toString('hex');

        const humanPlayer: PlayerRecord = {
          id: playerId,
          nickname: nick.value,
          side: 0,
          tokenHash: hashToken(sessionToken),
          isHost: true,
          isReady: true,
          status: 'online',
          socketIds: new Set([socket.id]),
          deckId: resolvedPlayerDeck.deckId,
          deckName: resolvedPlayerDeck.deckName,
          deck: resolvedPlayerDeck.deck,
        };
        const aiPlayer: PlayerRecord = {
          id: aiId,
          nickname: enemyName,
          side: 1,
          tokenHash: hashToken(randomBytes(24).toString('hex')),
          isHost: false,
          isReady: true,
          isAi: true,
          status: 'online',
          socketIds: new Set(),
          deckId: enemyDeckId,
          deckName: enemyDeckName,
          deck: enemyDeck,
        };

        const metrics = new AiMetricsTracker(config.ai.pricing);
        const built = buildPveController({
          difficulty,
          personality,
          stageName,
          modelTier,
          thinkingEnabled,
          metrics,
        });

        const room: RoomRecord = {
          code,
          hostId: playerId,
          mode: 'pve',
          status: 'waiting',
          players: new Map([
            [playerId, humanPlayer],
            [aiId, aiPlayer],
          ]),
          match: null,
          pve: {
            mode: pveMode,
            stage,
            stageName,
            enemyName,
            difficulty,
            personality,
            model: built.model,
            thinkingEnabled: built.thinkingEnabled,
            aiBackend: built.backend,
            aiThinking: false,
            aiController: built.controller,
            metrics,
            aiRunningPromptId: null,
            noteSeq: 0,
            recentNotes: [],
            lastTacticalNote: null,
            summary: null,
            reactionsTriggered: 0,
            countedReactionEventSeq: 0,
          },
          createdAt: Date.now(),
          lastActivityAt: Date.now(),
          creatorIp: ip,
          sentEventSeq: [0, 0],
          disconnectTimers: new Map(),
        };

        rooms.set(code, room);
        socketIndex.set(socket.id, { code, playerId });
        void socket.join(code);

        startMatchForRoom(room);
        logEvent('info', 'pve_room_started', {
          code,
          pveMode,
          stageId: stage?.id ?? null,
          aiBackend: built.backend,
        });

        ack(
          ok({
            room: snapshotOf(room),
            playerId,
            side: 0,
            sessionToken,
            state: room.match!.getVisibleState(0),
            events: room.match!.eventsFor(0, 0),
          }),
        );
      }),
    );

    socket.on(
      'pve:restart',
      guarded<unknown>((_payload, ack: Ack<JoinRoomResult>) => {
        const link = socketIndex.get(socket.id);
        if (!link) return ack(fail('ROOM_NOT_FOUND', '未加入房间'));
        const room = rooms.get(link.code);
        if (!room || room.mode !== 'pve' || !room.pve) {
          return ack(fail('ROOM_NOT_FOUND', '当前不是 PvE 房间'));
        }
        const player = room.players.get(link.playerId);
        if (!player || !player.isHost) return ack(fail('NOT_HOST', '只有玩家可以重置 PvE 挑战'));

        room.pve.aiController.cancelPending();
        const freshMetrics = new AiMetricsTracker(config.ai.pricing);
        const built = buildPveController({
          difficulty: room.pve.difficulty,
          personality: room.pve.personality,
          stageName: room.pve.stageName,
          modelTier: room.pve.stage?.modelTier ?? (room.pve.difficulty === 'master' ? 'pro' : 'flash'),
          thinkingEnabled: room.pve.thinkingEnabled,
          metrics: freshMetrics,
        });
        room.pve.metrics = freshMetrics;
        room.pve.aiController = built.controller;
        room.pve.aiBackend = built.backend;
        room.lastActivityAt = Date.now();

        startMatchForRoom(room);
        ack(
          ok({
            room: snapshotOf(room),
            playerId: player.id,
            side: player.side,
            sessionToken: '',
            state: room.match!.getVisibleState(player.side),
            events: room.match!.eventsFor(player.side, 0),
          }),
        );
      }),
    );

    socket.on(
      'game:action',
      guarded<{
        promptId: string;
        requestId?: string;
        expectedStateVersion?: number;
        submission: PlayerActionSubmission;
      }>((payload, ack: Ack<{ stateVersion: number; duplicate?: boolean }>) => {
        const link = socketIndex.get(socket.id);
        if (!link) return ack(fail('ROOM_NOT_FOUND', '未加入房间'));
        const room = rooms.get(link.code);
        if (!room || !room.match) return ack(fail('MATCH_ENDED', '当前没有进行中的对局'));
        const player = room.players.get(link.playerId);
        if (!player) return ack(fail('INVALID_SESSION', '玩家不存在'));
        room.lastActivityAt = Date.now();

        const result = room.match.submitAction(player.side, {
          promptId: String(payload?.promptId ?? ''),
          requestId: payload?.requestId ? String(payload.requestId) : undefined,
          expectedStateVersion: payload?.expectedStateVersion,
          submission: payload?.submission,
        });
        if (!result.ok) return ack(fail(result.code, result.message));
        ack(ok({ stateVersion: result.stateVersion, duplicate: result.duplicate }));
      }),
    );

    socket.on(
      'game:surrender',
      guarded<unknown>((_payload, ack: Ack<{ ok: true }>) => {
        const link = socketIndex.get(socket.id);
        if (!link) return ack(fail('ROOM_NOT_FOUND', '未加入房间'));
        const room = rooms.get(link.code);
        if (!room || !room.match) return ack(fail('MATCH_ENDED', '当前没有进行中的对局'));
        const player = room.players.get(link.playerId);
        if (!player) return ack(fail('INVALID_SESSION', '玩家不存在'));
        room.match.surrender(player.side);
        broadcastRoom(room);
        broadcastGameState(room);
        ack(ok({ ok: true }));
      }),
    );

    socket.on(
      'room:leave',
      guarded<unknown>((_payload, ack: Ack<{ ok: true }>) => {
        detachSocket(socket, true);
        ack(ok({ ok: true }));
      }),
    );

    socket.on('disconnect', () => {
      detachSocket(socket, false);
    });
  });

  return {
    app,
    httpServer,
    io,
    config,
    rooms,
    listen(port = config.port, host = config.host) {
      return new Promise((resolve) => {
        httpServer.listen(port, host, () => {
          const addr = httpServer.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      });
    },
    close() {
      clearInterval(gcInterval);
      for (const code of [...rooms.keys()]) cleanupRoom(code);
      return new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const t = setTimeout(done, 1500);
        t.unref();
        io.close(() => {
          httpServer.close(() => done());
        });
        httpServer.closeAllConnections?.();
      });
    },
  };
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  const defaultClientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  const app = createApp({
    config: {
      serveClientDir: process.env.SERVE_CLIENT_DIR ?? (existsSync(defaultClientDir) ? defaultClientDir : null),
    },
  });
  const port = await app.listen();
  console.log(`[gitcg] 七圣召唤独立服务端已启动：http://${app.config.host}:${port}（版本 ${GITCG_GAME_VERSION}）`);
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      void app.close().then(() => process.exit(0));
    });
  }
}
