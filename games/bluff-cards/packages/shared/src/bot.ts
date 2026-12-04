/**
 * 机器人玩家的决策大脑（纯函数 + 可序列化的记忆）。
 *
 * 公平性：机器人只使用「它自己那份 GameView」+ 公开事件流，
 * 和真人玩家能看到的信息完全一样，绝不读取别人的真实手牌。
 *
 * 三个难度：
 *  - easy   新手：基本按直觉出牌，揭牌靠运气
 *  - normal 普通：会记牌，能识破「不可能成立」的宣称，按概率决定是否揭牌
 *  - hard   高手：完整记牌（自己放进牌堆的牌、被别人收走的已知牌），
 *               用超几何分布估算对手手里有多少张目标点数，并为每位玩家建立「出牌习惯档案」：
 *               按情境（起手 / 跟牌 / 同回合再跟）× 张数（1 / 2 / 3+）分别统计他说谎的频率。
 *               例如有人习惯起手一口气甩一堆假牌、之后再把真牌整把跟上，高手会学到
 *               「他起手大把 = 多半假，再跟大把 = 多半真」。
 *
 * 学习只用玩家本来就能知道的信息：
 *  1. 揭牌时公开亮出的牌面；
 *  2. 自己收走牌堆时看到的牌（扣掉自己放进去的、已公开的，剩下的就是别人
 *     「无人质疑」沉下去的那些出牌，按真牌比例给这些出牌记一笔软证据）。
 * 档案在同一个房间的多局之间保留（真人玩家也会记得对手的风格）。
 */

import { buildDeck } from './deck.js';
import type { RuleEvent } from './events.js';
import { RANKS, type Card, type GameConfig, type GameView, type Rank } from './types.js';

