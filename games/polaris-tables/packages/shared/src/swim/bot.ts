/**
 * 游泳31 电脑玩家。
 *
 * 公平性：所有决策只读 SwimView —— 自己的手牌、中间的明牌、弃牌、敲门状态，
 * 以及「谁从中间拿走了哪张牌」这类任何人都能记住的公开信息。绝不读别人的手牌。
 *
 *  - 新手：经常看漏好牌、乱敲门；
 *  - 普通：贪心换牌（只看眼前分数），分数到线就敲；
 *  - 高手：前瞻搜索 —— 把看不见的牌按公开信息随机补全很多次，每个候选操作都
 *          用「普通」打法模拟到亮牌，选丢命概率最低的那个。
 *  - AI 大模型：同样的搜索当计算器，把候选和模拟结果交给大模型挑选并负责说话。
 */

import { shuffle, type BotLevel, type Rng } from '../common/core.js';
import { ALL_CARDS, cardLabel, cardValue, handScore, type Card } from './cards.js';
import { legalSwimActions, type SwimAction, type SwimView } from './engine.js';

/* -------------------------------------------------------------------------- */
/*                                基础估值                                     */
/* -------------------------------------------------------------------------- */

/** 手牌「潜力」：分数为主，同花色的第二高组合和高点数做轻微加成（用于打破平局） */
export function handValue(hand: readonly Card[], fire = true): number {
  const score = handScore(hand, fire);
  const sums: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (const c of hand) {
    sums[c.suit] = (sums[c.suit] ?? 0) + cardValue(c);
    counts[c.suit] = (counts[c.suit] ?? 0) + 1;
  }
  // 两张同花色的大牌比三张散牌更有希望
  let flex = 0;
  for (const s of Object.keys(sums)) if (counts[s] === 2) flex = Math.max(flex, sums[s]! / 21);
  return score + flex * 0.6 + hand.reduce((a, c) => a + cardValue(c), 0) * 0.01;
}

function afterSwap(hand: readonly Card[], middle: readonly Card[], action: SwimAction): Card[] {
  if (action.type === 'swapAll') return [...middle];
  if (action.type === 'swap') {
    const take = middle.find((c) => c.id === action.middleCardId)!;
    return hand.map((c) => (c.id === action.handCardId ? take : c));
  }
  return [...hand];
}

/** 所有换牌选项（含「全换」） */
function swapOptions(hand: readonly Card[], middle: readonly Card[]): SwimAction[] {
  const out: SwimAction[] = [{ type: 'swapAll' }];
  for (const h of hand) for (const m of middle) out.push({ type: 'swap', handCardId: h.id, middleCardId: m.id });
  return out;
}

/** 普通档的敲门线：人越多，越容易有人分低，可以稍早敲 */
export function knockLine(players: number): number {
  if (players <= 2) return 27;
  if (players <= 4) return 26;
  return 25;
}

/**
 * 「普通」打法（也是前瞻搜索里所有人的默认打法）：
 *  - 最后一手（有人敲门）：选让分数最高的操作；
 *  - 平时：分数到线就敲门；否则选让潜力最高的换牌，没有提升就过。
 */
export function greedyAction(
  hand: readonly Card[],
  middle: readonly Card[],
  ctx: { final: boolean; canKnock: boolean; players: number; fire: boolean; knockAt?: number },
): SwimAction {
  const score = handScore(hand, ctx.fire);
  const line = ctx.knockAt ?? knockLine(ctx.players);
  if (ctx.final) {
    let best: SwimAction = { type: 'pass' };
    let bestScore = score;
    for (const option of swapOptions(hand, middle)) {
      const s = handScore(afterSwap(hand, middle, option), ctx.fire);
      if (s > bestScore) {
        bestScore = s;
        best = option;
      }
    }
    return best;
  }
  if (ctx.canKnock && score >= line) return { type: 'knock' };
  let best: SwimAction = { type: 'pass' };
  let bestValue = handValue(hand, ctx.fire) + 0.4;
  for (const option of swapOptions(hand, middle)) {
    const after = afterSwap(hand, middle, option);
    const s = handScore(after, ctx.fire);
    if (s >= 31) return option;
    const v = handValue(after, ctx.fire) - (option.type === 'swapAll' ? 0.5 : 0);
    if (v > bestValue) {
      bestValue = v;
      best = option;
    }
  }
  return best;
}

