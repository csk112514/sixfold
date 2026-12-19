// Course data, obstacle modules, the hand-made base course and the seeded module generator.
// Coordinates: course runs along +X, lanes are z = 0..LANES-1, a cell (x, z) is centered on integers.
import type { BoxKind } from './collision';
import type { FaceKind } from './faces';
import type { PlatformDef } from './platforms';

export const LANES = 5;

export interface BoxDef {
  min: [number, number, number];
  max: [number, number, number];
  kind: BoxKind;
  chunk: number;
}

export interface CheckpointDef {
  /** Gate column: activates when the cube settles in this column. */
  x: number;
  height: number;
  chunk: number;
}

export interface ModuleInstance {
  id: ModuleId;
  label: string;
  hint: string;
  x0: number;
  x1: number;
  height: number;
  exitHeight: number;
  chunk: number;
  requiredFace: FaceKind | null;
}

export interface CourseData {
  id: string;
  name: string;
  seed: number | null;
  boxes: BoxDef[];
  platforms: PlatformDef[];
  gems: [number, number, number][];
  checkpoints: CheckpointDef[];
  start: { cube: [number, number, number]; cubeState: number; player: [number, number, number] };
  goal: { x0: number; x1: number; height: number };
  modules: ModuleInstance[];
  killY: number;
  length: number;
}

export type ModuleId =
  | 'start' | 'flat' | 'narrow' | 'gap' | 'high' | 'drop' | 'ceiling' | 'shuttle' | 'hazard' | 'wall' | 'goal';

export interface ModuleParams {
  lane: number;
  gem: boolean;
}

/**
 * Module contract. Every module starts and ends with a full-width floor row, so any two modules
 * connect as long as heights chain (exit = entry + dh). Inside, `allowYaw`/`minWidth` describe the
 * tightest space the cube has to pass, and `requiredFace` the face the character needs.
 */
export interface ModuleDef {
  id: ModuleId;
  label: string;
  hint: string;
  length: number;
  dh: number;
  minEntryHeight: number;
  maxEntryHeight: number;
  requiredFace: FaceKind | null;
  allowYawInside: boolean;
  minWidth: number;
  /** Lanes the module's special lane parameter may use. */
  lanes: readonly number[];
  weight: number;
  build(b: Builder, p: ModuleParams): void;
}

export class Builder {
  boxes: BoxDef[] = [];
  platforms: PlatformDef[] = [];
  gems: [number, number, number][] = [];
  x0 = 0;
  h = 0;
  chunk = 0;

  /** Floor from local column x0..x1 and lanes z0..z1, top at `top`. */
  ground(x0: number, x1: number, z0: number, z1: number, top: number, kind: BoxKind = 'ground'): void {
    this.box(x0, x1, z0, z1, -1, top, kind);
  }

  box(x0: number, x1: number, z0: number, z1: number, yb: number, yt: number, kind: BoxKind): void {
    this.boxes.push({
      min: [this.x0 + x0 - 0.5, yb, z0 - 0.5],
      max: [this.x0 + x1 + 0.5, yt, z1 + 0.5],
      kind,
      chunk: this.chunk,
    });
  }

  platform(a: [number, number, number], b: [number, number, number], dwell: number, travel: number, phase = 0): void {
    this.platforms.push({ a: [this.x0 + a[0], a[1], a[2]], b: [this.x0 + b[0], b[1], b[2]], dwell, travel, phase });
  }

  gem(x: number, y: number, z: number): void {
    this.gems.push([this.x0 + x, y, z]);
  }
}

const ALL = [0, 1, 2, 3, 4] as const;
const INNER = [1, 2, 3] as const;
const W = LANES - 1;

