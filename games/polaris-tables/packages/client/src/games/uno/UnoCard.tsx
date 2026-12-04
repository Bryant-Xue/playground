/**
 * UNO 纸牌牌面组件：
 * 象牙白牌框（与 Polaris 扑克牌一致的实体卡片质感）+ 宝石色内底 + 精致斜椭圆 + 纯矢量 SVG 图标。
 */
import type { CSSProperties } from 'react';
import type { UnoCard as UnoCardData, UnoColor } from '@pt/shared';

export const UNO_COLOR_HEX: Record<UnoColor, { main: string; deep: string; glow: string; label: string }> = {
  red: { main: '#d83846', deep: '#9e1d29', glow: 'rgba(216, 56, 70, 0.55)', label: '红色' },
  blue: { main: '#2570c9', deep: '#16468a', glow: 'rgba(37, 112, 201, 0.55)', label: '蓝色' },
  green: { main: '#1e945e', deep: '#115d3a', glow: 'rgba(30, 148, 94, 0.55)', label: '绿色' },
  yellow: { main: '#e0a01c', deep: '#a66d0c', glow: 'rgba(224, 160, 28, 0.6)', label: '黄色' },
};

function cornerGlyph(card: UnoCardData): string {
  if (card.type === 'wild') return card.wildType === 'wild_draw4' ? '+4' : 'W';
  if (card.value === 'skip') return '⊘';
  if (card.value === 'reverse') return '⇄';
  if (card.value === 'draw2') return '+2';
  return card.value;
}

