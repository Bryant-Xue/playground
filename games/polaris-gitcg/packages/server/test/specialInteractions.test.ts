import { afterEach, describe, expect, it } from 'vitest';
import { PRESET_DECKS, type PendingPromptView, type PlayerSide } from '@gitcg/shared';
import { GitcgMatchSession } from '../src/engineAdapter.js';

const sessions: GitcgMatchSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.destroy();
});

async function advanceOpeningPrompts(s: GitcgMatchSession): Promise<void> {
  const [sw0, sw1] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
  if (sw0?.method === 'switchHands') {
    expect(s.submitAction(0, { promptId: sw0.promptId, submission: { method: 'switchHands', removedHandIds: [] } }).ok).toBe(true);
  }
  if (sw1?.method === 'switchHands') {
    expect(s.submitAction(1, { promptId: sw1.promptId, submission: { method: 'switchHands', removedHandIds: [] } }).ok).toBe(true);
  }

  const [ac0, ac1] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
  if (ac0?.method === 'chooseActive') {
    expect(s.submitAction(0, { promptId: ac0.promptId, submission: { method: 'chooseActive', activeCharacterId: ac0.candidateIds[0]! } }).ok).toBe(true);
  }
  if (ac1?.method === 'chooseActive') {
    expect(s.submitAction(1, { promptId: ac1.promptId, submission: { method: 'chooseActive', activeCharacterId: ac1.candidateIds[0]! } }).ok).toBe(true);
  }

  const [rr0, rr1] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
  if (rr0?.method === 'rerollDice') {
    expect(s.submitAction(0, { promptId: rr0.promptId, submission: { method: 'rerollDice', diceToReroll: [] } }).ok).toBe(true);
  }
  if (rr1?.method === 'rerollDice') {
    expect(s.submitAction(1, { promptId: rr1.promptId, submission: { method: 'rerollDice', diceToReroll: [] } }).ok).toBe(true);
  }
}

async function waitActionPrompt(s: GitcgMatchSession, side: PlayerSide): Promise<Extract<PendingPromptView, { method: 'action' }>> {
  const p = await s.waitForPrompt(side);
  if (!p || p.method !== 'action') throw new Error(`Expected action prompt, got ${p?.method}`);
  return p;
}

