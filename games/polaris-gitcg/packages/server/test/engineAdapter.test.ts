import { afterEach, describe, expect, it } from 'vitest';
import { PRESET_DECKS, type LegalActionView, type PlayerActionSubmission, type PlayerSide } from '@gitcg/shared';
import { GitcgMatchSession } from '../src/engineAdapter.js';

const sessions: GitcgMatchSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.destroy();
});

function pickGreedySubmission(
  prompt: NonNullable<ReturnType<GitcgMatchSession['getLegalActions']>>,
): PlayerActionSubmission {
  switch (prompt.method) {
    case 'switchHands':
      return { method: 'switchHands', removedHandIds: [] };
    case 'chooseActive':
      return { method: 'chooseActive', activeCharacterId: prompt.candidateIds[0]! };
    case 'rerollDice':
      return { method: 'rerollDice', diceToReroll: [] };
    case 'selectCard':
      return { method: 'selectCard', selectedDefinitionId: prompt.candidateDefinitionIds[0]! };
    case 'action': {
      const valid = prompt.actions.filter((a) => a.valid);
      const chosen: LegalActionView =
        valid.find((a) => a.kind === 'useSkill') ??
        valid.find((a) => a.kind === 'playCard') ??
        valid.find((a) => a.kind === 'elementalTuning') ??
        valid.find((a) => a.kind === 'switchActive') ??
        valid.find((a) => a.kind === 'declareEnd') ??
        valid[0]!;
      return {
        method: 'action',
        chosenActionIndex: chosen.index,
        usedDice: chosen.autoSelectedDice,
      };
    }
  }
}

async function driveMatchToEnd(session: GitcgMatchSession, maxSteps = 500): Promise<number> {
  let steps = 0;
  while (!session.isEnded() && steps < maxSteps) {
    const p0 = session.getLegalActions(0);
    const p1 = session.getLegalActions(1);
    if (!p0 && !p1) {
      await Promise.race([
        session.waitForPrompt(0, 4000).catch(() => null),
        session.waitForPrompt(1, 4000).catch(() => null),
      ]);
      continue;
    }
    for (const side of [0, 1] as const) {
      const prompt = session.getLegalActions(side);
      if (prompt) {
        const res = session.submitAction(side, {
          promptId: prompt.promptId,
          requestId: `step-${steps}-${side}`,
          submission: pickGreedySubmission(prompt),
        });
        expect(res.ok).toBe(true);
        steps += 1;
      }
    }
  }
  return steps;
}

