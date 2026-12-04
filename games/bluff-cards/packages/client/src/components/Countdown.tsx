/**
 * 倒计时。
 *
 * 时间永远以**服务端时间戳**为准：
 *  - 服务端下发 deadline（服务端时钟）
 *  - 客户端用 (deadline - serverNow) 得到剩余时长，
 *    再按本地时钟递减，避免设备时间不准导致倒计时错误。
 */

import React, { useEffect, useRef, useState } from 'react';

/** 用服务端时间戳换算出的剩余毫秒，作为本地倒计时的起点 */
export function useCountdown(
  deadline: number | null | undefined,
  serverNow: number | null | undefined,
  active: boolean,
): number {
  const [remaining, setRemaining] = useState(0);
  const baseRef = useRef<{ deadline: number; localStart: number } | null>(null);

  useEffect(() => {
    if (!active || !deadline || !serverNow) {
      baseRef.current = null;
      setRemaining(0);
      return;
    }
    // 相对剩余时间（毫秒），避免依赖设备绝对时间
    const relative = Math.max(0, deadline - serverNow);
    const localStart = Date.now();
    baseRef.current = { deadline: relative, localStart };
    setRemaining(relative);

    let frame = 0;
    const tick = () => {
      const base = baseRef.current;
      if (!base) return;
      const left = Math.max(0, base.deadline - (Date.now() - base.localStart));
      setRemaining(left);
      if (left > 0) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [deadline, serverNow, active]);

  return remaining;
}

export function CountdownRing({
  remainingMs,
  totalMs,
  size = 54,
  label,
}: {
  remainingMs: number;
  totalMs: number;
  size?: number;
  label?: string;
}): React.ReactElement {
  const ratio = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  const seconds = Math.ceil(remainingMs / 1000);
  const urgent = remainingMs <= 3000;
  const stroke = 4;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  return (
    <div
      className="relative inline-flex items-center justify-center"
      style={{ width: size, height: size }}
      role="timer"
      aria-live="off"
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,.16)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={urgent ? '#f87171' : '#e8c67a'}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          style={{ transition: 'stroke-dashoffset .12s linear' }}
        />
      </svg>
      <span
        className={`absolute font-bold tabular-nums ${
          urgent ? 'text-red-300' : 'text-gold-400'
        }`}
        style={{ fontSize: size * 0.36 }}
      >
        {seconds}
      </span>
      {label && (
        <span className="absolute -bottom-5 whitespace-nowrap text-[11px] text-white/60">
          {label}
        </span>
      )}
    </div>
  );
}
