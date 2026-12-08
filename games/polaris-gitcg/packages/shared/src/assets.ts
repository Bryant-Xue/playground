/**
 * 七圣召唤统一可替换素材映射系统（零外部 CDN / 零版权素材再分发）：
 *  - 默认全部使用本仓库原创矢量 SVG（牌桌、卡背、元素、元素骰、武器、状态图标）与 Web Audio 合成音效
 *  - 支持按稳定 ID 批量导入用户本地授权资源包（目录直传 / 服务端静态目录 / 运行时 manifest）
 *  - 支持自动检测缺失资源、覆盖率统计与无条件回退到安全占位视觉，绝不影响规则引擎
 */
import { DICE_CODE } from './protocol.js';

export interface ElementAssetMeta {
  code: number;
  key: 'none' | 'cryo' | 'hydro' | 'pyro' | 'electro' | 'anemo' | 'geo' | 'dendro' | 'omni';
  name: string;
  color: string;
  bg: string;
  symbol: string;
  iconUrl: string;
  diceUrl?: string;
}

export const BUILTIN_ELEMENT_ICON_PATHS: Record<number, string> = {
  [DICE_CODE.UNSPECIFIED]: 'assets/elements/none.svg',
  [DICE_CODE.CRYO]: 'assets/elements/cryo.svg',
  [DICE_CODE.HYDRO]: 'assets/elements/hydro.svg',
  [DICE_CODE.PYRO]: 'assets/elements/pyro.svg',
  [DICE_CODE.ELECTRO]: 'assets/elements/electro.svg',
  [DICE_CODE.ANEMO]: 'assets/elements/anemo.svg',
  [DICE_CODE.GEO]: 'assets/elements/geo.svg',
  [DICE_CODE.DENDRO]: 'assets/elements/dendro.svg',
  [DICE_CODE.OMNI]: 'assets/elements/omni.svg',
};

export const BUILTIN_DICE_ICON_PATHS: Record<number, string> = {
  [DICE_CODE.CRYO]: 'assets/dice/cryo.svg',
  [DICE_CODE.HYDRO]: 'assets/dice/hydro.svg',
  [DICE_CODE.PYRO]: 'assets/dice/pyro.svg',
  [DICE_CODE.ELECTRO]: 'assets/dice/electro.svg',
  [DICE_CODE.ANEMO]: 'assets/dice/anemo.svg',
  [DICE_CODE.GEO]: 'assets/dice/geo.svg',
  [DICE_CODE.DENDRO]: 'assets/dice/dendro.svg',
  [DICE_CODE.OMNI]: 'assets/dice/omni.svg',
};

export const BUILTIN_WEAPON_ICON_PATHS: Record<string, string> = {
  GCG_TAG_WEAPON_SWORD: 'assets/weapons/sword.svg',
  GCG_TAG_WEAPON_CLAYMORE: 'assets/weapons/claymore.svg',
  GCG_TAG_WEAPON_POLE: 'assets/weapons/polearm.svg',
  GCG_TAG_WEAPON_BOW: 'assets/weapons/bow.svg',
  GCG_TAG_WEAPON_CATALYST: 'assets/weapons/catalyst.svg',
  GCG_TAG_WEAPON_NONE: 'assets/weapons/none.svg',
};

export const BUILTIN_ICON_PATHS = {
  artifact: 'assets/icons/artifact.svg',
  talent: 'assets/icons/talent.svg',
  food: 'assets/icons/food.svg',
  location: 'assets/icons/location.svg',
  companion: 'assets/icons/companion.svg',
  item: 'assets/icons/item.svg',
  legend: 'assets/icons/legend.svg',
  summon: 'assets/icons/summon.svg',
  shield: 'assets/icons/shield.svg',
  status: 'assets/icons/status.svg',
  energy: 'assets/icons/energy.svg',
  hp: 'assets/icons/hp.svg',
} as const;

