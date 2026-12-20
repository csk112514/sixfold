// 게임 한 판의 시뮬레이션. 고정 스텝, 시드가 같으면 결과도 같다.
// 큐브는 플레이어가 누를 때만 구른다. 대신 뒤쪽 길이 점점 빨라지며 용암에 가라앉는다.
// 캐릭터 위치는 큐브 중심 기준 (u = 월드 X, v = 월드 Z)과 월드 높이 y로 둔다. 큐브가 굴러도 캐릭터는
// 월드에서 제자리에 남는다 (u, v에서 큐브 이동량을 뺀다). 발밑 높이는 굴러가는 큐브의 실제 표면이다.
// 윗면 위험 요소는 윗면 좌표로 계산한다.
import { Quaternion, Vector3 } from 'three';
import { COLLAPSE, CUBE, FACES, HAZARDS, PLAYER, RENDER, SCORE } from '../config';
import { CUBE_FACES, FaceKind } from './faces';
import { RollDir, toWorld } from './orientation';
import { RunCube } from './runcube';
import { CENTER_LANE, difficulty, mulberry32, Track } from './track';

export type CubeCmd = 'left' | 'right' | 'forward' | 'yawLeft' | 'yawRight';

export interface SimInput {
  moveX: number;
  moveZ: number;
  jumpPressed: boolean;
  /** 점프 버튼을 누르고 있는지 (꼭대기에서 살짝 더 떠 있기). */
  jumpHeld?: boolean;
  cube: CubeCmd | null;
}

export const NO_INPUT: SimInput = { moveX: 0, moveZ: 0, jumpPressed: false, cube: null };

export type DeathCause = 'fell' | 'cube' | 'fireball' | 'flame';

export type SimEvent =
  | { type: 'roll'; dir: RollDir }
  | { type: 'settle'; move: 'roll' | 'yaw'; x: number; y: number; z: number }
  | { type: 'jump'; x: number; y: number; z: number }
  | { type: 'land'; speed: number; x: number; y: number; z: number }
  | { type: 'impact'; x: number; y: number; z: number }
  | { type: 'gem'; x: number; y: number; z: number }
  | { type: 'face'; kind: FaceKind }
  | { type: 'death'; cause: DeathCause; x: number; y: number; z: number }
  | { type: 'gameOver' };

/** 위치는 큐브 중심 기준 상대 좌표지만 큐브가 움직이면 보정해서 월드에 고정된다. */
export interface Fireball { u: number; v: number; t: number; delay: number }
export interface Flame { axis: 0 | 1; sign: 1 | -1; t: number; pos: number }
export interface Gem { u: number; v: number; life: number; age: number }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const HALF = CUBE.size / 2;

/** 세로 중력. 점프 버튼을 누르고 있으면 꼭대기 근처에서만 살짝 약해진다. */
export function gravityAt(vh: number, jumping = false, held = false): number {
  if (!jumping) return PLAYER.baseGravity;
  return held && Math.abs(vh) < PLAYER.hangBand ? PLAYER.gravity * PLAYER.hangMul : PLAYER.gravity;
}

export class Rider {
  u = 0;
  v = 0;
  /** 월드 높이. */
  y: number = CUBE.size;
  /** 발밑 표면 위 높이 (표면이 없으면 정지 윗면 높이 기준). */
  h = 0;
  vu = 0;
  vv = 0;
  vh = 0;
  /** 직접 뛴 점프면 꼭대기에서 떠 있는다. 통통 면의 자동 튀기는 그냥 포물선. */
  hang = false;
  /** 떨어져서 바닥에 닿았다. */
  landed = false;
  grounded = true;
  /** 면에서 떨어져 나가면 월드 좌표로 떨어진다. */
  attached = true;
  readonly world = new Vector3();
  readonly prevWorld = new Vector3();
  readonly fallVel = new Vector3();
  /** 바라보는 방향 (렌더링용, 라디안). */
  facing = Math.PI;
}

export class Runner {
  readonly track: Track;
  readonly cube = new RunCube();
  readonly rider = new Rider();
  readonly fireballs: Fireball[] = [];
  readonly flames: Flame[] = [];
  readonly gems: Gem[] = [];
  readonly events: SimEvent[] = [];

