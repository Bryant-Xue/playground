import { useEffect, useState } from 'react';
import {
  DICE_CODE,
  DICE_REQUIREMENT_CODE,
  configureAssetBasePrefix,
  resolveBuiltinIconUrl,
  resolveCardAsset,
  resolveCardThumbnailAsset,
  resolveCharacterAsset,
  resolveCharacterThumbnailAsset,
  resolveElementAsset,
  resolveSkillIconAsset,
  resolveWeaponAssetUrl,
  type CatalogActionCardView,
  type CatalogCharacterView,
  type DiceCostItem,
} from '@gitcg/shared';
import { reportAssetLoadError, warmSingleImage } from '../assets/assetLoader';

const BASE = import.meta.env.BASE_URL || '/gitcg/';
configureAssetBasePrefix(BASE);

export const TAG_LABEL_MAP: Record<string, string> = {
  GCG_TAG_ELEMENT_CRYO: '冰元素',
  GCG_TAG_ELEMENT_HYDRO: '水元素',
  GCG_TAG_ELEMENT_PYRO: '火元素',
  GCG_TAG_ELEMENT_ELECTRO: '雷元素',
  GCG_TAG_ELEMENT_ANEMO: '风元素',
  GCG_TAG_ELEMENT_GEO: '岩元素',
  GCG_TAG_ELEMENT_DENDRO: '草元素',
  GCG_TAG_WEAPON_SWORD: '单手剑',
  GCG_TAG_WEAPON_CLAYMORE: '双手剑',
  GCG_TAG_WEAPON_POLE: '长柄武器',
  GCG_TAG_WEAPON_BOW: '弓',
  GCG_TAG_WEAPON_CATALYST: '法器',
  GCG_TAG_WEAPON_NONE: '其他武器',
  GCG_TAG_NATION_MONDSTADT: '蒙德',
  GCG_TAG_NATION_LIYUE: '璃月',
  GCG_TAG_NATION_INAZUMA: '稻妻',
  GCG_TAG_NATION_SUMERU: '须弥',
  GCG_TAG_NATION_FONTAINE: '枫丹',
  GCG_TAG_NATION_NATLAN: '纳塔',
  GCG_TAG_NATION_SNEZHNAYA: '至冬',
  GCG_TAG_NATION_SIMULANKA: '希穆兰卡',
  GCG_TAG_NATION_COSMIC_CALAMITY: '寰宇劫灭',
  GCG_TAG_CAMP_MONSTER: '魔物',
  GCG_TAG_CAMP_FATUI: '愚人众',
  GCG_TAG_CAMP_HILICHURL: '丘丘人',
  GCG_TAG_CAMP_SACREAD: '镀金旅团',
  GCG_TAG_CAMP_EREMITE: '镀金旅团',
  GCG_TAG_CAMP_ARKHE: '始基力',
  GCG_TAG_ARKHE_PNEUMA: '始基力·芒',
  GCG_TAG_ARKHE_OUSIA: '始基力·荒',
  GCG_TAG_TALENT: '天赋',
  GCG_TAG_WEAPON: '武器',
  GCG_TAG_ARTIFACT: '圣遗物',
  GCG_TAG_FOOD: '料理',
  GCG_TAG_PLACE: '场地',
  GCG_TAG_ALLY: '伙伴',
  GCG_TAG_ITEM: '道具',
  GCG_TAG_LEGEND: '秘传',
  GCG_TAG_RESONANCE: '元素共鸣',
  GCG_TAG_CARD_BLESSING: '祝圣',
  GCG_TAG_VEHICLE: '特技',
  GCG_TAG_TECHNIQUE: '特技',
  GCG_TAG_ADVENTURE_PLACE: '冒险场地',
  GCG_TAG_SLOWLY: '慢热',
};

export function formatTagLabel(tag: string): string {
  return TAG_LABEL_MAP[tag] ?? tag.replace(/^GCG_TAG_/, '').replace(/_/g, ' ');
}

export function actionTypeLabel(type: 'eventCard' | 'equipment' | 'support' | number): string {
  if (type === 'eventCard' || type === 2) return '事件牌';
  if (type === 'equipment' || type === 3) return '装备牌';
  if (type === 'support' || type === 4) return '支援牌';
  return '行动牌';
}

