/**
 * 游戏适配层：把两款游戏的纯规则引擎包装成统一接口，房间服务端只认这个接口。
 */
import {
  applyPigAction,
  applySwimAction,
  buildPigView,
  buildSwimView,
  bustChance,
  phrasesFor,
  tauntsFor,
  cardLabel,
  COMMON_PHRASES,
  COMMON_TAUNTS,
  createPigGame,
  createSwimGame,
  decidePig,
  decideSwim,
  DEFAULT_PIG_CONFIG,
  DEFAULT_SWIM_CONFIG,
  describePigEvent,
  describeSwimEvent,
  handlePigTimeout,
  handleSwimTimeout,
  parsePigAction,
  parseSwimAction,
  PIG_MAX_PLAYERS,
  PIG_MIN_PLAYERS,
  PIG_PHRASES,
  PIG_TAUNTS,
  removePigPlayer,
  removeSwimPlayer,
  sanitizePigConfig,
  sanitizeSwimConfig,
  scoreLabel,
  searchPig,
  searchSwim,
  setPigOnline,
  setSwimOnline,
  SWIM_MAX_PLAYERS,
  SWIM_MIN_PLAYERS,
  SWIM_PHRASES,
  SWIM_TAUNTS,
  applyBellAction,
  bellFlipDelay,
  bellReaction,
  bellTops,
  buildBellView,
  createBellGame,
  DEFAULT_BELL_CONFIG,
  describeBellEvent,
  handleBellTimeout,
  parseBellAction,
  removeBellPlayer,
  ringStatus,
  sanitizeBellConfig,
  setBellOnline,
  BELL_MAX_PLAYERS,
  BELL_MIN_PLAYERS,
  applyUnoAction,
  buildUnoView,
  createUnoGame,
  decideUno,
  DEFAULT_UNO_CONFIG,
  describeUnoEvent,
  handleUnoTimeout,
  parseUnoAction,
  removeUnoPlayer,
  sanitizeUnoConfig,
  searchUno,
  setUnoOnline,
  UNO_COLOR_NAME,
  UNO_MAX_PLAYERS,
  UNO_MIN_PLAYERS,
  unoCardLabel,
  type BellState,
  type BellView,
  type BotLevel,
  type EngineResult,
  type GameId,
  type PigState,
  type PigView,
  type Rng,
  type SwimState,
  type SwimView,
  type UnoState,
  type UnoView,
} from '@pt/shared';

type NameOf = (id: string | null | undefined) => string;

export interface Candidate {
  action: unknown;
  label: string;
  /** 越大越好（0..1）的模拟指标说明文字，如「丢命概率 23%」 */
  metric: string;
}

export interface GameAdapter {
  id: GameId;
  title: string;
  minPlayers: number;
  maxPlayers: number;
  defaultConfig: Record<string, unknown>;
  sanitizeConfig(input: unknown): Record<string, unknown>;
  create(players: { id: string; nickname: string }[], config: unknown, rng: Rng, now: number, opts: { showdownMs: number }): EngineResult<unknown, unknown>;
  apply(state: unknown, playerId: string, action: unknown, now: number, rng: Rng): EngineResult<unknown, unknown>;
  parseAction(input: unknown): unknown | null;
  timeout(state: unknown, now: number, rng: Rng): EngineResult<unknown, unknown>;
  remove(state: unknown, playerId: string, now: number, rng: Rng): EngineResult<unknown, unknown>;
  setOnline(state: unknown, playerId: string, online: boolean): unknown;
  view(state: unknown, playerId: string, now: number): unknown;
  deadline(state: unknown): number | null;
  isOver(state: unknown): boolean;
  seatIds(state: unknown): string[];
  /** 现在谁需要行动（电脑玩家调度用；没有人时为 null） */
  actor(state: unknown): string | null;
  decide(view: unknown, level: BotLevel, rng: Rng): unknown | null;
  candidates(view: unknown, rng: Rng): Candidate[];
  /** 给大模型看的局面描述（只含该玩家视图里的信息） */
  describeView(view: unknown, nameOf: NameOf): string;
  rules: string;
  describeEvent(event: unknown, nameOf: NameOf): string | null;
  /** 值得 AI 玩家吐槽一句的事件（返回情景描述） */
  notable(event: unknown, nameOf: NameOf, botId: string): string | null;
  phrases: readonly string[];
  taunts: readonly string[];
  /** 电脑玩家思考时间（毫秒，未乘倍率） */
  thinkMs(view: unknown, level: BotLevel, rng: Rng): number;
  /** 事件后让动画播完再行动的额外等待 */
  settleMs(events: unknown[]): number;
  /**
   * 实时反应（抢铃这类不分回合的操作）：每次局面变化后，对每个电脑玩家问一次
   * 「要不要、多久之后做什么」。signature 相同表示局面没变，已安排的反应保留。
   */
  reaction?(view: unknown, level: BotLevel, rng: Rng, events: unknown[]): { delayMs: number; action: unknown } | null;
  /** 至少还要等多久才能行动（规则里的冷却，不受思考时间倍率影响） */
  readyInMs?(view: unknown): number;
  signature?(state: unknown): string;
}