describe('特殊卡牌交互测试（区分适配器逻辑校验与上游规则行为验证）', () => {
  it('[适配器校验] 手动选骰消耗、非法骰子拒绝及元素调和规则拦截不改变状态', async () => {
    // 关闭 alwaysOmni，使用真实投掷的元素骰
    const s = GitcgMatchSession.create({
      matchId: 'manual-dice-tuning',
      decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck],
      seed: 4242,
      noShuffle: true,
    });
    sessions.push(s);
    await advanceOpeningPrompts(s);

    const p0 = await waitActionPrompt(s, 0);
    const vBefore = s.getStateVersion();

    // 找到一个需要骰子支出的合法操作（优先技能，其次出牌）
    const paidAct = p0.actions.find((a) => a.valid && a.requiredCost.length > 0 && a.autoSelectedDice.length > 0);
    expect(paidAct).toBeDefined();

    // 1. 提交不存在的骰子代码 [99] -> 被适配器拒绝，stateVersion 不变
    const badDie = s.submitAction(0, {
      promptId: p0.promptId,
      submission: { method: 'action', chosenActionIndex: paidAct!.index, usedDice: [99] },
    });
    expect(badDie.ok).toBe(false);
    expect(s.getStateVersion()).toBe(vBefore);

    // 2. 若需 >1 颗骰子，只交 1 颗也会在送入引擎前被拒绝
    if (paidAct!.autoSelectedDice.length > 1) {
      const shortDice = s.submitAction(0, {
        promptId: p0.promptId,
        submission: {
          method: 'action',
          chosenActionIndex: paidAct!.index,
          usedDice: [paidAct!.autoSelectedDice[0]!],
        },
      });
      expect(shortDice.ok).toBe(false);
      expect(s.getStateVersion()).toBe(vBefore);
    }

    // 3. 若存在合法调和行动，禁止使用万能骰(8)作为调和消耗，传合法非万能骰成功调和
    const tuneAct = p0.actions.find((a) => a.valid && a.kind === 'elementalTuning');
    if (tuneAct) {
      const badTune = s.submitAction(0, {
        promptId: p0.promptId,
        submission: { method: 'action', chosenActionIndex: tuneAct.index, usedDice: [8] },
      });
      expect(badTune.ok).toBe(false);
    }

    // 4. 提交合法手动选骰（与 autoSelectedDice 一致但作为显式手动数组）成功执行
    const okRes = s.submitAction(0, {
      promptId: p0.promptId,
      submission: {
        method: 'action',
        chosenActionIndex: paidAct!.index,
        usedDice: [...paidAct!.autoSelectedDice],
      },
    });
    expect(okRes.ok).toBe(true);
  });

  it('[适配器+上游联动] selectCard 挑选交互（千织 E 技能挑选人形召唤物 + 非法选项拒绝）', async () => {
    const chioriDeck = {
      characters: [1609, 1103, 1201], // 千织 1609 在 0 号位
      cards: PRESET_DECKS[0]!.deck.cards,
    };
    const s = GitcgMatchSession.create({
      matchId: 'chiori-select',
      decks: [chioriDeck, PRESET_DECKS[1]!.deck],
      seed: 9001,
      alwaysOmni: [true, true],
      noShuffle: true,
    });
    sessions.push(s);
    await advanceOpeningPrompts(s);

    const actPrompt = await waitActionPrompt(s, 0);
    const chioriSkill = actPrompt.actions.find((a) => a.valid && a.kind === 'useSkill' && a.skillDefinitionId === 16092);
    expect(chioriSkill).toBeDefined();

    expect(
      s.submitAction(0, {
        promptId: actPrompt.promptId,
        submission: { method: 'action', chosenActionIndex: chioriSkill!.index, usedDice: chioriSkill!.autoSelectedDice },
      }).ok,
    ).toBe(true);

    const selPrompt = await s.waitForPrompt(0);
    expect(selPrompt?.method).toBe('selectCard');
    if (!selPrompt || selPrompt.method !== 'selectCard') return;
    expect(selPrompt.candidateDefinitionIds.length).toBe(3);

    // 适配器拦截不在候选中的非法选择且不推进状态
    const vBefore = s.getStateVersion();
    const badSel = s.submitAction(0, {
      promptId: selPrompt.promptId,
      submission: { method: 'selectCard', selectedDefinitionId: 999999 },
    });
    expect(badSel.ok).toBe(false);
    expect(s.getStateVersion()).toBe(vBefore);

    // 选择第 1 项候选人形并等待下一回合方操作确认召唤物落地
    expect(
      s.submitAction(0, {
        promptId: selPrompt.promptId,
        submission: { method: 'selectCard', selectedDefinitionId: selPrompt.candidateDefinitionIds[0]! },
      }).ok,
    ).toBe(true);

    await waitActionPrompt(s, 1);
    const p0Summons = s.getVisibleState(0).players[0].summons;
    expect(p0Summons).toHaveLength(1);
    expect(p0Summons[0]!.definitionId).toBe(selPrompt.candidateDefinitionIds[0]);
  });

  it('[上游规则+目标选择] 定向食物目标选择 + 秘传牌「沙中遗事」selectCard 与整局限 1 次规则', async () => {
    const cards = PRESET_DECKS[0]!.deck.cards.slice(0, 26);
    const specialDeck = {
      characters: [1301, 1103, 1201],
      cards: [330012, 333001, 333001, 213011, ...cards], // 沙中遗事（秘传起手必在手）+ 绝云锅巴（料理）+ 天赋
    };
    const s = GitcgMatchSession.create({
      matchId: 'legend-and-food',
      decks: [specialDeck, PRESET_DECKS[1]!.deck],
      seed: 7777,
      alwaysOmni: [true, true],
      noShuffle: true,
    });
    sessions.push(s);
    await advanceOpeningPrompts(s);

    const p0Act = await waitActionPrompt(s, 0);

    // 验证「绝云锅巴 333001」作为定向行动牌包含己方 3 名角色可选目标
    const foodActs = p0Act.actions.filter((a) => a.valid && a.kind === 'playCard' && a.cardDefinitionId === 333001);
    expect(foodActs.length).toBeGreaterThanOrEqual(1);
    const p0Chars = s.getVisibleState(0).players[0].characters;
    const foodForKaeya = foodActs.find((a) => a.targetIds?.includes(p0Chars[1]!.id));
    expect(foodForKaeya).toBeDefined();

    // 打出秘传牌「沙中遗事」330012（快速/标准均触发 selectCard 挑选二选一）
    const legendAct = p0Act.actions.find((a) => a.valid && a.kind === 'playCard' && a.cardDefinitionId === 330012);
    expect(legendAct).toBeDefined();
    expect(
      s.submitAction(0, {
        promptId: p0Act.promptId,
        submission: { method: 'action', chosenActionIndex: legendAct!.index, usedDice: legendAct!.autoSelectedDice },
      }).ok,
    ).toBe(true);

    const selPrompt = await s.waitForPrompt(0);
    expect(selPrompt?.method).toBe('selectCard');
    if (!selPrompt || selPrompt.method !== 'selectCard') return;
    expect(selPrompt.candidateDefinitionIds.length).toBe(2);

    // 选择第 2 项（全手牌回底重抓+1）
    expect(
      s.submitAction(0, {
        promptId: selPrompt.promptId,
        submission: { method: 'selectCard', selectedDefinitionId: selPrompt.candidateDefinitionIds[1]! },
      }).ok,
    ).toBe(true);

    const nextAct = await waitActionPrompt(s, 0);
    const st = s.getVisibleState(0);
    expect(st.players[0].legendUsed).toBe(true);
    expect(nextAct.actions.length).toBeGreaterThan(0);
  });
});