export function fallbackIconForActionTags(tags: readonly string[], type: string): string {
  if (tags.includes('GCG_TAG_TALENT')) return resolveBuiltinIconUrl('talent', BASE);
  if (tags.includes('GCG_TAG_ARTIFACT')) return resolveBuiltinIconUrl('artifact', BASE);
  if (tags.includes('GCG_TAG_WEAPON')) {
    const wTag = tags.find((t) => t.startsWith('GCG_TAG_WEAPON_')) ?? 'GCG_TAG_WEAPON_SWORD';
    return resolveWeaponAssetUrl(wTag, BASE);
  }
  if (tags.includes('GCG_TAG_FOOD')) return resolveBuiltinIconUrl('food', BASE);
  if (tags.includes('GCG_TAG_PLACE') || tags.includes('GCG_TAG_ADVENTURE_PLACE')) return resolveBuiltinIconUrl('location', BASE);
  if (tags.includes('GCG_TAG_ALLY')) return resolveBuiltinIconUrl('companion', BASE);
  if (tags.includes('GCG_TAG_LEGEND')) return resolveBuiltinIconUrl('legend', BASE);
  if (tags.includes('GCG_TAG_ITEM')) return resolveBuiltinIconUrl('item', BASE);
  if (type === 'equipment') return resolveBuiltinIconUrl('artifact', BASE);
  if (type === 'support') return resolveBuiltinIconUrl('location', BASE);
  return resolveBuiltinIconUrl('legend', BASE);
}

export function ElementBadge({ code, size = 20 }: { code: number; size?: number }) {
  const el = resolveElementAsset(code, BASE);
  return (
    <img
      src={el.iconUrl}
      alt={el.name}
      title={el.name}
      width={size}
      height={size}
      loading="lazy"
      className="inline-block shrink-0 rounded-full object-contain"
    />
  );
}

export function DiceBadge({ code, size = 24 }: { code: number; size?: number }) {
  const el = resolveElementAsset(code, BASE);
  const src = el.diceUrl ?? el.iconUrl;
  return (
    <img
      src={src}
      alt={el.name}
      title={`${el.name}骰`}
      width={size}
      height={size}
      loading="lazy"
      className="inline-block shrink-0 object-contain drop-shadow"
    />
  );
}

