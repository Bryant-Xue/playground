import type { PlayerSide } from '@gitcg/shared';
import type { AttackArcVfx, ReactionBurstVfx, ShieldPulseVfx } from '../hooks/useEventAnimations';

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

/** 程序化 SVG/CSS 对战特效层（攻击轨迹、11 种元素反应光效、护盾变化），纯客户端视觉表现 */
export function BattleEffectsOverlay({
  mySide,
  attackArc,
  reactionBurst,
  shieldPulse,
}: {
  mySide: PlayerSide;
  attackArc: AttackArcVfx | null;
  reactionBurst: ReactionBurstVfx | null;
  shieldPulse: ShieldPulseVfx | null;
}) {
  const fromBottom = attackArc ? attackArc.attackerSide === mySide : true;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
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
