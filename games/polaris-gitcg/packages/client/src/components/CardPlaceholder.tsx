/**
 * 占位素材渲染组件：所有颜色、图标、立绘均通过 @gitcg/shared 的 resolve* 接口解析，
 * 后续阶段替换高清资源包时只需调用 registerAssetPack()，无需改写对局逻辑。
 */
import {
  inferElementFromCharId,
  resolveCardAsset,
  resolveCharacterAsset,
  resolveElementAsset,
  type SanitizedCharacterView,
  type VisibleHandCard,
} from '@gitcg/shared';

export function ElementBadge({ code, size = 'sm' }: { code: number; size?: 'xs' | 'sm' }) {
  const el = resolveElementAsset(code);
  const cls = size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full font-semibold ${cls}`}
      style={{ backgroundColor: el.bg, color: el.color, border: `1px solid ${el.color}55` }}
    >
      {el.iconUrl ? <img src={el.iconUrl} alt={el.name} className="h-3 w-3" /> : <span>{el.symbol}</span>}
      <span>{el.name}</span>
    </span>
  );
}

export function CharacterCardTile({
  char,
  isActive,
  selectable,
  onSelect,
}: {
  char: SanitizedCharacterView;
  isActive: boolean;
  selectable?: boolean;
  onSelect?: () => void;
}) {
  const asset = resolveCharacterAsset(char.definitionId);
  const elCode = inferElementFromCharId(char.definitionId);
  const el = resolveElementAsset(elCode);

  return (
    <button
      type="button"
      disabled={!selectable}
      onClick={onSelect}
      className={`relative flex w-36 flex-col rounded-xl border p-2.5 text-left transition ${
        !char.alive
          ? 'border-white/10 bg-black/40 opacity-45'
          : isActive
            ? 'border-[#f6dc9a] bg-white/10 shadow-[0_0_20px_-6px_rgba(246,220,154,0.75)]'
            : 'border-white/15 bg-white/[0.05]'
      } ${selectable ? 'cursor-pointer ring-2 ring-emerald-400/80 hover:-translate-y-1' : 'cursor-default'}`}
    >
      <div className="mb-1.5 flex items-center justify-between">
        <span className="rounded-full bg-rose-600/85 px-1.5 py-0.5 text-xs font-bold text-white">
          ♥ {char.hp}/{char.maxHp}
        </span>
        <span className="rounded-full bg-amber-500/25 px-1.5 py-0.5 text-xs font-bold text-amber-200">
          ⚡ {char.energy}/{char.maxEnergy}
        </span>
      </div>

      <div
        className="mb-1.5 flex h-14 items-center justify-center rounded-lg border border-white/10"
        style={{ background: `linear-gradient(145deg, ${el.bg}, #0f172a)` }}
      >
        {asset.kind === 'image' && asset.url ? (
          <img src={asset.url} alt={char.name} className="h-full w-full rounded-lg object-cover" />
        ) : (
          <span className="text-2xl" style={{ color: el.color }}>
            {el.symbol}
          </span>
        )}
      </div>

      <div className="truncate text-sm font-bold text-white">{char.name}</div>
      <div className="mt-1 flex flex-wrap gap-1">
        {isActive && <span className="rounded bg-[#f6dc9a] px-1.5 text-[10px] font-bold text-[#2b1800]">出战中</span>}
        {char.aura > 0 && <ElementBadge code={char.aura} size="xs" />}
      </div>
      {(char.equipments.length > 0 || char.statuses.length > 0) && (
        <div className="mt-1.5 flex flex-wrap gap-1 text-[10px] text-white/75">
          {char.equipments.map((eq) => (
            <span key={eq.id} className="rounded bg-sky-900/60 px-1 py-0.5">
              {eq.name}
            </span>
          ))}
          {char.statuses.map((st) => (
            <span key={st.id} className="rounded bg-emerald-900/60 px-1 py-0.5">
              {st.name}
            </span>
          ))}
        </div>
      )}
    </button>
  );
}

export function HandCardTile({
  card,
  selected,
  onClick,
}: {
  card: VisibleHandCard;
  selected?: boolean;
  onClick?: () => void;
}) {
  const asset = resolveCardAsset(card.definitionId);
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-28 flex-col justify-between rounded-xl border p-2 text-left transition ${
        selected
          ? 'border-[#f6dc9a] bg-amber-500/20 -translate-y-1'
          : 'border-white/15 bg-white/[0.06] hover:border-white/35'
      }`}
    >
      <div className="flex flex-wrap gap-1">
        {card.cost.length === 0 ? (
          <span className="rounded bg-white/15 px-1.5 text-[10px] font-bold">0 费</span>
        ) : (
          card.cost.map((c, idx) => (
            <span key={idx} className="rounded bg-white/15 px-1.5 text-[10px] font-bold text-amber-200">
              {c.count}×{resolveElementAsset(c.type).name}
            </span>
          ))
        )}
      </div>
      <div className="my-2 flex h-10 items-center justify-center rounded bg-black/25 text-lg text-[#f6dc9a]">
        {asset.kind === 'image' && asset.url ? (
          <img src={asset.url} alt={card.name} className="h-full w-full rounded object-cover" />
        ) : (
          '✦'
        )}
      </div>
      <div className="line-clamp-2 text-xs font-semibold text-white">{card.name}</div>
    </button>
  );
}
