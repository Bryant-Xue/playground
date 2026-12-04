/**
 * 贪心猪电脑玩家。贪心猪没有隐藏信息，电脑玩家读的就是所有人都能看到的分数。
 *
 *  - 新手：凭感觉，常常十来分就收手，偶尔又上头一直掷；
 *  - 普通：经典「攒够 20 分就收」；
 *  - 高手：按局势动态调整收手线（落后就更贪、领先就更稳、对手快到终点就拼），
 *          最后一轮精确计算要超过谁；
 *  - AI 大模型：用蒙特卡洛前瞻（把后面的对局模拟很多遍）算出「收手 / 再掷」的胜率，交给大模型挑。
 */

import { seededRng, type BotLevel, type Rng } from '../common/core.js';
import { rollDice, type PigAction, type PigView } from './engine.js';

export interface PigCtx {
  me: number;
  turnTotal: number;
  target: number;
  dice: 1 | 2;
  /** 其他还在场的人的分数 */
  others: number[];
  /** 是否在最后一轮（有人已到目标） */
  final: boolean;
  /** 最后一轮里，在我之后还要走的人数 */
  after: number;
  /** 我是不是本局第一个到目标的人（最后一轮里我就不再行动了） */
  players: number;
}

export function pigCtx(view: PigView): PigCtx {
  const others = view.seats.filter((s) => s.id !== view.youId && !s.left).map((s) => s.score);
  const me = view.seats.find((s) => s.id === view.youId)?.score ?? 0;
  const queue = view.finalQueue ?? [];
  const idx = queue.indexOf(view.youId);
  return {
    me,
    turnTotal: view.turnTotal,
    target: view.target,
    dice: view.dice,
    others,
    final: view.finalQueue !== null,
    after: idx >= 0 ? queue.length - idx - 1 : 0,
    players: others.length + 1,
  };
}

/** 普通：攒到 20 收手；最后一轮要超过最高分 */
export function normalPig(ctx: PigCtx): PigAction['type'] {
  if (ctx.turnTotal === 0) return 'roll';
  const total = ctx.me + ctx.turnTotal;
  const best = Math.max(0, ...ctx.others);
  if (ctx.final) return total > best ? 'hold' : 'roll';
  if (total >= ctx.target) return 'hold';
  return ctx.turnTotal >= 20 ? 'hold' : 'roll';
}

/** 高手的收手线（参数由无头模拟调出来） */
export const HARD_PIG = {
  base1: 23,
  base2: 18,
  behindGain: 0.22,
  aheadCut: 0.12,
  /** 有对手离终点不到这么多分时，开始拼着冲线 */
  raceZone: 18,
  /** 双骰模式下总分越高越怕蛇眼：每 10 分总分收手线降低 */
  wipeCut: 0.8,
};

export function hardPig(ctx: PigCtx, params = HARD_PIG): PigAction['type'] {
  if (ctx.turnTotal === 0) return 'roll';
  const total = ctx.me + ctx.turnTotal;
  const best = Math.max(0, ...ctx.others);
  if (ctx.final) {
    if (total <= best) return 'roll';
    // 后面还有人要走：多攒一点，让他们更难超过
    if (ctx.after === 0) return 'hold';
    const cushion = ctx.dice === 1 ? 12 : 10;
    return total >= best + cushion || ctx.turnTotal >= 25 ? 'hold' : 'roll';
  }
  if (total >= ctx.target) return 'hold';
  // 对手快到终点：一旦他存够，我只剩一回合；尽量冲到终点或追近
  if (best >= ctx.target - params.raceZone && total < best) return 'roll';
  let line = ctx.dice === 1 ? params.base1 : params.base2;
  const diff = best - total;
  if (diff > 0) line += diff * params.behindGain;
  else line += diff * params.aheadCut;
  if (ctx.dice === 2) line -= (ctx.me / 10) * params.wipeCut * 0.5;
  // 人多的时候分数涨得慢，可以稍微保守
  line -= Math.max(0, ctx.players - 2) * 0.4;
  return ctx.turnTotal >= Math.max(8, line) ? 'hold' : 'roll';
}

export function easyPig(ctx: PigCtx, rng: Rng): PigAction['type'] {
  if (ctx.turnTotal === 0) return 'roll';
  const total = ctx.me + ctx.turnTotal;
  if (total >= ctx.target && rng() < 0.85) return 'hold';
  if (ctx.final && total <= Math.max(0, ...ctx.others)) return 'roll';
  if (ctx.turnTotal >= 28) return rng() < 0.7 ? 'hold' : 'roll';
  if (ctx.turnTotal >= 10) return rng() < 0.3 ? 'hold' : 'roll';
  return rng() < 0.06 ? 'hold' : 'roll';
}

/** 终局：有人已到目标，或有人离目标不远 —— 这时用前瞻搜索精算 */
export function isEndgame(ctx: PigCtx): boolean {
  if (ctx.final) return true;
  const best = Math.max(ctx.me + ctx.turnTotal, ...ctx.others);
  return best >= ctx.target - 25;
}

