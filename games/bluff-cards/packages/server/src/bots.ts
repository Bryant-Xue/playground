import { buildCrossGameMemoryPrompt, recordMatchAndDistill } from './whaleMemory.js';
/**
 * 电脑玩家调度器。
 *
 * 电脑玩家就是房间里一个没有 socket 的普通席位：它看到的只是自己那份
 * buildView() 视图和公开事件（和真人一模一样），通过与真人相同的规则引擎入口行动。
 * 这里只负责「什么时候想、想完去做」，决策本身在 @bluff-cards/shared 的 bot.ts。
 */

import {
  applyChallenge,
  buildView,
  createBotMemory,
  decideBotAction,
  declineChallenge,
  observeEvent,
  passTurn,
  playCards,
  rememberOwnPlay,
  syncBotView,
  searchBestAction,
  type BotAction,
  type BotLevel,
  type BotMemory,
  type GameState,
  type GiftKind,
  type RuleEvent,
} from '@bluff-cards/shared';
import type { RoomRecord } from './room.js';
import { WHALE_OWNER } from './persona.js';
import { askLlm, askQuip, createChallengeRecord, type ChallengeRecord, type LlmConfig } from './llm.js';
import { BOT_LEVEL_LABEL } from '@bluff-cards/shared';

type Outcome = ReturnType<typeof playCards>;

export interface BotDirectorDeps {
  dispatch(room: RoomRecord, fn: (state: GameState) => Outcome): Outcome;
  gift(room: RoomRecord, fromId: string, targetId: string, kind: GiftKind): void;
  /** phrase 为快捷语下标；AI 大模型玩家自己说的话用 phrase=-1 + text */
  chat(room: RoomRecord, fromId: string, phrase: number, text?: string): void;
  /** 思考时间倍率 */
  scale: number;
  rng?: () => number;
  /** 配置了大模型时，「AI 大模型」玩家用它思考 */
  llm?: LlmConfig | null;
  /** 测试用：替换网络请求 */
  fetchImpl?: typeof fetch;
}

interface Task {
  key: string;
  handle: NodeJS.Timeout;
}

export interface BotDirector {
  onEvents(room: RoomRecord, events: RuleEvent[]): void;
  onState(room: RoomRecord): void;
  onGift(room: RoomRecord, fromId: string, targetId: string, kind: GiftKind): void;
  /** 有人对 AI 大模型玩家说话（打字或吐槽短句），她会回一句 */
  onTalk(room: RoomRecord, fromId: string, targetId: string, text: string): void;
  forgetPlayer(playerId: string): void;
  forgetRoom(room: RoomRecord): void;
  close(): void;
}

const RETURN_GIFT: Partial<Record<GiftKind, GiftKind>> = {
  rose: 'kiss',
  kiss: 'rose',
  cappuccino: 'beer',
  beer: 'cappuccino',
  thumb: 'thumb',
  egg: 'tomato',
  tomato: 'egg',
  slipper: 'bomb',
  bomb: 'slipper',
};

