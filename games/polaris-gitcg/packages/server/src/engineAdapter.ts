/**
 * 七圣召唤引擎适配器（GitcgMatchSession）：
 *  - 完全无头、与 Express / Socket.IO 解耦，可直接用于服务端、单测、自动化回放与未来 AI 牌手
 *  - 封装 @gi-tcg/core 的异步 RPC 状态机为可查询、可校验、幂等防重、防过期请求的同步/事件接口
 *  - 确保非法行动在送入核心引擎前被拦截，不改变任何合法状态
 */
import {
  DICE_CODE,
  DICE_REQUIREMENT_CODE,
  type DeckSpec,
  type GitcgGameEvent,
  type PendingPromptView,
  type PlayerActionSubmission,
  type PlayerSide,
  type PlayerVisibleState,
} from '@gitcg/shared';
import { getCatalog, type GitcgCatalog } from './cardCatalog.js';
import { validateDeck } from './deckValidator.js';
import { deriveEngineSeed, deterministicShuffle, generateMatchSeedHex } from './rng.js';
import { sanitizeMutationForViewer, sanitizePendingPrompt, sanitizeVisibleState } from './sanitizer.js';
import {
  ActionValidity,
  Game,
  createRpcResponse,
  type GameInstance,
  type PbExposedMutation,
  type RpcRequest,
  type RpcResponse,
} from './vendor.js';

export interface RecordedActionStep {
  who: PlayerSide;
  promptId: string;
  submission: PlayerActionSubmission;
}

export interface MatchReplayRecord {
  gameVersion: 'v7.1.0';
  seed: number | string;
  decks: [DeckSpec, DeckSpec];
  actions: RecordedActionStep[];
}

export interface MatchSessionOptions {
  matchId: string;
  decks: [DeckSpec, DeckSpec];
  seed?: number | string;
  alwaysOmni?: [boolean, boolean];
  noShuffle?: boolean;
  catalog?: GitcgCatalog;
  onUpdate?: () => void;
  onEnd?: (winner: PlayerSide | null) => void;
  onError?: (err: Error) => void;
}

interface PendingRpc {
  promptId: string;
  stateVersion: number;
  rawRequest: RpcRequest;
  promptView: PendingPromptView;
  resolve: (res: RpcResponse) => void;
  reject: (err: Error) => void;
}

export type SubmitActionResult =
  | { ok: true; duplicate?: boolean; stateVersion: number }
  | { ok: false; code: 'MATCH_ENDED' | 'STALE_PROMPT' | 'INVALID_ACTION' | 'DUPLICATE_REQUEST'; message: string };

/** 按照 @gi-tcg/utils checkDice 规则校验手动选择的元素骰是否满足 requiredCost */
function satisfiesRequiredCost(
  requiredCost: readonly { type: number; count: number }[],
  usedDice: readonly number[],
): boolean {
  const alignedReq = requiredCost.find((r) => r.type === DICE_REQUIREMENT_CODE.ALIGNED);
  if (alignedReq) {
    if (usedDice.length !== alignedReq.count) return false;
    const distinct = new Set(usedDice);
    return (
      (distinct.size === 0 && alignedReq.count === 0) ||
      distinct.size === 1 ||
      (distinct.size === 2 && distinct.has(DICE_CODE.OMNI))
    );
  }

  const remaining = usedDice.slice();
  let voidCount = 0;
  for (const req of requiredCost) {
    if (req.type === DICE_REQUIREMENT_CODE.ENERGY || req.type === DICE_REQUIREMENT_CODE.LEGEND) continue;
    if (req.type === DICE_REQUIREMENT_CODE.VOID) {
      voidCount += req.count;
      continue;
    }
    for (let i = 0; i < req.count; i += 1) {
      const exactIdx = remaining.indexOf(req.type);
      if (exactIdx !== -1) {
        remaining.splice(exactIdx, 1);
      } else {
        const omniIdx = remaining.indexOf(DICE_CODE.OMNI);
        if (omniIdx === -1) return false;
        remaining.splice(omniIdx, 1);
      }
    }
  }
  return remaining.length === voidCount;
}

