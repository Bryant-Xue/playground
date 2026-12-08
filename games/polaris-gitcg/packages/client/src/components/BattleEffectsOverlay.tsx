import type { CSSProperties } from 'react';
import type { PlayerSide } from '@gitcg/shared';
import type { CatalogIndex } from '../hooks/useCatalog';
import type {
  AttackArcVfx,
  DrawFlightVfx,
  ElementVfxMotif,
  PlayedCardVfx,
  ReactionBurstVfx,
  ShieldPulseVfx,
} from '../hooks/useEventAnimations';
import { ActionCardArtworkTile, ElementBadge } from './CardArtwork';

const PARTICLE_VECTORS: ReadonlyArray<{ px: string; py: string; rot: string; delay: string }> = [
  { px: '-86px', py: '-64px', rot: '-25deg', delay: '0ms' },
  { px: '84px', py: '-68px', rot: '30deg', delay: '35ms' },
  { px: '-104px', py: '6px', rot: '-65deg', delay: '60ms' },
  { px: '104px', py: '10px', rot: '70deg', delay: '45ms' },
  { px: '-74px', py: '78px', rot: '-120deg', delay: '80ms' },
  { px: '76px', py: '74px', rot: '115deg', delay: '70ms' },
  { px: '0px', py: '-96px', rot: '0deg', delay: '20ms' },
  { px: '0px', py: '96px', rot: '180deg', delay: '90ms' },
];

function ElementParticleSvg({ motif, color, secondary }: { motif: ElementVfxMotif; color: string; secondary: string }) {
  switch (motif) {
    case 'cryo':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path d="M12 2v20M2 12h20M5 5l14 14M19 5L5 19" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="12" cy="12" r="2.5" fill={secondary} />
        </svg>
      );
    case 'hydro':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path d="M12 3C8.5 8 6 11.2 6 14.5a6 6 0 0012 0C18 11.2 15.5 8 12 3z" fill={color} fillOpacity="0.45" stroke={secondary} strokeWidth="1.8" />
        </svg>
      );
    case 'pyro':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path d="M12 2c2 4 6 6.5 6 11.5a6 6 0 11-12 0c0-3 1.8-5.5 3.8-7.5 0 2 1 3.2 2.2 3.2C11.2 7.2 11.5 4.8 12 2z" fill={color} fillOpacity="0.65" stroke={secondary} strokeWidth="1.5" />
        </svg>
      );
    case 'electro':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path d="M14 2L6 13h6l-2 9 8-11h-6l2-9z" fill={color} fillOpacity="0.7" stroke={secondary} strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      );
    case 'anemo':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path d="M4 11c4-5 11-6 14-2 2.5 3 .5 8-3.5 9-3 1-6-1-5.5-4" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'geo':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <polygon points="12,2 21,10 17,21 7,21 3,10" fill={color} fillOpacity="0.55" stroke={secondary} strokeWidth="1.8" />
        </svg>
      );
    case 'dendro':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path d="M12 20V8m0 4c-5 0-8-3.5-8-8 4.5 0 8 3 8 8zm0 0c5 0 8-3.5 8-8-4.5 0-8 3-8 8z" fill={color} fillOpacity="0.45" stroke={secondary} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'omni':
    default:
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path d="M12 2l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-3.2z" fill={color} fillOpacity="0.75" stroke={secondary} strokeWidth="1.4" />
        </svg>
      );
  }
}

