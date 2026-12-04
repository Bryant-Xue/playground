import { describe, expect, it } from 'vitest';
import {
  applySwimAction,
  buildSwimView,
  cardById,
  createSwimGame,
  decideSwim,
  handleSwimTimeout,
  handScore,
  legalSwimActions,
  parseSwimAction,
  removeSwimPlayer,
  searchSwim,
  seededRng,
  type Card,
  type SwimState,
} from '../src/index.js';

const c = (id: string): Card => cardById(id)!;
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nickname: `P${i}` }));

function start(n = 3, seed = 1, config = {}): SwimState {
  const r = createSwimGame({ players: players(n), rng: seededRng(seed), now: 0, config, dealerId: 'p0' });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

/** 构造一个指定手牌 / 中间牌的 TURN 局面 */
function rig(state: SwimState, hands: Record<string, string[]>, middle: string[], current = 'p1'): SwimState {
  return {
    ...state,
    phase: 'TURN',
    spare: null,
    hands: Object.fromEntries(Object.entries(hands).map(([k, v]) => [k, v.map(c)])),
    middle: middle.map(c),
    currentId: current,
    deadline: 1000,
    actionsThisRound: 1,
  };
}

describe('计分', () => {
  it('同花色相加取最大', () => {
    expect(handScore([c('HA'), c('HK'), c('S7')])).toBe(21);
    expect(handScore([c('HA'), c('HK'), c('HQ')])).toBe(31);
    expect(handScore([c('S7'), c('H8'), c('D9')])).toBe(9);
  });
  it('三张同点 30.5，三张 A 是火', () => {
    expect(handScore([c('S8'), c('H8'), c('D8')])).toBe(30.5);
    expect(handScore([c('SA'), c('HA'), c('DA')])).toBe(33);
    expect(handScore([c('SA'), c('HA'), c('DA')], false)).toBe(30.5);
  });
});

describe('开局与庄家', () => {
  it('每人 3 张，庄家多一手备用牌，牌不重复', () => {
    const s = start(8);
    expect(s.phase).toBe('DEALER_CHOICE');
    expect(s.currentId).toBe('p0');
    const all = [...Object.values(s.hands).flat(), ...s.spare!, ...s.deck].map((x) => x.id);
    expect(all).toHaveLength(32);
    expect(new Set(all).size).toBe(32);
    expect(s.lives.p0).toBe(1); // 8 人自动 1 条命
  });
  it('人数自动命数', () => {
    expect(start(2).lives.p0).toBe(3);
    expect(start(5).lives.p0).toBe(2);
    expect(start(3, 1, { lives: 4 }).lives.p0).toBe(4);
  });
  it('庄家留牌：备用牌翻到中间；换牌：原手牌翻到中间', () => {
    const s = start(3);
    const keep = applySwimAction(s, 'p0', { type: 'dealerKeep' }, 0, seededRng(2));
    expect(keep.ok).toBe(true);
    if (keep.ok && keep.state.phase === 'TURN') {
      expect(keep.state.middle.map((x) => x.id)).toEqual(s.spare!.map((x) => x.id));
      expect(keep.state.currentId).toBe('p1');
    }
    const swap = applySwimAction(s, 'p0', { type: 'dealerSwap' }, 0, seededRng(2));
    if (swap.ok) {
      expect(swap.state.middle.map((x) => x.id)).toEqual(s.hands.p0!.map((x) => x.id));
      expect(swap.state.hands.p0!.map((x) => x.id)).toEqual(s.spare!.map((x) => x.id));
    }
  });
  it('庄家阶段不能做别的操作，别人也不能抢', () => {
    const s = start(3);
    expect(applySwimAction(s, 'p0', { type: 'pass' }, 0, seededRng(1)).ok).toBe(false);
    expect(applySwimAction(s, 'p1', { type: 'dealerKeep' }, 0, seededRng(1)).ok).toBe(false);
  });
});

describe('换牌 / 过 / 敲门', () => {
  it('换一张：手牌与中间互换，公开记录他拿走的牌', () => {
    const s = rig(start(3), { p0: ['S7', 'S8', 'S9'], p1: ['H7', 'D8', 'C9'], p2: ['HJ', 'HQ', 'D7'] }, ['HA', 'DK', 'C10']);
    const r = applySwimAction(s, 'p1', { type: 'swap', handCardId: 'D8', middleCardId: 'HA' }, 0, seededRng(1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.hands.p1!.map((x) => x.id).sort()).toEqual(['C9', 'H7', 'HA']);
    expect(r.state.middle.map((x) => x.id)).toContain('D8');
    expect(r.state.tracked.p1!.map((x) => x.id)).toEqual(['HA']);
    expect(r.state.currentId).toBe('p2');
  });
  it('换不存在的牌被拒绝，状态不变', () => {
    const s = rig(start(3), { p0: ['S7', 'S8', 'S9'], p1: ['H7', 'D8', 'C9'], p2: ['HJ', 'HQ', 'D7'] }, ['HA', 'DK', 'C10']);
    const r = applySwimAction(s, 'p1', { type: 'swap', handCardId: 'S7', middleCardId: 'HA' }, 0, seededRng(1));
    expect(r.ok).toBe(false);
  });
  it('一圈都过：中间换成新的三张', () => {
    let s = rig(start(3), { p0: ['S7', 'S8', 'S9'], p1: ['H7', 'D8', 'C9'], p2: ['HJ', 'HQ', 'D7'] }, ['HA', 'DK', 'C10']);
    s = { ...s, deck: ['SA', 'SK', 'SQ', 'SJ'].map(c), passStreak: 0 };
    const rng = seededRng(3);
    for (const id of ['p1', 'p2']) {
      const r = applySwimAction(s, id, { type: 'pass' }, 0, rng);
      if (!r.ok) throw new Error(r.error.message);
      s = r.state;
    }
    const r = applySwimAction(s, 'p0', { type: 'pass' }, 0, rng);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.events.some((e) => e.type === 'MIDDLE_REFRESHED')).toBe(true);
    expect(r.state.middle.map((x) => x.id)).toEqual(['SA', 'SK', 'SQ']);
    expect(r.state.discard.map((x) => x.id).sort()).toEqual(['C10', 'DK', 'HA']);
  });
  it('每轮第一手不能敲门', () => {
    const s = { ...rig(start(3), { p0: ['S7', 'S8', 'S9'], p1: ['H7', 'D8', 'C9'], p2: ['HJ', 'HQ', 'D7'] }, ['HA', 'DK', 'C10']), actionsThisRound: 0 };
    expect(applySwimAction(s, 'p1', { type: 'knock' }, 0, seededRng(1)).ok).toBe(false);
  });
  it('敲门后其他人各走一手，然后亮牌，最低分丢命', () => {
    let s = rig(start(3), { p0: ['S7', 'S8', 'D9'], p1: ['HA', 'HK', 'C9'], p2: ['HJ', 'D10', 'D7'] }, ['C7', 'C8', 'S10']);
    const rng = seededRng(5);
    let r = applySwimAction(s, 'p1', { type: 'knock' }, 0, rng);
    if (!r.ok) throw new Error(r.error.message);
    s = r.state;
    expect(s.finalQueue).toEqual(['p2', 'p0']);
    expect(applySwimAction(s, 'p2', { type: 'knock' }, 0, rng).ok).toBe(false);
    r = applySwimAction(s, 'p2', { type: 'pass' }, 0, rng);
    if (!r.ok) throw new Error(r.error.message);
    r = applySwimAction(r.state, 'p0', { type: 'pass' }, 0, rng);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.phase).toBe('SHOWDOWN');
    const sd = r.state.lastShowdown!;
    expect(sd.scores).toEqual({ p0: 15, p1: 21, p2: 17 });
    expect(sd.losers).toEqual(['p0']);
    expect(r.state.lives.p0).toBe(2);
  });
  it('凑到 31 立即亮牌', () => {
    const s = rig(start(3), { p0: ['S7', 'S8', 'D9'], p1: ['HA', 'HK', 'C9'], p2: ['HJ', 'D10', 'D7'] }, ['HQ', 'C8', 'S10']);
    const r = applySwimAction(s, 'p1', { type: 'swap', handCardId: 'C9', middleCardId: 'HQ' }, 0, seededRng(1));
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.phase).toBe('SHOWDOWN');
    expect(r.state.lastShowdown!.reason).toBe('thirtyone');
  });
  it('火：其他人各丢一条命', () => {
    const s = rig(start(3), { p0: ['S7', 'S8', 'D9'], p1: ['HA', 'SA', 'C9'], p2: ['HJ', 'D10', 'D7'] }, ['DA', 'C8', 'S10']);
    const r = applySwimAction(s, 'p1', { type: 'swap', handCardId: 'C9', middleCardId: 'DA' }, 0, seededRng(1));
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.lastShowdown!.reason).toBe('fire');
    expect(r.state.lastShowdown!.losers.sort()).toEqual(['p0', 'p2']);
  });
  it('游泳的人再输就出局，最后一人获胜', () => {
    let s = rig(start(2), { p0: ['S7', 'S8', 'D9'], p1: ['HA', 'HK', 'C9'] }, ['C7', 'C8', 'S10'], 'p0');
    s = { ...s, lives: { p0: 0, p1: 2 } };
    let r = applySwimAction(s, 'p0', { type: 'knock' }, 0, seededRng(1));
    if (!r.ok) throw new Error(r.error.message);
    r = applySwimAction(r.state, 'p1', { type: 'pass' }, 0, seededRng(1));
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.phase).toBe('GAME_OVER');
    expect(r.state.winnerId).toBe('p1');
    expect(r.state.out).toEqual(['p0']);
  });
  it('并列垫底全员出局时，这轮作废大家继续游', () => {
    let s = rig(start(2), { p0: ['S7', 'S8', 'D9'], p1: ['H7', 'H8', 'C9'] }, ['C7', 'C8', 'S10'], 'p0');
    s = { ...s, lives: { p0: 0, p1: 0 } };
    let r = applySwimAction(s, 'p0', { type: 'knock' }, 0, seededRng(1));
    if (!r.ok) throw new Error(r.error.message);
    r = applySwimAction(r.state, 'p1', { type: 'pass' }, 0, seededRng(1));
    if (!r.ok) throw new Error(r.error.message);
    expect(r.state.lastShowdown!.spared).toBe(true);
    expect(r.state.phase).toBe('SHOWDOWN');
  });
});