export const ELEMENT_ASSETS: Record<number, ElementAssetMeta> = {
  [DICE_CODE.UNSPECIFIED]: {
    code: 0, key: 'none', name: '无元素', color: '#cbd5e1', bg: '#1e293b', symbol: '◇',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.UNSPECIFIED]!,
  },
  [DICE_CODE.CRYO]: {
    code: 1, key: 'cryo', name: '冰', color: '#7dd3fc', bg: '#0c4a6e', symbol: '❄',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.CRYO]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.CRYO],
  },
  [DICE_CODE.HYDRO]: {
    code: 2, key: 'hydro', name: '水', color: '#60a5fa', bg: '#1e3a8a', symbol: '💧',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.HYDRO]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.HYDRO],
  },
  [DICE_CODE.PYRO]: {
    code: 3, key: 'pyro', name: '火', color: '#fb7185', bg: '#7f1d1d', symbol: '🔥',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.PYRO]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.PYRO],
  },
  [DICE_CODE.ELECTRO]: {
    code: 4, key: 'electro', name: '雷', color: '#c084fc', bg: '#4c1d95', symbol: '⚡',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.ELECTRO]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.ELECTRO],
  },
  [DICE_CODE.ANEMO]: {
    code: 5, key: 'anemo', name: '风', color: '#5eead4', bg: '#115e59', symbol: '🌀',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.ANEMO]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.ANEMO],
  },
  [DICE_CODE.GEO]: {
    code: 6, key: 'geo', name: '岩', color: '#fbbf24', bg: '#78350f', symbol: '⛰',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.GEO]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.GEO],
  },
  [DICE_CODE.DENDRO]: {
    code: 7, key: 'dendro', name: '草', color: '#86efac', bg: '#14532d', symbol: '🌿',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.DENDRO]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.DENDRO],
  },
  [DICE_CODE.OMNI]: {
    code: 8, key: 'omni', name: '万能', color: '#f6dc9a', bg: '#422006', symbol: '✦',
    iconUrl: BUILTIN_ELEMENT_ICON_PATHS[DICE_CODE.OMNI]!, diceUrl: BUILTIN_DICE_ICON_PATHS[DICE_CODE.OMNI],
  },
};

export type AssetCategoryName =
  | 'characterPortraits'
  | 'characterAvatars'
  | 'cardArtworks'
  | 'skillIcons'
  | 'summonArtworks'
  | 'statusIcons'
  | 'artifactIcons'
  | 'elementIcons'
  | 'diceIcons'
  | 'weaponIcons'
  | 'cardBack'
  | 'boardBackground'
  | 'reactionEffects'
  | 'audioCues';

export interface AssetPackOverrides {
  packName?: string;
  license?: string;
  baseUrl?: string;
  gameVersion?: string;
  characterPortraits?: Record<number, string>;
  characterAvatars?: Record<number, string>;
  cardArtworks?: Record<number, string>;
  skillIcons?: Record<number, string>;
  summonArtworks?: Record<number, string>;
  statusIcons?: Record<number, string>;
  artifactIcons?: Record<number, string>;
  thumbnails?: {
    characterPortraits?: Record<number, string>;
    cardArtworks?: Record<number, string>;
  };
  elementIcons?: Record<number, string>;
  diceIcons?: Record<number, string>;
  weaponIcons?: Record<string, string>;
  cardBackUrl?: string;
  boardBackgroundUrl?: string;
  reactionEffects?: Record<string, string>;
  audioCues?: Record<string, string>;
}

export interface ResolvedVisualAsset {
  kind: 'placeholder' | 'image';
  url?: string;
  accent: string;
}

export interface AssetCoverageItem {
  category: AssetCategoryName;
  label: string;
  totalExpected: number;
  officialArtCount: number;
  builtinVectorFallbackCount: number;
  missingCustomCount: number;
  license: string;
}

export interface AssetCoverageSummary {
  packName: string;
  packLicense: string;
  items: AssetCoverageItem[];
  missingCharacterIdsSample: number[];
  missingActionCardIdsSample: number[];
}

