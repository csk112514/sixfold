// Fixed-timestep simulation with interpolated rendering. Reusable across games.
export interface LoopOptions {
  hz: number;
  maxFrameDelta: number;
  maxStepsPerFrame: number;
  step(dt: number): void;
  render(alpha: number, frameDt: number): void;
}

export class FixedLoop {
  readonly dt: number;
  private acc = 0;
  private last = -1;
  private raf = 0;
  running = false;
  /** Steps dropped because a frame needed more than maxStepsPerFrame. */
  droppedSteps = 0;

  constructor(private readonly o: LoopOptions) {
    this.dt = 1 / o.hz;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = -1;
    const frame = (t: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(frame);
      this.tick(t / 1000);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Advance by real time `now` (seconds). Exposed for tests. */
  tick(now: number): void {
    if (this.last < 0) this.last = now;
    let frameDt = now - this.last;
    this.last = now;
    if (frameDt > this.o.maxFrameDelta) frameDt = this.o.maxFrameDelta;
    if (frameDt < 0) frameDt = 0;
    this.acc += frameDt;
    let steps = 0;
    while (this.acc >= this.dt) {
      if (steps >= this.o.maxStepsPerFrame) {
        this.droppedSteps += Math.floor(this.acc / this.dt);
        this.acc = 0;
        break;
      }
      this.o.step(this.dt);
      this.acc -= this.dt;
      steps++;
    }
    this.o.render(this.acc / this.dt, frameDt);
  }

  /** Forget accumulated time (after a pause) so the game does not fast-forward. */
  resetClock(): void {
    this.last = -1;
    this.acc = 0;
  }
}
