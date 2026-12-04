/**
 * 无头模拟：用真实规则引擎跑很多局，统计各档电脑玩家的胜率。
 *
 * 电脑玩家在模拟里和线上完全一样：每一步只拿到自己那份视图（buildXxxView），
 * 通过 applyXxxAction 行动。随机数用种子，结果可复现。
 *
 * 用法：
 *   npx tsx scripts/simulate.ts swim 400        # 游泳31，每种桌型 400 局
 *   npx tsx scripts/simulate.ts pig 2000
 *   npx tsx scripts/simulate.ts all 300 --json  # 输出 JSON（写进 README 的表格就是它跑出来的）
 */
import {
  applyPigAction,
  applySwimAction,
  buildPigView,
  buildSwimView,
  createPigGame,
  createSwimGame,
  decidePig,
  decideSwim,
  handleSwimTimeout,
  seededRng,
  BOT_LEVEL_LABEL,
  applyBellAction,
  bellFlipDelay,
  bellReaction,
  buildBellView,
  createBellGame,
  handleBellTimeout,
  RING_WINDOW_MS,
  type BellState,
  type BotLevel,
  type PigConfig,
  type PigState,
  type Rng,
  type SwimConfig,
  type SwimState,
} from '../packages/shared/src/index.js';

type Level = Exclude<BotLevel, 'ai'>;

export function playSwim(levels: Level[], rng: Rng, config: Partial<SwimConfig> = {}): { winner: number; rounds: number; actions: number } {
  const players = levels.map((_, i) => ({ id: `p${i}`, nickname: `P${i}` }));
  const created = createSwimGame({ players, rng, now: 0, config });
  if (!created.ok) throw new Error(created.error.message);
  let state: SwimState = created.state;
  let now = 0;
  let actions = 0;
  for (let guard = 0; guard < 20000 && state.phase !== 'GAME_OVER'; guard += 1) {
    now += 1000;
    if (state.phase === 'SHOWDOWN') {
      const r = handleSwimTimeout(state, now, rng);
      if (!r.ok) throw new Error(r.error.message);
      state = r.state;
      continue;
    }
    const id = state.currentId!;
    const level = levels[Number(id.slice(1))]!;
    const view = buildSwimView(state, id, now);
    const action = decideSwim(view, level, rng)!;
    const r = applySwimAction(state, id, action, now, rng);
    if (!r.ok) throw new Error(`${level} 非法操作 ${JSON.stringify(action)}: ${r.error.message}`);
    state = r.state;
    actions += 1;
  }
  return { winner: state.winnerId ? Number(state.winnerId.slice(1)) : -1, rounds: state.round, actions };
}

export function playPig(levels: Level[], rng: Rng, config: Partial<PigConfig> = {}): { winner: number; turns: number; rolls: number } {
  const players = levels.map((_, i) => ({ id: `p${i}`, nickname: `P${i}` }));
  const created = createPigGame({ players, rng, now: 0, config });
  if (!created.ok) throw new Error(created.error.message);
  let state: PigState = created.state;
  let rolls = 0;
  for (let guard = 0; guard < 100000 && state.phase !== 'GAME_OVER'; guard += 1) {
    const id = state.currentId!;
    const level = levels[Number(id.slice(1))]!;
    const action = decidePig(buildPigView(state, id, 0), level, rng)!;
    if (action.type === 'roll') rolls += 1;
    const r = applyPigAction(state, id, action, 0, rng);
    if (!r.ok) throw new Error(r.error.message);
    state = r.state;
  }
  return { winner: state.winnerId ? Number(state.winnerId.slice(1)) : -1, turns: state.turnNo, rolls };
}

/** 夜市抢铃：用模拟时钟跑「谁先反应过来」 */
export function playBell(levels: Level[], rng: Rng, config: Record<string, unknown> = {}): { winner: number; flips: number; minutes: number } {
  const players = levels.map((_, i) => ({ id: `p${i}`, nickname: `P${i}` }));
  const created = createBellGame({ players, rng, now: 0, config });
  if (!created.ok) throw new Error(created.error.message);
  let state: BellState = created.state;
  let now = 0;
  let justFlipped = false;
  const lv = (id: string) => levels[Number(id.slice(1))]!;
  for (let guard = 0; guard < 20000 && state.phase !== 'GAME_OVER'; guard += 1) {
    if (state.phase !== 'PLAY') {
      now = Math.max(now, state.deadline ?? now);
      const r = handleBellTimeout(state, now, rng);
      if (!r.ok) throw new Error(r.error.message);
      state = r.state;
      justFlipped = false;
      continue;
    }
    const rings: { id: string; at: number }[] = [];
    for (const seat of state.seats) {
      if (state.out.includes(seat.id)) continue;
      const re = bellReaction(buildBellView(state, seat.id, now), lv(seat.id), rng, justFlipped);
      if (re) rings.push({ id: seat.id, at: now + re.delayMs });
    }
    rings.sort((a, b) => a.at - b.at);
    const cur = state.currentId!;
    const flipAt = Math.min(Math.max(now, state.flipReadyAt) + bellFlipDelay(lv(cur), rng), state.deadline ?? Infinity);
    if (rings.length && rings[0]!.at < flipAt) {
      const first = rings[0]!;
      now = first.at;
      let r = applyBellAction(state, first.id, { type: 'ring' }, now, rng);
      if (!r.ok) throw new Error(r.error.message);
      state = r.state;
      if (state.phase === 'RING_WINDOW') {
        for (const other of rings.slice(1)) {
          if (other.at - first.at > RING_WINDOW_MS) break;
          r = applyBellAction(state, other.id, { type: 'ring' }, other.at, rng);
          if (r.ok) state = r.state;
        }
      }
      justFlipped = false;
      continue;
    }
    now = flipAt;
    const r = flipAt >= (state.deadline ?? Infinity) ? handleBellTimeout(state, now, rng) : applyBellAction(state, cur, { type: 'flip' }, now, rng);
    if (!r.ok) throw new Error(r.error.message);
    state = r.state;
    justFlipped = true;
  }
  return { winner: state.winnerId ? Number(state.winnerId.slice(1)) : -1, flips: state.flips, minutes: now / 60000 };
}

