import { describe, expect, it } from 'vitest';
import {
  applyBellAction,
  bellDeck,
  bellReaction,
  buildBellView,
  createBellGame,
  handleBellTimeout,
  parseBellAction,
  removeBellPlayer,
  ringStatus,
  seededRng,
  FLIP_COOLDOWN_MS,
  RING_WINDOW_MS,
  type BellCard,
  type BellState,
} from '../src/index.js';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nickname: `P${i}` }));
const S = (snack: 'skewer' | 'dumpling' | 'haw' | 'tea', count: 1 | 2 | 3 | 4, copy = 0): BellCard => ({ id: `${snack}${count}-${copy}`, kind: 'snack', snack, count });
const RUSH: BellCard = { id: 'rush-0', kind: 'rush' };
const BOSS: BellCard = { id: 'boss-0', kind: 'boss' };

function start(n = 3, config = {}): BellState {
  const r = createBellGame({ players: players(n), rng: seededRng(1), now: 0, config, firstId: 'p0' });
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}
/** 指定每人的明牌堆顶 */
function withTops(s: BellState, tops: (BellCard | null)[]): BellState {
  return { ...s, faceUp: Object.fromEntries(s.seats.map((x, i) => [x.id, tops[i] ? [tops[i]!] : []])), flipReadyAt: 0 };
}

describe('牌与判定', () => {
  it('56 张：48 张小吃 + 4 抢购 + 4 老板', () => {
    const d = bellDeck();
    expect(d).toHaveLength(56);
    expect(new Set(d.map((c) => c.id)).size).toBe(56);
    expect(d.filter((c) => c.kind === 'rush')).toHaveLength(4);
  });
  it('对子 / 抢购可以拍，老板在场一律不行', () => {
    expect(ringStatus([S('tea', 2), S('tea', 2, 1)]).ok).toBe(true);
    expect(ringStatus([S('tea', 2), S('tea', 3)]).ok).toBe(false);
    expect(ringStatus([S('tea', 2), S('haw', 2)]).ok).toBe(false);
    expect(ringStatus([RUSH, null]).reason).toBe('rush');
    expect(ringStatus([S('tea', 2), S('tea', 2, 1), BOSS]).reason).toBe('boss');
    expect(ringStatus([RUSH, BOSS]).ok).toBe(false);
  });
});

describe('翻牌', () => {
  it('平均发牌，轮流翻牌，有冷却时间', () => {
    let s = start(3);
    expect(Object.values(s.piles).map((p) => p.length)).toEqual([18, 18, 18]);
    expect(applyBellAction(s, 'p1', { type: 'flip' }, 0, seededRng(1)).ok).toBe(false);
    let r = applyBellAction(s, 'p0', { type: 'flip' }, 0, seededRng(1));
    if (!r.ok) throw new Error();
    s = r.state;
    expect(s.faceUp.p0).toHaveLength(1);
    expect(s.currentId).toBe('p1');
    expect(applyBellAction(s, 'p1', { type: 'flip' }, 100, seededRng(1)).ok).toBe(false);
    r = applyBellAction(s, 'p1', { type: 'flip' }, FLIP_COOLDOWN_MS, seededRng(1));
    expect(r.ok).toBe(true);
  });
  it('超时自动翻牌', () => {
    const r = handleBellTimeout(start(3), 5000, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.events[0]).toEqual({ type: 'AUTO_ACTION', playerId: 'p0' });
    expect(r.state.faceUp.p0).toHaveLength(1);
  });
});

