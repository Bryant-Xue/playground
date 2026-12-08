/**
 * 严格白名单视图与事件裁剪器（防止任何隐藏信息侧信道泄漏）：
 *  - 对方手牌仅输出 { kind: 'hidden', slotIndex }，彻底清除 exposeState 残留的 id/hasUsagePerRound/equipment/tags
 *  - 双方牌库均只输出 pileCount，绝不下发牌库内容或顺序
 *  - 对方骰子仅输出 dice: null, diceCount: number
 *  - Mutation 事件涉及对方手牌/牌库或对方骰子的内容全部按白名单脱敏
 */
import {
  GITCG_GAME_VERSION,
  PROTOCOL_VERSION,
  type GitcgGameEvent,
  type LegalActionKind,
  type LegalActionPreviewItem,
  type LegalActionView,
  type PendingPromptView,
  type PlayerSide,
  type PlayerVisibleState,
  type SanitizedAttachment,
  type SanitizedCharacterView,
  type SanitizedEntityView,
  type SanitizedHandCard,
  type SanitizedPlayerView,
} from '@gitcg/shared';
import type { GitcgCatalog } from './cardCatalog.js';
import {
  ActionValidity,
  PbEntityArea,
  PbHealKind,
  PbPhaseType,
  exposeState,
  type Action,
  type GameState,
  type PbAttachmentState,
  type PbCharacterState,
  type PbEntityState,
  type PbExposedMutation,
  type RpcRequest,
} from './vendor.js';

const PHASE_NAME: Record<number, string> = {
  [PbPhaseType.INIT_HANDS]: 'initHands',
  [PbPhaseType.INIT_ACTIVES]: 'initActives',
  [PbPhaseType.ROLL]: 'roll',
  [PbPhaseType.ACTION]: 'action',
  [PbPhaseType.END]: 'end',
  [PbPhaseType.GAME_END]: 'gameEnd',
};

const VALIDITY_REASON: Record<number, string> = {
  [ActionValidity.VALID]: '',
  [ActionValidity.CONDITION_NOT_MET]: '条件不满足',
  [ActionValidity.NO_TARGET]: '无合法目标',
  [ActionValidity.NO_DICE]: '元素骰不足',
  [ActionValidity.NO_ENERGY]: '充能不足',
  [ActionValidity.DISABLED]: '当前被禁用',
  [ActionValidity.NO_LEGEND]: '本局秘传牌次数已用尽',
};

function sanitizeAttachment(att: PbAttachmentState, catalog: GitcgCatalog): SanitizedAttachment {
  const vars: Record<string, number> = {};
  if (att.variableName && typeof att.variableValue === 'number') {
    vars[att.variableName] = att.variableValue;
  }
  return {
    id: att.id,
    kind: 'entity',
    definitionId: att.definitionId,
    name: catalog.entityName(att.definitionId),
    variables: vars,
  };
}

function sanitizeEntity(e: PbEntityState, catalog: GitcgCatalog): SanitizedEntityView {
  const vars: Record<string, number> = {};
  if (e.variableName && typeof e.variableValue === 'number') {
    vars[e.variableName] = e.variableValue;
  }
  return {
    id: e.id,
    definitionId: e.definitionId,
    name: catalog.entityName(e.definitionId),
    entityType: e.type,
    variables: vars,
    attachments: (e.attachment ?? []).map((a) => sanitizeAttachment(a, catalog)),
  };
}

function sanitizeCharacter(ch: PbCharacterState, rawSkills: { id: number; type: string; cost: { type: number; count: number }[] }[], catalog: GitcgCatalog): SanitizedCharacterView {
  const equipments: SanitizedEntityView[] = [];
  const statuses: SanitizedEntityView[] = [];
  for (const ent of ch.entity ?? []) {
    const view = sanitizeEntity(ent, catalog);
    if (ent.type === 6) equipments.push(view);
    else statuses.push(view);
  }
  return {
    id: ch.id,
    definitionId: ch.definitionId,
    name: catalog.characterName(ch.definitionId),
    hp: ch.health,
    maxHp: ch.maxHealth,
    energy: ch.energy,
    maxEnergy: ch.maxEnergy,
    alive: !ch.defeated,
    aura: ch.aura,
    skills: rawSkills.map((sk) => ({
      definitionId: sk.id,
      name: catalog.skillName(sk.id),
      skillType: sk.type === 'normal' ? 2 : sk.type === 'elemental' ? 3 : sk.type === 'burst' ? 4 : 5,
      cost: sk.cost,
    })),
    equipments,
    statuses,
    attachments: [],
  };
}