export class GitcgMatchSession {
  readonly matchId: string;
  readonly seed: number | string;
  readonly engineSeed: number;
  readonly catalog: GitcgCatalog;
  private readonly decks: [DeckSpec, DeckSpec];
  private readonly game: GameInstance;
  private readonly pending: [PendingRpc | null, PendingRpc | null] = [null, null];
  private readonly processedRequestIds = new Set<string>();
  private readonly eventLogs: [GitcgGameEvent[], GitcgGameEvent[]] = [[], []];
  private readonly recordedActions: RecordedActionStep[] = [];
  private readonly waiters = new Set<() => void>();
  private stateVersion = 0;
  private promptSeq = 0;
  private eventSeq = [0, 0];
  private ended = false;
  private disposed = false;
  private winner: PlayerSide | null = null;
  private readonly onUpdate?: () => void;
  private readonly onEnd?: (winner: PlayerSide | null) => void;
  private readonly onError?: (err: Error) => void;

  private constructor(
    opts: MatchSessionOptions,
    seed: number | string,
    engineSeed: number,
    catalog: GitcgCatalog,
    game: GameInstance,
  ) {
    this.matchId = opts.matchId;
    this.seed = seed;
    this.engineSeed = engineSeed;
    this.decks = [
      { characters: [...opts.decks[0].characters], cards: [...opts.decks[0].cards] },
      { characters: [...opts.decks[1].characters], cards: [...opts.decks[1].cards] },
    ];
    this.catalog = catalog;
    this.game = game;
    this.onUpdate = opts.onUpdate;
    this.onEnd = opts.onEnd;
    this.onError = opts.onError;
  }

  static create(opts: MatchSessionOptions): GitcgMatchSession {
    const catalog = opts.catalog ?? getCatalog();
    for (const side of [0, 1] as const) {
      const check = validateDeck(opts.decks[side], catalog);
      if (!check.ok) {
        throw new Error(`Player ${side} deck invalid (${check.code}): ${check.message}`);
      }
    }

    const seed = opts.seed !== undefined && opts.seed !== '' ? opts.seed : generateMatchSeedHex();
    const engineSeed = deriveEngineSeed(seed);
    const cards0 = opts.noShuffle ? [...opts.decks[0].cards] : deterministicShuffle(opts.decks[0].cards, seed, 'deck:p0');
    const cards1 = opts.noShuffle ? [...opts.decks[1].cards] : deterministicShuffle(opts.decks[1].cards, seed, 'deck:p1');

    const initialState = Game.createInitialState({
      decks: [
        { characters: [...opts.decks[0].characters], cards: cards0, noShuffle: true },
        { characters: [...opts.decks[1].characters], cards: cards1, noShuffle: true },
      ],
      data: catalog.data,
      versionBehavior: 'v7.1.0',
      randomSeed: engineSeed,
    });

    const game = new Game(initialState);
    if (opts.alwaysOmni?.[0]) game.players[0].config.alwaysOmni = true;
    if (opts.alwaysOmni?.[1]) game.players[1].config.alwaysOmni = true;

    const session = new GitcgMatchSession(opts, seed, engineSeed, catalog, game);
    session.attachEngineHandlers();
    session.startEngineLoop();
    return session;
  }

  private attachEngineHandlers(): void {
    this.game.onPause = async (_state, _mutations, _canResume) => {
      this.stateVersion += 1;
      this.notifyAll();
    };
    this.game.onIoError = (err) => {
      if (this.disposed || this.ended) return;
      this.onError?.(err);
    };

    for (const side of [0, 1] as const) {
      this.game.players[side].io = {
        notify: (notification) => {
          if (this.disposed) return;
          this.stateVersion += 1;
          this.recordMutations(side, notification.mutation);
          this.notifyAll();
        },
        rpc: (req) => this.handleRpcRequest(side, req),
      };
    }
  }

