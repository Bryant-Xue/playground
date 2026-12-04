/**
 * 电脑玩家调度器。
 *
 * 电脑玩家就是房间里一个没有 socket 的座位：它只拿到自己那份视图，通过和真人
 * 完全相同的规则引擎入口行动。这里只负责「什么时候想、想完去做、偶尔说句话」。
 *
 * 时序：
 *  - 同一房间同一时刻最多一个待执行的行动（任何时候只有一个人需要行动）；
 *  - 每次行动前先等上一手的动画播完（settleMs），再加上思考时间；
 *  - AI 大模型玩家说的话按阅读时间排队：她说话期间其他电脑玩家也会等她说完再动。
 */
import { GIFT_KINDS, pick, type BotLevel, type GiftKind, type Rng } from '@pt/shared';
import type { GameAdapter } from './adapters.js';
import type { LlmConfig } from './config.js';
import { askPick, askQuip } from './llm.js';
import { buildCrossGameMemoryPrompt, recordMatchAndDistill } from './whaleMemory.js';

export interface BotRoom {
  code: string;
  game: unknown | null;
  players: Map<string, { id: string; nickname: string; isBot?: boolean; botLevel?: BotLevel }>;
}

export interface BotDirectorDeps<R extends BotRoom> {
  adapter: GameAdapter;
  dispatch(room: R, fn: (state: unknown) => ReturnType<GameAdapter['apply']>): ReturnType<GameAdapter['apply']>;
  chat(room: R, fromId: string, msg: { phrase: number; taunt?: number; targetId?: string; text?: string }): void;
  gift(room: R, fromId: string, targetId: string, kind: GiftKind): void;
  scale: number;
  rng?: Rng;
  llm: LlmConfig | null;
  fetchImpl?: typeof fetch;
}

export interface BotDirector<R extends BotRoom> {
  onUpdate(room: R, events: unknown[]): void;
  onGift(room: R, fromId: string, targetId: string, kind: GiftKind): void;
  onTalk(room: R, fromId: string, targetId: string, text: string): void;
  forgetRoom(room: R): void;
  close(): void;
}

const RETURN_GIFT: Record<GiftKind, GiftKind> = {
  rose: 'kiss',
  kiss: 'rose',
  cappuccino: 'beer',
  beer: 'beer',
  thumb: 'thumb',
  egg: 'tomato',
  tomato: 'egg',
  slipper: 'bomb',
  bomb: 'slipper',
};