const DEFAULT_BASE_PREFIX = '';
let activeBasePrefix = DEFAULT_BASE_PREFIX;
let activeOverrides: AssetPackOverrides = {};
const brokenAssetUrls = new Set<string>();

function withPrefix(relPath: string, basePrefix = activeBasePrefix): string {
  if (!relPath) return relPath;
  if (/^(https?:|blob:|data:|\/)/.test(relPath)) return relPath;
  const cleanBase = basePrefix.endsWith('/') ? basePrefix : `${basePrefix}/`;
  return cleanBase === '/' ? `/${relPath}` : `${cleanBase}${relPath}`;
}

export function configureAssetBasePrefix(prefix: string): void {
  activeBasePrefix = prefix;
}

export function registerAssetPack(pack: AssetPackOverrides): void {
  activeOverrides = {
    packName: pack.packName ?? activeOverrides.packName,
    license: pack.license ?? activeOverrides.license,
    baseUrl: pack.baseUrl ?? activeOverrides.baseUrl,
    gameVersion: pack.gameVersion ?? activeOverrides.gameVersion,
    characterPortraits: { ...activeOverrides.characterPortraits, ...pack.characterPortraits },
    characterAvatars: { ...activeOverrides.characterAvatars, ...pack.characterAvatars },
    cardArtworks: { ...activeOverrides.cardArtworks, ...pack.cardArtworks },
    skillIcons: { ...activeOverrides.skillIcons, ...pack.skillIcons },
    summonArtworks: { ...activeOverrides.summonArtworks, ...pack.summonArtworks },
    statusIcons: { ...activeOverrides.statusIcons, ...pack.statusIcons },
    artifactIcons: { ...activeOverrides.artifactIcons, ...pack.artifactIcons },
    thumbnails: {
      characterPortraits: { ...activeOverrides.thumbnails?.characterPortraits, ...pack.thumbnails?.characterPortraits },
      cardArtworks: { ...activeOverrides.thumbnails?.cardArtworks, ...pack.thumbnails?.cardArtworks },
    },
    elementIcons: { ...activeOverrides.elementIcons, ...pack.elementIcons },
    diceIcons: { ...activeOverrides.diceIcons, ...pack.diceIcons },
    weaponIcons: { ...activeOverrides.weaponIcons, ...pack.weaponIcons },
    cardBackUrl: pack.cardBackUrl ?? activeOverrides.cardBackUrl,
    boardBackgroundUrl: pack.boardBackgroundUrl ?? activeOverrides.boardBackgroundUrl,
    reactionEffects: { ...activeOverrides.reactionEffects, ...pack.reactionEffects },
    audioCues: { ...activeOverrides.audioCues, ...pack.audioCues },
  };
}

export function clearAssetPackOverrides(): void {
  activeOverrides = {};
  brokenAssetUrls.clear();
}

export function markAssetUrlBroken(url: string): void {
  if (url) brokenAssetUrls.add(url);
}

export function getActiveAssetPack(): AssetPackOverrides {
  return activeOverrides;
}

/** 依据角色 ID 前两位推断元素色（11xx冰 12xx水 13xx火 14xx雷 15xx风 16xx岩 17xx草） */
export function inferElementFromCharId(defId: number): number {
  const prefix = Math.floor(defId / 100);
  if (prefix >= 11 && prefix <= 17) return prefix - 10;
  return DICE_CODE.OMNI;
}

export function resolveElementAsset(code: number, basePrefix = activeBasePrefix): ElementAssetMeta {
  const base = ELEMENT_ASSETS[code] ?? ELEMENT_ASSETS[DICE_CODE.UNSPECIFIED]!;
  const customIcon = activeOverrides.elementIcons?.[code];
  const customDice = activeOverrides.diceIcons?.[code];
  const iconUrl = customIcon && !brokenAssetUrls.has(customIcon) ? customIcon : withPrefix(base.iconUrl, basePrefix);
  const diceUrl = customDice && !brokenAssetUrls.has(customDice)
    ? customDice
    : base.diceUrl
      ? withPrefix(base.diceUrl, basePrefix)
      : undefined;
  return { ...base, iconUrl, diceUrl };
}

