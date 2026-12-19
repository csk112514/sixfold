// Kinematic capsule character. Never parented to the cube: moving supports hand over their
// displacement once per step via the contact point's previous->current transform.
import { Vector3 } from 'three';
import { FACES, PLAYER } from '../config';
import { capsuleVsBox, Contact, makeContact, SpatialHash, StaticBox } from './collision';
import type { Cube } from './cube';
import { CUBE_FACES, FaceKind } from './faces';
import { FACE_NORMALS, matApply } from './orientation';
import type { MovingPlatform } from './platforms';

export interface PlayerInput {
  /** Desired move direction on XZ (length <= 1). */
  moveX: number;
  moveZ: number;
  jumpPressed: boolean;
}

export type GroundRef =
  | { kind: 'static'; box: StaticBox }
  | { kind: 'platform'; platform: MovingPlatform }
  | { kind: 'cube'; face: number };

export type PlayerEvent =
  | { type: 'jump'; face: FaceKind | null }
  | { type: 'land'; speed: number; face: FaceKind | null }
  | { type: 'hazard' }
  | { type: 'unstuck' };

export interface PlayerEnv {
  hash: SpatialHash;
  platforms: readonly MovingPlatform[];
  cube: Cube;
}

const contact = makeContact();
const tmpA = new Vector3();
const tmpB = new Vector3();

interface Best {
  ny: number;
  ref: GroundRef | null;
  nx: number;
  nz: number;
}

export class Player {
  /** Feet position (bottom of the capsule). */
  readonly pos = new Vector3();
  readonly prevPos = new Vector3();
  /** Self-driven horizontal velocity. */
  readonly vs = new Vector3();
  /** External horizontal velocity: wind, launches, inherited platform motion. */
  readonly ve = new Vector3();
  vy = 0;
  grounded = false;
  ground: GroundRef | null = null;
  groundNormal = new Vector3(0, 1, 0);
  facing = 0;
  coyote = 0;
  jumpBuffer = 0;
  /** Velocity of the support under the feet this step (for inheritance). */
  readonly carryVel = new Vector3();
  private carryInherited = false;
  /** Support velocity of the last grounded step; handed over if we stay airborne past coyote time. */
  private readonly lastCarry = new Vector3();
  private pendingInherit = 0;
  /** Last face effect applied (for HUD/tests); applied at most once per step. */
  activeFace: FaceKind | null = null;
  effectApplications = 0;
  readonly events: PlayerEvent[] = [];
  dead = false;
  private best: Best = { ny: -2, ref: null, nx: 0, nz: 0 };
  private hazardHit = false;

  readonly radius = PLAYER.radius;
  readonly height = PLAYER.height;

  spawn(x: number, y: number, z: number): void {
    this.pos.set(x, y, z);
    this.prevPos.copy(this.pos);
    this.vs.set(0, 0, 0);
    this.ve.set(0, 0, 0);
    this.vy = 0;
    this.grounded = false;
    this.ground = null;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.carryVel.set(0, 0, 0);
    this.dead = false;
    this.activeFace = null;
  }

  private currentFace(env: PlayerEnv): FaceKind | null {
    if (!this.grounded || !this.ground || this.ground.kind !== 'cube') return null;
    // A face only works while it actually faces upward enough to stand on.
    const n = this.cubeFaceWorldNormalY(env.cube, this.ground.face);
    const kind = CUBE_FACES[this.ground.face].kind;
    const minY = kind === 'magnet' ? FACES.magnet.groundNormalY : PLAYER.groundNormalY;
    return n > minY ? kind : null;
  }

  private cubeFaceWorldNormalY(cube: Cube, face: number): number {
    const n = FACE_NORMALS[face];
    const R = cube.R;
    return R[3] * n[0] + R[4] * n[1] + R[5] * n[2];
  }

