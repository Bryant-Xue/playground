import { afterEach, describe, expect, it } from 'vitest';
import {
  DICE_CODE,
  clearAssetPackOverrides,
  computeAssetCoverage,
  configureAssetBasePrefix,
  inferElementFromCharId,
  markAssetUrlBroken,
  registerAssetPack,
  resolveBoardAssets,
  resolveCardAsset,
  resolveCardThumbnailAsset,
  resolveCharacterAsset,
  resolveCharacterThumbnailAsset,
  resolveElementAsset,
  resolveSkillIconAsset,
  resolveSummonAsset,
  resolveWeaponAssetUrl,
} from '@gitcg/shared';
import { getCatalog } from '../src/cardCatalog.js';

afterEach(() => {
  clearAssetPackOverrides();
  configureAssetBasePrefix('');
});

describe('七圣召唤统一美术资源映射与覆盖率测试', () => {
  it('稳定 ID 资源解析支持本地矢量默认路径、自定义资源包批量替换及损坏链接自动回退', () => {
    configureAssetBasePrefix('/gitcg/');

    expect(inferElementFromCharId(1101)).toBe(DICE_CODE.CRYO);
    expect(inferElementFromCharId(1301)).toBe(DICE_CODE.PYRO);
    expect(inferElementFromCharId(1609)).toBe(DICE_CODE.GEO);

    const boardDefault = resolveBoardAssets('/gitcg/');
    expect(boardDefault.cardBackUrl).toBe('/gitcg/assets/card-back.svg');
    expect(boardDefault.boardBackgroundUrl).toBe('/gitcg/assets/board-bg.svg');
    expect(resolveElementAsset(DICE_CODE.PYRO, '/gitcg/').diceUrl).toBe('/gitcg/assets/dice/pyro.svg');
    expect(resolveWeaponAssetUrl('GCG_TAG_WEAPON_BOW', '/gitcg/')).toBe('/gitcg/assets/weapons/bow.svg');

    // 未配置外部立绘时回退为 placeholder，但不阻塞 UI 渲染
    expect(resolveCharacterAsset(1301).kind).toBe('placeholder');
    expect(resolveCardAsset(333001, '/gitcg/assets/icons/food.svg').kind).toBe('placeholder');
    expect(resolveSummonAsset(14011, '/gitcg/').url).toBe('/gitcg/assets/icons/summon.svg');

    // 批量注册自定义素材包（含缩略图与技能图标）
    registerAssetPack({
      packName: '测试自定义资源包',
      license: 'Custom Local Test',
      characterPortraits: { 1301: '/custom/diluc.webp' },
      cardArtworks: { 333001: '/custom/guoba.webp' },
      skillIcons: { 13011: '/custom/diluc_a.webp' },
      thumbnails: {
        characterPortraits: { 1301: '/custom/thumb_diluc.webp' },
        cardArtworks: { 333001: '/custom/thumb_guoba.webp' },
      },
      cardBackUrl: '/custom/back.webp',
    });
    expect(resolveCharacterAsset(1301, '/gitcg/')).toEqual({ kind: 'image', url: '/custom/diluc.webp', accent: '#fb7185' });
    expect(resolveCharacterThumbnailAsset(1301, '/gitcg/').url).toBe('/custom/thumb_diluc.webp');
    expect(resolveCardAsset(333001, undefined, '/gitcg/')).toEqual({ kind: 'image', url: '/custom/guoba.webp', accent: '#e0b25b' });
    expect(resolveCardThumbnailAsset(333001, undefined, '/gitcg/').url).toBe('/custom/thumb_guoba.webp');
    expect(resolveSkillIconAsset(13011, '/gitcg/').url).toBe('/custom/diluc_a.webp');
    expect(resolveBoardAssets('/gitcg/').cardBackUrl).toBe('/custom/back.webp');

    // 当图片加载失败标记损坏后，自动回退到原图或安全占位
    markAssetUrlBroken('/custom/thumb_diluc.webp');
    expect(resolveCharacterThumbnailAsset(1301, '/gitcg/').url).toBe('/custom/diluc.webp');
    markAssetUrlBroken('/custom/diluc.webp');
    expect(resolveCharacterAsset(1301, '/gitcg/').kind).toBe('placeholder');
  });

  it('13 类素材覆盖率统计严格区分外部正式立绘与本地矢量回退', () => {
    const pub = getCatalog().toPublicCatalog();
    const summonIds = Object.values(pub.derivedEntities).filter((e) => e.type === 'summon').map((e) => e.id);
    const statusIds = Object.values(pub.derivedEntities).filter((e) => e.type === 'status' || e.type === 'combatStatus').map((e) => e.id);
    const artifactIds = pub.actionCards.filter((c) => c.tags.includes('GCG_TAG_ARTIFACT')).map((c) => c.id);

    const cov = computeAssetCoverage({
      standardCharacterIds: pub.characters.map((c) => c.id),
      standardActionCardIds: pub.actionCards.map((c) => c.id),
      skillIds: pub.characters.flatMap((c) => c.skills.map((s) => s.id)),
      summonIds,
      statusIds,
      artifactCardIds: artifactIds,
    });

    expect(cov.items).toHaveLength(14);
    const elemItem = cov.items.find((i) => i.category === 'elementIcons')!;
    const diceItem = cov.items.find((i) => i.category === 'diceIcons')!;
    const charItem = cov.items.find((i) => i.category === 'characterPortraits')!;
    expect(elemItem.officialArtCount).toBe(9);
    expect(diceItem.officialArtCount).toBe(8);
    expect(charItem.totalExpected).toBe(147);
    expect(charItem.builtinVectorFallbackCount).toBe(147);
  });
});
