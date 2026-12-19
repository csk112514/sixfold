import { describe, expect, it } from 'vitest';
import { TRACK } from '../src/config';
import { CENTER_LANE, Track } from '../src/game/track';

describe('track', () => {
  it('is deterministic for a seed', () => {
    const a = new Track(42), b = new Track(42);
    for (let r = 0; r < 300; r++) for (let l = 0; l < TRACK.lanes; l++) expect(a.isSolid(r, l)).toBe(b.isSolid(r, l));
  });

  it('always has a passable path (one side step per row at most)', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const t = new Track(seed);
      expect(t.pathLane(0)).toBe(CENTER_LANE);
      for (let r = 0; r < 400; r++) {
        const p = t.pathLane(r), n = t.pathLane(r + 1);
        expect(Math.abs(n - p)).toBeLessThanOrEqual(1);
        expect(t.isSolid(r, p)).toBe(true);
        expect(t.isSolid(r, n)).toBe(true);
      }
    }
  });

  it('starts with a safe warm-up and gets harder later', () => {
    const t = new Track(7);
    for (let r = 0; r < TRACK.warmupRows; r++)
      for (let l = CENTER_LANE - 1; l <= CENTER_LANE + 1; l++) expect(t.isSolid(r, l)).toBe(true);
    const count = (a: number, b: number) => {
      let n = 0;
      for (let r = a; r < b; r++) for (let l = 0; l < TRACK.lanes; l++) n += t.isSolid(r, l) ? 1 : 0;
      return n;
    };
    expect(count(300, 400)).toBeLessThan(count(6, 106));
  });

  it('has lava gaps on the path lane ahead (the player must steer)', () => {
    let turns = 0;
    const t = new Track(3);
    for (let r = 0; r < 200; r++) if (t.pathLane(r + 1) !== t.pathLane(r)) turns++;
    expect(turns).toBeGreaterThan(30);
  });
});