  alive = true;
  over = false;
  cause: DeathCause | null = null;
  time = 0;
  ticks = 0;
  rows = 0;
  gemCount = 0;
  /** 가라앉은 길의 앞 끝 (줄 단위, 소수). 이 값보다 작은 줄은 용암 속. */
  collapse: number = COLLAPSE.startRow;
  /** false면 길이 가라앉지 않고 위험 요소도 없다 (메뉴 배경용). */
  danger = true;
  private pending: { cmd: CubeCmd; life: number } | null = null;
  private deathTimer = 0;
  private fireTimer: number = HAZARDS.fireballGapStart;
  private flameTimer: number = HAZARDS.flameGapStart;
  private gemTimer: number = HAZARDS.gemGap;
  private readonly rng: () => number;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly invQuat = new Quaternion();

  constructor(readonly seed: number) {
    this.track = new Track(seed);
    this.rng = mulberry32(seed * 7919 + 17);
    this.cube.setup(0, CENTER_LANE, 0);
    this.updateRiderWorld();
    this.rider.prevWorld.copy(this.rider.world);
  }

  get score(): number {
    return this.rows * SCORE.perRow + this.gemCount * SCORE.perGem;
  }

  get difficulty(): number {
    return difficulty(this.cube.row);
  }

  /** 윗면 효과에 따른 중력 배율 (중력 면은 세게, 둥실 면은 약하게). */
  gravityMul(): number {
    const k = this.riderKind;
    return k === 'gravity' ? FACES.gravity.mul : k === 'float' ? FACES.float.mul : 1;
  }

  /** 캐릭터가 지금 받는 면 효과: 윗면 범위 안이면 (공중이어도) 윗면 효과. */
  get riderKind(): FaceKind {
    const r = this.rider;
    if (!r.attached || Math.abs(r.u) > HALF || Math.abs(r.v) > HALF) return 'normal';
    return this.topKind;
  }

  get topKind(): FaceKind {
    return CUBE_FACES[this.cube.top].kind;
  }

  /** 지금 윗면 화살표의 월드 방향 (u, v). 방향 없는 면이면 null. */
  arrow(): [number, number] | null {
    const a = CUBE_FACES[this.cube.top].localArrow;
    if (!a) return null;
    const w = toWorld(this.cube.state, a);
    return [w[0], w[2]];
  }

  collapseSpeed(): number {
    return lerp(COLLAPSE.speedStart, COLLAPSE.speedMax, this.difficulty);
  }

  private jumpHeld = false;

  step(dt: number, input: SimInput): void {
    this.jumpHeld = !!input.jumpHeld;
    this.ticks++;
    this.rider.prevWorld.copy(this.rider.world);
    if (this.alive) this.time += dt;

    this.stepCube(dt, input);
    if (this.alive) { this.stepRider(dt, input); this.bounce(); }
    else this.stepDead(dt);
    if (this.alive && this.danger) { this.stepCollapse(dt); this.stepHazards(dt); }
    this.updateRiderWorld();
  }

  // ---------- 큐브 ----------

  private stepCube(dt: number, input: SimInput): void {
    const c = this.cube;
    if (this.alive && input.cube) this.pending = { cmd: input.cube, life: 0.25 };
    if (this.pending) {
      this.pending.life -= dt;
      if (this.pending.life <= 0) this.pending = null;
    }
    if (this.alive && !c.busy && this.pending) {
      const cmd = this.pending.cmd;
      this.pending = null;
      if (cmd === 'left' || cmd === 'right') this.roll(cmd === 'left' ? 1 : 0, CUBE.sideRoll);
      else if (cmd === 'yawLeft' || cmd === 'yawRight') c.startYaw(cmd === 'yawRight');
      else this.roll(2, CUBE.roll);
    }
    const done = c.step(dt);
    // 캐릭터는 월드에서 제자리: 큐브가 움직인 만큼 상대 좌표에서 뺀다.
    // 불덩이 낙하 지점과 보석도 월드에 고정 (불길만 윗면을 따라 움직인다).
    const dx = c.pos.x - c.prevPos.x, dz = c.pos.z - c.prevPos.z;
    if (dx || dz) {
      if (this.rider.attached) { this.rider.u -= dx; this.rider.v -= dz; }
      for (const f of this.fireballs) { f.u -= dx; f.v -= dz; }
      for (const g of this.gems) { g.u -= dx; g.v -= dz; }
    }
    if (done) {
      c.restCenter(this.tmp);
      this.events.push({ type: 'settle', move: done, x: this.tmp.x, y: 0, z: this.tmp.z });
      if (done === 'roll') {
        if (c.dir === 2 && c.row > this.rows) this.rows = c.row;
        this.events.push({ type: 'face', kind: this.topKind });
        if (!this.track.isSolid(c.row, c.lane)) {
          c.startFall();
          this.die('cube');
        }
      }
    }
  }