function CenterArt({ card, width }: { card: UnoCardData; width: number }) {
  const s = Math.round(width * 0.56);

  if (card.type === 'wild') {
    if (card.wildType === 'wild_draw4') {
      return (
        <svg className="uno-art-svg" viewBox="0 0 64 64" width={s} height={s} aria-hidden="true">
          <g transform="translate(8, 12)">
            <rect x="2" y="12" width="18" height="26" rx="3.5" fill="#d83846" stroke="#fffdf7" strokeWidth="2.2" transform="rotate(-14 11 25)" />
            <rect x="12" y="6" width="18" height="26" rx="3.5" fill="#2570c9" stroke="#fffdf7" strokeWidth="2.2" transform="rotate(-4 21 19)" />
            <rect x="22" y="10" width="18" height="26" rx="3.5" fill="#e0a01c" stroke="#fffdf7" strokeWidth="2.2" transform="rotate(6 31 23)" />
            <rect x="30" y="16" width="18" height="26" rx="3.5" fill="#1e945e" stroke="#fffdf7" strokeWidth="2.2" transform="rotate(15 39 29)" />
          </g>
        </svg>
      );
    }
    return (
      <svg className="uno-art-svg" viewBox="0 0 60 60" width={s} height={s} aria-hidden="true">
        <defs>
          <clipPath id={`wc-${card.id}`}>
            <ellipse cx="30" cy="30" rx="20" ry="25" transform="rotate(-24 30 30)" />
          </clipPath>
        </defs>
        <g clipPath={`url(#wc-${card.id})`}>
          <rect x="0" y="0" width="30" height="30" fill="#d83846" />
          <rect x="30" y="0" width="30" height="30" fill="#2570c9" />
          <rect x="0" y="30" width="30" height="30" fill="#e0a01c" />
          <rect x="30" y="30" width="30" height="30" fill="#1e945e" />
        </g>
        <ellipse cx="30" cy="30" rx="20" ry="25" transform="rotate(-24 30 30)" fill="none" stroke="#fffdf7" strokeWidth="2.5" />
      </svg>
    );
  }

  if (card.value === 'skip') {
    return (
      <svg className="uno-art-svg" viewBox="0 0 48 48" width={Math.round(width * 0.48)} height={Math.round(width * 0.48)} aria-hidden="true">
        <circle cx="24" cy="24" r="15" fill="none" stroke="#fffdf7" strokeWidth="5" />
        <line x1="13.5" y1="13.5" x2="34.5" y2="34.5" stroke="#fffdf7" strokeWidth="5" strokeLinecap="round" />
      </svg>
    );
  }

  if (card.value === 'reverse') {
    return (
      <svg className="uno-art-svg" viewBox="0 0 48 48" width={Math.round(width * 0.5)} height={Math.round(width * 0.5)} aria-hidden="true">
        <path d="M13 22 C13 14, 22 11, 31 15 L28 10 M31 15 L25 18" fill="none" stroke="#fffdf7" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M35 26 C35 34, 26 37, 17 33 L20 38 M17 33 L23 30" fill="none" stroke="#fffdf7" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (card.value === 'draw2') {
    return (
      <svg className="uno-art-svg" viewBox="0 0 56 56" width={s} height={s} aria-hidden="true">
        <rect x="12" y="16" width="20" height="28" rx="4" fill="rgba(255,253,247,0.92)" stroke="rgba(0,0,0,0.22)" strokeWidth="1.5" transform="rotate(-10 22 30)" />
        <rect x="24" y="10" width="20" height="28" rx="4" fill="#fffdf7" stroke="rgba(0,0,0,0.22)" strokeWidth="1.5" transform="rotate(8 34 24)" />
      </svg>
    );
  }

  const fontSize = Math.round(width * 0.52);
  return (
    <span className="uno-center-glyph font-card" style={{ fontSize }}>
      {card.value}
    </span>
  );
}

export function UnoCard({
  card,
  width = 58,
  className = '',
  style,
}: {
  card: UnoCardData;
  width?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const height = Math.round(width * 1.4);
  const glyph = cornerGlyph(card);
  const cornerSize = Math.max(9, Math.round(width * (glyph.length >= 2 ? 0.2 : 0.23)));
  const colorKey = card.type === 'color' ? card.color : card.chosenColor;
  const innerBg =
    card.type === 'wild'
      ? colorKey
        ? `linear-gradient(155deg, ${UNO_COLOR_HEX[colorKey].main} 0%, #1b2030 52%, ${UNO_COLOR_HEX[colorKey].deep} 100%)`
        : 'linear-gradient(155deg, #252b3d 0%, #141824 60%, #0d1018 100%)'
      : `linear-gradient(160deg, ${UNO_COLOR_HEX[card.color].main} 0%, ${UNO_COLOR_HEX[card.color].deep} 100%)`;

  return (
    <div
      className={`uno-card ${card.type === 'wild' ? 'is-wild' : `is-${card.color}`} ${className}`}
      style={{ width, height, ...style }}
      data-card={card.id}
      aria-hidden="true"
    >
      <div className="uno-card-inner" style={{ background: innerBg }}>
        <div className="uno-card-oval" />
        <span className="uno-corner uno-corner-tl font-card" style={{ fontSize: cornerSize }}>
          {glyph}
        </span>
        <CenterArt card={card} width={width} />
        <span className="uno-corner uno-corner-br font-card" style={{ fontSize: cornerSize }}>
          {glyph}
        </span>
      </div>
    </div>
  );
}

export function UnoCardBack({ width = 58, className = '' }: { width?: number; className?: string }) {
  const height = Math.round(width * 1.4);
  return (
    <div className={`uno-card uno-card-back ${className}`} style={{ width, height }} aria-hidden="true">
      <div className="uno-card-inner uno-back-inner">
        <div className="uno-back-oval">
          <span className="font-card" style={{ fontSize: Math.max(9, Math.round(width * 0.22)) }}>
            UNO
          </span>
        </div>
      </div>
    </div>
  );
}

/** 飞行动画用的轻量牌面 HTML */
export function unoCardHtml(card: UnoCardData | null, width = 44): string {
  const h = Math.round(width * 1.4);
  if (!card) {
    return `<div class="uno-card uno-card-back" style="width:${width}px;height:${h}px"><div class="uno-card-inner uno-back-inner"><div class="uno-back-oval"><span style="font-size:${Math.round(width * 0.22)}px">UNO</span></div></div></div>`;
  }
  const colorKey = card.type === 'color' ? card.color : card.chosenColor;
  const bg =
    card.type === 'wild'
      ? colorKey
        ? `linear-gradient(155deg,${UNO_COLOR_HEX[colorKey].main},#1b2030)`
        : 'linear-gradient(155deg,#252b3d,#141824)'
      : `linear-gradient(160deg,${UNO_COLOR_HEX[card.color].main},${UNO_COLOR_HEX[card.color].deep})`;
  const g = cornerGlyph(card);
  return `<div class="uno-card" style="width:${width}px;height:${h}px"><div class="uno-card-inner" style="background:${bg}"><div class="uno-card-oval"></div><span class="uno-center-glyph font-card" style="font-size:${Math.round(width * 0.42)}px">${g}</span></div></div>`;
}