  /** Face arrow in world space, flattened to XZ and normalized (null if not directional). */
  faceArrow(cube: Cube, face: number, out: Vector3): Vector3 | null {
    const a = CUBE_FACES[face].localArrow;
    if (!a) return null;
    const R = cube.R;
    out.set(R[0] * a[0] + R[1] * a[1] + R[2] * a[2], 0, R[6] * a[0] + R[7] * a[1] + R[8] * a[2]);
    const l = out.length();
    if (l < 1e-4) return null;
    return out.multiplyScalar(1 / l);
  }

  step(dt: number, input: PlayerInput, env: PlayerEnv, killY: number): void {
    this.prevPos.copy(this.pos);
    if (this.dead) return;
    const wasGrounded = this.grounded;

    if (input.jumpPressed) this.jumpBuffer = PLAYER.jumpBuffer;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.coyote = wasGrounded ? PLAYER.coyoteTime : Math.max(0, this.coyote - dt);

    const face = this.currentFace(env);
    this.activeFace = face;
    if (face && face !== 'normal') this.effectApplications++;
    const faceIdx = this.ground && this.ground.kind === 'cube' ? this.ground.face : -1;

    // 1) Carry along with the support (exactly once per step).
    this.carryVel.set(0, 0, 0);
    if (wasGrounded && this.ground) {
      const g = this.ground;
      if (g.kind === 'platform') {
        const p = g.platform;
        tmpA.set(p.x - p.prevX, p.top - p.prevTop, p.z - p.prevZ);
      } else if (g.kind === 'cube') {
        tmpB.copy(this.pos);
        env.cube.carryPoint(tmpB, tmpA).sub(tmpB);
      } else tmpA.set(0, 0, 0);
      if (face === 'boost' && faceIdx >= 0 && this.faceArrow(env.cube, faceIdx, tmpB)) {
        tmpA.addScaledVector(tmpB, FACES.boost.beltSpeed * dt);
      }
      if (tmpA.lengthSq() > 0) {
        this.carryVel.copy(tmpA).multiplyScalar(1 / dt);
        this.moveAndCollide(tmpA.x, tmpA.y, tmpA.z, env, false);
      }
      this.carryInherited = false;
      this.lastCarry.copy(this.carryVel);
      this.pendingInherit = 0;
    } else if (this.pendingInherit > 0) {
      // Left a moving support without jumping: hand its momentum over once the coyote window
      // closes (brief edge flickers re-ground first and inherit nothing).
      this.pendingInherit -= dt;
      if (this.pendingInherit <= 0 && !this.carryInherited) {
        this.inheritCarry(this.lastCarry);
        const k = PLAYER.platformVelocityInherit * PLAYER.coyoteTime;
        this.moveAndCollide(this.lastCarry.x * k, 0, this.lastCarry.z * k, env, false);
      }
    }

    // 2) Horizontal control and face effects.
    const accel = !wasGrounded ? PLAYER.airAccel : face === 'ice' ? FACES.ice.accel : PLAYER.groundAccel;
    const tx = input.moveX * PLAYER.moveSpeed;
    const tz = input.moveZ * PLAYER.moveSpeed;
    moveToward2(this.vs, tx, tz, accel * dt);
    if (wasGrounded) {
      if (face === 'wind' && faceIdx >= 0 && this.faceArrow(env.cube, faceIdx, tmpB)) {
        moveToward2(this.ve, tmpB.x * FACES.wind.speed, tmpB.z * FACES.wind.speed, FACES.wind.accel * dt);
      } else {
        const decay = face === 'ice' ? FACES.ice.windDecay : FACES.externalGroundDecay;
        moveToward2(this.ve, 0, 0, decay * dt);
      }
    }
    if (input.moveX !== 0 || input.moveZ !== 0) this.facing = Math.atan2(input.moveX, input.moveZ);

    // 3) Gravity (magnet pulls toward its surface instead).
    if (face === 'magnet' && faceIdx >= 0) {
      const n = matApply(env.cube.R, FACE_NORMALS[faceIdx]);
      this.vy -= FACES.magnet.gravity * n[1] * dt;
      this.vs.x -= FACES.magnet.gravity * n[0] * dt * 0.3;
      this.vs.z -= FACES.magnet.gravity * n[2] * dt * 0.3;
    } else {
      this.vy -= PLAYER.gravity * dt;
    }
    if (this.vy < -PLAYER.maxFallSpeed) this.vy = -PLAYER.maxFallSpeed;

    // 4) Jump (buffer + coyote). Support velocity is inherited exactly once.
    let jumped = false;
    if (this.jumpBuffer > 0 && (wasGrounded || this.coyote > 0)) {
      const jumpFace = face === 'jump';
      this.vy = PLAYER.jumpVelocity * (jumpFace ? FACES.jump.velocityMul : 1);
      if (!this.carryInherited) {
        const src = wasGrounded ? this.carryVel : this.lastCarry;
        this.inheritCarry(src);
        if (src.y > 0) this.vy += src.y * PLAYER.platformVelocityInherit;
      }
      this.pendingInherit = 0;
      if (jumpFace && faceIdx >= 0 && this.faceArrow(env.cube, faceIdx, tmpB)) {
        this.ve.addScaledVector(tmpB, FACES.jump.launchSpeed);
      }
      this.jumpBuffer = 0;
      this.coyote = 0;
      this.grounded = false;
      this.ground = null;
      jumped = true;
      this.events.push({ type: 'jump', face });
    }

    // 5) Integrate with sub-steps and collide.
    const vx = this.vs.x + this.ve.x;
    const vz = this.vs.z + this.ve.z;
    this.best.ny = -2;
    this.best.ref = null;
    this.hazardHit = false;
    this.moveAndCollide(vx * dt, this.vy * dt, vz * dt, env, true);

    let best = this.best.ref ? { ...this.best } : null;

    // Ground snap keeps feet glued when walking down a tilting face or a step.
    if (!best && wasGrounded && !jumped && this.vy <= 0.5) {
      const sx = this.pos.x, sy = this.pos.y, sz = this.pos.z;
      this.best.ny = -2;
      this.best.ref = null;
      this.pos.y -= PLAYER.groundSnap;
      this.resolve(env, true);
      if (this.best.ref) best = { ...this.best };
      else this.pos.set(sx, sy, sz);
    }

    // Magnet: the feet stay within the face rectangle (cannot walk off) until you jump.
    if (wasGrounded && !jumped && face === 'magnet' && faceIdx >= 0) {
      const c = env.cube;
      const R = c.R;
      const dx = this.pos.x - c.pos.x, dy = this.pos.y - c.pos.y, dz = this.pos.z - c.pos.z;
      const l = [R[0] * dx + R[3] * dy + R[6] * dz, R[1] * dx + R[4] * dy + R[7] * dz, R[2] * dx + R[5] * dy + R[8] * dz];
      const n = FACE_NORMALS[faceIdx];
      let clamped = false;
      for (let i = 0; i < 3; i++) {
        if (n[i] !== 0) continue;
        const lim = 0.5 - 0.06;
        if (l[i] > lim) { l[i] = lim; clamped = true; }
        if (l[i] < -lim) { l[i] = -lim; clamped = true; }
      }
      if (clamped || !best) {
        const ni = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
        l[ni] = 0.5 * (n[ni] as number);
        this.pos.set(
          c.pos.x + R[0] * l[0] + R[1] * l[1] + R[2] * l[2],
          c.pos.y + R[3] * l[0] + R[4] * l[1] + R[5] * l[2],
          c.pos.z + R[6] * l[0] + R[7] * l[1] + R[8] * l[2],
        );
        this.resolve(env, false);
        best = { ny: 1, ref: this.ground, nx: 0, nz: 0 };
      }
    }

    const landedNow = !!best && !wasGrounded;
    if (best && best.ref) {
      const minY = best.ref.kind === 'cube' && CUBE_FACES[best.ref.face].kind === 'magnet' ? FACES.magnet.groundNormalY : PLAYER.groundNormalY;
      if (best.ny > minY || best.ref === this.ground) {
        if (landedNow) {
          const lf = best.ref.kind === 'cube' ? CUBE_FACES[best.ref.face].kind : null;
          this.events.push({ type: 'land', speed: -this.vy, face: lf });
        }
        this.grounded = true;
        this.pendingInherit = 0;
        this.ground = best.ref;
        this.groundNormal.set(best.nx, best.ny, best.nz);
        if (this.vy < 0) this.vy = 0;
      } else {
        this.grounded = false;
        this.ground = null;
      }
    } else {
      if (wasGrounded && !jumped && !this.carryInherited) this.pendingInherit = PLAYER.coyoteTime;
      this.grounded = false;
      this.ground = null;
    }

    this.unstick(env);

    if (this.hazardHit) {
      this.events.push({ type: 'hazard' });
      this.dead = true;
    } else if (this.pos.y < killY) {
      this.dead = true;
    }
  }

