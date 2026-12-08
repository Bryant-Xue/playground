import { useMemo } from 'react';
import type { CatalogDerivedEntityView, CatalogKeywordView } from '@gitcg/shared';
import type { CatalogIndex } from '../hooks/useCatalog';
import {
  ActionCardArtworkTile,
  CharacterArtworkTile,
  CostBadges,
  ElementBadge,
  actionTypeLabel,
  formatTagLabel,
} from './CardArtwork';

export type DetailTarget =
  | { kind: 'character'; id: number }
  | { kind: 'actionCard'; id: number }
  | { kind: 'derived'; id: number };

const SKILL_TYPE_LABEL: Record<string, string> = {
  normal: '普通攻击',
  elemental: '元素战技',
  burst: '元素爆发',
  passive: '被动技能',
  technique: '特技',
};

export function CardDetailModal({
  target,
  catalog,
  onSelectTarget,
  onClose,
}: {
  target: DetailTarget | null;
  catalog: CatalogIndex;
  onSelectTarget: (next: DetailTarget) => void;
  onClose: () => void;
}) {
  const resolved = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'character') {
      const ch = catalog.charMap.get(target.id);
      if (ch) return { kind: 'character' as const, ch };
    }
    if (target.kind === 'actionCard') {
      const ac = catalog.actionCardMap.get(target.id);
      if (ac) return { kind: 'actionCard' as const, ac };
    }
    const derived = catalog.derivedMap.get(target.id);
    if (derived) return { kind: 'derived' as const, derived };
    const fallbackAc = catalog.actionCardMap.get(target.id);
    if (fallbackAc) return { kind: 'actionCard' as const, ac: fallbackAc };
    const fallbackCh = catalog.charMap.get(target.id);
    if (fallbackCh) return { kind: 'character' as const, ch: fallbackCh };
    return null;
  }, [target, catalog]);

  const matchedKeywords = useMemo<CatalogKeywordView[]>(() => {
    if (!resolved || !catalog.catalog) return [];
    let text = '';
    if (resolved.kind === 'character') {
      text = resolved.ch.skills.map((s) => `${s.name} ${s.description}`).join('\n');
    } else if (resolved.kind === 'actionCard') {
      text = resolved.ac.description;
    } else {
      text = resolved.derived.description;
    }
    return catalog.catalog.keywords.filter((kw) => kw.name.length >= 2 && text.includes(kw.name)).slice(0, 10);
  }, [resolved, catalog.catalog]);

  if (!target || !resolved) return null;

  const relatedEntities: CatalogDerivedEntityView[] =
    resolved.kind === 'character'
      ? resolved.ch.relatedEntityIds.map((id) => catalog.derivedMap.get(id)).filter(Boolean) as CatalogDerivedEntityView[]
      : resolved.kind === 'actionCard'
        ? resolved.ac.relatedEntityIds.map((id) => catalog.derivedMap.get(id)).filter(Boolean) as CatalogDerivedEntityView[]
        : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#e2b85c]/35 bg-[#0e1524] p-5 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4 border-b border-white/10 pb-3">
          <div>
            {resolved.kind === 'character' && (
              <>
                <div className="flex items-center gap-2">
                  <ElementBadge code={resolved.ch.element} size={24} />
                  <h3 className="text-xl font-bold text-[#f6dc9a]">{resolved.ch.name}</h3>
                  {resolved.ch.englishName && <span className="text-xs text-white/55">{resolved.ch.englishName}</span>}
                </div>
                <p className="mt-1 text-xs text-white/60">
                  ID #{resolved.ch.id} · 实装版本 {resolved.ch.sinceVersion ?? 'v3.3+'} · 生命 {resolved.ch.hp} · 最大充能 {resolved.ch.maxEnergy}
                </p>
              </>
            )}
            {resolved.kind === 'actionCard' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[#e2b85c]/20 px-2 py-0.5 text-xs font-semibold text-[#f6dc9a]">
                    {actionTypeLabel(resolved.ac.type)}
                  </span>
                  <h3 className="text-xl font-bold text-[#f6dc9a]">{resolved.ac.name}</h3>
                  {resolved.ac.englishName && <span className="text-xs text-white/55">{resolved.ac.englishName}</span>}
                </div>
                <p className="mt-1 text-xs text-white/60">
                  ID #{resolved.ac.id} · 实装版本 {resolved.ac.sinceVersion ?? 'v3.3+'} · shareId #{resolved.ac.shareId ?? '-'}
                </p>
              </>
            )}
            {resolved.kind === 'derived' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-teal-500/20 px-2 py-0.5 text-xs font-semibold text-teal-200">
                    {resolved.derived.type === 'summon' ? '召唤物' : resolved.derived.type === 'combatStatus' ? '出战/阵营状态' : '角色状态 / 衍生牌'}
                  </span>
                  <h3 className="text-xl font-bold text-[#f6dc9a]">{resolved.derived.name}</h3>
                  {resolved.derived.englishName && <span className="text-xs text-white/55">{resolved.derived.englishName}</span>}
                </div>
                <p className="mt-1 text-xs text-white/60">ID #{resolved.derived.id}</p>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold hover:bg-white/15"
          >
            关闭
          </button>
        </div>

        <div className="grid gap-5 md:grid-cols-[200px_1fr]">
          <div>
            {resolved.kind === 'character' && <CharacterArtworkTile char={resolved.ch} size="lg" />}
            {resolved.kind === 'actionCard' && <ActionCardArtworkTile card={resolved.ac} size="lg" />}
            {resolved.kind === 'derived' && (
              <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-teal-400/30 bg-teal-950/35 p-4 text-center">
                <div className="text-base font-bold text-teal-200">{resolved.derived.name}</div>
                {resolved.derived.shownTokenName && (
                  <div className="mt-2 rounded bg-black/40 px-2 py-0.5 text-xs text-white/75">
                    计数器：{resolved.derived.shownTokenName}
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-1.5">
              {(resolved.kind === 'character'
                ? resolved.ch.tags
                : resolved.kind === 'actionCard'
                  ? resolved.ac.tags
                  : resolved.derived.tags
              ).map((tag) => (
                <span key={tag} className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-white/75">
                  {formatTagLabel(tag)}
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            {resolved.kind === 'character' && (
              <>
                <div className="space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-white/55">角色技能与具体数值</div>
                  {resolved.ch.skills.map((sk) => (
                    <div key={sk.id} className="rounded-xl border border-white/10 bg-black/30 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#f6dc9a]">
                            {SKILL_TYPE_LABEL[sk.skillType] ?? sk.skillType}
                          </span>
                          <span className="font-bold text-white">{sk.name}</span>
                          {sk.englishName && <span className="text-[11px] text-white/45">{sk.englishName}</span>}
                        </div>
                        <CostBadges cost={sk.playCost} />
                      </div>
                      <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-white/85">{sk.description}</p>
                    </div>
                  ))}
                </div>

                {resolved.ch.talentCardIds.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-xs font-bold text-white/55">专属天赋牌</div>
                    <div className="flex flex-wrap gap-2">
                      {resolved.ch.talentCardIds.map((tid) => {
                        const tc = catalog.actionCardMap.get(tid);
                        if (!tc) return null;
                        return (
                          <button
                            key={tid}
                            type="button"
                            onClick={() => onSelectTarget({ kind: 'actionCard', id: tid })}
                            className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
                          >
                            📜 {tc.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {resolved.ch.storyText && (
                  <p className="rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs italic text-white/60">
                    {resolved.ch.storyTitle ? `【${resolved.ch.storyTitle}】` : ''}
                    {resolved.ch.storyText}
                  </p>
                )}
              </>
            )}

            {resolved.kind === 'actionCard' && (
              <>
                <div className="rounded-xl border border-white/10 bg-black/30 p-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold text-white/60">费用与卡牌效果</span>
                    <CostBadges cost={resolved.ac.playCost} />
                  </div>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-white/90">{resolved.ac.description}</p>
                </div>

                {resolved.ac.relatedCharacterId && (
                  <div>
                    <div className="mb-1 text-xs font-bold text-white/55">关联角色要求</div>
                    <button
                      type="button"
                      onClick={() => onSelectTarget({ kind: 'character', id: resolved.ac.relatedCharacterId! })}
                      className="rounded-lg border border-amber-400/35 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                    >
                      需要角色：{catalog.getName(resolved.ac.relatedCharacterId)}
                    </button>
                  </div>
                )}

                {resolved.ac.relatedCharacterTags.length > 0 && (
                  <div className="text-xs text-amber-200/85">
                    共鸣/阵营条件：队伍中需包含 {resolved.ac.relatedCharacterTags.map(formatTagLabel).join(' + ')}
                  </div>
                )}

                {resolved.ac.storyText && (
                  <p className="rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs italic text-white/60">
                    {resolved.ac.storyTitle ? `「${resolved.ac.storyTitle}」` : ''}
                    {resolved.ac.storyText}
                  </p>
                )}
              </>
            )}

            {resolved.kind === 'derived' && (
              <div className="rounded-xl border border-white/10 bg-black/30 p-3.5">
                <p className="whitespace-pre-line text-sm leading-relaxed text-white/90">
                  {resolved.derived.description || '局内生成的衍生状态或实体。'}
                </p>
              </div>
            )}

            {relatedEntities.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-bold text-white/55">关联召唤物 / 状态</div>
                <div className="flex flex-wrap gap-2">
                  {relatedEntities.map((ent) => (
                    <button
                      key={ent.id}
                      type="button"
                      onClick={() => onSelectTarget({ kind: 'derived', id: ent.id })}
                      className="rounded-lg border border-teal-400/30 bg-teal-500/10 px-2.5 py-1 text-xs text-teal-200 hover:bg-teal-500/20"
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
                <div className="mb-1.5 text-xs font-bold text-white/55">关键词说明</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {matchedKeywords.map((kw) => (
                    <div key={kw.id} className="rounded-lg border border-white/10 bg-white/[0.03] p-2 text-xs">
                      <div className="font-bold text-[#f6dc9a]">{kw.name}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-white/75">{kw.description}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