interface Row {
  table: string;
  games: number;
  rates: Record<string, number>;
  avg: Record<string, number>;
}

function runTable(
  game: 'swim' | 'pig' | 'bell',
  levels: Level[],
  games: number,
  seed: number,
  config: Record<string, unknown> = {},
  focus?: Level,
): Row {
  const rng = seededRng(seed);
  const wins = levels.map(() => 0);
  let sumA = 0;
  let sumB = 0;
  for (let g = 0; g < games; g += 1) {
    // 每局轮换座位，消除座位偏差
    const shift = g % levels.length;
    const seated = levels.map((_, i) => levels[(i + shift) % levels.length]!);
    const res = game === 'swim' ? playSwim(seated, rng, config) : game === 'pig' ? playPig(seated, rng, config) : playBell(seated, rng, config);
    if (res.winner >= 0) wins[(res.winner + shift) % levels.length]! += 1;
    if ('flips' in res) {
      sumA += res.flips;
      sumB += res.minutes;
    } else if ('rounds' in res) {
      sumA += res.rounds;
      sumB += res.actions;
    } else {
      sumA += res.turns;
      sumB += res.rolls;
    }
  }
  const rates: Record<string, number> = {};
  if (focus) {
    const idx = levels.indexOf(focus);
    rates[BOT_LEVEL_LABEL[focus]] = wins[idx]! / games;
  } else {
    // 同档多人时合并统计（按人均）
    const byLevel = new Map<Level, { w: number; n: number }>();
    levels.forEach((l, i) => {
      const cur = byLevel.get(l) ?? { w: 0, n: 0 };
      cur.w += wins[i]!;
      cur.n += 1;
      byLevel.set(l, cur);
    });
    for (const [l, v] of byLevel) rates[BOT_LEVEL_LABEL[l]] = v.w / v.n / games;
  }
  const label = levels.map((l) => BOT_LEVEL_LABEL[l]).join('+');
  return {
    table: label,
    games,
    rates,
    avg:
      game === 'swim'
        ? { 轮数: sumA / games, 操作数: sumB / games }
        : game === 'pig'
          ? { 回合数: sumA / games, 掷骰数: sumB / games }
          : { 翻牌数: sumA / games, 分钟: sumB / games },
  };
}

function fmt(rows: Row[]): string {
  return rows
    .map((r) => {
      const rates = Object.entries(r.rates)
        .map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`)
        .join(' · ');
      const avg = Object.entries(r.avg)
        .map(([k, v]) => `${k} ${v.toFixed(1)}`)
        .join(' · ');
      return `  ${r.table.padEnd(26)} ${String(r.games).padStart(5)} 局  ${rates}   （平均 ${avg}）`;
    })
    .join('\n');
}

export function suite(game: 'swim' | 'pig' | 'bell', games: number): Row[] {
  const rows: Row[] = [];
  const levels: Level[] = ['easy', 'normal', 'hard'];
  // 1) 单挑：X 对 3 名「普通」（4 人桌，基准 25%）
  for (const l of levels) rows.push(runTable(game, [l, 'normal', 'normal', 'normal'], games, 11 + levels.indexOf(l), {}, l));
  // 2) 三档同桌（3 人桌，基准 33.3%）
  rows.push(runTable(game, ['easy', 'normal', 'hard'], games, 21));
  // 3) 6 人混战：各档两人（基准 16.7%）
  rows.push(runTable(game, ['easy', 'normal', 'hard', 'easy', 'normal', 'hard'], games, 31));
  // 4) 两人单挑：高手 vs 普通、普通 vs 新手
  rows.push(runTable(game, ['hard', 'normal'], games, 41));
  rows.push(runTable(game, ['normal', 'easy'], games, 51));
  if (game === 'pig') {
    rows.push({ ...runTable(game, ['easy', 'normal', 'hard'], games, 61, { dice: 2 }), table: '新手+普通+高手（双骰）' });
  }
  return rows;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*\//, ''));
if (isMain) {
  const which = process.argv[2] ?? 'all';
  const games = Number(process.argv[3] ?? 300);
  const json = process.argv.includes('--json');
  const result: Record<string, Row[]> = {};
  for (const g of ['swim', 'pig', 'bell'] as const) {
    if (which !== 'all' && which !== g) continue;
    const t0 = Date.now();
    result[g] = suite(g, g === 'swim' ? games : games * 4);
    if (!json) {
      console.log(`\n${{ swim: '游泳31', pig: '贪心猪', bell: '夜市抢铃' }[g]}（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
      console.log(fmt(result[g]!));
    }
  }
  if (json) console.log(JSON.stringify(result, null, 2));
}
