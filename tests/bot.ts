// Scripted player that clears a course through the real simulation using only SimInput:
// it plans cube moves with the solver and keeps the character riding on top of the cube
// (jump, roll while airborne, land on the new top), dismounting under ceilings and using the
// launch face to climb walls.
import type { CubeCommand } from '../src/game/cube';
import { CubeSolver, isLaunchReady, SolverState, SolverStep } from '../src/game/solver';
import { ROLL_DIRS } from '../src/game/orientation';
import { NO_INPUT, SimInput, World } from '../src/game/world';
import { DT } from './helpers';

export class BotFailure extends Error {}
class BotDone extends Error {}

export class Bot {
  ticks = 0;
  log: string[] = [];
  private solver: CubeSolver;
  constructor(readonly w: World, private readonly maxTicks = 60 * 60 * 8) {
    this.solver = new CubeSolver(w);
  }

  private step(inp: Partial<SimInput> = {}): void {
    if (this.w.finished) throw new BotDone();
    if (this.ticks++ > this.maxTicks) throw new BotFailure('timeout');
    const deathsBefore = this.w.deaths;
    this.w.step(DT, { ...NO_INPUT, ...inp });
    this.w.events.length = 0;
    if (this.w.deaths !== deathsBefore) throw new BotFailure(`died at x=${this.w.player.pos.x.toFixed(2)} y=${this.w.player.pos.y.toFixed(2)} cube=${this.w.cube.cell} (${this.log.slice(-3).join(' | ')})`);
  }

  private steerTo(tx: number, tz: number, gain = 4): { moveX: number; moveZ: number } {
    const p = this.w.player.pos;
    const pl = this.w.player;
    const ve = pl.ve;
    // desired total velocity proportional to the error, minus external velocity we cannot control
    let bx = 0, bz = 0;
    if (pl.activeFace === 'boost' && pl.ground?.kind === 'cube') {
      const a = pl.faceArrow(this.w.cube, pl.ground.face, p.clone());
      if (a) { bx = a.x * 4.2; bz = a.z * 4.2; }
    }
    let mx = ((tx - p.x) * gain * 1.35 - ve.x - bx) / 5.4, mz = ((tz - p.z) * gain * 1.35 - ve.z - bz) / 5.4;
    if (Math.hypot(tx - p.x, tz - p.z) < 0.03 && Math.hypot(ve.x, ve.z) < 0.05) { mx = 0; mz = 0; }
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    return { moveX: mx, moveZ: mz };
  }

  private until(cond: () => boolean, inp: () => Partial<SimInput>, max = 600, what = 'wait'): void {
    let n = 0;
    while (!cond()) {
      if (n++ > max) throw new BotFailure(`stuck: ${what} (player ${this.w.player.pos.toArray().map((v) => v.toFixed(2))}, cube ${this.w.cube.cell} ${this.w.cube.mode})`);
      this.step(inp());
    }
  }

  private onCube(): boolean {
    const pl = this.w.player;
    return pl.grounded && pl.ground?.kind === 'cube' && Math.abs(pl.pos.y - (this.w.cube.pos.y + 0.5)) < 0.1;
  }

  private cubeState(): SolverState {
    const c = this.w.cube;
    return { x: c.cell[0], y: c.cell[1], z: c.cell[2], s: c.state };
  }

  private hasCeiling(x: number, z: number, y: number): boolean {
    return this.w.staticBoxes.some((b) => b.kind === 'ceiling' && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ && b.minY < y + 2.2 && b.minY > y);
  }

  private floorTop(x: number, z: number): number | null {
    let best: number | null = null;
    for (const b of this.w.staticBoxes)
      if ((b.kind === 'ground') && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) best = best === null ? b.maxY : Math.max(best, b.maxY);
    return best;
  }

  /** Get the character standing centered on top of the idle cube. */
  mount(): void {
    if (this.onCube()) return this.center();
    const c = this.w.cube;
    this.log.push('mount');
    // approach to within ~0.9 of the cube center, then jump and steer onto it
    this.until(() => {
      const p = this.w.player.pos;
      return Math.hypot(p.x - c.pos.x, p.z - c.pos.z) < 1.0 && this.w.player.grounded;
    }, () => this.steerTo(c.pos.x - 0.95 * Math.sign(c.pos.x - this.w.player.pos.x || 1), c.pos.z), 600, 'approach cube');
    this.step({ jumpPressed: true, ...this.steerTo(c.pos.x, c.pos.z) });
    this.until(() => this.onCube(), () => this.steerTo(c.pos.x, c.pos.z), 120, 'land on cube');
    this.center();
  }

