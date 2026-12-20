import { describe, expect, it } from 'vitest';
import { PLAYER } from '../src/config';
import { faceIndexOfKind } from '../src/game/faces';
import { NO_INPUT, Runner, SimInput } from '../src/game/runner';
import { topFace } from '../src/game/orientation';
import { runBot } from './bot';

const DT = 1 / 60;
const steps = (w: Runner, n: number, inp: SimInput = NO_INPUT) => {
  for (let i = 0; i < n; i++) { w.step(DT, inp); }
};

describe('runner', () => {
  it('the cube rolls only when told to', () => {
    const w = new Runner(1);
    steps(w, 60 * 3);
    expect(w.cube.row).toBe(0);
    steps(w, 1, { ...NO_INPUT, cube: 'forward' });
    while (w.cube.busy) w.step(DT, NO_INPUT);
    expect(w.cube.row).toBe(1);
    expect(w.rows).toBe(1);
  });

  it('the rider is not carried: stand still during a roll and you are left behind', () => {
    const w = new Runner(1);
    const x0 = w.rider.world.x, z0 = w.rider.world.z;
    steps(w, 1, { ...NO_INPUT, cube: 'right' });
    for (let i = 0; i < 16; i++) { // 구르는 동안 (끝나면 새 윗면 효과가 밀 수 있음)
      w.step(DT, NO_INPUT);
      expect(w.rider.world.x).toBeCloseTo(x0, 6);
      expect(w.rider.world.z).toBeCloseTo(z0, 6);
    }
    steps(w, 60);
    expect(w.cause).toBe('fell');
  });

  it('run with the roll and you stay on top', () => {
    const w = new Runner(1);
    steps(w, 10, { ...NO_INPUT, moveX: 1 }); // 굴릴 쪽 가장자리로
    steps(w, 1, { ...NO_INPUT, moveX: 1, cube: 'right' });
    steps(w, 16, { ...NO_INPUT, moveX: 1 });
    steps(w, 40);
    expect(w.alive).toBe(true);
    expect(w.cube.lane).toBe(4);
    expect(Math.abs(w.rider.u)).toBeLessThan(1.5);
    expect(w.rider.attached).toBe(true);
    // 표면 속으로 파묻히지 않는다
    const s = w.cube.surfaceAt(w.rider.world.x, w.rider.world.z)!;
    expect(w.rider.world.y).toBeGreaterThanOrEqual(s - 1e-6);
  });

  it('the path sinks behind you and takes the cube if you wait', () => {
    const w = new Runner(1);
    let t = 0;
    while (w.alive && t < 60 * 60) { w.step(DT, NO_INPUT); t++; }
    expect(w.cause).toBe('cube');
    expect(w.collapse).toBeGreaterThan(0);
  });

  it('walking off the edge drops you into the lava', () => {
    const w = new Runner(1);
    steps(w, 60 * 2, { ...NO_INPUT, moveX: 1 });
    expect(w.rider.attached).toBe(false);
    expect(w.alive).toBe(false);
    expect(w.cause).toBe('fell');
    steps(w, 100);
    expect(w.over).toBe(true);
  });

  it('the rider bounces on its own and keeps bouncing', () => {
    const w = new Runner(1);
    steps(w, 1);
    expect(w.rider.grounded).toBe(false);
    expect(w.rider.vh).toBeGreaterThan(0);
    let jumps = 0;
    for (let i = 0; i < 150; i++) { w.step(DT, NO_INPUT); jumps += w.events.filter((e) => e.type === 'jump').length; w.events.length = 0; }
    expect(jumps).toBeGreaterThanOrEqual(2);
    expect(w.rider.attached).toBe(true);
  });

  it('a roll onto a lava gap loses the cube', () => {
    const w = new Runner(1);
    w.cube.setup(0, 4, 0); // 시작 구간 길은 2~4번 칸뿐
    steps(w, 1, { ...NO_INPUT, cube: 'right' });
    steps(w, 30);
    expect(w.cube.mode).toBe('fall');
    expect(w.alive).toBe(false);
  });

  it('wind pushes a standing rider toward an edge', () => {
    const w = new Runner(1);
    w.cube.setup(0, 3, findStateWithTop('wind'));
    steps(w, 30);
    const a = w.arrow()!;
    expect(w.rider.u * a[0] + w.rider.v * a[1]).toBeGreaterThan(0.5);
  });

  it('bounce keeps the rider hopping, speed makes them faster', () => {
    const a = new Runner(1);
    a.cube.setup(0, 3, findStateWithTop('bounce'));
    let air = 0;
    for (let i = 0; i < 120; i++) { a.step(DT, NO_INPUT); if (!a.rider.grounded) air++; }
    expect(air).toBeGreaterThan(110);
    expect(a.alive).toBe(true);

    const b = new Runner(1);
    b.cube.setup(0, 3, findStateWithTop('speed'));
    steps(b, 12, { ...NO_INPUT, moveX: 1 });
    expect(b.rider.vu).toBeGreaterThan(PLAYER.moveSpeed * 1.3);
  });

  it('is deterministic for a seed', () => {
    const a = runBot(5, 60), b = runBot(5, 60);
    expect(a.ticks).toBe(b.ticks);
    expect(a.rider.world.x).toBe(b.rider.world.x);
  });

  it('a careful player can get far (bot, 12 seeds)', () => {
    // 봇은 단순해서 실수도 한다: 대부분의 시드에서 50줄, 몇몇은 100줄 넘게 가면 통과.
    const rows = Array.from({ length: 12 }, (_, i) => runBot(i + 1, 120).rows);
    expect(rows.filter((r) => r >= 50).length).toBeGreaterThanOrEqual(8);
    expect(rows.filter((r) => r >= 100).length).toBeGreaterThanOrEqual(4);
  });
  it('a falling rider hits the cube side instead of passing through it', () => {
    const w = new Runner(1);
    const half = w.cube.size / 2;
    // 큐브 오른쪽 옆, 윗면보다 낮은 곳에서 큐브 쪽으로 날아가는 중
    w.rider.u = half + 0.6; w.rider.v = 0; w.rider.y = w.cube.size - 0.5;
    w.rider.vu = -5; w.rider.vv = 0; w.rider.vh = 0; w.rider.grounded = false;
    let minDx = Infinity;
    for (let i = 0; i < 120 && w.alive; i++) {
      w.step(DT, NO_INPUT);
      if (!w.rider.attached) minDx = Math.min(minDx, w.rider.world.x - w.cube.pos.x);
    }
    expect(w.rider.attached).toBe(false);
    expect(minDx).toBeGreaterThanOrEqual(half + 0.2);
    expect(w.cause).toBe('fell');
  });
  it('gems float in the air: collected mid-jump, and they add to the score', () => {
    const w = new Runner(1);
    (w as unknown as { gemTimer: number }).gemTimer = 1e9; // 저절로 생기는 보석은 끈다
    w.gems.push({ u: 1, v: 0, h: 2.6, life: 99, age: 0 }, { u: -1, v: 0, h: 9, life: 99, age: 0 });
    w.rider.u = 1; w.rider.v = 0;
    const s0 = w.score;
    steps(w, 60);
    expect(w.gemCount).toBe(1);
    expect(w.score).toBeGreaterThan(s0);
    w.rider.u = -1; w.rider.vu = 0;
    steps(w, 90); // 너무 높은 보석은 점프로 닿지 않는다
    expect(w.gemCount).toBe(1);
  });
  it('gems are placed a few rows ahead, high in the air', () => {
    const w = new Runner(3);
    steps(w, 60 * 4);
    expect(w.gems.length).toBeGreaterThan(0);
    for (const g of w.gems) {
      expect(g.v).toBeLessThan(-w.cube.size * 1.5);
      expect(g.h).toBeGreaterThanOrEqual(3);
    }
  });
});

function findStateWithTop(kind: Parameters<typeof faceIndexOfKind>[0]): number {
  const f = faceIndexOfKind(kind);
  for (let s = 0; s < 24; s++) if (topFace(s) === f) return s;
  throw new Error('no state');
}