describe('拍铃', () => {
  it('拍对：开判定窗口，窗口结束收走所有明牌，由他接着翻', () => {
    let s = withTops(start(3), [S('tea', 2), S('haw', 1), S('tea', 2, 1)]);
    let r = applyBellAction(s, 'p1', { type: 'ring' }, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('RING_WINDOW');
    r = handleBellTimeout(r.state, 1000 + RING_WINDOW_MS, seededRng(1));
    if (!r.ok) throw new Error();
    s = r.state;
    expect(r.events[0]).toMatchObject({ type: 'RING_WON', playerId: 'p1', count: 3, reason: 'pair' });
    expect(s.piles.p1).toHaveLength(21);
    expect(Object.values(s.faceUp).every((f) => f.length === 0)).toBe(true);
    expect(s.phase).toBe('COLLECT');
    r = handleBellTimeout(s, 5000, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.currentId).toBe('p1');
    expect(r.state.phase).toBe('PLAY');
  });
  it('窗口内几乎同时拍：按到达时间减去网络延迟判先后', () => {
    const s = withTops(start(3), [RUSH, null, null]);
    let r = applyBellAction(s, 'p0', { type: 'ring', latencyMs: 0 }, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    // p2 晚到 60 毫秒，但他的网络单程慢 100 毫秒 → 实际更早
    r = applyBellAction(r.state, 'p2', { type: 'ring', latencyMs: 100 }, 1060, seededRng(1));
    if (!r.ok) throw new Error();
    r = handleBellTimeout(r.state, 1000 + RING_WINDOW_MS, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.events[0]).toMatchObject({ type: 'RING_WON', playerId: 'p2', rivals: ['p0'] });
    // p2 等效 960，p0 等效 1000：p0 慢 40 毫秒
    expect(r.events[0]).toMatchObject({ marginMs: 40, lags: { p0: 40 } });
  });
  it('三个人同窗口：每个对手各自慢多少毫秒，赢家的反应时间从最后一次翻牌算起', () => {
    let s = start(3);
    const fl = applyBellAction(s, s.currentId!, { type: 'flip' }, 500, seededRng(2));
    if (!fl.ok) throw new Error();
    s = withTops(fl.state, [RUSH, null, null]);
    let r = applyBellAction(s, 'p1', { type: 'ring', latencyMs: 0 }, 900, seededRng(1));
    if (!r.ok) throw new Error();
    r = applyBellAction(r.state, 'p0', { type: 'ring', latencyMs: 0 }, 930, seededRng(1));
    if (!r.ok) throw new Error();
    r = applyBellAction(r.state, 'p2', { type: 'ring', latencyMs: 0 }, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    r = handleBellTimeout(r.state, 900 + RING_WINDOW_MS, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.events[0]).toMatchObject({ type: 'RING_WON', playerId: 'p1', rivals: ['p0', 'p2'], lags: { p0: 30, p2: 100 }, reactionMs: 400 });
  });
  it('延迟补偿有上限，不能靠谎报延迟抢先', () => {
    const s = withTops(start(2), [RUSH, null]);
    // 真实延迟 100ms 的 p0 → 等效 900；谎报 99999 的 p1 最多补偿 150 → 等效 960
    let r = applyBellAction(s, 'p0', { type: 'ring', latencyMs: 100 }, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    r = applyBellAction(r.state, 'p1', { type: 'ring', latencyMs: 99999 }, 1110, seededRng(1));
    if (!r.ok) throw new Error();
    r = handleBellTimeout(r.state, 1200, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.events[0]).toMatchObject({ playerId: 'p0' });
  });
  it('拍错：给其他每人一张', () => {
    const s = withTops(start(3), [S('tea', 2), S('haw', 1), null]);
    const r = applyBellAction(s, 'p1', { type: 'ring' }, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.events[0]).toMatchObject({ type: 'RING_WRONG', playerId: 'p1', reason: 'none' });
    expect(r.state.piles.p1).toHaveLength(16);
    expect(r.state.piles.p0).toHaveLength(19);
    expect(r.state.piles.p2).toHaveLength(19);
  });
  it('老板盯着时，有对子也算拍错', () => {
    const s = withTops(start(3), [S('tea', 2), S('tea', 2, 1), BOSS]);
    const r = applyBellAction(s, 'p0', { type: 'ring' }, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.events[0]).toMatchObject({ type: 'RING_WRONG', reason: 'boss' });
  });
  it('牌输光出局，只剩一人获胜', () => {
    let s = withTops(start(2), [S('tea', 2), S('haw', 1)]);
    s = { ...s, piles: { p0: [], p1: s.piles.p1! }, faceUp: { p0: [], p1: [S('haw', 1)] } };
    s = { ...s, faceUp: { p0: [S('tea', 1)], p1: [S('haw', 1)] } };
    const r = applyBellAction(s, 'p0', { type: 'ring' }, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('GAME_OVER');
    expect(r.state.winnerId).toBe('p1');
  });
  it('时间到：牌最多的人赢', () => {
    const s = { ...start(3), endsAt: 1000 };
    const r = handleBellTimeout(s, 1000, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.phase).toBe('GAME_OVER');
    expect(r.events.at(-1)).toMatchObject({ type: 'GAME_OVER', reason: 'time' });
  });
  it('离开的人手牌分给其他人，回合不卡住', () => {
    const r = removeBellPlayer(start(3), 'p0', 0, seededRng(1));
    if (!r.ok) throw new Error();
    expect(r.state.currentId).toBe('p1');
    expect(r.state.piles.p1!.length + r.state.piles.p2!.length).toBe(54);
  });
});

describe('视图与电脑玩家', () => {
  it('视图不含任何人的牌堆内容，只有张数', () => {
    const s = start(3);
    const json = JSON.stringify(buildBellView(s, 'p0', 0));
    for (const card of s.piles.p1!) expect(json.includes(`"${card.id}"`)).toBe(false);
    expect(json.includes('"piles"')).toBe(false);
  });
  it('电脑玩家：该拍的时候拍，老板在场不拍（高手）', () => {
    const rng = seededRng(5);
    const pair = buildBellView(withTops(start(3), [S('tea', 2), S('tea', 2, 1), null]), 'p2', 0);
    let rang = 0;
    for (let i = 0; i < 200; i += 1) if (bellReaction(pair, 'hard', rng, true)) rang += 1;
    expect(rang).toBeGreaterThan(180);
    const boss = buildBellView(withTops(start(3), [S('tea', 2), S('tea', 2, 1), BOSS]), 'p2', 0);
    let fooled = 0;
    for (let i = 0; i < 400; i += 1) if (bellReaction(boss, 'hard', rng, true)) fooled += 1;
    expect(fooled).toBeLessThan(40);
  });
  it('操作解析', () => {
    expect(parseBellAction({ type: 'ring', latencyMs: 'x' })).toEqual({ type: 'ring', latencyMs: 0 });
    expect(parseBellAction({ type: 'steal' })).toBeNull();
  });
});
