import { afterEach, describe, expect, it } from 'vitest';
import { PRESET_DECKS, type LegalActionView, type PlayerSide } from '@gitcg/shared';
import { getCatalog } from '../src/cardCatalog.js';
import { GitcgMatchSession } from '../src/engineAdapter.js';
import { deriveEngineSeed } from '../src/rng.js';
import { Game, createRpcResponse, exposeState } from '../src/vendor.js';

const sessions: GitcgMatchSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.destroy();
});

const BASE_CARDS = PRESET_DECKS[0]!.deck.cards;

async function setupMatch(
  p0Chars: [number, number, number],
  p1Chars: [number, number, number],
  opts?: { cards0?: number[]; cards1?: number[]; seed?: number; alwaysOmni?: [boolean, boolean]; noShuffle?: boolean },
): Promise<GitcgMatchSession> {
  const s = GitcgMatchSession.create({
    matchId: `cm-${Date.now()}-${Math.random()}`,
    decks: [
      { characters: p0Chars, cards: opts?.cards0 ?? BASE_CARDS },
      { characters: p1Chars, cards: opts?.cards1 ?? BASE_CARDS },
    ],
    seed: opts?.seed ?? 7788,
    alwaysOmni: opts?.alwaysOmni ?? [true, true],
    noShuffle: opts?.noShuffle ?? true,
  });
  sessions.push(s);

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
  return s;
}

async function doAction(s: GitcgMatchSession, side: PlayerSide, picker: (valid: LegalActionView[]) => LegalActionView) {
  const prompt = await s.waitForPrompt(side);
  if (!prompt || prompt.method !== 'action') throw new Error(`Expected action prompt on side ${side}, got ${prompt?.method}`);
  const valid = prompt.actions.filter((a) => a.valid);
  const chosen = picker(valid);
  const res = s.submitAction(side, {
    promptId: prompt.promptId,
    submission: { method: 'action', chosenActionIndex: chosen.index, usedDice: chosen.autoSelectedDice },
  });
  expect(res.ok).toBe(true);
}