  /** 뒤쪽 길이 가라앉는다. 큐브가 선 칸이 가라앉으면 끝. */
  private stepCollapse(dt: number): void {
    const c = this.cube;
    this.collapse = Math.max(this.collapse + this.collapseSpeed() * dt, c.row - COLLAPSE.maxLead);
    const forwardRoll = c.mode === 'roll' && c.dir === 2;
    if (!forwardRoll && c.mode !== 'fall' && this.collapse > c.row + COLLAPSE.sinkAt) {
      c.startFall();
      this.die('cube');
    }
  }

  private roll(dir: RollDir, duration: number): void {
    this.cube.startRoll(dir, duration);
    this.events.push({ type: 'roll', dir });
  }

  // ---------- 캐릭터 ----------

  private stepRider(dt: number, input: SimInput): void {
    const r = this.rider;
    if (!r.attached) {
      this.stepDetached(dt);
      return;
    }
    // 면 효과는 공중이어도 윗면 범위 안에 있으면 받는다.
    const kind = this.riderKind;
    const speed = PLAYER.moveSpeed * (kind === 'speed' ? FACES.speed.speedMul : 1);
    let tu = input.moveX * speed;
    let tv = input.moveZ * speed;
    if (input.moveX || input.moveZ) r.facing = Math.atan2(input.moveX, input.moveZ);
    const arrow = this.arrow();
    if (arrow && kind === 'wind') {
      tu += arrow[0] * FACES.wind.speed;
      tv += arrow[1] * FACES.wind.speed;
    }
    let accel = r.grounded ? PLAYER.groundAccel : PLAYER.airAccel;
    if (kind === 'wind') accel = Math.max(accel, FACES.wind.accel);
    const du = tu - r.vu, dv = tv - r.vv;
    const dl = Math.hypot(du, dv);
    const maxDv = accel * dt;
    if (dl <= maxDv) { r.vu = tu; r.vv = tv; } else { r.vu += (du / dl) * maxDv; r.vv += (dv / dl) * maxDv; }

    r.u += r.vu * dt;
    r.v += r.vv * dt;
    const c = this.cube;
    const support = c.surfaceAt(c.pos.x + r.u, c.pos.z + r.v);
    if (r.grounded) {
      // 굴러가는 표면을 따라 붙어 있되, 너무 빨리 꺼지면 공중으로.
      if (support !== null && support >= r.y - PLAYER.groundSnap) r.y = support;
      else r.grounded = false;
    }
    if (!r.grounded) {
      r.vh = Math.max(-PLAYER.maxFallSpeed, r.vh - gravityAt(r.vh, r.hang, this.jumpHeld) * this.gravityMul() * dt);
      r.y += r.vh * dt;
      if (support !== null && r.y <= support) {
        this.events.push({ type: 'land', speed: -r.vh, x: r.world.x, y: r.world.y, z: r.world.z });
        r.y = support;
        r.vh = 0;
        r.grounded = true;
        r.hang = false;
      }
    }
    r.h = r.y - (support ?? c.pos.y + HALF);
    if (support === null && r.y < c.pos.y + HALF - 0.3) this.detach();

  }

