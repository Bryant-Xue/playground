/** 当前构建的是哪款游戏（构建时由 GAME 环境变量决定） */
export const GAME: 'swim' | 'pig' | 'bell' | 'uno' = __GAME__;

export const GAME_META = {
  swim: {
    name: '游泳31',
    latin: 'Schwimmen',
    tagline: '换牌凑 31 · 敲门定胜负 · 命没了就下水游泳',
    min: 2,
    max: 8,
    emoji: '🏊',
  },
  bell: {
    name: '夜市抢铃',
    latin: 'Night Market Snap',
    tagline: '轮流翻牌 · 见对子就拍铃 · 老板盯着别乱拍',
    min: 2,
    max: 8,
    emoji: '🔔',
  },
  pig: {
    name: '贪心猪',
    latin: 'Pig Dice',
    tagline: '掷出 1 就白干 · 见好就收还是再掷一次？',
    min: 2,
    max: 8,
    emoji: '🐷',
  },
  uno: {
    name: 'UNO 纸牌',
    latin: 'UNO',
    tagline: '同色同点接龙 · 跳过反转叠加 +4 · 率先出光获胜',
    min: 2,
    max: 8,
    emoji: '🃏',
  },
}[GAME];

if (typeof document !== 'undefined') document.documentElement.dataset.game = GAME;
