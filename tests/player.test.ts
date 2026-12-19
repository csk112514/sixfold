import { describe, expect, it } from 'vitest';
import { FixedLoop } from '../src/core/loop';
import { assemble, baseCourse } from '../src/game/course';
import { CUBE_FACES, FaceKind, faceIndexOfKind } from '../src/game/faces';
import { ORIENTATION_COUNT, topFace, toWorld } from '../src/game/orientation';
import { NO_INPUT, World } from '../src/game/world';
import { PLAYER, FACES } from '../src/config';
import { cubeDo, DT, run } from './helpers';

function flatWorld() {
  return new World(assemble('t', 't', null, [
    { id: 'start', lane: 2, gem: false }, { id: 'flat', lane: 2, gem: false },
    { id: 'flat', lane: 2, gem: false }, { id: 'flat', lane: 2, gem: false }, { id: 'goal', lane: 2, gem: false },
  ]));
}

/** Orientation with the given face on top and (optionally) its arrow pointing along world dir. */
function stateWith(kind: FaceKind, arrow?: [number, number, number]): number {
  const f = faceIndexOfKind(kind);
  for (let s = 0; s < ORIENTATION_COUNT; s++) {
    if (topFace(s) !== f) continue;
    if (!arrow) return s;
    const a = toWorld(s, CUBE_FACES[f].localArrow!);
    if (a[0] === arrow[0] && a[1] === arrow[1] && a[2] === arrow[2]) return s;
  }
  throw new Error('no state');
}

/** Put the player standing on top of the cube. */
function onCube(w: World, x = 0, z = 0) {
  w.player.spawn(w.cube.pos.x + x, w.cube.pos.y + 0.52, w.cube.pos.z + z);
  run(w, 10);
  expect(w.player.grounded).toBe(true);
  expect(w.player.ground?.kind).toBe('cube');
}

describe('player basics', () => {
  it('stands, walks on flat ground and jumps to the expected height', () => {
    const w = flatWorld();
    w.player.spawn(1, 0.3, 2);
    run(w, 30);
    expect(w.player.grounded).toBe(true);
    expect(w.player.pos.y).toBeCloseTo(0, 1);
    w.step(DT, { ...NO_INPUT, jumpPressed: true });
    let apex = 0;
    for (let i = 0; i < 90; i++) { w.step(DT, NO_INPUT); apex = Math.max(apex, w.player.pos.y); }
    const expected = (PLAYER.jumpVelocity ** 2) / (2 * PLAYER.gravity);
    expect(apex).toBeGreaterThan(expected * 0.9);
    expect(apex).toBeLessThan(expected * 1.08);
    expect(w.player.grounded).toBe(true);
  });

  it('jump buffer: jump pressed shortly before landing still fires', () => {
    const w = flatWorld();
    w.player.spawn(1, 0.6, 2);
    // fall ~0.6 units; press jump a few ticks before touching down
    let jumped = false;
    for (let i = 0; i < 40; i++) {
      const press = w.player.pos.y < 0.12 && w.player.pos.y > 0.02 && !w.player.grounded;
      w.step(DT, { ...NO_INPUT, jumpPressed: press && !jumped });
      if (press) jumped = true;
      if (w.player.vy > 5) break;
    }
    expect(jumped).toBe(true);
    expect(w.player.vy).toBeGreaterThan(5);
  });

  it('coyote time: jumping just after walking off an edge works', () => {
    const w = flatWorld();
    w.player.spawn(2, 0, 4.0);
    run(w, 5);
    let left = -1;
    for (let i = 0; i < 60; i++) {
      w.step(DT, { ...NO_INPUT, moveZ: 1 });
      if (!w.player.grounded) { left = i; break; }
    }
    expect(left).toBeGreaterThan(0);
    w.step(DT, { ...NO_INPUT, moveZ: 1 });
    w.step(DT, { ...NO_INPUT, moveZ: 1, jumpPressed: true });
    expect(w.player.vy).toBeGreaterThan(PLAYER.jumpVelocity * 0.8);
  });

  it('can jump from the floor onto the cube top', () => {
    const w = flatWorld();
    w.player.spawn(0.8, 0, 2);
    run(w, 5);
    w.step(DT, { ...NO_INPUT, jumpPressed: true, moveX: 1 });
    for (let i = 0; i < 40; i++) w.step(DT, { ...NO_INPUT, moveX: Math.max(-1, Math.min(1, (2 - w.player.pos.x) * 2)) });
    run(w, 20);
    expect(w.player.ground?.kind).toBe('cube');
    expect(w.player.pos.y).toBeCloseTo(1, 1);
  });

  it('cannot walk through the cube and is never left inside it while it rolls into them', () => {
    const w = flatWorld();
    w.player.spawn(3, 0, 2); // directly in the target cell of a +X roll
    run(w, 5);
    cubeDo(w, { type: 'roll', dir: 0 });
    run(w, 10);
    expect(w.player.penetration({ hash: w.hash, platforms: w.platforms, cube: w.cube })).toBeLessThan(0.05);
    for (let i = 0; i < 60; i++) w.step(DT, { ...NO_INPUT, moveX: -1 });
    expect(w.player.penetration({ hash: w.hash, platforms: w.platforms, cube: w.cube })).toBeLessThan(0.05);
  });

  it('rides the cube while it rolls and yaws without sinking into it', () => {
    const w = flatWorld();
    onCube(w);
    const env = { hash: w.hash, platforms: w.platforms, cube: w.cube };
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'yaw', right: true } });
    let maxPen = 0;
    for (let i = 0; i < 30; i++) { w.step(DT, NO_INPUT); maxPen = Math.max(maxPen, w.player.penetration(env)); }
    expect(maxPen).toBeLessThan(0.05);
    expect(w.player.ground?.kind).toBe('cube');
    // roll with a well-timed jump: land on the new top
    w.step(DT, { ...NO_INPUT, jumpPressed: true });
    run(w, 6);
    w.step(DT, { ...NO_INPUT, cubeCommand: { type: 'roll', dir: 0 } });
    for (let i = 0; i < 60; i++) {
      w.step(DT, { ...NO_INPUT, moveX: Math.sign(w.cube.pos.x - w.player.pos.x) * Math.min(1, Math.abs(w.cube.pos.x - w.player.pos.x) * 3) });
      maxPen = Math.max(maxPen, w.player.penetration(env));
    }
    expect(maxPen).toBeLessThan(0.05);
    expect(w.player.ground?.kind).toBe('cube');
    expect(w.player.pos.x).toBeCloseTo(w.cube.pos.x, 0);
  });
});