export function createBotDirector<R extends BotRoom>(deps: BotDirectorDeps<R>): BotDirector<R> {
  const { adapter } = deps;
  const rng = deps.rng ?? Math.random;
  let closed = false;
  const tasks = new Map<string, NodeJS.Timeout>();
  const extra = new Set<NodeJS.Timeout>();
  /** 房间：其他电脑玩家要等到这个时间之后才行动（让人读完 AI 的话） */
  const holdUntil = new Map<string, number>();
  /** 每个 AI 玩家这句话预计读完的时间 */
  const voiceUntil = new Map<string, number>();
  const spoken = new Map<string, string[]>();
  const history = new Map<string, string[]>();
  const lastSocial = new Map<string, number>();
  const lastQuip = new Map<string, number>();
  /** 正在等大模型回复的 AI 玩家 */
  const thinking = new Set<string>();
  /** 实时反应（抢铃）：`房间:玩家` → 已安排的反应和当时的局面签名 */
  const reactions = new Map<string, { handle: NodeJS.Timeout; signature: string }>();

  function clearReactions(room: R): void {
    for (const [key, r] of reactions) {
      if (key.startsWith(`${room.code}:`)) {
        clearTimeout(r.handle);
        reactions.delete(key);
      }
    }
  }

  /** 每次局面变化：给每个电脑玩家安排（或保留）一次实时反应 */
  function scheduleReactions(room: R, events: unknown[]): void {
    const state = room.game;
    if (!adapter.reaction || !adapter.signature) return;
    if (!state || adapter.isOver(state)) {
      clearReactions(room);
      return;
    }
    const signature = adapter.signature(state);
    for (const bot of bots(room)) {
      const key = `${room.code}:${bot.id}`;
      const existing = reactions.get(key);
      if (existing && existing.signature === signature) continue;
      if (existing) {
        clearTimeout(existing.handle);
        reactions.delete(key);
      }
      const view = adapter.view(state, bot.id, Date.now());
      const plan = adapter.reaction(view, bot.botLevel ?? 'normal', rng, events);
      if (!plan) continue;
      const handle = setTimeout(() => {
        reactions.delete(key);
        const current = room.game;
        if (closed || !current || adapter.signature!(current) !== signature) return;
        deps.dispatch(room, (s) => adapter.apply(s, bot.id, plan.action, Date.now(), rng));
      }, plan.delayMs * deps.scale);
      reactions.set(key, { handle, signature });
    }
  }

  const readMs = (text: string) => (1500 + [...text].length * 150) * deps.scale;

  function later(room: R, ms: number, fn: () => void): void {
    const handle = setTimeout(() => {
      extra.delete(handle);
      if (!closed) fn();
    }, Math.max(0, ms));
    extra.add(handle);
  }

  function nameOf(room: R) {
    return (id: string | null | undefined) => (id ? (room.players.get(id)?.nickname ?? '某人') : '某人');
  }

  /** AI 说话：按阅读时间排队；droppable 的闲话等太久就不说了 */
  function speak(room: R, botId: string, text: string, opts: { droppable?: boolean; targetId?: string } = {}): number | null {
    if (!room.players.has(botId)) return null;
    const now = Date.now();
    const wait = Math.max(0, (voiceUntil.get(botId) ?? 0) - now);
    if (opts.droppable && wait > 2500 * deps.scale) return null;
    const end = now + wait + readMs(text);
    voiceUntil.set(botId, end);
    holdUntil.set(room.code, Math.max(holdUntil.get(room.code) ?? 0, end));
    const emit = () => {
      if (!room.players.has(botId)) return;
      const lines = spoken.get(botId) ?? [];
      lines.push(text);
      spoken.set(botId, lines.slice(-6));
      deps.chat(room, botId, { phrase: -1, text, ...(opts.targetId ? { targetId: opts.targetId } : {}) });
    };
    if (wait > 0) later(room, wait, emit);
    else emit();
    return end;
  }

  function bots(room: R) {
    return [...room.players.values()].filter((p) => p.isBot);
  }

  function phraseIndex(text: string): number {
    return adapter.phrases.indexOf(text);
  }

  function socialOk(botId: string, gapMs = 6000): boolean {
    const now = Date.now();
    if (now - (lastSocial.get(botId) ?? 0) < gapMs * Math.max(deps.scale, 0.01)) return false;
    lastSocial.set(botId, now);
    return true;
  }

  /* ------------------------------ 行动调度 ------------------------------ */

  function schedule(room: R, events: unknown[]): void {
    const prev = tasks.get(room.code);
    if (prev) {
      clearTimeout(prev);
      tasks.delete(room.code);
    }
    const state = room.game;
    if (!state || adapter.isOver(state)) return;
    const actorId = adapter.actor(state);
    if (!actorId) return;
    const actor = room.players.get(actorId);
    if (!actor?.isBot) return;
    if (thinking.has(actorId)) return;
    const level = actor.botLevel ?? 'normal';
    const view = adapter.view(state, actorId, Date.now());
    const delay = Math.max(
      adapter.readyInMs?.(view) ?? 0,
      (adapter.settleMs(events) + adapter.thinkMs(view, level, rng)) * deps.scale,
    );
    const version = (state as { version: number }).version;
    const run = () => {
      tasks.delete(room.code);
      const current = room.game;
      if (closed || !current || (current as { version: number }).version !== version) return;
      // 有人在说话：等读完
      const hold = (holdUntil.get(room.code) ?? 0) - Date.now();
      if (hold > 30) {
        tasks.set(room.code, setTimeout(run, hold));
        return;
      }
      if (level === 'ai' && deps.llm) void actWithLlm(room, actorId, version);
      else act(room, actorId, level, version);
    };
    tasks.set(room.code, setTimeout(run, delay));
  }

  function act(room: R, botId: string, level: BotLevel, version: number, chosen?: unknown): void {
    const state = room.game;
    if (!state || (state as { version: number }).version !== version || adapter.actor(state) !== botId) return;
    const view = adapter.view(state, botId, Date.now());
    const action = chosen ?? adapter.decide(view, level, rng);
    if (!action) return;
    const result = deps.dispatch(room, (s) => adapter.apply(s, botId, action, Date.now(), rng));
    if (!result.ok) {
      // 理论上不会发生；退回最稳妥的打法
      const fallback = adapter.decide(view, 'normal', rng);
      if (fallback) deps.dispatch(room, (s) => adapter.apply(s, botId, fallback, Date.now(), rng));
    }
  }

  async function actWithLlm(room: R, botId: string, version: number): Promise<void> {
    const state = room.game;
    if (!state || !deps.llm) return;
    const view = adapter.view(state, botId, Date.now());
    const candidates = adapter.candidates(view, rng);
    if (candidates.length <= 1) {
      act(room, botId, 'ai', version, candidates[0]?.action);
      return;
    }
    thinking.add(botId);
    let pickResult: Awaited<ReturnType<typeof askPick>> = null;
    try {
      pickResult = await askPick(
        deps.llm,
        {
          rules: adapter.rules,
          situation: adapter.describeView(view, nameOf(room)),
          memoryPrompt: buildCrossGameMemoryPrompt([...room.players.values()].filter((p) => p.id !== botId).map((p) => p.nickname), adapter.id),
          history: history.get(room.code) ?? [],
          candidates,
          recentLines: spoken.get(botId) ?? [],
        },
        9000,
        deps.fetchImpl,
      );
    } finally {
      thinking.delete(botId);
    }
    if (closed || !room.game) return;
    if ((room.game as { version: number }).version !== version) {
      // 想的时候局面变了（例如超时被代打）：按新局面重新安排
      schedule(room, []);
      return;
    }
    const chosen = pickResult ? candidates[pickResult.index]!.action : candidates[0]!.action;
    if (pickResult?.say) {
      // 先说话，说完一小会儿再出手（其他电脑玩家也会等她读完）
      const end = speak(room, botId, pickResult.say);
      const wait = end ? Math.min(end - Date.now(), 1400 * deps.scale) : 0;
      later(room, wait, () => act(room, botId, 'ai', version, chosen));
    } else {
      act(room, botId, 'ai', version, chosen);
    }
  }

  /* ------------------------------ 社交反应 ------------------------------ */

  function react(room: R, events: unknown[]): void {
    const name = nameOf(room);
    const list = history.get(room.code) ?? [];
    for (const event of events) {
      const text = adapter.describeEvent(event, name);
      if (text) list.push(text);
    }
    history.set(room.code, list.slice(-40));

    for (const bot of bots(room)) {
      for (const event of events) {
        const e = event as { type: string } & Record<string, unknown>;
        // AI 大模型玩家：对值得一说的事吐槽一句（有冷却）
        if (bot.botLevel === 'ai' && deps.llm) {
          const situation = adapter.notable(event, name, bot.id);
          const now = Date.now();
          if (situation && now - (lastQuip.get(bot.id) ?? 0) > 9000 * deps.scale && rng() < 0.45) {
            lastQuip.set(bot.id, now);
            void askQuip(deps.llm, situation, spoken.get(bot.id) ?? [], 6000, deps.fetchImpl, buildCrossGameMemoryPrompt([...room.players.values()].filter((p) => p.id !== bot.id).map((p) => p.nickname), adapter.id)).then((line) => {
              if (line && !closed) speak(room, bot.id, line, { droppable: true });
            });
          }
          continue;
        }
        // 普通电脑玩家：偶尔用快捷语、扔道具
        if (e.type === 'SHOWDOWN') {
          const sd = e.showdown as { losers: string[]; reason: string; triggerId: string };
          if (sd.losers.includes(bot.id) && rng() < 0.25 && socialOk(bot.id)) {
            later(room, 900 * deps.scale, () => deps.chat(room, bot.id, { phrase: phraseIndex('我太难了') }));
          } else if (sd.reason !== 'knock' && sd.triggerId !== bot.id && rng() < 0.2 && socialOk(bot.id)) {
            later(room, 1200 * deps.scale, () => deps.gift(room, bot.id, sd.triggerId, pick(['rose', 'thumb', 'egg'] as GiftKind[], rng)));
          }
        } else if (e.type === 'KNOCKED' && e.playerId !== bot.id && rng() < 0.12 && socialOk(bot.id)) {
          later(room, 700 * deps.scale, () => deps.chat(room, bot.id, { phrase: -1, taunt: adapter.taunts.indexOf('我看穿你了'), targetId: e.playerId as string }));
        } else if (e.type === 'ROLLED' && e.outcome !== 'add' && e.playerId !== bot.id) {
          if (rng() < 0.18 && socialOk(bot.id)) {
            later(room, 800 * deps.scale, () =>
              rng() < 0.5
                ? deps.gift(room, bot.id, e.playerId as string, 'tomato')
                : deps.chat(room, bot.id, { phrase: -1, taunt: adapter.taunts.indexOf('贪心了吧？'), targetId: e.playerId as string }),
            );
          }
        } else if (e.type === 'ROLLED' && e.outcome !== 'add' && e.playerId === bot.id && rng() < 0.2 && socialOk(bot.id)) {
          later(room, 700 * deps.scale, () => deps.chat(room, bot.id, { phrase: phraseIndex('我太难了') }));
        } else if (e.type === 'RING_WRONG' && e.playerId !== bot.id && rng() < 0.2 && socialOk(bot.id)) {
          later(room, 700 * deps.scale, () =>
            rng() < 0.5
              ? deps.gift(room, bot.id, e.playerId as string, 'egg')
              : deps.chat(room, bot.id, { phrase: -1, taunt: adapter.taunts.indexOf('手滑了吧？'), targetId: e.playerId as string }),
          );
        } else if (e.type === 'GAME_OVER') {
          if (deps.llm && bot === bots(room)[0]) {
            const winId = (e.winnerId as string | null) ?? null;
            const humans = [...room.players.values()].filter((p) => !p.isBot);
            if (humans.length > 0) {
              void recordMatchAndDistill(deps.llm, {
                game: adapter.id,
                participants: humans.map((h) => ({ nickname: h.nickname, won: h.id === winId, statsLine: h.id === winId ? '本局获胜' : '本局未获胜' })),
                publicLog: history.get(room.code) ?? [],
              });
            }
          }
          const winner = e.winnerId as string | null;
          if (winner === bot.id && rng() < 0.6) {
            later(room, 1000 * deps.scale, () => deps.chat(room, bot.id, { phrase: phraseIndex('再来一局！') }));
          } else if (winner && winner !== bot.id && rng() < 0.35) {
            later(room, 1400 * deps.scale, () => deps.gift(room, bot.id, winner, pick(['rose', 'thumb', 'beer'] as GiftKind[], rng)));
          }
        }
      }
    }
  }

  return {
    onUpdate(room, events) {
      if (closed) return;
      react(room, events);
      schedule(room, events);
      scheduleReactions(room, events);
    },
    onGift(room, fromId, targetId, kind) {
      const target = room.players.get(targetId);
      if (!target?.isBot || fromId === targetId || closed) return;
      if (target.botLevel === 'ai' && deps.llm && rng() < 0.6) {
        const from = room.players.get(fromId)?.nickname ?? '有人';
        const meta = GIFT_KINDS.includes(kind) ? kind : 'thumb';
        void askQuip(deps.llm, `${from} 朝你扔了一个「${meta}」`, spoken.get(targetId) ?? [], 6000, deps.fetchImpl, buildCrossGameMemoryPrompt([from], adapter.id)).then((line) => {
          if (line) speak(room, targetId, line, { droppable: true, targetId: fromId });
        });
        return;
      }
      if (rng() < 0.5 && socialOk(targetId, 3000)) {
        later(room, (700 + rng() * 900) * deps.scale, () => {
          if (room.players.has(fromId) && room.players.has(targetId)) deps.gift(room, targetId, fromId, RETURN_GIFT[kind]);
        });
      }
    },
    onTalk(room, fromId, targetId, text) {
      const target = room.players.get(targetId);
      if (!target?.isBot || target.botLevel !== 'ai' || !deps.llm || closed) return;
      const from = room.players.get(fromId)?.nickname ?? '有人';
      void askQuip(deps.llm, `${from} 对你说：「${text.slice(0, 60)}」（回他一句）`, spoken.get(targetId) ?? [], 7000, deps.fetchImpl, buildCrossGameMemoryPrompt([from], adapter.id)).then(
        (line) => {
          if (line) speak(room, targetId, line, { targetId: fromId });
        },
      );
    },
    forgetRoom(room) {
      clearReactions(room);
      const t = tasks.get(room.code);
      if (t) clearTimeout(t);
      tasks.delete(room.code);
      holdUntil.delete(room.code);
      history.delete(room.code);
    },
    close() {
      closed = true;
      for (const t of tasks.values()) clearTimeout(t);
      for (const t of extra) clearTimeout(t);
      for (const r of reactions.values()) clearTimeout(r.handle);
      reactions.clear();
      tasks.clear();
      extra.clear();
    },
  };
}
