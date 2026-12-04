/**
 * 夜市抢铃电脑玩家：拼的是反应，所以各档的区别在「看到了多久才拍」「会不会看漏」「会不会手滑」。
 * 电脑玩家只看所有人都能看到的明牌（buildBellView），看不到任何人的牌堆。
 *
 * 参数参考人类反应时间：看到图案匹配再按下去大约 0.7–1.4 秒（含网络与界面延迟）。
 * 「高手」只比一般人快一点、而且也会走神，免得真人完全没机会。
 */
import type { BotLevel, Rng } from '../common/core.js';
import { bellTops, ringStatus, type BellView } from './engine.js';

export interface ReflexProfile {
  /** 反应时间中位数（毫秒），实际按对数正态分布抖动 */
  median: number;
  /** 抖动幅度（对数标准差） */
  sigma: number;
  /** 走神概率：走神时额外慢 0.3–1.5 秒 */
  distracted: number;
  /** 该拍时看漏的概率 */
  miss: number;
  /** 翻出一张不该拍的牌时手滑乱拍的概率 */
  slip: number;
  /** 「老板盯着」挡着对子时还去拍的概率 */
  bossBlind: number;
  /** 轮到自己时翻牌的停顿 */
  flipMin: number;
  flipMax: number;
}

/** 参数由无头模拟调出：高手大约是「反应快的真人」，普通是一般人，新手明显慢、常看漏 */
export const BELL_PROFILES: Record<Exclude<BotLevel, 'ai'>, ReflexProfile> = {
  easy: { median: 1300, sigma: 0.4, distracted: 0.22, miss: 0.2, slip: 0.03, bossBlind: 0.4, flipMin: 900, flipMax: 1700 },
  normal: { median: 1150, sigma: 0.4, distracted: 0.15, miss: 0.1, slip: 0.012, bossBlind: 0.15, flipMin: 700, flipMax: 1200 },
  hard: { median: 1050, sigma: 0.38, distracted: 0.1, miss: 0.05, slip: 0.004, bossBlind: 0.05, flipMin: 550, flipMax: 950 },
};

export function profileOf(level: BotLevel): ReflexProfile {
  return BELL_PROFILES[level === 'ai' ? 'hard' : level];
}

const between = (rng: Rng, a: number, b: number) => a + (b - a) * rng();

/** 标准正态（Box–Muller） */
function gauss(rng: Rng): number {
  const u = Math.max(1e-9, rng());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

export function reactionMs(p: ReflexProfile, rng: Rng): number {
  let t = p.median * Math.exp(gauss(rng) * p.sigma);
  if (rng() < p.distracted) t += between(rng, 300, 1500);
  return Math.max(350, t);
}

/**
 * 看到新局面后决定要不要拍、多久之后拍。返回 null 表示不拍。
 * justFlipped：这个局面是不是刚翻出来的（只有新翻的牌才可能「手滑」）。
 */
export function bellReaction(view: BellView, level: BotLevel, rng: Rng, justFlipped: boolean): { delayMs: number } | null {
  if (!view.canRing || view.ringWindowOpen) return null;
  const p = profileOf(level);
  const status = ringStatus(bellTops(view));
  if (status.ok) {
    if (rng() < p.miss) return null;
    return { delayMs: reactionMs(p, rng) };
  }
  if (status.reason === 'boss') {
    // 老板盯着，但下面其实有对子 / 抢购：粗心的人会拍
    const others = bellTops(view).filter((c) => c && c.kind !== 'boss');
    if (justFlipped && ringStatus(others).ok && rng() < p.bossBlind) return { delayMs: reactionMs(p, rng) };
    return null;
  }
  if (justFlipped && rng() < p.slip) return { delayMs: reactionMs(p, rng) * 0.85 };
  return null;
}

export function bellFlipDelay(level: BotLevel, rng: Rng): number {
  const p = profileOf(level);
  return between(rng, p.flipMin, p.flipMax);
}
