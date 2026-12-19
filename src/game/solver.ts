// Cube reachability solver over discrete states (cell + orientation). Used to validate courses:
// every generated/hand-made course must let the cube reach the goal, and modules with a required
// face must allow that face (with its arrow pointing forward) at the take-off cell.
import type { OBB } from './collision';
import { Cube, CubeCommand, CubeEnv, Support } from './cube';
import { CUBE_FACES } from './faces';
import type { MovingPlatform } from './platforms';
import { ROLL_DIRS, RollDir, topFace, toWorld } from './orientation';
import type { World } from './world';

export interface SolverState {
  x: number;
  y: number;
  z: number;
  s: number;
}

export type SolverStep =
  | { kind: 'cmd'; cmd: CubeCommand }
  /** Ride a platform from one dock to the other. */
  | { kind: 'ride'; platform: number; toDock: 0 | 1 };

const key = (st: SolverState) => `${st.x},${st.y},${st.z},${st.s}`;

/** Static-only environment: platforms count as supports at either dock, never as obstacles. */
class StaticEnv implements CubeEnv {
  constructor(private readonly w: World) {}
  boxBlocked(o: OBB): boolean {
    return this.w.boxBlocked(o, null, true);
  }
  supportAt(x: number, y: number, z: number): Support | null {
    return this.w.supportAt(x, y, z, true);
  }
  landingBetween(x: number, z: number, yHigh: number, yLow: number): Support | null {
    return this.w.landingBetween(x, z, yHigh, yLow, true);
  }
}

export interface DockSupport {
  platform: MovingPlatform;
  dock: 0 | 1;
}

function dockAt(w: World, x: number, y: number, z: number): DockSupport | null {
  for (const p of w.platforms) {
    for (const d of [0, 1] as const) {
      const c = d === 0 ? p.def.a : p.def.b;
      if (c[0] === x && c[1] === y && c[2] === z) return { platform: p, dock: d };
    }
  }
  return null;
}

export class CubeSolver {
  private readonly env: StaticEnv;
  private readonly probe = new Cube();

  constructor(private readonly w: World) {
    this.env = new StaticEnv(w);
  }

  /** Where a cube resting/falling at (x, y, z) ends up, or null if lost. */
  private settle(x: number, y: number, z: number): { y: number } | null {
    if (this.env.supportAt(x, y, z) || dockAt(this.w, x, y, z)) return { y };
    const land = this.w.landingBetween(x, z, y, this.w.killY, true);
    let best = land ? land.top : -Infinity;
    for (const p of this.w.platforms)
      for (const c of [p.def.a, p.def.b])
        if (c[0] === x && c[2] === z && c[1] <= y && c[1] > best) best = c[1];
    return best === -Infinity ? null : { y: Math.round(best) };
  }

  neighbors(st: SolverState): { to: SolverState; step: SolverStep }[] {
    const out: { to: SolverState; step: SolverStep }[] = [];
    this.probe.place([st.x, st.y, st.z], st.s, null);
    const cmds: CubeCommand[] = [
      { type: 'roll', dir: 0 }, { type: 'roll', dir: 1 }, { type: 'roll', dir: 2 }, { type: 'roll', dir: 3 },
      { type: 'yaw', right: false }, { type: 'yaw', right: true },
    ];
    for (const cmd of cmds) {
      this.probe.place([st.x, st.y, st.z], st.s, null);
      if (!this.probe.probe(cmd, this.env)) continue;
      if (cmd.type === 'yaw') {
        const t = { ...st, s: this.probe.plannedState };
        out.push({ to: t, step: { kind: 'cmd', cmd } });
      } else {
        const d = ROLL_DIRS[cmd.dir as RollDir];
        const nx = st.x + d[0], nz = st.z + d[2];
        const r = this.settle(nx, st.y, nz);
        if (!r) continue;
        out.push({ to: { x: nx, y: r.y, z: nz, s: this.probe.plannedState }, step: { kind: 'cmd', cmd } });
      }
    }
    const dock = dockAt(this.w, st.x, st.y, st.z);
    if (dock) {
      const p = dock.platform;
      const from = dock.dock === 0 ? p.def.a : p.def.b;
      const to = dock.dock === 0 ? p.def.b : p.def.a;
      out.push({
        to: { x: st.x + to[0] - from[0], y: st.y + to[1] - from[1], z: st.z + to[2] - from[2], s: st.s },
        step: { kind: 'ride', platform: p.id, toDock: dock.dock === 0 ? 1 : 0 },
      });
    }
    return out;
  }

  /** Breadth-first search to any state accepted by `goal`. Returns the step list or null. */
  search(from: SolverState, goal: (s: SolverState) => boolean, limit = 200000): { steps: SolverStep[]; states: SolverState[] } | null {
    const prev = new Map<string, { k: string | null; step: SolverStep | null; st: SolverState }>();
    prev.set(key(from), { k: null, step: null, st: from });
    const q: SolverState[] = [from];
    for (let qi = 0; qi < q.length && qi < limit; qi++) {
      const cur = q[qi];
      if (goal(cur)) {
        const steps: SolverStep[] = [];
        const states: SolverState[] = [];
        let k: string | null = key(cur);
        while (k) {
          const e: { k: string | null; step: SolverStep | null; st: SolverState } = prev.get(k)!;
          states.unshift(e.st);
          if (e.step) steps.unshift(e.step);
          k = e.k;
        }
        return { steps, states };
      }
      for (const n of this.neighbors(cur)) {
        const nk = key(n.to);
        if (prev.has(nk)) continue;
        prev.set(nk, { k: key(cur), step: n.step, st: n.to });
        q.push(n.to);
      }
    }
    return null;
  }

  /** All states reachable from `from`. */
  reachable(from: SolverState): SolverState[] {
    const seen = new Map<string, SolverState>([[key(from), from]]);
    const q = [from];
    for (let i = 0; i < q.length; i++)
      for (const n of this.neighbors(q[i])) {
        const k = key(n.to);
        if (!seen.has(k)) { seen.set(k, n.to); q.push(n.to); }
      }
    return [...seen.values()];
  }
}

/** Jump face on top with its arrow pointing +X (forward along the course). */
export function isLaunchReady(s: number): boolean {
  const f = topFace(s);
  if (CUBE_FACES[f].kind !== 'jump') return false;
  const a = toWorld(s, CUBE_FACES[f].localArrow!);
  return a[0] === 1;
}

export interface CourseReport {
  ok: boolean;
  reason?: string;
  goalSteps?: number;
}

/** Validate a course: cube reaches the goal, launch states exist where a module requires them. */
export function validateCourse(w: World): CourseReport {
  const solver = new CubeSolver(w);
  const st = w.course.start;
  const start: SolverState = { x: st.cube[0], y: st.cube[1], z: st.cube[2], s: st.cubeState };
  const g = w.course.goal;
  const res = solver.search(start, (s) => s.x >= g.x0 && s.x <= g.x1 && s.y === g.height);
  if (!res) return { ok: false, reason: 'cube cannot reach the goal' };
  const all = solver.reachable(start);
  for (const m of w.course.modules) {
    if (m.requiredFace === 'jump') {
      const take = m.x0 + 3;
      if (!all.some((s) => s.x === take && s.y === m.height && isLaunchReady(s.s)))
        return { ok: false, reason: `no launch state before ${m.id} at x=${take}` };
    }
  }
  for (const cp of w.course.checkpoints)
    if (!res.states.some((s) => s.x === cp.x)) return { ok: false, reason: `path skips checkpoint ${cp.x}` };
  return { ok: true, goalSteps: res.steps.length };
}
