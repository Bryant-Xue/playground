import { useMemo, useState } from 'react';
import {
  DICE_CODE,
  PRESET_DECKS,
  resolveElementAsset,
  type DeckSpec,
  type SavedDeckRecord,
} from '@gitcg/shared';
import type { CatalogIndex } from '../hooks/useCatalog';
import {
  ActionCardArtworkTile,
  CharacterArtworkTile,
  ElementBadge,
  formatTagLabel,
} from './CardArtwork';
import { CardDetailModal, type DetailTarget } from './CardDetailModal';

const ELEMENTS = [DICE_CODE.CRYO, DICE_CODE.HYDRO, DICE_CODE.PYRO, DICE_CODE.ELECTRO, DICE_CODE.ANEMO, DICE_CODE.GEO, DICE_CODE.DENDRO];

export function DeckBuilder({
  catalog,
  savedDecks,
  activeDeckId,
  onSelectActiveDeck,
  onSaveDeck,
  onCreateDeck,
  onDuplicateDeck,
  onDeleteDeck,
  onValidateServer,
  onEncodeShareCode,
  onDecodeShareCode,
  onGoPlayWithDeck,
}: {
  catalog: CatalogIndex;
  savedDecks: SavedDeckRecord[];
  activeDeckId: string;
  onSelectActiveDeck: (id: string) => void;
  onSaveDeck: (record: Omit<SavedDeckRecord, 'updatedAt'>) => SavedDeckRecord;
  onCreateDeck: (name: string, deck: DeckSpec, source?: SavedDeckRecord['source']) => SavedDeckRecord;
  onDuplicateDeck: (id: string) => SavedDeckRecord | null;
  onDeleteDeck: (id: string) => void;
  onValidateServer: (deck: DeckSpec) => Promise<{ ok: boolean; message?: string }>;
  onEncodeShareCode: (deck: DeckSpec) => Promise<{ ok: true; data: { code: string } } | { ok: false; message: string }>;
  onDecodeShareCode: (code: string) => Promise<{ ok: true; data: { deck: DeckSpec; validation: { ok: boolean; message?: string } } } | { ok: false; message: string }>;
  onGoPlayWithDeck: (record: SavedDeckRecord) => void;
}) {
  const currentRecord = useMemo(
    () => savedDecks.find((d) => d.id === activeDeckId) ?? savedDecks[0],
    [savedDecks, activeDeckId],
  );

  const [draftName, setDraftName] = useState(() => currentRecord?.name ?? '我的新牌组');
  const [characters, setCharacters] = useState<number[]>(() => currentRecord?.deck.characters ?? []);
  const [cards, setCards] = useState<number[]>(() => currentRecord?.deck.cards ?? []);
  const [pickerTab, setPickerTab] = useState<'characters' | 'actionCards'>('characters');
  const [query, setQuery] = useState('');
  const [elementFilter, setElementFilter] = useState(0);
  const [typeFilter, setTypeFilter] = useState<'' | 'eventCard' | 'equipment' | 'support'>('');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [detailTarget, setDetailTarget] = useState<DetailTarget | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [shareInput, setShareInput] = useState('');
  const [shareOutput, setShareOutput] = useState('');
  const [page, setPage] = useState(1);

  const loadIntoDraft = (rec: SavedDeckRecord) => {
    onSelectActiveDeck(rec.id);
    setDraftName(rec.name);
    setCharacters([...rec.deck.characters]);
    setCards([...rec.deck.cards]);
    setNotice(null);
    setShareOutput('');
  };

  const charTags = useMemo(() => {
    const out: string[] = [];
    for (const cid of characters) {
      const ch = catalog.charMap.get(cid);
      if (ch) out.push(...ch.tags);
    }
    return out;
  }, [characters, catalog.charMap]);

  const cardCounts = useMemo(() => {
    const m = new Map<number, number>();
    for (const id of cards) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [cards]);

  const legendCount = useMemo(() => {
    let n = 0;
    for (const id of cards) {
      if (catalog.actionCardMap.get(id)?.tags.includes('GCG_TAG_LEGEND')) n += 1;
    }
    return n;
  }, [cards, catalog.actionCardMap]);

  const cardIneligibleReason = (cardId: number): string | null => {
    const card = catalog.actionCardMap.get(cardId);
    if (!card) return '非标准卡牌';
    if (card.relatedCharacterId !== null && !characters.includes(card.relatedCharacterId)) {
      return `需携带 ${catalog.getName(card.relatedCharacterId)}`;
    }
    if (card.relatedCharacterTags.length > 0) {
      const rem = charTags.slice();
      for (const req of card.relatedCharacterTags) {
        const i = rem.indexOf(req);
        if (i === -1) return `需满足 ${card.relatedCharacterTags.map(formatTagLabel).join('+')}`;
        rem.splice(i, 1);
      }
    }
    return null;
  };

  const toggleCharacter = (id: number) => {
    setNotice(null);
    if (characters.includes(id)) {
      setCharacters((prev) => prev.filter((x) => x !== id));
      return;
    }
    if (characters.length >= 3) {
      setNotice({ ok: false, text: '出战角色已满 3 名，请先移除 1 名角色后再添加。' });
      return;
    }
    setCharacters((prev) => [...prev, id]);
  };

  const addActionCard = (id: number) => {
    setNotice(null);
    const card = catalog.actionCardMap.get(id);
    if (!card) return;
    if (cards.length >= 30) {
      setNotice({ ok: false, text: '行动牌已满 30 张。' });
      return;
    }
    const reason = cardIneligibleReason(id);
    if (reason) {
      setNotice({ ok: false, text: `当前角色阵容无法携带「${card.name}」（${reason}）。` });
      return;
    }
    const isLegend = card.tags.includes('GCG_TAG_LEGEND');
    const isSingleton = isLegend || card.tags.includes('GCG_TAG_CARD_BLESSING');
    if (isLegend && legendCount >= 1) {
      setNotice({ ok: false, text: '每副牌组最多只能携带 1 张「秘传」卡牌。' });
      return;
    }
    const cur = cardCounts.get(id) ?? 0;
    const maxCopy = isSingleton ? 1 : 2;
    if (cur >= maxCopy) {
      setNotice({ ok: false, text: `「${card.name}」最多携带 ${maxCopy} 张。` });
      return;
    }
    setCards((prev) => [...prev, id]);
  };

  const removeOneActionCard = (id: number) => {
    setNotice(null);
    setCards((prev) => {
      const idx = prev.indexOf(id);
      if (idx === -1) return prev;
      const next = prev.slice();
      next.splice(idx, 1);
      return next;
    });
  };

  const handleSave = async (andUse = false) => {
    const deck: DeckSpec = { characters, cards };
    const check = await onValidateServer(deck);
    if (!check.ok) {
      setNotice({ ok: false, text: check.message ?? '牌组未通过服务端校验' });
      return;
    }
    const cleanName = draftName.trim().slice(0, 32) || '自定义牌组';
    const saved = currentRecord && currentRecord.source === 'custom'
      ? onSaveDeck({ id: currentRecord.id, name: cleanName, deck, source: 'custom' })
      : onCreateDeck(cleanName, deck, 'custom');
    onSelectActiveDeck(saved.id);
    setDraftName(saved.name);
    setNotice({ ok: true, text: `已保存并校验通过：「${saved.name}」（3 角色 + 30 行动牌）` });
    if (andUse) onGoPlayWithDeck(saved);
  };

  const handleExportCode = async () => {
    const res = await onEncodeShareCode({ characters, cards });
    if (!res.ok) {
      setNotice({ ok: false, text: res.message });
      return;
    }
    setShareOutput(res.data.code);
    setNotice({ ok: true, text: '已生成原神七圣召唤 v7.1.0 官方兼容分享码。' });
  };

  const handleImportCode = async () => {
    const res = await onDecodeShareCode(shareInput);
    if (!res.ok) {
      setNotice({ ok: false, text: res.message });
      return;
    }
    setCharacters([...res.data.deck.characters]);
    setCards([...res.data.deck.cards]);
    if (!res.data.validation.ok) {
      setNotice({ ok: false, text: `已解析分享码，但牌组不完整或不符合规则：${res.data.validation.message}` });
      return;
    }
    setNotice({ ok: true, text: '成功导入官方分享码！可编辑后点击保存。' });
  };

  const q = query.trim().toLowerCase();
  const filteredChars = useMemo(() => {
    if (!catalog.catalog) return [];
    return catalog.catalog.characters.filter((c) => {
      if (elementFilter && c.element !== elementFilter) return false;
      if (q && !`${c.name} ${c.englishName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [catalog.catalog, elementFilter, q]);

  const filteredActions = useMemo(() => {
    if (!catalog.catalog) return [];
    return catalog.catalog.actionCards.filter((c) => {
      if (typeFilter && c.type !== typeFilter) return false;
      if (onlyAvailable && cardIneligibleReason(c.id)) return false;
      if (q && !`${c.name} ${c.englishName} ${c.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [catalog.catalog, typeFilter, onlyAvailable, q, characters, charTags]);

  const deckSynergies = useMemo(() => {
    const tagCounts = new Map<string, number>();
    for (const tag of charTags) {
      if (tag.startsWith('GCG_TAG_ELEMENT_') || tag.startsWith('GCG_TAG_NATION_') || tag.startsWith('GCG_TAG_CAMP_')) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
    return [...tagCounts.entries()]
      .filter(([, count]) => count >= 2)
      .map(([tag, count]) => ({ tag, count, label: formatTagLabel(tag) }));
  }, [charTags]);

  const diceCostBins = useMemo(() => {
    const bins = [0, 0, 0, 0, 0];
    for (const id of cards) {
      const card = catalog.actionCardMap.get(id);
      const total = (card?.playCost ?? []).reduce((s, item) => s + item.count, 0);
      const idx = Math.min(4, Math.max(0, total));
      bins[idx] = (bins[idx] ?? 0) + 1;
    }
    return bins;
  }, [cards, catalog.actionCardMap]);

  const PAGE = 18;
  const listLen = pickerTab === 'characters' ? filteredChars.length : filteredActions.length;
  const maxPage = Math.max(1, Math.ceil(listLen / PAGE));
  const curPage = Math.min(page, maxPage);
  const start = (curPage - 1) * PAGE;

  const groupedDeckCards = useMemo(() => {
    return [...cardCounts.entries()]
      .map(([id, count]) => ({ id, count, card: catalog.actionCardMap.get(id) }))
      .sort((a, b) => a.id - b.id);
  }, [cardCounts, catalog.actionCardMap]);

  if (catalog.loading) {
    return <div className="py-12 text-center text-sm text-white/70">正在初始化构筑器卡牌数据…</div>;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_370px]">
      {/* 左侧选卡区 */}
      <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setPickerTab('characters'); setPage(1); }}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
                pickerTab === 'characters' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/80 hover:bg-white/15'
              }`}
            >
              1. 选择角色牌 ({characters.length}/3)
            </button>
            <button
              type="button"
              onClick={() => { setPickerTab('actionCards'); setPage(1); }}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
                pickerTab === 'actionCards' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/80 hover:bg-white/15'
              }`}
            >
              2. 选择行动牌 ({cards.length}/30)
            </button>
          </div>

          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            placeholder="搜索卡牌中英文名称…"
            className="rounded-xl border border-white/15 bg-black/35 px-3 py-1.5 text-xs outline-none focus:border-[#f6dc9a] sm:w-56"
          />
        </div>

        {pickerTab === 'characters' ? (
          <div className="flex flex-wrap gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => { setElementFilter(0); setPage(1); }}
              className={`rounded-lg px-2 py-1 ${elementFilter === 0 ? 'bg-[#f6dc9a] font-bold text-[#2b1800]' : 'bg-white/5 text-white/75'}`}
            >
              全部
            </button>
            {ELEMENTS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => { setElementFilter(c); setPage(1); }}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 ${
                  elementFilter === c ? 'bg-white/20 ring-1 ring-[#f6dc9a]' : 'bg-white/5 text-white/75'
                }`}
              >
                <ElementBadge code={c} size={13} />
                <span>{resolveElementAsset(c).name}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {([['', '全部行动牌'], ['eventCard', '事件牌'], ['equipment', '装备牌'], ['support', '支援牌']] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => { setTypeFilter(v); setPage(1); }}
                className={`rounded-lg px-2.5 py-1 ${typeFilter === v ? 'bg-[#f6dc9a] font-bold text-[#2b1800]' : 'bg-white/5 text-white/75'}`}
              >
                {label}
              </button>
            ))}
            <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 text-[11px] text-white/80">
              <input
                type="checkbox"
                checked={onlyAvailable}
                onChange={(e) => { setOnlyAvailable(e.target.checked); setPage(1); }}
                className="accent-[#f6dc9a]"
              />
              <span>仅看当前阵容可用</span>
            </label>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
          {pickerTab === 'characters' &&
            filteredChars.slice(start, start + PAGE).map((ch) => {
              const selected = characters.includes(ch.id);
              return (
                <div
                  key={ch.id}
                  className={`rounded-xl border p-2 transition ${
                    selected ? 'border-emerald-400 bg-emerald-500/10' : 'border-white/10 bg-black/25 hover:border-white/25'
                  }`}
                >
                  <CharacterArtworkTile char={ch} size="sm" />
                  <div className="mt-1.5 flex items-center justify-between gap-1">
                    <span className="truncate text-xs font-bold text-white">{ch.name}</span>
                    <button
                      type="button"
                      onClick={() => setDetailTarget({ kind: 'character', id: ch.id })}
                      className="text-[10px] text-[#f6dc9a] hover:underline"
                    >
                      详情
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleCharacter(ch.id)}
                    className={`mt-1.5 w-full rounded-lg py-1 text-[11px] font-bold ${
                      selected ? 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30' : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    {selected ? '移除角色' : '+ 加入队伍'}
                  </button>
                </div>
              );
            })}

          {pickerTab === 'actionCards' &&
            filteredActions.slice(start, start + PAGE).map((ac) => {
              const count = cardCounts.get(ac.id) ?? 0;
              const reason = cardIneligibleReason(ac.id);
              const isSingleton = ac.tags.includes('GCG_TAG_LEGEND') || ac.tags.includes('GCG_TAG_CARD_BLESSING');
              const maxCopy = isSingleton ? 1 : 2;
              return (
                <div
                  key={ac.id}
                  className={`rounded-xl border p-2 transition ${
                    reason ? 'border-white/5 bg-black/20 opacity-65' : 'border-white/10 bg-black/25 hover:border-white/25'
                  }`}
                >
                  <ActionCardArtworkTile card={ac} size="sm" />
                  <div className="mt-1.5 flex items-center justify-between gap-1">
                    <span className="truncate text-xs font-bold text-white">{ac.name}</span>
                    <button
                      type="button"
                      onClick={() => setDetailTarget({ kind: 'actionCard', id: ac.id })}
                      className="text-[10px] text-[#f6dc9a] hover:underline"
                    >
                      详情
                    </button>
                  </div>
                  {reason && <div className="truncate text-[10px] text-amber-300">{reason}</div>}
                  <div className="mt-1.5 flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] text-white/60">{count}/{maxCopy}</span>
                    <div className="flex gap-1">
                      {count > 0 && (
                        <button
                          type="button"
                          onClick={() => removeOneActionCard(ac.id)}
                          className="rounded bg-white/10 px-2 py-0.5 text-xs hover:bg-rose-500/30"
                        >
                          -
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={Boolean(reason) || count >= maxCopy || cards.length >= 30}
                        onClick={() => addActionCard(ac.id)}
                        className="rounded bg-[#f6dc9a]/20 px-2.5 py-0.5 text-xs font-bold text-[#f6dc9a] hover:bg-[#f6dc9a]/35 disabled:opacity-35"
                      >
                        + 添加
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
        </div>

        <div className="flex items-center justify-between pt-1 text-xs text-white/65">
          <span>第 {curPage} / {maxPage} 页（{listLen} 项）</span>
          <div className="flex gap-2">
            <button type="button" disabled={curPage <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-white/15 px-2.5 py-1 disabled:opacity-40">
              上一页
            </button>
            <button type="button" disabled={curPage >= maxPage} onClick={() => setPage((p) => p + 1)} className="rounded border border-white/15 px-2.5 py-1 disabled:opacity-40">
              下一页
            </button>
          </div>
        </div>
      </div>

      {/* 右侧当前牌组管理区 */}
      <aside className="space-y-3 rounded-2xl border border-[#e2b85c]/25 bg-white/[0.045] p-4">
        <div>
          <label className="mb-1 block text-xs text-white/60">已保存牌组 / 预设模板</label>
          <select
            aria-label="选择已保存牌组"
            value={currentRecord?.id ?? ''}
            onChange={(e) => {
              const found = savedDecks.find((d) => d.id === e.target.value);
              if (found) loadIntoDraft(found);
            }}
            className="w-full rounded-xl border border-white/15 bg-[#121622] px-3 py-2 text-xs"
          >
            {savedDecks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.deck.characters.length}角色/{d.deck.cards.length}牌)
              </option>
            ))}
          </select>

          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                const created = onCreateDeck('新建空白牌组', { characters: [], cards: [] }, 'custom');
                loadIntoDraft(created);
              }}
              className="rounded-lg border border-white/15 bg-white/5 px-2 py-1 hover:bg-white/15"
            >
              + 新建
            </button>
            <button
              type="button"
              onClick={() => {
                if (!currentRecord) return;
                const copy = onDuplicateDeck(currentRecord.id);
                if (copy) loadIntoDraft(copy);
              }}
              className="rounded-lg border border-white/15 bg-white/5 px-2 py-1 hover:bg-white/15"
            >
              复制
            </button>
            {currentRecord && savedDecks.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  onDeleteDeck(currentRecord.id);
                  const next = savedDecks.find((d) => d.id !== currentRecord.id);
                  if (next) loadIntoDraft(next);
                }}
                className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-rose-200 hover:bg-rose-500/20"
              >
                删除
              </button>
            )}
            <select
              aria-label="加载内置预设模板"
              value=""
              onChange={(e) => {
                const preset = PRESET_DECKS.find((p) => p.id === e.target.value);
                if (!preset) return;
                setDraftName(`${preset.name} 改`);
                setCharacters([...preset.deck.characters]);
                setCards([...preset.deck.cards]);
                setNotice({ ok: true, text: `已载入预设「${preset.name}」，可自由修改后保存。` });
              }}
              className="rounded-lg border border-white/15 bg-[#121622] px-2 py-1 text-[11px]"
            >
              <option value="">载入预设…</option>
              {PRESET_DECKS.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs text-white/60">牌组名称</label>
          <input
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            maxLength={32}
            className="w-full rounded-xl border border-white/15 bg-black/35 px-3 py-1.5 text-xs outline-none focus:border-[#f6dc9a]"
          />
        </div>

        {/* 3 角色槽位 + 共鸣与费用曲线 */}
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-bold text-white/80">出战角色（{characters.length} / 3）</span>
            {characters.length === 3 && <span className="text-emerald-300">✓ 已满</span>}
          </div>
          {deckSynergies.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1">
              {deckSynergies.map((sy) => (
                <span key={sy.tag} className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 ring-1 ring-emerald-400/30">
                  ✦ 可携带 {sy.label}（{sy.count}/3）
                </span>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 gap-1.5">
            {[0, 1, 2].map((slot) => {
              const cid = characters[slot];
              const ch = cid ? catalog.charMap.get(cid) : undefined;
              return ch ? (
                <button
                  key={`${slot}-${cid}`}
                  type="button"
                  onClick={() => toggleCharacter(ch.id)}
                  className="flex flex-col items-center rounded-xl border border-[#f6dc9a]/40 bg-black/35 p-1.5 text-center hover:border-rose-400"
                  title="点击移除该角色"
                >
                  <ElementBadge code={ch.element} size={18} />
                  <span className="mt-1 w-full truncate text-[11px] font-bold">{ch.name}</span>
                </button>
              ) : (
                <div key={slot} className="flex h-12 items-center justify-center rounded-xl border border-dashed border-white/15 text-[10px] text-white/35">
                  空位
                </div>
              );
            })}
          </div>
        </div>

        {/* 费用分布条形图 */}
        <div className="rounded-xl border border-white/10 bg-black/25 p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-white/70">
            <span>行动牌骰费曲线</span>
            <span>0 / 1 / 2 / 3 / 4+</span>
          </div>
          <div className="grid grid-cols-5 items-end gap-1.5 pt-1">
            {diceCostBins.map((count, binIdx) => {
              const h = Math.max(4, Math.min(28, count * 3));
              return (
                <div key={binIdx} className="flex flex-col items-center gap-0.5 text-[10px]">
                  <span className="font-mono text-white/65">{count}</span>
                  <div className="w-full rounded-t bg-[#f6dc9a]/75" style={{ height: `${h}px` }} />
                  <span className="text-white/45">{binIdx === 4 ? '4+' : binIdx}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 30 行动牌清单 */}
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-bold text-white/80">行动牌（{cards.length} / 30）</span>
            <span className="text-[11px] text-white/55">秘传 {legendCount}/1</span>
          </div>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-black/30 p-2 text-xs">
            {groupedDeckCards.length === 0 && (
              <div className="py-4 text-center text-white/40">暂未添加行动牌，请从左侧选择或导入分享码</div>
            )}
            {groupedDeckCards.map(({ id, count, card }) => (
              <div key={id} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-2 py-1">
                <button
                  type="button"
                  onClick={() => setDetailTarget({ kind: 'actionCard', id })}
                  className="truncate text-left hover:text-[#f6dc9a]"
                >
                  {card?.name ?? `#${id}`}
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="font-mono text-[11px] text-[#f6dc9a]">×{count}</span>
                  <button
                    type="button"
                    onClick={() => removeOneActionCard(id)}
                    className="rounded bg-white/10 px-1.5 text-[11px] hover:bg-rose-500/30"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    onClick={() => addActionCard(id)}
                    className="rounded bg-white/10 px-1.5 text-[11px] hover:bg-emerald-500/30"
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs ${
              notice.ok
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                : 'border-rose-400/40 bg-rose-500/15 text-rose-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleSave(false)}
            className="rounded-xl border border-[#f6dc9a]/50 bg-[#f6dc9a]/15 py-2 text-xs font-bold text-[#f6dc9a] hover:bg-[#f6dc9a]/25"
          >
            保存并服务端校验
          </button>
          <button
            type="button"
            onClick={() => void handleSave(true)}
            className="rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] py-2 text-xs font-bold text-[#2b1800] hover:brightness-110"
          >
            保存并用于对战
          </button>
        </div>

        {/* 官方分享码导入导出 */}
        <div className="space-y-2 rounded-xl border border-white/10 bg-black/25 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-[#f6dc9a]">分享码导入 / 导出</span>
            <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-200">兼容原神 v7.1.0 官方分享码</span>
          </div>
          <div className="flex gap-1.5">
            <input
              value={shareInput}
              onChange={(e) => setShareInput(e.target.value)}
              placeholder="粘贴 68 位七圣召唤分享码…"
              className="flex-1 rounded-lg border border-white/15 bg-black/40 px-2 py-1 font-mono text-[11px] outline-none focus:border-[#f6dc9a]"
            />
            <button
              type="button"
              onClick={() => void handleImportCode()}
              className="rounded-lg bg-white/15 px-2.5 py-1 font-semibold hover:bg-white/25"
            >
              导入
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportCode()}
              className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-semibold hover:bg-white/15"
            >
              生成当前牌组分享码
            </button>
            {shareOutput && (
              <div className="flex flex-1 items-center gap-1">
                <input
                  readOnly
                  value={shareOutput}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="导出的官方分享码"
                  className="w-full min-w-0 rounded-lg border border-emerald-400/40 bg-emerald-950/30 px-2 py-1 font-mono text-[11px] text-emerald-200"
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(shareOutput);
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 1800);
                  }}
                  className="shrink-0 rounded-lg bg-emerald-500/25 px-2 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/40"
                >
                  {copiedCode ? '已复制' : '复制'}
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      <CardDetailModal
        target={detailTarget}
        catalog={catalog}
        onSelectTarget={setDetailTarget}
        onClose={() => setDetailTarget(null)}
      />
    </div>
  );
}
