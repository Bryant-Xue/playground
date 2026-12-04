import React from 'react';
import { useGame } from '../state/GameContext';

/** 全局消息提示 */
export function Toasts(): React.ReactElement | null {
  const { toasts, dismissToast } = useGame();
  if (toasts.length === 0) return null;

  const styleOf: Record<string, string> = {
    info: 'border-white/15 bg-ink-800/95 text-white',
    success: 'border-emerald-400/40 bg-emerald-900/90 text-emerald-50',
    error: 'border-red-400/40 bg-red-950/90 text-red-50',
    warn: 'border-gold-400/40 bg-amber-950/90 text-amber-50',
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex flex-col items-center gap-2 px-3 pt-[calc(var(--safe-top)+.75rem)]">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          onClick={() => dismissToast(toast.id)}
          className={`pointer-events-auto max-w-md animate-slide-up rounded-xl border px-4 py-2.5 text-sm shadow-lg backdrop-blur ${
            styleOf[toast.kind] ?? styleOf.info
          }`}
        >
          {toast.message}
        </button>
      ))}
    </div>
  );
}

/** 连接状态提示条 */
export function ConnectionBadge(): React.ReactElement | null {
  const { connection } = useGame();
  if (connection === 'online') return null;
  return (
    <div className="fixed inset-x-0 top-0 z-40 flex justify-center pt-[calc(var(--safe-top)+.25rem)]">
      <span
        className={`rounded-full px-3 py-1 text-xs font-medium shadow ${
          connection === 'connecting'
            ? 'bg-amber-500/90 text-ink-900'
            : 'bg-red-600/90 text-white'
        }`}
      >
        {connection === 'connecting' ? '正在连接服务器…' : '与服务器断开，正在重连…'}
      </span>
    </div>
  );
}

/** 致命错误弹窗（房间关闭 / 被移出） */
export function FatalDialog(): React.ReactElement | null {
  const { fatal, clearFatal } = useGame();
  if (!fatal) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="panel w-full max-w-sm animate-pop-in p-6 text-center">
        <h2 className="text-lg font-bold text-white">{fatal.title}</h2>
        <p className="mt-2 text-sm text-white/70">{fatal.message}</p>
        <button type="button" className="btn-primary btn-touch mt-5 w-full" onClick={clearFatal}>
          返回首页
        </button>
      </div>
    </div>
  );
}