/** ai = 由大模型（DeepSeek）思考的玩家；模型不可用时退回「高手」的打法 */
export const BOT_LEVELS = ['easy', 'normal', 'hard', 'ai'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

export function isBotLevel(value: unknown): value is BotLevel {
  return typeof value === 'string' && (BOT_LEVELS as readonly string[]).includes(value);
}

export const BOT_LEVEL_LABEL: Record<BotLevel, string> = {
  easy: '新手',
  normal: '普通',
  hard: '高手',
  ai: 'AI 大模型',
};

type Rng = () => number;

/** 一张牌在推理里只关心「它是什么」：某个点数，或者万能牌 */
type Kind = Rank | 'W';

function kindOf(card: Card): Kind {
  return card.kind === 'normal' && card.rank ? card.rank : 'W';
}

interface PlayerStats {
  lies: number;
  truths: number;
}

/** 某位玩家的出牌习惯档案：总体 + 按「情境:张数」细分 */
export interface PlayerProfile {
  all: PlayerStats;
  buckets: Record<string, PlayerStats>;
}

/** 情境 × 张数的分桶键，例如 start:3 表示「起手打 3 张及以上」 */
function bucketKey(ctx: PlayContext, count: number): string {
  return `${ctx}:${count >= 3 ? 3 : count}`;
}

interface PilePlay {
  playerId: string;
  count: number;
  key: string;
}

export interface BotMemory {
  /** 本局开局时自己的手牌（「完全相同」发牌模式下 = 每个人的开局手牌） */
  initialHand: Kind[] | null;
  playerCount: number;
  /** 我放进当前牌堆、还没被收走的牌 */
  pileMine: Kind[];
  /** 我放进去、后来随牌堆进了弃牌堆的牌（已退出本局，但我知道是什么） */
  burnedMine: Kind[];
  /** 当前牌堆里，别人声称是本回合点数、无人质疑沉下去的张数 */
  pileClaimedByOthers: number;
  /** 已知在某位玩家手里的牌（他收走的牌堆里我认识的那部分） */
  known: Record<string, Kind[]>;
  /** 每位玩家的出牌习惯（跨局保留） */
  profiles: Record<string, PlayerProfile>;
  /** 全场按分桶的真假统计（跨局保留） */
  global: Record<string, PlayerStats>;
  /** 正在质疑窗口里的出牌（ctx：起手 / 首次跟牌 / 同一回合再次跟牌） */
  pending: { playerId: string; count: number; ctx: PlayContext; rank: Rank } | null;
  /** 当前牌堆里别人「无人质疑」沉下去的出牌（真假未知） */
  pilePlays: PilePlay[];
  /** 上次看到的自己手牌，用来在收牌后算出「收到了哪些牌」 */
  lastHand: Kind[] | null;
  /** 我刚收走牌堆，等下一次看到手牌时做复盘 */
  collect: { plays: PilePlay[]; exclude: Kind[]; rank: Rank } | null;
  /** 当前回合是否已经有人出过牌 */
  roundActive: boolean;
  /** 当前回合每位玩家已经沉入牌堆的出牌次数 */
  roundPlays: Record<string, number>;
}

export type PlayContext = 'start' | 'follow' | 'repeat';

/** 没有观察数据时的先验说谎率：起手很少撒谎，同一回合第二次跟同一个点数基本是假的 */
const CTX_PRIOR: Record<PlayContext, number> = { start: 0.3, follow: 0.62, repeat: 0.88 };

export function createBotMemory(): BotMemory {
  return {
    initialHand: null,
    playerCount: 0,
    pileMine: [],
    burnedMine: [],
    pileClaimedByOthers: 0,
    known: {},
    profiles: {},
    global: {},
    pending: null,
    pilePlays: [],
    lastHand: null,
    collect: null,
    roundActive: false,
    roundPlays: {},
  };
}

function profileOf(memory: BotMemory, playerId: string): PlayerProfile {
  return (memory.profiles[playerId] ??= { all: { lies: 0, truths: 0 }, buckets: {} });
}

/** 记一笔证据（weight 可以是小数：收牌复盘得到的是「软证据」） */
function learn(memory: BotMemory, playerId: string, key: string, lieWeight: number, truthWeight: number): void {
  const profile = profileOf(memory, playerId);
  const bucket = (profile.buckets[key] ??= { lies: 0, truths: 0 });
  const global = (memory.global[key] ??= { lies: 0, truths: 0 });
  for (const stat of [profile.all, bucket, global]) {
    stat.lies += lieWeight;
    stat.truths += truthWeight;
  }
}

/** 某位玩家在某种情境下的说谎率估计（层级收缩：样本少时向全场 / 先验靠拢） */
export function lieRateOf(memory: BotMemory, playerId: string, ctx: PlayContext, count: number): number {
  const key = bucketKey(ctx, count);
  const g = memory.global[key] ?? { lies: 0, truths: 0 };
  const prior = CTX_PRIOR[ctx];
  const globalRate = (g.lies + prior * 4) / (g.lies + g.truths + 4);
  const profile = memory.profiles[playerId];
  if (!profile) return globalRate;
  // 总体倾向：比全场平均更爱撒谎还是更老实
  let gl = 0;
  let gn = 0;
  for (const stat of Object.values(memory.global)) {
    gl += stat.lies;
    gn += stat.lies + stat.truths;
  }
  const avg = (gl + 0.5 * 4) / (gn + 4);
  const personalAll = (profile.all.lies + avg * 3) / (profile.all.lies + profile.all.truths + 3);
  const tilt = personalAll / Math.max(0.05, avg);
  const base = Math.min(0.97, Math.max(0.03, globalRate * tilt));
  const bucket = profile.buckets[key];
  if (!bucket) return base;
  return (bucket.lies + base * 2.5) / (bucket.lies + bucket.truths + 2.5);
}

function removeKinds(list: Kind[], kinds: Kind[]): Kind[] {
  const next = list.slice();
  for (const kind of kinds) {
    const index = next.indexOf(kind);
    if (index >= 0) next.splice(index, 1);
  }
  return next;
}

/** 记录自己刚刚出的牌（只有自己知道真实牌面） */
export function rememberOwnPlay(memory: BotMemory, cards: Card[]): void {
  const kinds = cards.map(kindOf);
  memory.pileMine.push(...kinds);
  if (memory.lastHand) memory.lastHand = removeKinds(memory.lastHand, kinds);
}

/** 用公开事件更新记忆 */
export function observeEvent(memory: BotMemory, event: RuleEvent, selfId: string): void {
  switch (event.type) {
    case 'GAME_STARTED': {
      // 新的一局：记牌清零，但对每个人的习惯档案保留
      const { profiles, global } = memory;
      Object.assign(memory, createBotMemory(), { profiles, global });
      memory.playerCount = event.order.length;
      break;
    }
    case 'CARDS_PLAYED': {
      const id = event.play.playerId;
      const ctx: PlayContext = !memory.roundActive ? 'start' : (memory.roundPlays[id] ?? 0) > 0 ? 'repeat' : 'follow';
      memory.pending = { playerId: id, count: event.play.claimedCount, ctx, rank: event.play.claimedRank };
      memory.roundActive = true;
      break;
    }
    case 'NO_CHALLENGE':
      if (memory.pending) {
        const pending = memory.pending;
        if (pending.playerId !== selfId) {
          memory.pileClaimedByOthers += pending.count;
          memory.pilePlays.push({ playerId: pending.playerId, count: pending.count, key: bucketKey(pending.ctx, pending.count) });
        }
        memory.roundPlays[pending.playerId] = (memory.roundPlays[pending.playerId] ?? 0) + 1;
      }
      memory.pending = null;
      break;
    case 'REVEALED': {
      const res = event.resolution;
      const revealed = res.revealedCards.map(kindOf);
      if (res.playerId !== selfId) {
        const ctx = memory.pending?.playerId === res.playerId ? memory.pending.ctx : 'follow';
        learn(memory, res.playerId, bucketKey(ctx, res.claimedCount), res.lied ? 1 : 0, res.lied ? 0 : 1);
      }
      if (res.collectorId === selfId && memory.pilePlays.length > 0) {
        // 我把牌堆收进手里了：等看到新手牌时复盘那些没被揭开的出牌
        memory.collect = {
          plays: memory.pilePlays.slice(),
          exclude: [...memory.pileMine, ...(res.playerId === selfId ? [] : revealed)],
          rank: res.claimedRank,
        };
      }
      // 亮出来的牌原本在出牌者手里（如果我以为他手里有，现在可以划掉了）
      if (memory.known[res.playerId]) {
        memory.known[res.playerId] = removeKinds(memory.known[res.playerId]!, revealed);
      }
      const collector = res.collectorId;
      if (collector && collector !== selfId) {
        memory.known[collector] = [
          ...(memory.known[collector] ?? []),
          ...memory.pileMine,
          ...(res.playerId === selfId ? [] : revealed),
        ];
      }
      memory.pileMine = [];
      memory.pilePlays = [];
      memory.pileClaimedByOthers = 0;
      memory.pending = null;
      memory.roundActive = false;
      memory.roundPlays = {};
      break;
    }
    case 'PILE_BURNED':
      // 牌堆整个进了弃牌堆：我放进去的那些我还认识，别人的永远看不到了
      memory.burnedMine.push(...memory.pileMine);
      memory.pileMine = [];
      memory.pilePlays = [];
      memory.pileClaimedByOthers = 0;
      memory.pending = null;
      memory.roundActive = false;
      memory.roundPlays = {};
      break;
    case 'PLAYER_LEFT':
      delete memory.known[event.playerId];
      break;
    default:
      break;
  }
}

/* -------------------------------------------------------------------------- */
/*                                   概率工具                                  */
/* -------------------------------------------------------------------------- */

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  let sum = 0;
  for (let i = 1; i <= k; i += 1) sum += Math.log((n - k + i) / i);
  return sum;
}