export const MODULES: Record<ModuleId, ModuleDef> = {
  start: {
    id: 'start', label: '출발', hint: 'WASD 이동 · Space 점프 · 방향키 굴리기 · Q/E 회전',
    length: 4, dh: 0, minEntryHeight: 0, maxEntryHeight: 0, requiredFace: null, allowYawInside: true,
    minWidth: LANES, lanes: [2], weight: 0,
    build(b) { b.ground(0, 3, 0, W, b.h); },
  },
  flat: {
    id: 'flat', label: '평지', hint: '면을 미리 준비해 두세요',
    length: 4, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: null, allowYawInside: true,
    minWidth: LANES, lanes: ALL, weight: 1,
    build(b, p) {
      b.ground(0, 3, 0, W, b.h);
      if (p.gem) b.gem(2, b.h + 2.2, p.lane);
    },
  },
  narrow: {
    id: 'narrow', label: '좁은 통로', hint: '통로 안에서는 제자리 회전 불가',
    length: 6, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: null, allowYawInside: false,
    minWidth: 1, lanes: INNER, weight: 1.2,
    build(b, p) {
      b.ground(0, 5, 0, W, b.h);
      if (p.lane > 0) b.box(1, 4, 0, p.lane - 1, b.h, b.h + 2, 'wall');
      if (p.lane < W) b.box(1, 4, p.lane + 1, W, b.h, b.h + 2, 'wall');
      if (p.gem) b.gem(2.5, b.h + 0.6, p.lane);
    },
  },
  gap: {
    id: 'gap', label: '작은 간격', hint: '큐브는 다리로, 캐릭터는 점프로',
    length: 5, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: null, allowYawInside: true,
    minWidth: 1, lanes: ALL, weight: 1.2,
    build(b, p) {
      b.ground(0, 0, 0, W, b.h);
      b.ground(1, 2, p.lane, p.lane, b.h);
      b.ground(3, 4, 0, W, b.h);
      if (p.gem) b.gem(1.5, b.h + 1.6, p.lane === 0 ? 3 : 0);
    },
  },
  high: {
    id: 'high', label: '높은 발판', hint: '큐브를 승강기에 태우고 큐브 위에서 오르세요',
    length: 6, dh: 2, minEntryHeight: 0, maxEntryHeight: 2, requiredFace: null, allowYawInside: true,
    minWidth: 1, lanes: INNER, weight: 1,
    build(b, p) {
      const h = b.h;
      b.ground(0, 1, 0, W, h);
      if (p.lane > 0) b.ground(2, 2, 0, p.lane - 1, h + 2);
      if (p.lane < W) b.ground(2, 2, p.lane + 1, W, h + 2);
      b.ground(3, 5, 0, W, h + 2);
      b.platform([2, h, p.lane], [2, h + 2, p.lane], 1.8, 1.3);
      if (p.gem) b.gem(2, h + 4.2, p.lane === 1 ? 3 : 1);
    },
  },
  drop: {
    id: 'drop', label: '내리막', hint: '굴러 떨어져도 괜찮아요',
    length: 4, dh: -1, minEntryHeight: 1, maxEntryHeight: 9, requiredFace: null, allowYawInside: true,
    minWidth: LANES, lanes: ALL, weight: 0.8,
    build(b, p) {
      b.ground(0, 1, 0, W, b.h);
      b.ground(2, 3, 0, W, b.h - 1);
      if (p.gem) b.gem(2, b.h + 0.4, p.lane);
    },
  },
  ceiling: {
    id: 'ceiling', label: '낮은 천장', hint: '큐브 위에 타고는 지나갈 수 없음',
    length: 6, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: null, allowYawInside: true,
    minWidth: LANES, lanes: ALL, weight: 1,
    build(b, p) {
      b.ground(0, 5, 0, W, b.h);
      b.box(1, 4, 0, W, b.h + 1.5, b.h + 2, 'ceiling');
      if (p.gem) b.gem(3, b.h + 0.6, p.lane);
    },
  },
  shuttle: {
    id: 'shuttle', label: '움직이는 발판', hint: '발판이 멈췄을 때 큐브를 올리세요',
    length: 8, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: null, allowYawInside: true,
    minWidth: 1, lanes: ALL, weight: 1.1,
    build(b, p) {
      b.ground(0, 1, 0, W, b.h);
      b.ground(6, 7, 0, W, b.h);
      b.platform([2, b.h, p.lane], [5, b.h, p.lane], 1.7, 1.8);
      if (p.gem) b.gem(3.5, b.h + 2.6, p.lane === 4 ? 2 : 4);
    },
  },
  hazard: {
    id: 'hazard', label: '전기 바닥', hint: '점프 중에 큐브를 굴려 다시 올라타세요',
    length: 8, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: null, allowYawInside: true,
    minWidth: LANES, lanes: ALL, weight: 1.1,
    build(b, p) {
      b.ground(0, 1, 0, W, b.h);
      b.ground(2, 5, 0, W, b.h, 'hazard');
      b.ground(6, 7, 0, W, b.h);
      if (p.gem) b.gem(3.5, b.h + 2.4, p.lane);
    },
  },
  wall: {
    id: 'wall', label: '높은 벽', hint: '도약 면을 위로, 화살표를 앞으로 향하게 하세요',
    length: 12, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: 'jump', allowYawInside: false,
    minWidth: 1, lanes: ALL, weight: 0.9,
    build(b, p) {
      const h = b.h;
      b.ground(0, 3, 0, W, h);
      // Tunnel: electrified floor, 1.5 high, one lane wide. Wall top is walkable.
      b.ground(4, 7, p.lane, p.lane, h, 'hazard');
      if (p.lane > 0) b.ground(4, 7, 0, p.lane - 1, h + 3, 'wall');
      if (p.lane < W) b.ground(4, 7, p.lane + 1, W, h + 3, 'wall');
      b.box(4, 7, p.lane, p.lane, h + 1.5, h + 3, 'wall');
      b.ground(8, 11, 0, W, h);
      if (p.gem) b.gem(6, h + 4, p.lane === 0 ? 4 : 0);
    },
  },
  goal: {
    id: 'goal', label: '목표', hint: '큐브와 캐릭터 모두 목표 구역으로',
    length: 6, dh: 0, minEntryHeight: 0, maxEntryHeight: 9, requiredFace: null, allowYawInside: true,
    minWidth: LANES, lanes: [2], weight: 0,
    build(b) {
      b.ground(0, 5, 0, W, b.h);
      b.box(2, 4, 0, W, b.h, b.h + 0.02, 'goal');
    },
  },
};

