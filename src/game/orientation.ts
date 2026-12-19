// Discrete cube orientation: one of the 24 proper rotations of a cube, stored as an integer
// 3x3 matrix (row-major, entries in {-1,0,1}). Transitions are precomputed into tables so a
// settled cube never accumulates floating point error. Quaternions are only derived for display.

export type Vec3i = readonly [number, number, number];
export type Mat3i = readonly number[];

/** Local face normals, in the same order as THREE.BoxGeometry material groups. */
export const FACE_NORMALS: readonly Vec3i[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Cardinal roll directions on the XZ plane. */
export type RollDir = 0 | 1 | 2 | 3;
export const ROLL_DIRS: readonly Vec3i[] = [
  [1, 0, 0], // 0: +X (screen right)
  [-1, 0, 0], // 1: -X (screen left)
  [0, 0, -1], // 2: -Z (screen up / away)
  [0, 0, 1], // 3: +Z (screen down / toward camera)
];
export const OPPOSITE_DIR: readonly RollDir[] = [1, 0, 3, 2];

export const IDENTITY: Mat3i = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function matMul(a: Mat3i, b: Mat3i): number[] {
  const r = new Array<number>(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j];
      r[i * 3 + j] = s;
    }
  return r;
}

export function matApply(m: Mat3i, v: Vec3i): [number, number, number] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function matTransposeApply(m: Mat3i, v: Vec3i): [number, number, number] {
  return [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ];
}

/** +90 degree rotation about an integer unit axis: R v = a(a.v) + a x v. */
export function axisRot90(a: Vec3i): number[] {
  const [x, y, z] = a;
  return [x * x, x * y - z, x * z + y, y * x + z, y * y, y * z - x, z * x - y, z * y + x, z * z];
}

/** Roll toward d pivots on the bottom edge in that direction: axis = up x d, angle +90. */
export function rollAxis(d: Vec3i): [number, number, number] {
  return [d[2], 0, -d[0]];
}

export const YAW_LEFT: Vec3i = [0, 1, 0]; // counter-clockwise seen from above
export const YAW_RIGHT: Vec3i = [0, -1, 0];

function key(m: Mat3i): string {
  return m.join(',');
}

export function sameVec(a: Vec3i, b: Vec3i): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

interface Tables {
  mats: Mat3i[];
  roll: number[][]; // [state][dir] -> state
  yaw: number[][]; // [state][0 left / 1 right] -> state
}

function build(): Tables {
  const mats: Mat3i[] = [IDENTITY];
  const index = new Map<string, number>([[key(IDENTITY), 0]]);
  const gens = [...ROLL_DIRS.map((d) => axisRot90(rollAxis(d))), axisRot90(YAW_LEFT), axisRot90(YAW_RIGHT)];
  for (let i = 0; i < mats.length; i++) {
    for (const g of gens) {
      const m = matMul(g, mats[i]);
      const k = key(m);
      if (!index.has(k)) {
        index.set(k, mats.length);
        mats.push(m);
      }
    }
  }
  const lookup = (m: Mat3i) => {
    const i = index.get(key(m));
    if (i === undefined) throw new Error('orientation not in group');
    return i;
  };
  const roll = mats.map((m) => ROLL_DIRS.map((d) => lookup(matMul(axisRot90(rollAxis(d)), m))));
  const yaw = mats.map((m) => [lookup(matMul(axisRot90(YAW_LEFT), m)), lookup(matMul(axisRot90(YAW_RIGHT), m))]);
  return { mats, roll, yaw };
}

const T = build();

export const ORIENTATION_COUNT = T.mats.length; // 24

export function orientationMatrix(state: number): Mat3i {
  return T.mats[state];
}

export function rollState(state: number, dir: RollDir): number {
  return T.roll[state][dir];
}

export function yawState(state: number, right: boolean): number {
  return T.yaw[state][right ? 1 : 0];
}

/** Index of the local face whose world normal equals w. */
export function faceFacing(state: number, w: Vec3i): number {
  const local = matTransposeApply(T.mats[state], w);
  for (let i = 0; i < 6; i++) if (sameVec(FACE_NORMALS[i], local)) return i;
  throw new Error('no face facing direction');
}

export function topFace(state: number): number {
  return faceFacing(state, [0, 1, 0]);
}

/** Face that comes on top after rolling toward dir (the face currently facing -dir). */
export function topAfterRoll(state: number, dir: RollDir): number {
  const d = ROLL_DIRS[dir];
  return faceFacing(state, [-d[0], 0, -d[2]]);
}

/** World direction of a local vector under the given state. */
export function toWorld(state: number, v: Vec3i): [number, number, number] {
  return matApply(T.mats[state], v);
}

export function stateFromMatrix(m: Mat3i): number {
  const k = key(m);
  for (let i = 0; i < T.mats.length; i++) if (key(T.mats[i]) === k) return i;
  return -1;
}
