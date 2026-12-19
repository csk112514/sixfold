// 테스트용 자동 플레이어: 실제 시뮬레이션 입력만 써서 경로를 따라가고 위험을 피한다.
// 큐브는 저절로 구르지 않으므로, 굴릴 방향 쪽 가장자리로 먼저 가서 굴리고 같이 달려간다.
import { CUBE, FACES, HAZARDS, PLAYER } from '../src/config';
import { ROLL_DIRS } from '../src/game/orientation';
import { CubeCmd, Runner, SimInput } from '../src/game/runner';
import { laneX, rowZ } from '../src/game/track';

const HALF = CUBE.size / 2;

export function botInput(w: Runner): SimInput {
  const c = w.cube;
  const r = w.rider;
  const kind = w.topKind;
  let cube: CubeCmd | null = null;

  // 목표 지점 (큐브 중심 기준 상대 좌표)
  let tu = 0, tv = 0;
  if (c.busy && c.mode === 'roll') {
    const d = ROLL_DIRS[c.dir];
    tu = laneX(c.lane + d[0]) - c.pos.x;
    tv = rowZ(c.row - d[2]) - c.pos.z;
  } else if (!c.busy) {
    const want = w.track.pathLane(c.row + 1);
    const cmd: CubeCmd = want < c.lane ? 'left' : want > c.lane ? 'right' : 'forward';
    const d = cmd === 'left' ? [-1, 0] : cmd === 'right' ? [1, 0] : [0, -1];
    tu = d[0] * 0.95;
    tv = d[1] * 0.95;
    const ready = Math.hypot(r.u - tu, r.v - tv) < 0.3 && (r.grounded || r.h < 0.3) && Math.hypot(r.vu, r.vv) < 3;
    const fireSoon = w.fireballs.some((f) => f.delay - f.t < 0.9);
    if (ready && !fireSoon && w.flames.length === 0) cube = cmd;
  }

  // 불덩이를 피해 목표 근처에서 가장 안전한 곳
  let best = { u: tu, v: tv, s: -Infinity };
  for (let iu = -4; iu <= 4; iu++)
    for (let iv = -4; iv <= 4; iv++) {
      const u = tu + (iu / 4) * 1.2, v = tv + (iv / 4) * 1.2;
      if (!c.busy && (Math.abs(u) > HALF - 0.4 || Math.abs(v) > HALF - 0.4)) continue;
      let s = -0.6 * Math.hypot(u - tu, v - tv);
      for (const f of w.fireballs) {
        const dd = Math.hypot(u - f.u, v - f.v);
        if (dd < HAZARDS.fireballRadius + PLAYER.radius + 0.35) s -= 10 - dd;
      }
      for (const f of w.flames) {
        const d = ((f.axis === 0 ? u : v) - f.pos) * f.sign;
        const me = ((f.axis === 0 ? r.u : r.v) - f.pos) * f.sign;
        if ((me < 0 || !r.grounded) && d > -0.6) s -= 12;
      }
      if (s > best.s) best = { u, v, s };
    }

  const accel = kind === 'ice' ? FACES.ice.accel : PLAYER.groundAccel;
  const sp = Math.hypot(r.vu, r.vv);
  const stop = r.grounded && sp > 0 && !c.busy ? sp / (2 * accel) : 0;
  const ex = best.u - (r.u + r.vu * stop), ez = best.v - (r.v + r.vv * stop);
  const maxV = PLAYER.moveSpeed * (kind === 'speed' ? FACES.speed.speedMul : 1);
  let dvx = ex * 8, dvz = ez * 8;
  // 구르는 중에는 큐브와 같이 움직여야 하니 큐브 속도를 더한다.
  if (c.busy) { dvx += (c.pos.x - c.prevPos.x) * 60; dvz += (c.pos.z - c.prevPos.z) * 60; }
  const dl = Math.hypot(dvx, dvz);
  if (dl > maxV) { dvx = (dvx / dl) * maxV; dvz = (dvz / dl) * maxV; }
  const a = w.arrow();
  if (a && !c.busy && (kind === 'wind' || (kind === 'belt' && r.grounded))) {
    const push = kind === 'wind' ? FACES.wind.speed : FACES.belt.speed;
    dvx -= a[0] * push;
    dvz -= a[1] * push;
  }
  let mx = dvx / maxV, mz = dvz / maxV;
  const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }

  // 점프: 불길이 닿기 직전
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
    const gf = PLAYER.fallGravity;
    const land = r.grounded || (kind === 'bounce' && r.h < FACES.bounce.jumpBelow) ? 0 : (r.vh + Math.sqrt(Math.max(0, r.vh * r.vh + 2 * gf * r.h))) / gf;
    if (dist > -0.2 && tArrive <= land + rise + 1 / 30 && land < 0.1) jump = true;
    if (kind === 'bounce' && r.h < FACES.bounce.jumpBelow && dist > -0.2 && tArrive < 0.4) jump = true;
  }
  return { moveX: mx, moveZ: mz, jumpPressed: jump, cube };
}

export function runBot(seed: number, maxRows: number, maxTicks = 60 * 900): Runner {
  const w = new Runner(seed);
  while (w.alive && w.rows < maxRows && w.ticks < maxTicks) {
    w.step(1 / 60, botInput(w));
    w.events.length = 0;
  }
  return w;
}