export function CostBadges({ cost, compact = false }: { cost: DiceCostItem[]; compact?: boolean }) {
  if (!cost || cost.length === 0) {
    return (
      <span className="inline-flex h-5 items-center rounded-md bg-white/10 px-1.5 text-[10px] font-semibold text-white/80">
        0 费
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {cost.map((c, idx) => {
        const label =
          c.type === DICE_REQUIREMENT_CODE.ALIGNED
            ? '同色'
            : c.type === DICE_REQUIREMENT_CODE.VOID
              ? '无色'
              : c.type === DICE_REQUIREMENT_CODE.ENERGY
                ? '充能'
                : c.type === DICE_REQUIREMENT_CODE.LEGEND
                  ? '秘传令'
                  : resolveElementAsset(c.type, BASE).name;
        const badgeColor =
          c.type === DICE_REQUIREMENT_CODE.ALIGNED
            ? '#f6dc9a'
            : c.type === DICE_REQUIREMENT_CODE.VOID
              ? '#cbd5e1'
              : c.type === DICE_REQUIREMENT_CODE.ENERGY
                ? '#fde047'
                : c.type === DICE_REQUIREMENT_CODE.LEGEND
                  ? '#fbbf24'
                  : resolveElementAsset(c.type, BASE).color;
        const iconSrc =
          c.type >= DICE_CODE.CRYO && c.type <= DICE_CODE.OMNI
            ? resolveElementAsset(c.type, BASE).iconUrl
            : c.type === DICE_REQUIREMENT_CODE.ENERGY
              ? resolveBuiltinIconUrl('energy', BASE)
              : c.type === DICE_REQUIREMENT_CODE.LEGEND
                ? resolveBuiltinIconUrl('legend', BASE)
                : resolveElementAsset(DICE_CODE.UNSPECIFIED, BASE).iconUrl;
        return (
          <span
            key={`${c.type}-${idx}`}
            title={`${c.count} ${label}`}
            className={`inline-flex items-center gap-0.5 rounded-md border border-white/15 bg-black/55 font-bold ${
              compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]'
            }`}
            style={{ color: badgeColor }}
          >
            <img src={iconSrc} alt={label} width={compact ? 11 : 13} height={compact ? 11 : 13} className="shrink-0" />
            <span>{c.count}</span>
          </span>
        );
      })}
    </div>
  );
}

export function CharacterArtworkTile({
  char,
  size = 'md',
  className,
}: {
  char: CatalogCharacterView;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const el = resolveElementAsset(char.element, BASE);
  // 列表缩略卡优先走 thumbnail（体积更小），详情大卡走高清原图
  const art = size === 'lg' ? resolveCharacterAsset(char.id) : resolveCharacterThumbnailAsset(char.id);
  const weaponUrl = resolveWeaponAssetUrl(char.weaponTag, BASE);

  useEffect(() => {
    setImgBroken(false);
    if (art.kind === 'image' && art.url) warmSingleImage(art.url);
  }, [char.id, art.kind, art.url]);

  const widthClass = className ? className : size === 'lg' ? 'mx-auto w-44 sm:w-48' : 'w-full';

  return (
    <div
      data-card-aspect="7/12"
      className={`group relative overflow-hidden rounded-xl border border-[#f6dc9a]/25 bg-[#0e1524] shadow-inner aspect-[7/12] ${widthClass}`}
      style={{
        background: `radial-gradient(circle at 50% 28%, ${el.color}33 0%, ${el.bg}99 52%, #0a0f1a 100%)`,
      }}
    >
      {art.kind === 'image' && art.url && !imgBroken ? (
        <img
          src={art.url}
          alt={char.name}
          loading="lazy"
          onError={() => {
            reportAssetLoadError(art.url);
            setImgBroken(true);
          }}
          className="h-full w-full object-contain transition duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center p-2">
          <img src={el.iconUrl} alt={el.name} loading="lazy" className={size === 'lg' ? 'h-20 w-20' : size === 'sm' ? 'h-9 w-9' : 'h-14 w-14'} />
          <div className="mt-1.5 flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-white/80">
            <img src={weaponUrl} alt="" loading="lazy" className="h-3.5 w-3.5" />
            <span>{formatTagLabel(char.weaponTag)}</span>
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-white/10" />
      <div className="absolute left-1.5 top-1.5 flex items-center gap-0.5 rounded-full bg-rose-950/90 px-1.5 py-0.5 text-[10px] font-bold text-rose-200 ring-1 ring-rose-400/40">
        <img src={resolveBuiltinIconUrl('hp', BASE)} alt="HP" className="h-3 w-3" />
        <span>{char.hp}</span>
      </div>
      <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-full bg-amber-950/90 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 ring-1 ring-amber-400/40">
        <img src={resolveBuiltinIconUrl('energy', BASE)} alt="Energy" className="h-3 w-3" />
        <span>{char.maxEnergy}</span>
      </div>
    </div>
  );
}

export function SkillIconBadge({ skillId, size = 22 }: { skillId: number; size?: number }) {
  const [broken, setBroken] = useState(false);
  const art = resolveSkillIconAsset(skillId);
  if (art.kind === 'image' && art.url && !broken) {
    return (
      <img
        src={art.url}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        onError={() => {
          reportAssetLoadError(art.url);
          setBroken(true);
        }}
        className="shrink-0 rounded-full border border-[#f6dc9a]/40 bg-black/40 object-cover"
      />
    );
  }
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-[#f6dc9a]/35 bg-[#f6dc9a]/15 text-[10px] text-[#f6dc9a]"
      style={{ width: size, height: size }}
    >
      ✦
    </span>
  );
}

export function ActionCardArtworkTile({
  card,
  size = 'md',
  className,
  hideCost = false,
  highRes = false,
}: {
  card: CatalogActionCardView;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  hideCost?: boolean;
  highRes?: boolean;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const fallback = fallbackIconForActionTags(card.tags, card.type);
  const art = highRes || size === 'lg' ? resolveCardAsset(card.id, fallback) : resolveCardThumbnailAsset(card.id, fallback);

  useEffect(() => {
    setImgBroken(false);
    if (art.kind === 'image' && art.url) warmSingleImage(art.url);
  }, [card.id, art.kind, art.url]);

  const widthClass = className ? className : size === 'lg' ? 'mx-auto w-44 sm:w-48' : 'w-full';
  const typeBg =
    card.type === 'equipment'
      ? 'from-amber-950/70 via-[#171b2d] to-[#0b0e18]'
      : card.type === 'support'
        ? 'from-emerald-950/70 via-[#122026] to-[#0a0f18]'
        : 'from-sky-950/70 via-[#151d32] to-[#0a0f18]';

  return (
    <div
      data-card-aspect="7/12"
      className={`group relative overflow-hidden rounded-xl border border-[#e2b85c]/30 bg-gradient-to-b aspect-[7/12] ${typeBg} ${widthClass}`}
    >
      {art.kind === 'image' && art.url && !imgBroken ? (
        <img
          src={art.url}
          alt={card.name}
          loading="lazy"
          onError={() => {
            reportAssetLoadError(art.url);
            setImgBroken(true);
          }}
          className="h-full w-full object-contain transition duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center p-2">
          <img src={fallback} alt={card.name} loading="lazy" className={size === 'lg' ? 'h-20 w-20' : size === 'sm' ? 'h-9 w-9' : 'h-12 w-12'} />
          <span className="mt-1 rounded bg-black/45 px-1.5 py-0.5 text-[10px] text-[#f6dc9a]/90">
            {actionTypeLabel(card.type)}
          </span>
        </div>
      )}
      {!hideCost && (
        <div className="absolute left-1.5 top-1.5">
          <CostBadges cost={card.playCost} compact />
        </div>
      )}
    </div>
  );
}