/* -------------------------------------------------------------------------- */
/*                                快速模拟器                                   */
/* -------------------------------------------------------------------------- */

interface Sim {
  hands: Card[][];
  middle: Card[];
  deck: Card[];
  discard: Card[];
  cur: number;
  knocker: number;
  finalLeft: number;
  passStreak: number;
  actions: number;
  fire: boolean;
  knockAt: number[];
}

/** 模拟到亮牌，返回丢命的人（下标） */
function rollout(sim: Sim, rng: Rng, maxSteps = 40): number[] {
  const n = sim.hands.length;
  const loseSet = (trigger: number, fire: boolean): number[] => {
    if (fire) return sim.hands.map((_, i) => i).filter((i) => i !== trigger);
    const scores = sim.hands.map((h) => handScore(h, sim.fire));
    const min = Math.min(...scores);
    return scores.map((s, i) => (s === min ? i : -1)).filter((i) => i >= 0);
  };
  const instant = (i: number): number[] | null => {
    const s = handScore(sim.hands[i]!, sim.fire);
    if (s >= 31) return loseSet(i, s === 33);
    return null;
  };
  for (let step = 0; step < maxSteps; step += 1) {
    const i = sim.cur;
    const hit = instant(i);
    if (hit) return hit;
    const final = sim.knocker >= 0;
    const action = greedyAction(sim.hands[i]!, sim.middle, {
      final,
      canKnock: !final && sim.actions > 0,
      players: n,
      fire: sim.fire,
      knockAt: sim.knockAt[i],
    });
    sim.actions += 1;
    if (action.type === 'knock') {
      sim.knocker = i;
      sim.finalLeft = n - 1;
      sim.passStreak = 0;
    } else if (action.type === 'pass') {
      sim.passStreak += 1;
      if (!final && sim.passStreak >= n) {
        sim.discard.push(...sim.middle);
        if (sim.deck.length < 3) {
          sim.deck.push(...shuffle(sim.discard, rng));
          sim.discard = [];
        }
        sim.middle = sim.deck.splice(0, 3);
        sim.passStreak = 0;
      }
      if (final) sim.finalLeft -= 1;
    } else {
      const after = afterSwap(sim.hands[i]!, sim.middle, action);
      const afterIds = new Set(after.map((c) => c.id));
      const gave = sim.hands[i]!.filter((c) => !afterIds.has(c.id));
      const handIds = new Set(sim.hands[i]!.map((c) => c.id));
      sim.middle = [...sim.middle.filter((c) => !afterIds.has(c.id)), ...gave];
      void handIds;
      sim.hands[i] = after;
      sim.passStreak = 0;
      if (final) sim.finalLeft -= 1;
      const hit2 = instant(i);
      if (hit2) return hit2;
    }
    if (sim.knocker >= 0 && sim.finalLeft <= 0) return loseSet(sim.knocker, false);
    sim.cur = (i + 1) % n;
  }
  // 走太久没人敲：按当前分数结算（近似）
  return loseSet(-1, false);
}

/** 公开信息下，看不见的牌有哪些 */
export function unknownPool(view: SwimView): Card[] {
  const seen = new Set<string>();
  for (const c of view.hand) seen.add(c.id);
  for (const c of view.middle) seen.add(c.id);
  for (const c of view.discard) seen.add(c.id);
  for (const list of Object.values(view.tracked)) for (const c of list) seen.add(c.id);
  return ALL_CARDS.filter((c) => !seen.has(c.id));
}