/** 超几何分布：从 N 张（其中 S 张是目标）里抽 n 张，至少抽到 k 张目标的概率 */
export function hyperAtLeast(N: number, S: number, n: number, k: number): number {
  if (k <= 0) return 1;
  if (n <= 0 || S <= 0 || N <= 0) return 0;
  const draws = Math.min(n, N);
  const succ = Math.min(S, N);
  if (k > Math.min(draws, succ)) return 0;
  const total = logChoose(N, draws);
  let p = 0;
  for (let x = k; x <= Math.min(draws, succ); x += 1) {
    p += Math.exp(logChoose(succ, x) + logChoose(N - succ, draws - x) - total);
  }
  return Math.min(1, Math.max(0, p));
}

/* -------------------------------------------------------------------------- */
/*                                   局面推理                                  */
/* -------------------------------------------------------------------------- */

function universeCounts(config: GameConfig, memory: BotMemory): Map<Kind, number> {
  const counts = new Map<Kind, number>();
  if (config.dealMode === 'identical' && memory.initialHand) {
    // 每人开局手牌一模一样：全场 = 我的开局手牌 × 人数
    for (const kind of memory.initialHand) counts.set(kind, (counts.get(kind) ?? 0) + memory.playerCount);
    return counts;
  }
  for (const card of buildDeck(config)) {
    const kind = kindOf(card);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return counts;
}

function countKinds(list: Kind[], rank: Rank, withWild = true): number {
  return list.filter((k) => k === rank || (withWild && k === 'W')).length;
}

interface ClaimAssessment {
  /** 对方在说谎的估计概率 */
  pLie: number;
  /** 是否可以确定在说谎（全场剩余的目标牌都不够他宣称的张数） */
  certain: boolean;
}

/**
 * 评估「playerId 打出 count 张，宣称都是 rank」的可信度。
 * view 必须是质疑窗口中、机器人自己的视图。
 */
export function assessClaim(
  view: BotView,
  memory: BotMemory,
  playerId: string,
  rank: Rank,
  count: number,
  level: BotLevel,
): ClaimAssessment {
  const config = view.config ?? null;
  const hand = view.yourHand.map(kindOf);
  const universe = config ? universeCounts(config, memory) : null;
  const supportTotal = universe ? (universe.get(rank) ?? 0) + (universe.get('W') ?? 0) : 0;

  const knownElsewhere: Kind[] = [];
  for (const [id, list] of Object.entries(memory.known)) {
    if (id !== playerId) knownElsewhere.push(...list);
  }
  const knownTheirs = memory.known[playerId] ?? [];
  const mine = countKinds(hand, rank) + countKinds(memory.pileMine, rank) + countKinds(memory.burnedMine, rank);
  const knownSupportsElsewhere = level === 'hard' ? countKinds(knownElsewhere, rank) : 0;
  const theirKnownSupports = level === 'hard' ? countKinds(knownTheirs, rank) : 0;

  // 场上还没被我看到的目标牌
  const hiddenSupports = Math.max(0, supportTotal - mine - knownSupportsElsewhere - theirKnownSupports);

  const claimer = view.players.find((p) => p.id === playerId);
  const before = (claimer?.cardCount ?? 0) + count; // 出牌前他手里的张数
  const certain = universe !== null && theirKnownSupports + hiddenSupports < count;
  if (certain) return { pLie: 1, certain: true };

  // 未知牌池：别人手里我不认识的牌 + 牌堆里不是我放的牌 + （等量随机模式）被移出本局的牌
  const othersCards = view.players.reduce((sum, p) => sum + p.cardCount, 0) + count;
  const knownCount =
    level === 'hard' ? knownElsewhere.length + knownTheirs.length : 0;
  const pileOthers = Math.max(0, view.pileCount - count - memory.pileMine.length);
  const discarded = config?.dealMode === 'identical' ? 0 : view.discardedCount;
  // 弃牌堆里别人的牌也是我永远看不到的牌
  const burnedOthers = Math.max(0, (view.burnedCount ?? 0) - memory.burnedMine.length);
  let pool = Math.max(1, othersCards - knownCount + pileOthers + discarded + burnedOthers);
  let supports = hiddenSupports;

  if (level === 'hard' && pileOthers > 0) {
    // 牌堆里别人声称的牌，大约一半是真的：把它们从牌池和目标数里扣掉
    const claimed = Math.min(pileOthers, memory.pileClaimedByOthers);
    const expected = claimed * 0.5 + (pileOthers - claimed) * (supports / pool);
    supports = Math.max(0, supports - expected);
    pool = Math.max(1, pool - pileOthers);
  }

  const unknownInHand = Math.max(0, before - (level === 'hard' ? knownTheirs.length : 0));
  const need = count - theirKnownSupports;
  let pHave = hyperAtLeast(Math.round(pool), Math.round(supports), unknownInHand, need);
  const ctx: PlayContext =
    memory.pending?.playerId === playerId ? memory.pending.ctx : (memory.roundPlays[playerId] ?? 0) > 0 ? 'repeat' : 'follow';
  // 同一回合已经跟过：他手里的这种点数多半上次就打光了
  if (ctx === 'repeat') pHave *= 0.35;
  const model = 1 - pHave * 0.85;

  // 情境说谎率：普通难度只用先验；高手用每位玩家的习惯档案（按情境 × 张数）
  const rate = level === 'hard' ? lieRateOf(memory, playerId, ctx, count) : CTX_PRIOR[ctx];
  const pLie = level === 'hard' ? model * 0.4 + rate * 0.6 : model * 0.5 + rate * 0.5;
  return { pLie: Math.min(0.99, Math.max(0, pLie)), certain: false };
}

/* -------------------------------------------------------------------------- */
/*                                    决策                                     */
/* -------------------------------------------------------------------------- */

export type BotAction =
  | { type: 'play'; cardIds: string[]; claimedRank: Rank }
  | { type: 'challenge' }
  /** 跟牌阶段不出（跳过） */
  | { type: 'pass' }
  /** 不揭（抢答制下就是「什么也不做」，由下家跟牌或倒计时结束来关闭窗口） */
  | { type: 'decline' };

/** 机器人决策需要的额外信息（视图里没有配置，由调用方补上） */
export type BotView = GameView & { config?: GameConfig };

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length) % items.length]!;
}

