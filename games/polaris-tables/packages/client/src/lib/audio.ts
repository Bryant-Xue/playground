/**
 * 音效与配乐（全部用 Web Audio 实时合成，不依赖任何音频文件）。
 *
 *  - 音效：选牌、发牌、出牌落桌、揭牌、说谎/属实、收牌、胜负、各种互动道具……
 *  - 配乐：九首公共领域古典乐 + 各游戏的公共领域主题曲（乐谱实时合成）+ /music/playlist.json 配置的授权音频
 *      游泳31：德国民歌《小鸭子》《小汉斯》、莫扎特《小星星变奏曲》主题
 *      贪心猪：美国民歌《老麦克唐纳有个农场》《扬基歌》、海顿《惊愕交响曲》主题
 *      夜市抢铃：罗西尼《威廉·退尔》序曲加洛普、奥芬巴赫《地狱中的奥菲欧》加洛普
 *  - 设置键与吹牛扑克相同：同一个站点里开关一次，四款游戏都生效
 *  - 两者可分别开关，设置保存在 localStorage
 *
 * 浏览器要求「用户手势之后」才能出声，因此 AudioContext 在第一次点击时才创建。
 */
import { withBase } from './base';
import { GAME } from '../game';

export type SoundName =
  | 'select'
  | 'deselect'
  | 'deal'
  | 'throw'
  | 'land'
  | 'pass'
  | 'challenge'
  | 'flip'
  | 'busted'
  | 'truth'
  | 'collect'
  | 'yourTurn'
  | 'tick'
  | 'win'
  | 'lose'
  | 'join'
  | 'leave'
  | 'pop'
  | 'whoosh'
  | 'gift-rose'
  | 'gift-cappuccino'
  | 'gift-egg'
  | 'gift-tomato'
  | 'gift-beer'
  | 'gift-bomb'
  | 'gift-slipper'
  | 'gift-kiss'
  | 'gift-thumb'
  | 'swap'
  | 'knock'
  | 'refresh'
  | 'showdown'
  | 'lifeLost'
  | 'splash'
  | 'out'
  | 'thirtyone'
  | 'diceShake'
  | 'dieRattle'
  | 'dieBounce'
  | 'dieThrow'
  | 'diceLand'
  | 'dieClack'
  | 'bust'
  | 'wipe'
  | 'hold'
  | 'finalRound'
  | 'bell'
  | 'win-ring'
  | 'wrong';

export interface AudioSettings {
  sfx: boolean;
  music: boolean;
}

const STORAGE_KEY = 'bluff-cards:audio';

function loadSettings(): AudioSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioSettings>;
      return { sfx: parsed.sfx !== false, music: parsed.music !== false };
    }
  } catch {
    /* 隐私模式等情况：使用默认值 */
  }
  return { sfx: true, music: true };
}

type Listener = (settings: AudioSettings) => void;

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private settings: AudioSettings = loadSettings();
  private listeners = new Set<Listener>();
  private music: MusicSequencer | null = null;
  private lastPlayed = new Map<SoundName, number>();

  get current(): AudioSettings {
    return this.settings;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private save(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      /* 忽略 */
    }
    for (const listener of this.listeners) listener(this.settings);
  }

  setSfx(on: boolean): void {
    this.settings = { ...this.settings, sfx: on };
    this.save();
    if (on) this.unlock();
  }

  setMusic(on: boolean): void {
    this.settings = { ...this.settings, music: on };
    this.save();
    if (on) {
      this.unlock();
      this.music?.start();
    } else {
      this.music?.stop();
    }
  }

  /** 在用户手势中调用：创建 / 恢复 AudioContext，并按设置启动配乐 */
  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      const ctx = this.ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0.9;
      // 轻微压缩，防止多个音效叠加时爆音
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      this.master.connect(comp).connect(ctx.destination);
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.8;
      this.sfxBus.connect(this.master);
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0.0;
      this.musicBus.connect(this.master);
      this.noise = makeNoise(ctx);
      this.music = new MusicSequencer(ctx, this.musicBus, this.noise);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.settings.music) this.music?.start();
  }

  /** 页面隐藏时暂停配乐，回来后恢复 */
  setHidden(hidden: boolean): void {
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  /** param：个别音效用来变化音色的参数（例如骰子落地时的点数） */
  play(name: SoundName, options: { delay?: number; volume?: number; param?: number } = {}): void {
    if (!this.settings.sfx) return;
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || !this.noise || ctx.state !== 'running') return;
    // 同一音效 30ms 内只播一次（例如发牌时几十张牌同时落下）
    const nowMs = performance.now() + (options.delay ?? 0) * 1000;
    const last = this.lastPlayed.get(name) ?? 0;
    if (Math.abs(nowMs - last) < 30) return;
    this.lastPlayed.set(name, nowMs);

    const out = ctx.createGain();
    out.gain.value = options.volume ?? 1;
    out.connect(this.sfxBus);
    const t = ctx.currentTime + (options.delay ?? 0);
    const kit = new Synth(ctx, out, this.noise);
    SOUNDS[name](kit, t, options.param);
    // 统一回收
    window.setTimeout(() => out.disconnect(), ((options.delay ?? 0) + 4) * 1000);
  }
}

/* -------------------------------------------------------------------------- */
/*                                  合成工具                                   */
/* -------------------------------------------------------------------------- */

function makeNoise(ctx: AudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}

class Synth {
  constructor(
    readonly ctx: AudioContext,
    readonly out: AudioNode,
    readonly noiseBuffer: AudioBuffer,
  ) {}

