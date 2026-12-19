import { describe, expect, it } from 'vitest';
import { baseCourse, generateCourse } from '../src/game/course';
import { World } from '../src/game/world';
import { Bot } from './bot';

describe('full playthrough through the real simulation', () => {
  it('bot clears the base course without dying', () => {
    const w = new World(baseCourse());
    const bot = new Bot(w);
    try { bot.clear(); } catch (e) { throw new Error(`${(e as Error).message}\n${bot.log.slice(-12).join('\n')}`); }
    expect(w.finished).toBe(true);
    expect(w.deaths).toBe(0);
    expect(w.checkpoint).toBe(w.course.checkpoints.length - 1);
    console.info(`base course bot time ${w.elapsed.toFixed(2)}s, ticks ${bot.ticks}`);
  }, 120000);

  it('bot clears 40 seeded courses', () => {
    const results: string[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const w = new World(generateCourse(seed));
      const bot = new Bot(w);
      try { bot.clear(); results.push(`${seed}: ok ${w.elapsed.toFixed(1)}s`); } catch (e) { results.push(`${seed}: FAIL ${(e as Error).message}`); }
    }
    expect(results.filter((r) => r.includes('FAIL'))).toEqual([]);
  }, 300000);
});