function ReactionMotifSvg({ motif, color }: { motif: ReactionBurstVfx['motif']; color: string }) {
  switch (motif) {
    case 'melt':
    case 'frozen':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9" fill="none">
          <path d="M24 4v40M4 24h40M10 10l28 28M38 10L10 38" stroke={color} strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="24" cy="24" r="6" fill={color} fillOpacity="0.28" stroke={color} strokeWidth="2" />
        </svg>
      );
    case 'vaporize':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9" fill="none">
          <path d="M24 6C17 16 12 22 12 29a12 12 0 0024 0c0-7-5-13-12-23z" fill={color} fillOpacity="0.24" stroke={color} strokeWidth="2.5" />
          <path d="M18 30c0-3 3-6 6-10" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'overload':
    case 'burning':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9" fill="none">
          <path d="M24 5l5 11 12-3-7 10 9 7-12 2-3 11-7-10-12 2 7-10-8-7 12-2z" fill={color} fillOpacity="0.26" stroke={color} strokeWidth="2.2" />
        </svg>
      );
    case 'electroCharged':
    case 'superconduct':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9" fill="none">
          <path d="M27 4L11 26h11l-3 18 18-24H26l1-16z" fill={color} fillOpacity="0.3" stroke={color} strokeWidth="2.4" strokeLinejoin="round" />
        </svg>
      );
    case 'swirl':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9" fill="none">
          <path d="M8 22c6-9 20-12 28-4 6 6 3 16-5 19-6 2-13-2-13-8 0-4 4-7 8-6" stroke={color} strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'crystallize':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9" fill="none">
          <polygon points="24,4 40,18 34,42 14,42 8,18" fill={color} fillOpacity="0.28" stroke={color} strokeWidth="2.5" />
        </svg>
      );
    case 'bloom':
    case 'quicken':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9" fill="none">
          <path d="M24 40V18M24 22c-9 0-15-6-15-14 8 0 15 6 15 14zm0 0c9 0 15-6 15-14-8 0-15 6-15 14z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
  }
}

