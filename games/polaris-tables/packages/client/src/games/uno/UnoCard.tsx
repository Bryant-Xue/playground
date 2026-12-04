/**
 * UNO 纸牌牌面组件：贴合 Polaris 游乐场牌桌质感（象牙白描边、深邃宝石色调、斜椭圆徽章、精致矢量符号）。
 */
import type { CSSProperties } from 'react';
import type { UnoCard as UnoCardData, UnoColor } from '@pt/shared';

export const UNO_COLOR_HEX: Record<UnoColor, { main: string; deep: string; glow: string; label: string }> = {
  red: { main: '#d93848', deep: '#8f1b28', glow: 'rgba(239, 68, 68, 0.55)', label: '红色' },
  blue: { main: '#2a72cc', deep: '#174280', glow: 'rgba(59, 130, 246, 0.55)', label: '蓝色' },
  green: { main: '#1e9660', deep: '#0f5938', glow: 'rgba(34, 197, 94, 0.55)', label: '绿色' },
  yellow: { main: '#df9d1e', deep: '#9c630c', glow: 'rgba(245, 158, 11, 0.6)', label: '黄色' },
};

function cornerGlyph(card: UnoCardData): string {
  if (card.type === 'wild') return card.wildType === 'wild_draw4' ? '+4' : '★';
  if (card.value === 'skip') return '⊘';
  if (card.value === 'reverse') return '⇄';
  if (card.value === 'draw2') return '+2';
  return card.value;
}

function CenterArt({ card, width }: { card: UnoCardData; width: number }) {
  if (card.type === 'wild') {
    const isDraw4 = card.wildType === 'wild_draw4';
    return (
      <div className="uno-center-wild">
        <svg viewBox="0 0 60 60" width={Math.round(width * 0.58)} height={Math.round(width * 0.58)} aria-hidden="true">
          <defs>
            <clipPath id={`wc-${card.id}`}>
              <ellipse cx="30" cy="30" rx="22" ry="26" transform="rotate(-24 30 30)" />
            </clipPath>
          </defs>
          <g clipPath={`url(#wc-${card.id})`}>
            <rect x="0" y="0" width="30" height="30" fill="#e04252" />
            <rect x="30" y="0" width="30" height="30" fill="#2f7ee0" />
            <rect x="0" y="30" width="30" height="30" fill="#e6a825" />
            <rect x="30" y="30" width="30" height="30" fill="#22a56a" />
          </g>
          <ellipse cx="30" cy="30" rx="22" ry="26" transform="rotate(-24 30 30)" fill="none" stroke="#fff7e2" strokeWidth="2.4" />
          {isDraw4 && (
            <text
              x="30"
              y="36"
              textAnchor="middle"
              fontSize="20"
              fontWeight="900"
              fill="#ffffff"
              stroke="#141824"
              strokeWidth="3.5"
              paintOrder="stroke"
            >
              +4
            </text>
          )}
        </svg>
      </div>
    );
  }

  const label = cornerGlyph(card);
  const fontSize = Math.round(width * (label.length >= 2 ? 0.36 : 0.48));
  return (
    <span className="uno-center-glyph" style={{ fontSize }}>
      {label}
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
  const height = Math.round(width * 1.44);
  const glyph = cornerGlyph(card);
  const cornerSize = Math.max(10, Math.round(width * (glyph.length >= 2 ? 0.22 : 0.26)));
  const colorKey = card.type === 'color' ? card.color : card.chosenColor;
  const bg =
    card.type === 'wild'
      ? colorKey
        ? `linear-gradient(155deg, ${UNO_COLOR_HEX[colorKey].main} 0%, #171b28 48%, ${UNO_COLOR_HEX[colorKey].deep} 100%)`
        : 'linear-gradient(155deg, #272d40 0%, #141824 55%, #0c0f18 100%)'
      : `linear-gradient(155deg, ${UNO_COLOR_HEX[card.color].main} 0%, ${UNO_COLOR_HEX[card.color].deep} 100%)`;

  return (
    <div
      className={`uno-card ${card.type === 'wild' ? 'is-wild' : `is-${card.color}`} ${className}`}
      style={{ width, height, background: bg, ...style }}
      data-card={card.id}
      aria-hidden="true"
    >
      <div className="uno-card-oval" />
      <span className="uno-corner uno-corner-tl" style={{ fontSize: cornerSize }}>
        {glyph}
      </span>
      <CenterArt card={card} width={width} />
      <span className="uno-corner uno-corner-br" style={{ fontSize: cornerSize }}>
        {glyph}
      </span>
    </div>
  );
}

export function UnoCardBack({ width = 58, className = '' }: { width?: number; className?: string }) {
  const height = Math.round(width * 1.44);
  return (
    <div className={`uno-card uno-card-back ${className}`} style={{ width, height }} aria-hidden="true">
      <div className="uno-back-oval">
        <span style={{ fontSize: Math.max(9, Math.round(width * 0.24)) }}>UNO</span>
      </div>
    </div>
  );
}

/** 飞行动画用的轻量牌面 HTML */
export function unoCardHtml(card: UnoCardData | null, width = 44): string {
  const h = Math.round(width * 1.44);
  if (!card) {
    return `<div class="uno-card uno-card-back" style="width:${width}px;height:${h}px"><div class="uno-back-oval"><span style="font-size:${Math.round(width * 0.24)}px">UNO</span></div></div>`;
  }
  const colorKey = card.type === 'color' ? card.color : card.chosenColor;
  const bg =
    card.type === 'wild'
      ? colorKey
        ? `linear-gradient(155deg,${UNO_COLOR_HEX[colorKey].main},#171b28)`
        : 'linear-gradient(155deg,#272d40,#141824)'
      : `linear-gradient(155deg,${UNO_COLOR_HEX[card.color].main},${UNO_COLOR_HEX[card.color].deep})`;
  const g = cornerGlyph(card);
  return `<div class="uno-card" style="width:${width}px;height:${h}px;background:${bg}"><div class="uno-card-oval"></div><span class="uno-center-glyph" style="font-size:${Math.round(width * 0.42)}px">${g}</span></div>`;
}