describe('face effects (only on contact, once per step)', () => {
  it('boost face carries the player along its arrow', () => {
    const w = flatWorld();
    w.cube.place([5, 0, 2], stateWith('boost', [1, 0, 0]), w);
    onCube(w, -0.3);
    const x0 = w.player.pos.x;
    run(w, 6);
    expect(w.player.activeFace).toBe('boost');
    expect(w.player.pos.x - x0).toBeGreaterThan(FACES.boost.beltSpeed * 6 * DT * 0.8);
  });

  it('turning the cube in place turns the boost direction', () => {
    const w = flatWorld();
    w.cube.place([5, 0, 2], stateWith('boost', [1, 0, 0]), w);
    cubeDo(w, { type: 'yaw', right: false });
    w.player.spawn(5, 1.02, 2.3);
    run(w, 8);
    // yaw left (CCW from above) turns +X into -Z
    expect(w.player.activeFace).toBe('boost');
    expect(2.3 - w.player.pos.z).toBeGreaterThan(0.3);
    expect(Math.abs(w.player.pos.x - 5)).toBeLessThan(0.01);
  });

  it('wind builds up velocity gradually and keeps momentum after leaving', () => {
    const w = flatWorld();
    w.cube.place([5, 0, 2], stateWith('wind', [1, 0, 0]), w);
    onCube(w, -0.35);
    w.step(DT, NO_INPUT);
    const v1 = w.player.ve.x;
    run(w, 5);
    const v2 = w.player.ve.x;
    expect(v1).toBeGreaterThan(0);
    expect(v2).toBeGreaterThan(v1);
    run(w, 40);
    expect(w.player.pos.x).toBeGreaterThan(5.6); // blown off the cube
  });

  it('ice keeps inertia, normal face stops quickly', () => {
    const stopDist = (kind: FaceKind) => {
      const w = flatWorld();
      w.cube.place([5, 0, 2], stateWith(kind), w);
      onCube(w, -0.4);
      w.player.vs.x = 3;
      const x0 = w.player.pos.x;
      for (let i = 0; i < 6; i++) w.step(DT, NO_INPUT);
      return w.player.pos.x - x0;
    };
    expect(stopDist('ice')).toBeGreaterThan(stopDist('normal') * 2);
  });

  it('jump face jumps higher and launches along its arrow', () => {
    const w = flatWorld();
    w.cube.place([5, 0, 2], stateWith('jump', [1, 0, 0]), w);
    onCube(w);
    w.step(DT, { ...NO_INPUT, jumpPressed: true });
    let apex = 0;
    for (let i = 0; i < 40; i++) { w.step(DT, NO_INPUT); apex = Math.max(apex, w.player.pos.y); }
    expect(apex - 1).toBeGreaterThan(3);
    expect(w.player.pos.x).toBeGreaterThan(6);
  });

  it('magnet face refuses walking off its edge; jump releases', () => {
    const w = flatWorld();
    w.cube.place([5, 0, 2], stateWith('magnet'), w);
    onCube(w);
    for (let i = 0; i < 60; i++) w.step(DT, { ...NO_INPUT, moveX: 1 });
    expect(w.player.ground?.kind).toBe('cube');
    expect(w.player.pos.y).toBeCloseTo(1, 1);
    w.step(DT, { ...NO_INPUT, jumpPressed: true, moveX: 1 });
    for (let i = 0; i < 60; i++) w.step(DT, { ...NO_INPUT, moveX: 1 });
    expect(w.player.pos.y).toBeCloseTo(0, 1);
  });

  it('no face effect in the air', () => {
    const w = flatWorld();
    w.cube.place([5, 0, 2], stateWith('boost', [1, 0, 0]), w);
    onCube(w);
    w.step(DT, { ...NO_INPUT, jumpPressed: true });
    let counted = 0;
    const before = w.player.effectApplications;
    for (let i = 0; i < 10; i++) { w.step(DT, NO_INPUT); if (w.player.activeFace) counted++; }
    expect(counted).toBe(0);
    expect(w.player.effectApplications).toBe(before);
  });

  it('effect applied exactly once per step while standing', () => {
    const w = flatWorld();
    w.cube.place([5, 0, 2], stateWith('ice'), w);
    onCube(w);
    const before = w.player.effectApplications;
    run(w, 20);
    expect(w.player.effectApplications - before).toBe(20);
  });
});

