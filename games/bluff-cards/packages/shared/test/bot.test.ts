import { describe, expect, it } from 'vitest';
import {
  advanceAfterReveal,
  applyChallenge,
  buildView,
  createBotMemory,
  createGame,
  createSeededRng,
  decideBotAction,
  handleTimeout,
  DEFAULT_GAME_CONFIG,
  hyperAtLeast,
  observeEvent,
  playCards,
  rememberOwnPlay,
  type BotLevel,
  type BotMemory,
  type Card,
  type GameConfig,
  type GameState,
  type RuleEvent,
  BOT_STYLES,
  lieRateOf,
  passTurn,
} from '../src/index.js';

describe('概率工具', () => {
  it('超几何分布边界正确', () => {
    expect(hyperAtLeast(10, 4, 3, 0)).toBe(1);
    expect(hyperAtLeast(10, 0, 3, 1)).toBe(0);
    expect(hyperAtLeast(10, 2, 3, 3)).toBe(0);
    // 10 张里 4 张红，抽 1 张红的概率 0.4
    expect(hyperAtLeast(10, 4, 1, 1)).toBeCloseTo(0.4, 5);
    // 全部抽完必定拿到
    expect(hyperAtLeast(10, 4, 10, 4)).toBeCloseTo(1, 5);
  });
});

/** 无头模拟一整局：所有座位都是电脑玩家 */
function simulate(levels: BotLevel[], seed: number, config: Partial<GameConfig> = {}) {
  const rng = createSeededRng(seed);
  const players = levels.map((_, i) => ({ id: `p${i}`, nickname: `P${i}` }));
  const created = createGame({
    players,
    config: { ...DEFAULT_GAME_CONFIG, deckCount: 1, ...config },
    rng,
    now: 0,
    fixedSeats: true,
  });
  if (!created.ok) throw new Error(created.error.message);
  let state: GameState = created.state;
  const memories: Record<string, BotMemory> = Object.fromEntries(players.map((p) => [p.id, createBotMemory()]));
  const feed = (events: RuleEvent[]) => {
    for (const event of events) for (const p of players) observeEvent(memories[p.id]!, event, p.id);
  };
  feed(created.events);
  const levelOf = (id: string) => levels[Number(id.slice(1))]!;
  let now = 0;
  let steps = 0;
  let lies = 0;
  let caught = 0;
  const st: Record<string, Record<string, number>> = {};
  const S = (id: string, k: string, v = 1) => { const l = levelOf(id); st[l] ??= {}; st[l]![k] = (st[l]![k] ?? 0) + v; };

  while (state.phase !== 'GAME_OVER') {
    steps += 1;
    if (steps > 5000) throw new Error('对局没有结束');
    now += 10;
    if (state.phase === 'TURN_TRANSITION') throw new Error('意外阶段');
    if (state.phase === 'PLAYER_TURN') {
      const id = state.currentPlayerId!;
      const view = { ...buildView(state, id, now), config: state.config };
      const action = decideBotAction(view, memories[id]!, levelOf(id), rng);
      if (action?.type === 'pass') {
        const result = passTurn(state, id, now);
        if (!result.ok) throw new Error(result.error.message);
        S(id, 'pass');
        state = result.state;
        feed(result.events);
        continue;
      }
      if (!action || action.type !== 'play') throw new Error('轮到出牌却没有出牌');
      const cards = view.yourHand.filter((c) => action.cardIds.includes(c.id)) as Card[];
      const result = playCards(state, id, action.cardIds, action.claimedRank, now);
      if (!result.ok) throw new Error(result.error.message);
      rememberOwnPlay(memories[id]!, cards);
      S(id, 'plays'); if (cards.some((c) => c.kind === 'normal' && c.rank !== action.claimedRank)) S(id, 'lies');
      S(id, state.round ? 'follow' : 'start');
      state = result.state;
      feed(result.events);
      continue;
    }
    if (state.phase === 'CHALLENGE_WINDOW') {
      // 抢答：所有能揭的人按随机先后「抢」，第一个想揭的人生效；
      // 没人揭时由下家直接跟牌关闭窗口（下家出完了就等倒计时结束）
      const eligible = state.challenge!.eligiblePlayerIds.slice().sort(() => rng() - 0.5);
      let done = false;
      for (const id of eligible) {
        const view = { ...buildView(state, id, now), config: state.config };
        const action = decideBotAction(view, memories[id]!, levelOf(id), rng);
        if (action?.type === 'challenge') {
          const result = applyChallenge(state, id, now);
          if (!result.ok) throw new Error(result.error.message);
          S(id, 'chal'); if (result.state.resolution?.lied) S(id, 'chalOk');
          state = result.state;
          feed(result.events);
          if (state.resolution) { S(state.resolution.collectorId!, 'collected', state.resolution.collectedCount);
            if (state.resolution.lied) caught += 1;
          }
          done = true;
          break;
        }
        if (action?.type === 'pass') {
          const result = passTurn(state, id, now);
          if (!result.ok) throw new Error(result.error.message);
          S(id, 'pass');
          state = result.state;
          feed(result.events);
          done = true;
          break;
        }
        if (action?.type === 'play') {
          const cards = view.yourHand.filter((c) => action.cardIds.includes(c.id)) as Card[];
          const result = playCards(state, id, action.cardIds, action.claimedRank, now);
          if (!result.ok) throw new Error(result.error.message);
          rememberOwnPlay(memories[id]!, cards);
          S(id, 'plays'); if (cards.some((c) => c.kind === 'normal' && c.rank !== action.claimedRank)) S(id, 'lies');
          S(id, 'follow');
          state = result.state;
          feed(result.events);
          done = true;
          break;
        }
      }
      if (!done) {
        const result = handleTimeout(state, 'CHALLENGE_WINDOW', '', state.challenge!.deadline + 1);
        if (!result.ok) throw new Error(result.error.message);
        state = result.state;
        feed(result.events);
      }
      continue;
    }
    if (state.phase === 'REVEAL_RESULT') {
      if (state.resolution?.lied) lies += 1;
      const result = advanceAfterReveal(state, now);
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
      feed(result.events);
      continue;
    }
    throw new Error(`意外阶段 ${state.phase}`);
  }
  return { winner: state.result!.winnerId, steps, lies, caught, st };
}

