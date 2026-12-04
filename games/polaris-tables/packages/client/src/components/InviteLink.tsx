/**
 * 房间号与邀请链接展示（含复制、系统分享）。
 */

import React, { useState } from 'react';
import { withBase } from '../lib/base';
import { GAME_META } from '../game';

export function RoomCodeBadge({
  code,
  ...rest
}: {
  code: string;
} & React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div
      {...rest}
      className="font-mono text-3xl font-bold tracking-[0.3em] text-gold-400 text-shadow"
    >
      {code}
    </div>
  );
}

export function InviteLink({
  code,
  onCopied,
}: {
  code: string;
  onCopied?: () => void;
}): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}${withBase(`room/${code}`)}`;

  const copy = async () => {
    const ok = await copyText(link);
    setCopied(ok);
    if (ok) onCopied?.();
    window.setTimeout(() => setCopied(false), 1800);
  };

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: GAME_META.name,
          text: `来和我玩${GAME_META.name}！房间号 ${code}`,
          url: link,
        });
        return;
      } catch {
        // 用户取消分享：回退到复制
      }
    }
    await copy();
  };

  return (
    <div className="panel flex items-center gap-2 p-3">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-white/45">邀请链接</div>
        <div data-testid="invite-link" className="truncate text-xs text-white/75">
          {link}
        </div>
      </div>
      <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => void copy()}>
        {copied ? '已复制 ✓' : '复制'}
      </button>
      {'share' in navigator && (
        <button type="button" className="btn-ghost px-2 py-2 text-xs" onClick={() => void share()}>
          分享
        </button>
      )}
    </div>
  );
}

/** 兼容不支持 Clipboard API 的浏览器（http 环境下也会失败） */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续走兜底方案
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