describe('超时、离开、视图', () => {
  it('超时：庄家留牌，玩家过；亮牌后自动开下一轮并轮换庄家', () => {
    const rng = seededRng(9);
    let s = start(3);
    let r = handleSwimTimeout(s, 1, rng);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.events[0]).toEqual({ type: 'AUTO_ACTION', playerId: 'p0' });
    s = rig(start(3), { p0: ['S7', 'S8', 'D9'], p1: ['HA', 'HK', 'C9'], p2: ['HJ', 'D10', 'D7'] }, ['C7', 'C8', 'S10']);
    r = applySwimAction(s, 'p1', { type: 'knock' }, 0, rng);
    if (!r.ok) throw new Error();
    r = handleSwimTimeout(r.state, 0, rng);
    if (!r.ok) throw new Error();
    r = handleSwimTimeout(r.state, 0, rng);
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('SHOWDOWN');
    r = handleSwimTimeout(r.state, 0, rng);
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('DEALER_CHOICE');
    expect(r.state.round).toBe(2);
    expect(r.state.dealerId).toBe('p1');
  });
  it('当前玩家离开：回合交给下一位，只剩一人时结束', () => {
    const s = rig(start(3), { p0: ['S7', 'S8', 'D9'], p1: ['HA', 'HK', 'C9'], p2: ['HJ', 'D10', 'D7'] }, ['C7', 'C8', 'S10']);
    let r = removeSwimPlayer(s, 'p1', 0, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.currentId).toBe('p2');
    r = removeSwimPlayer(r.state, 'p2', 0, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('GAME_OVER');
    expect(r.state.winnerId).toBe('p0');
    expect(r.state.standings === undefined).toBe(true);
  });
  it('庄家离开：备用牌翻到中间，继续进行', () => {
    const s = start(3);
    const r = removeSwimPlayer(s, 'p0', 0, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('TURN');
    expect(r.state.middle).toHaveLength(3);
    expect(r.state.currentId).toBe('p1');
  });
  it('视图不泄露别人的手牌和庄家的备用牌', () => {
    const s = start(4);
    const v = buildSwimView(s, 'p1', 0);
    const json = JSON.stringify(v);
    for (const id of ['p0', 'p2', 'p3']) for (const card of s.hands[id]!) expect(v.hand.some((h) => h.id === card.id)).toBe(false);
    expect(json).not.toContain('spare');
    for (const card of s.spare!) expect(json.includes(`"${card.id}"`) && !v.hand.some((h) => h.id === card.id)).toBe(false);
    expect(v.hand).toHaveLength(3);
  });
  it('操作解析拒绝伪造字段', () => {
    expect(parseSwimAction({ type: 'swap', handCardId: 'XX', middleCardId: 'HA' })).toBeNull();
    expect(parseSwimAction({ type: 'win' })).toBeNull();
    expect(parseSwimAction({ type: 'knock', extra: 1 })).toEqual({ type: 'knock' });
  });
});

describe('电脑玩家', () => {
  it('各档决策都合法，整局能打完', () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const rng = seededRng(42);
      let s = (createSwimGame({ players: players(4), rng, now: 0 }) as { ok: true; state: SwimState }).state;
      for (let i = 0; i < 3000 && s.phase !== 'GAME_OVER'; i += 1) {
        if (s.phase === 'SHOWDOWN') {
          s = (handleSwimTimeout(s, 0, rng) as { ok: true; state: SwimState }).state;
          continue;
        }
        const v = buildSwimView(s, s.currentId!, 0);
        const a = decideSwim(v, level, rng)!;
        expect(legalSwimActions(v).some((x) => JSON.stringify(x) === JSON.stringify(a))).toBe(true);
        const r = applySwimAction(s, s.currentId!, a, 0, rng);
        expect(r.ok).toBe(true);
        if (r.ok) s = r.state;
      }
      expect(s.phase).toBe('GAME_OVER');
    }
  });
  it('高手：手里 30 分、有人敲门的最后一手不会乱换', () => {
    const s = rig(start(3), { p0: ['S7', 'S8', 'D9'], p1: ['HA', 'HK', 'H9'], p2: ['HJ', 'D10', 'D7'] }, ['C7', 'C8', 'S10']);
    const knocked = { ...s, knockerId: 'p0', finalQueue: ['p1', 'p2'] };
    const v = buildSwimView(knocked, 'p1', 0);
    expect(decideSwim(v, 'hard', seededRng(1))).toEqual({ type: 'pass' });
    const ranked = searchSwim(v, seededRng(1), 60);
    expect(ranked[0]!.loseRate).toBeLessThan(0.05);
  });
  it('电脑玩家看到的信息和视图一致（搜索只用视图）', () => {
    const s = start(4);
    const v = buildSwimView(s, 'p2', 0);
    expect(Object.keys(v.tracked)).not.toContain('p2');
    expect(() => searchSwim({ ...v, canAct: false }, seededRng(1))).not.toThrow();
  });
});
