// Cube controller: discrete grid cell + one of 24 orientation states is the source of truth.
// Rolls pivot about the bottom edge, yaws about the vertical axis through the center.
// The animated pose is derived analytically from the start pose each step (no accumulation).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { CUBE } from '../config';
import { makeOBB, OBB } from './collision';
import type { MovingPlatform } from './platforms';
import {
  orientationMatrix,
  rollAxis,
  rollState,
  ROLL_DIRS,
  RollDir,
  topFace,
  yawState,
} from './orientation';

export type CubeCommand = { type: 'roll'; dir: RollDir } | { type: 'yaw'; right: boolean };
export type CubeMode = 'idle' | 'roll' | 'yaw' | 'fall';

export interface Support {
  top: number;
  platform: MovingPlatform | null;
}

export interface CubeEnv {
  /** True if the (shrunk) box overlaps solid terrain or a platform other than `ignore`. */
  boxBlocked(o: OBB, ignore: MovingPlatform | null): boolean;
  /** Surface directly under (x, z) whose top is within eps of y. */
  supportAt(x: number, y: number, z: number): Support | null;
  /** Highest surface under (x, z) with top in [yLow, yHigh]. */
  landingBetween(x: number, z: number, yHigh: number, yLow: number): Support | null;
}

export type CubeEvent =
  | { type: 'settle'; move: 'roll' | 'yaw' }
  | { type: 'land'; speed: number }
  | { type: 'blocked' }
  | { type: 'fallStart' }
  | { type: 'lost' };

const tmpV = new Vector3();
const tmpQ = new Quaternion();
const tmpM = new Matrix4();

export function quatFromState(state: number, out: Quaternion): Quaternion {
  const m = orientationMatrix(state);
  tmpM.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(tmpM);
}

export function rowMajorFromQuat(q: Quaternion, out: number[]): number[] {
  tmpM.makeRotationFromQuaternion(q);
  const te = tmpM.elements; // column-major
  out[0] = te[0]; out[1] = te[4]; out[2] = te[8];
  out[3] = te[1]; out[4] = te[5]; out[5] = te[9];
  out[6] = te[2]; out[7] = te[6]; out[8] = te[10];
  return out;
}

