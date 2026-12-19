// 큰 큐브: 칸(row, lane) + 24방향 중 하나가 기준 상태. 구르기는 바닥 모서리를 축으로,
// 돌리기는 수직축으로. 애니메이션 중 자세는 시작 자세에서 매 스텝 해석적으로 계산한다.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { CUBE } from '../config';
import { orientationMatrix, rollAxis, rollState, ROLL_DIRS, RollDir, topFace, yawState } from './orientation';
import { laneX, rowZ } from './track';

export type CubeMode = 'idle' | 'roll' | 'yaw' | 'fall';

const tmpM = new Matrix4();
const tmpV = new Vector3();
const tmpQ = new Quaternion();

export function quatFromState(state: number, out: Quaternion): Quaternion {
  const m = orientationMatrix(state);
  tmpM.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(tmpM);
}

function ease(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

export class RunCube {
  row = 0;
  lane = 0;
  state = 0;
  mode: CubeMode = 'idle';
  /** 진행 중인 구르기 방향 / 돌리기 방향. */
  dir: RollDir = 2;
  yawRight = false;
  t = 0;
  duration = 0;
  fallSpeed = 0;

  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  readonly prevPos = new Vector3();
  readonly prevQuat = new Quaternion();
  private readonly startPos = new Vector3();
  private readonly startQuat = new Quaternion();
  private readonly inv = new Quaternion();

  get size(): number {
    return CUBE.size;
  }

  get busy(): boolean {
    return this.mode !== 'idle';
  }

  get top(): number {
    return topFace(this.state);
  }

  setup(row: number, lane: number, state = 0): void {
    this.row = row;
    this.lane = lane;
    this.state = state;
    this.mode = 'idle';
    this.t = 0;
    this.fallSpeed = 0;
    this.pos.set(laneX(lane), CUBE.size / 2, rowZ(row));
    quatFromState(state, this.quat);
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
  }

  /** 칸 중심 (정지 상태의 큐브 중심). */
  restCenter(out: Vector3): Vector3 {
    return out.set(laneX(this.lane), CUBE.size / 2, rowZ(this.row));
  }

  startRoll(dir: RollDir, duration: number): void {
    this.mode = 'roll';
    this.dir = dir;
    this.t = 0;
    this.duration = duration;
    this.restCenter(this.startPos);
    quatFromState(this.state, this.startQuat);
  }

  startYaw(right: boolean): void {
    this.mode = 'yaw';
    this.yawRight = right;
    this.t = 0;
    this.duration = CUBE.yaw;
    this.restCenter(this.startPos);
    quatFromState(this.state, this.startQuat);
  }

  startFall(): void {
    this.mode = 'fall';
    this.fallSpeed = 0;
  }

  /** 한 스텝 진행. 구르기/돌리기가 끝나면 'roll' / 'yaw'를 돌려준다. */
  step(dt: number): 'roll' | 'yaw' | null {
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    if (this.mode === 'fall') {
      this.fallSpeed += CUBE.fallGravity * dt;
      this.pos.y -= this.fallSpeed * dt;
      return null;
    }
    if (this.mode === 'idle') return null;
    this.t = Math.min(1, this.t + dt / this.duration);
    const k = ease(this.t);
    if (this.mode === 'roll') {
      const d = ROLL_DIRS[this.dir];
      const half = CUBE.size / 2;
      const ax = rollAxis(d);
      tmpQ.setFromAxisAngle(tmpV.set(ax[0], ax[1], ax[2]), (Math.PI / 2) * k);
      // 피벗 = 시작 중심 + d*half - (0, half, 0)
      const px = this.startPos.x + d[0] * half, py = this.startPos.y - half, pz = this.startPos.z + d[2] * half;
      tmpV.set(this.startPos.x - px, this.startPos.y - py, this.startPos.z - pz).applyQuaternion(tmpQ);
      this.pos.set(px + tmpV.x, py + tmpV.y, pz + tmpV.z);
      this.quat.copy(tmpQ).multiply(this.startQuat);
    } else {
      tmpQ.setFromAxisAngle(tmpV.set(0, this.yawRight ? -1 : 1, 0), (Math.PI / 2) * k);
      this.pos.copy(this.startPos);
      this.quat.copy(tmpQ).multiply(this.startQuat);
    }
    if (this.t < 1) return null;
    const done = this.mode;
    if (this.mode === 'roll') {
      const d = ROLL_DIRS[this.dir];
      this.lane += d[0];
      this.row -= d[2];
      this.state = rollState(this.state, this.dir);
    } else {
      this.state = yawState(this.state, this.yawRight);
    }
    this.mode = 'idle';
    this.restCenter(this.pos);
    quatFromState(this.state, this.quat);
    return done;
  }

  /**
   * (x, z) 바로 위에서 아래로 내린 선이 큐브에 처음 닿는 높이. 큐브 밖이면 null.
   * pos/quat를 넘기면 그 자세로 계산한다 (렌더링 보간용).
   */
  surfaceAt(x: number, z: number, pos: Vector3 = this.pos, quat: Quaternion = this.quat): number | null {
    const half = CUBE.size / 2;
    this.inv.copy(quat).invert();
    const o = tmpV.set(x - pos.x, 100, z - pos.z).applyQuaternion(this.inv);
    const ox = o.x, oy = o.y, oz = o.z;
    const d = tmpV.set(0, -1, 0).applyQuaternion(this.inv);
    let tmin = -Infinity, tmax = Infinity;
    const os = [ox, oy, oz], ds = [d.x, d.y, d.z];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(ds[i]) < 1e-9) {
        if (os[i] < -half || os[i] > half) return null;
        continue;
      }
      let t1 = (-half - os[i]) / ds[i];
      let t2 = (half - os[i]) / ds[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
    return pos.y + 100 - tmin;
  }
}
