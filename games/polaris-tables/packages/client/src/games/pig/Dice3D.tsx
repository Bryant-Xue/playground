/**
 * 三维骰子（纯 CSS 3D，不依赖任何库）。
 *
 *  - 六个面：标准骰子排布（相对面之和为 7），1 点画成猪鼻子 🐽
 *  - shake()：按住掷骰按钮——骰子被「拿起来」在手里摇。逐帧物理驱动，不是固定关键帧：
 *      · 拿起：带弹性地离开桌面、略微放大，桌上的影子缩小变淡
 *      · 手里晃：位置沿不规则轨迹来回，幅度和频率随按住的时间逐渐加大（蓄力）
 *      · 翻滚：旋转轴缓慢进动，手腕每次折返给骰子一个翻滚冲量（同时回调 onTick，用来同步哗啦声和震动）
 *      · 蓄力光晕：骰子下方一圈随蓄力变亮
 *    松手后先上扬加速，等服务端结果一到就从手里的位置和姿态直接接上 throw()；没掷成就平滑落回原位。
 *  - throw()：飞进桌面中央（别人掷的从他的座位方向来，自己摇过的从手里出去），空中翻滚、落地弹两下、
 *    结果那一面朝上停稳，水平朝向随机；落地时间点回调（用来同步「咚、咚、嗒」的音效和震动）
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties } from 'react';

import { FACE_PLACEMENT, FACE_ROT } from './dieMath';

export { FACE_ROT };

const PIPS: Record<number, [number, number][]> = {
  2: [[28, 28], [72, 72]],
  3: [[26, 26], [50, 50], [74, 74]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

function Face({ value, size }: { value: number; size: number }) {
  const half = size / 2;
  const [px, py] = FACE_PLACEMENT[value]!;
  const transform = `rotateX(${px}deg) rotateY(${py}deg) translateZ(${half}px)`;
  return (
    <div className={`die3d-face ${value === 1 ? 'is-nose' : ''}`} style={{ transform, width: size, height: size }} data-face={value}>
      {value === 1 ? (
        <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
          <ellipse cx="50" cy="52" rx="27" ry="20" fill="#ff7a9c" stroke="#d94d75" strokeWidth="3" />
          <ellipse cx="40" cy="52" rx="5.5" ry="8" fill="#7a1f3a" />
          <ellipse cx="60" cy="52" rx="5.5" ry="8" fill="#7a1f3a" />
          <ellipse cx="44" cy="42" rx="9" ry="3" fill="#ffffff" opacity=".35" />
        </svg>
      ) : (
        PIPS[value]!.map(([x, y], i) => <span key={i} className="die3d-pip" style={{ left: `${x}%`, top: `${y}%` }} />)
      )}
    </div>
  );
}

export interface Pt2 {
  x: number;
  y: number;
}

export interface Dice3DHandle {
  /**
   * 掷出：from = 起点相对桌心的偏移（像素；如果正被拿在手里摇，则从手里出去，忽略 from）；
   * rest = 停稳的位置偏移；meet = 第一次落地的位置（双骰时两颗往中间碰一下再弹开）；
   * onLand(i) 在第 i 次落地时回调（0、1 是弹起，2 是停稳）
   */
  throw(value: number, from: Pt2, opts?: { delay?: number; rest?: Pt2; meet?: Pt2; onLand?: (i: number) => void }): Promise<void>;
  /** 按住 / 松开。index = 第几颗（双骰时两颗反相晃动）；spread = 拿起时往哪边让开（-1 左 / 1 右 / 0 不让，双骰用，免得两颗穿插）；onTick(蓄力 0–1) 在手腕每次折返时回调 */
  shake(on: boolean, opts?: { index?: number; spread?: number; onTick?: (charge: number) => void }): void;
  /** 不播放动画，直接摆成某一面 */
  set(value: number): void;
}

/** 停稳的姿态：先按 FACE_ROT 让点数朝上，再绕竖直轴转一个随机朝向（不改变哪面朝上） */
function pose(value: number, yaw = 0, wobble = 0, spin: [number, number, number] = [0, 0, 0]): string {
  const [fx, fy] = FACE_ROT[value] ?? [0, 0];
  return `rotateY(${yaw}deg) rotateX(${fx + spin[0] + wobble}deg) rotateY(${fy + spin[1]}deg) rotateZ(${spin[2]}deg)`;
}

