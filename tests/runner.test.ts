import { describe, expect, it } from 'vitest';
import { CUBE, PLAYER } from '../src/config';
import { faceIndexOfKind } from '../src/game/faces';
import { NO_INPUT, Runner, SimInput } from '../src/game/runner';
import { topFace } from '../src/game/orientation';
import { runBot } from './bot';

const DT = 1 / 60;
const steps = (w: Runner, n: number, inp: SimInput = NO_INPUT) => {
  for (let i = 0; i < n; i++) { w.step(DT, inp); }
};

describe('runner', () => {
  it('rolls forward on its own and counts rows', () => {
    const w = new Runner(1);
    for (let i = 0; i < 60 * 4; i++) w.step(DT, { ...NO_INPUT, jumpPressed: i % 30 === 0 });
    expect(w.alive).toBe(true);
    expect(w.rows).toBeGreaterThanOrEqual(2);
    expect(w.cube.row).toBe(w.rows);
  });

  it('carries the rider on top through rolls', () => {
    const w = new Runner(1);
    let minH = Infinity;
    for (let i = 0; i < 60 * 3; i++) {
      w.step(DT, NO_INPUT);
      const s = w.cube.surfaceAt(w.rider.world.x, w.rider.world.z)!;
      minH = Math.min(minH, w.rider.world.y - s);
    }
    while (w.cube.busy) w.step(DT, NO_INPUT);
    expect(w.rider.attached).toBe(true);
    expect(w.rider.world.y - w.rider.h).toBeCloseTo(CUBE.size, 3);
    expect(Math.abs(w.rider.world.z - w.cube.pos.z)).toBeLessThan(1e-6);
    expect(minH).toBeGreaterThan(-1e-3); // 굴러가는 동안 큐브 속으로 파묻히지 않는다
  });

  it('walking off the edge drops you into the lava', () => {
    const w = new Runner(1);
    steps(w, 60 * 2, { ...NO_INPUT, moveX: 1 });
    expect(w.rider.attached).toBe(false);
    expect(w.alive).toBe(false);
    expect(w.cause).toBe('fell');
    steps(w, 80);
    expect(w.over).toBe(true);
  });

  it('jumping lets you cross the face', () => {
    const w = new Runner(1);
    steps(w, 1, { ...NO_INPUT, jumpPressed: true });
    expect(w.rider.grounded).toBe(false);
    steps(w, 50);
    expect(w.rider.grounded).toBe(true);
  });

  it('a side roll into lava loses the cube', () => {
    const w = new Runner(1);
    // 시작 구간은 가운데 세 레인뿐: 오른쪽으로 두 번 구르면 용암.
    steps(w, 1, { ...NO_INPUT, cube: 'right' });
    steps(w, 20);
    steps(w, 1, { ...NO_INPUT, cube: 'right' });
    steps(w, 30);
    expect(w.alive).toBe(false);
    expect(w.cause).toBe('cube');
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
    a.wait = 99;
    let air = 0;
    for (let i = 0; i < 120; i++) { a.step(DT, NO_INPUT); if (!a.rider.grounded) air++; }
    expect(air).toBeGreaterThan(110);
    expect(a.alive).toBe(true);

    const b = new Runner(1);
    b.cube.setup(0, 3, findStateWithTop('speed'));
    b.wait = 99;
    steps(b, 12, { ...NO_INPUT, moveX: 1 });
    expect(b.rider.vu).toBeGreaterThan(PLAYER.moveSpeed * 1.3);
  });

  it('is deterministic for a seed', () => {
    const a = runBot(5, 60), b = runBot(5, 60);
    expect(a.ticks).toBe(b.ticks);
    expect(a.rider.world.x).toBe(b.rider.world.x);
  });

  it('a careful player can survive far (bot, 12 seeds)', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const w = runBot(seed, 160);
      expect({ seed, rows: w.rows, cause: w.cause }).toEqual({ seed, rows: 160, cause: null });
    }
  });
});

function findStateWithTop(kind: Parameters<typeof faceIndexOfKind>[0]): number {
  const f = faceIndexOfKind(kind);
  for (let s = 0; s < 24; s++) if (topFace(s) === f) return s;
  throw new Error('no state');
}
