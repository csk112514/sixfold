// Simulation root: owns the course collision data, platforms, cube and player, and runs one
// fixed step at a time. No rendering or DOM access here so it runs headless in tests.
import { GAME } from '../config';
import { AABB, aabbOverlap, OBB, obbBounds, obbOverlapsAabb, SpatialHash, StaticBox } from './collision';
import { Cube, CubeCommand, CubeEnv, Support } from './cube';
import type { CourseData } from './course';
import { CUBE_FACES, FaceKind } from './faces';
import { MovingPlatform } from './platforms';
import { Player } from './player';

export interface SimInput {
  moveX: number;
  moveZ: number;
  jumpPressed: boolean;
  /** Freshly pressed cube command (edge). */
  cubeCommand: CubeCommand | null;
  /** Command for a key that is still held (auto-repeat when idle). */
  cubeHeld: CubeCommand | null;
  restart: boolean;
}

export const NO_INPUT: SimInput = { moveX: 0, moveZ: 0, jumpPressed: false, cubeCommand: null, cubeHeld: null, restart: false };

export type SimEvent =
  | { type: 'cubeSettle'; move: 'roll' | 'yaw'; x: number; y: number; z: number }
  | { type: 'cubeLand'; speed: number; x: number; y: number; z: number }
  | { type: 'cubeBlocked' }
  | { type: 'jump'; face: FaceKind | null; x: number; y: number; z: number }
  | { type: 'land'; face: FaceKind | null; speed: number; x: number; y: number; z: number }
  | { type: 'gem'; index: number; x: number; y: number; z: number }
  | { type: 'checkpoint'; index: number }
  | { type: 'death'; cause: 'fall' | 'hazard' | 'cube' }
  | { type: 'respawn' }
  | { type: 'clear'; time: number; gems: number }
  | { type: 'timerStart' }
  | { type: 'topChanged'; face: number };

interface Saved {
  cube: [number, number, number];
  cubeState: number;
  player: [number, number, number];
}