export function sanitizeVisibleState(
  viewer: PlayerSide,
  rawState: GameState,
  stateVersion: number,
  pendingPrompt: PendingPromptView | null,
  catalog: GitcgCatalog,
): PlayerVisibleState {
  const exposed = exposeState(viewer, rawState);
  const players = exposed.player.map((p, idx) => {
    const side = idx as PlayerSide;
    const isSelf = side === viewer;
    const rawPlayer = rawState.players[side]!;

    const hands: SanitizedHandCard[] = p.handCard.map((hc, slotIndex) =>
      isSelf
        ? {
            kind: 'visible',
            id: hc.id,
            definitionId: hc.definitionId,
            name: catalog.entityName(hc.definitionId),
            entityType: hc.type,
            cost: (hc.definitionCost ?? []).map((c) => ({ type: c.type, count: c.count })),
          }
        : {
            kind: 'hidden',
            slotIndex,
          },
    );

    const characters: SanitizedCharacterView[] = p.character.map((ch, cIdx) => {
      const def = rawPlayer.characters[cIdx]?.definition;
      const rawSkills: { id: number; type: string; cost: { type: number; count: number }[] }[] = [];
      for (const s of def?.skills ?? []) {
        if (s.skillType === 'normal' || s.skillType === 'elemental' || s.skillType === 'burst' || s.skillType === 'technique') {
          const costMap = 'cost' in s && s.cost instanceof Map ? (s.cost as ReadonlyMap<number, number>) : null;
          const costEntries = costMap ? Array.from(costMap.entries()) : [];
          rawSkills.push({
            id: s.id,
            type: s.skillType,
            cost: costEntries.map(([type, count]) => ({ type: Number(type), count })),
          });
        }
      }
      return sanitizeCharacter(ch, rawSkills, catalog);
    });

    const sanitizedPlayer: SanitizedPlayerView = {
      side,
      activeCharacterId: p.activeCharacterId ?? 0,
      characters,
      hands,
      handCount: p.handCard.length,
      pileCount: p.pileCard.length,
      dice: isSelf ? p.dice.map((d) => Number(d)) : null,
      diceCount: p.dice.length,
      combatStatuses: p.combatStatus.map((e) => sanitizeEntity(e, catalog)),
      summons: p.summon.map((e) => sanitizeEntity(e, catalog)),
      supports: p.support.map((e) => sanitizeEntity(e, catalog)),
      declaredEnd: p.declaredEnd,
      legendUsed: p.legendUsed,
    };
    return sanitizedPlayer;
  }) as [SanitizedPlayerView, SanitizedPlayerView];

  const winner =
    exposed.winner === 0 || exposed.winner === 1 ? (exposed.winner as PlayerSide) : null;

  return {
    protocolVersion: PROTOCOL_VERSION,
    gameVersion: GITCG_GAME_VERSION,
    stateVersion,
    roundNumber: exposed.roundNumber,
    phase: PHASE_NAME[exposed.phase] ?? 'unknown',
    currentTurn: exposed.currentTurn,
    winner,
    viewer,
    players,
    pendingPrompt,
  };
}

function describeAction(act: Action, viewer: PlayerSide, rawState: GameState, catalog: GitcgCatalog): {
  kind: LegalActionKind;
  label: string;
  extra: Partial<LegalActionView>;
} {
  const a = act.action;
  if (!a) return { kind: 'declareEnd', label: '未知操作', extra: {} };
  switch (a.$case) {
    case 'useSkill': {
      const activeChar = rawState.players[viewer]!.characters.find(
        (c) => c.id === rawState.players[viewer]!.activeCharacterId,
      );
      const skName = catalog.skillName(a.value.skillDefinitionId);
      const chName = activeChar ? catalog.characterName(activeChar.definition.id) : '出战角色';
      return {
        kind: 'useSkill',
        label: `${chName} · ${skName}`,
        extra: {
          characterId: activeChar?.id,
          characterDefinitionId: activeChar?.definition.id,
          skillDefinitionId: a.value.skillDefinitionId,
          targetIds: a.value.targetIds,
        },
      };
    }
    case 'playCard': {
      const cardName = catalog.entityName(a.value.cardDefinitionId);
      return {
        kind: 'playCard',
        label: `打出 ${cardName}`,
        extra: {
          cardId: a.value.cardId,
          cardDefinitionId: a.value.cardDefinitionId,
          targetIds: a.value.targetIds,
        },
      };
    }
    case 'switchActive': {
      const chName = catalog.characterName(a.value.characterDefinitionId);
      return {
        kind: 'switchActive',
        label: `切换至 ${chName}`,
        extra: {
          characterId: a.value.characterId,
          characterDefinitionId: a.value.characterDefinitionId,
        },
      };
    }
    case 'elementalTuning': {
      const card = rawState.players[viewer]!.hands.find((h) => h.id === a.value.removedCardId);
      const cardDefId = card?.definition.id ?? 0;
      const cardName = cardDefId ? catalog.entityName(cardDefId) : `手牌#${a.value.removedCardId}`;
      return {
        kind: 'elementalTuning',
        label: `调和 ${cardName}`,
        extra: {
          cardId: a.value.removedCardId,
          cardDefinitionId: cardDefId,
        },
      };
    }
    case 'declareEnd':
      return { kind: 'declareEnd', label: '宣布回合结束', extra: {} };
  }
}

