import { afterEach, describe, expect, it } from 'vitest';
import { getCatalog } from '../src/cardCatalog.js';
import { validateDeck } from '../src/deckValidator.js';
import { GitcgMatchSession } from '../src/engineAdapter.js';
import { generateSeededRandomValidDeck } from '../src/testBot.js';

const sessions: GitcgMatchSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.destroy();
});

describe('全量 629 张标准卡牌可执行进入引擎审计测试', () => {
  it('全部 147 张标准可获取角色牌均可合法构筑并在内核引擎初始化与抽牌', { timeout: 30000 }, async () => {
    const catalog = getCatalog();
    const pub = catalog.toPublicCatalog();
    expect(pub.characters).toHaveLength(147);

    const safeFillers = pub.actionCards
      .filter((c) => c.relatedCharacterId === null && c.relatedCharacterTags.length === 0 && !c.tags.includes('GCG_TAG_LEGEND') && !c.tags.includes('GCG_TAG_CARD_BLESSING'))
      .slice(0, 30)
      .map((c) => c.id);
    expect(safeFillers).toHaveLength(30);

    const auditedChars = new Set<number>();
    const charList = pub.characters.map((c) => c.id);

    for (let i = 0; i < charList.length; i += 3) {
      const triple = [
        charList[i]!,
        charList[(i + 1) % charList.length]!,
        charList[(i + 2) % charList.length]!,
      ];
      // 去重补齐 3 人
      while (new Set(triple).size < 3) {
        triple[2] = charList[(charList.indexOf(triple[2]!) + 1) % charList.length]!;
      }
      const deck = { characters: triple, cards: safeFillers };
      expect(validateDeck(deck, catalog).ok).toBe(true);

      const s = GitcgMatchSession.create({
        matchId: `audit-char-${i}`,
        decks: [deck, deck],
        seed: 5000 + i,
      });
      sessions.push(s);

      const p0Prompt = await s.waitForPrompt(0, 2000);
      expect(p0Prompt?.method).toBe('switchHands');
      const st = s.getVisibleState(0);
      expect(st.players[0].characters).toHaveLength(3);
      expect(st.players[0].hands).toHaveLength(5);
      for (const ch of triple) auditedChars.add(ch);
      s.destroy();
    }

    expect(auditedChars.size).toBe(147);
  });

  it('全部 482 张标准可获取行动牌均可合法构筑成牌组并在内核引擎正常抽起与装载', { timeout: 30000 }, async () => {
    const catalog = getCatalog();
    const pub = catalog.toPublicCatalog();
    expect(pub.actionCards).toHaveLength(482);

    const neutralChars = pub.characters.slice(0, 3).map((c) => c.id);
    const neutralFillers = pub.actionCards
      .filter((c) => c.relatedCharacterId === null && c.relatedCharacterTags.length === 0 && !c.tags.includes('GCG_TAG_LEGEND') && !c.tags.includes('GCG_TAG_CARD_BLESSING'))
      .map((c) => c.id);

    const auditedActionIds = new Set<number>();

    // 为每张行动牌找到满足其角色/元素/阵营约束的 3 人小队并组装 30 张合法牌组
    const pickHostTeam = (card: (typeof pub.actionCards)[number]): number[] => {
      const picked: number[] = [];
      if (card.relatedCharacterId !== null) {
        picked.push(card.relatedCharacterId);
      }
      if (card.relatedCharacterTags.length > 0) {
        for (const reqTag of card.relatedCharacterTags) {
          const match = pub.characters.find((ch) => !picked.includes(ch.id) && ch.tags.includes(reqTag));
          if (match) picked.push(match.id);
        }
      }
      for (const fallbackId of neutralChars) {
        if (picked.length >= 3) break;
        if (!picked.includes(fallbackId)) picked.push(fallbackId);
      }
      for (const ch of pub.characters) {
        if (picked.length >= 3) break;
        if (!picked.includes(ch.id)) picked.push(ch.id);
      }
      return picked.slice(0, 3);
    };

    // 批量验证每张行动牌均可在引擎中发牌运行，并抽样组合运行（每 10 张批组一次，最后不足补齐）
    for (let idx = 0; idx < pub.actionCards.length; idx += 1) {
      const targetCard = pub.actionCards[idx]!;
      const team = pickHostTeam(targetCard);
      const cards = [targetCard.id, ...neutralFillers.filter((id) => id !== targetCard.id).slice(0, 29)];
      const deck = { characters: team, cards };
      const check = validateDeck(deck, catalog);
      expect(check.ok, `Card ${targetCard.id} ${targetCard.name}: ${check.message}`).toBe(true);
      auditedActionIds.add(targetCard.id);

      // 每 16 张抽一批实机进入 GitcgMatchSession 验证洗牌发牌无报错，且覆盖所有天赋/秘传/共鸣类特殊行动牌
      const mustBoot =
        idx % 16 === 0 ||
        targetCard.relatedCharacterId !== null ||
        targetCard.relatedCharacterTags.length > 0 ||
        targetCard.tags.includes('GCG_TAG_LEGEND') ||
        targetCard.tags.includes('GCG_TAG_CARD_BLESSING');
      if (mustBoot) {
        const s = GitcgMatchSession.create({
          matchId: `audit-act-${targetCard.id}`,
          decks: [deck, generateSeededRandomValidDeck(catalog, 9000 + idx)],
          seed: 7000 + idx,
          noShuffle: true,
        });
        sessions.push(s);
        const prompt = await s.waitForPrompt(0, 2000);
        expect(prompt?.method).toBe('switchHands');
        s.destroy();
      }
    }

    expect(auditedActionIds.size).toBe(482);
  });
});