interface Step {
  id: ModuleId;
  lane: number;
  gem: boolean;
}

export function assemble(id: string, name: string, seed: number | null, steps: Step[]): CourseData {
  const b = new Builder();
  const modules: ModuleInstance[] = [];
  const checkpoints: CheckpointDef[] = [];
  let x = 0;
  let h = 0;
  let goal = { x0: 0, x1: 0, height: 0 };
  steps.forEach((s, i) => {
    const def = MODULES[s.id];
    if (h < def.minEntryHeight || h > def.maxEntryHeight) throw new Error(`module ${s.id} cannot start at height ${h}`);
    if (!def.lanes.includes(s.lane)) throw new Error(`module ${s.id} lane ${s.lane} not allowed`);
    b.x0 = x;
    b.h = h;
    b.chunk = i;
    def.build(b, { lane: s.lane, gem: s.gem });
    modules.push({
      id: s.id, label: def.label, hint: def.hint, x0: x, x1: x + def.length - 1, height: h,
      exitHeight: h + def.dh, chunk: i, requiredFace: def.requiredFace,
    });
    if (i > 0) checkpoints.push({ x, height: h, chunk: i });
    if (s.id === 'goal') goal = { x0: x + 2, x1: x + 4, height: h };
    x += def.length;
    h += def.dh;
  });
  return {
    id, name, seed,
    boxes: b.boxes,
    platforms: b.platforms,
    gems: b.gems,
    checkpoints,
    start: { cube: [2, 0, 2], cubeState: 0, player: [0.6, 0, 2] },
    goal,
    modules,
    killY: -6,
    length: x,
  };
}

/** Hand-made base course: introduces every module once, in a readable order. */
export function baseCourse(): CourseData {
  return assemble('base', '기본 코스', null, [
    { id: 'start', lane: 2, gem: false },
    { id: 'flat', lane: 1, gem: true },
    { id: 'narrow', lane: 2, gem: true },
    { id: 'gap', lane: 3, gem: true },
    { id: 'ceiling', lane: 2, gem: true },
    { id: 'high', lane: 2, gem: true },
    { id: 'drop', lane: 2, gem: false },
    { id: 'shuttle', lane: 1, gem: true },
    { id: 'hazard', lane: 2, gem: true },
    { id: 'wall', lane: 3, gem: true },
    { id: 'goal', lane: 2, gem: false },
  ]);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GEN_POOL: ModuleId[] = ['flat', 'narrow', 'gap', 'high', 'drop', 'ceiling', 'shuttle', 'hazard', 'wall'];
const MAX_USES: Partial<Record<ModuleId, number>> = { wall: 1, hazard: 2, shuttle: 2, high: 2 };

/**
 * Seeded course: chains modules using the connection rules (height window, no immediate repeat,
 * usage caps, an easy opener). Validity of every generated course is checked in tests.
 */
export function generateCourse(seed: number, count = 7): CourseData {
  const rnd = mulberry32(seed);
  const steps: Step[] = [{ id: 'start', lane: 2, gem: false }];
  const uses: Partial<Record<ModuleId, number>> = {};
  let h = 0;
  let prev: ModuleId = 'start';
  for (let i = 0; i < count; i++) {
    const candidates = GEN_POOL.filter((id) => {
      const d = MODULES[id];
      if (id === prev) return false;
      if (h < d.minEntryHeight || h > d.maxEntryHeight) return false;
      if ((uses[id] ?? 0) >= (MAX_USES[id] ?? 9)) return false;
      if (i === 0 && !['flat', 'narrow', 'gap', 'ceiling'].includes(id)) return false;
      return true;
    });
    const total = candidates.reduce((s, id) => s + MODULES[id].weight, 0);
    let r = rnd() * total;
    let pick = candidates[0];
    for (const id of candidates) {
      r -= MODULES[id].weight;
      if (r <= 0) { pick = id; break; }
    }
    const lanes = MODULES[pick].lanes;
    const lane = lanes[Math.floor(rnd() * lanes.length)];
    steps.push({ id: pick, lane, gem: rnd() < 0.6 });
    uses[pick] = (uses[pick] ?? 0) + 1;
    h += MODULES[pick].dh;
    prev = pick;
  }
  steps.push({ id: 'goal', lane: 2, gem: false });
  return assemble(`seed-${seed}`, `시드 ${seed}`, seed, steps);
}
