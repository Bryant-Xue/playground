/**
 * 七圣召唤 v7.1.0 内置合法测试/新手牌组（均严格符合 3 角色 + 30 行动牌规范）。
 */
import type { DeckSpec } from './protocol.js';

export interface PresetDeck {
  id: string;
  name: string;
  description: string;
  deck: DeckSpec;
}

const COMMON_30_CARDS: number[] = [
  321001, 321001, // 璃月港口
  322001, 322001, // 派蒙
  322002, 322002, // 凯瑟琳
  322003, 322003, // 蒂玛乌斯
  322004, 322004, // 瓦格纳
  322005, 322005, // 卯师傅
  322006, 322006, // 阿圆
  322007, 322007, // 提米
  332001, 332001, // 最好的伙伴！
  332002, 332002, // 换班时间
  332003, 332003, // 一掷乾坤
  332004, 332004, // 运筹帷幄
  332006, 332006, // 交给我吧！
  333003, 333003, // 莲花酥
  333005, 333005, // 甜甜花酿鸡
];

export const PRESET_DECKS: PresetDeck[] = [
  {
    id: 'melt-starter',
    name: '融化蒸发 · 迪卢克/凯亚/芭芭拉',
    description: '冰火融化高爆发 + 芭芭拉水元素续航',
    deck: {
      characters: [1301, 1103, 1201],
      cards: COMMON_30_CARDS,
    },
  },
  {
    id: 'superconduct-starter',
    name: '超导感电 · 菲谢尔/甘雨/行秋',
    description: '奥兹召唤脱手挂雷 + 甘雨穿透 + 行秋剑雨',
    deck: {
      characters: [1401, 1101, 1202],
      cards: COMMON_30_CARDS,
    },
  },
  {
    id: 'bloom-starter',
    name: '激化绽放 · 柯莱/菲谢尔/芭芭拉',
    description: '草雷原激化 + 草水绽放多反应体系',
    deck: {
      characters: [1701, 1401, 1201],
      cards: COMMON_30_CARDS,
    },
  },
];

export function findPresetDeck(id: string): PresetDeck {
  return PRESET_DECKS.find((d) => d.id === id) ?? PRESET_DECKS[0]!;
}
