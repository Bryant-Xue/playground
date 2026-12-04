/** 贪心猪「高手」参数调优：坐标下降，目标 = 对 3 名普通（4 人桌）+ 对 1 名普通（2 人桌）的平均胜率 */
import { applyPigAction, buildPigView, createPigGame, decidePig, hardPig, HARD_PIG, pigCtx, seededRng, type PigState } from '../packages/shared/src/index.js';

type P = typeof HARD_PIG;
function play(n: number, params: P, seed: number, games: number, dice: 1 | 2): number {
  const rng = seededRng(seed);
  let wins = 0;
  for (let g = 0; g < games; g += 1) {
    const hardSeat = g % n;
    const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nickname: '' }));
    let s = (createPigGame({ players, rng, now: 0, config: { dice } }) as { ok: true; state: PigState }).state;
    while (s.phase !== 'GAME_OVER') {
      const id = s.currentId!;
      const v = buildPigView(s, id, 0);
      const t = id === `p${hardSeat}` ? hardPig(pigCtx(v), params) : decidePig(v, 'normal', rng)!.type;
      const r = applyPigAction(s, id, { type: t === 'hold' && !v.canHold ? 'roll' : t }, 0, rng);
      if (!r.ok) throw new Error(r.error.message);
      s = r.state;
    }
    if (s.winnerId === `p${hardSeat}`) wins += 1;
  }
  return wins / games;
}
const dice = (Number(process.argv[2] ?? 1) as 1 | 2);
const G = Number(process.argv[3] ?? 3000);
function score(p: P): number {
  return (play(4, p, 7, G, dice) * 4 + play(2, p, 9, G, dice) * 2 + play(6, p, 13, G / 2, dice) * 6) / 3;
}
let best = { ...HARD_PIG };
let bestScore = score(best);
console.log('start', bestScore.toFixed(3), best);
const grid: Record<keyof P, number[]> = {
  base1: [17, 19, 20, 21, 22, 23, 25],
  base2: [14, 16, 18, 20, 22],
  behindGain: [0, 0.08, 0.15, 0.22, 0.3, 0.4],
  aheadCut: [0, 0.06, 0.12, 0.2, 0.3],
  raceZone: [0, 8, 14, 18, 24, 30],
  wipeCut: [0, 0.4, 0.8, 1.2],
};
for (let pass = 0; pass < 2; pass += 1) {
  for (const key of Object.keys(grid) as (keyof P)[]) {
    if (dice === 1 && (key === 'base2' || key === 'wipeCut')) continue;
    if (dice === 2 && key === 'base1') continue;
    for (const v of grid[key]) {
      const cand = { ...best, [key]: v };
      const s = score(cand);
      if (s > bestScore + 0.004) {
        best = cand;
        bestScore = s;
        console.log('better', key, v, s.toFixed(3));
      }
    }
  }
}
console.log('final', bestScore.toFixed(3), JSON.stringify(best));
