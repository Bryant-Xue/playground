import { describe, expect, it } from 'vitest';
import {
  applyUnoAction,
  buildUnoView,
  canPlayUnoCard,
  createUnoDeck,
  createUnoGame,
  decideUno,
  handleUnoTimeout,
  parseUnoAction,
  removeUnoPlayer,
  seededRng,
  type UnoCard,
  type UnoState,
} from '../src/index.js';

const P4 = [
  { id: 'a', nickname: '甲' },
  { id: 'b', nickname: '乙' },
  { id: 'c', nickname: '丙' },
  { id: 'd', nickname: '丁' },
];

const P2 = P4.slice(0, 2);

describe('UNO 牌组与合法性', () => {
  it('标准牌组恰好 108 张且 ID 唯一', () => {
    const deck = createUnoDeck(seededRng(42));
    expect(deck).toHaveLength(108);
    expect(new Set(deck.map((c) => c.id)).size).toBe(108);
    const wilds = deck.filter((c) => c.type === 'wild');
    expect(wilds).toHaveLength(8);
  });

  it('同色 / 同点 / 万能牌可出，叠加规则正确', () => {
    const topRed5: UnoCard = { id: 'r5', type: 'color', color: 'red', value: '5' };
    const redDraw2: UnoCard = { id: 'rd2', type: 'color', color: 'red', value: 'draw2' };
    const blue5: UnoCard = { id: 'b5', type: 'color', color: 'blue', value: '5' };
    const blueDraw2: UnoCard = { id: 'bd2', type: 'color', color: 'blue', value: 'draw2' };
    const green9: UnoCard = { id: 'g9', type: 'color', color: 'green', value: '9' };
    const wild: UnoCard = { id: 'w1', type: 'wild', wildType: 'wild', chosenColor: null };
    const wild4: UnoCard = { id: 'w4', type: 'wild', wildType: 'wild_draw4', chosenColor: null };

    expect(canPlayUnoCard(blue5, topRed5, 'red', 0, true)).toBe(true);
    expect(canPlayUnoCard(green9, topRed5, 'red', 0, true)).toBe(false);
    expect(canPlayUnoCard(wild, topRed5, 'red', 0, true)).toBe(true);

    // 罚抽时：关闭叠加不能出牌
    expect(canPlayUnoCard(blueDraw2, redDraw2, 'red', 2, false)).toBe(false);
    // 开启叠加：+2 可叠 +2 或 +4，+4 只能叠 +4
    expect(canPlayUnoCard(blueDraw2, redDraw2, 'red', 2, true)).toBe(true);
    expect(canPlayUnoCard(wild4, redDraw2, 'red', 2, true)).toBe(true);
    expect(canPlayUnoCard(wild, redDraw2, 'red', 2, true)).toBe(false);
    expect(canPlayUnoCard(blueDraw2, wild4, 'red', 4, true)).toBe(false);
    expect(canPlayUnoCard(wild4, wild4, 'red', 4, true)).toBe(true);
  });
});

