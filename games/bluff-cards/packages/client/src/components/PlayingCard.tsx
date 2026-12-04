/**
 * 扑克牌渲染组件。
 *
 * 注意：本组件只负责「画出服务端已经允许客户端知道的内容」。
 * 其他玩家的牌只会以背面形式渲染，真实牌面根本不会传到这里。
 */

import React from 'react';
import type { Card } from '@bluff-cards/shared';

const SUIT_GLYPH: Record<Card['suit'], string> = {
  spade: '♠',
  heart: '♥',
  club: '♣',
  diamond: '♦',
  joker: '★',
};

const RED_SUITS: Card['suit'][] = ['heart', 'diamond'];

export function cardDisplay(card: Card): { label: string; sub: string; red: boolean } {
  if (card.kind === 'small') return { label: '小', sub: '王', red: false };
  if (card.kind === 'big') return { label: '大', sub: '王', red: true };
  return {
    label: card.rank ?? '?',
    sub: SUIT_GLYPH[card.suit],
    red: RED_SUITS.includes(card.suit),
  };
}

/**
 * 纯展示的牌面（div，不是按钮），宽高由外部决定，内部字号按宽度自适应。
 * 手牌区、揭牌公示、结算界面共用。
 */
export function CardFace({
  card,
  width,
  className = '',
  style,
}: {
  card: Card;
  width: number;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  const height = Math.round(width * 1.4);
  const isJoker = card.kind !== 'normal';
  const red = card.kind === 'big' || RED_SUITS.includes(card.suit);
  const glyph = SUIT_GLYPH[card.suit];
  const rank = card.rank ?? '';
  const isFace = rank === 'J' || rank === 'Q' || rank === 'K';
  const indexSize = Math.max(10, Math.round(width * (rank === '10' ? 0.28 : 0.32)));

  return (
    <div
      className={`card-face ${red ? 'is-red' : 'is-black'} ${isJoker ? 'is-joker' : ''} ${className}`}
      style={{ width, height, ...style }}
      aria-hidden="true"
    >
      {isJoker ? (
        <>
          <span className="card-joker-text" style={{ fontSize: Math.max(7, width * 0.17) }}>
            JOKER
          </span>
          <span className="card-joker-star" style={{ fontSize: width * 0.5 }}>
            {card.kind === 'big' ? '🃏' : '★'}
          </span>
          <span className="card-joker-label" style={{ fontSize: Math.max(9, width * 0.22) }}>
            {card.kind === 'big' ? '大王' : '小王'}
          </span>
        </>
      ) : (
        <>
          <span className="card-index" style={{ fontSize: indexSize }}>
            <span className="card-index-rank">{rank}</span>
            <span className="card-index-suit" style={{ fontSize: indexSize * 0.82 }}>
              {glyph}
            </span>
          </span>
          {isFace ? (
            <span className="card-court" style={{ fontSize: width * 0.42 }}>
              <span className="card-court-frame">{rank}</span>
            </span>
          ) : (
            <span className="card-pip" style={{ fontSize: width * 0.52 }}>
              {glyph}
            </span>
          )}
          <span className="card-index card-index-bottom" style={{ fontSize: indexSize }}>
            <span className="card-index-rank">{rank}</span>
            <span className="card-index-suit" style={{ fontSize: indexSize * 0.82 }}>
              {glyph}
            </span>
          </span>
        </>
      )}
    </div>
  );
}

/** 背面朝上的牌面（纯展示） */
export function CardBackFace({
  width,
  className = '',
  style,
}: {
  width: number;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  return (
    <div
      className={`card-back-face ${className}`}
      style={{ width, height: Math.round(width * 1.4), ...style }}
      aria-hidden="true"
    />
  );
}

export interface PlayingCardProps {
  card: Card;
  /** 尺寸档位 */
  size?: 'grid' | 'xs' | 'sm' | 'md' | 'lg';
  selected?: boolean;
  disabled?: boolean;
  raised?: boolean;
  onClick?: (card: Card) => void;
  className?: string;
  ariaLabel?: string;
  compact?: boolean;
  [dataAttr: `data-${string}`]: string | number | undefined;
}

const SIZE_WIDTH: Record<NonNullable<PlayingCardProps['size']>, number> = {
  grid: 44,
  xs: 34,
  sm: 42,
  md: 62,
  lg: 84,
};

/** 兼容旧调用方的牌（揭牌公示等处使用） */
export function PlayingCard({
  card,
  size = 'md',
  selected = false,
  className = '',
}: PlayingCardProps): React.ReactElement {
  return (
    <CardFace
      card={card}
      width={SIZE_WIDTH[size]}
      className={`${selected ? 'is-selected' : ''} ${className}`}
    />
  );
}

/** 背面朝上的牌（兼容旧调用方） */
export function CardBack({
  size = 'sm',
  className = '',
}: {
  size?: NonNullable<PlayingCardProps['size']>;
  className?: string;
  count?: number;
}): React.ReactElement {
  return <CardBackFace width={SIZE_WIDTH[size]} className={className} />;
}