describe('moving supports', () => {
  it('platform displacement is applied exactly once (rider moves with the platform)', () => {
    const w = new World(baseCourse());
    const m = w.course.modules.find((mm) => mm.id === 'shuttle')!;
    const p = w.platforms.find((pp) => pp.def.a[0] === m.x0 + 2)!;
    w.cube.place([m.x0 + 7, m.height, 4], 0, w);
    while (!(p.dockIndex() === 0 && p.dockRemaining() > 1)) w.step(DT, NO_INPUT);
    w.player.spawn(p.x, p.top + 0.02, p.z);
    run(w, 3);
    expect(w.player.ground?.kind).toBe('platform');
    const px0 = p.x, x0 = w.player.pos.x;
    let guard = 0;
    while (p.dockIndex() !== 1 && guard++ < 600) w.step(DT, NO_INPUT);
    expect(p.x - px0).toBeCloseTo(3, 3);
    expect(w.player.pos.x - x0).toBeCloseTo(p.x - px0, 2);
  });

  it('jumping off a moving platform inherits its velocity once', () => {
    const w = new World(baseCourse());
    const m = w.course.modules.find((mm) => mm.id === 'shuttle')!;
    const p = w.platforms.find((pp) => pp.def.a[0] === m.x0 + 2)!;
    w.cube.place([m.x0 + 7, m.height, 4], 0, w);
    while (!(p.dockIndex() === 0 && p.dockRemaining() > 1)) w.step(DT, NO_INPUT);
    w.player.spawn(p.x, p.top + 0.02, p.z);
    // wait until mid travel (max speed)
    while (!(p.dockIndex() === -1 && p.x > p.def.a[0] + 1.4)) w.step(DT, NO_INPUT);
    const pv = (p.x - p.prevX) / DT;
    w.step(DT, { ...NO_INPUT, jumpPressed: true });
    expect(w.player.ve.x).toBeCloseTo(pv * PLAYER.platformVelocityInherit, 0);
    const ve = w.player.ve.x;
    w.step(DT, NO_INPUT);
    expect(w.player.ve.x).toBeCloseTo(ve, 5); // not re-applied in the air
  });
});

describe('frame-rate independence', () => {
  function simulate(frameDt: number) {
    const w = flatWorld();
    w.player.spawn(1, 0, 2);
    let t = 0;
    let firstFrame = true;
    let apex = 0;
    let rollEnd = -1;
    const loop = new FixedLoop({
      hz: 60, maxFrameDelta: 0.25, maxStepsPerFrame: 5,
      step: (dt) => {
        w.step(dt, { ...NO_INPUT, moveX: 1, jumpPressed: firstFrame, cubeCommand: firstFrame ? { type: 'roll', dir: 0 } : null });
        firstFrame = false;
        apex = Math.max(apex, w.player.pos.y);
        if (rollEnd < 0 && w.cube.mode === 'idle' && w.cube.cell[0] === 3) rollEnd = w.ticks;
      },
      render: () => {},
    });
    for (t = 0; t <= 1.0; t += frameDt) loop.tick(t);
    return { apex, x: w.player.pos.x, rollEnd };
  }
  it('jump height, distance and roll time match at 30/60/144 fps', () => {
    const a = simulate(1 / 30), b = simulate(1 / 60), c = simulate(1 / 144);
    for (const r of [a, c]) {
      expect(Math.abs(r.apex - b.apex)).toBeLessThan(0.05);
      expect(Math.abs(r.x - b.x)).toBeLessThan(0.2);
      expect(Math.abs(r.rollEnd - b.rollEnd)).toBeLessThanOrEqual(1);
    }
  });
});