  private center(): void {
    const c = this.w.cube;
    let n = 0;
    while (n++ < 150 && Math.hypot(this.w.player.pos.x - c.pos.x, this.w.player.pos.z - c.pos.z) > 0.08) this.step(this.steerTo(c.pos.x, c.pos.z));
    for (let i = 0; i < 4; i++) this.step(this.steerTo(c.pos.x, c.pos.z));
  }

  /** Wait until the roll target is supported (a platform docked there) when the cube needs it. */
  private waitDock(x: number, y: number, z: number): void {
    const c = this.w.cube;
    const isDock = this.w.platforms.some((p) => [p.def.a, p.def.b].some((d) => d[0] === x && d[1] === y && d[2] === z));
    const staticSupport = this.w.supportAt(x, y, z, true);
    const needSupport = isDock || (!staticSupport && c.carrier);
    if (!needSupport) return;
    this.until(() => {
      const s = this.w.supportAt(x, y, z);
      const fresh = !s || !s.platform || s.platform.dockRemaining() > 0.9;
      const car = !c.carrier || (c.carrier.dockIndex() >= 0 && c.carrier.dockRemaining() > 0.9);
      return !!s && fresh && car;
    }, () => this.steerTo(c.pos.x, c.pos.z), 1200, 'platform dock');
  }

  private doCmd(cmd: CubeCommand, ride: boolean): void {
    const c = this.w.cube;
    const moves = c.moves;
    if (ride) this.center();
    if (c.carrier && cmd.type === 'yaw') this.until(() => c.carrier!.dockIndex() >= 0 && c.carrier!.dockRemaining() > 0.9, () => this.steerTo(c.pos.x, c.pos.z), 900, 'carrier dock');
    if (cmd.type === 'yaw') {
      this.log.push(`yaw ${cmd.right ? 'R' : 'L'}`);
      this.step({ cubeCommand: cmd });
      this.until(() => c.moves > moves && c.mode === 'idle', () => (ride ? this.steerTo(c.pos.x, c.pos.z) : {}), 120, 'yaw');
      if (ride) this.center();
      return;
    }
    const d = ROLL_DIRS[cmd.dir];
    const tx = c.cell[0] + d[0], tz = c.cell[2] + d[2];
    this.log.push(`roll ${cmd.dir} -> ${tx},${tz}`);
    this.waitDock(tx, c.cell[1], tz);
    if (!ride) {
      this.step({ cubeCommand: cmd });
      this.until(() => c.moves > moves && c.mode === 'idle', () => ({}), 240, 'roll');
      return;
    }
    this.step({ jumpPressed: true, ...this.steerTo(c.pos.x, c.pos.z) });
    for (let i = 0; i < 3; i++) this.step(this.steerTo(c.pos.x, c.pos.z));
    this.step({ cubeCommand: cmd, ...this.steerTo(tx, tz) });
    this.until(() => c.moves > moves && c.mode === 'idle' && this.w.player.grounded, () => this.steerTo(tx, tz), 240, 'ride roll');
    if (!this.onCube()) { this.log.push('missed landing, remount'); this.mount(); }
    this.center();
  }

  /** Move the character beside the cube's target cell (walk mode). */
  private sideSpot(x: number, z: number, avoidZ: number[]): [number, number] {
    for (const dz of [1, -1, 2, -2]) {
      const sz = z + dz;
      if (sz < 0 || sz > 4 || avoidZ.includes(sz)) continue;
      if (this.floorTop(x, sz) === this.w.cube.cell[1]) return [x, sz];
    }
    return [x - 1, z];
  }

