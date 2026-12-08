/**
 * 自动化全量卡牌数据校验脚本（锁定 v7.1.0）：
 *  - 明确区分标准可获取卡牌、不可直接编入牌组的衍生行动牌、特殊角色、召唤物与状态实体
 *  - 检查 ID 唯一性、无重复归类、中文本地化覆盖率、share_id.json 覆盖率及内置预设牌组合法性
 */
import { PRESET_DECKS } from '../packages/shared/src/presets.ts';
import { getCatalog } from '../packages/server/src/cardCatalog.ts';
import { validateDeck } from '../packages/server/src/deckValidator.ts';
import { decodeDeckShareCode, encodeDeckShareCode } from '../packages/server/src/shareCode.ts';

const catalog = getCatalog();
const report = catalog.audit();

console.log('=== 七圣召唤 v7.1.0 全量卡牌数据校验报告 ===');
console.log(JSON.stringify(report, null, 2));

const presetChecks = PRESET_DECKS.map((p) => {
  const validation = validateDeck(p.deck, catalog);
  const encoded = encodeDeckShareCode(p.deck, catalog);
  const decoded = decodeDeckShareCode(encoded.code, catalog);
  const roundTripOk =
    JSON.stringify(decoded.deck.characters) === JSON.stringify(p.deck.characters) &&
    JSON.stringify(decoded.deck.cards) === JSON.stringify(p.deck.cards);
  return {
    id: p.id,
    name: p.name,
    ...validation,
    shareCode: encoded.code,
    roundTripOk,
  };
});

console.log('\n=== 内置牌组合法性与官方分享码校验 ===');
console.log(JSON.stringify(presetChecks, null, 2));

if (
  report.duplicateCharacterIds.length > 0 ||
  report.duplicateEntityIds.length > 0 ||
  report.charEntityIdOverlap.length > 0 ||
  report.missingChsCharacters.length > 0 ||
  report.missingChsActionCards.length > 0 ||
  report.shareIdCoverage.missing.length > 0 ||
  presetChecks.some((c) => !c.ok || !c.roundTripOk)
) {
  process.exit(1);
}
