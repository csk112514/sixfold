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
  const kind = w.riderKind;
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
    // 저절로 튀는 동안에 굴린다: 내려오기 전에 새 윗면 위로 갈 수 있으면 된다.
    const tl = r.grounded ? 0 : (r.vh + Math.sqrt(Math.max(0, r.vh * r.vh + 2 * PLAYER.gravity * Math.max(0, r.h)))) / PLAYER.gravity;
    const need = Math.max(0, Math.hypot(d[0] * CUBE.size - r.u, d[1] * CUBE.size - r.v) - (HALF - 0.7));
    const vmax = PLAYER.moveSpeed * (kind === 'speed' ? FACES.speed.speedMul : 1);
    const ready = tl > CUBE.roll + 0.03 && need / (vmax * 0.9) < tl - 0.08;
    const fireSoon = w.fireballs.some((f) => f.delay - f.t < 0.9);
    // 불길이 있으면 내려앉기 전에 다 지나가는 경우에만 굴린다.
    const flameOk = w.flames.every((f) => Math.max(0, HAZARDS.flameWarn - f.t) + (HALF + 0.4 - f.pos * f.sign) / HAZARDS.flameSpeed < tl - 0.1);
    if (ready && !fireSoon && flameOk) cube = cmd;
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
  if (a && !c.busy && (kind === 'wind' || kind === 'belt')) {
    const push = kind === 'wind' ? FACES.wind.speed : FACES.belt.speed;
    dvx -= a[0] * push;
    dvz -= a[1] * push;
  }
  // 불길: 저절로 튀니까, 불길이 지나갈 때 바닥 근처에 있으면 안 된다.
  // 다음 착지들이 불길 도착 시각과 겹치면 불길이 가는 쪽으로 달려서 늦춘다 (또는 반대로 넘어간다).
  const g = PLAYER.gravity;
  const v0 = PLAYER.jumpVelocity * (kind === 'bounce' ? FACES.bounce.jumpMul : 1);
  const period = (2 * v0) / g;
  const tLand = r.grounded ? 0 : (r.vh + Math.sqrt(Math.max(0, r.vh * r.vh + 2 * g * Math.max(0, r.h)))) / g;
  for (const f of w.flames) {
    const p = f.axis === 0 ? r.u : r.v;
    // 다음 착지 때 불길이 있을 자리. 거기 근처면 불길 뒤쪽(이미 지나간 쪽)으로 비킨다.
    for (let k = 0; k < 2; k++) {
      const t = tLand + k * period;
      const fL = f.pos + f.sign * HAZARDS.flameSpeed * Math.max(0, t - Math.max(0, HAZARDS.flameWarn - f.t));
      if (Math.abs(fL) > HALF + 0.3 || Math.abs(p - fL) > 0.75) continue;
      let want = fL - f.sign * 0.85;
      if (Math.abs(want) > HALF - 0.4) want = fL + f.sign * 0.85;
      want = Math.max(-(HALF - 0.4), Math.min(HALF - 0.4, want));
      const dv = Math.max(-maxV, Math.min(maxV, (want - p) * 10));
      if (f.axis === 0) dvx = dv; else dvz = dv;
      break;
    }
  }
  let mx = dvx / maxV, mz = dvz / maxV;
  const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }
  return { moveX: mx, moveZ: mz, jumpPressed: false, cube };
}

export function runBot(seed: number, maxRows: number, maxTicks = 60 * 900): Runner {
  const w = new Runner(seed);
  while (w.alive && w.rows < maxRows && w.ticks < maxTicks) {
    w.step(1 / 60, botInput(w));
    w.events.length = 0;
  }
  return w;
}