function winRate(levels: BotLevel[], seat: number, games: number, config?: Partial<GameConfig>): number {
  let wins = 0;
  for (let g = 0; g < games; g += 1) {
    // 轮换座位，消除座次影响
    const rotated = levels.map((_, i) => levels[(i + g) % levels.length]!);
    const target = (seat - g + levels.length * games) % levels.length;
    const { winner } = simulate(rotated, 1000 + g, config);
    if (winner === `p${target}`) wins += 1;
  }
  return wins / games;
}

describe.runIf(process.env.BOT_DIAG)('诊断', () => {
  it('胜率矩阵', () => {
    const L = ['easy', 'normal', 'hard'] as const;
    for (const a of L) for (const b of L) {
      const agg: Record<string, Record<string, number>> = {};
      for (let g = 0; g < 100; g += 1) { const r = simulate([a, b], g); for (const [l, o] of Object.entries(r.st)) for (const [k, v] of Object.entries(o)) { agg[l] ??= {}; agg[l]![k] = (agg[l]![k] ?? 0) + v; } }
      console.log(a, 'vs', b, winRate([a, b], 0, 200).toFixed(2), JSON.stringify(agg));
    }
  });
});

describe.runIf(process.env.BOT_TUNE)('调参', () => {
  it('sweep', () => {
    const base = { ...BOT_STYLES.hard };
    const variants: Record<string, Partial<typeof base>> = JSON.parse(process.env.BOT_TUNE!);
    for (const [name, v] of Object.entries(variants)) {
      Object.assign(BOT_STYLES.hard, base, v);
      const two = winRate(['hard', 'normal'], 0, 300);
      const four = winRate(['hard', 'normal', 'normal', 'normal'], 0, 300);
      console.log('TUNE', name, two.toFixed(3), four.toFixed(3));
    }
    Object.assign(BOT_STYLES.hard, base);
  });
});