/** 垃圾牌：自己手里同点数最少的牌（留着也凑不成大宣称），绝不拿万能牌充数 */
function junkCards(hand: Card[], exclude: Rank | null, count: number, rng: Rng): Card[] {
  const groups = new Map<Rank, Card[]>();
  for (const card of hand) {
    if (card.kind !== 'normal' || !card.rank || card.rank === exclude) continue;
    groups.set(card.rank, [...(groups.get(card.rank) ?? []), card]);
  }
  const ordered = [...groups.values()].sort((a, b) => a.length - b.length || rng() - 0.5);
  const out: Card[] = [];
  for (const group of ordered) {
    for (const card of group) {
      if (out.length >= count) return out;
      out.push(card);
    }
  }
  return out;
}

function supportsOf(hand: Card[], rank: Rank): { natural: Card[]; wild: Card[] } {
  return {
    natural: hand.filter((c) => c.kind === 'normal' && c.rank === rank),
    wild: hand.filter((c) => c.kind !== 'normal'),
  };
}

/** 每个难度的打法参数（导出便于测试调参） */
export interface BotStyle {
  /** 有真牌跟牌时掺一张假牌的概率 */
  padFollow: number;
  /** 起手时掺假牌的概率 */
  padStart: number;
  /** 没有真牌、只有万能牌时：牌堆达到多少张就老实打万能牌 */
  wildSafePile: number;
  /** 起手挑「别人手里剩得少」的点数的权重 */
  scarcity: number;
  /** 用完整记牌 + 观察学习来评估宣称 */
  deep: boolean;
  /** 揭牌门槛基准 / 牌堆每张加多少 */
  threshold: number;
  pileWeight: number;
  noise: number;
  /** 没有真牌时：牌堆达到多少张才考虑不出，以及不出的概率 */
  passPile: number;
  passChance: number;
}