/* -------------------------------------------------------------------------- */
/*                                   游泳31                                   */
/* -------------------------------------------------------------------------- */

const SWIM_RULES = `你正以玩家身份坐在「游泳31」（德国民间纸牌 Schwimmen）的牌桌上，目标是活到最后。规则：
1. 32 张牌（7 到 A），每人 3 张手牌，中间 3 张明牌。手牌分数 = 同一花色的点数之和取最大（A=11，K/Q/J/10=10，其余按面值），三张同点算 30.5，三张 A 是「火」（33 分）。
2. 轮到你时：用 1 张手牌换中间 1 张、3 张全换、过、或敲门。一圈所有人都过，中间三张作废换新。
3. 有人敲门后，其他每人再走最后一手，然后亮牌。有人凑到 31 立即亮牌；火：其他人每人丢一条命。
4. 亮牌时分数最低的人丢一条命（并列都丢）。命用完进入「游泳」，再输一次就出局。
你只能依据给出的公开信息推理。只输出一个 JSON 对象，不要输出其他文字。`;

function swimDescribe(view: SwimView, nameOf: NameOf): string {
  const lines: string[] = [];
  lines.push(`你是「${nameOf(view.youId)}」。第 ${view.round} 轮，庄家 ${nameOf(view.dealerId)}。`);
  lines.push(`你的手牌：${view.hand.map(cardLabel).join(' ')}（${scoreLabel(view.handScore)} 分）`);
  lines.push(`中间明牌：${view.middle.map(cardLabel).join(' ') || '（还没翻）'}`);
  lines.push('各位玩家：');
  for (const s of view.seats) {
    if (s.out) continue;
    const known = view.tracked[s.id] ?? [];
    lines.push(
      `- ${s.nickname}${s.id === view.youId ? '（你）' : ''}：${s.swimming ? '正在游泳（再输就出局）' : `剩 ${s.lives} 条命`}` +
        (known.length && s.id !== view.youId ? `；从中间拿走且还留着的牌：${known.map(cardLabel).join(' ')}` : ''),
    );
  }
  if (view.knockerId) lines.push(`${nameOf(view.knockerId)} 已经敲门，这是你的最后一手。`);
  if (view.phase === 'DEALER_CHOICE') lines.push('你是庄家：决定留下这手牌，还是换成另一手没看过的牌（换的话这手会翻到中间）。');
  return lines.join('\n');
}

