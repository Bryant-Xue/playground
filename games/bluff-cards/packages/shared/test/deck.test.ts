/**
 * 牌库生成 / 洗牌 / 发牌计算 / 配置校验 的单元测试。
 */

import { describe, expect, it } from 'vitest';
import {
  buildDeck,
  computeDealPlan,
  countWilds,
  createSeededRng,
  dealCards,
  normalizeRanks,
  previewDeal,
  shuffle,
  sortHand,
} from '../src/deck.js';
import { DEFAULT_GAME_CONFIG, RANKS, type GameConfig } from '../src/types.js';

function config(patch: Partial<GameConfig> = {}): GameConfig {
  return { ...DEFAULT_GAME_CONFIG, ...patch };
}

describe('buildDeck 牌库生成', () => {
  it('1 副牌、全部点数、双王 = 54 张', () => {
    const deck = buildDeck(config({ deckCount: 1 }));
    expect(deck).toHaveLength(54);
  });

  it('每副牌中每个启用点数恰好 4 张', () => {
    const deck = buildDeck(config({ deckCount: 2 }));
    for (const rank of RANKS) {
      expect(deck.filter((card) => card.rank === rank)).toHaveLength(8);
    }
  });

  it('所有牌 id 全局唯一', () => {
    const deck = buildDeck(config({ deckCount: 10 }));
    expect(new Set(deck.map((card) => card.id)).size).toBe(deck.length);
  });

  it('多副牌按副数线性增长', () => {
    expect(buildDeck(config({ deckCount: 3 }))).toHaveLength(162);
    expect(buildDeck(config({ deckCount: 10 }))).toHaveLength(540);
  });

  it('自定义点数只生成选中的点数', () => {
    const deck = buildDeck(
      config({ deckCount: 1, enabledRanks: ['A', '2', '3', '4', '5'] }),
    );
    // 5 个点数 * 4 张 + 2 张王 = 22
    expect(deck).toHaveLength(22);
    const ranks = new Set(deck.map((card) => card.rank).filter(Boolean));
    expect([...ranks].sort()).toEqual(['2', '3', '4', '5', 'A'].sort());
  });

  it('关闭大小王后牌库中不存在万能牌', () => {
    const deck = buildDeck(
      config({ deckCount: 1, enableSmallJoker: false, enableBigJoker: false }),
    );
    expect(deck).toHaveLength(52);
    expect(deck.filter((card) => card.kind !== 'normal')).toHaveLength(0);
  });

  it('只启用小王时只有 1 张万能牌', () => {
    const deck = buildDeck(
      config({ deckCount: 2, enableSmallJoker: true, enableBigJoker: false }),
    );
    expect(deck.filter((card) => card.kind === 'small')).toHaveLength(2);
    expect(deck.filter((card) => card.kind === 'big')).toHaveLength(0);
    expect(countWilds(deck)).toBe(2);
  });

  it('非法副数会被夹到合法区间而不是抛错', () => {
    expect(buildDeck(config({ deckCount: 0 }))).toHaveLength(54);
    expect(buildDeck(config({ deckCount: 99 })).length).toBe(540);
  });
});

describe('shuffle 洗牌', () => {
  it('不改变元素集合与长度', () => {
    const deck = buildDeck(config({ deckCount: 1 }));
    const shuffled = shuffle(deck, createSeededRng(1));
    expect(shuffled).toHaveLength(deck.length);
    expect(new Set(shuffled.map((c) => c.id))).toEqual(new Set(deck.map((c) => c.id)));
  });

  it('不修改原数组', () => {
    const deck = buildDeck(config({ deckCount: 1 }));
    const before = deck.map((c) => c.id).join(',');
    shuffle(deck, createSeededRng(7));
    expect(deck.map((c) => c.id).join(',')).toBe(before);
  });

  it('相同种子得到相同顺序（可复现）', () => {
    const deck = buildDeck(config({ deckCount: 1 }));
    const a = shuffle(deck, createSeededRng(42)).map((c) => c.id);
    const b = shuffle(deck, createSeededRng(42)).map((c) => c.id);
    expect(a).toEqual(b);
  });

  it('能把每一张牌洗到任意位置（无偏性统计检验）', () => {
    const items = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const runs = 40_000;
    const rng = createSeededRng(2024);
    // counts[position][value]
    const counts = items.map(() => items.map(() => 0));
    for (let run = 0; run < runs; run += 1) {
      const result = shuffle(items, rng);
      result.forEach((value, position) => {
        counts[position]![value]! += 1;
      });
    }
    const expected = runs / items.length;
    for (const row of counts) {
      for (const count of row) {
        // 允许 ±10% 偏差，足以发现「恒定位置」或「只做一次交换」这类严重缺陷
        expect(count).toBeGreaterThan(expected * 0.9);
        expect(count).toBeLessThan(expected * 1.1);
      }
    }
  });
});

