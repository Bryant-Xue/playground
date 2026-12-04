/**
 * 游泳31「高手」电脑玩家每次决策的耗时（服务端是单线程，决策期间整个进程都卡着）。
 *   npx tsx scripts/bench-swim.ts [局数=6]
 * 输出每种桌型（2 / 4 / 8 人，全是高手）的 p50 / p95 / 最大值，单位毫秒。
 */
import { performance } from 'node:perf_hooks';
import { applySwimAction, buildSwimView, createSwimGame, decideSwim, handleSwimTimeout, seededRng, type SwimState } from '../packages/shared/src/index.js';

const games = Number(process.argv[2] ?? 6);
const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
for (const n of [2, 4, 8]) {
  const times: number[] = [];
  for (let g = 0; g < games; g += 1) {
    const rng = seededRng(1000 * n + g);
    const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nickname: `p${i}` }));
    const created = createSwimGame({ players, rng, now: 0, config: { lives: 2 } as never });
    if (!created.ok) throw new Error(JSON.stringify(created));
    let state = created.state as SwimState;
    let now = 0;
    for (let guard = 0; guard < 20000 && state.phase !== 'GAME_OVER'; guard += 1) {
      now += 1000;
      if (state.phase === 'SHOWDOWN') {
        const r = handleSwimTimeout(state, now, rng);
        if (r.ok) state = r.state as SwimState;
        continue;
      }
      const id = state.currentId!;
      const view = buildSwimView(state, id, now);
      const t0 = performance.now();
      const action = decideSwim(view, 'hard', rng)!;
      times.push(performance.now() - t0);
      const r = applySwimAction(state, id, action, now, rng);
      if (!r.ok) throw new Error(JSON.stringify(r));
      state = r.state as SwimState;
    }
  }
  times.sort((a, b) => a - b);
  console.log(`${n} 人：${times.length} 次决策  p50 ${pct(times, 0.5).toFixed(1)}ms  p95 ${pct(times, 0.95).toFixed(1)}ms  最大 ${times.at(-1)!.toFixed(1)}ms`);
}
