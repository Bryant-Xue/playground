/**
 * AI 上下文构建器（AIContextBuilder）：
 *  - 严格仅消费经 sanitizer 裁剪后的 PlayerVisibleState、PendingPromptView 及脱敏事件日志
 *  - 按实体/卡牌 ID 动态检索精简规则描述，绝不注入全量 629 张卡牌、隐藏手牌、牌库顺序、种子或令牌
 *  - 为所有合法候选行动分配稳定临时编号 actionId (0..N-1) 与完整合法 PlayerActionSubmission
 */
import {
  DICE_REQUIREMENT_CODE,
  resolveElementAsset,
  type AiDifficulty,
  type AiPersonality,
  type DeckSpec,
  type DiceCostItem,
  type GitcgGameEvent,
  type LegalActionView,
  type PendingPromptView,
  type PlayerActionSubmission,
  type PlayerSide,
  type PlayerVisibleState,
  type SanitizedCharacterView,
  type SanitizedPlayerView,
} from '@gitcg/shared';
import type { GitcgCatalog } from '../cardCatalog.js';
import { optimizeActionUsedDice } from './diceOptimizer.js';

export interface AiCandidateOption {
  actionId: number;
  kind: 'switchHands' | 'chooseActive' | 'rerollDice' | 'selectCard' | LegalActionView['kind'];
  label: string;
  /** 发给 DeepSeek 的紧凑摘要 */
  summary: Record<string, unknown>;
  /** 本地预编码的合法执行参数（模型仅选 actionId，不可自造命令） */
  submission: PlayerActionSubmission;
  /** 用于启发性与安全日志的元数据 */
  meta?: {
    validAction?: LegalActionView;
    candidateCharacterId?: number;
    candidateCardDefId?: number;
    rerollMode?: 'keepAll' | 'keepNeeded' | 'keepOmniAndActive';
    mulliganMode?: 'keepAll' | 'replaceHighCost' | 'replaceDuplicates';
  };
}

export interface BuiltAiContext {
  promptId: string;
  stateVersion: number;
  method: PendingPromptView['method'];
  candidates: AiCandidateOption[];
  userPayloadJson: string;
}

const ELEMENT_SHORT_NAMES: Record<number, string> = {
  0: '无',
  1: '冰',
  2: '水',
  3: '火',
  4: '雷',
  5: '风',
  6: '岩',
  7: '草',
  8: '万能',
};

function formatCostText(cost: readonly DiceCostItem[]): string {
  if (!cost || cost.length === 0) return '0费';
  return cost
    .map((c) => {
      if (c.type === DICE_REQUIREMENT_CODE.VOID) return `${c.count}杂`;
      if (c.type === DICE_REQUIREMENT_CODE.ALIGNED) return `${c.count}同色`;
      if (c.type === DICE_REQUIREMENT_CODE.ENERGY) return `${c.count}充能`;
      if (c.type === DICE_REQUIREMENT_CODE.LEGEND) return `${c.count}秘传令`;
      return `${c.count}${ELEMENT_SHORT_NAMES[c.type] ?? resolveElementAsset(c.type).name}`;
    })
    .join('+');
}

function summarizeText(text: string, maxLen = 96): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function summarizeCharacter(ch: SanitizedCharacterView, player: SanitizedPlayerView, catalog: GitcgCatalog) {
  const meta = catalog.getCharacterView(ch.definitionId);
  return {
    id: ch.id,
    name: ch.name,
    element: meta ? ELEMENT_SHORT_NAMES[meta.element] ?? String(meta.element) : '未知',
    isActive: ch.id === player.activeCharacterId,
    alive: ch.alive,
    hp: `${ch.hp}/${ch.maxHp}`,
    energy: `${ch.energy}/${ch.maxEnergy}`,
    aura: ch.aura > 0 ? ELEMENT_SHORT_NAMES[ch.aura] ?? String(ch.aura) : null,
    equipments: ch.equipments.map((e) => ({
      name: e.name,
      vars: e.variables,
    })),
    statuses: ch.statuses.map((s) => ({
      name: s.name,
      vars: s.variables,
    })),
  };
}

