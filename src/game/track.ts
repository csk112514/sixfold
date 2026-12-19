// 용암 위 타일 길. 줄(row)은 앞(-Z)으로 이어지고 각 줄에 레인 TRACK.lanes개.
// 폭 TRACK.roadWidth칸짜리 길이 좌우로 휘고, 길 안에 구멍이 뚫린다.
// 반드시 지나갈 수 있는 경로 하나를 먼저 정한다. 경로 규칙: 한 줄에서 최대 한 칸 옆으로 옮긴 뒤 앞으로 구른다.
//   즉 path[r+1] = path[r] ± 1 이면 r줄의 path[r+1] 칸도 반드시 깔려 있다.
import { CUBE, TRACK } from '../config';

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

export const CENTER_LANE = (TRACK.lanes - 1) / 2;
const HALF_ROAD = (TRACK.roadWidth - 1) / 2;

export function laneX(lane: number): number {
  return (lane - CENTER_LANE) * CUBE.size;
}

export function rowZ(row: number): number {
  return -row * CUBE.size;
}

export function difficulty(row: number): number {
  return Math.max(0, Math.min(1, row / TRACK.difficultyRows));
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export class Track {
  private readonly rng: () => number;
  private readonly solid: boolean[][] = [];
  /** 줄마다 길 가운데 레인. */
  private readonly road: number[] = [CENTER_LANE];
  private readonly path: number[] = [CENTER_LANE];

  constructor(readonly seed: number) {
    this.rng = mulberry32(seed ^ 0x9e3779b9);
  }

  get generatedRows(): number {
    return this.solid.length;
  }

  ensure(row: number): void {
    while (this.solid.length <= row) this.generateRow(this.solid.length);
  }

  private inRoad(r: number, lane: number): boolean {
    return Math.abs(lane - this.road[r]) <= HALF_ROAD;
  }

  private generateRow(r: number): void {
    const n = TRACK.lanes;
    const d = difficulty(r);
    // 다음 줄의 길 가운데
    let c = this.road[r];
    if (r + 1 >= TRACK.warmupRows && this.rng() < TRACK.bendChance) {
      const lo = HALF_ROAD, hi = n - 1 - HALF_ROAD;
      const dir = c <= lo ? 1 : c >= hi ? -1 : this.rng() < 0.5 ? -1 : 1;
      c += dir;
    }
    this.road[r + 1] = c;

    // 다음 줄 경로: 두 줄 모두 길 안이고 한 칸 이내.
    const cur = this.path[r];
    const options: number[] = [];
    for (let l = cur - 1; l <= cur + 1; l++) if (this.inRoad(r, l) && this.inRoad(r + 1, l)) options.push(l);
    let next = options.includes(cur) ? cur : options[0];
    if (r + 1 >= TRACK.warmupRows && this.rng() < lerp(TRACK.turnStart, TRACK.turnMax, d)) {
      const side = options.filter((l) => l !== cur);
      if (side.length) next = side[Math.floor(this.rng() * side.length)];
    }
    if (!options.includes(next)) next = options[0];
    this.path[r + 1] = next;

    const row = new Array<boolean>(n).fill(false);
    for (let l = 0; l < n; l++) {
      if (!this.inRoad(r, l)) continue;
      row[l] = r < TRACK.warmupRows || this.rng() >= lerp(TRACK.holeStart, TRACK.holeMax, d);
    }
    // 경로가 옆으로 옮겨 갔다면 이전 칸 바로 앞은 비워서 방향을 틀게 만든다.
    if (r >= TRACK.warmupRows && r > 0 && this.path[r] !== this.path[r - 1] && this.rng() < 0.7) row[this.path[r - 1]] = false;
    row[cur] = true;
    row[next] = true;
    this.solid.push(row);
  }

  isSolid(row: number, lane: number): boolean {
    if (row < 0 || lane < 0 || lane >= TRACK.lanes) return false;
    this.ensure(row);
    return this.solid[row][lane];
  }

  pathLane(row: number): number {
    this.ensure(row);
    return this.path[row];
  }

  roadCenter(row: number): number {
    this.ensure(row);
    return this.road[row];
  }
}
