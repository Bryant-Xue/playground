import { afterEach, describe, expect, it } from 'vitest';
import { PRESET_DECKS, type LegalActionView, type PlayerSide } from '@gitcg/shared';
import { GitcgMatchSession } from '../src/engineAdapter.js';

const sessions: GitcgMatchSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.destroy();
});

const CARDS = PRESET_DECKS[0]!.deck.cards;

/** 构造开启 alwaysOmni 的反应测试对局，并推进至首回合行动阶段 */
async function setupReactionDuel(
  p0Chars: [number, number, number],
  p1Chars: [number, number, number],
  seed = 1001,
): Promise<GitcgMatchSession> {
  const s = GitcgMatchSession.create({
    matchId: `rx-${Date.now()}-${Math.random()}`,
    decks: [
      { characters: p0Chars, cards: CARDS },
      { characters: p1Chars, cards: CARDS },
    ],
    seed,
    alwaysOmni: [true, true],
    noShuffle: true,
  });
  sessions.push(s);

  // 1. 双方并行起始换牌（不换）
  const [p0Sw, p1Sw] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
  if (p0Sw?.method === 'switchHands') {
    expect(s.submitAction(0, { promptId: p0Sw.promptId, submission: { method: 'switchHands', removedHandIds: [] } }).ok).toBe(true);
  }
  if (p1Sw?.method === 'switchHands') {
    expect(s.submitAction(1, { promptId: p1Sw.promptId, submission: { method: 'switchHands', removedHandIds: [] } }).ok).toBe(true);
  }

  // 2. 双方并行选择首位出战角色（默认选 0 号位）
  const [p0Ac, p1Ac] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
  if (p0Ac?.method === 'chooseActive') {
    expect(
      s.submitAction(0, {
        promptId: p0Ac.promptId,
        submission: { method: 'chooseActive', activeCharacterId: p0Ac.candidateIds[0]! },
      }).ok,
    ).toBe(true);
  }
  if (p1Ac?.method === 'chooseActive') {
    expect(
      s.submitAction(1, {
        promptId: p1Ac.promptId,
        submission: { method: 'chooseActive', activeCharacterId: p1Ac.candidateIds[0]! },
      }).ok,
    ).toBe(true);
  }

  // 3. 双方并行重投阶段（不重投）
  const [p0Rr, p1Rr] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
  if (p0Rr?.method === 'rerollDice') {
    expect(s.submitAction(0, { promptId: p0Rr.promptId, submission: { method: 'rerollDice', diceToReroll: [] } }).ok).toBe(true);
  }
  if (p1Rr?.method === 'rerollDice') {
    expect(s.submitAction(1, { promptId: p1Rr.promptId, submission: { method: 'rerollDice', diceToReroll: [] } }).ok).toBe(true);
  }

  return s;
}

async function actUntilPrompt(s: GitcgMatchSession, side: PlayerSide, picker: (acts: LegalActionView[]) => LegalActionView) {
  const prompt = await s.waitForPrompt(side);
  if (!prompt || prompt.method !== 'action') {
    throw new Error(`Expected action prompt for side ${side}, got ${prompt?.method}`);
  }
  const chosen = picker(prompt.actions.filter((a) => a.valid));
  const res = s.submitAction(side, {
    promptId: prompt.promptId,
    submission: {
      method: 'action',
      chosenActionIndex: chosen.index,
      usedDice: chosen.autoSelectedDice,
    },
  });
  expect(res.ok).toBe(true);
}

async function useSkill(s: GitcgMatchSession, side: PlayerSide, skillDefinitionId: number) {
  await actUntilPrompt(s, side, (acts) => {
    const found = acts.find((a) => a.kind === 'useSkill' && a.skillDefinitionId === skillDefinitionId);
    if (!found) throw new Error(`Skill ${skillDefinitionId} not available among ${acts.map((a) => `${a.kind}:${a.skillDefinitionId}`)}`);
    return found;
  });
}

async function switchToChar(s: GitcgMatchSession, side: PlayerSide, charDefId: number) {
  await actUntilPrompt(s, side, (acts) => {
    const found = acts.find((a) => a.kind === 'switchActive' && a.characterDefinitionId === charDefId);
    if (!found) throw new Error(`Switch to ${charDefId} not available`);
    return found;
  });
}

async function declareEnd(s: GitcgMatchSession, side: PlayerSide) {
  await actUntilPrompt(s, side, (acts) => {
    const found = acts.find((a) => a.kind === 'declareEnd');
    if (!found) throw new Error('declareEnd not available');
    return found;
  });
}