  private recordMutations(viewer: PlayerSide, mutations: PbExposedMutation[]): void {
    for (const mut of mutations) {
      const ev = sanitizeMutationForViewer(
        viewer,
        mut,
        this.game.state,
        ++this.eventSeq[viewer]!,
        this.stateVersion,
        this.catalog,
      );
      if (ev) {
        this.eventLogs[viewer]!.push(ev);
      }
    }
  }

  private handleRpcRequest(side: PlayerSide, req: RpcRequest): Promise<RpcResponse> {
    if (this.disposed || this.ended) {
      return Promise.reject(new Error('Match already disposed or ended'));
    }
    this.stateVersion += 1;
    const promptId = `p${side}-${++this.promptSeq}`;
    const promptView = sanitizePendingPrompt(side, promptId, this.stateVersion, req, this.game.state, this.catalog);
    if (!promptView) {
      return Promise.reject(new Error(`Unsupported RPC request for side ${side}`));
    }

    return new Promise<RpcResponse>((resolve, reject) => {
      this.pending[side] = {
        promptId,
        stateVersion: this.stateVersion,
        rawRequest: req,
        promptView,
        resolve,
        reject,
      };
      this.notifyAll();
    });
  }

  private startEngineLoop(): void {
    this.game
      .start()
      .then((winner) => {
        if (this.disposed) return;
        this.ended = true;
        this.winner = winner === 0 || winner === 1 ? winner : null;
        this.pending[0] = null;
        this.pending[1] = null;
        this.stateVersion += 1;
        this.notifyAll();
        this.onEnd?.(this.winner);
      })
      .catch((err) => {
        if (this.disposed || this.ended) return;
        const msg = String(err?.message ?? err);
        if (msg.includes('User call terminate')) {
          this.ended = true;
          this.pending[0] = null;
          this.pending[1] = null;
          this.notifyAll();
          return;
        }
        this.ended = true;
        this.pending[0] = null;
        this.pending[1] = null;
        this.notifyAll();
        this.onError?.(err instanceof Error ? err : new Error(msg));
      });
  }

  private notifyAll(): void {
    const list = [...this.waiters];
    this.waiters.clear();
    for (const w of list) w();
    this.onUpdate?.();
  }