export const BOT_STYLES: Record<Exclude<BotLevel, 'easy'>, BotStyle> = {
  // 参数由无头对局模拟调出（见 test/bot.test.ts 的「调参」）：
  // 起手掺假牌得不偿失（被揭就失去起手权）；揭牌门槛宁低勿高
  normal: { padFollow: 0.25, padStart: 0.15, wildSafePile: 8, scarcity: 0, deep: false, threshold: 0.45, pileWeight: 0.012, noise: 0.22, passPile: 10, passChance: 0.5 },
  hard: { padFollow: 0.25, padStart: 0, wildSafePile: 8, scarcity: 0, deep: true, threshold: 0.32, pileWeight: 0.012, noise: 0.08, passPile: 12, passChance: 0.6 },
  ai: { padFollow: 0.25, padStart: 0, wildSafePile: 8, scarcity: 0, deep: true, threshold: 0.32, pileWeight: 0.012, noise: 0.08, passPile: 12, passChance: 0.6 },
};

function decidePlay(view: BotView, memory: BotMemory, level: BotLevel, rng: Rng): BotAction {
  const hand = view.yourHand;
  const enabled = (view.config?.enabledRanks ?? RANKS) as readonly Rank[];
  const claim = view.roundClaim;
  const pile = view.pileCount;
  const ids = (cards: Card[]) => cards.map((c) => c.id);
  const wilds = hand.filter((c) => c.kind !== 'normal');

  // 新手：凭感觉
  if (level === 'easy') {
    if (claim) {
      const { natural, wild } = supportsOf(hand, claim);
      if (natural.length + wild.length === hand.length) return { type: 'play', cardIds: ids(hand), claimedRank: claim };
      if (natural.length > 0 && rng() < 0.8) return { type: 'play', cardIds: ids(natural), claimedRank: claim };
      if (view.canPass && rng() < 0.3) return { type: 'pass' };
      const n = Math.min(hand.length, 1 + Math.floor(rng() * 2));
      return { type: 'play', cardIds: ids(hand.slice(0, n)), claimedRank: claim };
    }
    const first = pick(hand.filter((c) => c.kind === 'normal'), rng) ?? hand[0]!;
    const rank = (first.rank ?? enabled[0]!) as Rank;
    const same = hand.filter((c) => c.rank === rank);
    const cards = same.length === hand.length - wilds.length ? hand : same;
    return { type: 'play', cardIds: ids(cards), claimedRank: rank };
  }

  const style = BOT_STYLES[level];

  // -------- 跟牌：点数已定 --------
  if (claim) {
    const { natural, wild } = supportsOf(hand, claim);
    // 手里剩下的全部能支撑宣称 -> 一把打完，如实获胜
    if (natural.length + wild.length === hand.length) {
      return { type: 'play', cardIds: ids(hand), claimedRank: claim };
    }
    if (natural.length > 0) {
      const cards = natural.slice();
      // 牌堆还小、手牌还多时，掺一张垃圾牌顺手甩掉
      if (pile < 6 && hand.length - cards.length > 3 && rng() < style.padFollow) {
        cards.push(...junkCards(hand, claim, 1, rng));
      }
      return { type: 'play', cardIds: ids(cards), claimedRank: claim };
    }
    // 没有真牌，只有万能牌
    if (wild.length > 0) {
      const safe = pile >= style.wildSafePile || hand.length <= 3;
      if (safe || rng() < 0.35) return { type: 'play', cardIds: [wild[0]!.id], claimedRank: claim };
    }
    // 手里没有能支撑宣称的牌：牌堆越大，撒谎被揭的代价越大，越倾向于不出
    // （不出会让上家没被揭的牌直接进弃牌堆，等于放过他，所以只在牌堆很大时才这么做）
    if (view.canPass && pile >= style.passPile && rng() < style.passChance) return { type: 'pass' };
    // 只能撒谎：通常一张，牌堆很小且手牌很多时偶尔两张
    const n = pile < 4 && hand.length > 8 && rng() < 0.25 ? 2 : 1;
    const junk = junkCards(hand, claim, n, rng);
    const cards = junk.length > 0 ? junk : [hand[0]!];
    return { type: 'play', cardIds: ids(cards), claimedRank: claim };
  }

  // -------- 起手：自己定点数 --------
  const groups = new Map<Rank, Card[]>();
  for (const card of hand) {
    if (card.kind === 'normal' && card.rank) groups.set(card.rank, [...(groups.get(card.rank) ?? []), card]);
  }
  // 手里只剩一种点数（加万能牌）-> 全部打出
  if (groups.size <= 1) {
    const rank = groups.size === 1 ? [...groups.keys()][0]! : pick(enabled, rng);
    return { type: 'play', cardIds: ids(hand), claimedRank: rank };
  }

  const universe = view.config ? universeCounts(view.config, memory) : null;
  let best: { rank: Rank; cards: Card[]; score: number } | null = null;
  for (const [rank, cards] of groups) {
    let score = cards.length * 10 + rng() * 3;
    if (style.scarcity && universe) {
      // 别人手里剩得越少越好：跟牌的人大概率只能撒谎，方便我揭
      const others = (universe.get(rank) ?? 0) - cards.length - countKinds(memory.pileMine, rank, false);
      score -= others * style.scarcity;
    }
    if (!best || score > best.score) best = { rank, cards, score };
  }
  const chosen = best!;
  const cards = chosen.cards.slice();
  // 起手掺假的代价最小（牌堆是空的，被揭只收回自己这几张）
  if (hand.length - cards.length - wilds.length > 2 && rng() < style.padStart) {
    cards.push(...junkCards(hand, chosen.rank, rng() < 0.3 ? 2 : 1, rng));
  }
  return { type: 'play', cardIds: ids(cards), claimedRank: chosen.rank };
}

