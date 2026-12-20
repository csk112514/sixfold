// Tiny synthesized sound effects with Web Audio. Context is created/resumed on first user input.
import { Music } from './music';
/** 출력 음량 보정 배율 (볼륨 설정과 별개로 곱해짐). */
const LOUDNESS_TRIM = 3.4;

export type Sfx = 'thud' | 'yaw' | 'jump' | 'bigJump' | 'land' | 'boost' | 'gem' | 'death' | 'checkpoint' | 'clear' | 'blocked' | 'click';

export class Audio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastPlay = new Map<Sfx, number>();
  private music: Music | null = null;
  volume = 0.6;
  muted = false;
  /** 배경음악 켜기/끄기 (설정). */
  musicOn = true;

  /** Call from a user gesture handler. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        // 게임끼리 음량 맞춤: 다른 oddlemma 게임과 비슷한 크기(약 -20 LUFS)가 되도록 키우고,
        // 효과음이 겹쳐 튀는 순간은 리미터로 눌러 찢어지지 않게 한다.
        const trim = this.ctx.createGain();
        trim.gain.value = LOUDNESS_TRIM;
        const limiter = this.ctx.createDynamicsCompressor();
        limiter.threshold.value = -6;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.15;
        this.master.connect(trim);
        trim.connect(limiter);
        limiter.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.4);
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        this.music = new Music(this.ctx, this.master, this.noise);
      }
      if (this.musicOn) this.music?.start();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  get unlocked(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (!this.music) return;
    if (on) this.music.start();
    else this.music.stop();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0): void {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, gain: number, freq: number, q = 1, type: BiquadFilterType = 'lowpass'): void {
    const c = this.ctx!;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master!);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  play(s: Sfx, strength = 1): void {
    if (!this.ctx || !this.master || this.muted || this.ctx.state !== 'running') return;
    const now = performance.now();
    if (now - (this.lastPlay.get(s) ?? 0) < 40) return;
    this.lastPlay.set(s, now);
    switch (s) {
      case 'thud':
        this.tone('sine', 120, 42, 0.22, 0.7 * strength);
        this.burst(0.09, 0.35 * strength, 380);
        break;
      case 'yaw':
        this.tone('triangle', 260, 180, 0.08, 0.18);
        break;
      case 'jump':
        this.tone('square', 330, 620, 0.1, 0.08);
        break;
      case 'bigJump':
        this.tone('square', 260, 1040, 0.22, 0.1);
        this.burst(0.2, 0.15, 2200, 0.7, 'bandpass');
        break;
      case 'land':
        this.burst(0.06, 0.18 * strength, 600);
        break;
      case 'boost':
        this.burst(0.18, 0.12, 1500, 2, 'bandpass');
        break;
      case 'gem':
        this.tone('sine', 880, 880, 0.09, 0.2);
        this.tone('sine', 1320, 1320, 0.14, 0.2, 0.07);
        break;
      case 'death':
        this.tone('sawtooth', 300, 60, 0.4, 0.15);
        break;
      case 'checkpoint':
        this.tone('triangle', 520, 520, 0.08, 0.2);
        this.tone('triangle', 780, 780, 0.14, 0.2, 0.08);
        break;
      case 'clear':
        [523, 659, 784, 1046].forEach((f, i) => this.tone('triangle', f, f, 0.22, 0.22, i * 0.1));
        break;
      case 'blocked':
        this.tone('square', 110, 90, 0.07, 0.08);
        break;
      case 'click':
        this.tone('sine', 700, 500, 0.04, 0.1);
        break;
    }
  }
}