  /** 等待直到出现新提示（或对局结束）——供无头测试与 AI 客户端使用 */
  waitForPrompt(side: PlayerSide, timeoutMs = 5000): Promise<PendingPromptView | null> {
    if (this.ended || this.disposed) return Promise.resolve(null);
    if (this.pending[side]) return Promise.resolve(this.pending[side]!.promptView);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(check);
        reject(new Error(`Timed out waiting for prompt on side ${side}`));
      }, timeoutMs);
      const check = () => {
        if (this.ended || this.disposed) {
          clearTimeout(timer);
          resolve(null);
          return;
        }
        const p = this.pending[side];
        if (p) {
          clearTimeout(timer);
          resolve(p.promptView);
          return;
        }
        this.waiters.add(check);
      };
      this.waiters.add(check);
    });
  }

  getStateVersion(): number {
    return this.stateVersion;
  }

  isEnded(): boolean {
    return this.ended;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  getWinner(): PlayerSide | null {
    return this.winner;
  }

  /** 仅返回经严格白名单裁剪的玩家可见状态 */
  getVisibleState(side: PlayerSide): PlayerVisibleState {
    const prompt = this.pending[side]?.promptView ?? null;
    const view = sanitizeVisibleState(side, this.game.state, this.stateVersion, prompt, this.catalog);
    if (this.ended) {
      return {
        ...view,
        phase: 'gameEnd',
        winner: this.winner ?? view.winner,
        pendingPrompt: null,
      };
    }
    return view;
  }

  getLegalActions(side: PlayerSide): PendingPromptView | null {
    return this.pending[side]?.promptView ?? null;
  }

  eventsFor(side: PlayerSide, sinceSeq = 0): GitcgGameEvent[] {
    return this.eventLogs[side]!.filter((e) => e.seq > sinceSeq);
  }

  /** 校验并提交玩家行动：所有非法行动、重复请求、过期 promptId 均在此拦截 */
  submitAction(
    side: PlayerSide,
    params: { promptId: string; requestId?: string; expectedStateVersion?: number; submission: PlayerActionSubmission },
  ): SubmitActionResult {
    if (this.disposed || this.ended) {
      return { ok: false, code: 'MATCH_ENDED', message: '对局已结束' };
    }
    if (params.requestId && this.processedRequestIds.has(params.requestId)) {
      return { ok: true, duplicate: true, stateVersion: this.stateVersion };
    }

    const current = this.pending[side];
    if (!current || current.promptId !== params.promptId) {
      return { ok: false, code: 'STALE_PROMPT', message: '操作提示已过期或未轮到你' };
    }
    if (typeof params.expectedStateVersion === 'number' && params.expectedStateVersion !== current.stateVersion) {
      return { ok: false, code: 'STALE_PROMPT', message: '状态版本已更新，请重试' };
    }

    const rpcReply = this.validateAndBuildRpcResponse(side, current, params.submission);
    if (!rpcReply.ok) {
      return { ok: false, code: 'INVALID_ACTION', message: rpcReply.message };
    }

    if (params.requestId) {
      this.processedRequestIds.add(params.requestId);
      if (this.processedRequestIds.size > 4000) {
        const first = this.processedRequestIds.values().next().value;
        if (first) this.processedRequestIds.delete(first);
      }
    }

    this.recordedActions.push({
      who: side,
      promptId: params.promptId,
      submission: params.submission,
    });

    this.pending[side] = null;
    current.resolve(rpcReply.response);
    return { ok: true, stateVersion: this.stateVersion };
  }

  private validateAndBuildRpcResponse(
    side: PlayerSide,
    pending: PendingRpc,
    submission: PlayerActionSubmission,
  ): { ok: true; response: RpcResponse } | { ok: false; message: string } {
    const r = pending.rawRequest.request;
    if (!r || r.$case !== submission.method) {
      return { ok: false, message: '提交的操作类型与当前阶段不匹配' };
    }

    switch (submission.method) {
      case 'switchHands': {
        const ownHandIds = new Set(this.game.state.players[side]!.hands.map((c) => c.id));
        const removed = Array.isArray(submission.removedHandIds) ? submission.removedHandIds : [];
        const seen = new Set<number>();
        for (const id of removed) {
          if (!ownHandIds.has(id) || seen.has(id)) {
            return { ok: false, message: '换牌列表中包含无效手牌' };
          }
          seen.add(id);
        }
        return { ok: true, response: createRpcResponse('switchHands', { removedHandIds: [...removed] }) };
      }
      case 'chooseActive': {
        if (r.$case !== 'chooseActive') return { ok: false, message: '阶段不匹配' };
        if (!r.value.candidateIds.includes(submission.activeCharacterId)) {
          return { ok: false, message: '所选出战角色不在候选列表中' };
        }
        return { ok: true, response: createRpcResponse('chooseActive', { activeCharacterId: submission.activeCharacterId }) };
      }
      case 'rerollDice': {
        const ownDice = this.game.state.players[side]!.dice;
        const pool = new Map<number, number>();
        for (const d of ownDice) pool.set(Number(d), (pool.get(Number(d)) ?? 0) + 1);
        const reroll = Array.isArray(submission.diceToReroll) ? submission.diceToReroll : [];
        for (const d of reroll) {
          const left = pool.get(d) ?? 0;
          if (left <= 0) return { ok: false, message: '重投骰子包含未持有的元素骰' };
          pool.set(d, left - 1);
        }
        return { ok: true, response: createRpcResponse('rerollDice', { diceToReroll: [...reroll] }) };
      }
      case 'selectCard': {
        if (r.$case !== 'selectCard') return { ok: false, message: '阶段不匹配' };
        if (!r.value.candidateDefinitionIds.includes(submission.selectedDefinitionId)) {
          return { ok: false, message: '所选卡牌不在候选列表中' };
        }
        return { ok: true, response: createRpcResponse('selectCard', { selectedDefinitionId: submission.selectedDefinitionId }) };
      }
      case 'action': {
        if (r.$case !== 'action') return { ok: false, message: '阶段不匹配' };
        const idx = submission.chosenActionIndex;
        if (!Number.isInteger(idx) || idx < 0 || idx >= r.value.action.length) {
          return { ok: false, message: '行动编号越界' };
        }
        const chosen = r.value.action[idx]!;
        if (chosen.validity !== ActionValidity.VALID) {
          return { ok: false, message: '该行动当前不满足执行条件' };
        }
        const ownDice = this.game.state.players[side]!.dice;
        const dicePool = new Map<number, number>();
        for (const d of ownDice) dicePool.set(Number(d), (dicePool.get(Number(d)) ?? 0) + 1);
        const manualProvided = Array.isArray(submission.usedDice);
        const usedDice = manualProvided && submission.usedDice.length > 0
          ? submission.usedDice.map((d) => Number(d))
          : chosen.autoSelectedDice.map((d) => Number(d));
        for (const d of usedDice) {
          const left = dicePool.get(d) ?? 0;
          if (left <= 0) return { ok: false, message: '所选消耗骰子不存在或数量不足' };
          dicePool.set(d, left - 1);
        }
        if (!satisfiesRequiredCost(chosen.requiredCost ?? [], usedDice)) {
          return { ok: false, message: '所选元素骰不满足当前行动的费用要求' };
        }
        if (
          chosen.action?.$case === 'elementalTuning' &&
          !this.game.players[side]!.config.allowTuningAnyDice
        ) {
          const activeChar = this.game.state.players[side]!.characters.find(
            (c) => c.id === this.game.state.players[side]!.activeCharacterId,
          );
          const tagToDice: Record<string, number> = {
            cryo: DICE_CODE.CRYO,
            hydro: DICE_CODE.HYDRO,
            pyro: DICE_CODE.PYRO,
            electro: DICE_CODE.ELECTRO,
            anemo: DICE_CODE.ANEMO,
            geo: DICE_CODE.GEO,
            dendro: DICE_CODE.DENDRO,
          };
          const elTag = activeChar?.definition.tags.find((t) => t in tagToDice);
          const activeEl = elTag ? tagToDice[elTag]! : 0;
          if (usedDice.length !== 1 || usedDice[0] === DICE_CODE.OMNI || (activeEl > 0 && usedDice[0] === activeEl)) {
            return { ok: false, message: '元素调和不能消耗万能骰或当前出战角色同元素骰' };
          }
        }
        return {
          ok: true,
          response: createRpcResponse('action', { chosenActionIndex: idx, usedDice }),
        };
      }
    }
  }

  surrender(side: PlayerSide): void {
    if (this.disposed || this.ended) return;
    this.ended = true;
    this.winner = (side === 0 ? 1 : 0) as PlayerSide;
    this.rejectPending(new Error('Player surrendered'));
    try {
      this.game.terminate();
    } catch {
      /* ignore */
    }
    this.stateVersion += 1;
    this.notifyAll();
    this.onEnd?.(this.winner);
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ended = true;
    this.rejectPending(new Error('Session destroyed'));
    try {
      this.game.terminate();
    } catch {
      /* ignore */
    }
    for (const w of this.waiters) w();
    this.waiters.clear();
    this.processedRequestIds.clear();
  }

  private rejectPending(err: Error): void {
    for (const side of [0, 1] as const) {
      const p = this.pending[side];
      if (p) {
        this.pending[side] = null;
        p.reject(err);
      }
    }
  }

  /** 仅限服务端审计/确定性回放使用，绝不下发给在线玩家 */
  getReplayRecord(): MatchReplayRecord {
    return {
      gameVersion: 'v7.1.0',
      seed: this.seed,
      decks: this.decks,
      actions: this.recordedActions.map((a) => ({ ...a })),
    };
  }
}
