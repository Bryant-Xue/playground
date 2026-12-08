/**
 * 确定性随机数与服务端安全种子生成：
 *  - 联机对局主种子使用 256-bit node:crypto CSPRNG（64 位十六进制字符串），客户端无法预测或篡改
 *  - 初始洗牌使用基于 SHA-256 CTR DRBG + 拒绝采样的无偏确定性 Fisher-Yates，规避上游 Math.random()
 *  - 上游 @gi-tcg/core 引擎接受正整数 minstd 种子 [1, 2147483646]（避开 0 不动点）
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';

const ENGINE_SEED_MAX = 2_147_483_646;

export function generateMatchSeedHex(): string {
  return randomBytes(32).toString('hex');
}

export function generateSecureSeed(): number {
  return randomInt(1, ENGINE_SEED_MAX + 1);
}

/** 将任意外部种子（256-bit 十六进制串或整数）稳定派生为 @gi-tcg/core 合法的 minstd 非零正整数种子 */
export function deriveEngineSeed(seedInput: number | string): number {
  if (typeof seedInput === 'number') {
    const abs = Math.abs(Math.trunc(seedInput));
    return (abs % ENGINE_SEED_MAX) + 1;
  }
  const digest = createHash('sha256').update(`${seedInput}:engine`).digest();
  return (digest.readUInt32BE(0) % ENGINE_SEED_MAX) + 1;
}

/** 基于 SHA-256 CTR + 拒绝采样的无偏确定性整型采样器 [0, bound) */
function createSha256Uniform(seedInput: number | string, salt: string): (bound: number) => number {
  let counter = 0;
  return (bound: number) => {
    if (bound <= 1) return 0;
    const maxUnbiased = Math.floor(0x1_0000_0000 / bound) * bound;
    while (true) {
      const block = createHash('sha256').update(`${seedInput}:${salt}:${counter++}`).digest();
      for (let offset = 0; offset <= block.length - 4; offset += 4) {
        const val = block.readUInt32BE(offset);
        if (val < maxUnbiased) {
          return val % bound;
        }
      }
    }
  };
}

/** Mulberry32 可控伪随机数生成器（保留兼容接口） */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 确定性无偏 Fisher-Yates 洗牌 */
export function deterministicShuffle<T>(items: readonly T[], seedInput: number | string, salt = ''): T[] {
  const nextInt = createSha256Uniform(seedInput, salt);
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = nextInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