export function sanitizePendingPrompt(
  viewer: PlayerSide,
  promptId: string,
  stateVersion: number,
  req: RpcRequest,
  rawState: GameState,
  catalog: GitcgCatalog,
): PendingPromptView | null {
  const r = req.request;
  if (!r) return null;
  switch (r.$case) {
    case 'switchHands':
      return {
        promptId,
        stateVersion,
        method: 'switchHands',
        handCardIds: rawState.players[viewer]!.hands.map((c) => c.id),
      };
    case 'chooseActive':
      return {
        promptId,
        stateVersion,
        method: 'chooseActive',
        candidateIds: [...r.value.candidateIds],
      };
    case 'rerollDice':
      return {
        promptId,
        stateVersion,
        method: 'rerollDice',
        dice: rawState.players[viewer]!.dice.map((d) => Number(d)),
      };
    case 'selectCard':
      return {
        promptId,
        stateVersion,
        method: 'selectCard',
        candidateDefinitionIds: [...r.value.candidateDefinitionIds],
      };
    case 'action': {
      const actions: LegalActionView[] = r.value.action.map((act, index) => {
        const desc = describeAction(act, viewer, rawState, catalog);
        const reason = VALIDITY_REASON[act.validity] || undefined;
        const preview: LegalActionPreviewItem[] = [];
        for (const p of act.preview ?? []) {
          const m = p.mutation;
          if (!m) continue;
          if (m.$case === 'damage') {
            const isHeal = m.value.healKind !== PbHealKind.NOT_A_HEAL;
            preview.push({
              type: isHeal ? 'heal' : 'damage',
              targetId: m.value.targetId,
              damage: isHeal ? undefined : m.value.value,
              heal: isHeal ? m.value.value : undefined,
              damageType: m.value.damageType,
              reactionType: m.value.reactionType,
            });
          } else if (m.$case === 'applyAura') {
            preview.push({
              type: 'applyAura',
              targetId: m.value.targetId,
              elementType: m.value.elementType,
              reactionType: m.value.reactionType,
            });
          } else if (m.$case === 'switchActive') {
            preview.push({ type: 'switchActive', targetId: m.value.characterId });
          } else if (m.$case === 'createEntity') {
            preview.push({ type: 'createEntity' });
          }
        }
        return {
          index,
          kind: desc.kind,
          label: reason ? `${desc.label}（${reason}）` : desc.label,
          valid: act.validity === ActionValidity.VALID,
          validityCode: act.validity,
          validityReason: reason,
          isFast: act.isFast,
          requiredCost: (act.requiredCost ?? []).map((c) => ({ type: c.type, count: c.count })),
          autoSelectedDice: (act.autoSelectedDice ?? []).map((d) => Number(d)),
          preview: preview.length > 0 ? preview : undefined,
          ...desc.extra,
        };
      });
      return {
        promptId,
        stateVersion,
        method: 'action',
        actions,
      };
    }
  }
}

function isHiddenZone(area: number): boolean {
  return area === PbEntityArea.HAND || area === PbEntityArea.PILE;
}

/**
 * 将引擎内部 ExposedMutation 按玩家视角严格脱敏为结构化游戏事件。
 * 绝不在对方隐藏区域（手牌 / 牌库）或对方骰子事件中暴露实体 ID 或数值。
 */