describe('UNO 规则引擎', () => {
  it('发牌后手牌与牌堆守恒，首张弃牌非万能牌，视图隔离他人手牌', () => {
    const res = createUnoGame(P4, { handSize: 7 }, seededRng(1), 1000);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const s = res.state;
    expect(s.discardPile).toHaveLength(1);
    expect(s.discardPile[0]!.type).toBe('color');
    const total = s.drawPile.length + s.discardPile.length + s.seats.reduce((n, x) => n + x.hand.length, 0);
    expect(total).toBe(108);

    const viewA = buildUnoView(s, 'a', 1000);
    expect(viewA.myHand).toHaveLength(7);
    expect(viewA.seats.every((seat) => !('hand' in seat))).toBe(true);
  });

  it('2 人局反转等效跳过，当前玩家继续行动', () => {
    const base = createUnoGame(P2, { handSize: 5 }, seededRng(2), 1000);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const rev: UnoCard = { id: 'rev_1', type: 'color', color: 'red', value: 'reverse' };
    const top: UnoCard = { id: 'top_1', type: 'color', color: 'red', value: '3' };
    const state: UnoState = {
      ...base.state,
      currentIdx: 0,
      direction: 1,
      activeColor: 'red',
      pendingDraw: 0,
      discardPile: [top],
      seats: [
        { ...base.state.seats[0]!, hand: [rev, { id: 'r2', type: 'color', color: 'red', value: '2' }] },
        { ...base.state.seats[1]!, hand: [{ id: 'b2', type: 'color', color: 'blue', value: '2' }] },
      ],
    };
    const r = applyUnoAction(state, 'a', { type: 'play', cardId: 'rev_1' }, 2000, seededRng(3));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.direction).toBe(-1);
    expect(r.state.currentIdx).toBe(0);
    expect(r.events.some((e) => e.type === 'DIRECTION_REVERSED' && e.actedAsSkip)).toBe(true);
    expect(r.events.some((e) => e.type === 'UNO_CALLED' && e.playerId === 'a')).toBe(true);
  });

  it('出完最后一张立刻获胜；摸空牌堆自动洗入弃牌堆', () => {
    const base = createUnoGame(P2, { handSize: 5 }, seededRng(4), 1000);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const state: UnoState = {
      ...base.state,
      currentIdx: 0,
      direction: 1,
      activeColor: 'green',
      pendingDraw: 0,
      drawPile: [],
      discardPile: [
        { id: 'd1', type: 'color', color: 'red', value: '1' },
        { id: 'd2', type: 'color', color: 'blue', value: '2' },
        { id: 'd3', type: 'color', color: 'green', value: '7' },
      ],
      seats: [
        { ...base.state.seats[0]!, hand: [{ id: 'y9', type: 'color', color: 'yellow', value: '9' }] },
        { ...base.state.seats[1]!, hand: [{ id: 'g4', type: 'color', color: 'green', value: '4' }] },
      ],
    };
    // 甲无牌可出，摸牌触发弃牌堆重洗
    const r1 = applyUnoAction(state, 'a', { type: 'draw' }, 2000, seededRng(5));
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.events.some((e) => e.type === 'DECK_RECYCLED')).toBe(true);
    expect(r1.state.seats[0]!.hand).toHaveLength(2);
    expect(r1.state.currentIdx).toBe(1);

    // 乙打出最后一张绿 4 获胜
    const r2 = applyUnoAction(r1.state, 'b', { type: 'play', cardId: 'g4' }, 3000, seededRng(6));
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.state.phase).toBe('GAME_OVER');
    expect(r2.state.winnerId).toBe('b');
    expect(r2.state.standings[0]).toBe('b');
  });

  it('超时自动摸牌、玩家离开归还手牌、动作解析校验', () => {
    expect(parseUnoAction({ type: 'draw' })).toEqual({ type: 'draw' });
    expect(parseUnoAction({ type: 'play', cardId: 'x', chosenColor: 'purple' })).toBeNull();
    expect(parseUnoAction({ type: 'play', cardId: 'x', chosenColor: 'blue' })).toEqual({
      type: 'play',
      cardId: 'x',
      chosenColor: 'blue',
    });

    const init = createUnoGame(P2, {}, seededRng(10), 1000);
    expect(init.ok).toBe(true);
    if (!init.ok) return;
    const t = handleUnoTimeout(init.state, 5000, seededRng(11));
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    expect(t.events.some((e) => e.type === 'AUTO_ACTION')).toBe(true);

    const left = removeUnoPlayer(t.state, 'a', 6000);
    expect(left.ok).toBe(true);
    if (!left.ok) return;
    expect(left.state.phase).toBe('GAME_OVER');
    expect(left.state.winnerId).toBe('b');
  });

  it('电脑玩家整局模拟可稳定打完并决出胜者', () => {
    const rng = seededRng(99);
    const init = createUnoGame(P4, { handSize: 7, stackDraw: true }, rng, 1000);
    expect(init.ok).toBe(true);
    if (!init.ok) return;
    let state = init.state;
    let steps = 0;
    while (state.phase === 'TURN' && steps < 400) {
      const actor = state.seats[state.currentIdx]!.id;
      const view = buildUnoView(state, actor, 1000 + steps * 100);
      const action = decideUno(view, steps % 3 === 0 ? 'hard' : steps % 2 === 0 ? 'normal' : 'easy', rng);
      expect(action).not.toBeNull();
      const next = applyUnoAction(state, actor, action!, 1000 + steps * 100, rng);
      expect(next.ok).toBe(true);
      if (!next.ok) break;
      state = next.state;
      steps += 1;
    }
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).not.toBeNull();
  });
});
