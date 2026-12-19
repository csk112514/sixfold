// Kinematic moving platforms (shuttles and elevators). Each platform is a 1x1x1 block whose top
// surface docks flush with the terrain at both ends, pauses there, and travels in between.
import type { AABB } from './collision';

export interface PlatformDef {
  /** Dock A: [cellX, topY, cellZ]. */
  a: [number, number, number];
  /** Dock B: [cellX, topY, cellZ]. */
  b: [number, number, number];
  dwell: number;
  travel: number;
  /** Initial clock offset (s). */
  phase?: number;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export class MovingPlatform implements AABB {
  minX = 0; minY = 0; minZ = 0; maxX = 0; maxY = 0; maxZ = 0;
  /** Top-center of the platform. */
  x = 0; top = 0; z = 0;
  prevX = 0; prevTop = 0; prevZ = 0;
  clock = 0;
  readonly cycle: number;

  constructor(public readonly def: PlatformDef, public readonly id: number) {
    this.cycle = 2 * def.dwell + 2 * def.travel;
    this.reset();
  }

  reset(): void {
    this.clock = this.def.phase ?? 0;
    this.sample(this.clock);
    this.prevX = this.x; this.prevTop = this.top; this.prevZ = this.z;
  }

  /** Position at a clock value, written into x/top/z. */
  private sample(clock: number): void {
    const { a, b, dwell, travel } = this.def;
    let t = clock % this.cycle;
    if (t < 0) t += this.cycle;
    let k: number;
    if (t < dwell) k = 0;
    else if (t < dwell + travel) k = smooth((t - dwell) / travel);
    else if (t < 2 * dwell + travel) k = 1;
    else k = 1 - smooth((t - 2 * dwell - travel) / travel);
    this.x = a[0] + (b[0] - a[0]) * k;
    this.top = a[1] + (b[1] - a[1]) * k;
    this.z = a[2] + (b[2] - a[2]) * k;
    this.updateBox();
  }

  private updateBox(): void {
    this.minX = this.x - 0.5; this.maxX = this.x + 0.5;
    this.minZ = this.z - 0.5; this.maxZ = this.z + 0.5;
    this.minY = this.top - 1; this.maxY = this.top;
  }

  /** Box the platform would occupy after advancing by dt. */
  peek(dt: number, out: AABB): AABB {
    const sx = this.x, st = this.top, sz = this.z;
    this.sample(this.clock + dt);
    out.minX = this.minX; out.maxX = this.maxX; out.minY = this.minY; out.maxY = this.maxY;
    out.minZ = this.minZ; out.maxZ = this.maxZ;
    this.x = sx; this.top = st; this.z = sz;
    this.updateBox();
    return out;
  }

  step(dt: number, blocked: boolean): void {
    this.prevX = this.x; this.prevTop = this.top; this.prevZ = this.z;
    if (!blocked) this.clock += dt;
    this.sample(this.clock);
  }

  /** 0 = dock A, 1 = dock B, -1 = travelling. */
  dockIndex(): number {
    const { dwell, travel } = this.def;
    const t = ((this.clock % this.cycle) + this.cycle) % this.cycle;
    if (t < dwell) return 0;
    if (t >= dwell + travel && t < 2 * dwell + travel) return 1;
    return -1;
  }

  /** Seconds until the platform leaves its current dock (0 when travelling). */
  dockRemaining(): number {
    const { dwell, travel } = this.def;
    const t = ((this.clock % this.cycle) + this.cycle) % this.cycle;
    if (t < dwell) return dwell - t;
    if (t >= dwell + travel && t < 2 * dwell + travel) return 2 * dwell + travel - t;
    return 0;
  }

  get moving(): boolean {
    return this.x !== this.prevX || this.top !== this.prevTop || this.z !== this.prevZ;
  }
}
