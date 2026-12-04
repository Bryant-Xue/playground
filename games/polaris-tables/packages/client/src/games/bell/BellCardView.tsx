import { SNACK_META, type BellCard } from '@pt/shared';

/** 小吃在牌面上的摆法（1–4 个，固定位置，方便一眼认出对子） */
const LAYOUT: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[50, 28], [50, 72]],
  3: [[50, 22], [30, 70], [70, 70]],
  4: [[30, 28], [70, 28], [30, 72], [70, 72]],
};

export function BellCardView({ card, width = 64, className = '' }: { card: BellCard | null; width?: number; className?: string }) {
  const height = Math.round(width * 1.38);
  if (!card) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border-2 border-dashed border-white/15 text-[10px] text-white/30 ${className}`}
        style={{ width, height }}
      >
        空
      </div>
    );
  }
  if (card.kind === 'rush') {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-xl border-2 border-white/80 bg-gradient-to-b from-[#ffe08a] to-[#f2a93b] text-[#3a1d00] shadow-card ${className}`}
        style={{ width, height }}
        data-bell-card="rush"
        aria-label="抢购卡"
      >
        <span style={{ fontSize: width * 0.5 }}>🔔</span>
        <span className="font-black" style={{ fontSize: Math.max(10, width * 0.2) }}>
          抢购
        </span>
      </div>
    );
  }
  if (card.kind === 'boss') {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-xl border-2 border-danger/80 bg-gradient-to-b from-[#3b2a3f] to-[#1b1220] text-white shadow-card ${className}`}
        style={{ width, height }}
        data-bell-card="boss"
        aria-label="老板盯着卡"
      >
        <span style={{ fontSize: width * 0.46 }}>🧑‍🍳</span>
        <span className="text-center font-black leading-tight text-red-200" style={{ fontSize: Math.max(9, width * 0.16) }}>
          老板盯着
        </span>
      </div>
    );
  }
  const meta = SNACK_META[card.snack];
  return (
    <div
      className={`relative rounded-xl bg-white shadow-card ${className}`}
      style={{ width, height, border: `3px solid ${meta.color}` }}
      data-bell-card={`${card.snack}${card.count}`}
      aria-label={`${meta.name} ${card.count} 个`}
    >
      {LAYOUT[card.count]!.map(([x, y], i) => (
        <span key={i} className="absolute -translate-x-1/2 -translate-y-1/2 leading-none" style={{ left: `${x}%`, top: `${y}%`, fontSize: width * (card.count === 1 ? 0.5 : 0.32) }}>
          {meta.emoji}
        </span>
      ))}
      <span className="absolute left-1 top-0.5 font-black leading-none" style={{ color: meta.color, fontSize: Math.max(9, width * 0.17) }}>
        {card.count}
      </span>
    </div>
  );
}

export function bellCardHtml(card: BellCard | null, width = 44): string {
  const h = Math.round(width * 1.38);
  if (!card) return `<div class="card-back" style="width:${width}px;height:${h}px"></div>`;
  const face = card.kind === 'rush' ? '🔔' : card.kind === 'boss' ? '🧑‍🍳' : SNACK_META[card.snack].emoji.repeat(Math.min(2, card.count));
  return `<div style="width:${width}px;height:${h}px;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;font-size:${width * 0.35}px;box-shadow:0 6px 14px rgba(0,0,0,.35)">${face}</div>`;
}
