/**
 * 七圣召唤离线 Web Audio API 合成音效引擎：
 *  - 零外部音频文件与网络请求
 *  - 由结构化服务端事件驱动，支持随时静音并记忆于 localStorage
 */
export type SoundCue =
  | 'draw'
  | 'playCard'
  | 'discard'
  | 'diceRoll'
  | 'switchActive'
  | 'skillCast'
  | 'damage'
  | 'heal'
  | 'reaction'
  | 'shieldGain'
  | 'shieldBreak'
  | 'defeat'
  | 'roundStart'
  | 'victory'
  | 'defeatMatch';

const STORAGE_MUTE = 'polaris:gitcg:muted';

class GitcgSoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean;

  constructor() {
    try {
      this.muted = typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_MUTE) === '1';
    } catch {
      this.muted = false;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): void {
    this.muted = next;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_MUTE, next ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'triangle', gain = 0.08, delay = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  play(cue: SoundCue): void {
    if (this.muted) return;
    switch (cue) {
      case 'draw':
        this.tone(520, 0.08, 'sine', 0.05);
        this.tone(720, 0.07, 'sine', 0.04, 0.04);
        break;
      case 'playCard':
        this.tone(360, 0.1, 'triangle', 0.07);
        this.tone(540, 0.11, 'triangle', 0.06, 0.05);
        break;
      case 'discard':
        this.tone(240, 0.09, 'sine', 0.05);
        break;
      case 'diceRoll':
        this.tone(640, 0.05, 'square', 0.03, 0);
        this.tone(780, 0.05, 'square', 0.03, 0.05);
        this.tone(920, 0.07, 'triangle', 0.05, 0.1);
        break;
      case 'switchActive':
        this.tone(320, 0.09, 'triangle', 0.06);
        this.tone(480, 0.12, 'triangle', 0.06, 0.06);
        break;
      case 'skillCast':
        this.tone(440, 0.14, 'sawtooth', 0.05);
        this.tone(660, 0.18, 'triangle', 0.06, 0.06);
        break;
      case 'damage':
        this.tone(170, 0.15, 'sawtooth', 0.08);
        this.tone(110, 0.18, 'triangle', 0.08, 0.04);
        break;
      case 'heal':
        this.tone(523, 0.15, 'sine', 0.06);
        this.tone(659, 0.18, 'sine', 0.06, 0.08);
        break;
      case 'reaction':
        this.tone(587, 0.14, 'triangle', 0.07);
        this.tone(880, 0.22, 'sine', 0.07, 0.07);
        break;
      case 'shieldGain':
        this.tone(415, 0.14, 'sine', 0.06);
        this.tone(622, 0.14, 'sine', 0.05, 0.06);
        break;
      case 'shieldBreak':
        this.tone(290, 0.12, 'square', 0.05);
        this.tone(160, 0.16, 'sawtooth', 0.06, 0.05);
        break;
      case 'defeat':
        this.tone(240, 0.2, 'sawtooth', 0.07);
        this.tone(140, 0.35, 'triangle', 0.08, 0.12);
        break;
      case 'roundStart':
        this.tone(440, 0.12, 'triangle', 0.06);
        this.tone(554, 0.15, 'triangle', 0.06, 0.08);
        break;
      case 'victory':
        this.tone(523, 0.16, 'triangle', 0.07, 0);
        this.tone(659, 0.16, 'triangle', 0.07, 0.11);
        this.tone(784, 0.18, 'triangle', 0.08, 0.22);
        this.tone(1046, 0.36, 'sine', 0.08, 0.34);
        break;
      case 'defeatMatch':
        this.tone(330, 0.18, 'triangle', 0.06, 0);
        this.tone(293, 0.18, 'triangle', 0.06, 0.14);
        this.tone(220, 0.35, 'sine', 0.07, 0.28);
        break;
    }
  }
}

export const soundEngine = new GitcgSoundEngine();