export const swimAdapter: GameAdapter = {
  id: 'swim',
  title: '游泳31',
  minPlayers: SWIM_MIN_PLAYERS,
  maxPlayers: SWIM_MAX_PLAYERS,
  defaultConfig: { ...DEFAULT_SWIM_CONFIG },
  sanitizeConfig: (input) => sanitizeSwimConfig(input) as Record<string, unknown>,
  create: (players, config, rng, now, opts) =>
    createSwimGame({ players, config: config as Record<string, unknown>, rng, now, showdownMs: opts.showdownMs }),
  apply: (state, playerId, action, now, rng) => applySwimAction(state as SwimState, playerId, action as never, now, rng),
  parseAction: parseSwimAction,
  timeout: (state, now, rng) => handleSwimTimeout(state as SwimState, now, rng),
  remove: (state, playerId, now, rng) => removeSwimPlayer(state as SwimState, playerId, now, rng),
  setOnline: (state, playerId, online) => setSwimOnline(state as SwimState, playerId, online),
  view: (state, playerId, now) => buildSwimView(state as SwimState, playerId, now),
  deadline: (state) => (state as SwimState).deadline,
  isOver: (state) => (state as SwimState).phase === 'GAME_OVER',
  seatIds: (state) => (state as SwimState).seats.map((s) => s.id),
  actor: (state) => {
    const s = state as SwimState;
    return s.phase === 'TURN' || s.phase === 'DEALER_CHOICE' ? s.currentId : null;
  },
  decide: (view, level, rng) => decideSwim(view as SwimView, level === 'ai' ? 'hard' : level, rng),
  candidates: (view, rng) =>
    searchSwim(view as SwimView, rng, 140)
      .slice(0, 5)
      .map((c) => ({ action: c.action, label: c.label, metric: `本轮丢命概率约 ${Math.round(c.loseRate * 100)}%` })),
  describeView: (view, nameOf) => swimDescribe(view as SwimView, nameOf),
  rules: SWIM_RULES,
  describeEvent: (event, nameOf) => describeSwimEvent(event as never, nameOf),
  notable: (event, nameOf, botId) => {
    const e = event as { type: string } & Record<string, unknown>;
    if (e.type === 'KNOCKED' && e.playerId !== botId) return `${nameOf(e.playerId as string)} 敲门了`;
    if (e.type === 'SHOWDOWN') return describeSwimEvent(event as never, nameOf);
    if (e.type === 'GAME_OVER') return describeSwimEvent(event as never, nameOf);
    return null;
  },
  phrases: phrasesFor("swim"),
  taunts: tauntsFor("swim"),
  thinkMs: (view, level, rng) => {
    const v = view as SwimView;
    const base = v.phase === 'DEALER_CHOICE' ? 1300 : 1500;
    const spread = level === 'easy' ? 1800 : level === 'normal' ? 1300 : 1600;
    return base + rng() * spread;
  },
  settleMs: (events) => {
    const types = (events as { type: string }[]).map((e) => e.type);
    if (types.includes('ROUND_STARTED')) return 1600;
    if (types.includes('MIDDLE_REFRESHED')) return 900;
    if (types.includes('KNOCKED')) return 900;
    return 0;
  },
};

/* -------------------------------------------------------------------------- */
/*                                   贪心猪                                    */
/* -------------------------------------------------------------------------- */

const PIG_RULES = `你正以玩家身份在玩「贪心猪」（公共领域骰子游戏 Pig），目标是总分最高。规则：
1. 轮到你时反复掷骰，点数累加成「回合分」；随时可以收手，把回合分存进总分。
2. 掷出 1：回合分清零，回合结束（双骰模式：任意一颗 1 回合分清零，两颗都是 1 总分也清零）。
3. 有人存到目标分后，其他人各剩最后一回合，最后总分最高者获胜（同分时先到目标的人赢）。
只输出一个 JSON 对象，不要输出其他文字。`;

function pigDescribe(view: PigView, nameOf: NameOf): string {
  const lines: string[] = [];
  lines.push(`你是「${nameOf(view.youId)}」。目标 ${view.target} 分，${view.dice === 2 ? '双骰' : '单骰'}模式。`);
  for (const s of view.seats) if (!s.left) lines.push(`- ${s.nickname}${s.id === view.youId ? '（你）' : ''}：${s.score} 分`);
  lines.push(`你本回合已经攒了 ${view.turnTotal} 分（掷了 ${view.turnRolls.length} 次），下一掷爆掉的概率 ${Math.round(bustChance(view.dice) * 100)}%。`);
  if (view.finalQueue) lines.push(`${nameOf(view.triggerId)} 已经到达目标，这是最后一轮。`);
  return lines.join('\n');
}