interface Hold {
  raf: number;
  t0: number;
  last: number;
  /** 松手的时刻（还在等服务端结果） */
  releasedAt: number | null;
  index: number;
  spread: number;
  seed: number;
  phase: number;
  dir: number;
  kick: number;
  lift: number;
  liftV: number;
  rot: DOMMatrix;
  /** 掉帧统计：帧数、慢帧数 */
  frames: number;
  slow: number;
  onTick?: (charge: number) => void;
}

/**
 * 低端机降级：内存 / 核数很少、开了省流量，或者摇骰时实测掉帧，就给 <html> 打上 data-dice-lite，
 * CSS 据此去掉骰面的多层渐变和内阴影、关掉蓄力光晕（3D 变换下这些最费 GPU）。动作本身不变。
 */
function markLite(): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.diceLite = '1';
}
if (typeof navigator !== 'undefined') {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if ((nav.deviceMemory !== undefined && nav.deviceMemory <= 2) || (nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency <= 2) || nav.connection?.saveData) markLite();
}
const isLite = () => typeof document !== 'undefined' && document.documentElement.dataset.diceLite === '1';

const reducedMotion = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

export const Dice3D = forwardRef<Dice3DHandle, { size?: number; initial?: number; bad?: boolean; className?: string; style?: CSSProperties }>(function Dice3D(
  { size = 56, initial = 6, bad = false, className = '', style },
  ref,
) {
  const flight = useRef<HTMLDivElement>(null);
  const cube = useRef<HTMLDivElement>(null);
  const shadow = useRef<HTMLDivElement>(null);
  const aura = useRef<HTMLDivElement>(null);
  const hold = useRef<Hold | null>(null);
  /** 停稳时的位置与姿态（摇完没掷成就回到这里） */
  const rest = useRef<{ x: number; y: number; pose: string }>({ x: 0, y: 0, pose: pose(initial) });
  /** 正在播放的掷出 / 归位动画；token 用来让被打断的旧动画不再回写样式 */
  const anims = useRef<Animation[]>([]);
  const token = useRef(0);

  const cancelAnims = () => {
    for (const a of anims.current) a.cancel();
    anims.current = [];
  };
  const stopHold = () => {
    if (hold.current) cancelAnimationFrame(hold.current.raf);
    hold.current = null;
    if (aura.current) {
      aura.current.style.opacity = '0';
      aura.current.style.transform = 'scale(.7)';
    }
  };
  /** 把停稳状态写回内联样式（动画结束后不留 fill，下一次摇骰可以直接改内联样式） */
  const commitRest = () => {
    const r = rest.current;
    if (cube.current) cube.current.style.transform = r.pose;
    if (flight.current) flight.current.style.transform = `translate(${r.x}px, ${r.y}px) scale(1)`;
    if (shadow.current) {
      shadow.current.style.transform = `translate(${r.x}px, ${r.y}px) scale(1)`;
      shadow.current.style.opacity = '';
    }
  };

  useEffect(
    () => () => {
      stopHold();
      cancelAnims();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** 手里摇的每一帧 */
  const frame = (now: number) => {
    const h = hold.current;
    if (!h || !flight.current || !cube.current) return;
    const raw = now - h.last;
    const dt = Math.min(0.05, Math.max(0.001, raw / 1000));
    h.last = now;
    // 连续掉帧（低于约 30 帧）就降级画质
    h.frames += 1;
    if (raw > 34) h.slow += 1;
    if (h.frames === 45 && h.slow > 25 && !isLite()) markLite();
    const t = (now - h.t0) / 1000;
    const charge = 1 - Math.exp(-t / 0.8);
    const sinceRelease = h.releasedAt === null ? null : (now - h.releasedAt) / 1000;
    // 松手后等不到结果：落回原位
    if (sinceRelease !== null && sinceRelease > 0.7) {
      settleBack();
      return;
    }
    // 松手：手的晃动很快收住，骰子上扬、转得更快（抛出前的预备）
    const calm = sinceRelease === null ? 1 : Math.max(0, 1 - sinceRelease / 0.2);
    const liftTarget = sinceRelease === null ? 1 : 1.32;
    // 拿起：略欠阻尼的弹簧，有一点点过冲
    h.liftV += (210 * (liftTarget - h.lift) - 17 * h.liftV) * dt;
    h.lift += h.liftV * dt;

    // 手腕来回：频率、幅度随蓄力加大；叠一个不成整数比的分量，轨迹不重复
    h.phase += 2 * Math.PI * (2.3 + 1.5 * charge) * dt;
    const a = h.phase + h.index * Math.PI;
    const amp = size * (0.1 + 0.15 * charge) * calm;
    // 双骰：拿起时各自往外让开，左右晃得小、上下错落得大，只在中间轻轻碰到
    const side = h.spread * size * 0.2 * Math.min(1, Math.max(0, h.lift));
    const px = side + amp * (h.spread ? 0.45 : 1) * (Math.sin(a) + 0.3 * Math.sin(a * 1.7 + h.seed));
    const py = amp * (h.spread ? 0.95 : 0.5) * Math.cos(a * 1.13 + h.seed);
    // 折返：给骰子一个翻滚冲量，同时通知外面（哗啦声、震动跟着动作走）
    const dir = Math.cos(a) >= 0 ? 1 : -1;
    if (dir !== h.dir) {
      h.dir = dir;
      h.kick = 1;
      if (sinceRelease === null && t > 0.08) h.onTick?.(charge);
    }
    h.kick *= Math.exp(-dt * 8);

    // 翻滚：转轴缓慢进动，角速度 = 基础（随蓄力）+ 折返冲量；折返时转轴也跟着手的方向偏
    const speed = (190 + 560 * charge) * (1 + 0.9 * h.kick) * (sinceRelease === null ? 1 : 1.6);
    const ax = Math.sin(0.9 * t + h.seed) + 0.5 * dir * h.kick;
    const ay = 0.55 + 0.45 * Math.cos(1.3 * t + 2 * h.seed);
    const az = Math.sin(0.7 * t + 1 + h.seed) - 0.6 * dir;
    h.rot = new DOMMatrix().rotateAxisAngle(ax, ay, az, speed * dt).multiply(h.rot);

    const r = rest.current;
    const liftPx = size * 0.42 * h.lift;
    const scale = 1 + 0.16 * h.lift + 0.05 * h.kick;
    flight.current.style.transform = `translate(${(r.x + px).toFixed(2)}px, ${(r.y + py - liftPx).toFixed(2)}px) scale(${scale.toFixed(3)})`;
    cube.current.style.transform = h.rot.toString();
    if (shadow.current) {
      // 影子留在桌面上：只跟着水平晃动，离得越高越小越淡
      shadow.current.style.transform = `translate(${(r.x + px * 0.6).toFixed(2)}px, ${r.y}px) scale(${(1 - 0.28 * h.lift).toFixed(3)})`;
      shadow.current.style.opacity = String(Math.max(0.12, 0.55 - 0.32 * h.lift));
    }
    if (aura.current) {
      aura.current.style.opacity = String(Math.min(1, charge * (0.5 + 0.35 * h.kick)) * calm);
      aura.current.style.transform = `translate(${r.x}px, ${r.y}px) scale(${(0.7 + 0.55 * charge + 0.08 * h.kick).toFixed(3)})`;
    }
    h.raf = requestAnimationFrame(frame);
  };

  /** 没掷成：从手里的姿态平滑落回停稳的位置 */
  const settleBack = () => {
    if (!hold.current) return;
    stopHold();
    const mine = (token.current += 1);
    const r = rest.current;
    const timing: KeyframeAnimationOptions = { duration: 320, easing: 'cubic-bezier(.3,.9,.4,1)', fill: 'both' };
    const list: Animation[] = [];
    if (cube.current?.animate) list.push(cube.current.animate([{ transform: cube.current.style.transform }, { transform: r.pose }], timing));
    if (flight.current?.animate)
      list.push(flight.current.animate([{ transform: flight.current.style.transform }, { transform: `translate(${r.x}px, ${r.y - 5}px) scale(1.03)`, offset: 0.7 }, { transform: `translate(${r.x}px, ${r.y}px) scale(1)` }], timing));
    if (shadow.current?.animate)
      list.push(shadow.current.animate([{ transform: shadow.current.style.transform, opacity: shadow.current.style.opacity || 0.55 }, { transform: `translate(${r.x}px, ${r.y}px) scale(1)`, opacity: 0.55 }], timing));
    anims.current = list;
    void Promise.all(list.map((x) => x.finished)).then(
      () => {
        if (mine !== token.current) return;
        commitRest();
        cancelAnims();
      },
      () => {},
    );
    if (!list.length) commitRest();
  };

  useImperativeHandle(ref, () => ({
    async throw(value, from, opts = {}) {
      const mine = (token.current += 1);
      const yaw = Math.round((Math.random() - 0.5) * 56);
      const finalT = pose(value, yaw);
      const r = { x: opts.rest?.x ?? 0, y: opts.rest?.y ?? 0 };
      const m = opts.meet ?? r;
      // 正拿在手里摇：从手里的位置和姿态出去
      const held = hold.current ? { pos: flight.current?.style.transform ?? '', rot: cube.current?.style.transform ?? '', sh: shadow.current?.style.transform ?? '', lift: hold.current.lift } : null;
      const start = rest.current;
      stopHold();
      cancelAnims();
      rest.current = { ...r, pose: finalT };
      if (reducedMotion() || !cube.current?.animate) {
        commitRest();
        opts.onLand?.(2);
        return;
      }
      const dur = 1250;
      const delay = opts.delay ?? 0;
      // 多转几圈再落到目标面：每个轴额外转整数圈，方向随机；水平朝向也顺带转过去
      const sx = (Math.random() < 0.5 ? -1 : 1) * 360 * (2 + Math.floor(Math.random() * 2));
      const sy = (Math.random() < 0.5 ? -1 : 1) * 360 * (1 + Math.floor(Math.random() * 2));
      const sz = (Math.random() - 0.5) * 220;
      const yawSpin = (Math.random() - 0.5) * 240;
      const at = (k: number) => pose(value, yaw + yawSpin * k, 0, [sx * k, sy * k, sz * k]);
      const rot: Keyframe[] = [
        { transform: at(1), offset: 0 },
        { transform: at(0.37), offset: 0.45 },
        { transform: at(0.09), offset: 0.72 },
        { transform: pose(value, yaw, sx > 0 ? 10 : -10), offset: 0.88 },
        { transform: finalT, offset: 1 },
      ];
      // 从手里出去：先用极短的一段从当前姿态接到翻滚的起始姿态，看不出跳变
      if (held?.rot) rot.unshift({ transform: held.rot, offset: 0 }), (rot[1]!.offset = 0.07);
      // 抛物线 + 两次弹跳；离地越高越大、影子越淡。第一次落在 meet，弹到 rest 停稳
      const x0 = held ? start.x : from.x;
      const y0 = held ? start.y : from.y;
      const first = held?.pos || `translate(${from.x}px, ${from.y - 40}px) scale(1.55)`;
      const apex = held ? size * (0.42 * held.lift + 0.55) : 70;
      const pos: Keyframe[] = [
        { transform: first, offset: 0, easing: held ? 'cubic-bezier(.2,.6,.5,1)' : 'cubic-bezier(.3,0,.7,.4)' },
        { transform: `translate(${(x0 + m.x) / 2}px, ${(y0 + m.y) / 2 - apex}px) scale(${held ? 1.38 : 1.45})`, offset: 0.22, easing: 'cubic-bezier(.4,0,.9,.6)' },
        { transform: `translate(${m.x}px, ${m.y}px) scale(1)`, offset: 0.45, easing: 'cubic-bezier(.2,.6,.4,1)' },
        { transform: `translate(${(m.x + r.x) / 2 - (x0 - m.x) * 0.05}px, ${(m.y + r.y) / 2 - 22}px) scale(1.12)`, offset: 0.6, easing: 'cubic-bezier(.6,0,.9,.5)' },
        { transform: `translate(${r.x}px, ${r.y}px) scale(1)`, offset: 0.75, easing: 'cubic-bezier(.2,.6,.4,1)' },
        { transform: `translate(${r.x}px, ${r.y - 6}px) scale(1.03)`, offset: 0.86 },
        { transform: `translate(${r.x}px, ${r.y}px) scale(1)`, offset: 1 },
      ];
      const sh: Keyframe[] = [
        held ? { transform: held.sh || `translate(${start.x}px, ${start.y}px) scale(.7)`, opacity: 0.2, offset: 0 } : { transform: `translate(${from.x}px, ${from.y + 30}px) scale(.5)`, opacity: 0.1, offset: 0 },
        { transform: `translate(${(x0 + m.x) / 2}px, ${(y0 + m.y) / 2 + (held ? 0 : 18)}px) scale(.6)`, opacity: 0.18, offset: 0.22 },
        { transform: `translate(${m.x}px, ${m.y}px) scale(1)`, opacity: 0.55, offset: 0.45 },
        { transform: `translate(${(m.x + r.x) / 2}px, ${(m.y + r.y) / 2}px) scale(.8)`, opacity: 0.35, offset: 0.6 },
        { transform: `translate(${r.x}px, ${r.y}px) scale(1)`, opacity: 0.55, offset: 0.75 },
        { transform: `translate(${r.x}px, ${r.y}px) scale(1)`, opacity: 0.55, offset: 1 },
      ];
      const timing: KeyframeAnimationOptions = { duration: dur, delay, fill: 'both' };
      const a = cube.current.animate(rot, { ...timing, easing: 'cubic-bezier(.15,.6,.3,1)' });
      const list = [a];
      if (flight.current) list.push(flight.current.animate(pos, timing));
      if (shadow.current) list.push(shadow.current.animate(sh, timing));
      anims.current = list;
      for (const [i, t] of [0.45, 0.75, 1].entries()) window.setTimeout(() => opts.onLand?.(i), delay + dur * t);
      await a.finished.catch(() => {});
      // 被下一掷 / 下一次摇骰打断的旧动画不再回写
      if (mine !== token.current) return;
      commitRest();
      cancelAnims();
    },
    shake(on, opts = {}) {
      if (!on) {
        // 松手：不马上停，继续在手里转着等结果（throw 会接手；等不到就落回去）
        if (hold.current && hold.current.releasedAt === null) hold.current.releasedAt = performance.now();
        return;
      }
      if (hold.current || !flight.current || !cube.current || reducedMotion()) return;
      // 骰子还在飞 / 归位：先把它摆回停稳的样子再拿起来
      if (anims.current.length) {
        token.current += 1;
        cancelAnims();
        commitRest();
      }
      const now = performance.now();
      const computed = getComputedStyle(cube.current).transform;
      hold.current = {
        raf: 0,
        t0: now,
        last: now,
        releasedAt: null,
        index: opts.index ?? 0,
        spread: opts.spread ?? 0,
        seed: Math.random() * Math.PI * 2,
        phase: Math.random() * 0.6,
        dir: 1,
        kick: 0.6,
        lift: 0,
        liftV: 0,
        rot: new DOMMatrix(computed && computed !== 'none' ? computed : undefined),
        frames: 0,
        slow: 0,
        onTick: opts.onTick,
      };
      hold.current.raf = requestAnimationFrame(frame);
    },
    set(value) {
      token.current += 1;
      stopHold();
      cancelAnims();
      rest.current = { x: 0, y: 0, pose: pose(value) };
      commitRest();
    },
  }));

  return (
    <div className={`die3d-stage ${bad ? 'is-bad' : ''} ${className}`} style={{ width: size, height: size, ...style }} data-die3d>
      <div ref={aura} className="die3d-aura" />
      <div ref={shadow} className="die3d-shadow" style={{ width: size * 0.95, height: size * 0.32 }} />
      <div ref={flight} className="die3d-flight">
        <div className="die3d-tilt">
          <div ref={cube} className="die3d-cube" style={{ width: size, height: size, transform: pose(initial) }}>
            {[1, 2, 3, 4, 5, 6].map((v) => (
              <Face key={v} value={v} size={size} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});