function decideChallenge(view: BotView, memory: BotMemory, level: BotLevel, rng: Rng): BotAction {
  const claim = view.lastClaim;
  if (!claim) return { type: 'decline' };
  const claimer = view.players.find((p) => p.id === claim.playerId);
  const claimerLeft = claimer?.cardCount ?? 99;

  if (level === 'easy') {
    const chance = claimerLeft === 0 ? 0.6 : claim.count >= 3 ? 0.4 : 0.2;
    return rng() < chance ? { type: 'challenge' } : { type: 'decline' };
  }

  const style = BOT_STYLES[level];
  const { pLie, certain } = assessClaim(view, memory, claim.playerId, claim.rank, claim.count, style.deep ? 'hard' : 'normal');
  if (certain) return { type: 'challenge' };

  const pile = view.pileCount;
  const myCards = view.yourHand.length;
  let threshold = style.threshold;
  if (claimerLeft === 0) threshold = 0.04; // 不揭他就赢了
  else if (claimerLeft <= 2) threshold = Math.min(threshold, 0.35);
  else {
    // 牌堆越大，揭错的代价越高
    threshold += Math.min(0.2, pile * style.pileWeight);
    if (myCards <= 3) threshold += 0.08;
    // 抢答制：我是下家时一跟牌这手就永远揭不了了；不是下家时还有别人可能先揭
    if (!view.isNextUp) {
      const others = view.eligiblePlayerIds.filter((id) => id !== view.youId).length;
      threshold += Math.min(0.06, others * 0.02);
    }
  }
  const noise = (rng() - 0.5) * style.noise;
  return pLie + noise > threshold ? { type: 'challenge' } : { type: 'decline' };
}