export function resolveWeaponAssetUrl(weaponTag: string, basePrefix = activeBasePrefix): string {
  const custom = activeOverrides.weaponIcons?.[weaponTag];
  if (custom && !brokenAssetUrls.has(custom)) return custom;
  const fallback = BUILTIN_WEAPON_ICON_PATHS[weaponTag] ?? BUILTIN_WEAPON_ICON_PATHS.GCG_TAG_WEAPON_NONE!;
  return withPrefix(fallback, basePrefix);
}

export function resolveBuiltinIconUrl(name: keyof typeof BUILTIN_ICON_PATHS, basePrefix = activeBasePrefix): string {
  return withPrefix(BUILTIN_ICON_PATHS[name], basePrefix);
}

export function resolveCharacterAsset(definitionId: number, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const raw = activeOverrides.characterPortraits?.[definitionId];
  const url = raw ? withPrefix(raw, basePrefix) : undefined;
  const el = resolveElementAsset(inferElementFromCharId(definitionId), basePrefix);
  return url && !brokenAssetUrls.has(url)
    ? { kind: 'image', url, accent: el.color }
    : { kind: 'placeholder', accent: el.color };
}

export function resolveCharacterThumbnailAsset(definitionId: number, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const thumb = activeOverrides.thumbnails?.characterPortraits?.[definitionId];
  if (thumb) {
    const tUrl = withPrefix(thumb, basePrefix);
    if (!brokenAssetUrls.has(tUrl)) {
      return { kind: 'image', url: tUrl, accent: resolveElementAsset(inferElementFromCharId(definitionId), basePrefix).color };
    }
  }
  return resolveCharacterAsset(definitionId, basePrefix);
}

export function resolveCharacterAvatarAsset(definitionId: number, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const raw = activeOverrides.characterAvatars?.[definitionId] ?? activeOverrides.characterPortraits?.[definitionId];
  const url = raw ? withPrefix(raw, basePrefix) : undefined;
  const el = resolveElementAsset(inferElementFromCharId(definitionId), basePrefix);
  return url && !brokenAssetUrls.has(url)
    ? { kind: 'image', url, accent: el.color }
    : { kind: 'placeholder', accent: el.color };
}

export function resolveCardAsset(definitionId: number, fallbackUrl?: string, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const raw = activeOverrides.cardArtworks?.[definitionId] ?? activeOverrides.artifactIcons?.[definitionId];
  const url = raw ? withPrefix(raw, basePrefix) : undefined;
  if (url && !brokenAssetUrls.has(url)) {
    return { kind: 'image', url, accent: '#e0b25b' };
  }
  return { kind: 'placeholder', url: fallbackUrl, accent: '#e0b25b' };
}

export function resolveCardThumbnailAsset(definitionId: number, fallbackUrl?: string, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const thumb = activeOverrides.thumbnails?.cardArtworks?.[definitionId];
  if (thumb) {
    const tUrl = withPrefix(thumb, basePrefix);
    if (!brokenAssetUrls.has(tUrl)) return { kind: 'image', url: tUrl, accent: '#e0b25b' };
  }
  return resolveCardAsset(definitionId, fallbackUrl, basePrefix);
}

export function resolveSkillIconAsset(skillId: number, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const raw = activeOverrides.skillIcons?.[skillId];
  const url = raw ? withPrefix(raw, basePrefix) : undefined;
  if (url && !brokenAssetUrls.has(url)) return { kind: 'image', url, accent: '#f6dc9a' };
  return { kind: 'placeholder', accent: '#f6dc9a' };
}

export function resolveSummonAsset(definitionId: number, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const raw = activeOverrides.summonArtworks?.[definitionId] ?? activeOverrides.cardArtworks?.[definitionId];
  const url = raw ? withPrefix(raw, basePrefix) : undefined;
  if (url && !brokenAssetUrls.has(url)) return { kind: 'image', url, accent: '#67e8f9' };
  return { kind: 'placeholder', url: resolveBuiltinIconUrl('summon', basePrefix), accent: '#67e8f9' };
}