describe('出牌习惯学习', () => {
  it('能学会「起手大把假牌、之后整把真牌跟上」的玩家', () => {
    const memory = createBotMemory();
    const play = (playerId: string, count: number): RuleEvent =>
      ({ type: 'CARDS_PLAYED', play: { playerId, claimedRank: 'K', claimedCount: count, at: 0 }, pileCount: 0 }) as RuleEvent;
    const reveal = (playerId: string, count: number, lied: boolean): RuleEvent =>
      ({
        type: 'REVEALED',
        resolution: { playerId, claimedRank: 'K', claimedCount: count, revealedCards: [], lied, challengerId: 'me', collectorId: lied ? playerId : 'me' },
        pileCount: 0,
        serverNow: 0,
      }) as unknown as RuleEvent;
    const before = { start: lieRateOf(memory, 'x', 'start', 4), repeat: lieRateOf(memory, 'x', 'repeat', 4) };
    for (let i = 0; i < 6; i += 1) {
      // 起手 4 张被揭：假的
      observeEvent(memory, play('x', 4), 'me');
      observeEvent(memory, reveal('x', 4, true), 'me');
      // 下一回合：他起手 1 张（没人揭），别人跟，之后他再整把跟 4 张被揭：真的
      observeEvent(memory, play('x', 1), 'me');
      observeEvent(memory, { type: 'NO_CHALLENGE', playerId: 'x', pileCount: 1 } as RuleEvent, 'me');
      observeEvent(memory, play('x', 4), 'me');
      observeEvent(memory, reveal('x', 4, false), 'me');
    }
    const after = { start: lieRateOf(memory, 'x', 'start', 4), repeat: lieRateOf(memory, 'x', 'repeat', 4) };
    // 起手大把：从先验的 0.3 学到明显更高；同回合再跟大把：从先验的 0.88 学到明显更低
    expect(after.start).toBeGreaterThan(before.start + 0.25);
    expect(after.repeat).toBeLessThan(before.repeat - 0.35);
    // 别的玩家没有被冤枉成同样的风格
    expect(lieRateOf(memory, 'y', 'start', 4)).toBeLessThan(after.start);
  });
});

describe('电脑玩家', () => {
  it('能识破不可能成立的宣称', () => {
    const config: GameConfig = { ...DEFAULT_GAME_CONFIG, deckCount: 1, enableBigJoker: false, enableSmallJoker: false };
    const created = createGame({
      players: [{ id: 'a', nickname: 'A' }, { id: 'b', nickname: 'B' }],
      config,
      rng: createSeededRng(7),
      now: 0,
      fixedSeats: true,
    });
    if (!created.ok) throw new Error('开局失败');
    // 手动构造：b 手里有全部 4 张 K，a 宣称打出 1 张 K
    const deck = [...created.state.hands.a!, ...created.state.hands.b!];
    const kings = deck.filter((c) => c.rank === 'K');
    const others = deck.filter((c) => c.rank !== 'K');
    const state: GameState = {
      ...created.state,
      currentPlayerId: 'a',
      hands: { a: others.slice(0, 10), b: [...kings, ...others.slice(10, 16)] },
    };
    const played = playCards(state, 'a', [state.hands.a![0]!.id], 'K', 1);
    if (!played.ok) throw new Error(played.error.message);
    for (const level of ['normal', 'hard'] as const) {
      const memory = createBotMemory();
      const view = { ...buildView(played.state, 'b', 2), config };
      expect(decideBotAction(view, memory, level, () => 0.99)).toEqual({ type: 'challenge' });
    }
  });

  it('对手打完最后一张时一定会揭', () => {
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
    expect(decideBotAction(view, createBotMemory(), 'hard', () => 0.5)).toEqual({ type: 'challenge' });
  });

  it('全电脑对局总能正常结束（各种人数与发牌模式）', () => {
    for (let seed = 0; seed < 40; seed += 1) {
      const count = 2 + (seed % 5);
      const levels = Array.from({ length: count }, (_, i) => (['easy', 'normal', 'hard'] as const)[(i + seed) % 3]);
      const config = seed % 4 === 0 ? { dealMode: 'identical' as const, deckCount: 2 } : { deckCount: 1 + (seed % 3) };
      const result = simulate(levels, seed, config);
      expect(result.winner).toMatch(/^p\d$/);
    }
  });

  it('高手明显强于新手，普通强于新手', () => {
    const hardVsEasy = winRate(['hard', 'easy'], 0, 160);
    const normalVsEasy = winRate(['normal', 'easy'], 0, 160);
    const hardVsNormal = winRate(['hard', 'normal'], 0, 160);
    console.log({ hardVsEasy, normalVsEasy, hardVsNormal });
    expect(hardVsEasy).toBeGreaterThan(0.85);
    expect(normalVsEasy).toBeGreaterThan(0.8);
    expect(hardVsNormal).toBeGreaterThan(0.65);
    // 多人桌：一个高手对三个普通，胜率要明显高于平均的 25%
    expect(winRate(['hard', 'normal', 'normal', 'normal'], 0, 120)).toBeGreaterThan(0.33);
  });
});
