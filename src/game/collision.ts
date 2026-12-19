// Minimal kinematic collision helpers: AABB terrain, OBB cube, capsule character.
// Everything works on plain numbers to keep the fixed-step loop allocation free.

export type BoxKind = 'ground' | 'wall' | 'hazard' | 'ceiling' | 'goal' | 'platform';

export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface StaticBox extends AABB {
  id: number;
  kind: BoxKind;
  chunk: number;
}

export function aabbOverlap(a: AABB, b: AABB, eps = 0): boolean {
  return (
    a.minX < b.maxX - eps &&
    a.maxX > b.minX + eps &&
    a.minY < b.maxY - eps &&
    a.maxY > b.minY + eps &&
    a.minZ < b.maxZ - eps &&
    a.maxZ > b.minZ + eps
  );
}

/** Oriented box: center, half extents, rotation R (row-major, columns = local axes in world). */
export interface OBB {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  R: number[];
}

export function makeOBB(): OBB {
  return { cx: 0, cy: 0, cz: 0, hx: 0.5, hy: 0.5, hz: 0.5, R: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
}

/** Separating axis test between an OBB and an AABB. */
export function obbOverlapsAabb(o: OBB, b: AABB): boolean {
  const EPS = 1e-6;
  const a0 = (b.maxX - b.minX) * 0.5;
  const a1 = (b.maxY - b.minY) * 0.5;
  const a2 = (b.maxZ - b.minZ) * 0.5;
  const t0 = o.cx - (b.minX + b.maxX) * 0.5;
  const t1 = o.cy - (b.minY + b.maxY) * 0.5;
  const t2 = o.cz - (b.minZ + b.maxZ) * 0.5;
  const e = [o.hx, o.hy, o.hz];
  const R = o.R;
  const A = [
    Math.abs(R[0]) + EPS, Math.abs(R[1]) + EPS, Math.abs(R[2]) + EPS,
    Math.abs(R[3]) + EPS, Math.abs(R[4]) + EPS, Math.abs(R[5]) + EPS,
    Math.abs(R[6]) + EPS, Math.abs(R[7]) + EPS, Math.abs(R[8]) + EPS,
  ];
  const a = [a0, a1, a2];
  const t = [t0, t1, t2];
  // Box (world) axes.
  for (let i = 0; i < 3; i++) {
    const rb = e[0] * A[i * 3] + e[1] * A[i * 3 + 1] + e[2] * A[i * 3 + 2];
    if (Math.abs(t[i]) > a[i] + rb) return false;
  }
  // OBB axes.
  for (let j = 0; j < 3; j++) {
    const ra = a[0] * A[j] + a[1] * A[3 + j] + a[2] * A[6 + j];
    const tj = t[0] * R[j] + t[1] * R[3 + j] + t[2] * R[6 + j];
    if (Math.abs(tj) > ra + e[j]) return false;
  }
  // Cross products A_i x B_j.
  for (let i = 0; i < 3; i++) {
    const i1 = (i + 1) % 3;
    const i2 = (i + 2) % 3;
    for (let j = 0; j < 3; j++) {
      const j1 = (j + 1) % 3;
      const j2 = (j + 2) % 3;
      const ra = a[i1] * A[i2 * 3 + j] + a[i2] * A[i1 * 3 + j];
      const rb = e[j1] * A[i * 3 + j2] + e[j2] * A[i * 3 + j1];
      const tt = Math.abs(t[i2] * R[i1 * 3 + j] - t[i1] * R[i2 * 3 + j]);
      if (tt > ra + rb) return false;
    }
  }
  return true;
}

/** World-space AABB enclosing an OBB. */
export function obbBounds(o: OBB, out: AABB): AABB {
  const R = o.R;
  const ex = Math.abs(R[0]) * o.hx + Math.abs(R[1]) * o.hy + Math.abs(R[2]) * o.hz;
  const ey = Math.abs(R[3]) * o.hx + Math.abs(R[4]) * o.hy + Math.abs(R[5]) * o.hz;
  const ez = Math.abs(R[6]) * o.hx + Math.abs(R[7]) * o.hy + Math.abs(R[8]) * o.hz;
  out.minX = o.cx - ex;
  out.maxX = o.cx + ex;
  out.minY = o.cy - ey;
  out.maxY = o.cy + ey;
  out.minZ = o.cz - ez;
  out.maxZ = o.cz + ez;
  return out;
}

export interface Contact {
  nx: number;
  ny: number;
  nz: number;
  depth: number;
  /** Contact point on the box surface (world). */
  px: number;
  py: number;
  pz: number;
}

export function makeContact(): Contact {
  return { nx: 0, ny: 0, nz: 0, depth: 0, px: 0, py: 0, pz: 0 };
}

const segA = [0, 0, 0];
const segB = [0, 0, 0];

/**
 * Capsule (segment a-b with radius r) against a box given by center, half extents and an optional
 * rotation (null = axis aligned). Writes the push-out normal/depth into out and returns true on hit.
 */
export function capsuleVsBox(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r: number,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number,
  R: number[] | null,
  out: Contact,
): boolean {
  // Move segment into box-local frame.
  let lax = ax - cx, lay = ay - cy, laz = az - cz;
  let lbx = bx - cx, lby = by - cy, lbz = bz - cz;
  if (R) {
    // local = R^T * world
    const tax = R[0] * lax + R[3] * lay + R[6] * laz;
    const tay = R[1] * lax + R[4] * lay + R[7] * laz;
    const taz = R[2] * lax + R[5] * lay + R[8] * laz;
    const tbx = R[0] * lbx + R[3] * lby + R[6] * lbz;
    const tby = R[1] * lbx + R[4] * lby + R[7] * lbz;
    const tbz = R[2] * lbx + R[5] * lby + R[8] * lbz;
    lax = tax; lay = tay; laz = taz; lbx = tbx; lby = tby; lbz = tbz;
  }
  segA[0] = lax; segA[1] = lay; segA[2] = laz;
  segB[0] = lbx; segB[1] = lby; segB[2] = lbz;
  const dx = lbx - lax, dy = lby - lay, dz = lbz - laz;
  const len2 = dx * dx + dy * dy + dz * dz;
  // Quick reject with bounding sphere.
  const mx = (lax + lbx) * 0.5, my = (lay + lby) * 0.5, mz = (laz + lbz) * 0.5;
  const reach = Math.sqrt(len2) * 0.5 + r;
  if (Math.abs(mx) > hx + reach || Math.abs(my) > hy + reach || Math.abs(mz) > hz + reach) return false;

  // Alternating projection between segment and box (both convex) converges to closest points.
  let t = 0.5;
  let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
  for (let it = 0; it < 6; it++) {
    px = lax + dx * t; py = lay + dy * t; pz = laz + dz * t;
    qx = px < -hx ? -hx : px > hx ? hx : px;
    qy = py < -hy ? -hy : py > hy ? hy : py;
    qz = pz < -hz ? -hz : pz > hz ? hz : pz;
    if (len2 < 1e-9) break;
    let nt = ((qx - lax) * dx + (qy - lay) * dy + (qz - laz) * dz) / len2;
    nt = nt < 0 ? 0 : nt > 1 ? 1 : nt;
    if (Math.abs(nt - t) < 1e-5) { t = nt; break; }
    t = nt;
  }
  px = lax + dx * t; py = lay + dy * t; pz = laz + dz * t;
  qx = px < -hx ? -hx : px > hx ? hx : px;
  qy = py < -hy ? -hy : py > hy ? hy : py;
  qz = pz < -hz ? -hz : pz > hz ? hz : pz;
  let nx = px - qx, ny = py - qy, nz = pz - qz;
  const d2 = nx * nx + ny * ny + nz * nz;
  let depth: number;
  if (d2 > 1e-10) {
    const d = Math.sqrt(d2);
    if (d >= r) return false;
    nx /= d; ny /= d; nz /= d;
    depth = r - d;
  } else {
    // Segment point is inside the box: push out along the axis of least penetration.
    const ox = hx - Math.abs(px), oy = hy - Math.abs(py), oz = hz - Math.abs(pz);
    if (oy <= ox && oy <= oz) { nx = 0; ny = py >= 0 ? 1 : -1; nz = 0; depth = oy + r; }
    else if (ox <= oz) { nx = px >= 0 ? 1 : -1; ny = 0; nz = 0; depth = ox + r; }
    else { nx = 0; ny = 0; nz = pz >= 0 ? 1 : -1; depth = oz + r; }
  }
  // Back to world.
  if (R) {
    out.nx = R[0] * nx + R[1] * ny + R[2] * nz;
    out.ny = R[3] * nx + R[4] * ny + R[5] * nz;
    out.nz = R[6] * nx + R[7] * ny + R[8] * nz;
    out.px = cx + R[0] * qx + R[1] * qy + R[2] * qz;
    out.py = cy + R[3] * qx + R[4] * qy + R[5] * qz;
    out.pz = cz + R[6] * qx + R[7] * qy + R[8] * qz;
  } else {
    out.nx = nx; out.ny = ny; out.nz = nz;
    out.px = cx + qx; out.py = cy + qy; out.pz = cz + qz;
  }
  out.depth = depth;
  return true;
}

/** Uniform 2D (XZ) bucket grid for static boxes. */
export class SpatialHash {
  private buckets = new Map<number, number[]>();
  private stamp: Uint32Array;
  private stampId = 1;
  private readonly result: StaticBox[] = [];

  constructor(public readonly boxes: StaticBox[], private readonly cell = 2) {
    this.stamp = new Uint32Array(boxes.length);
    boxes.forEach((b, i) => {
      const x0 = Math.floor(b.minX / cell), x1 = Math.floor((b.maxX - 1e-6) / cell);
      const z0 = Math.floor(b.minZ / cell), z1 = Math.floor((b.maxZ - 1e-6) / cell);
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const k = this.key(x, z);
          let arr = this.buckets.get(k);
          if (!arr) this.buckets.set(k, (arr = []));
          arr.push(i);
        }
    });
  }

  private key(x: number, z: number): number {
    return (x + 4096) * 8192 + (z + 4096);
  }

  /** Returns a shared array (valid until next query) of boxes whose bucket touches the region. */
  query(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): StaticBox[] {
    const out = this.result;
    out.length = 0;
    this.stampId++;
    if (this.stampId === 0xffffffff) {
      this.stamp.fill(0);
      this.stampId = 1;
    }
    const c = this.cell;
    const x0 = Math.floor(minX / c), x1 = Math.floor(maxX / c);
    const z0 = Math.floor(minZ / c), z1 = Math.floor(maxZ / c);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const arr = this.buckets.get(this.key(x, z));
        if (!arr) continue;
        for (const i of arr) {
          if (this.stamp[i] === this.stampId) continue;
          this.stamp[i] = this.stampId;
          const b = this.boxes[i];
          if (b.maxY < minY || b.minY > maxY) continue;
          if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
          out.push(b);
        }
      }
    return out;
  }
}
