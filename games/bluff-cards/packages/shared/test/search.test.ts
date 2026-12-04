import { describe, expect, it } from 'vitest';
import {
  buildView,
  createBotMemory,
  createGame,
  createSeededRng,
  DEFAULT_GAME_CONFIG,
  playCards,
  searchBestAction,
  type GameState,
} from '../src/index.js';

describe('前瞻搜索', () => {
  it('对手打出最后的牌时，最佳操作是揭牌（不揭他就赢了）', () => {
    const created = createGame({
      players: [{ id: 'a', nickname: 'A' }, { id: 'b', nickname: 'B' }],
      config: { ...DEFAULT_GAME_CONFIG, deckCount: 1 },
      rng: createSeededRng(3),
      now: 0,
      fixedSeats: true,
    });
    if (!created.ok) throw new Error('开局失败');
    const a = created.state.hands.a!;
    const state: GameState = { ...created.state, currentPlayerId: 'a', hands: { ...created.state.hands, a: a.slice(0, 2) } };
    const played = playCards(state, 'a', a.slice(0, 2).map((c) => c.id), 'Q', 1);
    if (!played.ok) throw new Error(played.error.message);
    const view = { ...buildView(played.state, 'b', 2), config: state.config };
    const result = searchBestAction(view, createBotMemory(), createSeededRng(3), { samples: 12, timeBudgetMs: 3000 });
    expect(result?.best.action.type).toBe('challenge');
    expect(result!.candidates.every((c) => c.winRate >= 0 && c.winRate <= 1 && c.samples > 0)).toBe(true);
  });

  it('只看自己能知道的信息：不同的真实对手手牌不影响搜索结果', () => {
    const make = (seed: number) => {
      const created = createGame({
        players: [{ id: 'a', nickname: 'A' }, { id: 'b', nickname: 'B' }],
        config: { ...DEFAULT_GAME_CONFIG, deckCount: 1 },
        rng: createSeededRng(seed),
        now: 0,
        fixedSeats: true,
      });
      if (!created.ok) throw new Error('开局失败');
      return created.state;
    };
    const s1 = make(5);
    // 把 a 的手牌换成另一副排列，b 的视图（自己的手牌 + 公开信息）保持不变
    const s2: GameState = { ...s1, hands: { ...s1.hands, a: s1.hands.a!.slice().reverse() }, currentPlayerId: 'b' };
    const s1b: GameState = { ...s1, currentPlayerId: 'b' };
    const r1 = searchBestAction({ ...buildView(s1b, 'b', 0), config: s1.config }, createBotMemory(), createSeededRng(9), { samples: 6, timeBudgetMs: 5000 });
    const r2 = searchBestAction({ ...buildView(s2, 'b', 0), config: s2.config }, createBotMemory(), createSeededRng(9), { samples: 6, timeBudgetMs: 5000 });
    expect(r1!.candidates.map((c) => [c.label, c.winRate])).toEqual(r2!.candidates.map((c) => [c.label, c.winRate]));
  });
});
