/**
 * 七圣召唤 PvE 闯关模式关卡定义（3 章 12 关）及自由练习敌方预设：
 *  - 全部严格遵守 v7.1.0 标准构筑规则（3 角色 + 30 张合法行动牌，不含特殊 Boss 牌或作弊骰子）
 *  - 星级评价全部在服务端基于权威胜负与对局统计计算
 */
import type {
  AiDifficulty,
  AiPersonality,
  DeckSpec,
  PveMatchSummary,
  PvePracticeEnemyPreset,
  PveStagePublicInfo,
  PveStarCriterion,
} from '@gitcg/shared';
import type { GitcgCatalog } from '../cardCatalog.js';

export interface PveStageConfig {
  id: string;
  chapter: 1 | 2 | 3;
  chapterTitle: string;
  orderInChapter: number;
  name: string;
  enemyName: string;
  description: string;
  difficulty: AiDifficulty;
  personality: AiPersonality;
  modelTier: 'flash' | 'pro';
  thinkingEnabled: boolean;
  unlockAfterStageId: string | null;
  deck: DeckSpec;
  starCriteria: PveStarCriterion[];
}

const CORE_UTILITY_CARDS: number[] = [
  321001, 321001, // 璃月港口
  321003, 321003, // 群玉阁
  322001, 322001, // 派蒙
  322002, 322002, // 凯瑟琳
  322008, 322008, // 立本
  332001, 332001, // 最好的伙伴！
  332002, 332002, // 换班时间
  332003, 332003, // 一掷乾坤
  332004, 332004, // 运筹帷幄
  332006, 332006, // 交给我吧！
  333003, 333003, // 莲花酥
  333005, 333005, // 甜甜花酿鸡
];

function make30(extra6: [number, number, number, number, number, number]): number[] {
  return [...CORE_UTILITY_CARDS, ...extra6];
}

