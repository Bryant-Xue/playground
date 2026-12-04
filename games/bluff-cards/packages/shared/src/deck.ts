/**
 * 牌库生成、洗牌与配置校验。
 *
 * 全部为纯函数：相同输入必得相同输出（随机性通过注入的 Rng 提供），
 * 因此可以被完整地单元测试覆盖。
 */

import {
  CHALLENGE_SECONDS_CHOICES,
  CONFIG_LIMITS,
  RANKS,
  RANK_ORDER,
  type Card,
  type DealMode,
  type DealPreview,
  type GameConfig,
  type Rank,
  type Suit,
} from './types.js';

/* -------------------------------------------------------------------------- */
/*                                    随机源                                   */
/* -------------------------------------------------------------------------- */

/** 返回 [0, 1) 的随机数，等价于 Math.random 的契约 */
export type Rng = () => number;

export const defaultRng: Rng = () => Math.random();

/**
 * mulberry32：小巧、快速、质量足够的确定性 PRNG。
 * 仅用于测试与需要可复现牌局的场景；生产环境使用 crypto 级随机源。
 */
export function createSeededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fisher-Yates 洗牌（无偏、原地返回新数组）。
 *
 * 关键点：从后往前遍历，每一步在 [0, i] 中均匀取一个下标交换。
 * 该算法对任意 rng 分布都是无偏的，且复杂度 O(n)。
 */
export function shuffle<T>(items: readonly T[], rng: Rng = defaultRng): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = result[i] as T;
    result[i] = result[j] as T;
    result[j] = tmp;
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*                                  牌库生成                                   */
/* -------------------------------------------------------------------------- */

const SUIT_ROTATION: Suit[] = ['spade', 'heart', 'club', 'diamond'];

/**
 * 按配置生成完整牌库。
 *
 * 每个点数在每一副牌中恰好 4 张（对应四种花色，每张有唯一 id），
 * 大小王每副各 1 张。花色不参与规则判定，仅用于界面渲染。
 *
 * 生成顺序固定（先普通牌后大小王，按副、按点数），
 * 随机性完全由后续的 shuffle 提供，便于测试与复现。
 */
export function buildDeck(config: GameConfig): Card[] {
  const deckCount = clampInt(
    config.deckCount,
    CONFIG_LIMITS.minDecks,
    CONFIG_LIMITS.maxDecks,
  );
  const enabledRanks = normalizeRanks(config.enabledRanks);
  const cards: Card[] = [];

  for (let deck = 0; deck < deckCount; deck += 1) {
    for (const rank of enabledRanks) {
      for (let copy = 0; copy < 4; copy += 1) {
        cards.push({
          id: `d${deck}-r${rank}-c${copy}`,
          deck,
          kind: 'normal',
          rank,
          copy,
          suit: SUIT_ROTATION[copy % SUIT_ROTATION.length] as Suit,
        });
      }
    }
    if (config.enableSmallJoker) {
      cards.push({
        id: `d${deck}-jsmall`,
        deck,
        kind: 'small',
        rank: null,
        copy: 0,
        suit: 'joker',
      });
    }
    if (config.enableBigJoker) {
      cards.push({
        id: `d${deck}-jbig`,
        deck,
        kind: 'big',
        rank: null,
        copy: 0,
        suit: 'joker',
      });
    }
  }

  return cards;
}

