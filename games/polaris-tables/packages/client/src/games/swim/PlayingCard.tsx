/** 游泳31 的扑克牌：与吹牛扑克同一套牌面样式（.card-face） */
import type { CSSProperties } from 'react';
import { SUIT_SYMBOL, type Card } from '@pt/shared';

export function SwimCard({ card, width = 56, className = '', style }: { card: Card; width?: number; className?: string; style?: CSSProperties }) {
  const height = Math.round(width * 1.4);
  const red = card.suit === 'H' || card.suit === 'D';
  const glyph = SUIT_SYMBOL[card.suit];
  const isFace = card.rank === 'J' || card.rank === 'Q' || card.rank === 'K';
  const indexSize = Math.max(10, Math.round(width * (card.rank === '10' ? 0.28 : 0.32)));
  return (
    <div className={`card-face ${red ? 'is-red' : 'is-black'} ${className}`} style={{ width, height, ...style }} data-card={card.id} aria-hidden="true">
      <span className="card-index" style={{ fontSize: indexSize }}>
        <span className="card-index-rank">{card.rank}</span>
        <span className="card-index-suit" style={{ fontSize: indexSize * 0.82 }}>
          {glyph}
        </span>
      </span>
      {isFace ? (
        <span className="card-court" style={{ fontSize: width * 0.42 }}>
          <span className="card-court-frame">{card.rank}</span>
        </span>
      ) : (
        <span className="card-pip" style={{ fontSize: width * 0.52 }}>
          {glyph}
        </span>
      )}
      <span className="card-index card-index-bottom" style={{ fontSize: indexSize }}>
        <span className="card-index-rank">{card.rank}</span>
        <span className="card-index-suit" style={{ fontSize: indexSize * 0.82 }}>
          {glyph}
        </span>
      </span>
    </div>
  );
}

export function SwimCardBack({ width = 56, className = '' }: { width?: number; className?: string }) {
  return <div className={`card-back-face ${className}`} style={{ width, height: Math.round(width * 1.4) }} aria-hidden="true" />;
}

/** 飞行动画用的牌面 HTML */
export function swimCardHtml(card: Card | null, width = 40): string {
  const h = Math.round(width * 1.4);
  if (!card) return `<div class="card-back-face" style="width:${width}px;height:${h}px"></div>`;
  const red = card.suit === 'H' || card.suit === 'D';
  return `<div class="card-face ${red ? 'is-red' : 'is-black'}" style="width:${width}px;height:${h}px"><span class="card-index" style="font-size:${Math.round(width * 0.3)}px"><span>${card.rank}</span><span>${SUIT_SYMBOL[card.suit]}</span></span><span class="card-pip" style="font-size:${Math.round(width * 0.5)}px">${SUIT_SYMBOL[card.suit]}</span></div>`;
}

const SIZE_W = { xs: 30, sm: 42, md: 56, lg: 68 } as const;

/** 教程里用的简单写法（尺寸档 + 选中 + 角标） */
export function PlayingCard({ card, size = 'md', selected = false, badge }: { card: Card; size?: keyof typeof SIZE_W; selected?: boolean; badge?: string | null }) {
  return (
    <span className={`hand-pick relative inline-block ${selected ? 'is-selected' : ''}`}>
      <SwimCard card={card} width={SIZE_W[size]} />
      {badge && <span className="preview-badge">{badge}</span>}
    </span>
  );
}

export function CardBack({ size = 'sm' }: { size?: keyof typeof SIZE_W }) {
  return <SwimCardBack width={SIZE_W[size]} />;
}