export const pigAdapter: GameAdapter = {
  id: 'pig',
  title: '贪心猪',
  minPlayers: PIG_MIN_PLAYERS,
  maxPlayers: PIG_MAX_PLAYERS,
  defaultConfig: { ...DEFAULT_PIG_CONFIG },
  sanitizeConfig: (input) => sanitizePigConfig(input) as Record<string, unknown>,
  create: (players, config, rng, now) => createPigGame({ players, config: config as Record<string, unknown>, rng, now }),
  apply: (state, playerId, action, now, rng) => applyPigAction(state as PigState, playerId, action as never, now, rng),
  parseAction: parsePigAction,
  timeout: (state, now, rng) => handlePigTimeout(state as PigState, now, rng),
  remove: (state, playerId, now, rng) => removePigPlayer(state as PigState, playerId, now, rng),
  setOnline: (state, playerId, online) => setPigOnline(state as PigState, playerId, online),
  view: (state, playerId, now) => buildPigView(state as PigState, playerId, now),
  deadline: (state) => (state as PigState).deadline,
  isOver: (state) => (state as PigState).phase === 'GAME_OVER',
  seatIds: (state) => (state as PigState).seats.map((s) => s.id),
  actor: (state) => {
    const s = state as PigState;
    return s.phase === 'TURN' ? s.currentId : null;
  },
  decide: (view, level, rng) => decidePig(view as PigView, level === 'ai' ? 'hard' : level, rng),
  candidates: (view, rng) =>
    searchPig(view as PigView, rng, 700).map((c) => ({
      action: c.action,
      label: c.label,
      metric: `模拟胜率约 ${Math.round(c.winRate * 100)}%`,
    })),
  describeView: (view, nameOf) => pigDescribe(view as PigView, nameOf),
  rules: PIG_RULES,
  describeEvent: (event, nameOf) => describePigEvent(event as never, nameOf),
  notable: (event, nameOf, botId) => {
    const e = event as { type: string } & Record<string, unknown>;
    if (e.type === 'ROLLED' && e.outcome !== 'add') {
      const rolls = e.playerId === botId ? '你自己' : nameOf(e.playerId as string);
      return `${rolls}${e.outcome === 'wipe' ? '掷出蛇眼，总分清零' : '掷出 1，回合分全没了'}`;
    }
    if (e.type === 'HELD' && (e.gained as number) >= 30) return `${nameOf(e.playerId as string)} 一回合存了 ${e.gained} 分`;
    if (e.type === 'FINAL_ROUND' || e.type === 'GAME_OVER') return describePigEvent(event as never, nameOf);
    return null;
  },
  phrases: phrasesFor("pig"),
  taunts: tauntsFor("pig"),
  thinkMs: (view, level, rng) => {
    const v = view as PigView;
    // 第一掷不用想；攒得越多越犹豫
    // 电脑也「摇」一会儿再掷；攒得越多越犹豫
    if (v.turnTotal === 0) return 600 + rng() * 500;
    const hesitation = Math.min(1400, v.turnTotal * 35);
    return 500 + hesitation + rng() * (level === 'easy' ? 800 : 500);
  },
  settleMs: (events) => {
    const ev = events as { type: string; outcome?: string }[];
    // 三维骰子飞行 + 弹跳约 1.3 秒；爆掉再多停一会儿让大家看清猪鼻子
    if (ev.some((e) => e.type === 'ROLLED' && e.outcome !== 'add')) return 2200;
    if (ev.some((e) => e.type === 'ROLLED')) return 1350;
    if (ev.some((e) => e.type === 'HELD')) return 600;
    return 0;
  },
};

/* -------------------------------------------------------------------------- */
/*                                  夜市抢铃                                   */
/* -------------------------------------------------------------------------- */

const BELL_RULES = `你正以玩家身份在玩「夜市抢铃」（原创拍铃反应游戏）。大家轮流翻牌，两堆最上面的牌一模一样、或翻出「抢购」时抢着拍铃；「老板盯着」在场时拍铃算错。`;