describe('七圣召唤全 11 种基础元素反应与状态触发器测试 (v7.1.0)', () => {
  it('1. 蒸发（水 + 火，伤害 +2）', async () => {
    // 芭芭拉 1201(12011 水1) + 迪卢克 1301(13012 火3 -> 蒸发总共5) vs 芭芭拉 1201(12HP)
    const s = await setupReactionDuel([1201, 1301, 1103], [1201, 1101, 1401]);
    await useSkill(s, 0, 12011); // -1 HP + 水附着 (11HP)
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1301);
    await useSkill(s, 0, 13012); // -3 -2(蒸发) = -5 HP (剩余 6HP)
    await s.waitForPrompt(0);
    const target = s.getVisibleState(0).players[1].characters[0]!;
    expect(target.hp).toBe(6);
    expect(target.aura).toBe(0);
  });

  it('2. 融化（冰 + 火，伤害 +2）', async () => {
    // 凯亚 1103(11032 冰3) + 迪卢克 1301(13012 火3 -> 融化总共5) vs 甘雨 1101(12HP)
    const s = await setupReactionDuel([1103, 1301, 1201], [1101, 1401, 1202]);
    await useSkill(s, 0, 11032); // -3 HP + 冰附着 (9HP)
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1301);
    await useSkill(s, 0, 13012); // -3 -2(融化) = -5 HP (剩余 4HP)
    await s.waitForPrompt(0);
    const target = s.getVisibleState(0).players[1].characters[0]!;
    expect(target.hp).toBe(4);
    expect(target.aura).toBe(0);
  });

  it('3. 超载（火 + 雷，伤害 +2 并强制切换下一名角色）', async () => {
    // 迪卢克 1301(13012 火3) + 菲谢尔 1401(14012 雷1 -> 超载总共3，且对手出战切到1号位)
    const s = await setupReactionDuel([1301, 1401, 1201], [1101, 1202, 1601]);
    await useSkill(s, 0, 13012); // -3 HP + 火附着 (甘雨 9HP)
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1401);
    await useSkill(s, 0, 14012); // 1+2=3 伤害(甘雨 6HP)，且强制切走甘雨
    await s.waitForPrompt(0);
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(6);
    expect(p1.activeCharacterId).not.toBe(p1.characters[0]!.id);
  });

  it('4. 感电（水 + 雷，伤害 +1 并对所有敌方后台造成 1 点穿透伤害）', async () => {
    const s = await setupReactionDuel([1201, 1401, 1103], [1101, 1202, 1601]);
    await useSkill(s, 0, 12011); // 水1 -> 甘雨 11HP
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1401);
    await useSkill(s, 0, 14012); // 雷1 + 感电1 = 2 -> 甘雨 9HP；后台2人各 -1 穿透
    await s.waitForPrompt(0);
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(9);
    expect(p1.characters[1]!.hp).toBe(9);
    expect(p1.characters[2]!.hp).toBe(9);
  });

  it('5. 超导（冰 + 雷，伤害 +1 并对所有敌方后台造成 1 点穿透伤害）', async () => {
    const s = await setupReactionDuel([1103, 1401, 1201], [1101, 1202, 1601]);
    await useSkill(s, 0, 11032); // 冰3 -> 甘雨 9HP
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1401);
    await useSkill(s, 0, 14012); // 雷1 + 超导1 = 2 -> 甘雨 7HP；后台2人各 -1 穿透
    await s.waitForPrompt(0);
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(7);
    expect(p1.characters[1]!.hp).toBe(9);
    expect(p1.characters[2]!.hp).toBe(9);
  });

  it('6. 冻结（冰 + 水，伤害 +1 并赋予目标「冻结」状态禁用技能）', async () => {
    const s = await setupReactionDuel([1103, 1201, 1301], [1101, 1202, 1601]);
    await useSkill(s, 0, 11032); // 冰3 -> 甘雨 9HP
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1201);
    await useSkill(s, 0, 12011); // 水1 + 冻结1 = 2 -> 甘雨 7HP
    await s.waitForPrompt(0);
    const target = s.getVisibleState(0).players[1].characters[0]!;
    expect(target.hp).toBe(7);
    expect(target.statuses.some((st) => st.name.includes('冻结'))).toBe(true);
  });

  it('7. 扩散（风 + 火，对所有敌方后台角色造成 1 点对应元素伤害并附着）', async () => {
    const s = await setupReactionDuel([1301, 1501, 1201], [1101, 1202, 1601]);
    await useSkill(s, 0, 13012); // 火3 -> 甘雨 9HP
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1501);
    await useSkill(s, 0, 15012); // 砂糖 E: 3风伤(甘雨6HP) + 火扩散对后台2人各1点伤害（行秋10->9, 凝光10->9）且扩散后挂火
    await s.waitForPrompt(0);
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(6);
    expect(p1.characters[1]!.hp).toBe(9);
    expect(p1.characters[2]!.hp).toBe(9);
    expect(p1.characters[1]!.aura).toBe(3); // Pyro aura
  });

  it('8. 结晶（岩 + 火，伤害 +1 并生成「结晶」出战护盾）', async () => {
    const s = await setupReactionDuel([1301, 1601, 1201], [1101, 1202, 1401]);
    await useSkill(s, 0, 13012); // 火3 -> 甘雨 9HP
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1601);
    await useSkill(s, 0, 16012); // 凝光 E: 2岩伤 + 结晶1 = 3 -> 甘雨 6HP，且我方出战状态生成结晶护盾（+璇玑屏）
    await s.waitForPrompt(0);
    const p0 = s.getVisibleState(0).players[0];
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(6);
    expect(p0.combatStatuses.some((cs) => cs.name.includes('结晶'))).toBe(true);
  });

  it('9. 燃烧（草 + 火，伤害 +1 并召唤「燃烧烈焰」）', async () => {
    const s = await setupReactionDuel([1701, 1301, 1201], [1101, 1202, 1401]);
    await useSkill(s, 0, 17012); // 柯莱 E: 3草伤 -> 甘雨 9HP + 草附着
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1301);
    await useSkill(s, 0, 13012); // 迪卢克 E: 3火伤 + 燃烧1 = 4 -> 甘雨 5HP + 召唤燃烧烈焰
    await s.waitForPrompt(0);
    const p0 = s.getVisibleState(0).players[0];
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(5);
    expect(p0.summons.some((sm) => sm.name.includes('燃烧烈焰'))).toBe(true);
  });

  it('10. 绽放（草 + 水，伤害 +1 并生成「草原核」）', async () => {
    const s = await setupReactionDuel([1701, 1201, 1301], [1101, 1202, 1401]);
    await useSkill(s, 0, 17012); // 柯莱 E: 3草伤 -> 甘雨 9HP + 草附着
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1201);
    await useSkill(s, 0, 12011); // 芭芭拉 A: 1水伤 + 绽放1 = 2 -> 甘雨 7HP + 草原核
    await s.waitForPrompt(0);
    const p0 = s.getVisibleState(0).players[0];
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(7);
    expect(p0.combatStatuses.some((cs) => cs.name.includes('草原核'))).toBe(true);
  });

  it('11. 原激化（草 + 雷，伤害 +1 并生成「激化领域」）', async () => {
    const s = await setupReactionDuel([1701, 1401, 1201], [1101, 1202, 1301]);
    await useSkill(s, 0, 17012); // 柯莱 E: 3草伤 -> 甘雨 9HP + 草附着
    await declareEnd(s, 1);
    await switchToChar(s, 0, 1401);
    await useSkill(s, 0, 14012); // 菲谢尔 E: 1雷伤 + 原激化1 = 2 -> 甘雨 7HP + 激化领域
    await s.waitForPrompt(0);
    const p0 = s.getVisibleState(0).players[0];
    const p1 = s.getVisibleState(0).players[1];
    expect(p1.characters[0]!.hp).toBe(7);
    expect(p0.combatStatuses.some((cs) => cs.name.includes('激化领域'))).toBe(true);
  });

  it('复杂触发与状态叠加：护盾减伤 + 召唤物回合结束结算', async () => {
    // 菲谢尔释放奥兹（召唤物回合结束造成1雷伤）；甘雨释放冰莲（生成2层护盾减伤）
    const s = await setupReactionDuel([1401, 1103, 1201], [1101, 1202, 1301]);
    await useSkill(s, 0, 14012); // P0 菲谢尔 E：甘雨 12->11HP，召唤奥兹
    await useSkill(s, 1, 11012); // P1 甘雨 E：菲谢尔 10->9HP，甘雨获得冰莲（1点护盾*2次）
    await declareEnd(s, 0);
    await declareEnd(s, 1); // 双方结束，进入第 2 回合（此时奥兹在回合结束阶段打甘雨 1 雷伤，被冰莲护盾抵消 1 点！）

    // 等到第 2 回合重投提示出现，验证回合结束阶段已经完整结算
    const p0R2 = await s.waitForPrompt(0);
    expect(p0R2?.method).toBe('rerollDice');
    const st = s.getVisibleState(0);
    expect(st.roundNumber).toBe(2);
    // 甘雨 11HP 被奥兹 1 雷伤击中：冰莲抵消 1 伤害 -> 仍为 11HP，且甘雨身上挂雷！
    const ganyu = st.players[1].characters[0]!;
    expect(ganyu.hp).toBe(11);
    expect(ganyu.aura).toBe(4); // Electro aura from Oz!
  });
});
