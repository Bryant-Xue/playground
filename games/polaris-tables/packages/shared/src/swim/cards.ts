/**
 * 游泳31 的牌与计分（32 张牌：7 8 9 10 J Q K A × 四花色）。
 *
 * 计分：同一花色的牌点数相加，取最大的花色；A = 11，K Q J 10 = 10，其余按面值。
 * 三张同点（例如三张 8）算 30.5 分；三张 A 在开启「火」规则时算 33 分（火！）。
 */

export const SUITS = ['S', 'H', 'D', 'C'] as const;
export const RANKS = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export type Suit = (typeof SUITS)[number];
export type Rank = (typeof RANKS)[number];

export interface Card {
  id: string;
  suit: Suit;
  rank: Rank;
}

export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_NAME: Record<Suit, string> = { S: '黑桃', H: '红心', D: '方块', C: '梅花' };

export function makeCard(suit: Suit, rank: Rank): Card {
  return { id: `${suit}${rank}`, suit, rank };
}

export function fullDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push(makeCard(suit, rank));
  return deck;
}

export const ALL_CARDS: readonly Card[] = fullDeck();
const BY_ID = new Map(ALL_CARDS.map((c) => [c.id, c]));

export function cardById(id: string): Card | undefined {
  return BY_ID.get(id);
}

export function cardValue(card: Card): number {
  if (card.rank === 'A') return 11;
  if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J' || card.rank === '10') return 10;
  return Number(card.rank);
}

export function cardLabel(card: Card): string {
  return `${SUIT_SYMBOL[card.suit]}${card.rank}`;
}

/** 三张 A */
export function isFire(cards: readonly Card[]): boolean {
  return cards.length === 3 && cards.every((c) => c.rank === 'A');
}

/** 三张同点 */
export function isTriple(cards: readonly Card[]): boolean {
  return cards.length === 3 && cards.every((c) => c.rank === cards[0]!.rank);
}

/** 单一花色的最高分 */
export function bestSuitSum(cards: readonly Card[]): number {
  const sums: Record<string, number> = {};
  let best = 0;
  for (const card of cards) {
    const value = (sums[card.suit] ?? 0) + cardValue(card);
    sums[card.suit] = value;
    if (value > best) best = value;
  }
  return best;
}

/** 手牌得分（fire = 是否启用「三张 A 为火」） */
export function handScore(cards: readonly Card[], fire = true): number {
  if (cards.length !== 3) return bestSuitSum(cards);
  if (isFire(cards)) return fire ? 33 : 30.5;
  const suit = bestSuitSum(cards);
  if (isTriple(cards)) return Math.max(30.5, suit);
  return suit;
}

/** 分数的展示文字 */
export function scoreLabel(score: number): string {
  if (score === 33) return '火！';
  if (score === 30.5) return '30½';
  return String(score);
}