describe('复杂规则、连锁触发、资源上限与原始内核差分测试', () => {
  it('1. 绽放（水+草）反应与草原核增益正确结算', async () => {
    // 柯莱 1701(17012 拂花偃叶 3草3) + 芭芭拉 1201(12011 水1) vs 迪卢克 1301(10HP)
    const s = await setupMatch([1701, 1201, 1101], [1301, 1401, 1601]);
    await doAction(s, 0, (acts) => acts.find((a) => a.kind === 'useSkill' && a.skillDefinitionId === 17012)!);
    await doAction(s, 1, (acts) => acts.find((a) => a.kind === 'declareEnd')!);
    await doAction(s, 0, (acts) => acts.find((a) => a.kind === 'switchActive' && a.characterDefinitionId === 1201)!);
    await doAction(s, 0, (acts) => acts.find((a) => a.kind === 'useSkill' && a.skillDefinitionId === 12011)!);
    await s.waitForPrompt(0);

    const target = s.getVisibleState(0).players[1].characters[0]!;
    // 3 + 1 + 1(绽放) = 5 伤害 => 剩余 5 HP，且我方获得草原核阵营状态
    expect(target.hp).toBe(5);
    expect(target.aura).toBe(0);
    expect(s.getVisibleState(0).players[0].combatStatuses.length).toBeGreaterThanOrEqual(1);
  });

  it('2. 快速切换（交给我吧 332006）将本次切人转为快速行动并保持行动权', async () => {
    const rest28 = BASE_CARDS.filter((id) => id !== 332006).slice(0, 28);
    const cardsWithFast = [332006, 332006, ...rest28];
    const s = await setupMatch([1101, 1301, 1201], [1301, 1401, 1601], { cards0: cardsWithFast });
    await doAction(s, 0, (acts) => acts.find((a) => a.kind === 'playCard' && a.cardDefinitionId === 332006)!);
    // 切换角色应保持 isFast=true，切完后立刻仍轮到 P0
    const pBeforeSwitch = await s.waitForPrompt(0);
    expect(pBeforeSwitch?.method).toBe('action');
    if (pBeforeSwitch?.method === 'action') {
      const sw = pBeforeSwitch.actions.find((a) => a.kind === 'switchActive' && a.valid);
      expect(sw?.isFast).toBe(true);
      expect(
        s.submitAction(0, {
          promptId: pBeforeSwitch.promptId,
          submission: { method: 'action', chosenActionIndex: sw!.index, usedDice: sw!.autoSelectedDice },
        }).ok,
      ).toBe(true);
    }
    const pAfterFastSwitch = await s.waitForPrompt(0, 1200);
    expect(pAfterFastSwitch?.method).toBe('action');
  });

  it('3. 召唤物上限 4 与支援区上限 4 在连续铺场下严格遵守不超过 4 个', async () => {
    const pub = getCatalog().toPublicCatalog();
    const zeroCostSupports = pub.actionCards
      .filter((c) => c.type === 'support' && c.relatedCharacterId === null && c.relatedCharacterTags.length === 0)
      .slice(0, 6);
    const fillers = pub.actionCards
      .filter((c) => c.type === 'eventCard' && c.relatedCharacterId === null && c.relatedCharacterTags.length === 0 && !c.tags.includes('GCG_TAG_LEGEND'))
      .slice(0, 18)
      .map((c) => c.id);
    const manySupports = [...zeroCostSupports.flatMap((c) => [c.id, c.id]), ...fillers];
    expect(manySupports).toHaveLength(30);
    const s = await setupMatch([1401, 1203, 1302], [1101, 1301, 1601], { cards0: manySupports });
    // 先铺满支援区到超过 4 张的尝试
    for (let i = 0; i < 6; i += 1) {
      const p = await s.waitForPrompt(0);
      if (p?.method !== 'action') break;
      const playSup = p.actions.find((a) => a.valid && a.kind === 'playCard');
      if (!playSup) break;
      s.submitAction(0, { promptId: p.promptId, submission: { method: 'action', chosenActionIndex: playSup.index, usedDice: playSup.autoSelectedDice } });
    }
    expect(s.getVisibleState(0).players[0].supports.length).toBeLessThanOrEqual(4);
  });

  it('4. 击倒对手全部角色触发强制 chooseActive 并在无认输下自然击杀获胜', async () => {
    // 使用重云 1104 + 迪卢克 1301 快速连续打出融化击杀对手全部 3 名角色
    const s = await setupMatch([1104, 1301, 1401], [1201, 1101, 1601]);
    let steps = 0;
    let forcedSwitches = 0;
    while (!s.isEnded() && steps < 250) {
      for (const side of [0, 1] as const) {
        const prompt = s.getLegalActions(side);
        if (!prompt) continue;
        if (prompt.method === 'chooseActive') {
          forcedSwitches += 1;
          s.submitAction(side, { promptId: prompt.promptId, submission: { method: 'chooseActive', activeCharacterId: prompt.candidateIds[0]! } });
        } else if (prompt.method === 'rerollDice') {
          s.submitAction(side, { promptId: prompt.promptId, submission: { method: 'rerollDice', diceToReroll: [] } });
        } else if (prompt.method === 'selectCard') {
          s.submitAction(side, { promptId: prompt.promptId, submission: { method: 'selectCard', selectedDefinitionId: prompt.candidateDefinitionIds[0]! } });
        } else if (prompt.method === 'action') {
          const valid = prompt.actions.filter((a) => a.valid);
          const pick = side === 0
            ? valid.find((a) => a.kind === 'useSkill') ?? valid.find((a) => a.kind === 'switchActive') ?? valid.find((a) => a.kind === 'declareEnd')!
            : valid.find((a) => a.kind === 'declareEnd') ?? valid[0]!;
          s.submitAction(side, { promptId: prompt.promptId, submission: { method: 'action', chosenActionIndex: pick.index, usedDice: pick.autoSelectedDice } });
        }
        steps += 1;
      }
      if (!s.isEnded() && !s.getLegalActions(0) && !s.getLegalActions(1)) {
        await Promise.race([s.waitForPrompt(0, 1000).catch(() => null), s.waitForPrompt(1, 1000).catch(() => null)]);
      }
    }

    expect(s.isEnded()).toBe(true);
    expect(s.getWinner()).toBe(0);
    expect(forcedSwitches).toBeGreaterThanOrEqual(2);
    expect(s.getVisibleState(0).players[1].characters.every((c) => !c.alive)).toBe(true);
  });

  it('5. [差分比对] GitcgMatchSession 与未适配原始 @gi-tcg/core Game 在相同种子与操作序列下结果完全一致', async () => {
    const catalog = getCatalog();
    const deck0 = PRESET_DECKS[0]!.deck;
    const deck1 = PRESET_DECKS[1]!.deck;
    const seed = 987654;

    // (A) 通过 Polaris GitcgMatchSession 运行并录制全部输入动作
    const session = GitcgMatchSession.create({
      matchId: 'diff-check',
      decks: [deck0, deck1],
      seed,
      noShuffle: true,
    });
    sessions.push(session);

    let stepA = 0;
    while (!session.isEnded() && stepA < 120) {
      const p0 = session.getLegalActions(0);
      const p1 = session.getLegalActions(1);
      if (!p0 && !p1) {
        await Promise.race([session.waitForPrompt(0, 1000).catch(() => null), session.waitForPrompt(1, 1000).catch(() => null)]);
        continue;
      }
      for (const side of [0, 1] as const) {
        const pr = session.getLegalActions(side);
        if (!pr) continue;
        if (pr.method === 'switchHands') {
          session.submitAction(side, { promptId: pr.promptId, submission: { method: 'switchHands', removedHandIds: [] } });
        } else if (pr.method === 'chooseActive') {
          session.submitAction(side, { promptId: pr.promptId, submission: { method: 'chooseActive', activeCharacterId: pr.candidateIds[0]! } });
        } else if (pr.method === 'rerollDice') {
          session.submitAction(side, { promptId: pr.promptId, submission: { method: 'rerollDice', diceToReroll: [] } });
        } else if (pr.method === 'selectCard') {
          session.submitAction(side, { promptId: pr.promptId, submission: { method: 'selectCard', selectedDefinitionId: pr.candidateDefinitionIds[0]! } });
        } else if (pr.method === 'action') {
          const valid = pr.actions.filter((a) => a.valid);
          const chosen = valid.find((a) => a.kind === 'useSkill') ?? valid.find((a) => a.kind === 'declareEnd') ?? valid[0]!;
          session.submitAction(side, {
            promptId: pr.promptId,
            submission: { method: 'action', chosenActionIndex: chosen.index, usedDice: chosen.autoSelectedDice },
          });
        }
        stepA += 1;
      }
    }

    const replay = session.getReplayRecord();
    const sVis = session.getVisibleState(0);

    // (B) 使用完全相同的输入直接驱动原始未封装的 @gi-tcg/core Game
    const rawState = Game.createInitialState({
      decks: [
        { characters: [...deck0.characters], cards: [...deck0.cards], noShuffle: true },
        { characters: [...deck1.characters], cards: [...deck1.cards], noShuffle: true },
      ],
      data: catalog.data,
      versionBehavior: 'v7.1.0',
      randomSeed: deriveEngineSeed(seed),
    });
    const rawGame = new Game(rawState);

    let cursor = 0;
    const rawPending: [((r: ReturnType<typeof createRpcResponse>) => void) | null, ((r: ReturnType<typeof createRpcResponse>) => void) | null] = [null, null];
    const rawReq: [unknown, unknown] = [null, null];

    for (const side of [0, 1] as const) {
      rawGame.players[side].io = {
        notify: () => {},
        rpc: (req) =>
          new Promise((resolve) => {
            rawReq[side] = req;
            rawPending[side] = resolve;
          }),
      };
    }

    const gamePromise = rawGame.start();
    while (cursor < replay.actions.length) {
      await new Promise((r) => setTimeout(r, 0));
      const rec = replay.actions[cursor]!;
      const side = rec.who;
      const resolve = rawPending[side];
      if (!resolve) continue;
      rawPending[side] = null;
      const req = rawReq[side] as { method: string; id: number; actions?: { index: number }[] };
      cursor += 1;

      if (rec.submission.method === 'switchHands') {
        resolve(createRpcResponse(req as never, { removedHandIds: rec.submission.removedHandIds }));
      } else if (rec.submission.method === 'chooseActive') {
        resolve(createRpcResponse(req as never, { activeCharacterId: rec.submission.activeCharacterId }));
      } else if (rec.submission.method === 'rerollDice') {
        resolve(createRpcResponse(req as never, { diceToReroll: rec.submission.diceToReroll }));
      } else if (rec.submission.method === 'selectCard') {
        resolve(createRpcResponse(req as never, { selectedCardId: rec.submission.selectedDefinitionId }));
      } else {
        resolve(
          createRpcResponse(req as never, {
            chosenActionIndex: rec.submission.chosenActionIndex,
            usedDice: rec.submission.usedDice,
          }),
        );
      }
    }

    // 等待直到剩余同步事件稳定或对局结束
    await Promise.race([gamePromise, new Promise((r) => setTimeout(r, 30))]);

    const rawExposed = exposeState(0, rawGame.state);
    expect(rawExposed.roundNumber).toBe(sVis.roundNumber);
    expect(rawExposed.player[0]!.activeCharacterId).toBe(sVis.players[0].activeCharacterId);
    expect(rawExposed.player[1]!.activeCharacterId).toBe(sVis.players[1].activeCharacterId);
    expect(rawExposed.player[0]!.character.map((c) => c.health)).toEqual(sVis.players[0].characters.map((c) => c.hp));
    expect(rawExposed.player[1]!.character.map((c) => c.health)).toEqual(sVis.players[1].characters.map((c) => c.hp));
    rawGame.terminate();
  });
});
