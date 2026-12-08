/**
 * 确定性随机数与服务端安全种子生成：
 *  - 联机对局种子必须由 node:crypto CSPRNG 在服务端生成，客户端无法预测或篡改
 *  - 测试环境可通过显式 seed 100% 复现整局（外置 PRNG 预洗牌 + noShuffle: true 规避上游 initPlayerState 的 Math.random()）
 */
import { randomInt } from 'node:crypto';

export function generateSecureSeed(): number {
  return randomInt(1, 2_147_483_646);
}

/** Mulberry32 可控伪随机数生成器 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 确定性 Fisher-Yates 洗牌 */
export function deterministicShuffle<T>(items: readonly T[], seed: number): T[] {
  const rand = createSeededRng(seed);
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
