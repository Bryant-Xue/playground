/**
 * 本地快速规则短路与启发式机器人策略：
 *  - 单一合法选项/无有效重投时零成本本地直接完成，避免无意义的 API 往返
 *  - 作为 LocalBotController 与 DeepSeekBotController 断网/超时/限流/非法响应时的兜底策略
 */
import {
  DICE_CODE,
  type AiDifficulty,
  type AiPersonality,
  type PendingPromptView,
  type PlayerSide,
  type PlayerVisibleState,
} from '@gitcg/shared';
import type { GitcgCatalog } from '../cardCatalog.js';
import type { AiCandidateOption } from './contextBuilder.js';

export interface LocalDecisionResult {
  candidate: AiCandidateOption;
  reason: string;
}

/**
 * 判断是否可以无需调用大模型直接本地决定（确定性操作 / 唯一选择 / 无可作为回合结束）。
 */
export function tryFastLocalDecision(
  candidates: readonly AiCandidateOption[],
  state: PlayerVisibleState,
  prompt: PendingPromptView,
  aiSide: PlayerSide,
  catalog: GitcgCatalog,
): LocalDecisionResult | null {
  if (candidates.length === 0) return null;

  if (candidates.length === 1) {
    const only = candidates[0]!;
    return {
      candidate: only,
      reason: `唯一可行选择：${only.label}`,
    };
  }

  if (prompt.method === 'rerollDice') {
    const self = state.players[aiSide];
    const active = self.characters.find((c) => c.id === self.activeCharacterId);
    const activeEl = active ? catalog.getCharacterView(active.definitionId)?.element ?? 0 : 0;
    const uselessCount = prompt.dice.filter((d) => Number(d) !== DICE_CODE.OMNI && Number(d) !== activeEl).length;
    if (uselessCount === 0) {
      const keepAll = candidates.find((c) => c.meta?.rerollMode === 'keepAll') ?? candidates[0]!;
      return { candidate: keepAll, reason: '当前元素骰已全部契合出战角色，无需重投' };
    }
  }

  return null;
}

/**
 * 启发式打分选出最优合法候选项。
 */