export const bellAdapter: GameAdapter = {
  id: 'bell',
  title: '夜市抢铃',
  minPlayers: BELL_MIN_PLAYERS,
  maxPlayers: BELL_MAX_PLAYERS,
  defaultConfig: { ...DEFAULT_BELL_CONFIG },
  sanitizeConfig: (input) => sanitizeBellConfig(input) as Record<string, unknown>,
  create: (players, config, rng, now) => createBellGame({ players, config: config as Record<string, unknown>, rng, now }),
  apply: (state, playerId, action, now, rng) => applyBellAction(state as BellState, playerId, action as never, now, rng),
  parseAction: parseBellAction,
  timeout: (state, now, rng) => handleBellTimeout(state as BellState, now, rng),
  remove: (state, playerId, now, rng) => removeBellPlayer(state as BellState, playerId, now, rng),
  setOnline: (state, playerId, online) => setBellOnline(state as BellState, playerId, online),
  view: (state, playerId, now) => buildBellView(state as BellState, playerId, now),
  deadline: (state) => (state as BellState).deadline,
  isOver: (state) => (state as BellState).phase === 'GAME_OVER',
  seatIds: (state) => (state as BellState).seats.map((s) => s.id),
  actor: (state) => {
    const s = state as BellState;
    return s.phase === 'PLAY' ? s.currentId : null;
  },
  decide: (view) => ((view as BellView).canFlip ? { type: 'flip' } : null),
  // 拼反应的游戏不需要大模型挑操作：AI 玩家按「高手」的反应打，只负责说话
  candidates: () => [],
  describeView: (view, nameOf) => {
    const v = view as BellView;
    return v.seats.map((s) => `${nameOf(s.id)}：手里 ${s.pile} 张`).join('；');
  },
  rules: BELL_RULES,
  describeEvent: (event, nameOf) => describeBellEvent(event as never, nameOf),
  notable: (event, nameOf, botId) => {
    const e = event as { type: string } & Record<string, unknown>;
    if (e.type === 'RING_WON') {
      const who = e.playerId === botId ? '你自己' : nameOf(e.playerId as string);
      if ((e.count as number) >= 8 || e.playerId === botId) return `${who}抢到了铃，一口气收走 ${e.count} 张牌`;
      if ((e.rivals as string[]).includes(botId)) return `你和 ${nameOf(e.playerId as string)} 同时拍铃，你慢了 ${(e.lags as Record<string, number> | undefined)?.[botId] ?? e.marginMs} 毫秒`;
    }
    if (e.type === 'RING_WRONG') return `${e.playerId === botId ? '你自己' : nameOf(e.playerId as string)}拍错了铃（${e.reason === 'boss' ? '老板盯着还敢拍' : '根本没有对子'}），罚牌`;
    if (e.type === 'GAME_OVER') return describeBellEvent(event as never, nameOf);
    return null;
  },
  phrases: phrasesFor('bell'),
  taunts: tauntsFor('bell'),
  thinkMs: (_view, level, rng) => bellFlipDelay(level, rng),
  readyInMs: (view) => {
    const v = view as BellView;
    return Math.max(0, v.flipReadyAt - v.serverNow) + 30;
  },
  settleMs: () => 0,
  reaction: (view, level, rng, events) => {
    const justFlipped = (events as { type: string }[]).some((e) => e.type === 'FLIPPED');
    const r = bellReaction(view as BellView, level, rng, justFlipped);
    return r ? { delayMs: r.delayMs, action: { type: 'ring', latencyMs: 0 } } : null;
  },
  signature: (state) => {
    const s = state as BellState;
    const v = buildBellView(s, '', 0);
    return `${s.phase}|${bellTops(v).map((c) => (c ? c.id : '-')).join(',')}|${ringStatus(bellTops(v)).reason}`;
  },
};

/* -------------------------------------------------------------------------- */
/*                                  UNO 纸牌                                   */
/* -------------------------------------------------------------------------- */

const UNO_RULES = `你正以玩家身份在玩「UNO 纸牌」。每人开局发手牌，轮流打出与桌面顶部同色、同点数/功能或万能牌，无牌可出则摸牌。+2 / +4 可让下家罚摸（开启叠加时可用同级或更强罚牌接力），最先出完手牌的人获胜。`;

