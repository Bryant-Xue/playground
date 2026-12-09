/**
 * 元素骰支付与调和组合优化器：
 *  - 为同色/无色等可多种支付方式满足的合法行动挑选最节省核心元素与万能骰的支付序列
 *  - 输出必经持骰池严格核验，若任何异常则无条件回退到引擎默认 autoSelectedDice
 */
import { DICE_CODE, DICE_REQUIREMENT_CODE, type DiceCostItem } from '@gitcg/shared';

function satisfiesCost(requiredCost: readonly DiceCostItem[], usedDice: readonly number[]): boolean {
  const alignedReq = requiredCost.find((r) => r.type === DICE_REQUIREMENT_CODE.ALIGNED);
  if (alignedReq) {
    if (usedDice.length !== alignedReq.count) return false;
    const distinct = new Set(usedDice);
    return (
      (distinct.size === 0 && alignedReq.count === 0) ||
      distinct.size === 1 ||
      (distinct.size === 2 && distinct.has(DICE_CODE.OMNI))
    );
  }
  const rem = usedDice.slice();
  let voidCount = 0;
  for (const req of requiredCost) {
    if (req.type === DICE_REQUIREMENT_CODE.ENERGY || req.type === DICE_REQUIREMENT_CODE.LEGEND) continue;
    if (req.type === DICE_REQUIREMENT_CODE.VOID) {
      voidCount += req.count;
      continue;
    }
    for (let i = 0; i < req.count; i += 1) {
      const idx = rem.indexOf(req.type);
      if (idx !== -1) rem.splice(idx, 1);
      else {
        const omniIdx = rem.indexOf(DICE_CODE.OMNI);
        if (omniIdx === -1) return false;
        rem.splice(omniIdx, 1);
      }
    }
  }
  return rem.length === voidCount;
}

function buildOwnedCounts(dice: readonly number[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const d of dice) {
    const code = Number(d);
    map.set(code, (map.get(code) ?? 0) + 1);
  }
  return map;
}

function verifyPoolContains(dice: readonly number[], usedDice: readonly number[]): boolean {
  const pool = buildOwnedCounts(dice);
  for (const d of usedDice) {
    const left = pool.get(d) ?? 0;
    if (left <= 0) return false;
    pool.set(d, left - 1);
  }
  return true;
}

/**
 * 为合法行动选择更优的元素骰支付组合：
 *  - exact 元素需求优先精确匹配，其次消耗万能骰
 *  - 同色需求优先选取除主元素外的纯色满额组合（减少浪费万能骰与出战角色主元素骰）
 *  - 无色需求优先消耗非出战角色元素的杂色骰，最后才使用主元素与万能骰
 */