export const PVE_STAGES: PveStageConfig[] = [
  // ======================== 第一章：元素试炼 ========================
  {
    id: 'ch1-1',
    chapter: 1,
    chapterTitle: '第一章：元素试炼',
    orderInChapter: 1,
    name: '1-1 炽冰融解入门',
    enemyName: '蒙德见习牌手 · 安柏组',
    description: '围绕凯亚挂冰与迪卢克火伤融化的基础元素试炼，适合热身测试基础反应。',
    difficulty: 'novice',
    personality: 'reaction',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: null,
    deck: {
      characters: [1301, 1103, 1304], // 迪卢克 / 凯亚 / 安柏
      cards: make30([331301, 331301, 331302, 331302, 322005, 322005]), // 火共鸣双份 + 卯师傅
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'maxRounds', threshold: 7, label: '7 回合内获胜' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },
  {
    id: 'ch1-2',
    chapter: 1,
    chapterTitle: '第一章：元素试炼',
    orderInChapter: 2,
    name: '1-2 水火蒸发连携',
    enemyName: '往生堂策士 · 行秋蒸发队',
    description: '利用行秋雨帘剑配合火系主C持续打出 1.5/2 倍蒸发爆发。',
    difficulty: 'novice',
    personality: 'aggressive',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: 'ch1-1',
    deck: {
      characters: [1302, 1202, 1303], // 香菱 / 行秋 / 班尼特
      cards: make30([331301, 331301, 331302, 331302, 333002, 333002]), // 火共鸣 + 仙跳墙
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'minReactions', threshold: 2, label: '至少触发 2 次元素反应' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },
  {
    id: 'ch1-3',
    chapter: 1,
    chapterTitle: '第一章：元素试炼',
    orderInChapter: 3,
    name: '1-3 雷火超载轰鸣',
    enemyName: '夏沃蕾战术小队',
    description: '菲谢尔奥兹配合宵宫、雷电将军连续超载，强迫对手出战位轮转。',
    difficulty: 'normal',
    personality: 'aggressive',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: 'ch1-2',
    deck: {
      characters: [1401, 1305, 1407], // 菲谢尔 / 宵宫 / 雷电将军
      cards: make30([331401, 331401, 331402, 331402, 322012, 322012]), // 雷共鸣 + 刘苏
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'maxRounds', threshold: 7, label: '7 回合内获胜' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },
  {
    id: 'ch1-4',
    chapter: 1,
    chapterTitle: '第一章：元素试炼',
    orderInChapter: 4,
    name: '1-4 永冻破阵之章',
    enemyName: '璃月甘雨永冻阵',
    description: '水冰共鸣配合神里绫华与甘雨交替冻结敌方核心，压制行动窗口。',
    difficulty: 'normal',
    personality: 'control',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: 'ch1-3',
    deck: {
      characters: [1101, 1105, 1203], // 甘雨 / 神里绫华 / 莫娜
      cards: make30([331101, 331101, 331102, 331102, 333004, 333004]), // 冰共鸣 + 北地烟熏鸡
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'minReactions', threshold: 3, label: '至少触发 3 次元素反应' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },

  // ======================== 第二章：战术试炼 ========================
  {
    id: 'ch2-1',
    chapter: 2,
    chapterTitle: '第二章：战术试炼',
    orderInChapter: 1,
    name: '2-1 诸神召唤矩阵',
    enemyName: '稻妻脱手召唤阵',
    description: '菲谢尔、香菱与芙宁娜/心海构建多召唤物阵容，每回合结束触发多段连锁伤害。',
    difficulty: 'normal',
    personality: 'summon',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: 'ch1-4',
    deck: {
      characters: [1401, 1302, 1205], // 菲谢尔 / 香菱 / 珊瑚宫心海
      cards: make30([322006, 322006, 322013, 322013, 321009, 321009]), // 阿圆 + 花散里 + 珊瑚宫
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'minReactions', threshold: 3, label: '至少触发 3 次元素反应' },
      { star: 3, kind: 'maxRounds', threshold: 6, label: '6 回合内获胜' },
    ],
  },
  {
    id: 'ch2-2',
    chapter: 2,
    chapterTitle: '第二章：战术试炼',
    orderInChapter: 2,
    name: '2-2 磐岩壁垒长盘',
    enemyName: '千岩固守 · 诺艾尔钟离队',
    description: '双岩共鸣搭配玉璋护盾、珊瑚宫续航与圣遗物减伤，考验破盾与伤害效率。',
    difficulty: 'hard',
    personality: 'defensive',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: 'ch2-1',
    deck: {
      characters: [1603, 1602, 1205], // 钟离 / 诺艾尔 / 心海
      cards: make30([331601, 331601, 331602, 331602, 312010, 312010]), // 岩共鸣 + 千岩牢固
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'maxRounds', threshold: 7, label: '7 回合内破阵获胜' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },
  {
    id: 'ch2-3',
    chapter: 2,
    chapterTitle: '第二章：战术试炼',
    orderInChapter: 3,
    name: '2-3 风起速切风暴',
    enemyName: '自由之翼速切阵',
    description: '万叶、砂糖/莫娜配合速切事件牌抢占行动权，靠双风共鸣高速切人与扩散打乱站位。',
    difficulty: 'hard',
    personality: 'tempo',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: 'ch2-2',
    deck: {
      characters: [1505, 1502, 1203], // 枫原万叶 / 琴 / 莫娜
      cards: make30([331501, 331501, 331502, 331502, 322007, 322007]), // 风共鸣 + 提米
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'maxRounds', threshold: 6, label: '6 回合内获胜' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },
  {
    id: 'ch2-4',
    chapter: 2,
    chapterTitle: '第二章：战术试炼',
    orderInChapter: 4,
    name: '2-4 草雷激化蔓延',
    enemyName: '须弥教令院实战派',
    description: '草神纳西妲蕴种印联动八重神子、菲谢尔双雷共鸣，触发高频原激化爆发与全队穿透。',
    difficulty: 'hard',
    personality: 'reaction',
    modelTier: 'flash',
    thinkingEnabled: false,
    unlockAfterStageId: 'ch2-3',
    deck: {
      characters: [1703, 1408, 1401], // 纳西妲 / 八重神子 / 菲谢尔
      cards: make30([331401, 331401, 331402, 331402, 321011, 321011]), // 雷共鸣 + 桓那兰那
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'minReactions', threshold: 3, label: '至少触发 3 次元素反应' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },

  // ======================== 第三章：冠军之路 ========================
  {
    id: 'ch3-1',
    chapter: 3,
    chapterTitle: '第三章：冠军之路',
    orderInChapter: 1,
    name: '3-1 丰穰绽放交响',
    enemyName: '祖拜尔剧场冠军队',
    description: '妮露金杯之丰馈搭配心海与纳西妲组成标准水草绽放队，生成大量丰穰之核爆破战场。',
    difficulty: 'hard',
    personality: 'summon',
    modelTier: 'pro',
    thinkingEnabled: true,
    unlockAfterStageId: 'ch2-4',
    deck: {
      characters: [1208, 1703, 1205], // 妮露 / 纳西妲 / 心海
      cards: make30([331201, 331201, 331202, 331202, 330001, 321011]), // 水共鸣 + 旧时庭园(秘传1张) + 桓那兰那
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '战胜水草绽放大师' },
      { star: 2, kind: 'minReactions', threshold: 3, label: '至少触发 3 次元素反应' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },
  {
    id: 'ch3-2',
    chapter: 3,
    chapterTitle: '第三章：冠军之路',
    orderInChapter: 2,
    name: '3-2 神子雷九速充',
    enemyName: '鸣神天守冠位牌手',
    description: '雷电将军高效为莫娜、八重神子充能，配合赌徒耳环与仙跳墙完成连斩。',
    difficulty: 'hard',
    personality: 'tempo',
    modelTier: 'pro',
    thinkingEnabled: true,
    unlockAfterStageId: 'ch3-1',
    deck: {
      characters: [1407, 1408, 1203], // 雷电将军 / 八重神子 / 莫娜
      cards: make30([331401, 331401, 331402, 331402, 312004, 312004]), // 雷共鸣 + 赌徒的耳环
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '赢得本关对局胜利' },
      { star: 2, kind: 'maxRounds', threshold: 6, label: '6 回合内获胜' },
      { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
    ],
  },
  {
    id: 'ch3-3',
    chapter: 3,
    chapterTitle: '第三章：冠军之路',
    orderInChapter: 3,
    name: '3-3 谕示裁定洪流',
    enemyName: '枫丹沫芒宫特邀大师',
    description: '那维莱特、芙宁娜双水共鸣配合枫原万叶扩散压血，在深思考模型操控下展开极致运营。',
    difficulty: 'master',
    personality: 'control',
    modelTier: 'pro',
    thinkingEnabled: true,
    unlockAfterStageId: 'ch3-2',
    deck: {
      characters: [1210, 1211, 1505], // 那维莱特 / 芙宁娜 / 万叶
      cards: make30([331201, 331201, 331202, 331202, 330006, 321017]), // 水共鸣 + 裁定之时(秘传) + 歌剧院
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '击败枫丹冠位牌手' },
      { star: 2, kind: 'maxRounds', threshold: 6, label: '6 回合内获胜' },
      { star: 3, kind: 'maxLostChars', threshold: 0, label: '己方零阵亡完美通关' },
    ],
  },
  {
    id: 'ch3-4',
    chapter: 3,
    chapterTitle: '第三章：冠军之路',
    orderInChapter: 4,
    name: '3-4 终极巅峰试炼 · 璃月双核压阵',
    enemyName: '提瓦特冠军牌手 · 终局大师',
    description: '钟离全能护盾搭配胡桃爆发与行秋后台减伤协同，启用最高战术推理模型迎接终极检验。',
    difficulty: 'master',
    personality: 'aggressive',
    modelTier: 'pro',
    thinkingEnabled: true,
    unlockAfterStageId: 'ch3-3',
    deck: {
      characters: [1307, 1202, 1603], // 胡桃 / 行秋 / 钟离
      cards: make30([330002, 312004, 312004, 333002, 333002, 322012]), // 磐岩盟契(秘传) + 赌徒 + 仙跳墙 + 刘苏
    },
    starCriteria: [
      { star: 1, kind: 'win', threshold: 1, label: '战胜提瓦特终极冠军 AI' },
      { star: 2, kind: 'maxRounds', threshold: 6, label: '6 回合内夺冠' },
      { star: 3, kind: 'maxLostChars', threshold: 0, label: '己方零阵亡卫冕冠军' },
    ],
  },
];

export function findPveStage(stageId: string): PveStageConfig | null {
  return PVE_STAGES.find((s) => s.id === stageId) ?? null;
}

export function listPublicPveStages(catalog: GitcgCatalog): PveStagePublicInfo[] {
  return PVE_STAGES.map((st) => ({
    id: st.id,
    chapter: st.chapter,
    chapterTitle: st.chapterTitle,
    orderInChapter: st.orderInChapter,
    name: st.name,
    enemyName: st.enemyName,
    description: st.description,
    difficulty: st.difficulty,
    personality: st.personality,
    modelTier: st.modelTier,
    thinkingEnabled: st.thinkingEnabled,
    unlockAfterStageId: st.unlockAfterStageId,
    enemyCharacters: [...st.deck.characters],
    enemyCharacterNames: st.deck.characters.map((id) => catalog.characterName(id)),
    starCriteria: st.starCriteria.map((c) => ({ ...c })),
  }));
}

export function listPracticeEnemyPresets(catalog: GitcgCatalog): PvePracticeEnemyPreset[] {
  return PVE_STAGES.map((st) => ({
    id: `stage-${st.id}`,
    name: `${st.name}（${st.enemyName}）`,
    description: st.description,
    sourceStageId: st.id,
    deck: { characters: [...st.deck.characters], cards: [...st.deck.cards] },
    characterNames: st.deck.characters.map((id) => catalog.characterName(id)),
    recommendedPersonality: st.personality,
  }));
}

export function evaluatePveMatchSummary(params: {
  mode: 'campaign' | 'practice';
  stage: PveStageConfig | null;
  enemyName: string;
  winner: 0 | 1 | null;
  rounds: number;
  lostCharacters: number;
  reactionsTriggered: number;
  metrics: PveMatchSummary['metrics'];
  recentNotes: PveMatchSummary['recentNotes'];
}): PveMatchSummary {
  const playerWon = params.winner === 0;
  const criteria: PveStarCriterion[] = params.stage?.starCriteria ?? [
    { star: 1, kind: 'win', threshold: 1, label: '赢得练习赛胜利' },
    { star: 2, kind: 'maxRounds', threshold: 7, label: '7 回合内获胜' },
    { star: 3, kind: 'maxLostChars', threshold: 1, label: '己方阵亡不超过 1 名角色' },
  ];

  const starResults = criteria.map((c) => {
    let achieved = false;
    if (playerWon) {
      if (c.kind === 'win') achieved = true;
      else if (c.kind === 'maxRounds') achieved = params.rounds <= c.threshold;
      else if (c.kind === 'maxLostChars') achieved = params.lostCharacters <= c.threshold;
      else if (c.kind === 'minReactions') achieved = params.reactionsTriggered >= c.threshold;
    }
    return { ...c, achieved };
  });

  // 必须至少赢下 1 星主条件才计入高星（保持严谨通关星级：连续从1星计数或统计达成数，1星必须赢）
  const earnedStars = (!playerWon ? 0 : Math.min(3, starResults.filter((r) => r.achieved).length)) as 0 | 1 | 2 | 3;

  return {
    mode: params.mode,
    stageId: params.stage?.id ?? null,
    stageName: params.stage?.name ?? '自由练习',
    enemyName: params.enemyName,
    winner: params.winner,
    playerWon,
    rounds: params.rounds,
    lostCharacters: params.lostCharacters,
    reactionsTriggered: params.reactionsTriggered,
    earnedStars,
    starResults,
    metrics: params.metrics,
    recentNotes: params.recentNotes,
  };
}
