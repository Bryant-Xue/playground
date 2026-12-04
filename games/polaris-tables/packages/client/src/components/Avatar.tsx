/**
 * 头像：根据昵称生成稳定的颜色 + 首字，避免引入外部图片依赖。
 */

import React from 'react';

export const AVATAR_PALETTE = [
  '#e8c67a',
  '#7ad3e8',
  '#e88a7a',
  '#9ae87a',
  '#c79ae8',
  '#e8b47a',
  '#7a9ae8',
  '#e87ab4',
];

export function avatarColor(seed: string): string {
  // FNV-1a：相近的昵称（例如只差最后一个字）也能分到不同颜色
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return AVATAR_PALETTE[((hash ^ (hash >>> 16)) >>> 0) % AVATAR_PALETTE.length]!;
}

export function Avatar({
  nickname,
  size = 40,
  offline = false,
  className = '',
  label,
  color: colorOverride,
}: {
  label?: string;
  color?: string;
  nickname: string;
  size?: number;
  offline?: boolean;
  className?: string;
}): React.ReactElement {
  const color = colorOverride ?? avatarColor(nickname || '玩家');
  const initial = label ?? (nickname || '?').trim().slice(0, 1).toUpperCase();
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-bold text-ink-900 ${className}`}
      style={{
        width: size,
        height: size,
        background: offline
          ? 'linear-gradient(160deg,#6b7280,#4b5563)'
          : `linear-gradient(160deg, ${color}, ${color}bb)`,
        fontSize: size * 0.42,
        filter: offline ? 'grayscale(60%)' : undefined,
      }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}