  /**
   * Hand the support's horizontal velocity over to the external velocity. It tops ve up to the
   * support speed along that direction instead of adding, so repeated hand-overs never stack.
   */
  private inheritCarry(v: Vector3): void {
    this.carryInherited = true;
    const k = PLAYER.platformVelocityInherit;
    const cx = v.x * k, cz = v.z * k;
    const c = Math.hypot(cx, cz);
    if (c < 1e-6) return;
    const ux = cx / c, uz = cz / c;
    const along = this.ve.x * ux + this.ve.z * uz;
    if (along < c) {
      this.ve.x += ux * (c - along);
      this.ve.z += uz * (c - along);
    }
  }

  /** Move by (dx,dy,dz) in sub-steps; each sub-step resolves penetration. */
  private moveAndCollide(dx: number, dy: number, dz: number, env: PlayerEnv, track: boolean): void {
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const n = Math.min(PLAYER.maxSubsteps, Math.max(1, Math.ceil(len / (this.radius * PLAYER.substepFraction))));
    for (let i = 0; i < n; i++) {
      this.pos.x += dx / n;
      this.pos.y += dy / n;
      this.pos.z += dz / n;
      this.resolve(env, track);
    }
  }

  private resolve(env: PlayerEnv, track: boolean): void {
    const r = this.radius;
    for (let it = 0; it < PLAYER.collisionIterations; it++) {
      let hit = false;
      // Moving cube first, static terrain last so terrain always wins.
      if (this.collideCube(env.cube, track)) hit = true;
      for (const p of env.platforms) {
        if (this.collideBox(p.x, p.top - 0.5, p.z, 0.5, 0.5, 0.5, null)) {
          hit = true;
          if (track) this.consider({ kind: 'platform', platform: p });
        }
      }
      const boxes = env.hash.query(
        this.pos.x - r - 0.1, this.pos.y - 0.1, this.pos.z - r - 0.1,
        this.pos.x + r + 0.1, this.pos.y + this.height + 0.1, this.pos.z + r + 0.1,
      );
      for (const b of boxes) {
        if (b.kind === 'goal') continue;
        if (this.collideBox((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2,
          (b.maxX - b.minX) / 2, (b.maxY - b.minY) / 2, (b.maxZ - b.minZ) / 2, null)) {
          hit = true;
          if (b.kind === 'hazard') this.hazardHit = true;
          if (track) this.consider({ kind: 'static', box: b });
        }
      }
      if (!hit) break;
    }
  }

  private collideCube(cube: Cube, track: boolean): boolean {
    const o = cube.obb;
    if (!this.collideBox(o.cx, o.cy, o.cz, 0.5, 0.5, 0.5, o.R)) return false;
    if (track) {
      // Which local face was touched: largest component of the local normal.
      const R = o.R;
      const lx = R[0] * contact.nx + R[3] * contact.ny + R[6] * contact.nz;
      const ly = R[1] * contact.nx + R[4] * contact.ny + R[7] * contact.nz;
      const lz = R[2] * contact.nx + R[5] * contact.ny + R[8] * contact.nz;
      const ax = Math.abs(lx), ay = Math.abs(ly), az = Math.abs(lz);
      let f: number;
      if (ax >= ay && ax >= az) f = lx > 0 ? 0 : 1;
      else if (ay >= az) f = ly > 0 ? 2 : 3;
      else f = lz > 0 ? 4 : 5;
      this.consider({ kind: 'cube', face: f });
    }
    return true;
  }

  private lastContact: Contact = makeContact();

  private collideBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, R: number[] | null): boolean {
    const r = this.radius;
    const p = this.pos;
    if (!capsuleVsBox(p.x, p.y + r, p.z, p.x, p.y + this.height - r, p.z, r, cx, cy, cz, hx, hy, hz, R, contact)) return false;
    if (contact.depth < 1e-5) return false;
    p.x += contact.nx * contact.depth;
    p.y += contact.ny * contact.depth;
    p.z += contact.nz * contact.depth;
    // Remove velocity into the surface.
    const vn = this.vs.x * contact.nx + this.vy * contact.ny + this.vs.z * contact.nz;
    if (vn < 0) {
      this.vs.x -= contact.nx * vn;
      this.vy -= contact.ny * vn;
      this.vs.z -= contact.nz * vn;
    }
    const ven = this.ve.x * contact.nx + this.ve.z * contact.nz;
    if (ven < 0 && Math.abs(contact.ny) < 0.7) {
      this.ve.x -= contact.nx * ven;
      this.ve.z -= contact.nz * ven;
    }
    Object.assign(this.lastContact, contact);
    return true;
  }

