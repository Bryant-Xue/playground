/**
 * UNO 电脑玩家（新手 / 普通 / 高手）与 AI 大模型候选评估。
 */
import { pick, type BotLevel, type Rng } from '../common/core.js';
import {
  UNO_COLORS,
  UNO_COLOR_NAME,
  unoCardLabel,
  unoCardPoints,
  type UnoCard,
  type UnoColor,
} from './cards.js';
import type { UnoAction, UnoView } from './engine.js';

/** 统计手牌里各花色的数量，挑最多的颜色（并列时随机或偏向点数更高的花色） */
function bestColorForHand(hand: readonly UnoCard[], excludeId?: string, rng?: Rng): UnoColor {
  const counts: Record<UnoColor, number> = { red: 0, blue: 0, green: 0, yellow: 0 };
  const pts: Record<UnoColor, number> = { red: 0, blue: 0, green: 0, yellow: 0 };
  for (const c of hand) {
    if (c.id === excludeId || c.type !== 'color') continue;
    counts[c.color] += 1;
    pts[c.color] += unoCardPoints(c);
  }
  let best: UnoColor[] = ['red'];
  let bestScore = -1;
  for (const color of UNO_COLORS) {
    const score = counts[color] * 100 + pts[color];
    if (score > bestScore) {
      bestScore = score;
      best = [color];
    } else if (score === bestScore) {
      best.push(color);
    }
  }
  return rng ? pick(best, rng) : best[0]!;
}

/** 获取下家的剩余手牌数 */
function nextSeatCount(view: UnoView): number {
  const alive = view.seats.filter((s) => !s.left);
  if (alive.length < 2) return 7;
  const idx = alive.findIndex((s) => s.id === view.myId);
  if (idx === -1) return 7;
  const next = alive[(idx + view.direction + alive.length) % alive.length]!;
  return next.handCount;
}

/** 评估一张合法出牌的启发式分数（越高越好） */
function scorePlay(card: UnoCard, view: UnoView): number {
  const nextCards = nextSeatCount(view);
  const myCount = view.myHand.length;
  let score = 0;

  // 剩 1–2 张时优先抢先出完
  if (myCount === 1) return 1000;

  if (card.type === 'color') {
    // 非万能牌优先于万能牌，留万能牌保底
    score += 40 + unoCardPoints(card);
    // 同色牌多的话继续顺色，否则换色
    const sameColorCount = view.myHand.filter((c) => c.type === 'color' && c.color === card.color).length;
    score += sameColorCount * 6;

    // 下家牌很少时，攻击牌（+2 / 跳过 / 反转）价值飙升
    if (card.value === 'draw2') score += nextCards <= 2 ? 75 : 22;
    else if (card.value === 'skip') score += nextCards <= 2 ? 60 : 16;
    else if (card.value === 'reverse') score += view.seats.filter((s) => !s.left).length === 2 ? 45 : nextCards <= 2 ? 30 : 10;
  } else {
    // 万能牌留作关键时刻或下家快赢时
    if (card.wildType === 'wild_draw4') {
      score += nextCards <= 2 ? 90 : myCount <= 3 ? 35 : 8;
    } else {
      score += myCount <= 2 ? 32 : 12;
    }
  }

  return score;
}

export interface UnoCandidate {
  action: UnoAction;
  label: string;
  score: number;
}

/** 列出当前回合的候选动作（供高手和 AI 大模型挑选） */
export function searchUno(view: UnoView, rng: Rng): UnoCandidate[] {
  if (!view.canAct) return [];
  const playableSet = new Set(view.playableIds);
  const playable = view.myHand.filter((c) => playableSet.has(c.id));
  const out: UnoCandidate[] = [];

  for (const card of playable) {
    if (card.type === 'wild') {
      const chosenColor = bestColorForHand(view.myHand, card.id, rng);
      const baseScore = scorePlay(card, view);
      out.push({
        action: { type: 'play', cardId: card.id, chosenColor },
        label: `出 ${unoCardLabel({ ...card, chosenColor })}`,
        score: baseScore,
      });
    } else {
      out.push({
        action: { type: 'play', cardId: card.id },
        label: `出 ${unoCardLabel(card)}`,
        score: scorePlay(card, view),
      });
    }
  }

  if (out.length === 0) {
    out.push({
      action: { type: 'draw' },
      label: view.pendingDraw > 0 ? `罚摸 ${view.pendingDraw} 张` : '摸 1 张牌',
      score: 0,
    });
  } else {
    out.sort((a, b) => b.score - a.score);
  }
  return out;
}

export function decideUno(view: UnoView, level: BotLevel, rng: Rng): UnoAction | null {
  if (!view.canAct) return null;
  const candidates = searchUno(view, rng);
  if (candidates.length === 0) return { type: 'draw' };

  if (level === 'easy') {
    // 新手随机选一张合法牌，出万能牌时颜色也可能随手选
    const picked = pick(candidates, rng);
    if (picked.action.type === 'play' && picked.action.chosenColor && rng() < 0.35) {
      return { ...picked.action, chosenColor: pick(UNO_COLORS, rng) };
    }
    return picked.action;
  }

  if (level === 'normal') {
    // 普通档位从前 2 个推荐里挑，偶有变化
    const top = candidates.slice(0, Math.min(2, candidates.length));
    return rng() < 0.75 ? top[0]!.action : pick(top, rng).action;
  }

  // hard / ai 兜底：选评分最高
  return candidates[0]!.action;
}

export function describeUnoColor(color: UnoColor): string {
  return UNO_COLOR_NAME[color];
}