export interface SwimCandidate {
  action: SwimAction;
  label: string;
  /** 模拟中本轮丢命的概率 */
  loseRate: number;
  /** 操作之后的手牌分数 */
  scoreAfter: number;
}

export function describeSwimAction(action: SwimAction, view: SwimView): string {
  switch (action.type) {
    case 'dealerKeep':
      return '留下这手牌';
    case 'dealerSwap':
      return '换成另一手（没看过的）';
    case 'pass':
      return '过';
    case 'knock':
      return '敲门';
    case 'swapAll':
      return `三张全换（拿 ${view.middle.map(cardLabel).join(' ')}）`;
    case 'swap': {
      const give = view.hand.find((c) => c.id === action.handCardId);
      const take = view.middle.find((c) => c.id === action.middleCardId);
      return `用 ${give ? cardLabel(give) : '?'} 换 ${take ? cardLabel(take) : '?'}`;
    }
  }
}

/**
 * 前瞻搜索：对每个候选操作，随机补全看不见的牌 samples 次，用普通打法模拟到亮牌，
 * 统计自己丢命的概率。
 */
export function searchSwim(view: SwimView, rng: Rng, samples = 120): SwimCandidate[] {
  const fire = view.config.fire;
  const alive = view.seats.filter((s) => !s.out);
  const myIndex = alive.findIndex((s) => s.id === view.youId);
  if (myIndex < 0 || !view.canAct) return [];
  const n = alive.length;
  const pool = unknownPool(view);
  // 剪枝：只细算「过 / 敲门 / 全换」和估值最高的 3 种单张换法
  const all = legalSwimActions(view);
  const swaps = all
    .filter((a) => a.type === 'swap')
    .map((a) => ({ a, v: handValue(afterSwap(view.hand, view.middle, a), fire) }))
    .sort((x, y) => y.v - x.v)
    .slice(0, 3)
    .map((x) => x.a);
  const actions = [...all.filter((a) => a.type !== 'swap'), ...swaps];
  const final = view.knockerId !== null;
  const out: SwimCandidate[] = [];

  for (const action of actions) {
    let loses = 0;
    for (let k = 0; k < samples; k += 1) {
      const deck = shuffle(pool, rng);
      const hands: Card[][] = alive.map((s, i) => {
        if (i === myIndex) return [...view.hand];
        const known = [...(view.tracked[s.id] ?? [])];
        while (known.length < 3) known.push(deck.pop()!);
        return known;
      });
      let middle = [...view.middle];
      if (view.phase === 'DEALER_CHOICE') {
        const spare = [deck.pop()!, deck.pop()!, deck.pop()!];
        if (action.type === 'dealerSwap') {
          middle = hands[myIndex]!;
          hands[myIndex] = spare;
        } else {
          middle = spare;
        }
      }
      const sim: Sim = {
        hands,
        middle,
        deck,
        discard: [],
        cur: myIndex,
        knocker: final ? alive.findIndex((s) => s.id === view.knockerId) : -1,
        finalLeft: final ? view.finalQueue.length : 0,
        passStreak: view.passStreak,
        actions: view.actionsThisRound,
        fire,
        knockAt: alive.map(() => knockLine(n) + (rng() < 0.5 ? 0 : rng() < 0.5 ? -1 : 1)),
      };
      let losers: number[];
      if (view.phase === 'DEALER_CHOICE') {
        sim.cur = (myIndex + 1) % n;
        losers = rollout(sim, rng);
      } else {
        // 先执行自己的候选操作
        if (action.type === 'knock') {
          sim.knocker = myIndex;
          sim.finalLeft = n - 1;
          sim.actions += 1;
          sim.cur = (myIndex + 1) % n;
          losers = rollout(sim, rng);
        } else {
          const before = sim.hands[myIndex]!;
          const after = afterSwap(before, sim.middle, action);
          const afterIds = new Set(after.map((c) => c.id));
          const gave = before.filter((c) => !afterIds.has(c.id));
          sim.middle = [...sim.middle.filter((c) => !afterIds.has(c.id)), ...gave];
          sim.hands[myIndex] = after;
          sim.actions += 1;
          if (action.type === 'pass') {
            sim.passStreak += 1;
            if (!final && sim.passStreak >= n) {
              sim.discard.push(...sim.middle);
              if (sim.deck.length < 3) {
                sim.deck.push(...shuffle(sim.discard, rng));
                sim.discard = [];
              }
              sim.middle = sim.deck.splice(0, 3);
              sim.passStreak = 0;
            }
          } else sim.passStreak = 0;
          const s = handScore(after, fire);
          if (s >= 31) {
            losers = s === 33 ? alive.map((_, i) => i).filter((i) => i !== myIndex) : [];
            if (s !== 33) {
              const scores = sim.hands.map((h) => handScore(h, fire));
              const min = Math.min(...scores);
              losers = scores.map((v, i) => (v === min ? i : -1)).filter((i) => i >= 0);
            }
          } else {
            if (final) sim.finalLeft -= 1;
            if (final && sim.finalLeft <= 0) {
              const scores = sim.hands.map((h) => handScore(h, fire));
              const min = Math.min(...scores);
              losers = scores.map((v, i) => (v === min ? i : -1)).filter((i) => i >= 0);
            } else {
              sim.cur = (myIndex + 1) % n;
              losers = rollout(sim, rng);
            }
          }
        }
      }
      if (losers.includes(myIndex)) loses += 1;
    }
    const scoreAfter =
      view.phase === 'DEALER_CHOICE' || action.type === 'knock'
        ? view.handScore
        : handScore(afterSwap(view.hand, view.middle, action), fire);
    out.push({ action, label: describeSwimAction(action, view), loseRate: loses / samples, scoreAfter });
  }
  out.sort((a, b) => a.loseRate - b.loseRate || b.scoreAfter - a.scoreAfter);
  return out;
}