  private consider(ref: GroundRef): void {
    const c = this.lastContact;
    if (c.ny > this.best.ny) {
      this.best.ny = c.ny;
      this.best.nx = c.nx;
      this.best.nz = c.nz;
      this.best.ref = ref;
    }
  }

  /** Overlap depth against everything (used to detect a squeeze). */
  penetration(env: PlayerEnv): number {
    const r = this.radius;
    const p = this.pos;
    let worst = 0;
    const test = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, R: number[] | null) => {
      if (capsuleVsBox(p.x, p.y + r, p.z, p.x, p.y + this.height - r, p.z, r, cx, cy, cz, hx, hy, hz, R, contact))
        worst = Math.max(worst, contact.depth);
    };
    const o = env.cube.obb;
    test(o.cx, o.cy, o.cz, 0.5, 0.5, 0.5, o.R);
    for (const pl of env.platforms) test(pl.x, pl.top - 0.5, pl.z, 0.5, 0.5, 0.5, null);
    for (const b of env.hash.query(p.x - 1, p.y - 1, p.z - 1, p.x + 1, p.y + 2, p.z + 1)) {
      if (b.kind === 'goal') continue;
      test((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2, (b.maxX - b.minX) / 2, (b.maxY - b.minY) / 2, (b.maxZ - b.minZ) / 2, null);
    }
    return worst;
  }