export class World implements CubeEnv {
  readonly hash: SpatialHash;
  readonly staticBoxes: StaticBox[];
  readonly platforms: MovingPlatform[];
  readonly cube = new Cube();
  readonly player = new Player();
  readonly events: SimEvent[] = [];
  readonly gemsTaken: boolean[];
  elapsed = 0;
  timerRunning = false;
  finished = false;
  checkpoint = -1;
  respawnTimer = 0;
  deaths = 0;
  restarts = 0;
  ticks = 0;
  private saved: Saved;
  private lastTop = -1;
  private readonly tmpBox: AABB = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  private readonly tmpBox2: AABB = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };

  constructor(readonly course: CourseData) {
    this.staticBoxes = course.boxes.map((b, i) => ({
      id: i, kind: b.kind, chunk: b.chunk,
      minX: b.min[0], minY: b.min[1], minZ: b.min[2], maxX: b.max[0], maxY: b.max[1], maxZ: b.max[2],
    }));
    this.hash = new SpatialHash(this.staticBoxes);
    this.platforms = course.platforms.map((p, i) => new MovingPlatform(p, i));
    this.gemsTaken = course.gems.map(() => false);
    this.saved = { cube: [...course.start.cube], cubeState: course.start.cubeState, player: [...course.start.player] };
    this.resetAll();
  }

  get killY(): number {
    return this.course.killY ?? GAME.killY;
  }

  get gems(): number {
    return this.gemsTaken.filter(Boolean).length;
  }

  /** Full restart of the course (timer, gems, checkpoints, platforms). */
  resetAll(): void {
    this.elapsed = 0;
    this.timerRunning = false;
    this.finished = false;
    this.checkpoint = -1;
    this.respawnTimer = 0;
    this.deaths = 0;
    this.restarts = 0;
    this.gemsTaken.fill(false);
    for (const p of this.platforms) p.reset();
    const s = this.course.start;
    this.saved = { cube: [...s.cube], cubeState: s.cubeState, player: [...s.player] };
    this.respawn();
  }

  /** Put cube and player back at the last checkpoint. */
  respawn(): void {
    this.respawnTimer = 0;
    this.cube.place(this.saved.cube, this.saved.cubeState, this);
    const [x, y, z] = this.saved.player;
    this.player.spawn(x, y + 0.02, z);
    this.lastTop = -1;
    this.events.push({ type: 'respawn' });
  }

  // ---- CubeEnv -------------------------------------------------------------------------------
  boxBlocked(o: OBB, ignore: MovingPlatform | null, staticOnly = false): boolean {
    const bb = obbBounds(o, this.tmpBox);
    const list = this.hash.query(bb.minX, bb.minY, bb.minZ, bb.maxX, bb.maxY, bb.maxZ);
    for (const b of list) {
      if (b.kind === 'goal') continue;
      if (aabbOverlap(bb, b) && obbOverlapsAabb(o, b)) return true;
    }
    if (staticOnly) return false;
    for (const p of this.platforms) {
      if (p === ignore) continue;
      if (aabbOverlap(bb, p) && obbOverlapsAabb(o, p)) return true;
    }
    return false;
  }

  supportAt(x: number, y: number, z: number, staticOnly = false): Support | null {
    const eps = 0.02;
    for (const b of this.hash.query(x - 0.1, y - 0.5, z - 0.1, x + 0.1, y + 0.1, z + 0.1)) {
      if (b.kind === 'goal') continue;
      if (Math.abs(b.maxY - y) < eps && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return { top: b.maxY, platform: null };
    }
    if (staticOnly) return null;
    for (const p of this.platforms) {
      if (Math.abs(p.top - y) < eps && x > p.minX && x < p.maxX && z > p.minZ && z < p.maxZ) return { top: p.top, platform: p };
    }
    return null;
  }

  landingBetween(x: number, z: number, yHigh: number, yLow: number, staticOnly = false): Support | null {
    let best: Support | null = null;
    for (const b of this.hash.query(x - 0.1, yLow - 0.1, z - 0.1, x + 0.1, yHigh + 0.1, z + 0.1)) {
      if (b.kind === 'goal') continue;
      if (b.maxY <= yHigh && b.maxY >= yLow && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) {
        if (!best || b.maxY > best.top) best = { top: b.maxY, platform: null };
      }
    }
    if (staticOnly) return best;
    for (const p of this.platforms) {
      if (p.top <= yHigh && p.top >= yLow && x > p.minX && x < p.maxX && z > p.minZ && z < p.maxZ) {
        if (!best || p.top > best.top) best = { top: p.top, platform: p };
      }
    }
    return best;
  }

  // ---- Step ----------------------------------------------------------------------------------
  step(dt: number, input: SimInput): void {
    this.ticks++;
    if (this.finished) {
      for (const p of this.platforms) p.step(dt, false);
      this.player.prevPos.copy(this.player.pos);
      this.cube.prevPos.copy(this.cube.pos);
      this.cube.prevQuat.copy(this.cube.quat);
      return;
    }
    if (input.restart && this.respawnTimer <= 0) {
      this.restarts++;
      this.respawn();
      return;
    }
    if (!this.timerRunning && (input.moveX !== 0 || input.moveZ !== 0 || input.jumpPressed || input.cubeCommand)) {
      this.timerRunning = true;
      this.events.push({ type: 'timerStart' });
    }
    if (this.timerRunning) this.elapsed += dt;

    // Platforms wait instead of moving into the cube.
    const cube = this.cube;
    const cubeBox = obbBounds(cube.obb, this.tmpBox2);
    for (const p of this.platforms) {
      let blocked = false;
      if (cube.carrier !== p) {
        const next = p.peek(dt, this.tmpBox);
        blocked = aabbOverlap(next, cubeBox, 0.01);
      }
      p.step(dt, blocked);
    }

    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      this.player.prevPos.copy(this.player.pos);
      this.cube.prevPos.copy(this.cube.pos);
      this.cube.prevQuat.copy(this.cube.quat);
      if (this.respawnTimer <= 0) this.respawn();
      return;
    }

    if (input.cubeCommand) cube.command(input.cubeCommand);
    cube.step(dt, this, input.cubeHeld, this.killY);
    let lost = false;
    for (const e of cube.events) {
      const { x, y, z } = cube.pos;
      if (e.type === 'settle') this.events.push({ type: 'cubeSettle', move: e.move, x, y, z });
      else if (e.type === 'land') this.events.push({ type: 'cubeLand', speed: e.speed, x, y, z });
      else if (e.type === 'blocked') this.events.push({ type: 'cubeBlocked' });
      else if (e.type === 'lost') lost = true;
    }
    cube.events.length = 0;
    if (cube.top !== this.lastTop && cube.mode === 'idle') {
      this.lastTop = cube.top;
      this.events.push({ type: 'topChanged', face: cube.top });
    }

    const pl = this.player;
    pl.step(dt, input, { hash: this.hash, platforms: this.platforms, cube }, this.killY);
    let hazard = false;
    for (const e of pl.events) {
      const { x, y, z } = pl.pos;
      if (e.type === 'jump') this.events.push({ type: 'jump', face: e.face, x, y, z });
      else if (e.type === 'land') this.events.push({ type: 'land', face: e.face, speed: e.speed, x, y, z });
      else if (e.type === 'hazard') hazard = true;
    }
    pl.events.length = 0;

    if (lost || pl.dead) {
      this.die(lost ? 'cube' : hazard ? 'hazard' : 'fall');
      return;
    }

    // Gems.
    const cx = pl.pos.x, cy = pl.pos.y + pl.height / 2, cz = pl.pos.z;
    this.course.gems.forEach((g, i) => {
      if (this.gemsTaken[i]) return;
      const dx = g[0] - cx, dy = g[1] - cy, dz = g[2] - cz;
      if (dx * dx + dy * dy + dz * dz < 0.55 * 0.55) {
        this.gemsTaken[i] = true;
        this.events.push({ type: 'gem', index: i, x: g[0], y: g[1], z: g[2] });
      }
    });

    // Checkpoints: both cube (settled on solid ground in the gate column) and player must arrive.
    const cps = this.course.checkpoints;
    for (let i = this.checkpoint + 1; i < cps.length; i++) {
      const cp = cps[i];
      if (cube.mode === 'idle' && !cube.carrier && cube.cell[0] === cp.x && pl.grounded && pl.pos.x >= cp.x - 1.6) {
        this.checkpoint = i;
        this.saved = {
          cube: [cube.cell[0], cube.cell[1], cube.cell[2]],
          cubeState: cube.state,
          player: [cube.cell[0] - 1, cube.cell[1], cube.cell[2]],
        };
        this.events.push({ type: 'checkpoint', index: i });
        break;
      }
    }

    // Goal.
    const g = this.course.goal;
    if (
      cube.mode === 'idle' && cube.cell[0] >= g.x0 && cube.cell[0] <= g.x1 &&
      pl.grounded && pl.pos.x >= g.x0 - 0.5 && pl.pos.x <= g.x1 + 0.5
    ) {
      this.finished = true;
      this.timerRunning = false;
      this.events.push({ type: 'clear', time: this.elapsed, gems: this.gems });
    }
  }

  private die(cause: 'fall' | 'hazard' | 'cube'): void {
    this.deaths++;
    this.respawnTimer = GAME.respawnDelay;
    this.events.push({ type: 'death', cause });
  }

  /** Current top face kind (for HUD). */
  topKind(): FaceKind {
    return CUBE_FACES[this.cube.top].kind;
  }

  currentModule(): number {
    const x = this.player.pos.x;
    const m = this.course.modules;
    for (let i = 0; i < m.length; i++) if (x < m[i].x1 + 0.5) return i;
    return m.length - 1;
  }
}