/** 每次收到新视图都调用：记录开局手牌、修正与公开张数矛盾的记忆 */
export function syncBotView(memory: BotMemory, view: GameView): void {
  if (!memory.initialHand && view.yourHand.length > 0 && view.phase !== 'GAME_OVER') {
    memory.initialHand = view.yourHand.map(kindOf);
    memory.playerCount = view.order.length;
  }
  for (const player of view.players) {
    const list = memory.known[player.id];
    if (list && list.length > player.cardCount) memory.known[player.id] = list.slice(-player.cardCount || list.length);
    if (list && player.cardCount === 0) memory.known[player.id] = [];
  }
  const hand = view.yourHand.map(kindOf);
  if (memory.collect && memory.lastHand) {
    // 收牌复盘：新增的牌 - 我自己放进去的 - 公开亮过的 = 别人没被揭开的那些出牌
    const added = removeKinds(hand, memory.lastHand);
    const unrevealed = removeKinds(added, memory.collect.exclude);
    const claimed = memory.collect.plays.reduce((sum, play) => sum + play.count, 0);
    if (claimed > 0 && unrevealed.length >= claimed * 0.8) {
      const truth = Math.min(1, countKinds(unrevealed, memory.collect.rank) / claimed);
      for (const play of memory.collect.plays) {
        // 软证据：只知道整体真牌比例，不知道具体是谁的，权重打折
        learn(memory, play.playerId, play.key, (1 - truth) * 0.7, truth * 0.7);
      }
    }
    memory.collect = null;
  }
  memory.lastHand = hand;
}

/** 机器人此刻要做什么；不需要行动时返回 null */
export function decideBotAction(
  view: BotView,
  memory: BotMemory,
  level: BotLevel,
  rng: Rng = Math.random,
): BotAction | null {
  if (level === 'ai') level = 'hard';
  syncBotView(memory, view);
  // 抢答制：质疑窗口里先想要不要揭；我是下家且不揭，就直接跟牌把窗口关掉
  if (view.canChallenge) {
    const verdict = decideChallenge(view, memory, level, rng);
    if (verdict.type === 'challenge') return verdict;
    if (view.isNextUp && view.canPlay && view.yourHand.length > 0) return decidePlay(view, memory, level, rng);
    return null;
  }
  if (view.canPlay && view.yourHand.length > 0) return decidePlay(view, memory, level, rng);
  return null;
}

/** 机器人名字池 */
export const BOT_NAMES = ['小智', '阿福', '豆包', '老K', '糖糖', '大熊', '米粒', '可乐', '团子', '石头'] as const;
