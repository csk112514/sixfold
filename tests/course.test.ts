import { describe, expect, it } from 'vitest';
import { baseCourse, generateCourse, LANES, MODULES } from '../src/game/course';
import { validateCourse } from '../src/game/solver';
import { World } from '../src/game/world';

describe('courses', () => {
  it('base course is valid (cube reaches goal, launch state exists before the wall)', () => {
    const w = new World(baseCourse());
    const r = validateCourse(w);
    expect(r).toMatchObject({ ok: true });
  });

  it('base course uses every obstacle module', () => {
    const ids = new Set(baseCourse().modules.map((m) => m.id));
    for (const id of ['flat', 'narrow', 'gap', 'high', 'ceiling', 'shuttle', 'hazard', 'wall', 'drop']) expect(ids.has(id as never)).toBe(true);
  });

  it('generation is deterministic per seed', () => {
    expect(JSON.stringify(generateCourse(1234))).toBe(JSON.stringify(generateCourse(1234)));
    expect(JSON.stringify(generateCourse(1234))).not.toBe(JSON.stringify(generateCourse(1235)));
  });

  it('module contracts: full-width entry/exit rows and height chaining', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const c = generateCourse(seed);
      let h = 0;
      for (const m of c.modules) {
        expect(m.height).toBe(h);
        h = m.exitHeight;
        const d = MODULES[m.id];
        expect(m.height).toBeGreaterThanOrEqual(d.minEntryHeight);
        expect(m.height).toBeLessThanOrEqual(d.maxEntryHeight);
        // first and last column fully floored at entry/exit height
        for (const [x, top] of [[m.x0, m.height], [m.x1, m.exitHeight]] as const)
          for (let z = 0; z < LANES; z++) {
            const ok = c.boxes.some((b) => (b.kind === 'ground') && b.max[1] === top && x > b.min[0] && x < b.max[0] && z > b.min[2] && z < b.max[2]);
            expect(ok, `${c.id} ${m.id} x=${x} z=${z}`).toBe(true);
          }
      }
    }
  });

  it('200 seeds all produce solvable courses', () => {
    const fails: string[] = [];
    for (let seed = 1; seed <= 200; seed++) {
      const r = validateCourse(new World(generateCourse(seed)));
      if (!r.ok) fails.push(`${seed}: ${r.reason}`);
    }
    expect(fails).toEqual([]);
  }, 120000);
});