export const unoAdapter: GameAdapter = {
  id: 'uno',
  title: 'UNO 纸牌',
  minPlayers: UNO_MIN_PLAYERS,
  maxPlayers: UNO_MAX_PLAYERS,
  defaultConfig: { ...DEFAULT_UNO_CONFIG },
  sanitizeConfig: (input) => sanitizeUnoConfig(input) as unknown as Record<string, unknown>,
  create: (players, config, rng, now) => createUnoGame(players, config, rng, now),
  apply: (state, playerId, action, now, rng) => applyUnoAction(state as UnoState, playerId, action as never, now, rng),
  parseAction: parseUnoAction,
  timeout: (state, now, rng) => handleUnoTimeout(state as UnoState, now, rng),
  remove: (state, playerId, now) => removeUnoPlayer(state as UnoState, playerId, now),
  setOnline: (state, playerId, online) => setUnoOnline(state as UnoState, playerId, online),
  view: (state, playerId, now) => buildUnoView(state as UnoState, playerId, now),
  deadline: (state) => (state as UnoState).deadline,
  isOver: (state) => (state as UnoState).phase === 'GAME_OVER',
  seatIds: (state) => (state as UnoState).seats.map((s) => s.id),
  actor: (state) => {
    const s = state as UnoState;
    return s.phase === 'TURN' ? (s.seats[s.currentIdx]?.id ?? null) : null;
  },
  decide: (view, level, rng) => decideUno(view as UnoView, level, rng),
  candidates: (view, rng) =>
    searchUno(view as UnoView, rng)
      .slice(0, 5)
      .map((c) => ({ action: c.action, label: c.label, metric: `策略评分 ${c.score}` })),
  describeView: (view, nameOf) => {
    const v = view as UnoView;
    const seats = v.seats
      .map((s) => `${s.id === v.myId ? '你' : nameOf(s.id)}：${s.left ? '已离开' : `剩 ${s.handCount} 张`}`)
      .join('；');
    return [
      `桌面顶部：${unoCardLabel(v.topCard)}，当前花色：${UNO_COLOR_NAME[v.activeColor]}，方向：${v.direction === 1 ? '顺时针' : '逆时针'}`,
      v.pendingDraw > 0 ? `当前累计罚抽：+${v.pendingDraw} 张` : '',
      `你的手牌（${v.myHand.length} 张）：${v.myHand.map(unoCardLabel).join('、')}`,
      `各家情况：${seats}`,
    ]
      .filter(Boolean)
      .join('\n');
  },
  rules: UNO_RULES,
  describeEvent: (event, nameOf) => describeUnoEvent(event as never, nameOf),
  notable: (event, nameOf, botId) => {
    const e = event as { type: string } & Record<string, unknown>;
    if (e.type === 'UNO_CALLED') return `${e.playerId === botId ? '你自己' : nameOf(e.playerId as string)}喊了 UNO，只剩最后一张牌！`;
    if (e.type === 'CARD_PLAYED' && (e.pendingDraw as number) >= 4) {
      return `${e.playerId === botId ? '你自己' : nameOf(e.playerId as string)}叠出了 +${e.pendingDraw} 罚抽`;
    }
    if (e.type === 'GAME_OVER') return describeUnoEvent(event as never, nameOf);
    return null;
  },
  phrases: phrasesFor('uno'),
  taunts: tauntsFor('uno'),
  thinkMs: (_view, level, rng) => {
    const base = level === 'easy' ? 1150 : level === 'normal' ? 950 : 850;
    return Math.round(base * (0.75 + rng() * 0.5));
  },
  settleMs: (events) => {
    const ev = events as { type: string }[];
    if (ev.some((e) => e.type === 'UNO_CALLED')) return 900;
    if (ev.some((e) => e.type === 'CARD_PLAYED' || e.type === 'DREW_CARDS')) return 480;
    return 0;
  },
};

export function adapterFor(game: GameId): GameAdapter {
  return game === 'pig' ? pigAdapter : game === 'bell' ? bellAdapter : game === 'uno' ? unoAdapter : swimAdapter;
}
