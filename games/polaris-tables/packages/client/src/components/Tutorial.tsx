/**
 * 图文玩法说明：第一次进入时自动弹出，之后随时可以从「玩法」按钮再次打开。
 * 左右滑动或点按钮翻页。
 */
import { useRef, useState, type ReactNode } from 'react';

export interface TutorialStep {
  title: string;
  art: ReactNode;
  body: ReactNode;
}

export function Tutorial({ steps, open, onClose, title }: { steps: TutorialStep[]; open: boolean; onClose: () => void; title: string }) {
  const [i, setI] = useState(0);
  const touch = useRef<number | null>(null);
  if (!open) return null;
  const step = steps[i]!;
  const last = i === steps.length - 1;
  const go = (d: number) => setI((x) => Math.max(0, Math.min(steps.length - 1, x + d)));
  const close = () => {
    setI(0);
    onClose();
  };
  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label={`${title}玩法说明`} data-testid="tutorial">
      <button aria-label="关闭" className="absolute inset-0 animate-fade-in bg-black/65 backdrop-blur-sm" onClick={close} />
      <div
        className="relative z-10 flex max-h-[94vh] w-full max-w-sm animate-pop-in flex-col overflow-hidden rounded-3xl border border-white/12 bg-felt-900/95 shadow-2xl"
        onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
        onTouchEnd={(e) => {
          if (touch.current === null) return;
          const dx = (e.changedTouches[0]?.clientX ?? 0) - touch.current;
          if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
          touch.current = null;
        }}
      >
        <div className="flex items-center justify-between px-4 pt-3">
          <span className="text-xs font-semibold text-white/50">
            {title} · 玩法 {i + 1}/{steps.length}
          </span>
          <button className="btn-ghost px-2 py-1 text-xs" onClick={close} data-testid="tutorial-skip">
            跳过
          </button>
        </div>
        <div className="felt-table mx-4 mt-2 flex h-[170px] shrink-0 items-center justify-center overflow-hidden rounded-2xl" key={`art-${i}`}>
          <div className="animate-pop-in">{step.art}</div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-2 pt-3" key={`body-${i}`}>
          <h3 className="mb-1.5 animate-slide-up text-lg font-bold text-gold-400">{step.title}</h3>
          <div className="animate-slide-up space-y-1.5 text-[14px] leading-relaxed text-white/80">{step.body}</div>
        </div>
        <div className="flex items-center gap-2 px-4 pb-4 pt-2">
          <button className="btn-secondary" disabled={i === 0} onClick={() => go(-1)}>
            上一步
          </button>
          <div className="flex flex-1 justify-center gap-1.5">
            {steps.map((_, k) => (
              <button key={k} aria-label={`第 ${k + 1} 页`} className={`h-2 rounded-full transition-all ${k === i ? 'w-5 bg-accent' : 'w-2 bg-white/25'}`} onClick={() => setI(k)} />
            ))}
          </div>
          <button className="btn-primary" onClick={() => (last ? close() : go(1))} data-testid="tutorial-next">
            {last ? '开玩！' : '下一步'}
          </button>
        </div>
      </div>
    </div>
  );
}
