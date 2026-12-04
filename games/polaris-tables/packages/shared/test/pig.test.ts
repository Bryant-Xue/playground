import { describe, expect, it } from 'vitest';
import {
  applyPigAction,
  buildPigView,
  createPigGame,
  decidePig,
  handlePigTimeout,
  hardPig,
  normalPig,
  parsePigAction,
  removePigPlayer,
  searchPig,
  seededRng,
  type PigState,
  type Rng,
} from '../src/index.js';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nickname: `P${i}` }));
function start(n = 3, config = {}): PigState {
  const r = createPigGame({ players: players(n), rng: seededRng(1), now: 0, config, firstId: 'p0' });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}
/** 让骰子按给定序列出现（rng 返回值映射到点数） */
function diceRng(faces: number[]): Rng {
  let i = 0;
  return () => ((faces[i++ % faces.length]! - 1) + 0.5) / 6;
}

describe('贪心猪规则', () => {
  it('自动目标分', () => {
    expect(start(2).target).toBe(100);
    expect(start(5).target).toBe(75);
    expect(start(8).target).toBe(50);
    expect(start(3, { target: 50 }).target).toBe(50);
  });
  it('掷骰累加，收手存分，轮到下一位', () => {
    let s = start(3);
    let r = applyPigAction(s, 'p0', { type: 'roll' }, 0, diceRng([4]));
    if (!r.ok) throw new Error();
    r = applyPigAction(r.state, 'p0', { type: 'roll' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    expect(r.state.turnTotal).toBe(10);
    r = applyPigAction(r.state, 'p0', { type: 'hold' }, 0, diceRng([1]));
    if (!r.ok) throw new Error();
    s = r.state;
    expect(s.scores.p0).toBe(10);
    expect(s.currentId).toBe('p1');
    expect(s.turnTotal).toBe(0);
  });
  it('掷出 1：回合分清零，换人', () => {
    let r = applyPigAction(start(3), 'p0', { type: 'roll' }, 0, diceRng([5]));
    if (!r.ok) throw new Error();
    r = applyPigAction(r.state, 'p0', { type: 'roll' }, 0, diceRng([1]));
    if (!r.ok) throw new Error();
    expect(r.state.scores.p0).toBe(0);
    expect(r.state.currentId).toBe('p1');
    expect(r.events[0]).toMatchObject({ type: 'ROLLED', outcome: 'bust' });
  });
  it('双骰蛇眼：总分清零', () => {
    let s = { ...start(2, { dice: 2 }), scores: { p0: 40, p1: 0 } };
    const r = applyPigAction(s, 'p0', { type: 'roll' }, 0, diceRng([1, 1]));
    if (!r.ok) throw new Error();
    expect(r.state.scores.p0).toBe(0);
    s = { ...start(2, { dice: 2 }), scores: { p0: 40, p1: 0 } };
    const r2 = applyPigAction(s, 'p0', { type: 'roll' }, 0, diceRng([1, 5]));
    if (!r2.ok) throw new Error();
    expect(r2.state.scores.p0).toBe(40);
    expect(r2.events[0]).toMatchObject({ outcome: 'bust' });
  });
  it('没掷过不能收手；不是你的回合不能动', () => {
    const s = start(3);
    expect(applyPigAction(s, 'p0', { type: 'hold' }, 0, seededRng(1)).ok).toBe(false);
    expect(applyPigAction(s, 'p1', { type: 'roll' }, 0, seededRng(1)).ok).toBe(false);
  });
  it('达到目标后其他人各剩最后一回合，最高分获胜', () => {
    let s: PigState = { ...start(3, { target: 50 }), scores: { p0: 45, p1: 40, p2: 10 } };
    let r = applyPigAction(s, 'p0', { type: 'roll' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    r = applyPigAction(r.state, 'p0', { type: 'hold' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    s = r.state;
    expect(s.finalQueue).toEqual(['p1', 'p2']);
    expect(r.events.some((e) => e.type === 'FINAL_ROUND')).toBe(true);
    // p1 追到 52 收手
    r = applyPigAction(s, 'p1', { type: 'roll' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    r = applyPigAction(r.state, 'p1', { type: 'roll' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    r = applyPigAction(r.state, 'p1', { type: 'hold' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    expect(r.state.currentId).toBe('p2');
    r = applyPigAction(r.state, 'p2', { type: 'roll' }, 0, diceRng([1]));
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('GAME_OVER');
    expect(r.state.winnerId).toBe('p1');
  });
  it('同分时先到目标的人赢', () => {
    let s: PigState = { ...start(2, { target: 50 }), scores: { p0: 45, p1: 46 } };
    let r = applyPigAction(s, 'p0', { type: 'roll' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    r = applyPigAction(r.state, 'p0', { type: 'hold' }, 0, diceRng([6]));
    if (!r.ok) throw new Error();
    s = r.state;
    r = applyPigAction(s, 'p1', { type: 'roll' }, 0, diceRng([5]));
    if (!r.ok) throw new Error();
    r = applyPigAction(r.state, 'p1', { type: 'hold' }, 0, diceRng([5]));
    if (!r.ok) throw new Error();
    expect(r.state.scores).toEqual({ p0: 51, p1: 51 });
    expect(r.state.winnerId).toBe('p0');
  });
  it('超时：有回合分就收手，没有就掷', () => {
    let r = handlePigTimeout(start(3), 0, diceRng([3]));
    if (!r.ok) throw new Error();
    expect(r.events[0]).toEqual({ type: 'AUTO_ACTION', playerId: 'p0', action: 'roll' });
    r = handlePigTimeout(r.state, 0, diceRng([3]));
    if (!r.ok) throw new Error();
    expect(r.state.scores.p0).toBe(3);
  });
  it('当前玩家离开会换人，只剩一人结束', () => {
    let r = removePigPlayer(start(3), 'p0', 0, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.currentId).toBe('p1');
    r = removePigPlayer(r.state, 'p2', 0, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('GAME_OVER');
    expect(r.state.winnerId).toBe('p1');
  });
  it('操作解析', () => {
    expect(parsePigAction({ type: 'roll' })).toEqual({ type: 'roll' });
    expect(parsePigAction({ type: 'cheat' })).toBeNull();
    expect(parsePigAction(null)).toBeNull();
  });
});

describe('贪心猪电脑玩家', () => {
  it('普通：攒够 20 收手；最后一轮要超过最高分', () => {
    const base = { me: 0, target: 100, dice: 1 as const, others: [10], final: false, after: 0, players: 2 };
    expect(normalPig({ ...base, turnTotal: 19 })).toBe('roll');
    expect(normalPig({ ...base, turnTotal: 20 })).toBe('hold');
    expect(normalPig({ ...base, me: 60, turnTotal: 25, others: [101], final: true })).toBe('roll');
    expect(normalPig({ ...base, me: 90, turnTotal: 12, others: [101], final: true })).toBe('hold');
  });
  it('高手：够到目标就收手', () => {
    expect(hardPig({ me: 90, turnTotal: 11, target: 100, dice: 1, others: [50], final: false, after: 0, players: 2 })).toBe('hold');
  });
  it('各档整局都能打完', () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const rng = seededRng(7);
      let s = (createPigGame({ players: players(3), rng, now: 0 }) as { ok: true; state: PigState }).state;
      for (let i = 0; i < 5000 && s.phase !== 'GAME_OVER'; i += 1) {
        const a = decidePig(buildPigView(s, s.currentId!, 0), level, rng)!;
        const r = applyPigAction(s, s.currentId!, a, 0, rng);
        expect(r.ok).toBe(true);
        if (r.ok) s = r.state;
      }
      expect(s.phase).toBe('GAME_OVER');
    }
  });
  it('前瞻搜索：攒了 40 分时收手胜率更高', () => {
    const s: PigState = { ...start(2), turnTotal: 40 };
    const ranked = searchPig(buildPigView(s, 'p0', 0), seededRng(3), 600);
    expect(ranked[0]!.action.type).toBe('hold');
  });
});
