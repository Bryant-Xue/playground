/**
 * 手牌面板：多排叠放的手牌 + 文字版「手牌目录」。
 *
 * 设计目标：让玩家一眼看清自己的**全部**手牌（本局不限出牌张数，
 * 手牌最多可能上百张，单排横向滚动是看不到全貌的）。
 *
 * 两种视图：
 *  1. 手牌网格（默认）—— 按点数分组的紧凑网格，多排平铺，点击选牌；
 *  2. 手牌目录（文字）—— 纯文字清单，按点数汇总张数与具体牌面，最省空间。
 *
 * 两个视图里的牌都是同一个 `yourHand` 数组渲染出来的，
 * 选中状态共享，切换视图不会丢失已选中的牌。
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Card, Rank } from '@bluff-cards/shared';
import { RANKS } from '@bluff-cards/shared';
import { CardFace } from './PlayingCard';
import { audio } from '../lib/audio';

export interface HandPanelProps {
  hand: readonly Card[];
  selectedIds: readonly string[];
  canPlay: boolean;
  onToggleCard: (card: Card) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  /** 批量设置选中（拖动划选用） */
  onSetSelected: (ids: string[]) => void;
  /** 开局序号：变化时播放手牌入场动画 */
  dealSeq?: number;
}

type ViewMode = 'grid' | 'text';

const SUIT_TEXT: Record<Card['suit'], string> = {
  spade: '♠',
  heart: '♥',
  club: '♣',
  diamond: '♦',
  joker: '★',
};

function cardText(card: Card): string {
  if (card.kind === 'small') return '小王';
  if (card.kind === 'big') return '大王';
  return `${card.rank}${SUIT_TEXT[card.suit]}`;
}

function isRed(card: Card): boolean {
  return card.kind === 'big' || card.suit === 'heart' || card.suit === 'diamond';
}

