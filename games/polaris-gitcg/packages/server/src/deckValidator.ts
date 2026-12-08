/**
 * 标准 PvP 牌组合法性校验（锁定 v7.1.0）：
 *  - 恰好 3 名不重复且可在标准对战中获取的 v7.1.0 角色
 *  - 恰好 30 张可在标准对战中获取的 v7.1.0 行动牌
 *  - 同名牌最多 2 张；秘传牌（GCG_TAG_LEGEND）与祝圣牌（GCG_TAG_CARD_BLESSING）最多 1 张，且整副牌组最多 1 张秘传牌
 *  - 天赋牌校验关联角色必须在出战 3 人中；元素共鸣/阵营限定牌校验多重集角色标签匹配
 */
import type { DeckSpec, DeckValidationResult } from '@gitcg/shared';
import type { GitcgCatalog } from './cardCatalog.js';

const SINGLETON_TAGS = ['GCG_TAG_LEGEND', 'GCG_TAG_CARD_BLESSING'];

export function validateDeck(deck: DeckSpec, catalog: GitcgCatalog): DeckValidationResult {
  const characters = Array.isArray(deck?.characters) ? deck.characters : [];
  const cards = Array.isArray(deck?.cards) ? deck.cards : [];

  if (characters.length !== 3) {
    return { ok: false, code: 'INVALID_CHARACTER_COUNT', message: '牌组必须包含恰好 3 名角色' };
  }
  const uniqueChars = new Set(characters);
  if (uniqueChars.size !== 3) {
    return { ok: false, code: 'DUPLICATE_CHARACTER', message: '角色牌不能重复' };
  }

  const charTags: string[] = [];
  for (const chId of characters) {
    const execDef = catalog.charsById.get(chId);
    const meta = catalog.chsChars.get(chId);
    if (!execDef || !meta || typeof meta.shareId !== 'number') {
      return { ok: false, code: 'UNKNOWN_CHARACTER', message: `角色 ${chId} 在当前 v7.1.0 标准对战中不可用` };
    }
    charTags.push(...meta.tags);
  }

  if (cards.length !== 30) {
    return { ok: false, code: 'INVALID_CARD_COUNT', message: `行动牌必须为 30 张（当前 ${cards.length} 张）` };
  }

  const counts = new Map<number, number>();
  let legendCount = 0;

  for (const cardId of cards) {
    const execDef = catalog.actionCardsById.get(cardId);
    const meta = catalog.chsEntities.get(cardId);
    if (!execDef || !meta || typeof meta.shareId !== 'number') {
      return { ok: false, code: 'UNKNOWN_CARD', message: `行动牌 ${cardId} 在当前 v7.1.0 标准对战中不可用` };
    }

    const isLegend = meta.tags.includes('GCG_TAG_LEGEND');
    if (isLegend) {
      legendCount += 1;
      if (legendCount > 1) {
        return { ok: false, code: 'LEGEND_LIMIT_EXCEEDED', message: '每副牌组最多只能携带 1 张秘传牌' };
      }
    }

    const maxCopies = SINGLETON_TAGS.some((t) => meta.tags.includes(t)) ? 1 : 2;
    const nextCount = (counts.get(cardId) ?? 0) + 1;
    if (nextCount > maxCopies) {
      return { ok: false, code: 'COPY_LIMIT_EXCEEDED', message: `${meta.name} 最多只能携带 ${maxCopies} 张` };
    }
    counts.set(cardId, nextCount);

    if (meta.relatedCharacterId !== null && !uniqueChars.has(meta.relatedCharacterId)) {
      return { ok: false, code: 'MISSING_RELATED_CHARACTER', message: `${meta.name} 需要对应角色在牌组中` };
    }

    if (meta.relatedCharacterTags.length > 0) {
      const remaining = charTags.slice();
      for (const reqTag of meta.relatedCharacterTags) {
        const idx = remaining.indexOf(reqTag);
        if (idx === -1) {
          return { ok: false, code: 'MISSING_RELATED_TAG', message: `${meta.name} 不满足所需角色元素/阵营条件` };
        }
        remaining.splice(idx, 1);
      }
    }
  }

  return { ok: true, minVersion: 'v7.1.0' };
}