  private execute(steps: SolverStep[], until?: (s: SolverState) => boolean): void {
    const c = this.w.cube;
    for (const st of steps) {
      if (until && until(this.cubeState())) return;
      if (st.kind === 'ride') {
        const p = this.w.platforms[st.platform];
        this.log.push(`ride ${st.platform}`);
        if (!this.hasCeiling(c.cell[0], c.cell[2], c.cell[1])) this.mount();
        this.until(() => p.dockIndex() === st.toDock && c.mode === 'idle', () => (this.onCube() ? this.steerTo(c.pos.x, c.pos.z) : {}), 900, 'ride');
        continue;
      }
      const cmd = st.cmd;
      let tx = c.cell[0], tz = c.cell[2];
      if (cmd.type === 'roll') { tx += ROLL_DIRS[cmd.dir][0]; tz += ROLL_DIRS[cmd.dir][2]; }
      const walk = this.hasCeiling(c.cell[0], c.cell[2], c.cell[1]) || this.hasCeiling(tx, tz, c.cell[1]);
      if (walk) {
        if (this.onCube()) {
          const [sx, sz] = this.sideSpot(c.cell[0], c.cell[2], [c.cell[2], tz]);
          this.log.push('dismount');
          // hop off (a magnet top does not let you walk off its edge)
          this.step({ jumpPressed: true, ...this.steerTo(sx, sz) });
          this.until(() => this.w.player.grounded && this.w.player.ground?.kind !== 'cube' && Math.hypot(this.w.player.pos.x - sx, this.w.player.pos.z - sz) < 0.15,
            () => this.steerTo(sx, sz), 300, 'dismount');
        }
        const [sx, sz] = this.sideSpot(tx, tz, [c.cell[2], tz]);
        this.until(() => Math.hypot(this.w.player.pos.x - sx, this.w.player.pos.z - sz) < 0.2, () => this.steerTo(sx, sz), 300, 'side walk');
        this.doCmd(cmd, false);
      } else {
        this.mount();
        this.doCmd(cmd, true);
      }
    }
  }

  private plan(goal: (s: SolverState) => boolean): SolverStep[] {
    const r = this.solver.search(this.cubeState(), goal);
    if (!r) throw new BotFailure(`no cube path from ${JSON.stringify(this.cubeState())}`);
    return r.steps;
  }

  /** Clear the whole course. Throws BotFailure if something goes wrong. */
  clear(): void {
    try {
      this.clearInner();
    } catch (e) {
      if (!(e instanceof BotDone)) throw e;
    }
  }

  private clearInner(): void {
    const w = this.w;
    for (const m of w.course.modules) {
      if (m.id !== 'wall') continue;
      const take = m.x0 + 3;
      const tunnel = this.tunnelLane(m.x0 + 5);
      // 1) bring the cube to the take-off column with the launch face ready (prefer a non-tunnel lane)
      const ready = (s: SolverState) => s.x === take && s.y === m.height && isLaunchReady(s.s) && s.z !== tunnel;
      this.execute(this.plan(ready));
      this.mount();
      // 2) launch onto the wall
      this.log.push('launch');
      this.step({ jumpPressed: true, moveX: 1 });
      this.until(() => w.player.grounded && w.player.pos.y > m.height + 2.9, () => ({ moveX: w.player.pos.x < m.x0 + 5 ? 1 : 0 }), 120, 'reach wall top');
      // 3) walk across, avoiding the tunnel exit lane, and step down beyond it
      const side = tunnel >= 2 ? tunnel - 2 : tunnel + 2;
      this.until(() => Math.abs(w.player.pos.z - side) < 0.15, () => this.steerTo(m.x0 + 6, side), 300, 'wall lane');
      this.until(() => w.player.grounded && w.player.pos.x > m.x0 + 8.3 && w.player.pos.y < m.height + 0.1, () => this.steerTo(m.x0 + 9, side), 300, 'step down');
      // 4) cube through the tunnel (walk mode: character stays put)
      const through = this.plan((s) => s.x >= m.x0 + 8);
      this.log.push('tunnel');
      for (const st of through) if (st.kind === 'cmd') this.doCmd(st.cmd, false);
    }
    const g = w.course.goal;
    this.execute(this.plan((s) => s.x >= g.x0 + 1 && s.x <= g.x1 && s.y === g.height));
    this.mount();
    this.until(() => w.finished, () => ({}), 120, 'finish');
  }

  private tunnelLane(x: number): number {
    for (let z = 0; z <= 4; z++) if (this.w.staticBoxes.some((b) => b.kind === 'hazard' && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ)) return z;
    return 2;
  }
}