describe('引擎适配器生命周期、容错、并发隔离与确定性复现', () => {
  it('两名玩家完成一场完整正常对局（换牌→选角→重投→出牌/技能/调和/切人/结束→决出胜负）', async () => {
    const s = GitcgMatchSession.create({
      matchId: 'full-match-1',
      decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck],
      seed: 20261208,
    });
    sessions.push(s);

    const steps = await driveMatchToEnd(s);
    expect(steps).toBeGreaterThan(20);
    expect(s.isEnded()).toBe(true);
    const winner = s.getWinner();
    expect(winner === 0 || winner === 1 || winner === null).toBe(true);

    const finalState = s.getVisibleState(0);
    expect(finalState.phase).toBe('gameEnd');
    expect(s.eventsFor(0).length).toBeGreaterThan(10);
  });

  it('非法行动、重复请求、过期 promptId 均被正确拒绝或幂等处理且不改变游戏状态', async () => {
    const s = GitcgMatchSession.create({
      matchId: 'illegal-check',
      decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck],
      seed: 4242,
      alwaysOmni: [true, true],
    });
    sessions.push(s);

    // 换牌阶段：提交非法 handId
    const p0Sw = await s.waitForPrompt(0);
    const p1Sw = await s.waitForPrompt(1);
    expect(p0Sw?.method).toBe('switchHands');
    const verBefore = s.getStateVersion();
    const badSw = s.submitAction(0, {
      promptId: p0Sw!.promptId,
      submission: { method: 'switchHands', removedHandIds: [-999999] },
    });
    expect(badSw.ok).toBe(false);
    expect(s.getStateVersion()).toBe(verBefore); // 状态完全未被破坏

    // 合法提交 + 重复 requestId 幂等返回
    const reqId = 'unique-sw-0';
    const goodSw = s.submitAction(0, {
      promptId: p0Sw!.promptId,
      requestId: reqId,
      submission: { method: 'switchHands', removedHandIds: [] },
    });
    expect(goodSw.ok).toBe(true);
    const dupSw = s.submitAction(0, {
      promptId: p0Sw!.promptId,
      requestId: reqId,
      submission: { method: 'switchHands', removedHandIds: [] },
    });
    expect(dupSw).toEqual({ ok: true, duplicate: true, stateVersion: s.getStateVersion() });

    // 过期 promptId（不带 requestId）被拒绝
    const staleSw = s.submitAction(0, {
      promptId: p0Sw!.promptId,
      submission: { method: 'switchHands', removedHandIds: [] },
    });
    expect(staleSw.ok).toBe(false);
    if (!staleSw.ok) expect(staleSw.code).toBe('STALE_PROMPT');

    // 推进到 action 阶段并测试越界 index 与条件不满足的行动
    await s.submitAction(1, { promptId: p1Sw!.promptId, submission: { method: 'switchHands', removedHandIds: [] } });
    const [a0, a1] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
    s.submitAction(0, { promptId: a0!.promptId, submission: { method: 'chooseActive', activeCharacterId: (a0 as { candidateIds: number[] }).candidateIds[0]! } });
    s.submitAction(1, { promptId: a1!.promptId, submission: { method: 'chooseActive', activeCharacterId: (a1 as { candidateIds: number[] }).candidateIds[0]! } });
    const [r0, r1] = await Promise.all([s.waitForPrompt(0), s.waitForPrompt(1)]);
    s.submitAction(0, { promptId: r0!.promptId, submission: { method: 'rerollDice', diceToReroll: [] } });
    s.submitAction(1, { promptId: r1!.promptId, submission: { method: 'rerollDice', diceToReroll: [] } });

    const act0 = await s.waitForPrompt(0);
    expect(act0?.method).toBe('action');
    if (act0?.method === 'action') {
      const snapBefore = JSON.stringify(s.getVisibleState(0));
      const badIdx = s.submitAction(0, {
        promptId: act0.promptId,
        submission: { method: 'action', chosenActionIndex: 9999, usedDice: [] },
      });
      expect(badIdx.ok).toBe(false);

      const invalidAct = act0.actions.find((a) => !a.valid);
      if (invalidAct) {
        const badValidity = s.submitAction(0, {
          promptId: act0.promptId,
          submission: { method: 'action', chosenActionIndex: invalidAct.index, usedDice: [] },
        });
        expect(badValidity.ok).toBe(false);
      }
      expect(JSON.stringify(s.getVisibleState(0))).toBe(snapBefore);
    }
  });

  it('同一种子、同一初始状态与行动序列产生 100% 一致的确定性复现结果', async () => {
    const runWithSeed = async (seed: number) => {
      const s = GitcgMatchSession.create({
        matchId: `det-${seed}-${Math.random()}`,
        decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[2]!.deck],
        seed,
      });
      sessions.push(s);
      await driveMatchToEnd(s);
      return {
        winner: s.getWinner(),
        state: s.getVisibleState(0),
        events: s.eventsFor(0),
        replay: s.getReplayRecord(),
      };
    };

    const a = await runWithSeed(778899);
    const b = await runWithSeed(778899);

    expect(a.winner).toBe(b.winner);
    expect(a.state.roundNumber).toBe(b.state.roundNumber);
    expect(a.state.players[0].characters.map((c) => c.hp)).toEqual(b.state.players[0].characters.map((c) => c.hp));
    expect(a.state.players[1].characters.map((c) => c.hp)).toEqual(b.state.players[1].characters.map((c) => c.hp));
    expect(a.events.map((e) => e.summary)).toEqual(b.events.map((e) => e.summary));
    expect(a.replay.actions).toEqual(b.replay.actions);
  });

  it('多场并行对局相互隔离且互不污染', async () => {
    const s1 = GitcgMatchSession.create({ matchId: 'p1', decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck], seed: 101 });
    const s2 = GitcgMatchSession.create({ matchId: 'p2', decks: [PRESET_DECKS[2]!.deck, PRESET_DECKS[0]!.deck], seed: 202 });
    const s3 = GitcgMatchSession.create({ matchId: 'p3', decks: [PRESET_DECKS[1]!.deck, PRESET_DECKS[2]!.deck], seed: 303 });
    sessions.push(s1, s2, s3);

    await Promise.all([driveMatchToEnd(s1), driveMatchToEnd(s2), driveMatchToEnd(s3)]);
    expect(s1.isEnded() && s2.isEnded() && s3.isEnded()).toBe(true);
    expect(s1.getVisibleState(0).players[0].characters[0]!.definitionId).toBe(1301);
    expect(s2.getVisibleState(0).players[0].characters[0]!.definitionId).toBe(1701);
    expect(s3.getVisibleState(0).players[0].characters[0]!.definitionId).toBe(1401);
  });

  it('异常终止（destroy）能够安全回收等待中的资源且不触发未捕获异常', async () => {
    const s = GitcgMatchSession.create({
      matchId: 'abort-me',
      decks: [PRESET_DECKS[0]!.deck, PRESET_DECKS[1]!.deck],
      seed: 555,
    });
    await s.waitForPrompt(0);
    s.destroy();
    expect(s.isDisposed()).toBe(true);
    expect(s.isEnded()).toBe(true);
    const res = s.submitAction(0, { promptId: 'p0-1', submission: { method: 'switchHands', removedHandIds: [] } });
    expect(res.ok).toBe(false);
  });
});