export function sanitizeMutationForViewer(
  viewer: PlayerSide,
  mut: PbExposedMutation,
  rawState: GameState,
  seq: number,
  stateVersion: number,
  catalog: GitcgCatalog,
): GitcgGameEvent | null {
  const m = mut.mutation;
  if (!m) return null;

  const hiddenEntityIds = new Set<number>();
  const opp = (viewer === 0 ? 1 : 0) as PlayerSide;
  for (const h of rawState.players[opp]!.hands) hiddenEntityIds.add(h.id);
  for (const p of rawState.players[0]!.pile) hiddenEntityIds.add(p.id);
  for (const p of rawState.players[1]!.pile) hiddenEntityIds.add(p.id);

  switch (m.$case) {
    case 'changePhase':
      return {
        seq,
        stateVersion,
        type: 'phase_changed',
        summary: `进入阶段：${PHASE_NAME[m.value.newPhase] ?? m.value.newPhase}`,
        data: { phase: PHASE_NAME[m.value.newPhase] ?? 'unknown' },
      };
    case 'stepRound':
      return {
        seq,
        stateVersion,
        type: 'round_started',
        summary: '开始新回合',
        data: {},
      };
    case 'switchTurn':
      return {
        seq,
        stateVersion,
        type: 'turn_switched',
        summary: '切换行动权',
        data: {},
      };
    case 'setWinner':
      return {
        seq,
        stateVersion,
        type: 'game_ended',
        side: m.value.winner === 0 || m.value.winner === 1 ? (m.value.winner as PlayerSide) : undefined,
        summary: m.value.winner === 0 || m.value.winner === 1 ? `玩家 ${m.value.winner + 1} 获胜` : '平局',
        data: { winner: m.value.winner ?? null },
      };
    case 'switchActive':
      return {
        seq,
        stateVersion,
        type: 'active_switched',
        side: m.value.who as PlayerSide,
        summary: `P${m.value.who + 1} 切换出战角色为 ${catalog.characterName(m.value.characterDefinitionId)}`,
        data: {
          characterId: m.value.characterId,
          characterDefinitionId: m.value.characterDefinitionId,
          fromAction: m.value.fromAction,
        },
      };
    case 'skillUsed':
      return {
        seq,
        stateVersion,
        type: 'skill_used',
        side: m.value.who as PlayerSide,
        summary: `P${m.value.who + 1} 发动技能：${catalog.skillName(m.value.skillDefinitionId)}`,
        data: {
          callerId: m.value.callerId,
          callerDefinitionId: m.value.callerDefinitionId,
          skillDefinitionId: m.value.skillDefinitionId,
          skillType: m.value.skillType,
        },
      };
    case 'damage': {
      const isHeal = m.value.healKind !== PbHealKind.NOT_A_HEAL;
      return {
        seq,
        stateVersion,
        type: isHeal ? 'heal' : 'damage',
        summary: isHeal
          ? `${catalog.characterName(m.value.targetDefinitionId)} 恢复 ${m.value.value} 点生命`
          : `${catalog.characterName(m.value.targetDefinitionId)} 受到 ${m.value.value} 点伤害`,
        data: {
          damageType: m.value.damageType,
          value: m.value.value,
          targetId: m.value.targetId,
          targetDefinitionId: m.value.targetDefinitionId,
          sourceId: m.value.sourceId,
          sourceDefinitionId: m.value.sourceDefinitionId,
          reactionType: m.value.reactionType,
          causeDefeated: m.value.causeDefeated,
          oldAura: m.value.oldAura,
          newAura: m.value.newAura,
          oldHealth: m.value.oldHealth,
          newHealth: m.value.newHealth,
          healKind: m.value.healKind,
        },
      };
    }
    case 'applyAura':
      return {
        seq,
        stateVersion,
        type: 'aura_applied',
        summary: `${catalog.characterName(m.value.targetDefinitionId)} 元素附着变化`,
        data: {
          targetId: m.value.targetId,
          targetDefinitionId: m.value.targetDefinitionId,
          elementType: m.value.elementType,
          reactionType: m.value.reactionType,
          oldAura: m.value.oldAura,
          newAura: m.value.newAura,
        },
      };
    case 'resetDice': {
      const isSelf = m.value.who === viewer;
      return {
        seq,
        stateVersion,
        type: 'dice_updated',
        side: m.value.who as PlayerSide,
        summary: `P${m.value.who + 1} 元素骰更新（${m.value.dice.length} 颗）`,
        data: {
          diceCount: m.value.dice.length,
          dice: isSelf ? m.value.dice.map((d) => Number(d)) : null,
          reason: m.value.reason,
        },
      };
    }
    case 'switchHandsDone':
      return {
        seq,
        stateVersion,
        type: 'hands_switched',
        side: m.value.who as PlayerSide,
        summary: `P${m.value.who + 1} 完成起始换牌（更换 ${m.value.count} 张）`,
        data: { count: m.value.count },
      };
    case 'createEntity': {
      const isHidden = isHiddenZone(m.value.where) && (m.value.who !== viewer || m.value.where === PbEntityArea.PILE);
      if (isHidden) {
        return {
          seq,
          stateVersion,
          type: 'entity_created',
          side: m.value.who as PlayerSide,
          summary: `P${m.value.who + 1} 获得卡牌`,
          data: { where: m.value.where, hidden: true },
        };
      }
      return {
        seq,
        stateVersion,
        type: 'entity_created',
        side: m.value.who as PlayerSide,
        summary: m.value.entity ? `生成 ${catalog.entityName(m.value.entity.definitionId)}` : '生成实体',
        data: {
          where: m.value.where,
          definitionId: m.value.entity?.definitionId ?? 0,
        },
      };
    }
    case 'moveEntity': {
      const involvesHidden =
        (isHiddenZone(m.value.fromWhere) && (m.value.fromWho !== viewer || m.value.fromWhere === PbEntityArea.PILE)) ||
        (isHiddenZone(m.value.toWhere) && (m.value.toWho !== viewer || m.value.toWhere === PbEntityArea.PILE));
      if (involvesHidden) {
        return {
          seq,
          stateVersion,
          type: m.value.toWhere === PbEntityArea.HAND ? 'entity_created' : 'card_played',
          side: m.value.toWho as PlayerSide,
          summary: m.value.toWhere === PbEntityArea.HAND ? `P${m.value.toWho + 1} 抽牌` : `P${m.value.fromWho + 1} 移动隐藏卡牌`,
          data: { fromWhere: m.value.fromWhere, toWhere: m.value.toWhere, reason: m.value.reason, hidden: true },
        };
      }
      return {
        seq,
        stateVersion,
        type: 'card_played',
        side: m.value.toWho as PlayerSide,
        summary: m.value.entity ? `P${m.value.fromWho + 1} 移动 ${catalog.entityName(m.value.entity.definitionId)}` : '移动卡牌',
        data: {
          fromWhere: m.value.fromWhere,
          toWhere: m.value.toWhere,
          definitionId: m.value.entity?.definitionId ?? 0,
          reason: m.value.reason,
        },
      };
    }
    case 'removeEntity': {
      const isHidden = isHiddenZone(m.value.where) && (m.value.who !== viewer || m.value.where === PbEntityArea.PILE);
      // 打出的事件牌（reason=1）或调和（reason=2）对全场是公开信息；其余手牌溢出/弃牌/暗置移动保持隐藏或按规则公开
      const isPublicCardReveal = m.value.where === PbEntityArea.HAND && (m.value.reason === 1 || m.value.reason === 2);
      if (isHidden && !isPublicCardReveal) {
        return {
          seq,
          stateVersion,
          type: 'entity_removed',
          side: m.value.who as PlayerSide,
          summary: `P${m.value.who + 1} 移除了隐藏区卡牌`,
          data: { where: m.value.where, reason: m.value.reason, hidden: true },
        };
      }
      return {
        seq,
        stateVersion,
        type: m.value.reason === 1 ? 'card_played' : 'entity_removed',
        side: m.value.who as PlayerSide,
        summary: m.value.entity
          ? `P${m.value.who + 1} ${m.value.reason === 1 ? '打出' : '移除'} ${catalog.entityName(m.value.entity.definitionId)}`
          : '移除实体',
        data: {
          where: m.value.where,
          reason: m.value.reason,
          definitionId: m.value.entity?.definitionId ?? 0,
        },
      };
    }
    case 'modifyEntityVar': {
      if (hiddenEntityIds.has(m.value.entityId)) return null;
      return {
        seq,
        stateVersion,
        type: 'var_modified',
        summary: `${catalog.entityName(m.value.entityDefinitionId)} ${m.value.variableName} -> ${m.value.variableValue}`,
        data: {
          entityId: m.value.entityId,
          entityDefinitionId: m.value.entityDefinitionId,
          variableName: m.value.variableName,
          variableValue: m.value.variableValue,
        },
      };
    }
    default:
      return null;
  }
}