  /** 带包络的振荡器 */
  tone(
    t: number,
    freq: number,
    dur: number,
    opts: {
      type?: OscillatorType;
      gain?: number;
      attack?: number;
      to?: number;
      glide?: number;
      vibrato?: number;
      dest?: AudioNode;
    } = {},
  ): void {
    const { ctx } = this;
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, t + (opts.glide ?? dur));
    if (opts.vibrato) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 6;
      depth.gain.value = opts.vibrato;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.05);
    }
    const g = ctx.createGain();
    const peak = opts.gain ?? 0.3;
    const attack = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(opts.dest ?? this.out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** 滤波噪声（纸牌摩擦、拍击、爆炸……） */
  noise(
    t: number,
    dur: number,
    opts: {
      type?: BiquadFilterType;
      freq?: number;
      to?: number;
      q?: number;
      gain?: number;
      attack?: number;
    } = {},
  ): void {
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.type ?? 'bandpass';
    filter.frequency.setValueAtTime(opts.freq ?? 2000, t);
    if (opts.to) filter.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
    filter.Q.value = opts.q ?? 1;
    const g = ctx.createGain();
    const peak = opts.gain ?? 0.3;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + (opts.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(this.out);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  /** 小猪哼哼：带颤音的锯齿波 + 鼻音滤波噪声 */
  oink(t: number, pitch = 1): void {
    for (let i = 0; i < 2; i += 1) {
      const at = t + i * 0.16;
      this.tone(at, 260 * pitch, 0.13, { type: 'sawtooth', gain: 0.12, to: 170 * pitch, vibrato: 28 });
      this.noise(at, 0.12, { freq: 700 * pitch, q: 6, gain: 0.18 });
    }
  }

  /** 和弦 / 琶音 */
  arp(t: number, freqs: number[], step: number, dur: number, opts: Parameters<Synth['tone']>[3] = {}): void {
    freqs.forEach((f, i) => this.tone(t + i * step, f, dur, opts));
  }
}

const N = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

const SOUNDS: Record<SoundName, (s: Synth, t: number, param?: number) => void> = {
  select: (s, t) => {
    s.tone(t, 1250, 0.07, { type: 'triangle', gain: 0.18 });
    s.noise(t, 0.03, { freq: 5000, gain: 0.06 });
  },
  deselect: (s, t) => {
    s.tone(t, 820, 0.06, { type: 'triangle', gain: 0.12 });
  },
  deal: (s, t) => {
    s.noise(t, 0.07, { freq: 3800, to: 1800, q: 0.8, gain: 0.16 });
  },
  throw: (s, t) => {
    s.noise(t, 0.16, { freq: 1600, to: 4200, q: 0.7, gain: 0.18, attack: 0.03 });
  },
  land: (s, t) => {
    s.noise(t, 0.06, { type: 'lowpass', freq: 1400, gain: 0.32 });
    s.tone(t, 150, 0.08, { gain: 0.12, to: 90 });
  },
  pass: (s, t) => {
    s.tone(t, 520, 0.12, { type: 'sine', gain: 0.1, to: 440 });
  },
  challenge: (s, t) => {
    // 「咚——咚！」+ 金属敲击
    s.tone(t, N(38), 0.45, { type: 'sawtooth', gain: 0.18, to: N(36) });
    s.tone(t + 0.22, N(37), 0.6, { type: 'sawtooth', gain: 0.22, to: N(33) });
    s.noise(t + 0.22, 0.5, { type: 'lowpass', freq: 600, gain: 0.35 });
    s.tone(t + 0.22, 1760, 0.6, { type: 'square', gain: 0.04 });
    s.tone(t + 0.22, 2637, 0.5, { gain: 0.05 });
  },
  flip: (s, t) => {
    for (let i = 0; i < 3; i += 1) s.noise(t + i * 0.06, 0.05, { freq: 4500, gain: 0.12 });
  },
  busted: (s, t) => {
    // 下滑的「哇哇——」长号
    const notes = [N(58), N(57), N(56)];
    notes.forEach((f, i) =>
      s.tone(t + i * 0.28, f, 0.3, { type: 'sawtooth', gain: 0.14, vibrato: 4 }),
    );
    s.tone(t + 0.84, N(55), 0.8, { type: 'sawtooth', gain: 0.14, vibrato: 7, to: N(53), glide: 0.8 });
  },
  truth: (s, t) => {
    s.arp(t, [N(72), N(76), N(79), N(84)], 0.07, 0.5, { type: 'triangle', gain: 0.14 });
    s.tone(t + 0.3, N(88), 0.7, { gain: 0.06 });
  },
  collect: (s, t) => {
    for (let i = 0; i < 6; i += 1) s.noise(t + i * 0.045, 0.08, { freq: 2500 + i * 300, gain: 0.1 });
    s.noise(t + 0.3, 0.12, { type: 'lowpass', freq: 900, gain: 0.25 });
  },
  yourTurn: (s, t) => {
    s.tone(t, N(79), 0.25, { type: 'triangle', gain: 0.16 });
    s.tone(t + 0.12, N(84), 0.45, { type: 'triangle', gain: 0.16 });
  },
  tick: (s, t) => {
    s.tone(t, 1900, 0.04, { type: 'square', gain: 0.05 });
  },
  win: (s, t) => {
    const seq = [N(67), N(72), N(76), N(79), N(84)];
    s.arp(t, seq, 0.11, 0.35, { type: 'square', gain: 0.07 });
    s.arp(t + 0.6, [N(72), N(76), N(79), N(84)], 0, 1.4, { type: 'triangle', gain: 0.09 });
    for (let i = 0; i < 8; i += 1) s.tone(t + 0.6 + i * 0.07, 2000 + Math.random() * 3000, 0.15, { gain: 0.03 });
  },
  lose: (s, t) => {
    s.arp(t, [N(67), N(63), N(60)], 0.22, 0.4, { type: 'triangle', gain: 0.12 });
    s.tone(t + 0.66, N(55), 0.9, { type: 'triangle', gain: 0.12 });
  },
  join: (s, t) => {
    s.tone(t, 600, 0.12, { gain: 0.14, to: 1200, glide: 0.08 });
  },
  leave: (s, t) => {
    s.tone(t, 900, 0.16, { gain: 0.12, to: 380, glide: 0.14 });
  },
  pop: (s, t) => {
    s.tone(t, 420, 0.09, { gain: 0.2, to: 900, glide: 0.05 });
  },
  whoosh: (s, t) => {
    s.noise(t, 0.35, { freq: 500, to: 3000, q: 1.5, gain: 0.12, attack: 0.12 });
  },
  'gift-rose': (s, t) => {
    [N(84), N(88), N(91), N(96), N(91), N(100)].forEach((f, i) =>
      s.tone(t + i * 0.06, f, 0.4, { gain: 0.07 }),
    );
  },
  'gift-cappuccino': (s, t) => {
    s.noise(t, 0.7, { freq: 700, to: 2600, q: 3, gain: 0.12, attack: 0.1 });
    s.tone(t + 0.72, 2400, 0.25, { gain: 0.08 });
    s.tone(t + 0.72, 3600, 0.2, { gain: 0.05 });
  },
  'gift-egg': (s, t) => {
    s.noise(t, 0.03, { freq: 3000, gain: 0.3 });
    s.noise(t + 0.02, 0.22, { type: 'lowpass', freq: 900, to: 300, gain: 0.35 });
    s.tone(t + 0.02, 220, 0.18, { gain: 0.1, to: 90 });
  },
  'gift-tomato': (s, t) => {
    s.noise(t, 0.28, { type: 'lowpass', freq: 1200, to: 200, gain: 0.4 });
    s.tone(t, 180, 0.2, { gain: 0.14, to: 70 });
  },
  'gift-beer': (s, t) => {
    s.tone(t, 2093, 0.5, { gain: 0.1 });
    s.tone(t, 2793, 0.4, { gain: 0.07 });
    s.tone(t + 0.12, 2349, 0.5, { gain: 0.08 });
    s.noise(t + 0.15, 0.6, { type: 'highpass', freq: 5000, gain: 0.05, attack: 0.1 });
  },
  'gift-bomb': (s, t) => {
    s.noise(t, 0.12, { type: 'lowpass', freq: 3000, to: 120, gain: 0.6 });
    s.noise(t, 1.2, { type: 'lowpass', freq: 700, to: 60, gain: 0.5, attack: 0.01 });
    s.tone(t, 110, 0.9, { gain: 0.35, to: 30 });
  },
  'gift-slipper': (s, t) => {
    s.noise(t, 0.08, { type: 'highpass', freq: 1500, gain: 0.45 });
    s.tone(t, 300, 0.06, { gain: 0.15, to: 120 });
  },
  'gift-kiss': (s, t) => {
    s.tone(t, 500, 0.18, { gain: 0.14, to: 1500, glide: 0.15 });
    s.noise(t + 0.15, 0.04, { freq: 2500, gain: 0.25 });
  },
  'gift-thumb': (s, t) => {
    s.arp(t, [N(81), N(88)], 0.1, 0.35, { type: 'triangle', gain: 0.12 });
  },
  dieRattle: (s, t) => {
    // 手心里摇骰子：几下清脆的碰撞
    for (let i = 0; i < 3; i += 1) s.noise(t + i * 0.035 + Math.random() * 0.015, 0.03, { freq: 3000 + Math.random() * 2500, q: 4, gain: 0.12 });
  },
  dieThrow: (s, t) => {
    s.noise(t, 0.22, { freq: 900, to: 2600, q: 1.2, gain: 0.08, attack: 0.05 });
  },
  dieBounce: (s, t) => {
    // 骰子落在绒布上：闷响 + 一声轻脆
    s.noise(t, 0.06, { type: 'lowpass', freq: 900, gain: 0.45 });
    s.tone(t, 170, 0.09, { gain: 0.16, to: 90 });
    s.noise(t + 0.01, 0.03, { freq: 3800, q: 3, gain: 0.08 });
  },
  swap: (s, t) => {
    s.noise(t, 0.16, { freq: 1500, to: 4200, q: 0.7, gain: 0.16, attack: 0.03 });
    s.noise(t + 0.18, 0.06, { type: 'lowpass', freq: 1400, gain: 0.26 });
  },
  knock: (s, t) => {
    // 两下「咚咚」敲桌子
    for (const d of [0, 0.17]) {
      s.tone(t + d, 190, 0.12, { gain: 0.45, to: 110, glide: 0.1 });
      s.noise(t + d, 0.07, { type: 'lowpass', freq: 1300, gain: 0.5 });
    }
  },
  refresh: (s, t) => {
    s.noise(t, 0.35, { freq: 600, to: 3200, q: 1.4, gain: 0.12, attack: 0.1 });
    for (let i = 0; i < 3; i += 1) s.noise(t + 0.3 + i * 0.07, 0.05, { freq: 4200, gain: 0.1 });
  },
  showdown: (s, t) => {
    s.tone(t, N(55), 0.3, { type: 'triangle', gain: 0.15 });
    s.tone(t + 0.12, N(62), 0.3, { type: 'triangle', gain: 0.15 });
    for (let i = 0; i < 4; i += 1) s.noise(t + 0.25 + i * 0.05, 0.05, { freq: 4500, gain: 0.12 });
  },
  lifeLost: (s, t) => {
    s.arp(t, [N(67), N(63)], 0.18, 0.35, { type: 'triangle', gain: 0.13 });
  },
  splash: (s, t) => {
    // 扑通落水 + 气泡
    s.tone(t, 300, 0.25, { gain: 0.35, to: 70, glide: 0.2 });
    s.noise(t, 0.7, { type: 'lowpass', freq: 2400, to: 300, gain: 0.4, attack: 0.01 });
    for (let i = 0; i < 6; i += 1) s.tone(t + 0.3 + i * 0.08, 500 + Math.random() * 600, 0.06, { gain: 0.06, to: 1400 });
  },
  out: (s, t) => {
    [N(60), N(56), N(53), N(48)].forEach((f, i) => s.tone(t + i * 0.25, f, 0.32, { type: 'sawtooth', gain: 0.1, vibrato: 4 }));
  },
  thirtyone: (s, t) => {
    s.arp(t, [N(72), N(76), N(79), N(84), N(88)], 0.06, 0.45, { type: 'triangle', gain: 0.13 });
  },
  diceShake: (s, t) => {
    for (let i = 0; i < 9; i += 1) s.noise(t + i * 0.055 + Math.random() * 0.02, 0.04, { freq: 2600 + Math.random() * 1800, q: 3, gain: 0.16 });
  },
  diceLand: (s, t, value) => {
    s.noise(t, 0.05, { type: 'lowpass', freq: 1800, gain: 0.4 });
    s.noise(t + 0.09, 0.04, { type: 'lowpass', freq: 2200, gain: 0.2 });
    s.tone(t, 220, 0.08, { gain: 0.12, to: 120 });
    // 点数越大，停稳时那一声「叮」越高越亮（五声音阶 2–6 点）；1 点没有叮，留给猪叫
    if (value !== undefined && value >= 2) {
      const f = N([0, 0, 72, 74, 76, 79, 81][Math.min(6, Math.round(value))]!);
      s.tone(t + 0.02, f, 0.22, { type: 'triangle', gain: 0.1 });
      if (value >= 5) s.tone(t + 0.02, f * 2, 0.16, { type: 'sine', gain: 0.04 });
    }
  },
  dieClack: (s, t) => {
    // 两颗骰子相撞：短促清脆的一声
    s.noise(t, 0.025, { freq: 4200, q: 5, gain: 0.3 });
    s.tone(t, 1900, 0.03, { type: 'square', gain: 0.04, to: 1400 });
  },
  bust: (s, t) => {
    s.oink(t, 1);
    s.tone(t + 0.36, N(58), 0.5, { type: 'sawtooth', gain: 0.09, vibrato: 5, to: N(52), glide: 0.5 });
  },
  wipe: (s, t) => {
    s.oink(t, 1.25);
    s.noise(t + 0.3, 1.0, { type: 'lowpass', freq: 800, to: 60, gain: 0.45 });
    s.tone(t + 0.3, 110, 0.9, { gain: 0.3, to: 35 });
  },
  hold: (s, t) => {
    // 存钱罐：叮叮当
    [N(84), N(88), N(91)].forEach((f, i) => {
      s.tone(t + i * 0.07, f, 0.35, { gain: 0.09 });
      s.tone(t + i * 0.07, f * 2.7, 0.15, { gain: 0.03 });
    });
  },
  finalRound: (s, t) => {
    s.arp(t, [N(60), N(64), N(67), N(72)], 0.12, 0.3, { type: 'square', gain: 0.06 });
    s.tone(t + 0.5, N(72), 0.8, { type: 'triangle', gain: 0.12, vibrato: 5 });
  },
  bell: (s, t) => {
    // 柜台服务铃：高频金属「叮——」
    for (const [f, g] of [[2093, 0.22], [2637, 0.12], [4186, 0.06], [5274, 0.04]] as const) s.tone(t, f, 1.1, { gain: g, attack: 0.002 });
    s.noise(t, 0.03, { type: 'highpass', freq: 6000, gain: 0.25 });
  },
  'win-ring': (s, t) => {
    s.arp(t, [N(72), N(76), N(79), N(84)], 0.06, 0.35, { type: 'triangle', gain: 0.13 });
    for (let i = 0; i < 8; i += 1) s.noise(t + 0.2 + i * 0.04, 0.05, { freq: 3500 + i * 200, gain: 0.08 });
  },
  wrong: (s, t) => {
    s.tone(t, 160, 0.45, { type: 'square', gain: 0.12 });
    s.tone(t, 166, 0.45, { type: 'square', gain: 0.1 });
  },

};

/* -------------------------------------------------------------------------- */
/*                                  生成配乐                                   */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/*                         古典配乐（小夜曲等，乐谱合成）                        */
/* -------------------------------------------------------------------------- */

/**
 * 乐谱写法：空格分隔的「音:拍数」，音名如 G5 / F#4 / Bb3，r 为休止，
 * 用 + 连接表示和弦（C4+E4+G4:2）。每个声部各写一行，从第 0 拍开始。
 */
type VoiceKind = 'lead' | 'pizz' | 'bass' | 'pad' | 'chip' | 'chipbass' | 'kick' | 'snare' | 'hat';

interface Piece {
  title: string;
  /** 每拍秒数 */
  beat: number;
  voices: { part: string; kind: VoiceKind; gain: number }[];
}

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function midiOf(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note ${name}`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + NOTE_INDEX[m[1]!]! + acc;
}

interface ScoreNote {
  at: number;
  dur: number;
  notes: number[];
}

function parsePart(part: string): { notes: ScoreNote[]; length: number } {
  const notes: ScoreNote[] = [];
  let at = 0;
  for (const token of part.trim().split(/\s+/)) {
    if (token === '|') continue;
    const [pitch, len] = token.split(':');
    const dur = Number(len ?? 1);
    if (pitch === 'x') notes.push({ at, dur, notes: [0] });
    else if (pitch !== 'r') notes.push({ at, dur, notes: pitch!.split('+').map(midiOf) });
    at += dur;
  }
  return { notes, length: at };
}

/** 重复一段乐谱 n 次 */
const rep = (part: string, n: number) => Array.from({ length: n }, () => part).join(' ');

/* 莫扎特《G 大调弦乐小夜曲》K.525 第一乐章开头（齐奏主题） */
const NACHTMUSIK_THEME =
  'G5:1 r:0.5 D5:0.5 G5:1 r:0.5 D5:0.5 | G5:0.5 D5:0.5 G5:0.5 B5:0.5 D6:2 | ' +
  'C6:1 r:0.5 A5:0.5 C6:1 r:0.5 A5:0.5 | C6:0.5 A5:0.5 F#5:0.5 A5:0.5 D5:2';
const NACHTMUSIK_BASS =
  'G3:1 r:0.5 D3:0.5 G3:1 r:0.5 D3:0.5 | G3:0.5 D3:0.5 G3:0.5 B3:0.5 D4:2 | ' +
  'C4:1 r:0.5 A3:0.5 C4:1 r:0.5 A3:0.5 | C4:0.5 A3:0.5 F#3:0.5 A3:0.5 D3:2';

/* 帕赫贝尔《D 大调卡农》：低音八音循环 + 三段旋律变奏 */
const CANON_BASS = rep('D3:1 A2:1 B2:1 F#2:1 G2:1 D2:1 G2:1 A2:1', 6) + ' D2+A2+D3:4';
const CANON_ARP = rep(
  'D4:0.5 F#4:0.5 A3:0.5 C#4:0.5 B3:0.5 D4:0.5 F#3:0.5 A3:0.5 ' +
    'G3:0.5 B3:0.5 F#3:0.5 A3:0.5 G3:0.5 B3:0.5 A3:0.5 C#4:0.5',
  6,
) + ' F#4+A4:4';
const CANON_LEAD =
  'r:8 ' +
  'F#5:1 E5:1 D5:1 C#5:1 B4:1 A4:1 B4:1 C#5:1 ' +
  'D5:1 C#5:1 B4:1 A4:1 G4:1 F#4:1 G4:1 E4:1 ' +
  'D5:0.5 F#5:0.5 A5:0.5 G5:0.5 F#5:0.5 D5:0.5 F#5:0.5 E5:0.5 D5:0.5 B4:0.5 D5:0.5 A5:0.5 G5:0.5 B5:0.5 A5:0.5 G5:0.5 ' +
  'F#5+A5:1 E5+G5:1 D5+F#5:1 C#5+E5:1 B4+D5:1 A4+C#5:1 B4+D5:1 C#5+E5:1 ' +
  'D5+F#5:1 C#5+E5:1 B4+D5:1 A4+C#5:1 G4+B4:1 F#4+A4:1 G4+B4:1 E4+A4:1 ' +
  'D5+F#5:4';

/* 贝多芬《致爱丽丝》A 段（3/8 拍，这里一拍 = 八分音符） */
const ELISE_A =
  'E5:0.5 D#5:0.5 | E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 C5:0.5 | A4:1.5 C4:0.5 E4:0.5 A4:0.5 | ' +
  'B4:1.5 E4:0.5 G#4:0.5 B4:0.5 | C5:1.5 E4:0.5 E5:0.5 D#5:0.5 | ' +
  'E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 C5:0.5 | A4:1.5 C4:0.5 E4:0.5 A4:0.5 | B4:1.5 E4:0.5 C5:0.5 B4:0.5 | A4:2';
const ELISE_BASS =
  'r:1 | r:3 | A2:0.5 E3:0.5 A3:0.5 r:1.5 | E2:0.5 E3:0.5 G#3:0.5 r:1.5 | A2:0.5 E3:0.5 A3:0.5 r:1.5 | ' +
  'r:3 | A2:0.5 E3:0.5 A3:0.5 r:1.5 | E2:0.5 E3:0.5 G#3:0.5 r:1.5 | A2:0.5 E3:0.5 A3:1';

/* 巴赫《C 大调前奏曲》BWV 846（《平均律钢琴曲集》第一册第一首），前 19 小节 */
const BACH_PRELUDE_ARP = 'r:0.5 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 r:0.5 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 | r:0.5 A4:0.25 D5:0.25 F5:0.25 A4:0.25 D5:0.25 F5:0.25 r:0.5 A4:0.25 D5:0.25 F5:0.25 A4:0.25 D5:0.25 F5:0.25 | r:0.5 G4:0.25 D5:0.25 F5:0.25 G4:0.25 D5:0.25 F5:0.25 r:0.5 G4:0.25 D5:0.25 F5:0.25 G4:0.25 D5:0.25 F5:0.25 | r:0.5 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 r:0.5 G4:0.25 C5:0.25 E5:0.25 G4:0.25 C5:0.25 E5:0.25 | r:0.5 A4:0.25 E5:0.25 A5:0.25 A4:0.25 E5:0.25 A5:0.25 r:0.5 A4:0.25 E5:0.25 A5:0.25 A4:0.25 E5:0.25 A5:0.25 | r:0.5 F#4:0.25 A4:0.25 D5:0.25 F#4:0.25 A4:0.25 D5:0.25 r:0.5 F#4:0.25 A4:0.25 D5:0.25 F#4:0.25 A4:0.25 D5:0.25 | r:0.5 G4:0.25 D5:0.25 G5:0.25 G4:0.25 D5:0.25 G5:0.25 r:0.5 G4:0.25 D5:0.25 G5:0.25 G4:0.25 D5:0.25 G5:0.25 | r:0.5 E4:0.25 G4:0.25 C5:0.25 E4:0.25 G4:0.25 C5:0.25 r:0.5 E4:0.25 G4:0.25 C5:0.25 E4:0.25 G4:0.25 C5:0.25 | r:0.5 E4:0.25 G4:0.25 C5:0.25 E4:0.25 G4:0.25 C5:0.25 r:0.5 E4:0.25 G4:0.25 C5:0.25 E4:0.25 G4:0.25 C5:0.25 | r:0.5 D4:0.25 F#4:0.25 C5:0.25 D4:0.25 F#4:0.25 C5:0.25 r:0.5 D4:0.25 F#4:0.25 C5:0.25 D4:0.25 F#4:0.25 C5:0.25 | r:0.5 D4:0.25 G4:0.25 B4:0.25 D4:0.25 G4:0.25 B4:0.25 r:0.5 D4:0.25 G4:0.25 B4:0.25 D4:0.25 G4:0.25 B4:0.25 | r:0.5 E4:0.25 G4:0.25 C#5:0.25 E4:0.25 G4:0.25 C#5:0.25 r:0.5 E4:0.25 G4:0.25 C#5:0.25 E4:0.25 G4:0.25 C#5:0.25 | r:0.5 D4:0.25 A4:0.25 D5:0.25 D4:0.25 A4:0.25 D5:0.25 r:0.5 D4:0.25 A4:0.25 D5:0.25 D4:0.25 A4:0.25 D5:0.25 | r:0.5 D4:0.25 F4:0.25 B4:0.25 D4:0.25 F4:0.25 B4:0.25 r:0.5 D4:0.25 F4:0.25 B4:0.25 D4:0.25 F4:0.25 B4:0.25 | r:0.5 C4:0.25 G4:0.25 C5:0.25 C4:0.25 G4:0.25 C5:0.25 r:0.5 C4:0.25 G4:0.25 C5:0.25 C4:0.25 G4:0.25 C5:0.25 | r:0.5 A3:0.25 C4:0.25 F4:0.25 A3:0.25 C4:0.25 F4:0.25 r:0.5 A3:0.25 C4:0.25 F4:0.25 A3:0.25 C4:0.25 F4:0.25 | r:0.5 A3:0.25 C4:0.25 F4:0.25 A3:0.25 C4:0.25 F4:0.25 r:0.5 A3:0.25 C4:0.25 F4:0.25 A3:0.25 C4:0.25 F4:0.25 | r:0.5 G3:0.25 B3:0.25 F4:0.25 G3:0.25 B3:0.25 F4:0.25 r:0.5 G3:0.25 B3:0.25 F4:0.25 G3:0.25 B3:0.25 F4:0.25 | r:0.5 G3:0.25 C4:0.25 E4:0.25 G3:0.25 C4:0.25 E4:0.25 r:0.5 G3:0.25 C4:0.25 E4:0.25 G3:0.25 C4:0.25 E4:0.25 | C4+E4+G4+C5:4';
const BACH_PRELUDE_TENOR = 'r:0.25 E4:1.75 r:0.25 E4:1.75 | r:0.25 D4:1.75 r:0.25 D4:1.75 | r:0.25 D4:1.75 r:0.25 D4:1.75 | r:0.25 E4:1.75 r:0.25 E4:1.75 | r:0.25 E4:1.75 r:0.25 E4:1.75 | r:0.25 D4:1.75 r:0.25 D4:1.75 | r:0.25 D4:1.75 r:0.25 D4:1.75 | r:0.25 C4:1.75 r:0.25 C4:1.75 | r:0.25 C4:1.75 r:0.25 C4:1.75 | r:0.25 A3:1.75 r:0.25 A3:1.75 | r:0.25 B3:1.75 r:0.25 B3:1.75 | r:0.25 Bb3:1.75 r:0.25 Bb3:1.75 | r:0.25 A3:1.75 r:0.25 A3:1.75 | r:0.25 Ab3:1.75 r:0.25 Ab3:1.75 | r:0.25 G3:1.75 r:0.25 G3:1.75 | r:0.25 F3:1.75 r:0.25 F3:1.75 | r:0.25 F3:1.75 r:0.25 F3:1.75 | r:0.25 D3:1.75 r:0.25 D3:1.75 | r:0.25 E3:1.75 r:0.25 E3:1.75 | r:4';
const BACH_PRELUDE_BASS = 'C4:2 C4:2 | C4:2 C4:2 | B3:2 B3:2 | C4:2 C4:2 | C4:2 C4:2 | C4:2 C4:2 | B3:2 B3:2 | B3:2 B3:2 | A3:2 A3:2 | D3:2 D3:2 | G3:2 G3:2 | G3:2 G3:2 | F3:2 F3:2 | F3:2 F3:2 | E3:2 E3:2 | E3:2 E3:2 | D3:2 D3:2 | G2:2 G2:2 | C3:2 C3:2 | C2+C3:4';

/* 贝多芬《欢乐颂》（第九交响曲终乐章主题），D 大调 */
const JOY_A = 'F#5:1 F#5:1 G5:1 A5:1 | A5:1 G5:1 F#5:1 E5:1 | D5:1 D5:1 E5:1 F#5:1 |';
const JOY_MELODY =
  `${JOY_A} F#5:1.5 E5:0.5 E5:2 | ${JOY_A} E5:1.5 D5:0.5 D5:2 | ` +
  'E5:1 E5:1 F#5:1 D5:1 | E5:1 F#5:0.5 G5:0.5 F#5:1 D5:1 | E5:1 F#5:0.5 G5:0.5 F#5:1 E5:1 | D5:1 E5:1 A4:2 | ' +
  `${JOY_A} E5:1.5 D5:0.5 D5:2`;
const JOY_BASS =
  'D3:2 A2:2 | D3:2 A2:2 | D3:2 A2:2 | A2:2 A2:2 | D3:2 A2:2 | D3:2 A2:2 | D3:2 A2:2 | A2:2 D3:2 | ' +
  'A2:2 D3:2 | A2:2 D3:2 | A2:2 D3:2 | D3:2 A2:2 | D3:2 A2:2 | D3:2 A2:2 | D3:2 A2:2 | A2:2 D3:2';

/* 巴赫（佩措尔德）《G 大调小步舞曲》BWV Anh. 114，3/4 拍 */
const MINUET_A1 =
  'D5:1 G4:0.5 A4:0.5 B4:0.5 C5:0.5 | D5:1 G4:1 G4:1 | E5:1 C5:0.5 D5:0.5 E5:0.5 F#5:0.5 | G5:1 G4:1 G4:1 | ' +
  'C5:1 D5:0.5 C5:0.5 B4:0.5 A4:0.5 | B4:1 C5:0.5 B4:0.5 A4:0.5 G4:0.5 |';
const MINUET_A =
  `${MINUET_A1} F#4:1 G4:0.5 A4:0.5 B4:0.5 G4:0.5 | A4:3 | ${MINUET_A1} A4:1 B4:0.5 A4:0.5 G4:0.5 F#4:0.5 | G4:3 |`;
const MINUET_B =
  'B5:1 G5:0.5 A5:0.5 B5:0.5 G5:0.5 | A5:1 D5:0.5 E5:0.5 F#5:0.5 D5:0.5 | G5:1 E5:0.5 F#5:0.5 G5:0.5 D5:0.5 | C#5:1 B4:0.5 C#5:0.5 A4:1 | ' +
  'A4:0.5 B4:0.5 C#5:0.5 D5:0.5 E5:0.5 F#5:0.5 | G5:1 F#5:1 E5:1 | F#5:1 A4:1 C#5:1 | D5:3 |';
const MINUET_A_BASS1 = 'G3:2 A3:1 | B3:3 | C4:3 | B3:3 | A3:3 | G3:3 |';
const MINUET_A_BASS = `${MINUET_A_BASS1} D4:2 B3:1 | D4:1 D3:1 C4:1 | ${MINUET_A_BASS1} D3:3 | G2:3 |`;
const MINUET_B_BASS = 'G3:3 | F#3:3 | E3:3 | A3:2 A2:1 | A3:3 | E3:3 | A2:3 | D3:3 |';

/* 勃拉姆斯《摇篮曲》Op. 49 No. 4，3/4 拍（C 大调） */
const LULLABY =
  'E4:0.5 E4:0.5 | G4:2 E4:0.5 E4:0.5 | G4:2 E4:0.5 G4:0.5 | C5:1 B4:1.5 A4:0.5 | A4:1 G4:1 D4:0.5 E4:0.5 | ' +
  'F4:1 D4:1 D4:0.5 E4:0.5 | F4:2 D4:0.5 F4:0.5 | B4:0.5 A4:0.5 G4:1 B4:1 | C5:2 C4:0.5 C4:0.5 | ' +
  'C5:2 A4:0.5 F4:0.5 | G4:2 E4:0.5 C4:0.5 | F4:1 G4:1 A4:1 | G4:2 C4:0.5 C4:0.5 | ' +
  'C5:2 A4:0.5 F4:0.5 | G4:2 E4:0.5 C4:0.5 | F4:1 E4:1 D4:1 | C4:3';
const LULLABY_BASS =
  'r:1 | C3+G3:3 | C3+G3:3 | C3+E3:3 | C3+G3:3 | G2+D3:3 | G2+F3:3 | G2+D3:3 | C3+G3:3 | ' +
  'F2+C3:3 | C3+G3:3 | F2+C3:3 | C3+G3:3 | F2+C3:3 | C3+G3:3 | G2+D3:3 | C3+G3:3';

/* 德沃夏克《自新大陆》第二乐章（广板）主题，C 大调 */
const LARGO =
  'E4:1.5 G4:0.5 G4:2 | E4:1.5 D4:0.5 C4:2 | D4:1 E4:1 G4:1 E4:1 | D4:4 | ' +
  'E4:1.5 G4:0.5 G4:2 | E4:1.5 D4:0.5 C4:2 | D4:1 E4:1 D4:1.5 C4:0.5 | C4:4';
const LARGO_BASS =
  'C3+G3:4 | C3+G3:2 A2+E3:2 | G2+D3:4 | G2+B2+F3:4 | C3+G3:4 | C3+G3:2 A2+E3:2 | G2+D3:4 | C3+G3:4';

/* 柴可夫斯基《天鹅湖》场景音乐主题，b 小调 */
const SWAN =
  'F#5:3 B4:0.25 C#5:0.25 D5:0.25 E5:0.25 | F#5:1.5 D5:0.5 F#5:1.5 D5:0.5 | F#5:1.5 B4:0.5 D5:0.5 B4:0.5 G4:0.5 D5:0.5 | B4:4 |';
const SWAN_TREMOLO = rep(
  rep('B3+D4+F#4:0.5', 8) + ' ' + rep('B3+D4+F#4:0.5', 8) + ' ' + rep('G3+B3+D4:0.5', 8) + ' ' + rep('B3+D4+F#4:0.5', 8),
  1,
);
const SWAN_BASS = 'B1+B2:4 | B1+B2:4 | G1+G2:4 | B1+B2:4 |';

/* -------------------- 各游戏的主题曲（公共领域旋律） -------------------- */
const up = (part: string) => part.replace(/([A-G][#b]?)(\d)/g, (_m, n: string, o: string) => `${n}${Number(o) + 1}`);

/* 德国民歌《小鸭子》Alle meine Entchen（小鸭子们在湖上游泳） */
const ENTCHEN = 'C5:1 D5:1 E5:1 F5:1 | G5:2 G5:2 | A5:1 A5:1 A5:1 A5:1 | G5:4 | A5:1 A5:1 A5:1 A5:1 | G5:4 | F5:1 F5:1 F5:1 F5:1 | E5:2 E5:2 | D5:1 D5:1 D5:1 D5:1 | C5:4';
const ENTCHEN_BASS = 'C3:2 G3:2 | C3:2 G3:2 | F2:2 C3:2 | C3:2 G2:2 | F2:2 C3:2 | C3:2 G2:2 | F2:2 C3:2 | C3:2 G2:2 | G2:2 D3:2 | C3:2 C2:2';
/* 德国民歌《小汉斯》Hänschen klein */
const HANS =
  'G5:1 E5:1 E5:2 | F5:1 D5:1 D5:2 | C5:1 D5:1 E5:1 F5:1 | G5:1 G5:1 G5:2 | G5:1 E5:1 E5:2 | F5:1 D5:1 D5:2 | C5:1 E5:1 G5:1 G5:1 | C5:4 | ' +
  'D5:1 D5:1 D5:1 D5:1 | D5:1 E5:1 F5:2 | E5:1 E5:1 E5:1 E5:1 | E5:1 F5:1 G5:2 | G5:1 E5:1 E5:2 | F5:1 D5:1 D5:2 | C5:1 E5:1 G5:1 G5:1 | C5:4';
const HANS_BASS =
  'C3:2 G2:2 | G2:2 D3:2 | C3:2 G2:2 | C3:2 E3:2 | C3:2 G2:2 | G2:2 D3:2 | C3:2 G2:2 | C3:2 C2:2 | ' +
  'G2:2 D3:2 | G2:2 B2:2 | C3:2 G2:2 | C3:2 E3:2 | C3:2 G2:2 | G2:2 D3:2 | C3:2 G2:2 | C3:2 C2:2';
/* 莫扎特《小星星变奏曲》K.265 主题（法国民歌 Ah ! vous dirai-je, maman） */
const TWINKLE_A = 'C5:1 C5:1 G5:1 G5:1 | A5:1 A5:1 G5:2 | F5:1 F5:1 E5:1 E5:1 | D5:1 D5:1 C5:2 |';
const TWINKLE_B = 'G5:1 G5:1 F5:1 F5:1 | E5:1 E5:1 D5:2 |';
const TWINKLE = `${TWINKLE_A} ${TWINKLE_B} ${TWINKLE_B} ${TWINKLE_A}`;
const TWINKLE_BASS_A = 'C3:1 C4:1 E3:1 C4:1 | F3:1 C4:1 E3:1 C4:1 | D3:1 B3:1 C3:1 A3:1 | F3:1 G3:1 C3:2 |';
const TWINKLE_BASS_B = 'E3:1 C4:1 D3:1 B3:1 | C3:1 A3:1 G2:2 |';
const TWINKLE_BASS = `${TWINKLE_BASS_A} ${TWINKLE_BASS_B} ${TWINKLE_BASS_B} ${TWINKLE_BASS_A}`;

/* 美国民歌《老麦克唐纳有个农场》Old MacDonald Had a Farm（G 大调） */
const MAC_A = 'G5:1 G5:1 G5:1 D5:1 | E5:1 E5:1 D5:2 | B5:1 B5:1 A5:1 A5:1 | G5:3 D5:1 |';
const MAC = `${MAC_A} ${MAC_A.replace('G5:3 D5:1', 'G5:3 D5:0.5 D5:0.5')} G5:1 G5:1 G5:1 D5:0.5 D5:0.5 | G5:1 G5:1 G5:2 | G5:0.5 G5:0.5 G5:1 G5:0.5 G5:0.5 G5:1 | G5:0.5 G5:0.5 G5:0.5 G5:0.5 G5:1 G5:1 | ${MAC_A.replace('G5:3 D5:1', 'G5:4')}`;
const MAC_BASS_A = 'G2:1 D3:1 G2:1 D3:1 | C3:1 G3:1 G2:1 D3:1 | D3:1 A3:1 D2:1 A2:1 | G2:1 D3:1 G2:2 |';
const MAC_BASS = `${MAC_BASS_A} ${MAC_BASS_A} ${rep('G2:1 D3:1 G2:1 D3:1 |', 4)} ${MAC_BASS_A}`;
const MAC_HAT = rep('x:1 x:1 x:1 x:1', 16);
/* 美国民歌《扬基歌》Yankee Doodle（C 大调） */
const YANKEE =
  'C5:1 C5:1 D5:1 E5:1 | C5:1 E5:1 D5:1 G4:1 | C5:1 C5:1 D5:1 E5:1 | C5:2 B4:2 | ' +
  'C5:1 C5:1 D5:1 E5:1 | F5:1 E5:1 D5:1 C5:1 | B4:1 G4:1 A4:1 B4:1 | C5:2 C5:2 | ' +
  'A4:1.5 B4:0.5 A4:1 G4:1 | A4:1 B4:1 C5:2 | G4:1.5 A4:0.5 G4:1 F4:1 | E4:2 G4:2 | ' +
  'A4:1.5 B4:0.5 A4:1 G4:1 | A4:1 B4:1 C5:1 A4:1 | G4:1 C5:1 B4:1 D5:1 | C5:2 C5:2';
const YANKEE_BASS =
  'C3:2 G2:2 | C3:2 G2:2 | C3:2 G2:2 | C3:2 G2:2 | C3:2 G2:2 | F2:2 C3:2 | G2:2 G2:2 | C3:2 C2:2 | ' +
  'F2:2 C3:2 | F2:2 C3:2 | C3:2 G2:2 | C3:2 C3:2 | F2:2 C3:2 | F2:2 F2:2 | G2:2 G2:2 | C3:2 C2:2';
/* 海顿《惊愕交响曲》第 94 号第二乐章主题（结尾那一声「惊愕」就像掷出 1） */
const HAYDN =
  'C5:1 C5:1 E5:1 E5:1 | G5:1 G5:1 E5:2 | F5:1 F5:1 D5:1 D5:1 | B4:1 B4:1 G4:2 | ' +
  'C5:1 C5:1 E5:1 E5:1 | G5:1 G5:1 C6:2 | r:2 G3+C4+E4+G4+C5:2 |';
const HAYDN_BASS = 'C3:2 C3:2 | C3:2 C3:2 | G2:2 G2:2 | G2:2 G2:2 | C3:2 C3:2 | E3:2 C3:2 | r:2 C2+C3:2 |';

/* 罗西尼《威廉·退尔》序曲终曲（加洛普）主题，1829 年，公共领域 —— 拼手速的配乐 */
const TELL =
  'E5:0.5 E5:0.25 E5:0.25 E5:0.5 E5:0.25 E5:0.25 | E5:0.5 E5:0.25 E5:0.25 A5:1 B5:0.5 C#6:0.5 | ' +
  'E5:0.5 E5:0.25 E5:0.25 E5:0.5 E5:0.25 E5:0.25 | E5:0.5 A5:0.25 C#6:0.25 B5:1 G#5:0.5 E5:0.5 | ' +
  'E5:0.5 E5:0.25 E5:0.25 E5:0.5 E5:0.25 E5:0.25 | E5:0.5 E5:0.25 E5:0.25 A5:1 B5:0.5 C#6:0.5 | ' +
  'A5:0.5 C#6:0.5 E6:0.5 C#6:0.5 | B5:0.5 G#5:0.5 A5:1 |';
const TELL_BASS = rep('A2:0.5 E3:0.5 A2:0.5 E3:0.5 |', 3) + ' E2:0.5 B2:0.5 E2:0.5 B2:0.5 | ' + rep('A2:0.5 E3:0.5 A2:0.5 E3:0.5 |', 2) + ' D3:0.5 A3:0.5 E3:0.5 E2:0.5 | A2:1 A2:1 |';
/* 奥芬巴赫《地狱中的奥菲欧》加洛普（「康康舞」），1858 年，公共领域 */
const GALOP =
  'C5:1 D5:0.5 F5:0.5 E5:0.5 D5:0.5 G5:1 | G5:1 G5:0.5 A5:0.5 E5:0.5 F5:0.5 D5:1 | ' +
  'D5:1 D5:0.5 F5:0.5 E5:0.5 D5:0.5 C5:0.5 C6:0.5 | B4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:0.5 D4:0.5 C4:1 |';
const GALOP_BASS = 'C3:0.5 G3:0.5 C3:0.5 G3:0.5 | C3:0.5 G3:0.5 G2:0.5 D3:0.5 | G2:0.5 D3:0.5 G2:0.5 D3:0.5 | C3:0.5 G3:0.5 C3:1 |';

const GAME_PIECES: Piece[] =
  __GAME__ === 'bell'
    ? [
        {
          title: '罗西尼《威廉·退尔》序曲·加洛普',
          beat: 0.34,
          voices: [
            { part: rep(TELL, 3), kind: 'chip', gain: 0.03 },
            { part: rep(TELL_BASS, 3), kind: 'bass', gain: 0.09 },
            { part: rep('x:0.5', 96), kind: 'hat', gain: 0.02 },
          ],
        },
        {
          title: '奥芬巴赫《地狱中的奥菲欧》加洛普',
          beat: 0.3,
          voices: [
            { part: rep(GALOP, 4), kind: 'pizz', gain: 0.06 },
            { part: rep(GALOP_BASS, 4), kind: 'bass', gain: 0.09 },
            { part: rep('x:0.5', 64), kind: 'hat', gain: 0.02 },
          ],
        },
      ]
    : __GAME__ === 'swim'
    ? [
        {
          title: '德国民歌《小鸭子》',
          beat: 0.42,
          voices: [
            { part: `${ENTCHEN} ${up(ENTCHEN).replace(/[A-G][#b]?6/g, (m) => m)}`.replace(/C6:4$/, 'C6:4'), kind: 'pizz', gain: 0.065 },
            { part: `${ENTCHEN_BASS} ${ENTCHEN_BASS}`, kind: 'bass', gain: 0.09 },
          ],
        },
        {
          title: '德国民歌《小汉斯》',
          beat: 0.4,
          voices: [
            { part: HANS, kind: 'lead', gain: 0.055 },
            { part: HANS_BASS, kind: 'pizz', gain: 0.06 },
          ],
        },
        {
          title: '莫扎特《小星星变奏曲》主题',
          beat: 0.5,
          voices: [
            { part: `${TWINKLE} ${up(TWINKLE)}`, kind: 'lead', gain: 0.05 },
            { part: `${TWINKLE_BASS} ${TWINKLE_BASS}`, kind: 'pizz', gain: 0.05 },
          ],
        },
      ]
    : [
        {
          title: '美国民歌《老麦克唐纳有个农场》',
          beat: 0.34,
          voices: [
            { part: MAC, kind: 'chip', gain: 0.035 },
            { part: MAC_BASS, kind: 'bass', gain: 0.1 },
            { part: MAC_HAT, kind: 'hat', gain: 0.025 },
          ],
        },
        {
          title: '美国民歌《扬基歌》',
          beat: 0.3,
          voices: [
            { part: `${YANKEE} ${YANKEE}`, kind: 'pizz', gain: 0.065 },
            { part: `${YANKEE_BASS} ${YANKEE_BASS}`, kind: 'bass', gain: 0.09 },
            { part: rep('x:1', 128), kind: 'hat', gain: 0.02 },
          ],
        },
        {
          title: '海顿《惊愕交响曲》主题',
          beat: 0.45,
          voices: [
            { part: `${HAYDN} ${HAYDN}`, kind: 'pizz', gain: 0.06 },
            { part: `${HAYDN_BASS} ${HAYDN_BASS}`, kind: 'bass', gain: 0.08 },
          ],
        },
      ];


/* 吹牛扑克同款的九首公共领域古典乐，四款游戏共用 */
const CLASSICAL: Piece[] = [
  {
    title: '莫扎特《小夜曲》',
    beat: 0.48,
    voices: [
      { part: `${NACHTMUSIK_THEME} ${NACHTMUSIK_THEME} G5:3`, kind: 'pizz', gain: 0.07 },
      { part: `${NACHTMUSIK_BASS} ${NACHTMUSIK_BASS} G2+D3+G3:3`, kind: 'bass', gain: 0.1 },
      { part: 'r:32 G3+B3+D4:3', kind: 'pad', gain: 0.025 },
    ],
  },
  {
    title: '帕赫贝尔《卡农》',
    beat: 0.92,
    voices: [
      { part: CANON_BASS, kind: 'bass', gain: 0.11 },
      { part: CANON_ARP, kind: 'lead', gain: 0.03 },
      { part: CANON_LEAD, kind: 'lead', gain: 0.06 },
    ],
  },
  {
    title: '贝多芬《致爱丽丝》',
    beat: 0.36,
    voices: [
      { part: `${ELISE_A} ${ELISE_A} A4+C5+E5:3`, kind: 'lead', gain: 0.05 },
      { part: `${ELISE_BASS} ${ELISE_BASS} A2+E3:3`, kind: 'bass', gain: 0.07 },
    ],
  },

  {
    title: '巴赫《C 大调前奏曲》',
    beat: 0.62,
    voices: [
      { part: BACH_PRELUDE_ARP, kind: 'lead', gain: 0.045 },
      { part: BACH_PRELUDE_TENOR, kind: 'lead', gain: 0.03 },
      { part: BACH_PRELUDE_BASS, kind: 'bass', gain: 0.07 },
    ],
  },
  {
    title: '贝多芬《欢乐颂》',
    beat: 0.5,
    voices: [
      { part: `${JOY_MELODY} | ${JOY_MELODY} D5+F#5+A5:4`, kind: 'lead', gain: 0.06 },
      { part: `${JOY_BASS} | ${JOY_BASS} D2+A2+D3:4`, kind: 'bass', gain: 0.09 },
      { part: `r:64 ${JOY_MELODY.replace(/([A-G]#?)5/g, '$14')} r:4`, kind: 'pad', gain: 0.02 },
    ],
  },
  {
    title: '巴赫《G 大调小步舞曲》',
    beat: 0.4,
    voices: [
      { part: `${MINUET_A} ${MINUET_B} ${MINUET_A}`, kind: 'lead', gain: 0.06 },
      { part: `${MINUET_A_BASS} ${MINUET_B_BASS} ${MINUET_A_BASS}`, kind: 'bass', gain: 0.075 },
    ],
  },
  {
    title: '勃拉姆斯《摇篮曲》',
    beat: 0.55,
    voices: [
      { part: `${LULLABY} ${LULLABY.replace(/^E4:0\.5 E4:0\.5 \| /, '')}`, kind: 'lead', gain: 0.06 },
      { part: `${LULLABY_BASS} ${LULLABY_BASS.replace(/^r:1 \| /, '')}`, kind: 'pad', gain: 0.03 },
    ],
  },
  {
    title: '德沃夏克《念故乡》（自新大陆·广板）',
    beat: 0.75,
    voices: [
      { part: `${LARGO} ${LARGO.replace(/([A-G]#?)4/g, '$15')}`, kind: 'lead', gain: 0.06 },
      { part: `${LARGO_BASS} ${LARGO_BASS}`, kind: 'pad', gain: 0.03 },
    ],
  },
  {
    title: '柴可夫斯基《天鹅湖》',
    beat: 0.6,
    voices: [
      { part: `${SWAN} ${SWAN} ${SWAN.replace(/([A-G]#?)5/g, '$16').replace(/([A-G]#?)4/g, '$15')} B5:4`, kind: 'lead', gain: 0.055 },
      { part: `${rep(SWAN_TREMOLO, 3)} B3+D4+F#4:4`, kind: 'pad', gain: 0.012 },
      { part: `${rep(SWAN_BASS, 3)} B1+B2:4`, kind: 'bass', gain: 0.09 },
    ],
  },
];

/** 实际播放列表：九首古典乐 + 本游戏主题曲（主题曲权重加倍） */
const PLAYLIST: Piece[] = [...CLASSICAL, ...GAME_PIECES, ...GAME_PIECES];

interface CompiledPiece {
  beat: number;
  length: number;
  events: (ScoreNote & { kind: VoiceKind; gain: number })[];
}

const COMPILED: CompiledPiece[] = PLAYLIST.map((piece) => {
  const events: CompiledPiece['events'] = [];
  let length = 0;
  for (const voice of piece.voices) {
    const parsed = parsePart(voice.part);
    length = Math.max(length, parsed.length);
    for (const note of parsed.notes) events.push({ ...note, kind: voice.kind, gain: voice.gain });
  }
  events.sort((x, y) => x.at - y.at);
  return { beat: piece.beat, length, events };
});

/**
 * 按乐谱排程的古典配乐：提前 0.2 秒把音符排进 AudioContext 的时间线，
 * 主线程偶尔卡顿也不会乱拍；曲目之间留几秒空白，循环播放。
 */
/** 自定义音乐文件（放在网站的 /music/ 目录，并在 /music/playlist.json 里列出） */
interface FileTrack {
  title: string;
  url: string;
}

type QueueItem = { kind: 'score'; index: number } | { kind: 'file'; track: FileTrack };

class MusicSequencer {
  private timer: number | null = null;
  private queue: QueueItem[] = [];
  private current: QueueItem | null = null;
  private cursor = 0;
  private pieceStart = 0;
  private files: FileTrack[] = [];
  private fileEl: HTMLAudioElement | null = null;
  private readonly tone: GainNode;

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: GainNode,
    private readonly noise: AudioBuffer,
  ) {
    // 柔和的低通 + 简单的「厅堂」回声
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    this.tone = ctx.createGain();
    this.tone.gain.value = 1;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.23;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    this.tone.connect(lp);
    lp.connect(out);
    lp.connect(delay);
    delay.connect(feedback).connect(delay);
    delay.connect(wet).connect(out);
    void this.loadFiles();
  }

  /** 读取可选的自定义曲目清单；没有这个文件就只用内置曲目 */
  private async loadFiles(): Promise<void> {
    try {
      const res = await fetch(withBase('music/playlist.json'), { cache: 'no-cache' });
      if (!res.ok) return;
      const list = (await res.json()) as unknown;
      if (!Array.isArray(list)) return;
      this.files = list
        .filter((x): x is FileTrack => {
          if (!x || typeof x.url !== 'string') return false;
          // 自定义音乐仅使用本站文件，避免第三方热链和不支持的协议。
          return /^\/music\/[^?#]+\.(mp3|ogg|m4a|wav|aac|flac|webm)$/i.test(x.url) && !x.url.includes('..');
        })
        .map((x) => ({ title: String(x.title ?? x.url), url: withBase(x.url) }));
    } catch {
      /* 没有自定义曲目 */
    }
  }

  /** 每一轮把全部曲目洗牌后依次播放 */
  private nextItem(): QueueItem {
    if (this.queue.length === 0) {
      const all: QueueItem[] = [
        ...COMPILED.map((_, index) => ({ kind: 'score' as const, index })),
        ...this.files.map((track) => ({ kind: 'file' as const, track })),
      ];
      for (let i = all.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [all[i], all[j]] = [all[j]!, all[i]!];
      }
      this.queue = all;
    }
    return this.queue.shift()!;
  }

  start(): void {
    if (this.timer !== null) return;
    const now = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(now);
    this.out.gain.setValueAtTime(this.out.gain.value, now);
    this.out.gain.linearRampToValueAtTime(0.2, now + 1.5);
    if (this.fileEl) {
      void this.fileEl.play().catch(() => {});
    } else {
      this.cursor = 0;
      this.pieceStart = now + 0.2;
      this.current ??= this.nextItem();
    }
    this.timer = window.setInterval(() => this.schedule(), 40);
  }

  stop(): void {
    if (this.timer === null) return;
    window.clearInterval(this.timer);
    this.timer = null;
    const now = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(now);
    this.out.gain.setValueAtTime(this.out.gain.value, now);
    this.out.gain.linearRampToValueAtTime(0, now + 0.6);
    this.fileEl?.pause();
  }

  private advance(gapSeconds: number, from: number): void {
    this.current = this.nextItem();
    this.cursor = 0;
    this.pieceStart = from + gapSeconds;
  }

  private playFile(track: FileTrack): void {
    const el = new Audio(track.url);
    el.crossOrigin = 'anonymous';
    el.volume = 1;
    try {
      this.ctx.createMediaElementSource(el).connect(this.out);
    } catch {
      /* 某些浏览器不支持时直接用元素自身播放 */
    }
    const done = () => {
      if (this.fileEl !== el) return;
      this.fileEl = null;
      this.advance(3, this.ctx.currentTime);
    };
    el.addEventListener('ended', done);
    el.addEventListener('error', done);
    this.fileEl = el;
    void el.play().catch(done);
  }

  private schedule(): void {
    if (this.fileEl) return; // 正在播放音乐文件
    const horizon = this.ctx.currentTime + 0.25;
    for (;;) {
      const item = this.current ?? this.nextItem();
      this.current = item;
      if (item.kind === 'file') {
        if (this.pieceStart > this.ctx.currentTime) return; // 曲间空白
        this.playFile(item.track);
        return;
      }
      const piece = COMPILED[item.index]!;
      const event = piece.events[this.cursor];
      if (!event) {
        // 本曲结束：空 3 秒后换下一首
        this.advance(3, this.pieceStart + piece.length * piece.beat);
        continue;
      }
      const t = this.pieceStart + event.at * piece.beat;
      if (t > horizon) return;
      this.cursor += 1;
      if (t < this.ctx.currentTime - 0.05) continue; // 卡顿太久就跳过，不要挤在一起响
      this.play(event, t, event.dur * piece.beat);
    }
  }

  private play(event: CompiledPiece['events'][number], t: number, dur: number): void {
    const s = new Synth(this.ctx, this.tone, this.noise);
    for (const midi of event.notes) {
      const f = N(midi);
      const g = event.gain;
      switch (event.kind) {
        case 'pizz': // 拨弦：短促明亮
          s.tone(t, f, Math.min(dur, 0.5) + 0.25, { type: 'triangle', gain: g, attack: 0.004 });
          s.tone(t, f * 2, 0.18, { type: 'sine', gain: g * 0.25, attack: 0.003 });
          break;
        case 'bass':
          s.tone(t, f, dur * 0.95 + 0.2, { type: 'triangle', gain: g, attack: 0.01 });
          break;
        case 'chip': // 8-bit 方波
          s.tone(t, f, Math.max(0.08, dur * 0.9), { type: 'square', gain: g, attack: 0.003 });
          break;
        case 'chipbass':
          s.tone(t, f, Math.max(0.08, dur * 0.85), { type: 'triangle', gain: g, attack: 0.003 });
          break;
        case 'kick':
          s.tone(t, 120, 0.16, { type: 'sine', gain: g, attack: 0.002, to: 42, glide: 0.12 });
          break;
        case 'snare':
          s.noise(t, 0.12, { type: 'bandpass', freq: 1900, q: 0.7, gain: g });
          break;
        case 'hat':
          s.noise(t, 0.04, { type: 'highpass', freq: 7500, gain: g });
          break;
        case 'pad': // 弦乐长音
          s.tone(t, f, dur + 0.6, { type: 'sine', gain: g, attack: 0.25 });
          s.tone(t, f * 1.003, dur + 0.6, { type: 'triangle', gain: g * 0.5, attack: 0.3 });
          break;
        default: // 钢琴般的音色：基音 + 泛音，自然衰减
          s.tone(t, f, dur + 0.5, { type: 'sine', gain: g, attack: 0.006 });
          s.tone(t, f * 2, dur * 0.6 + 0.15, { type: 'triangle', gain: g * 0.22, attack: 0.004 });
          s.tone(t, f * 3, 0.12, { type: 'sine', gain: g * 0.08, attack: 0.003 });
      }
    }
  }
}

export const audio = new AudioEngine();

/** 在应用启动时调用一次：第一次用户手势时解锁音频，页面隐藏时暂停 */
export function installAudioUnlock(): void {
  if (typeof window === 'undefined') return;
  const unlock = () => audio.unlock();
  // iOS Safari 只认 touchend / click 里的「用户手势」，这里都挂上
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchend', unlock, { passive: true });
  window.addEventListener('click', unlock);
  window.addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', () => audio.setHidden(document.hidden));
}
