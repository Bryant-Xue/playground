import { useMemo, useState } from 'react';
import { DICE_CODE, resolveElementAsset } from '@gitcg/shared';
import type { CatalogIndex } from '../hooks/useCatalog';
import {
  ActionCardArtworkTile,
  CharacterArtworkTile,
  ElementBadge,
  actionTypeLabel,
  formatTagLabel,
} from './CardArtwork';
import { CardDetailModal, type DetailTarget } from './CardDetailModal';

const PAGE_SIZE = 24;
const ELEMENTS = [DICE_CODE.CRYO, DICE_CODE.HYDRO, DICE_CODE.PYRO, DICE_CODE.ELECTRO, DICE_CODE.ANEMO, DICE_CODE.GEO, DICE_CODE.DENDRO];

const WEAPON_OPTIONS = [
  'GCG_TAG_WEAPON_SWORD',
  'GCG_TAG_WEAPON_CLAYMORE',
  'GCG_TAG_WEAPON_POLE',
  'GCG_TAG_WEAPON_BOW',
  'GCG_TAG_WEAPON_CATALYST',
  'GCG_TAG_WEAPON_NONE',
];

const FACTION_OPTIONS = [
  'GCG_TAG_NATION_MONDSTADT',
  'GCG_TAG_NATION_LIYUE',
  'GCG_TAG_NATION_INAZUMA',
  'GCG_TAG_NATION_SUMERU',
  'GCG_TAG_NATION_FONTAINE',
  'GCG_TAG_NATION_NATLAN',
  'GCG_TAG_CAMP_FATUI',
  'GCG_TAG_CAMP_MONSTER',
];

const SUBTYPE_OPTIONS = [
  'GCG_TAG_TALENT',
  'GCG_TAG_WEAPON',
  'GCG_TAG_ARTIFACT',
  'GCG_TAG_FOOD',
  'GCG_TAG_PLACE',
  'GCG_TAG_ALLY',
  'GCG_TAG_ITEM',
  'GCG_TAG_LEGEND',
  'GCG_TAG_RESONANCE',
];

function totalDiceCost(cost: { type: number; count: number }[]): number {
  return cost.reduce((sum, c) => (c.type === 9 ? sum : sum + c.count), 0);
}