/** 程序化 SVG/CSS 对战特效层（攻击轨迹、11 种元素反应光效、护盾变化、抽牌飞行、出牌元素爆散），纯客户端视觉表现 */
export function BattleEffectsOverlay({
  mySide,
  attackArc,
  reactionBurst,
  shieldPulse,
  drawFlights,
  playedCardVfx,
  cardBackUrl,
  catalog,
}: {
  mySide: PlayerSide;
  attackArc: AttackArcVfx | null;
  reactionBurst: ReactionBurstVfx | null;
  shieldPulse: ShieldPulseVfx | null;
  drawFlights: DrawFlightVfx[];
  playedCardVfx: PlayedCardVfx | null;
  cardBackUrl: string;
  catalog: CatalogIndex;
}) {
  const fromBottom = attackArc ? attackArc.attackerSide === mySide : true;
  const playedCardMeta = playedCardVfx?.definitionId
    ? catalog.actionCardMap.get(playedCardVfx.definitionId)
    : undefined;
  const playedFromBottom = playedCardVfx ? playedCardVfx.side === mySide : true;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {/* 抽牌从牌堆飞向玩家/对手牌桌动效 */}
      {drawFlights.map((df) => {
        const offsetPx = (df.index - (df.total - 1) / 2) * 34;
        const style: CSSProperties = {
          animationDelay: `${df.delayMs}ms`,
          ['--draw-offset' as string]: `${offsetPx}px`,
        };
        return (
          <div
            key={df.key}
            data-testid="draw-flight-card"
            data-side={df.isSelf ? 'self' : 'opp'}
            style={style}
            className={`absolute aspect-[7/12] w-11 overflow-hidden rounded-lg border border-[#f6dc9a]/75 bg-[#0f1726] shadow-[0_0_22px_rgba(246,220,154,0.48)] sm:w-14 ${
              df.isSelf ? 'animate-draw-fly-self' : 'animate-draw-fly-opp'
            }`}
          >
            <img src={cardBackUrl} alt="抽牌" className="h-full w-full object-contain" />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent via-[#f6dc9a]/20 to-white/25" />
          </div>
        );
      })}

      {/* 出牌中央展示与对应元素特效爆散 */}
      {playedCardVfx && (
        <div
          key={playedCardVfx.key}
          data-testid="played-card-vfx"
          data-element={playedCardVfx.motif}
          className={`absolute left-1/2 top-[43%] ${
            playedFromBottom ? 'animate-play-stage-bottom' : 'animate-play-stage-top'
          }`}
        >
          {/* 元素径向光晕 */}
          <div
            className="absolute left-1/2 top-1/2 h-52 w-52 -translate-x-1/2 -translate-y-1/2 rounded-full blur-2xl"
            style={{
              background: `radial-gradient(circle, ${playedCardVfx.color}55 0%, ${playedCardVfx.color}18 45%, transparent 72%)`,
            }}
          />

          {/* 旋转元素法阵光环 */}
          <svg
            viewBox="0 0 180 180"
            className="animate-elem-ring-spin absolute left-1/2 top-1/2 h-44 w-44"
            fill="none"
          >
            <circle
              cx="90"
              cy="90"
              r="76"
              stroke={playedCardVfx.color}
              strokeOpacity="0.55"
              strokeWidth="2"
              strokeDasharray="16 10 6 10"
            />
            <circle
              cx="90"
              cy="90"
              r="60"
              stroke={playedCardVfx.secondaryColor}
              strokeOpacity="0.4"
              strokeWidth="1.4"
              strokeDasharray="8 12"
            />
          </svg>

          {/* 8 方向元素粒子爆散 */}
          {PARTICLE_VECTORS.map((vec, idx) => (
            <div
              key={idx}
              style={{
                animationDelay: vec.delay,
                ['--px' as string]: vec.px,
                ['--py' as string]: vec.py,
                ['--p-rot' as string]: vec.rot,
              }}
              className="animate-elem-particle absolute left-1/2 top-1/2 drop-shadow-[0_0_8px_rgba(255,255,255,0.5)]"
            >
              <ElementParticleSvg
                motif={playedCardVfx.motif}
                color={playedCardVfx.color}
                secondary={playedCardVfx.secondaryColor}
              />
            </div>
          ))}

          {/* 打出的卡牌本体 + 元素名牌 */}
          <div
            className="relative flex flex-col items-center rounded-2xl border bg-[#0c1322]/90 p-2 backdrop-blur-md"
            style={{
              borderColor: `${playedCardVfx.color}aa`,
              boxShadow: `0 0 28px ${playedCardVfx.color}66`,
            }}
          >
            {playedCardMeta ? (
              <ActionCardArtworkTile card={playedCardMeta} size="sm" className="w-20 sm:w-24" highRes hideCost />
            ) : (
              <div className="flex aspect-[7/12] w-20 flex-col items-center justify-center rounded-xl border border-white/15 bg-black/50 p-2 text-center sm:w-24">
                <ElementBadge code={playedCardVfx.elementCode} size={32} />
                <span className="mt-2 text-xs font-bold text-white">{playedCardVfx.cardName}</span>
              </div>
            )}
            <div className="mt-1.5 flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-bold">
              <ElementBadge code={playedCardVfx.elementCode} size={13} />
              <span className="max-w-[100px] truncate" style={{ color: playedCardVfx.secondaryColor }}>
                {playedCardVfx.cardName}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 技能发动指向光弧 */}
      {attackArc && (
        <svg
          key={attackArc.key}
          viewBox="0 0 400 260"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full"
        >
          <defs>
            <linearGradient id="gitcg-arc-grad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={attackArc.accent} stopOpacity="0.15" />
              <stop offset="55%" stopColor="#fff7d6" stopOpacity="0.95" />
              <stop offset="100%" stopColor={attackArc.accent} stopOpacity="0.3" />
            </linearGradient>
          </defs>
          <path
            d={fromBottom ? 'M 190 220 Q 120 130 205 42' : 'M 205 42 Q 280 130 190 220'}
            fill="none"
            stroke="url(#gitcg-arc-grad)"
            strokeWidth="5"
            strokeLinecap="round"
            className="animate-attack-sweep"
          />
        </svg>
      )}

      {/* 11 种基础元素反应中央特效徽章 */}
      {reactionBurst && (
        <div
          key={reactionBurst.key}
          data-testid="reaction-vfx-burst"
          className="animate-rx-burst absolute left-1/2 top-[38%] flex -translate-x-1/2 -translate-y-1/2 items-center gap-2.5 rounded-full border px-4 py-1.5 backdrop-blur-md"
          style={{
            borderColor: reactionBurst.color,
            backgroundColor: 'rgba(10, 14, 24, 0.85)',
            boxShadow: `0 0 28px ${reactionBurst.color}66`,
          }}
        >
          <ReactionMotifSvg motif={reactionBurst.motif} color={reactionBurst.color} />
          <span className="text-sm font-black tracking-wide" style={{ color: reactionBurst.color }}>
            {reactionBurst.name}
          </span>
        </div>
      )}

      {/* 护盾生成/破碎反馈角标 */}
      {shieldPulse && (
        <div
          key={shieldPulse.key}
          className={`animate-reaction-banner absolute right-4 top-16 rounded-full border px-3 py-1 text-[11px] font-bold shadow-lg ${
            shieldPulse.kind === 'gain'
              ? 'border-amber-300/60 bg-amber-500/20 text-amber-100'
              : 'border-rose-300/60 bg-rose-500/25 text-rose-100'
          }`}
        >
          🛡 {shieldPulse.label}
        </div>
      )}
    </div>
  );
}
