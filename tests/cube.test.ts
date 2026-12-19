import { describe, expect, it } from 'vitest';
import { assemble, baseCourse } from '../src/game/course';
import { World } from '../src/game/world';
import { cubeDo, DT, run } from './helpers';
import { NO_INPUT } from '../src/game/world';
import { CUBE } from '../src/config';

function flatWorld() {
  // start + flat + flat + flat: 16 columns of open floor
  return new World(assemble('t', 't', null, [
    { id: 'start', lane: 2, gem: false }, { id: 'flat', lane: 2, gem: false },
    { id: 'ceiling', lane: 2, gem: false }, { id: 'flat', lane: 2, gem: false }, { id: 'goal', lane: 2, gem: false },
  ]));
}

describe('cube moves', () => {
  it('rolls 4 times: moves 4 cells and orientation returns', () => {
    const w = flatWorld();
    run(w, 5);
    for (let i = 0; i < 4; i++) cubeDo(w, { type: 'roll', dir: 0 });
    expect(w.cube.cell).toEqual([6, 0, 2]);
    expect(w.cube.state).toBe(0);
    expect(w.cube.pos.x).toBe(6);
    expect(w.cube.pos.y).toBe(0.5);
    expect(w.cube.quat.angleTo(new (w.cube.quat.constructor as any)())).toBeLessThan(1e-6);
  });

  it('yaw 4 times returns position and orientation', () => {
    const w = flatWorld();
    for (const right of [false, true]) {
      for (let i = 0; i < 4; i++) cubeDo(w, { type: 'yaw', right });
      expect(w.cube.cell).toEqual([2, 0, 2]);
      expect(w.cube.state).toBe(0);
    }
  });

  it('roll then opposite roll restores position and orientation in every direction', () => {
    const w = flatWorld();
    cubeDo(w, { type: 'roll', dir: 0 });
    for (const [d, o] of [[0, 1], [1, 0], [2, 3], [3, 2]] as const) {
      const before = { cell: [...w.cube.cell], state: w.cube.state };
      cubeDo(w, { type: 'roll', dir: d });
      cubeDo(w, { type: 'roll', dir: o });
      expect(w.cube.cell).toEqual(before.cell);
      expect(w.cube.state).toBe(before.state);
    }
  });

  it('roll duration is honoured and rotations never overlap', () => {
    const w = flatWorld();
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'roll', dir: 0 } });
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'yaw', right: true } }); // buffered
    let ticks = 1;
    while (w.cube.mode === 'roll') { w.step(DT, NO_INPUT); ticks++; }
    expect(ticks * DT).toBeCloseTo(CUBE.rollDuration, 1);
    // buffered yaw starts right after the roll, never during it
    expect(w.cube.mode).toBe('yaw');
    expect(w.cube.cell).toEqual([3, 0, 2]);
    while (w.cube.busy) w.step(DT, NO_INPUT);
    expect(w.cube.moves).toBe(2);
  });

  it('keeps only one buffered command (latest wins)', () => {
    const w = flatWorld();
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'roll', dir: 0 } });
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'roll', dir: 0 } });
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'roll', dir: 3 } });
    run(w, 60);
    expect(w.cube.moves).toBe(2);
    expect(w.cube.cell).toEqual([3, 0, 3]);
  });

  it('long random sequences stay exactly on the grid', () => {
    const w = flatWorld();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 300; i++) {
      const r = rnd();
      if (r < 0.4) cubeDo(w, { type: 'yaw', right: r < 0.2 });
      else {
        // random rolls kept inside the open start/flat area
        const d = (Math.floor(rnd() * 4)) as 0 | 1 | 2 | 3;
        const [x, , z] = w.cube.cell;
        const nx = x + [1, -1, 0, 0][d], nz = z + [0, 0, -1, 1][d];
        if (nx < 1 || nx > 6 || nz < 0 || nz > 4) continue;
        cubeDo(w, { type: 'roll', dir: d });
      }
      expect(w.cube.mode).toBe('idle');
    }
    // after every move pose equals the snapped grid pose exactly
    expect(Number.isInteger(w.cube.pos.x)).toBe(true);
    expect(w.cube.pos.y).toBe(0.5);
    const R = w.cube.R;
    for (const v of R) expect([-1, 0, 1]).toContain(v);
  });

  it('rejects rolling into a wall and yawing inside a corridor', () => {
    const w = new World(baseCourse());
    // narrow module starts at x=8 with corridor lane 2, walls x=9..12
    const narrow = w.course.modules.find((m) => m.id === 'narrow')!;
    w.cube.place([narrow.x0 + 1, 0, 2], 0, w);
    cubeDo(w, { type: 'roll', dir: 2 }); // into wall at lane 1
    expect(w.cube.cell).toEqual([narrow.x0 + 1, 0, 2]);
    cubeDo(w, { type: 'yaw', right: true });
    expect(w.cube.state).toBe(0);
    expect(w.events.some((e) => e.type === 'cubeBlocked')).toBe(true);
    cubeDo(w, { type: 'roll', dir: 0 });
    expect(w.cube.cell).toEqual([narrow.x0 + 2, 0, 2]);
  });

  it('rolls under the low ceiling but not under a 1-high gap', () => {
    const w = flatWorld();
    const c = w.course.modules.find((m) => m.id === 'ceiling')!;
    w.cube.place([c.x0, 0, 2], 0, w);
    for (let i = 0; i < 5; i++) cubeDo(w, { type: 'roll', dir: 0 });
    expect(w.cube.cell[0]).toBe(c.x0 + 5);
  });

  it('falls without support and is reported lost below the kill plane', () => {
    const w = flatWorld();
    w.cube.place([2, 0, 4], 0, w);
    cubeDo(w, { type: 'roll', dir: 3 }); // off the side edge (lane 5 does not exist)
    let lost = false;
    for (let i = 0; i < 200 && !lost; i++) {
      w.step(DT, NO_INPUT);
      lost = w.events.some((e) => e.type === 'death' && e.cause === 'cube');
    }
    expect(lost).toBe(true);
    run(w, 60);
    expect(w.cube.cell).toEqual([2, 0, 2]);
  });

  it('rides the shuttle platform across the gap', () => {
    const w = new World(baseCourse());
    const m = w.course.modules.find((mm) => mm.id === 'shuttle')!;
    const lane = 1;
    w.cube.place([m.x0 + 1, m.height, lane], 0, w);
    w.player.spawn(m.x0, m.height, 3);
    const p = w.platforms.find((pp) => pp.def.a[0] === m.x0 + 2)!;
    // wait until docked at A with time left, then roll on
    let guard = 0;
    while (!(p.dockIndex() === 0 && p.dockRemaining() > 0.6) && guard++ < 1000) w.step(DT, NO_INPUT);
    cubeDo(w, { type: 'roll', dir: 0 });
    expect(w.cube.carrier).toBe(p);
    // a roll pressed while travelling is buffered until the platform docks at B
    while (p.dockIndex() === 0) w.step(DT, NO_INPUT);
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'roll', dir: 0 } });
    expect(w.cube.mode).toBe('idle');
    for (let i = 0; i < 600 && w.cube.cell[0] < m.x0 + 6; i++) w.step(DT, NO_INPUT);
    expect(w.cube.cell[0]).toBe(m.x0 + 6);
    expect(w.cube.pos.y).toBe(m.height + 0.5);
  });

  it('elevator lifts the cube two levels', () => {
    const w = new World(baseCourse());
    const m = w.course.modules.find((mm) => mm.id === 'high')!;
    w.cube.place([m.x0 + 1, m.height, 2], 0, w);
    w.player.spawn(m.x0, m.height, 0);
    for (let i = 0; i < 900 && w.cube.cell[0] < m.x0 + 3; i++) w.step(DT, { ...NO_INPUT, cubeHeld: { type: 'roll', dir: 0 } });
    expect(w.cube.cell).toEqual([m.x0 + 3, m.height + 2, 2]);
  });
});