  /** 면에 닿으면 저절로 튀어 오른다 (점프 키 없음). 통통 면은 더 높이. */
  private bounce(): void {
    const r = this.rider;
    if (!r.grounded || !r.attached) return;
    r.vh = PLAYER.jumpVelocity * (this.topKind === 'bounce' ? FACES.bounce.jumpMul : 1);
    r.hang = true;
    r.grounded = false;
    r.y += 1e-4;
    this.events.push({ type: 'jump', x: r.world.x, y: r.world.y, z: r.world.z });
  }

  /** 면에서 떨어져 나감: 지금 월드 위치/속도로 자유 낙하. */
  private detach(): void {
    const r = this.rider;
    this.updateRiderWorld();
    r.attached = false;
    r.fallVel.set(r.vu, r.vh, r.vv);
    r.landed = false;
  }

  /** 큐브에서 떨어진 캐릭터: 바닥(길 돌 또는 용암)에 닿는 순간 끝난다. */
  private stepDetached(dt: number): void {
    const r = this.rider;
    if (r.landed) return;
    r.fallVel.y = Math.max(-PLAYER.maxFallSpeed, r.fallVel.y - gravityAt(r.fallVel.y) * dt);
    r.world.addScaledVector(r.fallVel, dt);
    this.collideCubeSides();
    const row = Math.round(-r.world.z / CUBE.size);
    const lane = Math.round(r.world.x / CUBE.size) + CENTER_LANE;
    const onTile = row >= Math.ceil(this.collapse) && this.track.isSolid(row, lane);
    const floor = onTile ? 0 : RENDER.lavaY;
    if (r.world.y <= floor) {
      r.world.y = floor;
      r.fallVel.set(0, 0, 0);
      r.landed = true;
      this.die('fell');
    }
  }

  /** 떨어지는 캐릭터가 큐브 옆면을 뚫고 들어가지 않게 밀어내고, 벽을 타고 미끄러지게 한다. */
  private collideCubeSides(): void {
    const r = this.rider;
    const c = this.cube;
    const R = PLAYER.radius;
    const mid = PLAYER.height / 2;
    // 캐릭터 몸 가운데를 큐브 로컬 좌표로
    this.invQuat.copy(c.quat).invert();
    const p = this.tmp.set(r.world.x, r.world.y + mid, r.world.z).sub(c.pos).applyQuaternion(this.invQuat);
    const ex = HALF + R - Math.abs(p.x), ey = HALF + mid - Math.abs(p.y), ez = HALF + R - Math.abs(p.z);
    if (ex <= 0 || ey <= 0 || ez <= 0) return;
    // 가장 얕게 파묻힌 축으로 밀어낸다
    const n = this.tmp2.set(0, 0, 0);
    if (ex <= ey && ex <= ez) n.x = Math.sign(p.x) || 1;
    else if (ez <= ey) n.z = Math.sign(p.z) || 1;
    else n.y = Math.sign(p.y) || 1;
    const depth = n.x ? ex : n.z ? ez : ey;
    n.applyQuaternion(c.quat);
    r.world.addScaledVector(n, depth);
    const into = r.fallVel.dot(n);
    if (into < 0) r.fallVel.addScaledVector(n, -into);
  }

  private stepDead(dt: number): void {
    if (!this.rider.attached) this.stepDetached(dt);
    this.deathTimer += dt;
    if (!this.over && this.deathTimer >= 1.1) {
      this.over = true;
      this.events.push({ type: 'gameOver' });
    }
  }

  private die(cause: DeathCause): void {
    if (!this.alive) return;
    this.alive = false;
    this.cause = cause;
    this.deathTimer = 0;
    const w = this.rider.world;
    this.events.push({ type: 'death', cause, x: w.x, y: w.y, z: w.z });
  }

  // ---------- 윗면 위험 요소 ----------