/** 去重 + 按标准顺序排序 + 过滤非法点数 */
export function normalizeRanks(ranks: readonly Rank[]): Rank[] {
  const set = new Set(ranks.filter((rank): rank is Rank => RANKS.includes(rank)));
  return RANKS.filter((rank) => set.has(rank));
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/* -------------------------------------------------------------------------- */
/*                                  发牌计算                                   */
/* -------------------------------------------------------------------------- */

/**
 * 计算发牌方案（纯计算，不触碰任何状态）。
 *
 * 模式 A（等量随机）：每人 floor(deckSize / playerCount) 张，余数移出本局。
 * 模式 B（完全相同）：每人拿到同一组 N 张牌，N = floor(deckSize / playerCount)，
 *                     剩余 (deckSize - N) 张移出本局（不是每人的剩余，而是全局剩余）。
 *                     该模式遵守实体牌数量限制，绝不会凭空复制不存在的牌。
 */
export function computeDealPlan(
  deckSize: number,
  playerCount: number,
): { handSize: number; leftover: number } {
  if (playerCount <= 0) return { handSize: 0, leftover: deckSize };
  const handSize = Math.floor(deckSize / playerCount);
  return { handSize, leftover: deckSize - handSize * playerCount };
}

/** 按发牌模式实际切分牌库。返回每人手牌 + 移出本局的牌。 */
export function dealCards(
  shuffledDeck: readonly Card[],
  playerIds: readonly string[],
  mode: DealMode,
): { hands: Record<string, Card[]>; discarded: Card[] } {
  const hands: Record<string, Card[]> = {};
  const { handSize } = computeDealPlan(shuffledDeck.length, playerIds.length);

  if (mode === 'identical') {
    // 模式 B：所有人拿到完全相同的牌面与张数（同一组实体牌被"视作"每人各一份，
    // 但因张数已按人数据限制，牌库实体数量约束不会被突破）。
    // 每个座位的复本使用不同的 id：否则收走牌堆后同一手牌里会出现重复 id，
    // 出其中一张会把两张一起删掉（牌凭空消失），重复 id 的两张也无法同时打出。
    const shared = shuffledDeck.slice(0, handSize);
    playerIds.forEach((playerId, seat) => {
      hands[playerId] = shared.map((card) => ({ ...card, id: seat === 0 ? card.id : `${card.id}~${seat}` }));
    });
    return { hands, discarded: shuffledDeck.slice(handSize) };
  }

  // 模式 A：等量随机，逐张轮流发牌
  for (const playerId of playerIds) hands[playerId] = [];
  for (let index = 0; index < handSize * playerIds.length; index += 1) {
    const card = shuffledDeck[index];
    const playerId = playerIds[index % playerIds.length];
    if (!card || !playerId) continue;
    hands[playerId]!.push({ ...card });
  }
  return {
    hands,
    discarded: shuffledDeck.slice(handSize * playerIds.length),
  };
}

/* -------------------------------------------------------------------------- */
/*                                  配置校验                                   */
/* -------------------------------------------------------------------------- */

export interface ValidateConfigOptions {
  /** 当前房间人数 */
  playerCount: number;
  /** 是否要求玩家已全部准备（开始游戏校验时用） */
  requireReady?: boolean;
}

/**
 * 校验游戏配置是否合法，并给出发牌预览。
 *
 * 房间界面与「开始游戏」都调用这个函数，保证前后端判断完全一致。
 */
export function previewDeal(
  config: GameConfig,
  playerCount: number,
): DealPreview {
  const errors: string[] = [];
  const warnings: string[] = [];

  // --- 牌副数 ---
  if (
    !Number.isInteger(config.deckCount) ||
    config.deckCount < CONFIG_LIMITS.minDecks ||
    config.deckCount > CONFIG_LIMITS.maxDecks
  ) {
    errors.push(
      `扑克牌副数必须在 ${CONFIG_LIMITS.minDecks}~${CONFIG_LIMITS.maxDecks} 之间`,
    );
  }

  // --- 点数 ---
  const ranks = normalizeRanks(config.enabledRanks);
  if (ranks.length === 0) {
    errors.push('至少需要启用 1 个点数');
  }

  // --- 质疑时间：只允许需求中列举的档位，避免出现奇怪的值 ---
  if (!CHALLENGE_SECONDS_CHOICES.includes(config.challengeSeconds as never)) {
    errors.push(
      `质疑时间只能是 ${CHALLENGE_SECONDS_CHOICES.join(' / ')} 秒`,
    );
  }

  // --- 玩家人数 ---
  if (playerCount < CONFIG_LIMITS.minPlayers) {
    errors.push(`至少需要 ${CONFIG_LIMITS.minPlayers} 名玩家才能开始游戏`);
  }
  if (playerCount > CONFIG_LIMITS.maxPlayers) {
    errors.push(`房间最多容纳 ${CONFIG_LIMITS.maxPlayers} 名玩家`);
  }

  const deckSize = buildDeck(config).length;
  const { handSize, leftover } = computeDealPlan(deckSize, playerCount);

  if (playerCount >= CONFIG_LIMITS.minPlayers && handSize < 1) {
    errors.push(
      `牌库共 ${deckSize} 张，不足以让 ${playerCount} 名玩家每人至少拿到 1 张牌，请增加牌副数或启用更多点数`,
    );
  }

  // 完全相同手牌模式下，每人只有 1 张牌会让游戏瞬间结束，视为非法配置
  if (
    config.dealMode === 'identical' &&
    playerCount >= CONFIG_LIMITS.minPlayers &&
    handSize === 1
  ) {
    errors.push(
      '「完全相同的手牌」模式要求每人至少 2 张牌，请增加牌副数或启用更多点数',
    );
  }

  if (config.dealMode === 'identical' && ranks.length === 1 && handSize >= 2) {
    warnings.push('完全相同手牌模式下所有手牌只有单一花色点数，游戏可能很快结束');
  }

  return {
    deckSize,
    playerCount,
    handSize: handSize < 1 ? 0 : handSize,
    leftover,
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/* -------------------------------------------------------------------------- */
/*                                  手牌工具                                   */
/* -------------------------------------------------------------------------- */

/** 手牌排序：普通牌按点数升序，万能牌排在最后（大王 > 小王）。纯函数。 */
export function sortHand(cards: readonly Card[]): Card[] {
  return cards.slice().sort(compareCards);
}

export function compareCards(a: Card, b: Card): number {
  const rankA = a.rank ? RANK_ORDER[a.rank] : 100 + jokerWeight(a);
  const rankB = b.rank ? RANK_ORDER[b.rank] : 100 + jokerWeight(b);
  if (rankA !== rankB) return rankA - rankB;
  if (a.deck !== b.deck) return a.deck - b.deck;
  return a.copy - b.copy;
}

function jokerWeight(card: Card): number {
  return card.kind === 'big' ? 1 : 0;
}

/** 统计手牌中每个点数的张数（不含万能牌） */
export function countByRank(cards: readonly Card[]): Partial<Record<Rank, number>> {
  const counts: Partial<Record<Rank, number>> = {};
  for (const card of cards) {
    if (card.rank) counts[card.rank] = (counts[card.rank] ?? 0) + 1;
  }
  return counts;
}

/** 手牌中万能牌数量 */
export function countWilds(cards: readonly Card[]): number {
  return cards.filter((card) => card.kind === 'small' || card.kind === 'big').length;
}

/** 牌面中文名称，用于提示与日志 */
export function cardLabel(card: Card): string {
  if (card.kind === 'small') return '小王';
  if (card.kind === 'big') return '大王';
  return card.rank ?? '?';
}
