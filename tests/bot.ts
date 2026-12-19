// 테스트용 자동 플레이어: 실제 시뮬레이션 입력만 써서 경로를 따라가고 위험을 피한다.
// 이 봇이 오래 살아남으면 "공정하게 피할 수 있는 게임"이라는 근거가 된다.
import { FACES, HAZARDS, PLAYER } from '../src/config';
import { Runner, SimInput } from '../src/game/runner';

const HALF = 1.5;

export function botInput(w: Runner): SimInput {
  const c = w.cube;
  const r = w.rider;
  let cube: SimInput['cube'] = null;
  if (!c.busy) {
    const want = w.track.pathLane(c.row + 1);
    if (want !== c.lane && w.track.isSolid(c.row, want)) cube = want < c.lane ? 'left' : 'right';
  }

  // 목표 지점: 떨어질 불덩이에서 먼 곳, 되도록 가운데.
  let best = { u: 0, v: 0, s: -Infinity };
  for (let iu = -4; iu <= 4; iu++)
    for (let iv = -4; iv <= 4; iv++) {
      const u = (iu / 4) * (HALF - 0.55), v = (iv / 4) * (HALF - 0.55);
      let s = -0.15 * Math.hypot(u, v) - 0.08 * Math.hypot(u - r.u, v - r.v);
      for (const f of w.fireballs) {
        const d = Math.hypot(u - f.u, v - f.v);
        if (d < HAZARDS.fireballRadius + PLAYER.radius + 0.35) s -= 10 - d;
      }
      for (const f of w.flames) {
        const d = ((f.axis === 0 ? u : v) - f.pos) * f.sign;
        const me = ((f.axis === 0 ? r.u : r.v) - f.pos) * f.sign;
        if ((me < 0 || !r.grounded) && d > -0.6) s -= 12; // 이미 넘은 불길 쪽으로 다시 가지 않는다
      }
      if (s > best.s) best = { u, v, s };
    }
  const kind = w.topKind;
  const accel = kind === 'ice' ? FACES.ice.accel : PLAYER.groundAccel;
  // 멈추는 데 필요한 거리만큼 미리 감속한다.
  const sp = Math.hypot(r.vu, r.vv);
  const stop = r.grounded && sp > 0 ? (sp / (2 * accel)) : 0;
  const ex = best.u - (r.u + r.vu * stop), ez = best.v - (r.v + r.vv * stop);
  // 원하는 속도 (목표까지 비례), 바람/벨트가 미는 만큼 빼서 입력으로 바꾼다.
  const maxV = PLAYER.moveSpeed * (kind === 'speed' ? FACES.speed.speedMul : 1);
  let dvx = ex * 8, dvz = ez * 8;
  const dl = Math.hypot(dvx, dvz);
  if (dl > maxV) { dvx = (dvx / dl) * maxV; dvz = (dvz / dl) * maxV; }
  const a = w.arrow();
  if (a && (kind === 'wind' || (kind === 'belt' && r.grounded))) {
    const push = kind === 'wind' ? FACES.wind.speed : FACES.belt.speed;
    dvx -= a[0] * push;
    dvz -= a[1] * push;
  }
  let mx = dvx / maxV, mz = dvz / maxV;
  const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }

  // 점프: 불길이 닿기 직전, 가시가 솟기 직전.
  const v0 = PLAYER.jumpVelocity;
  const g = PLAYER.gravity;
  const H = HAZARDS.flameHeight + 0.02;
  const rise = (v0 - Math.sqrt(v0 * v0 - 2 * g * H)) / g;
  let jump = false;
  for (const f of w.flames) {
    const p = f.axis === 0 ? r.u : r.v;
    const dist = (p - f.pos) * f.sign - (PLAYER.radius + 0.05);
    const closing = HAZARDS.flameSpeed - (f.axis === 0 ? r.vu : r.vv) * f.sign;
    const tArrive = Math.max(0, HAZARDS.flameWarn - f.t) + dist / Math.max(1, closing);
    // 공중에서 내려오는 중이면 착지 시간까지 더해서 미리 누른다 (점프 입력은 잠깐 기억된다).
    const land = r.grounded || (kind === 'bounce' && r.h < FACES.bounce.jumpBelow) ? 0 : (r.vh + Math.sqrt(Math.max(0, r.vh * r.vh + 2 * g * r.h))) / g;
    if (dist > -0.2 && tArrive <= land + rise + 1 / 30 && land < 0.1) jump = true;
    // 통통 면에서는 높이 뛰면 오래 떠 있으니 일찍 뛰어도 된다.
    if (kind === 'bounce' && r.h < FACES.bounce.jumpBelow && dist > -0.2 && tArrive < 0.4) jump = true;
  }
  return { moveX: mx, moveZ: mz, jumpPressed: jump, cube };
}

export function runBot(seed: number, maxRows: number, maxTicks = 60 * 600): Runner {
  const w = new Runner(seed);
  while (w.alive && w.rows < maxRows && w.ticks < maxTicks) {
    w.step(1 / 60, botInput(w));
    w.events.length = 0;
  }
  return w;
}