function ease(t: number): number {
  // Smooth start, firm finish: reads as a heavy tumble.
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

export class Cube {
  /** Grid cell: x/z = column center, y = bottom height. */
  cell: [number, number, number] = [0, 0, 0];
  state = 0;
  mode: CubeMode = 'idle';
  rollDuration: number = CUBE.rollDuration;
  yawDuration: number = CUBE.yawDuration;

  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  readonly prevPos = new Vector3();
  readonly prevQuat = new Quaternion();
  /** Current rotation as a row-major float matrix (matches quat). */
  readonly R: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  readonly obb: OBB = makeOBB();

  buffer: CubeCommand | null = null;
  carrier: MovingPlatform | null = null;
  private carryOffset: [number, number, number] = [0, 0, 0];

  private t = 0;
  private dur = 0;
  private readonly axis = new Vector3();
  private readonly pivot = new Vector3();
  private readonly startPos = new Vector3();
  private readonly startQuat = new Quaternion();
  private targetCell: [number, number, number] = [0, 0, 0];
  private targetState = 0;
  private fallVel = 0;
  private lastMove: 'roll' | 'yaw' = 'roll';
  /** Number of moves performed (stats / tests). */
  moves = 0;
  readonly events: CubeEvent[] = [];
  private readonly sweep: OBB = makeOBB();

  place(cell: [number, number, number], state: number, env: CubeEnv | null): void {
    this.cell = [cell[0], cell[1], cell[2]];
    this.state = state;
    this.mode = 'idle';
    this.buffer = null;
    this.carrier = null;
    this.fallVel = 0;
    this.snapPose();
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    if (env) this.refreshSupport(env);
  }

  get top(): number {
    return topFace(this.state);
  }

  get busy(): boolean {
    return this.mode !== 'idle';
  }

  /** Queue a command. Only one command is kept; newer input replaces the pending one. */
  command(cmd: CubeCommand): void {
    this.buffer = cmd;
  }

  private snapPose(): void {
    this.pos.set(this.cell[0], this.cell[1] + 0.5, this.cell[2]);
    quatFromState(this.state, this.quat);
    const m = orientationMatrix(this.state);
    for (let i = 0; i < 9; i++) this.R[i] = m[i];
    this.syncObb();
  }

  private syncObb(): void {
    this.obb.cx = this.pos.x;
    this.obb.cy = this.pos.y;
    this.obb.cz = this.pos.z;
    for (let i = 0; i < 9; i++) this.obb.R[i] = this.R[i];
  }

  private canStart(): boolean {
    if (this.mode !== 'idle') return false;
    if (this.carrier) {
      if (this.carrier.dockIndex() < 0) return false;
      if (this.carrier.dockRemaining() < Math.max(this.rollDuration, this.yawDuration) + 0.05) return false;
    }
    return true;
  }

  /** Pose at angle fraction k of the given motion, written into the sweep OBB. */
  private posePath(k: number, out: OBB): void {
    const ang = (Math.PI / 2) * k;
    tmpQ.setFromAxisAngle(this.axis, ang);
    tmpV.copy(this.startPos).sub(this.pivot).applyQuaternion(tmpQ).add(this.pivot);
    out.cx = tmpV.x;
    out.cy = tmpV.y;
    out.cz = tmpV.z;
    tmpQ.multiply(this.startQuat);
    rowMajorFromQuat(tmpQ, out.R);
  }

  private pathClear(env: CubeEnv): boolean {
    const s = this.sweep;
    s.hx = s.hy = s.hz = 0.5 - CUBE.sweepShrink;
    const n = CUBE.sweepSamples;
    for (let i = 1; i <= n; i++) {
      this.posePath(i / n, s);
      if (env.boxBlocked(s, this.carrier)) return false;
    }
    return true;
  }

  /** Set up the analytic motion for a command from the current settled pose. */
  private setup(cmd: CubeCommand): void {
    this.startPos.copy(this.pos);
    this.startQuat.copy(this.quat);
    if (cmd.type === 'roll') {
      const d = ROLL_DIRS[cmd.dir];
      const ax = rollAxis(d);
      this.axis.set(ax[0], ax[1], ax[2]);
      this.pivot.set(this.pos.x + d[0] * 0.5, this.pos.y - 0.5, this.pos.z + d[2] * 0.5);
      this.targetCell = [this.cell[0] + d[0], this.cell[1], this.cell[2] + d[2]];
      this.targetState = rollState(this.state, cmd.dir);
      this.dur = this.rollDuration;
    } else {
      this.axis.set(0, cmd.right ? -1 : 1, 0);
      this.pivot.copy(this.pos);
      this.targetCell = [this.cell[0], this.cell[1], this.cell[2]];
      this.targetState = yawState(this.state, cmd.right);
      this.dur = this.yawDuration;
    }
  }

  /** Orientation the last set-up/started motion ends in. */
  get plannedState(): number {
    return this.targetState;
  }

  /** Would this command's swept path be free right now? (No state change; used by solvers.) */
  probe(cmd: CubeCommand, env: CubeEnv): boolean {
    this.setup(cmd);
    return this.pathClear(env);
  }

  /** Try to start a command now. Returns false if it was rejected by collision. */
  private tryStart(cmd: CubeCommand, env: CubeEnv): boolean {
    this.setup(cmd);
    if (!this.pathClear(env)) {
      this.events.push({ type: 'blocked' });
      return false;
    }
    this.mode = cmd.type;
    this.lastMove = cmd.type;
    this.t = 0;
    return true;
  }

  step(dt: number, env: CubeEnv, held: CubeCommand | null, killY: number): void {
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);

    if (this.mode === 'idle') {
      if (this.carrier) {
        const p = this.carrier;
        this.pos.set(p.x + this.carryOffset[0], p.top + this.carryOffset[1] + 0.5, p.z + this.carryOffset[2]);
        this.obb.cx = this.pos.x; this.obb.cy = this.pos.y; this.obb.cz = this.pos.z;
        if (p.dockIndex() >= 0) {
          const nc: [number, number, number] = [Math.round(this.pos.x), Math.round(this.pos.y - 0.5), Math.round(this.pos.z)];
          if (nc[0] !== this.cell[0] || nc[1] !== this.cell[1] || nc[2] !== this.cell[2]) {
            this.cell = nc;
            this.snapPose();
          }
        }
      } else if (!env.supportAt(this.cell[0], this.cell[1], this.cell[2])) {
        this.startFall();
      }
      if (this.mode === 'idle' && this.canStart()) {
        const cmd = this.buffer ?? held;
        if (cmd) {
          this.buffer = null;
          this.tryStart(cmd, env);
        }
      }
    }

    if (this.mode === 'roll' || this.mode === 'yaw') {
      this.t += dt;
      const k = Math.min(1, this.t / this.dur);
      if (k >= 1) {
        this.cell = this.targetCell;
        this.state = this.targetState;
        this.mode = 'idle';
        this.moves++;
        this.snapPose();
        this.events.push({ type: 'settle', move: this.lastMove });
        this.refreshSupport(env);
        // Chain the buffered (or held) command without an idle frame.
        if (this.mode === 'idle' && this.canStart()) {
          const cmd = this.buffer ?? held;
          if (cmd) {
            this.buffer = null;
            this.tryStart(cmd, env);
          }
        }
      } else {
        const ang = (Math.PI / 2) * ease(k);
        tmpQ.setFromAxisAngle(this.axis, ang);
        this.pos.copy(this.startPos).sub(this.pivot).applyQuaternion(tmpQ).add(this.pivot);
        this.quat.copy(tmpQ).multiply(this.startQuat);
        rowMajorFromQuat(this.quat, this.R);
        this.syncObb();
      }
    } else if (this.mode === 'fall') {
      this.fallVel = Math.min(CUBE.maxFallSpeed, this.fallVel + CUBE.fallGravity * dt);
      const oldBottom = this.pos.y - 0.5;
      const newBottom = oldBottom - this.fallVel * dt;
      const land = env.landingBetween(this.pos.x, this.pos.z, oldBottom + 1e-4, newBottom);
      if (land) {
        const speed = this.fallVel;
        this.fallVel = 0;
        this.mode = 'idle';
        if (land.platform) {
          this.carrier = land.platform;
          this.carryOffset = [this.pos.x - land.platform.x, 0, this.pos.z - land.platform.z];
          this.cell = [Math.round(this.pos.x), Math.round(land.top), Math.round(this.pos.z)];
          this.pos.y = land.top + 0.5;
        } else {
          this.cell = [Math.round(this.pos.x), Math.round(land.top), Math.round(this.pos.z)];
          this.snapPose();
        }
        this.syncObb();
        this.events.push({ type: 'land', speed });
      } else {
        this.pos.y = newBottom + 0.5;
        this.obb.cy = this.pos.y;
        if (newBottom < killY) {
          this.events.push({ type: 'lost' });
          this.mode = 'idle';
          this.fallVel = 0;
        }
      }
    }
  }

  private startFall(): void {
    this.mode = 'fall';
    this.fallVel = 0;
    this.carrier = null;
    this.buffer = null;
    this.events.push({ type: 'fallStart' });
  }

  private refreshSupport(env: CubeEnv): void {
    const s = env.supportAt(this.cell[0], this.cell[1], this.cell[2]);
    if (!s) {
      this.startFall();
      return;
    }
    this.carrier = s.platform;
    if (s.platform) this.carryOffset = [this.cell[0] - s.platform.x, this.cell[1] - s.platform.top, this.cell[2] - s.platform.z];
  }

  /** Transform a world point from the previous pose to the current pose (for riders). */
  carryPoint(p: Vector3, out: Vector3): Vector3 {
    tmpQ.copy(this.prevQuat).invert();
    out.copy(p).sub(this.prevPos).applyQuaternion(tmpQ).applyQuaternion(this.quat).add(this.pos);
    return out;
  }
}