  /** If squeezed between the cube and terrain, step to the nearest free spot (small search). */
  private unstick(env: PlayerEnv): void {
    if (this.penetration(env) < 0.06) return;
    const sx = this.pos.x, sy = this.pos.y, sz = this.pos.z;
    let bestD = Infinity, bx = sx, by = sy, bz = sz;
    const steps = [0.15, 0.3, 0.5, 0.75, 1.05];
    const dirs = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0.7, 0.7, 0], [-0.7, 0.7, 0], [0, 0.7, 0.7], [0, 0.7, -0.7]];
    for (const s of steps) {
      for (const d of dirs) {
        this.pos.set(sx + d[0] * s, sy + d[1] * s, sz + d[2] * s);
        if (this.penetration(env) < 0.02 && s < bestD) {
          bestD = s; bx = this.pos.x; by = this.pos.y; bz = this.pos.z;
        }
      }
      if (bestD < Infinity) break;
    }
    this.pos.set(bx, by, bz);
    if (bestD < Infinity) this.events.push({ type: 'unstuck' });
  }
}

function moveToward2(v: Vector3, tx: number, tz: number, maxDelta: number): void {
  const dx = tx - v.x, dz = tz - v.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d <= maxDelta || d < 1e-9) {
    v.x = tx;
    v.z = tz;
  } else {
    v.x += (dx / d) * maxDelta;
    v.z += (dz / d) * maxDelta;
  }
}