export function decidePig(view: PigView, level: BotLevel, rng: Rng): PigAction | null {
  if (!view.canRoll) return null;
  const ctx = pigCtx(view);
  let type: PigAction['type'];
  if (level === 'easy') type = easyPig(ctx, rng);
  else if (level === 'normal') type = normalPig(ctx);
  else {
    type = hardPig(ctx);
    if (isEndgame(ctx) && view.canHold) {
      // 终局精算：只有模拟结果明显不同于直觉时才改主意（差距太小时是噪声）
      const ranked = searchPig(view, rng, 900);
      const best = ranked[0];
      const other = ranked.find((c) => c.action.type === type);
      if (best && other && best.action.type !== type && best.winRate - other.winRate > 0.025) type = best.action.type;
    }
  }
  if (type === 'hold' && !view.canHold) type = 'roll';
  return { type };
}

/* -------------------------------------------------------------------------- */
/*                         蒙特卡洛前瞻（给 AI 大模型当计算器）                    */
/* -------------------------------------------------------------------------- */

interface FastGame {
  scores: number[];
  cur: number;
  turnTotal: number;
  target: number;
  dice: 1 | 2;
  finalQueue: number[] | null;
  trigger: number;
}

function fastCtx(g: FastGame, i: number): PigCtx {
  const others = g.scores.filter((_, j) => j !== i);
  const idx = g.finalQueue ? g.finalQueue.indexOf(i) : -1;
  return {
    me: g.scores[i]!,
    turnTotal: g.turnTotal,
    target: g.target,
    dice: g.dice,
    others,
    final: g.finalQueue !== null,
    after: idx >= 0 ? g.finalQueue!.length - idx - 1 : 0,
    players: g.scores.length,
  };
}

function fastEndTurn(g: FastGame): boolean {
  const n = g.scores.length;
  g.turnTotal = 0;
  if (g.finalQueue) {
    g.finalQueue = g.finalQueue.filter((x) => x !== g.cur);
    if (g.finalQueue.length === 0) return true;
    g.cur = g.finalQueue[0]!;
    return false;
  }
  g.cur = (g.cur + 1) % n;
  return false;
}

function fastStep(g: FastGame, action: PigAction['type'], rng: Rng): boolean {
  if (action === 'roll') {
    const dice = rollDice(g.dice, rng);
    const ones = dice.filter((d) => d === 1).length;
    if (g.dice === 2 && ones === 2) {
      g.scores[g.cur] = 0;
      return fastEndTurn(g);
    }
    if (ones > 0) return fastEndTurn(g);
    g.turnTotal += dice.reduce((a, b) => a + b, 0);
    return false;
  }
  g.scores[g.cur]! += g.turnTotal;
  if (!g.finalQueue && g.scores[g.cur]! >= g.target) {
    const n = g.scores.length;
    g.trigger = g.cur;
    g.finalQueue = [g.cur, ...Array.from({ length: n - 1 }, (_, k) => (g.cur + 1 + k) % n)];
  }
  return fastEndTurn(g);
}

function fastWinner(g: FastGame): number {
  let best = -1;
  let who = -1;
  g.scores.forEach((s, i) => {
    if (s > best || (s === best && i === g.trigger)) {
      best = s;
      who = i;
    }
  });
  return who;
}

export interface PigCandidate {
  action: PigAction;
  label: string;
  winRate: number;
}

/** 估算「现在收手」和「再掷一次」各自的胜率（之后所有人都按高手打法） */
export function searchPig(view: PigView, rng: Rng, samples = 400): PigCandidate[] {
  if (!view.canRoll) return [];
  const active = view.seats.filter((s) => !s.left);
  const me = active.findIndex((s) => s.id === view.youId);
  const base = (): FastGame => ({
    scores: active.map((s) => s.score),
    cur: me,
    turnTotal: view.turnTotal,
    target: view.target,
    dice: view.dice,
    finalQueue: view.finalQueue ? view.finalQueue.map((id) => active.findIndex((s) => s.id === id)).filter((i) => i >= 0) : null,
    trigger: view.triggerId ? active.findIndex((s) => s.id === view.triggerId) : -1,
  });
  const options: PigAction['type'][] = view.canHold ? ['hold', 'roll'] : ['roll'];
  const out: PigCandidate[] = [];
  // 公共随机数：两个选项用同一组骰子序列比较，方差小得多
  const seeds = Array.from({ length: samples }, () => Math.floor(rng() * 2 ** 31));
  for (const option of options) {
    let wins = 0;
    for (let k = 0; k < samples; k += 1) {
      const rng = seededRng(seeds[k]!);
      const g = base();
      let done = fastStep(g, option, rng);
      let guard = 0;
      while (!done && guard < 4000) {
        done = fastStep(g, hardPig(fastCtx(g, g.cur)), rng);
        guard += 1;
      }
      if (fastWinner(g) === me) wins += 1;
    }
    out.push({
      action: { type: option },
      label: option === 'hold' ? `收手（存下 ${view.turnTotal} 分）` : '再掷一次',
      winRate: wins / samples,
    });
  }
  out.sort((a, b) => b.winRate - a.winRate);
  return out;
}

/** 这一掷爆掉的概率 */
export function bustChance(dice: 1 | 2): number {
  return dice === 1 ? 1 / 6 : 11 / 36;
}
