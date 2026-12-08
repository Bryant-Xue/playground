/**
 * 自动化卡牌数据校验脚本（锁定 v7.1.0）：
 *  - 统计应有与已导入角色牌、行动牌及衍生实体数量
 *  - 检查 ID 唯一性、中文本地化覆盖率、缺失项及内置预设牌组合法性
 */
import { PRESET_DECKS } from '../packages/shared/src/presets.ts';
import { getCatalog } from '../packages/server/src/cardCatalog.ts';
import { validateDeck } from '../packages/server/src/deckValidator.ts';

const catalog = getCatalog();
const report = catalog.audit();

console.log('=== 七圣召唤 v7.1.0 卡牌数据校验报告 ===');
console.log(JSON.stringify(report, null, 2));

const presetChecks = PRESET_DECKS.map((p) => ({
  id: p.id,
  name: p.name,
  ...validateDeck(p.deck, catalog),
}));
console.log('\n=== 内置牌组合法性校验 ===');
console.log(JSON.stringify(presetChecks, null, 2));

if (
  report.duplicateCharacterIds.length > 0 ||
  report.duplicateEntityIds.length > 0 ||
  report.missingChsCharacters.length > 0 ||
  report.missingChsActionCards.length > 0 ||
  presetChecks.some((c) => !c.ok)
) {
  process.exit(1);
}
