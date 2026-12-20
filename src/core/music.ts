// 배경음악: Web Audio로 바로 합성하는 16마디 루프 (A 단조, 128 BPM).
// 드럼 + 베이스 + 아르페지오, 뒤 8마디에 멜로디가 더해진다.

const BPM = 128;
const STEP = 60 / BPM / 4; // 16분음표
const LOOP_STEPS = 16 * 16; // 16마디

// 마디별 코드: [베이스 MIDI, 아르페지오 음들]
const CHORDS: [number, number[]][] = [
  [45, [69, 72, 76]], // Am
  [41, [65, 69, 72]], // F
  [48, [67, 72, 76]], // C
  [43, [67, 71, 74]], // G
  [45, [69, 72, 76]], // Am
  [41, [65, 69, 72]], // F
  [43, [67, 71, 74]], // G
  [40, [68, 71, 76]], // E
];

// 멜로디: 마디마다 [MIDI(-1 쉼), 8분음표 길이]
const MELODY: [number, number][][] = [
  [[76, 2], [74, 1], [72, 1], [69, 2], [72, 2]],
  [[72, 1], [74, 1], [76, 2], [77, 2], [76, 2]],
  [[79, 3], [76, 1], [72, 2], [76, 2]],
  [[74, 4], [71, 2], [74, 2]],
  [[76, 2], [74, 1], [72, 1], [69, 2], [72, 1], [74, 1]],
  [[77, 2], [76, 1], [74, 1], [72, 2], [69, 2]],
  [[71, 2], [74, 2], [79, 2], [77, 1], [74, 1]],
  [[76, 6], [-1, 2]],
];

const BASS = [0, 0, 12, 0, 0, 12, 0, 12]; // 8분음표 패턴 (옥타브 점프)
const ARP = [0, 1, 2, 1];

const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class Music {
  // 실시간 예약은 렌더링이 바쁘면 박자가 밀려서, 루프 한 바퀴를 미리 버퍼로 렌더해 반복 재생한다.
  private out: AudioNode;
  private buffer: AudioBuffer | null = null;
  private rendering = false;
  private src: AudioBufferSourceNode | null = null;
  playing = false;

  constructor(private ctx: BaseAudioContext, dest: AudioNode, private noise: AudioBuffer) {
    this.out = dest;
  }

  start(): void {
    if (this.playing) return;
    this.playing = true;
    if (this.buffer) this.play();
    else if (!this.rendering) void this.render();
  }

  stop(): void {
    this.playing = false;
    this.src?.stop();
    this.src = null;
  }

  private play(): void {
    if (!this.buffer || this.src) return;
    const s = this.ctx.createBufferSource();
    s.buffer = this.buffer;
    s.loop = true;
    s.connect(this.out);
    s.start();
    this.src = s;
  }

  private async render(): Promise<void> {
    this.rendering = true;
    try {
      const sr = this.ctx.sampleRate;
      const off = new OfflineAudioContext(2, Math.round(sr * LOOP_STEPS * STEP), sr);
      const g = off.createGain();
      g.gain.value = 0.3;
      g.connect(off.destination);
      const m = new Music(off, g, this.noise);
      for (let s = 0; s < LOOP_STEPS; s++) m.playStep(s, s * STEP);
      this.buffer = await off.startRendering();
      if (this.playing) this.play();
    } catch {
      this.playing = false;
    }
    this.rendering = false;
  }

  /** s번째 16분음표를 t초에 예약 (오프라인 렌더에도 쓴다). */
  playStep(s: number, t: number): void {
    const bar = Math.floor(s / 16) % 16;
    const i = s % 16;
    const [root, arp] = CHORDS[bar % 8];

    // 드럼
    if (i % 4 === 0 || (i === 14 && bar % 2 === 1)) this.kick(t);
    if (i === 4 || i === 12) this.hit(t, 0.12, 0.25, 1800, 'bandpass');
    this.hit(t, 0.03, i % 2 ? 0.05 : 0.08, 7000, 'highpass');

    // 베이스 (8분음표)
    if (i % 2 === 0) this.note('sawtooth', hz(root + BASS[i / 2]), t, STEP * 1.8, 0.16, 700);

    // 아르페지오 (16분음표)
    const a = arp[ARP[i % 4]] + (i >= 8 ? 12 : 0);
    this.note('square', hz(a), t, STEP * 0.8, 0.035, 2400);

    // 멜로디: 뒤 8마디
    if (bar >= 8 && i % 2 === 0) {
      let pos = 0;
      for (const [m, len] of MELODY[bar - 8]) {
        if (pos === i / 2) {
          if (m >= 0) this.note('triangle', hz(m), t, STEP * 2 * len * 0.9, 0.2, 5000);
          break;
        }
        pos += len;
      }
    }
  }

  private note(type: OscillatorType, f: number, t: number, dur: number, gain: number, cut: number): void {
    const c = this.ctx;
    const o = c.createOscillator();
    const lp = c.createBiquadFilter();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = f;
    lp.type = 'lowpass';
    lp.frequency.value = cut;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private kick(t: number): void {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.2);
  }

  private hit(t: number, dur: number, gain: number, freq: number, type: BiquadFilterType): void {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.out);
    s.start(t);
    s.stop(t + dur + 0.02);
  }
}