describe('computeDealPlan 发牌计算', () => {
  it('能整除时没有剩余牌', () => {
    expect(computeDealPlan(108, 2)).toEqual({ handSize: 54, leftover: 0 });
    expect(computeDealPlan(108, 6)).toEqual({ handSize: 18, leftover: 0 });
  });

  it('不能整除时余数被移出本局', () => {
    // 场景 22：发牌数量不能被人数整除
    expect(computeDealPlan(108, 5)).toEqual({ handSize: 21, leftover: 3 });
    expect(computeDealPlan(54, 4)).toEqual({ handSize: 13, leftover: 2 });
    expect(computeDealPlan(22, 6)).toEqual({ handSize: 3, leftover: 4 });
  });

  it('牌数少于人数时每人 0 张', () => {
    expect(computeDealPlan(3, 6)).toEqual({ handSize: 0, leftover: 3 });
  });
});

describe('dealCards 发牌', () => {
  it('等量随机发牌：每人张数相同，且不重复发同一张实体牌', () => {
    const deck = buildDeck(config({ deckCount: 2 }));
    const players = ['p1', 'p2', 'p3'];
    const { hands, discarded } = dealCards(deck, players, 'equal-random');
    expect(hands.p1).toHaveLength(36);
    expect(hands.p2).toHaveLength(36);
    expect(hands.p3).toHaveLength(36);
    expect(discarded).toHaveLength(0);
    const allIds = [
      ...hands.p1!.map((c) => c.id),
      ...hands.p2!.map((c) => c.id),
      ...hands.p3!.map((c) => c.id),
    ];
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it('等量随机发牌：多余的牌被移出本局', () => {
    const deck = buildDeck(config({ deckCount: 1 })); // 54 张
    const { hands, discarded } = dealCards(deck, ['a', 'b', 'c', 'd'], 'equal-random');
    expect(hands.a).toHaveLength(13);
    expect(discarded).toHaveLength(2);
  });

  it('完全相同手牌：所有人牌面与各点数数量完全一致', () => {
    // 场景 23
    const deck = shuffle(buildDeck(config({ deckCount: 2 })), createSeededRng(11));
    const players = ['p1', 'p2', 'p3', 'p4'];
    const { hands } = dealCards(deck, players, 'identical');
    const reference = hands.p1!;
    expect(reference).toHaveLength(27);
    const face = (c: { kind: string; rank: string | null }) => `${c.kind}:${c.rank}`;
    for (const player of players) {
      expect(hands[player]!.map(face)).toEqual(reference.map(face));
    }
    // 不同座位的复本 id 互不相同（收牌后同一手里不会出现重复 id）
    const all = players.flatMap((p) => hands[p]!.map((c) => c.id));
    expect(new Set(all).size).toBe(all.length);
  });

  it('完全相同手牌模式不会复制出牌库中不存在的牌', () => {
    const deck = buildDeck(config({ deckCount: 1 })); // 54 张
    const players = ['p1', 'p2', 'p3'];
    const { hands, discarded } = dealCards(deck, players, 'identical');
    const handSize = hands.p1!.length; // 18
    // 每人手牌 + 剩余 = 牌库总量
    expect(handSize + discarded.length).toBe(54);
    // 所有玩家手牌叠在一起的长度，不能超过「每人不重复」的前提
    expect(handSize * players.length + discarded.length).toBeGreaterThan(54);
    // 同一玩家内部不重复
    expect(new Set(hands.p1!.map((c) => c.id)).size).toBe(handSize);
  });

  it('发牌结果为深拷贝，修改一个人手牌不影响牌库', () => {
    const deck = buildDeck(config({ deckCount: 1 }));
    const { hands } = dealCards(deck, ['p1', 'p2'], 'identical');
    hands.p1!.pop();
    expect(hands.p2).toHaveLength(27);
    expect(deck).toHaveLength(54);
  });
});

describe('previewDeal 配置校验', () => {
  it('默认配置 4 人时合法', () => {
    const preview = previewDeal(DEFAULT_GAME_CONFIG, 4);
    expect(preview.valid).toBe(true);
    expect(preview.deckSize).toBe(108);
    expect(preview.handSize).toBe(27);
    expect(preview.leftover).toBe(0);
    expect(preview.errors).toEqual([]);
  });

  it('6 人 1 副牌：108 张的默认配置依然合法', () => {
    const preview = previewDeal(config({ deckCount: 1 }), 6);
    expect(preview.deckSize).toBe(54);
    expect(preview.handSize).toBe(9);
    expect(preview.valid).toBe(true);
  });

  it('每人不足 1 张牌时非法并给出具体原因', () => {
    // 1 副牌只启用 A 且关闭双王：4 张牌，6 个人分不够
    const preview = previewDeal(
      config({
        deckCount: 1,
        enabledRanks: ['A'],
        enableSmallJoker: false,
        enableBigJoker: false,
      }),
      6,
    );
    expect(preview.deckSize).toBe(4);
    expect(preview.handSize).toBe(0);
    expect(preview.valid).toBe(false);
    expect(preview.errors.join()).toContain('不足以');
  });

  it('刚好每人 1 张牌时合法（此时不再报「不足」）', () => {
    // 1 副牌只启用 A 且开启双王：6 张牌 / 6 人 = 每人 1 张
    const preview = previewDeal(config({ deckCount: 1, enabledRanks: ['A'] }), 6);
    expect(preview.deckSize).toBe(6);
    expect(preview.handSize).toBe(1);
    expect(preview.valid).toBe(true);
  });

  it('未启用任何点数时非法', () => {
    const preview = previewDeal(config({ enabledRanks: [] }), 2);
    expect(preview.valid).toBe(false);
    expect(preview.errors.join()).toContain('至少需要启用 1 个点数');
  });

  it('质疑时间必须是需求中列出的档位', () => {
    expect(previewDeal(config({ challengeSeconds: 7 }), 2).valid).toBe(false);
    expect(previewDeal(config({ challengeSeconds: 4 }), 2).valid).toBe(false);
    for (const seconds of [5, 8, 10, 15, 20]) {
      expect(previewDeal(config({ challengeSeconds: seconds }), 2).valid).toBe(true);
    }
  });

  it('人数不足或超员时非法', () => {
    expect(previewDeal(DEFAULT_GAME_CONFIG, 1).valid).toBe(false);
    expect(previewDeal(DEFAULT_GAME_CONFIG, 7).valid).toBe(false);
  });

  it('完全相同手牌模式下每人只有 1 张牌视为非法配置', () => {
    // 1 副牌只启用 A：6 张 / 6 人 = 每人 1 张
    const preview = previewDeal(
      config({
        deckCount: 1,
        enabledRanks: ['A'],
        enableSmallJoker: false,
        enableBigJoker: false,
        dealMode: 'identical',
      }),
      4,
    );
    expect(preview.handSize).toBe(1);
    expect(preview.valid).toBe(false);
    expect(preview.errors.join()).toContain('至少 2 张');
  });

  it('完全没有牌可用时提示剩余牌数', () => {
    const preview = previewDeal(
      config({ deckCount: 1, enabledRanks: ['A'], enableSmallJoker: false, enableBigJoker: false }),
      2,
    );
    expect(preview.deckSize).toBe(4);
    expect(preview.handSize).toBe(2);
    expect(preview.leftover).toBe(0);
    expect(preview.valid).toBe(true);
  });
});

describe('normalizeRanks 与 sortHand', () => {
  it('去重、过滤非法值并按标准顺序排序', () => {
    const result = normalizeRanks(['K', '3', 'K', 'A'] as never);
    expect(result).toEqual(['A', '3', 'K']);
  });

  it('手牌按点数升序、万能牌在最后', () => {
    const deck = buildDeck(config({ deckCount: 1 }));
    const picked = ['K', 'A', '5'].map((rank) =>
      deck.find((card) => card.rank === rank)!,
    );
    picked.push(deck.find((card) => card.kind === 'big')!);
    picked.push(deck.find((card) => card.kind === 'small')!);
    const sorted = sortHand(shuffle(picked, createSeededRng(3)));
    expect(sorted.map((c) => c.rank ?? c.kind)).toEqual([
      'A',
      '5',
      'K',
      'small',
      'big',
    ]);
  });

  it('排序是纯函数，不修改入参', () => {
    const deck = buildDeck(config({ deckCount: 1 })).slice(0, 5);
    const before = deck.map((c) => c.id).join();
    sortHand(deck);
    expect(deck.map((c) => c.id).join()).toBe(before);
  });
});
