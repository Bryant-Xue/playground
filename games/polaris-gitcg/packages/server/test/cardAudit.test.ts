import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '@gitcg/shared';
import { getCatalog } from '../src/cardCatalog.js';
import { GitcgMatchSession } from '../src/engineAdapter.js';

describe('v7.1.0 全量卡牌审计与目录抽样可执行验证', () => {
  it('区分 155/147 角色、597/482 行动牌、566 衍生实体且零重复归类', () => {
    const catalog = getCatalog();
    const audit = catalog.audit();

    expect(audit.gameVersion).toBe('v7.1.0');
    expect(audit.executableCharacters).toBe(155);
    expect(audit.obtainableStandardCharacters).toBe(147);
    expect(audit.nonStandardCharacters).toBe(8);
    expect(audit.nonStandardCharacterDetails).toHaveLength(8);
    expect(audit.duplicateCharacterIds).toEqual([]);

    expect(audit.executableActionCards).toBe(597);
    expect(audit.obtainableStandardActionCards).toBe(482);
    expect(audit.nonDeckableActionCards).toBe(115);
    expect(audit.obtainableActionCardsByType).toEqual({ eventCard: 125, equipment: 269, support: 88 });
    expect(audit.nonDeckableActionCardsByType).toEqual({ eventCard: 70, equipment: 12, support: 33 });

    expect(audit.derivedEntities).toBe(566);
    expect(audit.derivedEntitiesByType).toEqual({ status: 260, combatStatus: 199, summon: 107 });
    expect(audit.totalEntities).toBe(1163);
    expect(audit.charEntityIdOverlap).toEqual([]);
    expect(audit.keywordsCount).toBe(149);
    expect(audit.shareIdCoverage).toEqual({ expected: 629, mapped: 629, missing: [] });
    expect(audit.missingChsCharacters).toEqual([]);
    expect(audit.missingChsActionCards).toEqual([]);
  });

  it('toPublicCatalog 包含全部 147 标准角色与 482 标准行动牌及关联实体', () => {
    const pub = getCatalog().toPublicCatalog();
    expect(pub.characters).toHaveLength(147);
    expect(pub.actionCards).toHaveLength(482);
    expect(pub.keywords).toHaveLength(149);
    const diluc = pub.characters.find((c) => c.id === 1301)!;
    expect(diluc.name).toBe('迪卢克');
    expect(diluc.englishName).toBe('Diluc');
    expect(diluc.skills.length).toBeGreaterThanOrEqual(3);
    expect(diluc.talentCardIds).toContain(213011);
  });

  it('抽样涵盖七元素全部标准角色与多种行动牌并可在核心引擎真实开局', async () => {
    const pub = getCatalog().toPublicCatalog();
    // 从七个元素各挑选 2 名标准角色共 14 名 + 多种通用/天赋/武器/圣遗物/料理/秘传行动牌
    const sampledCharIds: number[] = [];
    for (let el = 1; el <= 7; el += 1) {
      const ofEl = pub.characters.filter((c) => c.element === el);
      expect(ofEl.length).toBeGreaterThanOrEqual(2);
      sampledCharIds.push(ofEl[0]!.id, ofEl[ofEl.length - 1]!.id);
    }

    const universalPool = pub.actionCards.filter(
      (a) =>
        a.relatedCharacterId === null &&
        a.relatedCharacterTags.length === 0 &&
        !a.tags.includes('GCG_TAG_LEGEND') &&
        !a.tags.includes('GCG_TAG_CARD_BLESSING'),
    );
    const diverseDeckCards = [
      ...universalPool.slice(0, 14).flatMap((a) => [a.id, a.id]),
      333001, // 绝云锅巴（料理）
      330012, // 「沙中遗事」（秘传）
    ];

    for (let i = 0; i + 2 < sampledCharIds.length; i += 3) {
      const triad = [sampledCharIds[i]!, sampledCharIds[i + 1]!, sampledCharIds[i + 2]!];
      const session = GitcgMatchSession.create({
        matchId: `sample-${i}`,
        decks: [
          { characters: triad, cards: diverseDeckCards },
          { characters: PRESET_DECKS[1]!.deck.characters, cards: PRESET_DECKS[1]!.deck.cards },
        ],
        seed: 2026 + i,
      });
      const prompt = await session.waitForPrompt(0);
      expect(prompt?.method).toBe('switchHands');
      session.destroy();
    }
  });
});