export function optimizeActionUsedDice(params: {
  kind: 'switchActive' | 'playCard' | 'useSkill' | 'elementalTuning' | 'declareEnd';
  requiredCost: readonly DiceCostItem[];
  autoSelectedDice: readonly number[];
  ownedDice: readonly number[] | null;
  activeElement: number;
  teamElements: ReadonlySet<number>;
}): number[] {
  const fallback = params.autoSelectedDice.map((d) => Number(d));
  const dice = params.ownedDice;
  if (!dice || dice.length === 0) return fallback;
  if (params.requiredCost.length === 0) return fallback;

  // 元素调和（elementalTuning）由引擎明确规定 targetDice 与 allowTuningAnyDice，仅优化调和优先丢弃的无用骰：
  if (params.kind === 'elementalTuning') {
    if (fallback.length !== 1) return fallback;
    const baseDie = fallback[0]!;
    if (baseDie === DICE_CODE.OMNI || baseDie === params.activeElement) {
      return fallback;
    }
    const offElementCandidate = dice.find(
      (d) => d !== DICE_CODE.OMNI && d !== params.activeElement && !params.teamElements.has(d),
    );
    if (typeof offElementCandidate === 'number') {
      return [offElementCandidate];
    }
    return fallback;
  }

  const pool = buildOwnedCounts(dice);
  const chosen: number[] = [];

  const takeDie = (code: number): boolean => {
    const left = pool.get(code) ?? 0;
    if (left <= 0) return false;
    pool.set(code, left - 1);
    chosen.push(code);
    return true;
  };

  // 1. 若为纯粹同色要求（常见行动牌）
  const alignedReq = params.requiredCost.find((r) => r.type === DICE_REQUIREMENT_CODE.ALIGNED);
  if (alignedReq && params.requiredCost.length === 1) {
    const need = alignedReq.count;
    const elements = [1, 2, 3, 4, 5, 6, 7];
    // 优先非出战角色且不在全队中的纯粹同色；其次同队非当前；其次当前；最后配合万能骰
    const rankedElements = elements
      .filter((e) => (pool.get(e) ?? 0) > 0)
      .sort((a, b) => {
        const countA = pool.get(a) ?? 0;
        const countB = pool.get(b) ?? 0;
        const pureA = countA >= need ? 0 : 1;
        const pureB = countB >= need ? 0 : 1;
        if (pureA !== pureB) return pureA - pureB;
        const score = (el: number) =>
          (el === params.activeElement ? 10 : params.teamElements.has(el) ? 5 : 0) + (pool.get(el) ?? 0) * 0.1;
        return score(a) - score(b);
      });

    for (const el of rankedElements) {
      const avail = pool.get(el) ?? 0;
      const omniAvail = pool.get(DICE_CODE.OMNI) ?? 0;
      if (avail + omniAvail >= need) {
        const useEl = Math.min(avail, need);
        for (let i = 0; i < useEl; i += 1) takeDie(el);
        for (let i = useEl; i < need; i += 1) takeDie(DICE_CODE.OMNI);
        if (chosen.length === need && satisfiesCost(params.requiredCost, chosen) && verifyPoolContains(dice, chosen)) {
          return chosen;
        }
        break;
      }
    }
    return fallback;
  }

  // 2. 先满足精确元素要求
  let voidNeeded = 0;
  for (const req of params.requiredCost) {
    if (req.type === DICE_REQUIREMENT_CODE.ENERGY || req.type === DICE_REQUIREMENT_CODE.LEGEND) continue;
    if (req.type === DICE_REQUIREMENT_CODE.ALIGNED) return fallback;
    if (req.type === DICE_REQUIREMENT_CODE.VOID) {
      voidNeeded += req.count;
      continue;
    }
    for (let i = 0; i < req.count; i += 1) {
      if (!takeDie(req.type) && !takeDie(DICE_CODE.OMNI)) {
        return fallback;
      }
    }
  }

  // 3. 满足无色/任意骰需求：优先淘汰“不在队伍中且数量少的杂色骰” -> “队伍后台元素” -> “出战角色元素” -> “万能骰”
  if (voidNeeded > 0) {
    const candidates: number[] = [];
    for (const [code, cnt] of pool.entries()) {
      for (let i = 0; i < cnt; i += 1) candidates.push(code);
    }
    candidates.sort((a, b) => {
      const priority = (code: number): number => {
        if (code === DICE_CODE.OMNI) return 100;
        if (code === params.activeElement) return 60;
        if (params.teamElements.has(code)) return 30;
        return 0;
      };
      const pa = priority(a);
      const pb = priority(b);
      if (pa !== pb) return pa - pb;
      return (pool.get(a) ?? 0) - (pool.get(b) ?? 0);
    });
    if (candidates.length < voidNeeded) return fallback;
    for (let i = 0; i < voidNeeded; i += 1) {
      if (!takeDie(candidates[i]!)) return fallback;
    }
  }

  if (satisfiesCost(params.requiredCost, chosen) && verifyPoolContains(dice, chosen)) {
    return chosen;
  }
  return fallback;
}
