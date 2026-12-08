import { afterEach, describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '@gitcg/shared';
import { GitcgMatchSession } from '../src/engineAdapter.js';

const sessions: GitcgMatchSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.destroy();
});

describe('隐藏信息安全与严格白名单隔离测试', () => {
  it('公开状态完全相同但对方隐藏牌库/手牌/骰子不同的两场对局，己方可见状态、合法行动与事件完全一致且零泄漏', async () => {
    const p0Deck = PRESET_DECKS[0]!.deck;

    // 构造两套 30 张牌完全不同的对方行动牌（均使用同一套 3 名角色，因此公开角色完全一致）
    const p1DeckA = {
      characters: PRESET_DECKS[1]!.deck.characters,
      cards: [
        321001, 321001, 322001, 322001, 322002, 322002, 322003, 322003, 322004, 322004,
        322005, 322005, 322006, 322006, 322007, 322007, 332001, 332001, 332002, 332002,
        332003, 332003, 332004, 332004, 332006, 332006, 333003, 333003, 333005, 333005,
      ],
    };
    const p1DeckB = {
      characters: PRESET_DECKS[1]!.deck.characters,
      cards: [
        311101, 311101, 311102, 311102, 311103, 311103, 311201, 311201, 311202, 311202,
        311301, 311301, 311302, 311302, 311401, 311401, 311501, 311501, 312001, 312001,
        312002, 312002, 333001, 333001, 333002, 333002, 333004, 333004, 333006, 333006,
      ],
    };

    const mA = GitcgMatchSession.create({
      matchId: 'iso-a',
      decks: [p0Deck, p1DeckA],
      seed: 123456,
      noShuffle: true,
    });
    const mB = GitcgMatchSession.create({
      matchId: 'iso-b',
      decks: [p0Deck, p1DeckB],
      seed: 123456,
      noShuffle: true,
    });
    sessions.push(mA, mB);

    // 双方走相同的公开操作进入第 1 回合行动阶段
    for (const m of [mA, mB]) {
      const [s0, s1] = await Promise.all([m.waitForPrompt(0), m.waitForPrompt(1)]);
      m.submitAction(0, { promptId: s0!.promptId, submission: { method: 'switchHands', removedHandIds: [] } });
      m.submitAction(1, { promptId: s1!.promptId, submission: { method: 'switchHands', removedHandIds: [] } });
      const [a0, a1] = await Promise.all([m.waitForPrompt(0), m.waitForPrompt(1)]);
      m.submitAction(0, { promptId: a0!.promptId, submission: { method: 'chooseActive', activeCharacterId: (a0 as { candidateIds: number[] }).candidateIds[0]! } });
      m.submitAction(1, { promptId: a1!.promptId, submission: { method: 'chooseActive', activeCharacterId: (a1 as { candidateIds: number[] }).candidateIds[0]! } });
      const [r0, r1] = await Promise.all([m.waitForPrompt(0), m.waitForPrompt(1)]);
      m.submitAction(0, { promptId: r0!.promptId, submission: { method: 'rerollDice', diceToReroll: [] } });
      m.submitAction(1, { promptId: r1!.promptId, submission: { method: 'rerollDice', diceToReroll: [] } });
      await m.waitForPrompt(0);
    }

    const vA = mA.getVisibleState(0);
    const vB = mB.getVisibleState(0);
    const actA = mA.getLegalActions(0);
    const actB = mB.getLegalActions(0);
    const evA = mA.eventsFor(0);
    const evB = mB.eventsFor(0);

    // 核心断言 1：P0 的可见状态、合法行动与事件在两场对局中字节级完全一致
    expect(JSON.stringify(vA)).toBe(JSON.stringify(vB));
    expect(JSON.stringify(actA)).toBe(JSON.stringify(actB));
    expect(JSON.stringify(evA)).toBe(JSON.stringify(evB));

    // 核心断言 2：对方手牌严格只有 { kind: 'hidden', slotIndex }，不含 id / definitionId / hasUsagePerRound / equipment
    const opp = vA.players[1];
    expect(opp.handCount).toBe(5);
    expect(opp.hands).toEqual([
      { kind: 'hidden', slotIndex: 0 },
      { kind: 'hidden', slotIndex: 1 },
      { kind: 'hidden', slotIndex: 2 },
      { kind: 'hidden', slotIndex: 3 },
      { kind: 'hidden', slotIndex: 4 },
    ]);
    expect('pileCard' in opp).toBe(false);
    expect(opp.pileCount).toBe(25);
    expect(opp.dice).toBeNull();
    expect(opp.diceCount).toBe(8);

    // 核心断言 3：绝不泄漏随机种子与对方牌库中的卡牌 ID
    const serializedAll = JSON.stringify({ vA, actA, evA });
    expect(serializedAll).not.toContain('123456');
    expect(serializedAll).not.toContain('311101');
    expect(serializedAll).not.toContain('hasUsagePerRound');
  });
});
