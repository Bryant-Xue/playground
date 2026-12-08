import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '@gitcg/shared';
import { getCatalog } from '../src/cardCatalog.js';
import { decodeDeckShareCode, encodeDeckShareCode } from '../src/shareCode.js';

describe('官方七圣召唤 v7.1.0 分享码编解码测试', () => {
  it('内置全部预设牌组均可编码为 51 字节标准 Base64 分享码并无损解码回原牌组', () => {
    const catalog = getCatalog();
    for (const preset of PRESET_DECKS) {
      const encoded = encodeDeckShareCode(preset.deck, catalog);
      expect(encoded.format).toBe('official-genshin-v7.1.0');
      expect(Buffer.from(encoded.code, 'base64').length).toBe(51);

      const decoded = decodeDeckShareCode(encoded.code, catalog);
      expect(decoded.format).toBe('official-genshin-v7.1.0');
      expect(decoded.validation.ok).toBe(true);
      expect(decoded.deck.characters).toEqual(preset.deck.characters);
      expect(decoded.deck.cards).toEqual(preset.deck.cards);
    }
  });

  it('自定义包含秘传/天赋/祝圣的合法牌组编解码一致且拒绝损坏/非法分享码', () => {
    const catalog = getCatalog();
    const base = PRESET_DECKS[0]!.deck;
    const customDeck = {
      characters: [1301, 1609, 1211], // 迪卢克 / 千织 / 芙宁娜
      cards: [
        ...base.cards.slice(0, 27),
        213011, // 流火焦灼（迪卢克天赋）
        331004, // 元素幻变：超导祝佑（祝圣）
        330012, // 「沙中遗事」（秘传）
      ],
    };

    const { code } = encodeDeckShareCode(customDeck, catalog);
    const decoded = decodeDeckShareCode(code, catalog);
    expect(decoded.validation.ok).toBe(true);
    expect(decoded.deck).toEqual(customDeck);

    expect(() => decodeDeckShareCode('not-valid-base64!!!', catalog)).toThrow();
    expect(() => decodeDeckShareCode('AAAA', catalog)).toThrow();
    // 修改首字节使其失真：要么抛出未知 shareId 异常，要么解码出与原牌组不一致/非法结果
    const raw = Buffer.from(code, 'base64');
    raw[2] = (raw[2]! + 123) & 0xff;
    let mutatedRejected = false;
    try {
      const res = decodeDeckShareCode(raw.toString('base64'), catalog);
      mutatedRejected = !res.validation.ok || JSON.stringify(res.deck) !== JSON.stringify(customDeck);
    } catch {
      mutatedRejected = true;
    }
    expect(mutatedRejected).toBe(true);
  });
});