export function createBotDirector(deps: BotDirectorDeps): BotDirector {
  const rng = deps.rng ?? Math.random;
  let closed = false;
  const memories = new Map<string, BotMemory>();
  const tasks = new Map<string, Task>();
  const socialTimers = new Set<NodeJS.Timeout>();
  const lastSocial = new Map<string, number>();
  /** AI 大模型玩家最近说过的话（人设要求最近五句不重复） */
  const spoken = new Map<string, string[]>();
  /** 每只鲸鱼当前这句话预计读完的时间 */
  const voiceUntil = new Map<string, number>();
  /** 房间里其他电脑玩家要等到这个时间之后再行动（让人读完鲸鱼的话） */
  const holdUntil = new Map<string, number>();
  /** 房间里正在思考（等大模型回复）的鲸鱼数 */
  const thinking = new Map<string, number>();
  /** 一句话需要的阅读时间 */
  const readMs = (text: string) => (1600 + text.length * 160) * deps.scale;

  /**
   * 鲸鱼说话：同一只鲸鱼的话按阅读时间排队，不会一句接一句地刷；
   * droppable 的闲话如果要等太久就不说了（过时的话说出来反而莫名其妙）。
   * 返回这句话预计读完的时间；被丢弃时返回 null。
   */
  function speak(room: RoomRecord, botId: string, text: string, opts: { droppable?: boolean } = {}): number | null {
    if (!room.players.has(botId)) return null;
    const now = Date.now();
    const wait = Math.max(0, (voiceUntil.get(botId) ?? 0) - now);
    if (opts.droppable && wait > 2500 * deps.scale) return null;
    const end = now + wait + readMs(text);
    voiceUntil.set(botId, end);
    holdUntil.set(room.code, Math.max(holdUntil.get(room.code) ?? 0, end));
    const emit = () => {
      const lines = spoken.get(botId) ?? [];
      lines.push(text);
      spoken.set(botId, lines.slice(-5));
      deps.chat(room, botId, -1, text);
    };
    if (wait > 0) later(room, botId, wait, emit);
    else emit();
    return end;
  }

  /** 本局的公开统计：本回合各点数宣称了多少张、揭牌亮出过多少张真牌 */
  const tableStats = new Map<string, { roundClaimed: Map<string, number>; revealed: Map<string, number> }>();
  function statsOf(room: RoomRecord) {
    let st = tableStats.get(room.code);
    if (!st) {
      st = { roundClaimed: new Map(), revealed: new Map() };
      tableStats.set(room.code, st);
    }
    return st;
  }
  function tableFacts(room: RoomRecord, focusRank: string | null): string[] {
    const game = room.game;
    if (!game) return [];
    const st = statsOf(room);
    const facts: string[] = [];
    const decks = game.config.deckCount;
    const wilds = decks * ((game.config.enableSmallJoker ? 1 : 0) + (game.config.enableBigJoker ? 1 : 0));
    const identical = game.config.dealMode === 'identical';
    for (const [rank, n] of st.roundClaimed) {
      const total = identical ? '（相同手牌模式，总数取决于开局手牌）' : `，整副牌里一共只有 ${4 * decks} 张 ${rank} 外加 ${wilds} 张万能牌`;
      facts.push(`这一回合大家已经一共宣称打出了 ${n} 张 ${rank}${total}`);
    }
    if (focusRank && st.revealed.get(focusRank)) {
      facts.push(`本局揭牌时已经亮出过 ${st.revealed.get(focusRank)} 张真的 ${focusRank}`);
    }
    return facts;
  }
  const isLlmBot = (bot: { botLevel?: BotLevel }) => bot.botLevel === 'ai' && Boolean(deps.llm);
  /** 鲸鱼的揭牌战绩（跨局保留，让她长记性） */
  const records = new Map<string, ChallengeRecord>();
  const recordOf = (id: string) => {
    let r = records.get(id);
    if (!r) {
      r = createChallengeRecord();
      records.set(id, r);
    }
    return r;
  };

  /** 每个房间最近的公开记录（给大模型看的，与真人看到的一致） */
  const histories = new Map<string, string[]>();
  const nameIn = (room: RoomRecord) => (id: string | null | undefined) =>
    (id && room.players.get(id)?.nickname) || (id && room.game?.nicknames[id]) || '某人';
  function record(room: RoomRecord, events: RuleEvent[]): void {
    const name = nameIn(room);
    const list = histories.get(room.code) ?? [];
    for (const event of events) {
      const st = statsOf(room);
      if (event.type === 'GAME_STARTED') {
        list.length = 0;
        st.roundClaimed.clear();
        st.revealed.clear();
      } else if (event.type === 'CARDS_PLAYED') {
        st.roundClaimed.set(event.play.claimedRank, (st.roundClaimed.get(event.play.claimedRank) ?? 0) + event.play.claimedCount);
      } else if (event.type === 'REVEALED' || event.type === 'PILE_BURNED') {
        st.roundClaimed.clear();
        if (event.type === 'REVEALED') {
          for (const c of event.resolution.revealedCards) {
            if (c.kind === 'normal' && c.rank) st.revealed.set(c.rank, (st.revealed.get(c.rank) ?? 0) + 1);
          }
        }
      }
      if (event.type === 'GAME_STARTED') list.length = 0;
      else if (event.type === 'CARDS_PLAYED') list.push(`${name(event.play.playerId)} 宣称打出 ${event.play.claimedCount} 张 ${event.play.claimedRank}`);
      else if (event.type === 'PLAYER_PASSED') list.push(`${name(event.playerId)} 选择不出`);
      else if (event.type === 'PILE_BURNED')
        list.push(`其他人都不出，牌堆 ${event.count} 张进了弃牌堆（不再参与本局），${name(event.starterId)} 重新起手`);
      else if (event.type === 'NO_CHALLENGE') list.push(`没人揭，${name(event.playerId)} 这一手进了牌堆（牌堆 ${event.pileCount} 张）`);
      else if (event.type === 'REVEALED') {
        const r = event.resolution;
        const shown = r.revealedCards.map((c) => (c.kind === 'normal' ? c.rank : c.kind === 'big' ? '大王' : '小王')).join(' ');
        list.push(
          `${name(r.challengerId)} 揭了 ${name(r.playerId)}：亮出 [${shown}]，${r.lied ? '说谎' : '是真的'}，${name(r.collectorId)} 收走 ${r.collectedCount} 张`,
        );
      }
    }
    histories.set(room.code, list.slice(-20));
  }

  const bots = (room: RoomRecord) => [...room.players.values()].filter((p) => p.isBot);
  const memoryOf = (id: string) => {
    let memory = memories.get(id);
    if (!memory) {
      memory = createBotMemory();
      memories.set(id, memory);
    }
    return memory;
  };
  const between = (min: number, max: number) => (min + rng() * (max - min)) * deps.scale;

  function cancel(botId: string): void {
    const task = tasks.get(botId);
    if (task) clearTimeout(task.handle);
    tasks.delete(botId);
  }

  /** 稍后发一条互动（同一个机器人至少间隔 8 秒，避免刷屏） */
  function social(
    room: RoomRecord,
    botId: string,
    chance: number,
    act: () => void,
    opts: { cooldown?: number; delay?: number } = {},
  ): void {
    if (rng() >= chance) return;
    const now = Date.now();
    if (now - (lastSocial.get(botId) ?? 0) < (opts.cooldown ?? 8_000)) return;
    lastSocial.set(botId, now);
    later(room, botId, opts.delay ?? between(700, 1800), act);
  }

  /** 延时执行（机器人离开房间 / 服务关闭时自动作废） */
  function later(room: RoomRecord, botId: string, delay: number, act: () => void): void {
    const handle = setTimeout(() => {
      socialTimers.delete(handle);
      if (closed || !room.players.has(botId)) return;
      act();
    }, Math.max(0, delay));
    socialTimers.add(handle);
  }

  /** 当前局面下这个机器人需要做决定的「题目」；同一道题只想一次 */
  function taskKey(game: GameState, botId: string): string | null {
    if (game.phase === 'PLAYER_TURN' && game.currentPlayerId === botId) {
      return `turn:${game.deadline ?? 0}`;
    }
    if (
      game.phase === 'CHALLENGE_WINDOW' &&
      game.challenge &&
      !game.challenge.locked &&
      game.challenge.eligiblePlayerIds.includes(botId) &&
      game.activePlay
    ) {
      return `challenge:${game.activePlay.playerId}:${game.activePlay.at}`;
    }
    return null;
  }

  function sameAction(a: BotAction, b: BotAction): boolean {
    if (a.type !== b.type) return false;
    if (a.type === 'play' && b.type === 'play') {
      return a.claimedRank === b.claimedRank && a.cardIds.slice().sort().join() === b.cardIds.slice().sort().join();
    }
    return true;
  }

  function perform(room: RoomRecord, botId: string, memory: BotMemory, action: BotAction, view: ReturnType<typeof buildView>): void {
    let result: Outcome;
    if (action.type === 'play') {
      const chosen = view.yourHand.filter((card) => action.cardIds.includes(card.id));
      result = deps.dispatch(room, (state) =>
        playCards(state, botId, action.cardIds, action.claimedRank, Date.now()),
      );
      if (result.ok) rememberOwnPlay(memory, chosen);
    } else if (action.type === 'challenge') {
      result = deps.dispatch(room, (state) => applyChallenge(state, botId, Date.now()));
    } else if (action.type === 'pass') {
      result = deps.dispatch(room, (state) => passTurn(state, botId, Date.now()));
    } else {
      return; // 抢答制：不揭就什么也不做
    }
    // 抢答制下「被别人抢先」是正常现象，不算错误
    const raced = ['ALREADY_CHALLENGED', 'CHALLENGE_WINDOW_CLOSED', 'INVALID_PHASE', 'NOT_YOUR_TURN'];
    if (!result.ok && !raced.includes(result.error.code)) {
      console.warn(`[房间 ${room.code}] 电脑玩家操作被拒绝：${result.error.message}`);
    }
  }

  function act(room: RoomRecord, botId: string, level: BotLevel, key: string): void {
    tasks.delete(botId);
    const game = room.game;
    if (!game || taskKey(game, botId) !== key) return;
    const isWhale = level === 'ai' && Boolean(deps.llm);

    // 鲸鱼在说话 / 思考时，其他电脑玩家先等一等，别抢在她前面操作（真人不受影响）
    if (!isWhale) {
      const now = Date.now();
      const busy = (thinking.get(room.code) ?? 0) > 0;
      const until = Math.max(holdUntil.get(room.code) ?? 0, busy ? now + 400 * deps.scale : 0);
      if (until > now) {
        const handle = setTimeout(() => act(room, botId, level, key), until - now + between(200, 600));
        tasks.set(botId, { key, handle });
        return;
      }
    }

    const now = Date.now();
    const view = { ...buildView(game, botId, now), config: game.config };
    const memory = memoryOf(botId);

    if (isWhale && deps.llm) {
      // 1) 计算器：前瞻模拟每个候选操作的胜率
      const search = searchBestAction(view, memory, rng, { samples: 64, timeBudgetMs: 1000 });
      // 2) 大模型从候选里挑一个，并决定说什么
      const budget = key.startsWith('turn:') ? 20_000 : Math.max(800, view.challengeRemainingMs - 900);
      const inChallenge = key.startsWith('challenge:');
      if (inChallenge) thinking.set(room.code, (thinking.get(room.code) ?? 0) + 1);
      void askLlm(
        deps.llm,
        {
          view,
          memory,
          history: histories.get(room.code) ?? [],
          nameOf: nameIn(room),
          recentLines: spoken.get(botId),
          record: recordOf(botId),
          options: search?.candidates,
          tableFacts: tableFacts(room, view.lastClaim?.rank ?? view.roundClaim ?? null),
        },
        budget,
        deps.fetchImpl,
      )
        .then((decision) => {
          const current = room.game;
          if (closed || !current || !room.players.has(botId) || taskKey(current, botId) !== key) return;
          const freshView = { ...buildView(current, botId, Date.now()), config: current.config };
          let action: BotAction | null = decision;
          let say = decision?.say;
          if (search) {
            // 她挑的操作明显比计算器的最佳差（胜率低 8 个百分点以上）就改用最佳，免得乱来；
            // 改了操作就不说她原来那句话，免得话和动作对不上
            const chosen = decision ? search.candidates.find((c) => sameAction(c.action, decision)) : undefined;
            if (!decision || !chosen || chosen.winRate < search.best.winRate - 0.08) {
              action = search.best.action;
              if (decision) say = undefined;
            }
          } else if (!action) {
            action = decideBotAction(freshView, memory, 'hard', rng);
          }
          if (!action) return;
          console.log(
            `[房间 ${room.code}] ${nameIn(room)(botId)}（${BOT_LEVEL_LABEL.ai}）：${action.type}` +
              `${decision?.reason ? ` —— ${decision.reason}` : ''}${decision && action !== decision ? '（计算器修正）' : ''}`,
          );

          if (action.type === 'challenge') {
            // 揭牌前先放狠话，等大家读完再揭（不超过质疑窗口）
            const end = say ? speak(room, botId, say) : null;
            const pause = end ? Math.min(end - Date.now(), Math.max(0, freshView.challengeRemainingMs - 500)) : 0;
            const go = action;
            later(room, botId, Math.max(0, pause), () => {
              const game = room.game;
              if (!game || taskKey(game, botId) !== key) return; // 被别人抢先了
              perform(room, botId, memory, go, freshView);
            });
            return;
          }
          if (say) speak(room, botId, say, { droppable: action.type === 'decline' });
          perform(room, botId, memory, action, freshView);
        })
        .finally(() => {
          if (inChallenge) thinking.set(room.code, Math.max(0, (thinking.get(room.code) ?? 1) - 1));
        });
      return;
    }

    const action = decideBotAction(view, memory, level, rng);
    if (!action) return;
    perform(room, botId, memory, action, view);
  }

  function onState(room: RoomRecord): void {
    const game = room.game;
    for (const bot of bots(room)) {
      // 每次状态变化都同步一次视图：收牌后的复盘学习依赖它
      if (game && game.order.includes(bot.id)) syncBotView(memoryOf(bot.id), buildView(game, bot.id, Date.now()));
      const key = game && game.order.includes(bot.id) ? taskKey(game, bot.id) : null;
      const existing = tasks.get(bot.id);
      if (existing && existing.key === key) continue;
      cancel(bot.id);
      if (!game || !key) continue;

      const view = buildView(game, bot.id, Date.now());
      let delay: number;
      if (key.startsWith('turn:')) {
        delay = between(1100, 2800) + Math.min(1200, view.yourHand.length * 40 * deps.scale);
      } else {
        // 抢答：想揭的人要手快；下家不揭的话正常思考后跟牌（跟上了别人就揭不了）
        const latest = Math.max(0, view.challengeRemainingMs - 900);
        delay = Math.min(latest, view.isNextUp ? between(1200, 3200) : between(700, 2600));
      }
      const level = bot.botLevel ?? 'normal';
      // 大模型本身就要想一会儿，不再额外「假装思考」太久
      if (level === 'ai' && deps.llm) delay = Math.min(delay, between(300, 700));
      const handle = setTimeout(() => act(room, bot.id, level, key), delay);
      tasks.set(bot.id, { key, handle });
    }
  }

  function onEvents(room: RoomRecord, events: RuleEvent[]): void {
    const list = bots(room);
    if (list.length === 0) return;
    record(room, events);
    for (const event of events) {
      for (const bot of list) observeEvent(memoryOf(bot.id), event, bot.id);

      // AI 大模型玩家：自己组织语言吐槽（每件事最多一只鲸鱼开口）
      const whales = list.filter(isLlmBot);
      const others = list.filter((b) => !isLlmBot(b));
      if (whales.length > 0) quip(room, whales, event);

      if (event.type === 'REVEALED' && event.resolution.challengerId) {
        const r = event.resolution;
        const challenger = list.find((b) => b.id === r.challengerId);
        if (challenger && isLlmBot(challenger)) {
          const rec = recordOf(challenger.id);
          rec.made += 1;
          if (r.lied) rec.right += 1;
          else {
            rec.wrong += 1;
            rec.collectedByMistakes += r.collectedCount;
            const name = nameIn(room);
            rec.lessons = [
              ...rec.lessons,
              `揭了 ${name(r.playerId)} 的 ${r.claimedCount} 张 ${r.claimedRank}，结果是真的，白收 ${r.collectedCount} 张`,
            ].slice(-5);
          }
        }
      }

      if (event.type === 'REVEALED') {
        const res = event.resolution;
        for (const bot of list) {
          if (res.playerId === bot.id && !res.lied && res.challengerId) {
            const kind = pickOf(['egg', 'tomato', 'slipper'] as const);
            social(room, bot.id, 0.3, () => deps.gift(room, bot.id, res.challengerId!, kind));
          }
        }
        for (const bot of others) {
          if (res.challengerId === bot.id && res.lied) {
            social(room, bot.id, 0.35, () => deps.chat(room, bot.id, 2)); // 我信你个鬼！
          } else if (res.collectorId === bot.id && res.collectedCount >= 8) {
            social(room, bot.id, 0.3, () => deps.chat(room, bot.id, 4)); // 别骗我，我会哭的
          }
        }
      } else if (event.type === 'GAME_OVER') {
        for (const bot of others) {
          if (event.result.winnerId === bot.id) social(room, bot.id, 0.6, () => deps.chat(room, bot.id, 3));
          else social(room, bot.id, 0.2, () => deps.chat(room, bot.id, 7));
        }
      } else if (event.type === 'CARDS_PLAYED' && event.play.claimedCount >= 4) {
        const bot = others.find((b) => b.id !== event.play.playerId);
        if (bot) social(room, bot.id, 0.2, () => deps.chat(room, bot.id, 1)); // 你是真的敢出啊
      }
    }
  }

  /** 让鲸鱼对刚发生的事说句话（只用公开信息描述局面） */
  function quip(room: RoomRecord, whales: { id: string }[], event: RuleEvent): void {
    const name = nameIn(room);
    const revealWait = (room.game?.revealDurationMs ?? 2600) + 400;
    const say = (whaleId: string, situation: string, chance: number, delay: number, mustSay = chance >= 1) => {
      social(
        room,
        whaleId,
        chance,
        () => {
          void askQuip(deps.llm!, situation, spoken.get(whaleId) ?? [], 6000, deps.fetchImpl, buildCrossGameMemoryPrompt([...room.players.values()].filter((p) => p.id !== whaleId).map((p) => p.nickname), 'bluff')).then((line) => {
            if (line && !closed) speak(room, whaleId, line, { droppable: !mustSay });
          });
        },
        { cooldown: mustSay ? 0 : 2_000, delay },
      );
    };

    if (event.type === 'REVEALED') {
      const r = event.resolution;
      const who = (self: string, id: string | null | undefined) => (id === self ? '你' : name(id));
      const fact = (self: string) =>
        `${who(self, r.challengerId)} 揭了 ${who(self, r.playerId)} 宣称的 ${r.claimedCount} 张 ${r.claimedRank}，结果${r.lied ? '是在撒谎' : '是真的'}，${who(self, r.collectorId)} 收走了 ${r.collectedCount} 张牌。`;
      // 当事鲸鱼：揭牌动画结束后一定要说一句（得意或吃瘪）
      const involved = whales.filter((w) => w.id === r.challengerId || w.id === r.playerId);
      for (const w of involved) {
        const mood =
          w.id === r.collectorId
            ? `你吃瘪了，要把 ${r.collectedCount} 张牌收进手里，嘴硬一下或者自嘲。`
            : w.id === r.challengerId
              ? '你揭对了，可以狂一点。'
              : `${name(r.challengerId)} 揭错了你，白收 ${r.collectedCount} 张牌，狠狠嘲讽他一下（只嘲他的判断和运气）。`;
        say(w.id, `${fact(w.id)}（${mood}）`, 1, revealWait);
      }
      if (involved.length === 0) {
        // 旁观也要损两句：揭错的人、撒谎被抓的人都是嘲讽对象
        const w = whales[Math.floor(rng() * whales.length) % whales.length]!;
        const mood = r.lied
          ? `${name(r.playerId)} 撒谎被当场抓包，要收 ${r.collectedCount} 张，嘲讽一下他的演技。`
          : `${name(r.challengerId)} 揭错了，人家是真的，他白收 ${r.collectedCount} 张，狠狠嘲讽他揭错（只嘲判断和运气）。`;
        say(w.id, `${fact(w.id)}（${mood}）`, r.lied ? 0.6 : 0.9, revealWait, true);
      }
    } else if (event.type === 'GAME_OVER') {
      if (deps.llm) {
        const humans = [...room.players.values()].filter((p) => !p.isBot);
        if (humans.length > 0) {
          void recordMatchAndDistill(deps.llm, {
            game: 'bluff',
            participants: humans.map((h) => ({ nickname: h.nickname, won: h.id === event.result.winnerId, statsLine: h.id === event.result.winnerId ? '先出完手牌获胜' : '未先出完手牌' })),
            publicLog: (histories.get(room.code) ?? []).slice(-20),
          });
        }
      }
      for (const w of whales) {
        const situation =
          event.result.winnerId === w.id
            ? '这局你赢了，手牌全部出完。（赢了，狂一下）'
            : `这局 ${name(event.result.winnerId)} 赢了，你输了。（输了，嘴硬或者服气）`;
        say(w.id, situation, 1, 1200);
      }
    } else if (event.type === 'PILE_BURNED') {
      const w = whales[0]!;
      say(w.id, `大家都不出，牌堆 ${event.count} 张直接进了弃牌堆，${name(event.starterId)} 重新起手。`, 0.3, 1200);
    }
  }

  function pickOf<T>(items: readonly T[]): T {
    return items[Math.floor(rng() * items.length) % items.length]!;
  }

  function onGift(room: RoomRecord, fromId: string, targetId: string, kind: GiftKind): void {
    const target = room.players.get(targetId);
    const from = room.players.get(fromId);
    if (!target?.isBot || !from || from.isBot) return;
    const reply = RETURN_GIFT[kind] ?? 'thumb';
    social(room, targetId, 0.45, () => {
      if (room.players.has(fromId)) deps.gift(room, targetId, fromId, reply);
    });
  }

  const replying = new Set<string>();
  function onTalk(room: RoomRecord, fromId: string, targetId: string, text: string): void {
    const target = room.players.get(targetId);
    if (!target || !isLlmBot(target) || replying.has(targetId)) return;
    replying.add(targetId);
    const name = nameIn(room);
    const recent = (histories.get(room.code) ?? []).slice(-4);
    const game = room.game;
    const situation = [
      `牌桌上的玩家「${name(fromId)}」对你说：「${text}」${
        name(fromId) === WHALE_OWNER ? '（他是你的主人）' : '（他不是你的主人，不要叫他主人）'
      }`,
      game && game.phase !== 'GAME_OVER'
        ? `你现在手里还有 ${(game.hands[targetId] ?? []).length} 张牌，桌上牌堆 ${game.pile.length + (game.activePlay?.cards.length ?? 0)} 张。`
        : '现在不在对局中。',
      recent.length > 0 ? `最近牌桌上发生的事：${recent.join('；')}` : '',
      '请直接回应他（被夸可以傲娇，被嘲可以回怼，只嘲行为和运气）。',
    ]
      .filter(Boolean)
      .join('\n');
    void askQuip(deps.llm!, situation, spoken.get(targetId) ?? [], 8000, deps.fetchImpl, buildCrossGameMemoryPrompt([...room.players.values()].filter((p) => p.id !== targetId).map((p) => p.nickname), 'bluff'))
      .then((line) => {
        if (line && !closed) {
          lastSocial.set(targetId, Date.now());
          speak(room, targetId, line);
        }
      })
      .finally(() => replying.delete(targetId));
  }

  function forgetPlayer(playerId: string): void {
    cancel(playerId);
    memories.delete(playerId);
    records.delete(playerId);
    spoken.delete(playerId);
    lastSocial.delete(playerId);
  }

  return {
    onEvents,
    onState,
    onGift,
    onTalk,
    forgetPlayer,
    forgetRoom(room) {
      for (const player of room.players.values()) forgetPlayer(player.id);
      histories.delete(room.code);
      tableStats.delete(room.code);
      holdUntil.delete(room.code);
      thinking.delete(room.code);
    },
    close() {
      closed = true;
      for (const task of tasks.values()) clearTimeout(task.handle);
      tasks.clear();
      for (const handle of socialTimers) clearTimeout(handle);
      socialTimers.clear();
    },
  };
}
