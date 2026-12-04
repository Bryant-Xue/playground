/** 通用小组件：弹层、提示、彩纸 */
import { useState, type ReactNode } from 'react';

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <button aria-label="关闭" className="absolute inset-0 animate-fade-in bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <div className="panel-strong relative z-10 mx-2 mb-2 max-h-[86vh] w-full max-w-md animate-slide-up overflow-y-auto p-4 pb-[calc(1rem+var(--safe-bottom))] sm:mb-0">
        {title && (
          <div className="mb-3 flex items-center justify-between">
            <div className="text-base font-bold">{title}</div>
            <button className="btn-icon h-8 w-8 text-base" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(56px+var(--safe-top))] z-[70] flex justify-center px-4">
      <div className="animate-slide-down rounded-2xl bg-black/80 px-4 py-2 text-sm text-white shadow-float backdrop-blur" role="status">
        {text}
      </div>
    </div>
  );
}

export function Confetti({ count = 40 }: { count?: number }) {
  const [pieces] = useState(() =>
    Array.from({ length: count }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 1.2,
      dur: 2.2 + Math.random() * 1.6,
      color: ['rgb(var(--accent))', 'rgb(var(--warm))', '#fff', 'rgb(var(--ok))'][i % 4],
      size: 6 + Math.random() * 6,
    })),
  );
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      {pieces.map((p, i) => (
        <span
          key={i}
          className="absolute top-0 rounded-sm"
          style={{ left: `${p.left}%`, width: p.size, height: p.size * 0.6, background: p.color, animation: `confetti ${p.dur}s ${p.delay}s linear both` }}
        />
      ))}
    </div>
  );
}
