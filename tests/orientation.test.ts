import { describe, expect, it } from 'vitest';
import {
  FACE_NORMALS, ORIENTATION_COUNT, OPPOSITE_DIR, RollDir, faceFacing, orientationMatrix, rollState,
  topAfterRoll, topFace, toWorld, yawState,
} from '../src/game/orientation';

const DIRS: RollDir[] = [0, 1, 2, 3];

describe('orientation group', () => {
  it('has exactly 24 distinct proper rotations', () => {
    expect(ORIENTATION_COUNT).toBe(24);
    const keys = new Set<string>();
    for (let s = 0; s < 24; s++) {
      const m = orientationMatrix(s);
      keys.add(m.join(','));
      // integer, orthonormal, det = +1
      for (const v of m) expect([-1, 0, 1]).toContain(v);
      const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
      expect(det).toBe(1);
    }
    expect(keys.size).toBe(24);
  });

  it('each state has a unique top face and every face/spin pair occurs once', () => {
    const pairs = new Set<string>();
    for (let s = 0; s < 24; s++) {
      const top = topFace(s);
      const front = faceFacing(s, [0, 0, 1]);
      expect(top).not.toBe(front);
      pairs.add(`${top}:${front}`);
      // the six faces map to six distinct world normals
      const seen = new Set(FACE_NORMALS.map((n) => toWorld(s, n).join(',')));
      expect(seen.size).toBe(6);
    }
    expect(pairs.size).toBe(24);
    for (let f = 0; f < 6; f++) expect([...pairs].filter((p) => p.startsWith(`${f}:`)).length).toBe(4);
  });

  it('rolling 4 times the same way returns to the start orientation', () => {
    for (let s = 0; s < 24; s++)
      for (const d of DIRS) {
        let t = s;
        for (let i = 0; i < 4; i++) t = rollState(t, d);
        expect(t).toBe(s);
      }
  });

  it('yawing 4 times returns, yaw keeps the top face', () => {
    for (let s = 0; s < 24; s++)
      for (const right of [false, true]) {
        let t = s;
        for (let i = 0; i < 4; i++) {
          t = yawState(t, right);
          expect(topFace(t)).toBe(topFace(s));
        }
        expect(t).toBe(s);
        expect(yawState(yawState(s, right), !right)).toBe(s);
      }
  });

  it('roll followed by the opposite roll restores orientation', () => {
    for (let s = 0; s < 24; s++) for (const d of DIRS) expect(rollState(rollState(s, d), OPPOSITE_DIR[d])).toBe(s);
  });

  it('topAfterRoll predicts the new top face', () => {
    for (let s = 0; s < 24; s++) for (const d of DIRS) expect(topFace(rollState(s, d))).toBe(topAfterRoll(s, d));
  });

  it('rolling toward +X brings the -X face to the top', () => {
    expect(topFace(rollState(0, 0))).toBe(1);
    expect(topFace(rollState(0, 1))).toBe(0);
    expect(topFace(rollState(0, 2))).toBe(4); // toward -Z: +Z face comes up
  });

  it('rolls alone reach all 24 orientations', () => {
    const seen = new Set([0]);
    const q = [0];
    while (q.length) {
      const s = q.pop()!;
      for (const d of DIRS) {
        const t = rollState(s, d);
        if (!seen.has(t)) { seen.add(t); q.push(t); }
      }
    }
    expect(seen.size).toBe(24);
  });
});