export function resolveStatusIconAsset(definitionId: number, basePrefix = activeBasePrefix): ResolvedVisualAsset {
  const raw = activeOverrides.statusIcons?.[definitionId];
  const url = raw ? withPrefix(raw, basePrefix) : undefined;
  if (url && !brokenAssetUrls.has(url)) return { kind: 'image', url, accent: '#fde68a' };
  return { kind: 'placeholder', url: resolveBuiltinIconUrl('status', basePrefix), accent: '#fde68a' };
}

export function resolveBoardAssets(basePrefix = activeBasePrefix): { cardBackUrl: string; boardBackgroundUrl: string } {
  const rawCardBack = activeOverrides.cardBackUrl ? withPrefix(activeOverrides.cardBackUrl, basePrefix) : undefined;
  const rawBoardBg = activeOverrides.boardBackgroundUrl ? withPrefix(activeOverrides.boardBackgroundUrl, basePrefix) : undefined;
  const cardBack = rawCardBack && !brokenAssetUrls.has(rawCardBack) ? rawCardBack : withPrefix('assets/card-back.svg', basePrefix);
  const boardBg = rawBoardBg && !brokenAssetUrls.has(rawBoardBg) ? rawBoardBg : withPrefix('assets/board-bg.svg', basePrefix);
  return {
    cardBackUrl: cardBack,
    boardBackgroundUrl: boardBg,
  };
}

