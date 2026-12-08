/**
 * 七圣召唤统一可替换素材映射系统：
 *  - 初期全部使用占位 SVG / Web Audio 合成音效
 *  - 所有角色立绘、行动牌面、元素图标、卡背、牌桌背景、特效及音频均可按稳定 ID 批量替换，无需修改规则引擎
 */
import { DICE_CODE } from './protocol.js';

export interface ElementAssetMeta {
  code: number;
  key: 'none' | 'cryo' | 'hydro' | 'pyro' | 'electro' | 'anemo' | 'geo' | 'dendro' | 'omni';
  name: string;
  color: string;
  bg: string;
  symbol: string;
  iconUrl?: string;
}

export const ELEMENT_ASSETS: Record<number, ElementAssetMeta> = {
  [DICE_CODE.UNSPECIFIED]: { code: 0, key: 'none', name: '无元素', color: '#cbd5e1', bg: '#1e293b', symbol: '◇' },
  [DICE_CODE.CRYO]: { code: 1, key: 'cryo', name: '冰', color: '#7dd3fc', bg: '#0c4a6e', symbol: '❄' },
  [DICE_CODE.HYDRO]: { code: 2, key: 'hydro', name: '水', color: '#60a5fa', bg: '#1e3a8a', symbol: '💧' },
  [DICE_CODE.PYRO]: { code: 3, key: 'pyro', name: '火', color: '#fb7185', bg: '#7f1d1d', symbol: '🔥' },
  [DICE_CODE.ELECTRO]: { code: 4, key: 'electro', name: '雷', color: '#c084fc', bg: '#4c1d95', symbol: '⚡' },
  [DICE_CODE.ANEMO]: { code: 5, key: 'anemo', name: '风', color: '#5eead4', bg: '#115e59', symbol: '🌀' },
  [DICE_CODE.GEO]: { code: 6, key: 'geo', name: '岩', color: '#fbbf24', bg: '#78350f', symbol: '⛰' },
  [DICE_CODE.DENDRO]: { code: 7, key: 'dendro', name: '草', color: '#86efac', bg: '#14532d', symbol: '🌿' },
  [DICE_CODE.OMNI]: { code: 8, key: 'omni', name: '万能', color: '#f6dc9a', bg: '#422006', symbol: '✦' },
};

export interface AssetPackOverrides {
  characterPortraits?: Record<number, string>;
  cardArtworks?: Record<number, string>;
  elementIcons?: Record<number, string>;
  cardBackUrl?: string;
  boardBackgroundUrl?: string;
  audioCues?: Record<string, string>;
}

export interface ResolvedVisualAsset {
  kind: 'placeholder' | 'image';
  url?: string;
  accent: string;
}

const overrides: AssetPackOverrides = {};

export function registerAssetPack(pack: AssetPackOverrides): void {
  if (pack.characterPortraits) overrides.characterPortraits = { ...overrides.characterPortraits, ...pack.characterPortraits };
  if (pack.cardArtworks) overrides.cardArtworks = { ...overrides.cardArtworks, ...pack.cardArtworks };
  if (pack.elementIcons) overrides.elementIcons = { ...overrides.elementIcons, ...pack.elementIcons };
  if (pack.cardBackUrl) overrides.cardBackUrl = pack.cardBackUrl;
  if (pack.boardBackgroundUrl) overrides.boardBackgroundUrl = pack.boardBackgroundUrl;
  if (pack.audioCues) overrides.audioCues = { ...overrides.audioCues, ...pack.audioCues };
}

/** 依据角色 ID 前两位推断元素色（11xx冰 12xx水 13xx火 14xx雷 15xx风 16xx岩 17xx草） */
export function inferElementFromCharId(defId: number): number {
  const prefix = Math.floor(defId / 100);
  if (prefix >= 11 && prefix <= 17) return prefix - 10;
  return DICE_CODE.OMNI;
}

export function resolveElementAsset(code: number): ElementAssetMeta {
  const base = ELEMENT_ASSETS[code] ?? ELEMENT_ASSETS[DICE_CODE.UNSPECIFIED]!;
  const iconUrl = overrides.elementIcons?.[code];
  return iconUrl ? { ...base, iconUrl } : base;
}

export function resolveCharacterAsset(definitionId: number): ResolvedVisualAsset {
  const url = overrides.characterPortraits?.[definitionId];
  const el = resolveElementAsset(inferElementFromCharId(definitionId));
  return url ? { kind: 'image', url, accent: el.color } : { kind: 'placeholder', accent: el.color };
}

export function resolveCardAsset(definitionId: number): ResolvedVisualAsset {
  const url = overrides.cardArtworks?.[definitionId];
  return url ? { kind: 'image', url, accent: '#e0b25b' } : { kind: 'placeholder', accent: '#e0b25b' };
}

export function resolveBoardAssets(): { cardBackUrl?: string; boardBackgroundUrl?: string } {
  return {
    cardBackUrl: overrides.cardBackUrl,
    boardBackgroundUrl: overrides.boardBackgroundUrl,
  };
}
