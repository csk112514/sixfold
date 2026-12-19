import { SIM } from '../src/config';
import type { CubeCommand } from '../src/game/cube';
import { World, SimInput, NO_INPUT } from '../src/game/world';

export const DT = 1 / SIM.hz;

export function run(w: World, ticks: number, input: Partial<SimInput> = {}): void {
  for (let i = 0; i < ticks; i++) w.step(DT, { ...NO_INPUT, ...input });
}

/** Issue a cube command and run until the cube is idle again. */
export function cubeDo(w: World, cmd: CubeCommand, maxTicks = 240): void {
  w.step(DT, { ...NO_INPUT, cubeCommand: cmd });
  let n = 0;
  while ((w.cube.busy || w.cube.buffer) && n++ < maxTicks) w.step(DT, NO_INPUT);
}

export function settle(w: World, ticks = 30): void {
  run(w, ticks);
}
