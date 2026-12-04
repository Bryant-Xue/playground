/**
 * UNO 108 张标准牌组、出牌合法性判定、计分与手牌排序。
 * 参考 colyseus/turnbased-cards-demo 的牌组与基础规则，并扩展支持 +2/+4 叠加。
 */
import { shuffle, type Rng } from '../common/core.js';

export const UNO_COLORS = ['red', 'blue', 'green', 'yellow'] as const;
export type UnoColor = (typeof UNO_COLORS)[number];

export const UNO_VALUES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', 'draw2'] as const;
export type UnoValue = (typeof UNO_VALUES)[number];

export type UnoWildType = 'wild' | 'wild_draw4';

export interface UnoColorCard {
  id: string;
  type: 'color';
  color: UnoColor;
  value: UnoValue;
}

export interface UnoWildCard {
  id: string;
  type: 'wild';
  wildType: UnoWildType;
  chosenColor: UnoColor | null;
}

export type UnoCard = UnoColorCard | UnoWildCard;

export const UNO_COLOR_NAME: Record<UnoColor, string> = {
  red: '红',
  blue: '蓝',
  green: '绿',
  yellow: '黄',
};

export const UNO_VALUE_LABEL: Record<UnoValue, string> = {
  '0': '0',
  '1': '1',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
  '7': '7',
  '8': '8',
  '9': '9',
  skip: '跳过',
  reverse: '反转',
  draw2: '+2',
};

export function isUnoColor(v: unknown): v is UnoColor {
  return typeof v === 'string' && (UNO_COLORS as readonly string[]).includes(v);
}

/** 生成标准 108 张 UNO 牌组：每色 1 张 0、各 2 张 1–9 / 跳过 / 反转 / +2，加 4 张变色 + 4 张 +4 */
export function createUnoDeck(rng: Rng): UnoCard[] {
  const deck: UnoCard[] = [];
  let uid = 0;
  for (const color of UNO_COLORS) {
    for (const value of UNO_VALUES) {
      const copies = value === '0' ? 1 : 2;
      for (let c = 0; c < copies; c += 1) {
        deck.push({ id: `${color}_${value}_${uid++}`, type: 'color', color, value });
      }
    }
  }
  for (let i = 0; i < 4; i += 1) {
    deck.push({ id: `wild_${uid++}`, type: 'wild', wildType: 'wild', chosenColor: null });
    deck.push({ id: `wild_draw4_${uid++}`, type: 'wild', wildType: 'wild_draw4', chosenColor: null });
  }
  return shuffle(deck, rng);
}

/** 判断一张牌在当前牌面与罚抽状态下是否合法可出 */
export function canPlayUnoCard(
  card: UnoCard,
  topCard: UnoCard,
  activeColor: UnoColor,
  pendingDraw: number,
  stackDraw: boolean,
): boolean {
  if (pendingDraw > 0) {
    if (!stackDraw) return false;
    if (topCard.type === 'wild' && topCard.wildType === 'wild_draw4') {
      return card.type === 'wild' && card.wildType === 'wild_draw4';
    }
    if (topCard.type === 'color' && topCard.value === 'draw2') {
      return (card.type === 'color' && card.value === 'draw2') || (card.type === 'wild' && card.wildType === 'wild_draw4');
    }
    return false;
  }
  if (card.type === 'wild') return true;
  if (card.color === activeColor) return true;
  if (topCard.type === 'color' && card.value === topCard.value) return true;
  return false;
}

/** 单张牌的结算分值：数字按面值，功能牌 20 分，万能牌 50 分 */
export function unoCardPoints(card: UnoCard): number {
  if (card.type === 'wild') return 50;
  if (card.value === 'skip' || card.value === 'reverse' || card.value === 'draw2') return 20;
  return Number(card.value);
}

export function unoHandPoints(hand: readonly UnoCard[]): number {
  let sum = 0;
  for (const c of hand) sum += unoCardPoints(c);
  return sum;
}

export function unoCardLabel(card: UnoCard): string {
  if (card.type === 'wild') {
    const base = card.wildType === 'wild_draw4' ? '万能+4' : '变色牌';
    return card.chosenColor ? `${base}(${UNO_COLOR_NAME[card.chosenColor]})` : base;
  }
  return `${UNO_COLOR_NAME[card.color]}${UNO_VALUE_LABEL[card.value]}`;
}

const COLOR_ORDER: Record<UnoColor, number> = { red: 0, yellow: 1, green: 2, blue: 3 };
const VALUE_ORDER: Record<UnoValue, number> = {
  '0': 0,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  skip: 10,
  reverse: 11,
  draw2: 12,
};

/** 手牌按花色与点数整齐排序（万能牌放最右侧） */
export function sortUnoHand(hand: readonly UnoCard[]): UnoCard[] {
  return hand.slice().sort((a, b) => {
    if (a.type === 'wild' && b.type === 'wild') {
      if (a.wildType !== b.wildType) return a.wildType === 'wild' ? -1 : 1;
      return a.id.localeCompare(b.id);
    }
    if (a.type === 'wild') return 1;
    if (b.type === 'wild') return -1;
    if (a.color !== b.color) return COLOR_ORDER[a.color] - COLOR_ORDER[b.color];
    if (a.value !== b.value) return VALUE_ORDER[a.value] - VALUE_ORDER[b.value];
    return a.id.localeCompare(b.id);
  });
}