export function pickHeuristicCandidate(params: {
  candidates: readonly AiCandidateOption[];
  state: PlayerVisibleState;
  prompt: PendingPromptView;
  catalog: GitcgCatalog;
  aiSide: PlayerSide;
  personality: AiPersonality;
  difficulty: AiDifficulty;
  rng?: () => number;
}): LocalDecisionResult {
  const { candidates, state, prompt, catalog, aiSide, personality, difficulty } = params;
  const rng = params.rng ?? Math.random;
  if (candidates.length === 0) {
    throw new Error('No legal candidates available for heuristic decision');
  }
  if (candidates.length === 1) {
    return { candidate: candidates[0]!, reason: candidates[0]!.label };
  }

  const oppSide: PlayerSide = aiSide === 0 ? 1 : 0;
  const self = state.players[aiSide];
  const opp = state.players[oppSide];
  const activeSelf = self.characters.find((c) => c.id === self.activeCharacterId);
  const activeOpp = opp.characters.find((c) => c.id === opp.activeCharacterId);
  const selfDiceCount = (self.dice ?? []).length;

  const oppHpById = new Map<number, number>();
  for (const ch of opp.characters) oppHpById.set(ch.id, ch.hp);

  const activeEl = activeSelf ? catalog.getCharacterView(activeSelf.definitionId)?.element ?? 0 : 0;
  const currentOwnedElements = new Set((self.dice ?? []).map((d) => Number(d)));
  const needsActiveDice =
    activeEl > 0 &&
    !(currentOwnedElements.has(activeEl) || currentOwnedElements.has(DICE_CODE.OMNI));

  const scoreCandidate = (cand: AiCandidateOption): number => {
    let score = rng() * (difficulty === 'novice' ? 14 : 2);

    switch (prompt.method) {
      case 'switchHands': {
        if (cand.meta?.mulliganMode === 'replaceHighCost') return 35 + score;
        if (cand.meta?.mulliganMode === 'replaceDuplicates') return 22 + score;
        return 10 + score;
      }

      case 'chooseActive': {
        const ch = self.characters.find((c) => c.id === cand.meta?.candidateCharacterId);
        if (!ch) return score;
        const meta = catalog.getCharacterView(ch.definitionId);
        score += ch.hp * 3 + ch.energy * 12;
        if (ch.energy >= ch.maxEnergy) score += 20;
        if (activeOpp && activeOpp.aura > 0 && meta && meta.element !== activeOpp.aura && meta.element > 0) {
          score += personality === 'reaction' ? 24 : 12;
        }
        if (meta && (self.dice ?? []).some((d) => Number(d) === meta.element)) {
          score += 10;
        }
        return score;
      }

      case 'rerollDice': {
        if (personality === 'aggressive' || personality === 'tempo') {
          if (cand.meta?.rerollMode === 'keepOmniAndActive') return 36 + score;
          if (cand.meta?.rerollMode === 'keepNeeded') return 26 + score;
        } else {
          if (cand.meta?.rerollMode === 'keepNeeded') return 34 + score;
          if (cand.meta?.rerollMode === 'keepOmniAndActive') return 25 + score;
        }
        return 10 + score;
      }

      case 'selectCard': {
        const card = cand.meta?.candidateCardDefId ? catalog.getActionCardView(cand.meta.candidateCardDefId) : undefined;
        const costTotal = (card?.playCost ?? []).reduce((s, c) => s + c.count, 0);
        return (costTotal <= 1 ? 25 : 15) + score;
      }

      case 'action': {
        const act = cand.meta?.validAction;
        if (!act) return score;

        if (act.kind === 'useSkill') {
          let val = 20;
          const sk = act.skillDefinitionId ? catalog.skillName(act.skillDefinitionId) : '';
          if (sk) val += 2;
          for (const prev of act.preview ?? []) {
            if (prev.type === 'damage') {
              const dmg = prev.damage ?? 0;
              val += dmg * (personality === 'aggressive' ? 14 : 11);
              if (prev.reactionType && prev.reactionType > 0) {
                val += personality === 'reaction' ? 34 : 22;
              }
              const targetHp = prev.targetId ? oppHpById.get(prev.targetId) : undefined;
              if (typeof targetHp === 'number' && targetHp > 0 && dmg >= targetHp) {
                val += 140; // 优先完成击倒
              }
            } else if (prev.type === 'heal') {
              val += (prev.heal ?? 0) * (personality === 'defensive' ? 14 : 9);
            } else if (prev.type === 'createEntity') {
              val += personality === 'summon' ? 28 : 16;
            } else if (prev.type === 'applyAura') {
              val += personality === 'reaction' ? 16 : 9;
            }
          }
          // 满充能释放元素爆发额外加分
          const charMeta = activeSelf ? catalog.getCharacterView(activeSelf.definitionId) : undefined;
          const skMeta = charMeta?.skills.find((s) => s.id === act.skillDefinitionId);
          if (skMeta?.skillType === 'burst') val += 28;
          else if (skMeta?.skillType === 'elemental') val += 14;
          return val + score;
        }

        if (act.kind === 'playCard') {
          const card = act.cardDefinitionId ? catalog.getActionCardView(act.cardDefinitionId) : undefined;
          const costTotal = act.requiredCost.reduce((s, c) => s + c.count, 0);
          let val = act.isFast ? 26 : 16;
          if (costTotal === 0) val += 18;
          else if (costTotal === 1) val += 10;
          else if (costTotal >= 3) val -= 4;

          if (card) {
            if (card.type === 'support' && self.supports.length < 4) {
              val += state.roundNumber <= 2 ? 24 : 10;
              if (personality === 'control' || personality === 'tempo') val += 10;
            }
            if (card.type === 'equipment') {
              val += 16;
              if (personality === 'defensive' && card.tags.includes('GCG_TAG_ARTIFACT')) val += 10;
            }
            if (card.tags.includes('GCG_TAG_FOOD')) {
              const damaged = self.characters.some((c) => c.alive && c.hp <= c.maxHp - 3);
              val += damaged ? (personality === 'defensive' ? 28 : 18) : -12;
            }
            if (card.tags.includes('GCG_TAG_LEGEND')) val += 22;
            if (card.tags.includes('GCG_TAG_RESONANCE')) val += 20;
            if (/抽|抓|骰|万能/.test(card.description)) val += 16;
            if (/快速行动/.test(card.description)) val += personality === 'tempo' ? 18 : 10;
          }
          return val + score;
        }

        if (act.kind === 'elementalTuning') {
          // 只有当前缺少出战角色元素骰、手牌较多或没有更优可用技能时才调和
          const canAlreadyCastSkill = candidates.some((c) => c.kind === 'useSkill');
          if (canAlreadyCastSkill && self.handCount <= 3) return -8 + score;
          return needsActiveDice && selfDiceCount >= 2 ? 22 + score : 4 + score;
        }

        if (act.kind === 'switchActive') {
          const target = self.characters.find((c) => c.id === act.characterId);
          if (!target) return -20;
          let val = -6;
          if (activeSelf && activeSelf.hp <= 3 && target.hp >= 6) {
            val += personality === 'defensive' ? 36 : 24;
          }
          if (act.isFast) val += 14;
          const targetMeta = catalog.getCharacterView(target.definitionId);
          if (
            targetMeta &&
            activeOpp &&
            activeOpp.aura > 0 &&
            activeOpp.aura !== targetMeta.element &&
            selfDiceCount >= 4
          ) {
            val += personality === 'reaction' ? 20 : 8;
          }
          if (selfDiceCount <= 2 && !act.isFast) val -= 20;
          return val + score;
        }

        if (act.kind === 'declareEnd') {
          const hasAnyProductive = candidates.some(
            (c) => c.kind === 'useSkill' || c.kind === 'playCard',
          );
          return hasAnyProductive ? -50 + score : 12 + score;
        }

        return score;
      }
    }
  };

  let best = candidates[0]!;
  let bestScore = -Infinity;
  for (const cand of candidates) {
    const sc = scoreCandidate(cand);
    if (sc > bestScore) {
      bestScore = sc;
      best = cand;
    }
  }

  let reason = `本地战术选择：${best.label}`;
  if (best.kind === 'declareEnd') reason = '当前骰子不足以发动更优行动，结束回合争取下回合先手';
  else if (best.kind === 'useSkill') reason = `优先发动技能「${best.label}」推进对局优势`;
  else if (best.kind === 'playCard') reason = `打出「${best.label}」强化当前回合收益`;
  else if (best.kind === 'elementalTuning') reason = `调和手牌补充出战角色所需元素骰`;

  return { candidate: best, reason };
}