function findCharacterNamesByIds(state: PlayerVisibleState, targetIds: readonly number[]): string[] {
  const nameMap = new Map<number, string>();
  for (const p of state.players) {
    for (const c of p.characters) nameMap.set(c.id, `${c.name}(HP:${c.hp})`);
  }
  return targetIds.map((id) => nameMap.get(id) ?? `#${id}`);
}

/**
 * 构建带稳定 actionId 的候选项（严格只从合法集合构建，禁止暴露隐藏状态）。
 */
export function buildAiContext(params: {
  state: PlayerVisibleState;
  prompt: PendingPromptView;
  recentEvents: readonly GitcgGameEvent[];
  catalog: GitcgCatalog;
  aiSide: PlayerSide;
  aiDeckSpec: DeckSpec;
  stageName: string;
  personality: AiPersonality;
  difficulty: AiDifficulty;
}): BuiltAiContext {
  const { state, prompt, recentEvents, catalog, aiSide, aiDeckSpec } = params;
  const oppSide: PlayerSide = aiSide === 0 ? 1 : 0;
  const self = state.players[aiSide];
  const opp = state.players[oppSide];

  const activeChar = self.characters.find((c) => c.id === self.activeCharacterId);
  const activeElement = activeChar ? catalog.getCharacterView(activeChar.definitionId)?.element ?? 0 : 0;
  const teamElements = new Set<number>();
  for (const c of self.characters) {
    if (!c.alive) continue;
    const el = catalog.getCharacterView(c.definitionId)?.element;
    if (el) teamElements.add(el);
  }

  const candidates: AiCandidateOption[] = [];

  switch (prompt.method) {
    case 'switchHands': {
      // 提供若干经过合法校验的战略换牌组合（保留全部 / 置换高费牌(>1费) / 置换重复同名卡）
      const visibleHands = self.hands.filter((h): h is Extract<typeof h, { kind: 'visible' }> => h.kind === 'visible');
      const highCostIds = visibleHands
        .filter((h) => h.cost.reduce((sum, c) => sum + c.count, 0) >= 2)
        .map((h) => h.id);
      const dupIds: number[] = [];
      const seenDef = new Set<number>();
      for (const h of visibleHands) {
        if (seenDef.has(h.definitionId)) dupIds.push(h.id);
        seenDef.add(h.definitionId);
      }

      const presets: Array<{ label: string; ids: number[]; mode: 'keepAll' | 'replaceHighCost' | 'replaceDuplicates' }> = [
        { label: '保留全部起手牌', ids: [], mode: 'keepAll' },
      ];
      if (highCostIds.length > 0) {
        presets.push({
          label: `更换高费起手牌（${highCostIds.length}张）`,
          ids: highCostIds,
          mode: 'replaceHighCost',
        });
      }
      if (dupIds.length > 0 && dupIds.join(',') !== highCostIds.join(',')) {
        presets.push({
          label: `更换重复起手牌（${dupIds.length}张）`,
          ids: dupIds,
          mode: 'replaceDuplicates',
        });
      }

      presets.forEach((p, idx) => {
        candidates.push({
          actionId: idx,
          kind: 'switchHands',
          label: p.label,
          summary: {
            actionId: idx,
            kind: 'switchHands',
            label: p.label,
            replaceCards: p.ids.map((id) => visibleHands.find((h) => h.id === id)?.name ?? `#${id}`),
          },
          submission: { method: 'switchHands', removedHandIds: p.ids },
          meta: { mulliganMode: p.mode },
        });
      });
      break;
    }

    case 'chooseActive': {
      prompt.candidateIds.forEach((cid, idx) => {
        const ch = self.characters.find((c) => c.id === cid);
        const charMeta = ch ? catalog.getCharacterView(ch.definitionId) : undefined;
        candidates.push({
          actionId: idx,
          kind: 'chooseActive',
          label: `选择 ${ch?.name ?? `#${cid}`} 出战`,
          summary: {
            actionId: idx,
            kind: 'chooseActive',
            character: ch?.name ?? `#${cid}`,
            element: charMeta ? ELEMENT_SHORT_NAMES[charMeta.element] : undefined,
            hp: ch ? `${ch.hp}/${ch.maxHp}` : undefined,
            energy: ch ? `${ch.energy}/${ch.maxEnergy}` : undefined,
            skills: charMeta?.skills.map((s) => `${s.name}(${formatCostText(s.playCost)})`),
          },
          submission: { method: 'chooseActive', activeCharacterId: cid },
          meta: { candidateCharacterId: cid },
        });
      });
      break;
    }

    case 'rerollDice': {
      const dice = prompt.dice.map((d) => Number(d));
      const nonTeamOrActive = dice.filter((d) => d !== 8 && d !== activeElement);
      const nonTeamOnly = dice.filter((d) => d !== 8 && !teamElements.has(d));

      const rerollStrategies: Array<{ label: string; toReroll: number[]; mode: 'keepAll' | 'keepNeeded' | 'keepOmniAndActive' }> = [
        { label: '全部保留，不再重投', toReroll: [], mode: 'keepAll' },
      ];
      if (nonTeamOnly.length > 0) {
        rerollStrategies.push({
          label: `重投非全队元素骰（${nonTeamOnly.length}颗）`,
          toReroll: nonTeamOnly,
          mode: 'keepNeeded',
        });
      }
      if (nonTeamOrActive.length > 0 && nonTeamOrActive.length !== nonTeamOnly.length) {
        rerollStrategies.push({
          label: `仅留当前出战角色元素与万能骰，重投其余（${nonTeamOrActive.length}颗）`,
          toReroll: nonTeamOrActive,
          mode: 'keepOmniAndActive',
        });
      }

      rerollStrategies.forEach((st, idx) => {
        candidates.push({
          actionId: idx,
          kind: 'rerollDice',
          label: st.label,
          summary: {
            actionId: idx,
            kind: 'rerollDice',
            label: st.label,
            reroll: st.toReroll.map((d) => ELEMENT_SHORT_NAMES[d] ?? String(d)),
          },
          submission: { method: 'rerollDice', diceToReroll: st.toReroll },
          meta: { rerollMode: st.mode },
        });
      });
      break;
    }

    case 'selectCard': {
      prompt.candidateDefinitionIds.forEach((defId, idx) => {
        const card = catalog.getActionCardView(defId);
        const derived = catalog.getDerivedView(defId);
        const name = card?.name ?? derived?.name ?? catalog.getName(defId);
        const effect = summarizeText(card?.description ?? derived?.description ?? '', 120);
        candidates.push({
          actionId: idx,
          kind: 'selectCard',
          label: `挑选：${name}`,
          summary: {
            actionId: idx,
            kind: 'selectCard',
            name,
            cost: card ? formatCostText(card.playCost) : undefined,
            effect,
          },
          submission: { method: 'selectCard', selectedDefinitionId: defId },
          meta: { candidateCardDefId: defId },
        });
      });
      break;
    }

    case 'action': {
      const validActions = prompt.actions.filter((a) => a.valid);
      validActions.forEach((act, idx) => {
        const usedDice = optimizeActionUsedDice({
          kind: act.kind,
          requiredCost: act.requiredCost,
          autoSelectedDice: act.autoSelectedDice,
          ownedDice: self.dice,
          activeElement,
          teamElements,
        });

        let effectDesc: string | undefined;
        let cardName: string | undefined;
        let skillDesc: string | undefined;

        if (act.kind === 'playCard' && act.cardDefinitionId) {
          const ac = catalog.getActionCardView(act.cardDefinitionId);
          cardName = ac?.name;
          effectDesc = ac ? summarizeText(ac.description, 120) : undefined;
        } else if (act.kind === 'useSkill' && act.skillDefinitionId && activeChar) {
          const chMeta = catalog.getCharacterView(activeChar.definitionId);
          const skMeta = chMeta?.skills.find((s) => s.id === act.skillDefinitionId);
          skillDesc = skMeta ? summarizeText(skMeta.description, 110) : undefined;
        } else if (act.kind === 'elementalTuning' && act.cardDefinitionId) {
          cardName = catalog.getName(act.cardDefinitionId);
        }

        const targetsText = act.targetIds?.length ? findCharacterNamesByIds(state, act.targetIds) : undefined;

        candidates.push({
          actionId: idx,
          kind: act.kind,
          label: act.label,
          summary: {
            actionId: idx,
            kind: act.kind,
            label: act.label,
            isFast: act.isFast,
            cost: formatCostText(act.requiredCost),
            payDice: usedDice.map((d) => ELEMENT_SHORT_NAMES[d] ?? String(d)),
            cardName,
            effect: effectDesc ?? skillDesc,
            targets: targetsText,
            preview: act.preview,
          },
          submission: {
            method: 'action',
            chosenActionIndex: act.index,
            usedDice,
          },
          meta: { validAction: act },
        });
      });
      break;
    }
  }

  // 动态检索己方手牌效果、在场角色可用技能、公开支援/召唤物说明（绝不包含对方隐藏信息）
  const visibleHandsSummary = self.hands.map((h) => {
    if (h.kind !== 'visible') return null;
    const card = catalog.getActionCardView(h.definitionId);
    return {
      name: h.name,
      cost: formatCostText(h.cost),
      type: card?.type,
      effect: card ? summarizeText(card.description, 100) : '',
    };
  }).filter(Boolean);

  const activeSkillsSummary = activeChar
    ? (catalog.getCharacterView(activeChar.definitionId)?.skills ?? []).map((s) => ({
        name: s.name,
        type: s.skillType,
        cost: formatCostText(s.playCost),
        effect: summarizeText(s.description, 100),
      }))
    : [];

  // 牌组构成统计（只统计己方初始牌组，不含洗牌顺序）
  const deckCharNames = aiDeckSpec.characters.map((id) => catalog.characterName(id));

  const payload = {
    stage: params.stageName,
    personality: params.personality,
    difficulty: params.difficulty,
    round: state.roundNumber,
    phase: state.phase,
    promptMethod: prompt.method,
    self: {
      side: aiSide,
      pileCount: self.pileCount,
      declaredEnd: self.declaredEnd,
      legendUsed: self.legendUsed,
      dice: (self.dice ?? []).map((d) => ELEMENT_SHORT_NAMES[d] ?? String(d)),
      characters: self.characters.map((ch) => summarizeCharacter(ch, self, catalog)),
      activeSkills: activeSkillsSummary,
      hands: visibleHandsSummary,
      supports: self.supports.map((s) => ({
        name: s.name,
        vars: s.variables,
        effect: summarizeText(catalog.getActionCardView(s.definitionId)?.description ?? '', 70),
      })),
      summons: self.summons.map((sm) => ({
        name: sm.name,
        vars: sm.variables,
        effect: summarizeText(catalog.getDerivedView(sm.definitionId)?.description ?? '', 70),
      })),
      combatStatuses: self.combatStatuses.map((cs) => ({
        name: cs.name,
        vars: cs.variables,
      })),
      deckCharacters: deckCharNames,
    },
    opponent: {
      handCount: opp.handCount,
      pileCount: opp.pileCount,
      diceCount: opp.diceCount,
      declaredEnd: opp.declaredEnd,
      characters: opp.characters.map((ch) => summarizeCharacter(ch, opp, catalog)),
      supports: opp.supports.map((s) => ({
        name: s.name,
        vars: s.variables,
      })),
      summons: opp.summons.map((sm) => ({
        name: sm.name,
        vars: sm.variables,
      })),
      combatStatuses: opp.combatStatuses.map((cs) => ({
        name: cs.name,
        vars: cs.variables,
      })),
    },
    recentEvents: recentEvents.slice(-10).map((e) => ({
      seq: e.seq,
      type: e.type,
      side: e.side,
      summary: e.summary,
    })),
    candidates: candidates.map((c) => c.summary),
  };

  return {
    promptId: prompt.promptId,
    stateVersion: prompt.stateVersion,
    method: prompt.method,
    candidates,
    userPayloadJson: JSON.stringify(payload),
  };
}
