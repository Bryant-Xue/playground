import { describe, expect, it } from 'vitest';
import { getCatalog } from '../src/cardCatalog.js';
import { generateSeededRandomValidDeck, runHeadlessSelfPlayMatch } from '../src/testBot.js';

describe('自动随机合法自博弈稳定性验证（绝不认输至自然终局）', () => {
  it('20 局随机全牌池自博弈 0 崩溃、0 死锁、0 非法提交且全部自然终局', { timeout: 30000 }, async () => {
    const catalog = getCatalog();
    const results = [];
    for (let i = 0; i < 20; i += 1) {
      const d0 = generateSeededRandomValidDeck(catalog, 10_000 + i * 2);
      const d1 = generateSeededRandomValidDeck(catalog, 10_001 + i * 2);
      const res = await runHeadlessSelfPlayMatch({
        matchId: `vitest-sp-${i}`,
        decks: [d0, d1],
        seed: 30_000 + i,
        maxSteps: 900,
        catalog,
      });
      expect(res.outcome, `Match ${i} failed: ${res.errorMessage}`).not.toBe('error');
      expect(res.outcome).not.toBe('timeout');
      results.push(res);
    }

    const decided = results.filter((r) => r.outcome === 'winner_0' || r.outcome === 'winner_1').length;
    expect(decided).toBeGreaterThan(0);
  });
});
