import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '@gitcg/shared';
import { getCatalog } from '../src/cardCatalog.js';
import { validateDeck } from '../src/deckValidator.js';

describe('七圣召唤 v7.1.0 卡牌数据库与牌组校验', () => {
  const catalog = getCatalog();

  it('导入全量 v7.1.0 卡牌，无缺失本地化且无重复 ID', () => {
    const report = catalog.audit();
    expect(report.gameVersion).toBe('v7.1.0');
    expect(report.executableCharacters).toBe(155);
    expect(report.uniqueCharacterIds).toBe(155);
    expect(report.executableActionCards).toBe(597);
    expect(report.derivedEntities).toBe(566);
    expect(report.totalEntities).toBe(1163);
    expect(report.uniqueEntityIds).toBe(1163);
    expect(report.obtainableStandardCharacters).toBe(147);
    expect(report.obtainableStandardActionCards).toBe(482);
    expect(report.missingChsCharacters).toEqual([]);
    expect(report.missingChsActionCards).toEqual([]);
    expect(report.duplicateCharacterIds).toEqual([]);
    expect(report.duplicateEntityIds).toEqual([]);
  });

  it('内置预设牌组全部通过标准 PvP 合法性校验', () => {
    for (const preset of PRESET_DECKS) {
      const res = validateDeck(preset.deck, catalog);
      expect(res.ok, `${preset.id}: ${res.message}`).toBe(true);
    }
  });

  it('拒绝各种非法牌组（人数/重复/张数/超限/秘传数量/天赋与共鸣条件不满足/未知ID）', () => {
    const valid = PRESET_DECKS[0]!.deck;

    expect(validateDeck({ characters: [1301, 1103], cards: valid.cards }, catalog).code).toBe('INVALID_CHARACTER_COUNT');
    expect(validateDeck({ characters: [1301, 1301, 1103], cards: valid.cards }, catalog).code).toBe('DUPLICATE_CHARACTER');
    expect(validateDeck({ characters: [999999, 1301, 1103], cards: valid.cards }, catalog).code).toBe('UNKNOWN_CHARACTER');
    expect(validateDeck({ characters: valid.characters, cards: valid.cards.slice(0, 29) }, catalog).code).toBe('INVALID_CARD_COUNT');

    const threeCopies = [valid.cards[0]!, valid.cards[0]!, valid.cards[0]!, ...valid.cards.slice(3)];
    expect(validateDeck({ characters: valid.characters, cards: threeCopies }, catalog).code).toBe('COPY_LIMIT_EXCEEDED');

    // 找到两张秘传牌和一张天赋牌验证限制
    const legends = [...catalog.actionCardsById.values()]
      .filter((c) => {
        const m = catalog.chsEntities.get(c.id);
        return m && typeof m.shareId === 'number' && m.tags.includes('GCG_TAG_LEGEND');
      })
      .map((c) => c.id);
    expect(legends.length).toBeGreaterThanOrEqual(2);
    const twoLegends = [legends[0]!, legends[1]!, ...valid.cards.slice(2)];
    expect(validateDeck({ characters: valid.characters, cards: twoLegends }, catalog).code).toBe('LEGEND_LIMIT_EXCEEDED');

    // 找一张关联甘雨(1101)的天赋牌塞入不含甘雨的牌组
    const ganyuTalent = [...catalog.actionCardsById.values()].find((c) => {
      const m = catalog.chsEntities.get(c.id);
      return m && typeof m.shareId === 'number' && m.relatedCharacterId === 1101;
    });
    expect(ganyuTalent).toBeDefined();
    expect(
      validateDeck({ characters: [1301, 1103, 1201], cards: [ganyuTalent!.id, ...valid.cards.slice(1)] }, catalog).code,
    ).toBe('MISSING_RELATED_CHARACTER');

    // 找一张双冰共鸣等需要同标签角色的牌塞入单色队伍
    const resonance = [...catalog.actionCardsById.values()].find((c) => {
      const m = catalog.chsEntities.get(c.id);
      return m && typeof m.shareId === 'number' && m.relatedCharacterTags.length >= 2;
    });
    expect(resonance).toBeDefined();
    expect(
      validateDeck({ characters: [1301, 1103, 1201], cards: [resonance!.id, ...valid.cards.slice(1)] }, catalog).code,
    ).toBe('MISSING_RELATED_TAG');
  });
});