export function CardEncyclopedia({ catalog }: { catalog: CatalogIndex }) {
  const [tab, setTab] = useState<'characters' | 'actionCards' | 'derived'>('characters');
  const [query, setQuery] = useState('');
  const [elementFilter, setElementFilter] = useState<number>(0);
  const [weaponFilter, setWeaponFilter] = useState('');
  const [factionFilter, setFactionFilter] = useState('');
  const [cardTypeFilter, setCardTypeFilter] = useState<'' | 'eventCard' | 'equipment' | 'support'>('');
  const [subtypeFilter, setSubtypeFilter] = useState('');
  const [costFilter, setCostFilter] = useState<string>('');
  const [page, setPage] = useState(1);
  const [detailTarget, setDetailTarget] = useState<DetailTarget | null>(null);

  const q = query.trim().toLowerCase();

  const filteredChars = useMemo(() => {
    if (!catalog.catalog) return [];
    return catalog.catalog.characters.filter((ch) => {
      if (elementFilter && ch.element !== elementFilter) return false;
      if (weaponFilter && ch.weaponTag !== weaponFilter) return false;
      if (factionFilter && !ch.factionTags.includes(factionFilter)) return false;
      if (q) {
        const hay = `${ch.name} ${ch.englishName} ${ch.skills.map((s) => `${s.name} ${s.description}`).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog.catalog, elementFilter, weaponFilter, factionFilter, q]);

  const filteredActions = useMemo(() => {
    if (!catalog.catalog) return [];
    return catalog.catalog.actionCards.filter((ac) => {
      if (cardTypeFilter && ac.type !== cardTypeFilter) return false;
      if (subtypeFilter && !ac.tags.includes(subtypeFilter)) return false;
      if (costFilter !== '') {
        const total = totalDiceCost(ac.playCost);
        if (costFilter === '4+' ? total < 4 : total !== Number(costFilter)) return false;
      }
      if (q) {
        const hay = `${ac.name} ${ac.englishName} ${ac.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog.catalog, cardTypeFilter, subtypeFilter, costFilter, q]);

  const filteredDerived = useMemo(() => {
    if (!catalog.catalog) return [];
    return Object.values(catalog.catalog.derivedEntities).filter((d) => {
      if (!q) return true;
      return `${d.name} ${d.englishName} ${d.description}`.toLowerCase().includes(q);
    });
  }, [catalog.catalog, q]);

  const totalItems = tab === 'characters' ? filteredChars.length : tab === 'actionCards' ? filteredActions.length : filteredDerived.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * PAGE_SIZE;

  if (catalog.loading) {
    return <div className="py-12 text-center text-sm text-white/70">正在加载七圣召唤 v7.1.0 全量卡牌图鉴…</div>;
  }
  if (catalog.error || !catalog.catalog) {
    return <div className="py-12 text-center text-sm text-rose-300">加载失败：{catalog.error}</div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => { setTab('characters'); setPage(1); }}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              tab === 'characters' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/75 hover:bg-white/15'
            }`}
          >
            标准角色牌 ({catalog.catalog.characters.length})
          </button>
          <button
            type="button"
            onClick={() => { setTab('actionCards'); setPage(1); }}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              tab === 'actionCards' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/75 hover:bg-white/15'
            }`}
          >
            标准行动牌 ({catalog.catalog.actionCards.length})
          </button>
          <button
            type="button"
            onClick={() => { setTab('derived'); setPage(1); }}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              tab === 'derived' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/75 hover:bg-white/15'
            }`}
          >
            召唤物与衍生状态 ({Object.keys(catalog.catalog.derivedEntities).length})
          </button>
        </div>

        <input
          value={query}
          onChange={(e) => { setQuery(e.target.value); setPage(1); }}
          placeholder="搜索中/英文名称、技能、效果关键词…"
          aria-label="搜索卡牌图鉴"
          className="w-full rounded-xl border border-white/15 bg-black/35 px-3 py-2 text-xs text-white outline-none focus:border-[#f6dc9a] sm:w-72"
        />
      </div>

      {/* 分类筛选栏 */}
      {tab === 'characters' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs">
          <button
            type="button"
            onClick={() => { setElementFilter(0); setPage(1); }}
            className={`rounded-lg px-2 py-1 ${elementFilter === 0 ? 'bg-[#f6dc9a] font-bold text-[#2b1800]' : 'bg-white/5 text-white/75'}`}
          >
            全元素
          </button>
          {ELEMENTS.map((elCode) => {
            const el = resolveElementAsset(elCode);
            return (
              <button
                key={elCode}
                type="button"
                onClick={() => { setElementFilter(elCode); setPage(1); }}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 ${
                  elementFilter === elCode ? 'bg-white/25 font-bold ring-1 ring-[#f6dc9a]' : 'bg-white/5 text-white/75 hover:bg-white/10'
                }`}
              >
                <ElementBadge code={elCode} size={14} />
                <span>{el.name}</span>
              </button>
            );
          })}
          <select
            aria-label="按武器类型筛选"
            value={weaponFilter}
            onChange={(e) => { setWeaponFilter(e.target.value); setPage(1); }}
            className="rounded-lg border border-white/15 bg-[#121826] px-2 py-1 text-xs"
          >
            <option value="">全部武器类型</option>
            {WEAPON_OPTIONS.map((w) => (
              <option key={w} value={w}>{formatTagLabel(w)}</option>
            ))}
          </select>
          <select
            aria-label="按阵营筛选"
            value={factionFilter}
            onChange={(e) => { setFactionFilter(e.target.value); setPage(1); }}
            className="rounded-lg border border-white/15 bg-[#121826] px-2 py-1 text-xs"
          >
            <option value="">全部地区/阵营</option>
            {FACTION_OPTIONS.map((f) => (
              <option key={f} value={f}>{formatTagLabel(f)}</option>
            ))}
          </select>
        </div>
      )}

      {tab === 'actionCards' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs">
          <select
            aria-label="按卡牌大类筛选"
            value={cardTypeFilter}
            onChange={(e) => { setCardTypeFilter(e.target.value as typeof cardTypeFilter); setPage(1); }}
            className="rounded-lg border border-white/15 bg-[#121826] px-2 py-1"
          >
            <option value="">全部行动牌类型</option>
            <option value="eventCard">事件牌</option>
            <option value="equipment">装备牌</option>
            <option value="support">支援牌</option>
          </select>
          <select
            aria-label="按子类别筛选"
            value={subtypeFilter}
            onChange={(e) => { setSubtypeFilter(e.target.value); setPage(1); }}
            className="rounded-lg border border-white/15 bg-[#121826] px-2 py-1"
          >
            <option value="">全部子标签</option>
            {SUBTYPE_OPTIONS.map((t) => (
              <option key={t} value={t}>{formatTagLabel(t)}</option>
            ))}
          </select>
          <select
            aria-label="按费用筛选"
            value={costFilter}
            onChange={(e) => { setCostFilter(e.target.value); setPage(1); }}
            className="rounded-lg border border-white/15 bg-[#121826] px-2 py-1"
          >
            <option value="">全部费用</option>
            <option value="0">0 骰</option>
            <option value="1">1 骰</option>
            <option value="2">2 骰</option>
            <option value="3">3 骰</option>
            <option value="4+">4+ 骰</option>
          </select>
        </div>
      )}

      {/* 卡牌网格 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {tab === 'characters' &&
          filteredChars.slice(start, start + PAGE_SIZE).map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setDetailTarget({ kind: 'character', id: ch.id })}
              className="group flex flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-2.5 text-left transition hover:-translate-y-0.5 hover:border-[#f6dc9a]/60 hover:bg-white/[0.08]"
            >
              <CharacterArtworkTile char={ch} size="md" />
              <div className="mt-2 flex items-center justify-between gap-1">
                <span className="truncate text-sm font-bold text-white group-hover:text-[#f6dc9a]">{ch.name}</span>
                <ElementBadge code={ch.element} size={16} />
              </div>
              <div className="truncate text-[10px] text-white/50">{ch.englishName}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {ch.factionTags.slice(0, 1).map((f) => (
                  <span key={f} className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/70">
                    {formatTagLabel(f)}
                  </span>
                ))}
                <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-white/50">{ch.sinceVersion}</span>
              </div>
            </button>
          ))}

        {tab === 'actionCards' &&
          filteredActions.slice(start, start + PAGE_SIZE).map((ac) => (
            <button
              key={ac.id}
              type="button"
              onClick={() => setDetailTarget({ kind: 'actionCard', id: ac.id })}
              className="group flex flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-2.5 text-left transition hover:-translate-y-0.5 hover:border-[#f6dc9a]/60 hover:bg-white/[0.08]"
            >
              <ActionCardArtworkTile card={ac} size="md" />
              <div className="mt-2 truncate text-sm font-bold text-white group-hover:text-[#f6dc9a]">{ac.name}</div>
              <div className="truncate text-[10px] text-white/50">{ac.englishName}</div>
              <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-white/70">{ac.description}</p>
            </button>
          ))}

        {tab === 'derived' &&
          filteredDerived.slice(start, start + PAGE_SIZE).map((ent) => (
            <button
              key={ent.id}
              type="button"
              onClick={() => setDetailTarget({ kind: 'derived', id: ent.id })}
              className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-left transition hover:border-teal-300/50 hover:bg-white/[0.08]"
            >
              <div>
                <span className="rounded bg-teal-500/20 px-1.5 py-0.5 text-[10px] text-teal-200">
                  {ent.type === 'summon' ? '召唤物' : ent.type === 'combatStatus' ? '阵营状态' : ent.type === 'status' ? '角色状态' : actionTypeLabel(ent.type)}
                </span>
                <div className="mt-1.5 text-sm font-bold text-white">{ent.name}</div>
                <div className="text-[10px] text-white/45">{ent.englishName}</div>
                <p className="mt-1 line-clamp-3 text-[11px] text-white/70">{ent.description || '局内衍生效果'}</p>
              </div>
              <div className="mt-2 text-[10px] font-mono text-white/40">ID #{ent.id}</div>
            </button>
          ))}
      </div>

      {/* 分页 */}
      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-xs text-white/75">
        <span>共 {totalItems} 项 · 第 {safePage} / {totalPages} 页</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-white/15 px-3 py-1 hover:bg-white/10 disabled:opacity-40"
          >
            上一页
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-lg border border-white/15 px-3 py-1 hover:bg-white/10 disabled:opacity-40"
          >
            下一页
          </button>
        </div>
      </div>

      <CardDetailModal
        target={detailTarget}
        catalog={catalog}
        onSelectTarget={setDetailTarget}
        onClose={() => setDetailTarget(null)}
      />
    </div>
  );
}
