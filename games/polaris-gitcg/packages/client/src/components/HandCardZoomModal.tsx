import { useEffect, useMemo } from 'react';
import {
  DICE_REQUIREMENT_CODE,
  resolveElementAsset,
  type CatalogDerivedEntityView,
  type CatalogKeywordView,
  type DiceCostItem,
} from '@gitcg/shared';
import type { CatalogIndex } from '../hooks/useCatalog';
import { ActionCardArtworkTile, CostBadges, actionTypeLabel, formatTagLabel } from './CardArtwork';

const BASE = import.meta.env.BASE_URL || '/gitcg/';

function formatCostSentence(cost: DiceCostItem[]): string {
  if (!cost || cost.length === 0) return '0 费（无需消耗元素骰）';
  return cost
    .map((c) => {
      const label =
        c.type === DICE_REQUIREMENT_CODE.ALIGNED
          ? '同色元素骰'
          : c.type === DICE_REQUIREMENT_CODE.VOID
            ? '任意元素骰'
            : c.type === DICE_REQUIREMENT_CODE.ENERGY
              ? '点充能'
              : c.type === DICE_REQUIREMENT_CODE.LEGEND
                ? '枚秘传令'
                : `${resolveElementAsset(c.type, BASE).name}元素骰`;
      return `${c.count} ${label}`;
    })
    .join(' + ');
}

export interface InspectedHandCard {
  cardId: number;
  definitionId: number;
  handCost?: DiceCostItem[];
}

export function HandCardZoomModal({
  inspected,
  catalog,
  canPlay,
  invalidReason,
  hasTune,
  onPlay,
  onTune,
  onOpenDerived,
  onOpenCharacter,
  onClose,
}: {
  inspected: InspectedHandCard | null;
  catalog: CatalogIndex;
  canPlay: boolean;
  invalidReason?: string;
  hasTune: boolean;
  onPlay?: () => void;
  onTune?: () => void;
  onOpenDerived: (id: number) => void;
  onOpenCharacter: (id: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!inspected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspected, onClose]);

  const card = useMemo(() => {
    if (!inspected) return null;
    return catalog.actionCardMap.get(inspected.definitionId) ?? null;
  }, [inspected, catalog]);

  const matchedKeywords = useMemo<CatalogKeywordView[]>(() => {
    if (!card || !catalog.catalog) return [];
    return catalog.catalog.keywords
      .filter((kw) => kw.name.length >= 2 && card.description.includes(kw.name))
      .slice(0, 8);
  }, [card, catalog.catalog]);

  const relatedEntities = useMemo<CatalogDerivedEntityView[]>(() => {
    if (!card) return [];
    return card.relatedEntityIds
      .map((id) => catalog.derivedMap.get(id))
      .filter((ent): ent is CatalogDerivedEntityView => Boolean(ent));
  }, [card, catalog.derivedMap]);

  if (!inspected || !card) return null;

  const effectiveCost = inspected.handCost && inspected.handCost.length > 0 ? inspected.handCost : card.playCost;

  return (
    <div
      data-testid="hand-card-zoom-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`${card.name} 详情`}
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-md sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        className="animate-card-zoom-in relative max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-[#f6dc9a]/45 bg-gradient-to-b from-[#131d2e] to-[#0b111c] p-4 text-white shadow-[0_0_50px_rgba(246,220,154,0.22)] sm:p-6"
      >
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-[#f6dc9a]/20 px-2 py-0.5 text-xs font-bold text-[#f6dc9a]">
                {actionTypeLabel(card.type)}
              </span>
              <h3 className="text-xl font-black text-[#f6dc9a] sm:text-2xl">{card.name}</h3>
              {card.englishName && <span className="text-xs text-white/50">{card.englishName}</span>}
            </div>
            <p className="mt-1 text-xs text-white/55">
              右键任意手牌可随时呼出居中放大面板 · 按 Esc 或点击空白处关闭
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20"
          >
            关闭
          </button>
        </div>

        <div className="grid items-start gap-5 md:grid-cols-[240px_1fr]">
          {/* 左侧：居中高清无裁切 7:12 卡面 */}
          <div className="flex flex-col items-center">
            <div className="rounded-2xl p-1 shadow-[0_0_32px_rgba(226,184,92,0.28)] ring-1 ring-[#f6dc9a]/40">
              <ActionCardArtworkTile card={card} size="lg" className="w-48 sm:w-56" highRes hideCost />
            </div>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {card.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-white/80"
                >
                  {formatTagLabel(tag)}
                </span>
              ))}
            </div>
          </div>

          {/* 右侧：费用、效果说明、当前可用性与快捷操作 */}
          <div className="space-y-3.5">
            <div className="rounded-2xl border border-[#f6dc9a]/25 bg-black/40 p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#f6dc9a]">费用数据</span>
                <CostBadges cost={effectiveCost} />
              </div>
              <div className="text-xs text-white/80">消耗：{formatCostSentence(effectiveCost)}</div>
            </div>

            <div className="rounded-2xl border border-white/15 bg-black/35 p-4">
              <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-white/55">手牌详细效果</div>
              <p className="whitespace-pre-line text-sm leading-relaxed text-white/95">{card.description}</p>
            </div>

            {card.relatedCharacterId && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-white/55">关联角色要求：</span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCharacter(card.relatedCharacterId!);
                  }}
                  className="rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  {catalog.getName(card.relatedCharacterId)}
                </button>
              </div>
            )}

            {relatedEntities.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-bold text-white/55">衍生召唤物 / 状态</div>
                <div className="flex flex-wrap gap-2">
                  {relatedEntities.map((ent) => (
                    <button
                      key={ent.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenDerived(ent.id);
                      }}
                      className="rounded-lg border border-teal-400/35 bg-teal-500/15 px-2.5 py-1 text-xs text-teal-200 hover:bg-teal-500/25"
                    >
                      {ent.type === 'summon' ? '✦ 召唤物：' : '◈ 状态：'}
                      {ent.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {matchedKeywords.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-bold text-white/55">关键词机制说明</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {matchedKeywords.map((kw) => (
                    <div key={kw.id} className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 text-xs">
                      <div className="font-bold text-[#f6dc9a]">{kw.name}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-white/75">{kw.description}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {card.storyText && (
              <p className="rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs italic text-white/55">
                {card.storyTitle ? `「${card.storyTitle}」` : ''}
                {card.storyText}
              </p>
            )}

            {/* 当前对局内状态与快捷执行 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
              <div className="text-xs">
                {canPlay ? (
                  <span className="font-bold text-emerald-300">✦ 当前回合可直接打出</span>
                ) : (
                  <span className="text-rose-300/90">{invalidReason || '当前阶段暂不可打出'}</span>
                )}
              </div>
              <div className="flex gap-2">
                {canPlay && onPlay && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onPlay();
                    }}
                    className="rounded-xl bg-[#f6dc9a] px-3.5 py-1.5 text-xs font-bold text-[#2b1800] hover:brightness-110"
                  >
                    打出此牌
                  </button>
                )}
                {hasTune && onTune && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onTune();
                    }}
                    className="rounded-xl border border-sky-400/40 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/35"
                  >
                    元素调和
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