export function HandPanel({
  hand,
  selectedIds,
  canPlay,
  onToggleCard,
  onSelectAll,
  onClearSelection,
  onSetSelected,
  dealSeq = 0,
}: HandPanelProps): React.ReactElement {
  const [view, setView] = useState<ViewMode>('grid');
  /** 目录默认折叠：需要时一键展开（文字清单较长，避免一直占满屏幕） */
  const [indexOpen, setIndexOpen] = useState(false);

  /** 按真实点数分组；大小王单独归入「万能牌」 */
  const groups = useMemo(() => {
    const byRank = new Map<Rank, Card[]>();
    const wilds: Card[] = [];
    for (const card of hand) {
      if (card.kind === 'normal' && card.rank) {
        const list = byRank.get(card.rank);
        if (list) list.push(card);
        else byRank.set(card.rank, [card]);
      } else {
        wilds.push(card);
      }
    }
    const orderedRanks = RANKS.filter((rank) => byRank.has(rank));
    return {
      ranks: orderedRanks.map((rank) => ({ rank, cards: byRank.get(rank)! })),
      wilds,
    };
  }, [hand]);

  const selectedCount = selectedIds.length;

  return (
    <div className="space-y-2">
      {/* -------------------------- 头部工具条 -------------------------- */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-[11px] text-white/55">
          <span data-testid="hand-count">手牌 {hand.length} 张</span>
          {selectedCount > 0 && (
            <span data-testid="selected-count" className="text-gold-400">
              已选 {selectedCount} 张
            </span>
          )}
          {hand.length > 0 && (
            <span data-testid="hand-breakdown" className="hidden text-white/45 md:inline">
              {groups.ranks.map(({ rank, cards }) => `${rank}×${cards.length}`).join(' ')}
              {groups.wilds.length > 0 && (
                <span className="text-gold-400/80"> 王×{groups.wilds.length}</span>
              )}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* 视图切换 */}
          <div className="flex overflow-hidden rounded-lg border border-white/12">
            <button
              type="button"
              data-testid="hand-view-grid"
              onClick={() => setView('grid')}
              className={`px-2.5 py-1.5 text-[11px] transition ${
                view === 'grid'
                  ? 'bg-gold-400 font-semibold text-ink-900'
                  : 'bg-white/[0.04] text-white/70 hover:bg-white/[0.1]'
              }`}
            >
              牌面
            </button>
            <button
              type="button"
              data-testid="hand-view-text"
              onClick={() => {
                setView('text');
                setIndexOpen(true);
              }}
              className={`px-2.5 py-1.5 text-[11px] transition ${
                view === 'text'
                  ? 'bg-gold-400 font-semibold text-ink-900'
                  : 'bg-white/[0.04] text-white/70 hover:bg-white/[0.1]'
              }`}
            >
              目录
            </button>
          </div>

          {hand.length > 0 && canPlay && selectedCount < hand.length && (
            <button
              type="button"
              data-testid="hand-select-all"
              className="rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-white/70 hover:bg-white/[0.1]"
              onClick={onSelectAll}
            >
              全选
            </button>
          )}
          {selectedCount > 0 && (
            <button
              type="button"
              data-testid="hand-clear-selection"
              className="rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-white/70 hover:bg-white/[0.1]"
              onClick={onClearSelection}
            >
              清空选择
            </button>
          )}
        </div>
      </div>

      {/* ---------------------- 视图一：斗地主式叠放手牌 ---------------------- */}
      {view === 'grid' &&
        (hand.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 py-6 text-center text-sm text-white/40">
            你的手牌已经打完 🎉
          </div>
        ) : (
          <FanHand
            hand={hand}
            selectedIds={selectedIds}
            canPlay={canPlay}
            dealSeq={dealSeq}
            onSetSelected={onSetSelected}
          />
        ))}

      {/* ---------------------- 视图二：文字手牌目录 ---------------------- */}
      {view === 'text' && (
        <div
          data-testid="hand-index"
          className="max-h-[38vh] overflow-y-auto rounded-xl border border-white/10 bg-black/25 p-2 sm:max-h-[32vh]"
        >
          {hand.length === 0 ? (
            <p className="py-4 text-center text-sm text-white/40">手牌已打完 🎉</p>
          ) : (
            <table className="w-full border-collapse text-left text-[11px] leading-tight">
              <thead>
                <tr className="text-white/45">
                  <th className="px-1.5 py-1 font-normal">点数</th>
                  <th className="px-1.5 py-1 font-normal">张数</th>
                  <th className="px-1.5 py-1 font-normal">具体牌面</th>
                </tr>
              </thead>
              <tbody>
                {groups.ranks.map(({ rank, cards }) => (
                  <tr key={rank} className="border-t border-white/8">
                    <td className="px-1.5 py-1 align-top">
                      <button
                        type="button"
                        data-testid={`index-rank-${rank}`}
                        disabled={!canPlay}
                        onClick={() => cards.forEach((card) => onToggleCard(card))}
                        className={
                          canPlay
                            ? 'font-bold text-gold-400 hover:underline disabled:no-underline'
                            : 'font-bold text-gold-400/60'
                        }
                        title={canPlay ? `点击选中所有 ${rank}` : undefined}
                      >
                        {rank}
                      </button>
                    </td>
                    <td className="px-1.5 py-1 align-top tabular-nums text-white/80">
                      {cards.length}
                    </td>
                    <td className="px-1.5 py-1 align-top text-white/65">
                      {cards.map((card) => {
                        const chosen = selectedIds.includes(card.id);
                        return (
                          <button
                            key={card.id}
                            type="button"
                            disabled={!canPlay}
                            onClick={() => onToggleCard(card)}
                            className={`mr-1 mb-0.5 inline-block rounded px-1 py-0.5 font-mono transition ${
                              chosen
                                ? 'bg-gold-400 text-ink-900'
                                : isRed(card)
                                  ? 'bg-white/[0.06] text-rose-300 hover:bg-white/[0.14]'
                                  : 'bg-white/[0.06] text-white/80 hover:bg-white/[0.14]'
                            } ${canPlay ? '' : 'cursor-default opacity-70'}`}
                            title={chosen ? '点击取消选择' : '点击选中'}
                          >
                            {cardText(card)}
                          </button>
                        );
                      })}
                    </td>
                  </tr>
                ))}

                {groups.wilds.length > 0 && (
                  <tr className="border-t border-gold-400/25">
                    <td className="px-1.5 py-1 align-top">
                      <button
                        type="button"
                        data-testid="index-rank-wild"
                        disabled={!canPlay}
                        onClick={() => groups.wilds.forEach((card) => onToggleCard(card))}
                        className={
                          canPlay
                            ? 'font-bold text-gold-400 hover:underline'
                            : 'font-bold text-gold-400/60'
                        }
                        title="万能牌：可声明为任意点数"
                      >
                        王
                      </button>
                    </td>
                    <td className="px-1.5 py-1 align-top tabular-nums text-white/80">
                      {groups.wilds.length}
                    </td>
                    <td className="px-1.5 py-1 align-top text-white/65">
                      {groups.wilds.map((card) => {
                        const chosen = selectedIds.includes(card.id);
                        return (
                          <button
                            key={card.id}
                            type="button"
                            disabled={!canPlay}
                            onClick={() => onToggleCard(card)}
                            className={`mr-1 mb-0.5 inline-block rounded px-1 py-0.5 font-mono transition ${
                              chosen
                                ? 'bg-gold-400 text-ink-900'
                                : 'bg-gold-400/15 text-gold-400 hover:bg-gold-400/25'
                            }`}
                            title="万能牌：可声明为任意点数"
                          >
                            {cardText(card)}
                          </button>
                        );
                      })}
                    </td>
                  </tr>
                )}

                {/* 汇总行 */}
                <tr className="border-t border-white/15 text-white/45">
                  <td className="px-1.5 py-1 font-semibold">合计</td>
                  <td className="px-1.5 py-1 tabular-nums font-semibold">{hand.length}</td>
                  <td className="px-1.5 py-1">
                    {groups.ranks.length} 种点数
                    {groups.wilds.length > 0 ? ` + ${groups.wilds.length} 张万能牌` : ''}
                  </td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* 目录折叠开关（牌面视图下也能快速瞄一眼文字清单） */}
      {view === 'grid' && hand.length > 0 && (
        <button
          type="button"
          data-testid="toggle-hand-index"
          onClick={() => setIndexOpen((open) => !open)}
          className="short-hide w-full rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-white/55 hover:bg-white/[0.08]"
        >
          {indexOpen ? '收起点数目录 ▲' : '展开点数目录（文字版）▼'}
        </button>
      )}

      {view === 'grid' && indexOpen && hand.length > 0 && (
        <div
          data-testid="hand-index"
          className="max-h-32 overflow-y-auto rounded-xl border border-white/10 bg-black/25 p-2 text-[11px] leading-relaxed"
        >
          {groups.ranks.map(({ rank, cards }) => (
            <div key={rank} className="flex flex-wrap items-baseline gap-1">
              <span className="w-9 shrink-0 font-bold text-gold-400">{rank}</span>
              <span className="w-8 shrink-0 tabular-nums text-white/50">×{cards.length}</span>
              <span className="text-white/70">
                {cards.map((card) => cardText(card)).join(' ')}
              </span>
            </div>
          ))}
          {groups.wilds.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-1">
              <span className="w-9 shrink-0 font-bold text-gold-400">王</span>
              <span className="w-8 shrink-0 tabular-nums text-white/50">
                ×{groups.wilds.length}
              </span>
              <span className="text-gold-400/80">
                {groups.wilds.map((card) => cardText(card)).join(' ')}
              </span>
            </div>
          )}
          <div className="mt-1 flex flex-wrap items-baseline gap-1 border-t border-white/10 pt-1">
            <span className="w-9 shrink-0 font-semibold text-white/60">合计</span>
            <span className="w-8 shrink-0 tabular-nums font-semibold text-white/80">
              {hand.length}
            </span>
            <span className="text-white/45">张</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** 供测试与其它组件复用：把一张牌转成文字表示 */
export { cardText };

/* -------------------------------------------------------------------------- */
/*                          斗地主式叠放手牌（可划选）                          */
/* -------------------------------------------------------------------------- */

/**
 * 布局：牌按点数排好序后横向叠放，每张露出左侧的角标；
 * 一排放不下时自动分成多排（下一排压住上一排的下半部分），每排居中。
 *
 * 选中的牌：上浮、金色描边发光、轻微上下晃动（见 index.css 的 .hand-slot.is-selected）。
 *
 * 交互：按下后左右划过多张牌可以连续选中 / 取消（与第一张牌的切换方向一致），
 * 和欢乐斗地主的划牌手感一样；单击即切换单张。
 *
 * 实现细节：每个「牌位按钮」只有露出的那一条宽（最后一张为整张宽），
 * 牌面作为子元素向右溢出、被下一张盖住。这样点击永远落在看得见的那张牌上。
 */
function FanHand({
  hand,
  selectedIds,
  canPlay,
  dealSeq,
  onSetSelected,
}: {
  hand: readonly Card[];
  selectedIds: readonly string[];
  canPlay: boolean;
  dealSeq: number;
  onSetSelected: (ids: string[]) => void;
}): React.ReactElement {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /** 手牌区最多占的高度：移动端锁定整屏不滚动，所以手牌必须塞进这块区域 */
  const [viewportH, setViewportH] = useState(() => (typeof window === 'undefined' ? 800 : window.innerHeight));
  useEffect(() => {
    const update = () => setViewportH(window.innerHeight);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const layout = useMemo(() => {
    const maxH = Math.max(120, Math.round(viewportH * (viewportH < 760 ? 0.34 : 0.45)));
    const baseW = width >= 1100 ? 78 : width >= 760 ? 70 : width >= 480 ? 58 : 50;
    const usable = Math.max(baseW, width - 8);
    const compute = (cardW: number, gapRatio: number) => {
      const cardH = Math.round(cardW * 1.4);
      const minStep = Math.round(cardW * 0.4);
      const maxStep = Math.round(cardW * 0.62);
      const perRowMax = Math.max(1, Math.floor((usable - cardW) / minStep) + 1);
      const rows = Math.max(1, Math.ceil(hand.length / perRowMax));
      const perRow = Math.ceil(hand.length / rows);
      const step = perRow > 1 ? Math.min(maxStep, Math.floor((usable - cardW) / (perRow - 1))) : maxStep;
      const rowGap = Math.round(cardH * gapRatio);
      const lift = Math.round(cardH * 0.2);
      const total = cardH + (rows - 1) * rowGap + lift + 4;
      return { cardW, cardH, step, perRow, rows, rowGap, lift, total };
    };
    // 先压缩排间距（角标仍可见），再逐步缩小牌面，直到放得下
    for (let cardW = baseW; cardW >= 40; cardW -= 2) {
      for (const ratio of [0.56, 0.5, 0.45]) {
        const l = compute(cardW, ratio);
        if (l.total <= maxH) return { ...l, maxH };
      }
    }
    return { ...compute(40, 0.45), maxH };
  }, [width, hand.length, viewportH]);

  const rows = useMemo(() => {
    const list: Card[][] = [];
    for (let i = 0; i < hand.length; i += layout.perRow) list.push(hand.slice(i, i + layout.perRow));
    return list;
  }, [hand, layout.perRow]);

  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  /* ------------------------------ 划选 ------------------------------ */
  const drag = useRef<{ mode: 'add' | 'remove'; visited: Set<string>; base: Set<string>; pointerId: number } | null>(
    null,
  );
  const lastPointerAt = useRef(0);

  const cardIdAt = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const slot = el?.closest('[data-card-id]') as HTMLElement | null;
    if (!slot || !wrapRef.current?.contains(slot)) return null;
    return slot.dataset.cardId ?? null;
  };

  const apply = (id: string) => {
    const state = drag.current;
    if (!state || state.visited.has(id)) return;
    state.visited.add(id);
    // 用划选过程中自己维护的集合，而不是等 React 重渲染后的 selected，
    // 否则手指划得快、两次移动之间还没重渲染时会丢牌
    const next = state.base;
    if (state.mode === 'add') next.add(id);
    else next.delete(id);
    audio.play(state.mode === 'add' ? 'select' : 'deselect');
    onSetSelected(hand.filter((card) => next.has(card.id)).map((card) => card.id));
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!canPlay || event.button > 0) return;
    const id = cardIdAt(event.clientX, event.clientY);
    if (!id) return;
    lastPointerAt.current = Date.now();
    drag.current = {
      mode: selectedRef.current.has(id) ? 'remove' : 'add',
      visited: new Set(),
      base: new Set(selectedRef.current),
      pointerId: event.pointerId,
    };
    apply(id);
  };
  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    const id = cardIdAt(event.clientX, event.clientY);
    if (id) apply(id);
  };
  const endDrag = () => {
    drag.current = null;
  };
  useEffect(() => {
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    return () => {
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  }, []);

  /** 键盘（回车 / 空格）触发的点击：没有指针事件，直接切换 */
  const onKeyboardClick = (card: Card, event: React.MouseEvent) => {
    if (!canPlay) return;
    if (Date.now() - lastPointerAt.current < 600 && event.detail !== 0) return;
    const next = new Set(selectedRef.current);
    if (next.has(card.id)) next.delete(card.id);
    else next.add(card.id);
    audio.play(next.has(card.id) ? 'select' : 'deselect');
    onSetSelected(hand.filter((c) => next.has(c.id)).map((c) => c.id));
  };

  const height = layout.cardH + (rows.length - 1) * layout.rowGap + layout.lift + 4;
  /** 极端情况（上百张牌）放不下时才允许手牌区内部上下滚动 */
  const overflow = height > layout.maxH;
  let globalIndex = 0;

  return (
    <div
      ref={wrapRef}
      data-testid="hand-grid"
      className={`fan-hand relative w-full ${canPlay ? 'is-playable' : 'is-waiting'} ${overflow ? 'is-overflow' : ''}`}
      style={{ height: Math.min(height, layout.maxH), overflowY: overflow ? 'auto' : 'visible' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
    >
      {rows.map((row, rowIndex) => {
        const rowWidth = layout.cardW + (row.length - 1) * layout.step;
        const left0 = Math.max(0, (width - rowWidth) / 2);
        return row.map((card, i) => {
          const isLast = i === row.length - 1;
          const isSelected = selected.has(card.id);
          const index = globalIndex++;
          return (
            <button
              key={card.id}
              type="button"
              data-testid="hand-card"
              data-card-id={card.id}
              data-rank={card.rank ?? card.kind}
              aria-pressed={isSelected}
              aria-label={`牌 ${cardText(card)}`}
              disabled={!canPlay}
              onClick={(event) => onKeyboardClick(card, event)}
              className={`hand-slot ${isSelected ? 'is-selected' : ''}`}
              style={{
                left: left0 + i * layout.step,
                top: layout.lift + rowIndex * layout.rowGap,
                width: isLast ? layout.cardW : layout.step,
                height: layout.cardH,
                zIndex: rowIndex * 200 + i + 1,
                ['--lift' as string]: `${-layout.lift}px`,
              }}
            >
              <span
                key={`deal-${dealSeq}`}
                className="hand-slot-card"
                style={{ animationDelay: `${Math.min(index, 60) * 14}ms` }}
              >
                <CardFace card={card} width={layout.cardW} />
              </span>
            </button>
          );
        });
      })}
    </div>
  );
}
