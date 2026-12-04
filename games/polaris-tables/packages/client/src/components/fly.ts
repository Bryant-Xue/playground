/** 在两个元素之间飞一个临时元素（出牌 / 换牌 / 存分动画），用 Web Animations API，不阻塞 React */
export function flyBetween(
  from: Element | null,
  to: Element | null,
  html: string,
  opts: { duration?: number; className?: string; arc?: number; delay?: number } = {},
): void {
  if (!from || !to || typeof document === 'undefined') return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = `pointer-events-none fixed z-[45] ${opts.className ?? ''}`;
  el.innerHTML = html;
  el.style.left = `${a.left + a.width / 2}px`;
  el.style.top = `${a.top + a.height / 2}px`;
  el.style.transform = 'translate(-50%,-50%)';
  document.body.appendChild(el);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const arc = opts.arc ?? -40;
  const anim = el.animate(
    [
      { transform: 'translate(-50%,-50%) scale(.9)', opacity: 0.2 },
      { transform: `translate(calc(-50% + ${dx / 2}px), calc(-50% + ${dy / 2 + arc}px)) scale(1.05)`, opacity: 1, offset: 0.5 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1)`, opacity: 1 },
    ],
    { duration: opts.duration ?? 520, delay: opts.delay ?? 0, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'both' },
  );
  anim.onfinish = () => el.remove();
  window.setTimeout(() => el.remove(), (opts.duration ?? 520) + (opts.delay ?? 0) + 400);
}

export function seatEl(id: string): Element | null {
  return document.querySelector(`[data-seat-id="${id}"]`);
}