/* -------------------------------------------------------------------------- */
/*                                  决策入口                                   */
/* -------------------------------------------------------------------------- */

export function decideSwim(view: SwimView, level: BotLevel, rng: Rng): SwimAction | null {
  if (!view.canAct) return null;
  const alive = view.seats.filter((s) => !s.out).length;
  if (view.phase === 'DEALER_CHOICE') {
    if (level === 'hard' || level === 'ai') {
      const ranked = searchSwim(view, rng, 60);
      return ranked[0]?.action ?? { type: 'dealerKeep' };
    }
    const keepAt = level === 'easy' ? 14 + Math.floor(rng() * 10) : 21;
    return view.handScore >= keepAt ? { type: 'dealerKeep' } : { type: 'dealerSwap' };
  }
  const final = view.knockerId !== null;

  if (level === 'easy') {
    // 新手：三成概率随手操作，敲门线忽高忽低
    if (rng() < 0.18) {
      const options = legalSwimActions(view).filter((a) => a.type !== 'knock' || view.handScore >= 20);
      return options[Math.floor(rng() * options.length)] ?? { type: 'pass' };
    }
    const knockAt = 22 + Math.floor(rng() * 9);
    // 新手只看一张一张地换，不会想到三张全换
    const action = greedyAction(view.hand, view.middle, {
      final,
      canKnock: view.canKnock,
      players: alive,
      fire: view.config.fire,
      knockAt,
    });
    return action.type === 'swapAll' ? { type: 'pass' } : action;
  }

  if (level === 'normal') {
    return greedyAction(view.hand, view.middle, {
      final,
      canKnock: view.canKnock,
      players: alive,
      fire: view.config.fire,
    });
  }

  // 高手 / AI：前瞻搜索
  const ranked = searchSwim(view, rng, level === 'hard' ? 80 : 120);
  return ranked[0]?.action ?? { type: 'pass' };
}