  private stepHazards(dt: number): void {
    const r = this.rider;
    const row = this.cube.row;
    const d = this.difficulty;
    const reach = HALF - 0.35;

    if (row >= HAZARDS.fireballFromRow) {
      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = lerp(HAZARDS.fireballGapStart, HAZARDS.fireballGapMin, d) * (0.75 + this.rng() * 0.5);
        // 절반은 캐릭터 근처를 노린다.
        const aim = this.rng() < 0.55;
        const u = aim ? r.u + (this.rng() - 0.5) * 1.2 : (this.rng() * 2 - 1) * reach;
        const v = aim ? r.v + (this.rng() - 0.5) * 1.2 : (this.rng() * 2 - 1) * reach;
        this.fireballs.push({
          u: Math.max(-reach, Math.min(reach, u)),
          v: Math.max(-reach, Math.min(reach, v)),
          t: 0,
          delay: lerp(HAZARDS.fireballDelayStart, HAZARDS.fireballDelayMin, d),
        });
      }
    }
    for (let i = this.fireballs.length - 1; i >= 0; i--) {
      const f = this.fireballs[i];
      f.t += dt;
      if (f.t >= f.delay) {
        this.fireballs.splice(i, 1);
        const w = this.faceToWorld(f.u, f.v, 0, this.tmp);
        this.events.push({ type: 'impact', x: w.x, y: w.y, z: w.z });
        if (r.attached && r.h < 0.8 && Math.hypot(r.u - f.u, r.v - f.v) < HAZARDS.fireballRadius + PLAYER.radius) this.die('fireball');
      }
    }

    if (row >= HAZARDS.flameFromRow) {
      this.flameTimer -= dt;
      if (this.flameTimer <= 0 && this.flames.length === 0) {
        this.flameTimer = lerp(HAZARDS.flameGapStart, HAZARDS.flameGapMin, d) * (0.8 + this.rng() * 0.4);
        const sign = this.rng() < 0.5 ? 1 : -1;
        this.flames.push({ axis: this.rng() < 0.5 ? 0 : 1, sign, t: 0, pos: -sign * (HALF + 0.3) });
      }
    }
    for (let i = this.flames.length - 1; i >= 0; i--) {
      const f = this.flames[i];
      const prev = f.pos;
      f.t += dt;
      if (f.t < HAZARDS.flameWarn) continue;
      f.pos += f.sign * HAZARDS.flameSpeed * dt;
      const c = f.axis === 0 ? r.u : r.v;
      const lo = Math.min(prev, f.pos) - PLAYER.radius - 0.05;
      const hi = Math.max(prev, f.pos) + PLAYER.radius + 0.05;
      if (r.attached && r.h < HAZARDS.flameHeight && c >= lo && c <= hi) this.die('flame');
      if (Math.abs(f.pos) > HALF + 0.4) this.flames.splice(i, 1);
    }

    this.gemTimer -= dt;
    if (this.gemTimer <= 0 && this.gems.length < 2) {
      this.gemTimer = HAZARDS.gemGap * (0.7 + this.rng() * 0.6);
      this.gems.push({ u: (this.rng() * 2 - 1) * reach, v: (this.rng() * 2 - 1) * reach, life: HAZARDS.gemLife, age: 0 });
    }
    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i];
      g.life -= dt;
      g.age += dt;
      if (r.attached && this.alive && r.h < 1.3 && Math.hypot(r.u - g.u, r.v - g.v) < HAZARDS.gemRadius + PLAYER.radius) {
        this.gems.splice(i, 1);
        this.gemCount++;
        const w = this.faceToWorld(g.u, g.v, 0.5, this.tmp);
        this.events.push({ type: 'gem', x: w.x, y: w.y, z: w.z });
      } else if (g.life <= 0 || Math.abs(g.u) > HALF || Math.abs(g.v) > HALF) this.gems.splice(i, 1);
    }
  }

  // ---------- 좌표 ----------

  /** 윗면 좌표 → 월드 좌표 (지금 큐브 자세 기준). */
  faceToWorld(u: number, v: number, h: number, out: Vector3, pos = this.cube.pos, quat = this.cube.quat): Vector3 {
    const x = pos.x + u, z = pos.z + v;
    const s = this.cube.surfaceAt(x, z, pos, quat);
    return out.set(x, (s ?? pos.y + HALF) + h, z);
  }

  private updateRiderWorld(): void {
    const r = this.rider;
    if (!r.attached) return;
    r.world.set(this.cube.pos.x + r.u, r.y, this.cube.pos.z + r.v);
  }

  /** 용암 높이 아래로 내려갔는지 (렌더링에서 가라앉는 연출용). */
  get riderInLava(): boolean {
    return this.rider.world.y < RENDER.lavaY;
  }
}