/** 计算当前资源包在全部 14 类素材上的覆盖率，明确区分官方/外部导入图片与内置原创矢量回退 */
export function computeAssetCoverage(params: {
  standardCharacterIds: readonly number[];
  standardActionCardIds: readonly number[];
  skillIds?: readonly number[];
  summonIds: readonly number[];
  statusIds: readonly number[];
  artifactCardIds: readonly number[];
  pack?: AssetPackOverrides;
}): AssetCoverageSummary {
  const pack = params.pack ?? activeOverrides;
  const charHits = params.standardCharacterIds.filter((id) => Boolean(pack.characterPortraits?.[id]));
  const avatarHits = params.standardCharacterIds.filter((id) => Boolean(pack.characterAvatars?.[id] ?? pack.characterPortraits?.[id]));
  const cardHits = params.standardActionCardIds.filter((id) => Boolean(pack.cardArtworks?.[id]));
  const skillIds = params.skillIds ?? [];
  const skillHits = skillIds.filter((id) => Boolean(pack.skillIcons?.[id]));
  const summonHits = params.summonIds.filter((id) => Boolean(pack.summonArtworks?.[id]));
  const statusHits = params.statusIds.filter((id) => Boolean(pack.statusIcons?.[id]));
  const artifactHits = params.artifactCardIds.filter((id) => Boolean(pack.artifactIcons?.[id] ?? pack.cardArtworks?.[id]));

  const missingChars = params.standardCharacterIds.filter((id) => !pack.characterPortraits?.[id]);
  const missingCards = params.standardActionCardIds.filter((id) => !pack.cardArtworks?.[id]);

  return {
    packName: pack.packName || 'Polaris 原创矢量占位主题包（内置零版权依赖）',
    packLicense: pack.license || 'Polaris Original SVG / Web Audio (AGPL-3.0-or-later compatible)',
    missingCharacterIdsSample: missingChars.slice(0, 12),
    missingActionCardIdsSample: missingCards.slice(0, 12),
    items: [
      { category: 'characterPortraits', label: '标准角色牌立绘', totalExpected: params.standardCharacterIds.length, officialArtCount: charHits.length, builtinVectorFallbackCount: params.standardCharacterIds.length - charHits.length, missingCustomCount: missingChars.length, license: charHits.length ? (pack.license || '用户本地导入') : '内置元素+武器徽章 SVG 回退' },
      { category: 'characterAvatars', label: '角色头像', totalExpected: params.standardCharacterIds.length, officialArtCount: avatarHits.length, builtinVectorFallbackCount: params.standardCharacterIds.length - avatarHits.length, missingCustomCount: params.standardCharacterIds.length - avatarHits.length, license: avatarHits.length ? (pack.license || '用户本地导入') : '内置角色元素徽章 SVG 回退' },
      { category: 'cardArtworks', label: '标准行动牌插画', totalExpected: params.standardActionCardIds.length, officialArtCount: cardHits.length, builtinVectorFallbackCount: params.standardActionCardIds.length - cardHits.length, missingCustomCount: missingCards.length, license: cardHits.length ? (pack.license || '用户本地导入') : '内置类别纹章 SVG 回退' },
      { category: 'skillIcons', label: '角色技能图标', totalExpected: skillIds.length, officialArtCount: skillHits.length, builtinVectorFallbackCount: skillIds.length - skillHits.length, missingCustomCount: skillIds.length - skillHits.length, license: skillHits.length ? (pack.license || '用户本地导入') : '文字+费用晶石回退' },
      { category: 'cardBack', label: '卡牌背面', totalExpected: 1, officialArtCount: pack.cardBackUrl ? 1 : 0, builtinVectorFallbackCount: pack.cardBackUrl ? 0 : 1, missingCustomCount: pack.cardBackUrl ? 0 : 1, license: 'Polaris 原创 SVG' },
      { category: 'boardBackground', label: '牌桌背景', totalExpected: 1, officialArtCount: pack.boardBackgroundUrl ? 1 : 0, builtinVectorFallbackCount: pack.boardBackgroundUrl ? 0 : 1, missingCustomCount: pack.boardBackgroundUrl ? 0 : 1, license: 'Polaris 原创 SVG' },
      { category: 'elementIcons', label: '元素图标', totalExpected: 9, officialArtCount: 9, builtinVectorFallbackCount: 0, missingCustomCount: 0, license: 'Polaris 原创矢量 SVG (本地全覆盖)' },
      { category: 'diceIcons', label: '元素骰面', totalExpected: 8, officialArtCount: 8, builtinVectorFallbackCount: 0, missingCustomCount: 0, license: 'Polaris 原创八面骰 SVG (本地全覆盖)' },
      { category: 'weaponIcons', label: '武器类型图标', totalExpected: 6, officialArtCount: 6, builtinVectorFallbackCount: 0, missingCustomCount: 0, license: 'Polaris 原创矢量 SVG (本地全覆盖)' },
      { category: 'artifactIcons', label: '圣遗物图标', totalExpected: params.artifactCardIds.length, officialArtCount: artifactHits.length, builtinVectorFallbackCount: params.artifactCardIds.length - artifactHits.length, missingCustomCount: params.artifactCardIds.length - artifactHits.length, license: '内置圣遗物徽章 SVG 全覆盖回退' },
      { category: 'summonArtworks', label: '召唤物图标/插画', totalExpected: params.summonIds.length, officialArtCount: summonHits.length, builtinVectorFallbackCount: params.summonIds.length - summonHits.length, missingCustomCount: params.summonIds.length - summonHits.length, license: '内置召唤物法阵 SVG 全覆盖回退' },
      { category: 'statusIcons', label: '状态图标', totalExpected: params.statusIds.length, officialArtCount: statusHits.length, builtinVectorFallbackCount: params.statusIds.length - statusHits.length, missingCustomCount: params.statusIds.length - statusHits.length, license: '内置状态纹章 SVG 全覆盖回退' },
      { category: 'reactionEffects', label: '元素反应特效', totalExpected: 11, officialArtCount: 11, builtinVectorFallbackCount: 0, missingCustomCount: 0, license: '前端 CSS/SVG 结构化事件特效 (本地全覆盖)' },
      { category: 'audioCues', label: '游戏音效', totalExpected: 15, officialArtCount: 15, builtinVectorFallbackCount: 0, missingCustomCount: 0, license: 'Web Audio API 离线程序合成 (本地全覆盖)' },
    ],
  };
}
