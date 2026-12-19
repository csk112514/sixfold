// Browser end-to-end check of the built dist/ (run `npm run build` first).
// Serves dist/ under a sub-path and inside an iframe on a scrolling host page, then drives the
// game with real keyboard events. Usage: node tests/e2e/run-e2e.mjs [chromePath]
import { createServer } from 'node:http';
import { readFile, mkdir, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(root, 'dist');
const outDir = join(root, 'tests/e2e/out');
await mkdir(outDir, { recursive: true });
const SUB = '/games/sixfold/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };

const host = `<!doctype html><html><body style="margin:0;font-family:sans-serif">
<div style="height:300px;background:#ddd">host page header</div>
<iframe id="game" src="${SUB}index.html" style="width:960px;height:540px;border:0;display:block"></iframe>
<div style="height:2000px;background:linear-gradient(#eee,#999)">long content to make the host scroll</div>
</body></html>`;

const server = createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/' || url === '/host.html') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(host);
  }
  if (!url.startsWith(SUB)) { res.writeHead(404); return res.end('not found'); }
  const file = normalize(join(dist, url.slice(SUB.length) || 'index.html'));
  if (!file.startsWith(dist)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const executablePath = process.argv[2] || process.env.CHROME_PATH || undefined;
const browser = await chromium.launch({
  executablePath,
  channel: executablePath ? undefined : 'chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const errors = [];

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const t0 = Date.now();
  await page.goto(`${base}/host.html`);
  const frameEl = await page.waitForSelector('#game');
  const frame = await frameEl.contentFrame();
  await frame.waitForFunction(() => !!window.__sixfold, null, { timeout: 20000 });
  check('loads from a sub-path inside an iframe', true, `${Date.now() - t0} ms`);
  const dbg = () => frame.evaluate(() => window.__sixfold.debug());
  check('starts at the main menu', (await dbg()).state === 'menu');
  await page.screenshot({ path: join(outDir, '01-menu.png') });

  // Start the base course by clicking the menu button (real pointer input).
  await frame.click('text=기본 코스');
  await page.waitForTimeout(300);
  check('base course starts from the menu', (await dbg()).state === 'playing');

  // Scroll prevention: arrow keys / space must not scroll the host page while the game has focus.
  await frame.focus('#app');
  const scroll0 = await page.evaluate(() => window.scrollY);
  const c0 = (await dbg()).cube;
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(500);
  const c1 = (await dbg()).cube;
  check('arrow key rolls the cube one cell', c1.cell[0] === c0.cell[0] + 1, `${c0.cell} -> ${c1.cell}, top ${c0.top} -> ${c1.top}`);
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(400);
  const scroll1 = await page.evaluate(() => window.scrollY);
  check('arrows/space do not scroll the host page', scroll1 === scroll0, `scrollY ${scroll0} -> ${scroll1}`);

  // Yaw keeps the cell, changes orientation.
  const c2 = (await dbg()).cube;
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(350);
  const c3 = (await dbg()).cube;
  check('E rotates in place', c3.cell.join() === c2.cell.join() && c3.state !== c2.state);
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(350);
  check('Q undoes E', (await dbg()).cube.state === c2.state);

  // Simultaneous input: hold D (move) while pressing ArrowRight (roll) and Space (jump).
  const p0 = (await dbg()).player;
  const cb = (await dbg()).cube.cell[0];
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(80);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  const air = await dbg();
  await page.waitForTimeout(350);
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(300);
  const p1 = (await dbg()).player;
  const ca = (await dbg()).cube.cell[0];
  check('move + jump + roll at the same time', p1.x > p0.x + 0.5 && ca === cb + 1 && !air.player.grounded,
    `player x ${p0.x.toFixed(2)} -> ${p1.x.toFixed(2)}, airborne mid-way: ${!air.player.grounded}, cube x ${cb} -> ${ca}`);
  check('timer runs after first input', (await dbg()).elapsed > 0.5);
  await page.screenshot({ path: join(outDir, '02-play.png') });

  // Held arrow repeats rolls; R returns to the checkpoint (start).
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1000);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(400);
  const held = (await dbg()).cube.cell[0];
  check('holding an arrow keeps rolling', held >= ca + 2, `cube x ${ca} -> ${held}`);
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(200);
  const r = await dbg();
  const cpX = await frame.evaluate((i) => (i < 0 ? 2 : window.__sixfold.world().course.checkpoints[i].x), r.checkpoint);
  check('R restarts at the last checkpoint', r.cube.cell[0] === cpX && r.cube.mode === 'idle' && Math.abs(r.player.x - (cpX - 1)) < 0.6,
    `checkpoint ${r.checkpoint + 1}, cube ${r.cube.cell}, player x ${r.player.x.toFixed(2)}`);

  // Falling off kills and respawns.
  await frame.evaluate(() => { const w = window.__sixfold.world(); w.player.spawn(2, 0.05, 4.4); });
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(1600);
  await page.keyboard.up('KeyS');
  const fell = await dbg();
  check('falling off the course costs a life and respawns', fell.deaths >= 1 && fell.player.y > -1, `deaths ${fell.deaths}, y ${fell.player.y.toFixed(2)}`);

  // Esc pauses, blur pauses and clears input.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const pausedAt = (await dbg()).elapsed;
  await page.waitForTimeout(400);
  const pd = await dbg();
  check('Esc pauses and the timer stops', pd.state === 'paused' && Math.abs(pd.elapsed - pausedAt) < 1e-6);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  check('Esc resumes', (await dbg()).state === 'playing');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(100);
  await frame.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(100);
  const blurred = await dbg();
  check('focus loss pauses the game', blurred.state === 'paused');
  await page.keyboard.up('KeyD');
  await frame.click('text=계속하기 (Esc)');
  await page.waitForTimeout(200);
  const px = (await dbg()).player.x;
  await page.waitForTimeout(300);
  check('input is cleared after focus loss (no stuck key)', Math.abs((await dbg()).player.x - px) < 0.05);

  // Resize: canvas follows the iframe size.
  await page.evaluate(() => { const f = document.getElementById('game'); f.style.width = '640px'; f.style.height = '720px'; });
  await page.waitForTimeout(500);
  const rs = await dbg();
  const dpr = await frame.evaluate(() => Math.min(window.devicePixelRatio, 1.5));
  check('canvas resizes with its container', Math.abs(rs.canvas.w - 640 * dpr) <= 2 && Math.abs(rs.canvas.h - 720 * dpr) <= 2, `${rs.canvas.w}x${rs.canvas.h}`);
  await page.screenshot({ path: join(outDir, '03-resized.png') });
  await page.evaluate(() => { const f = document.getElementById('game'); f.style.width = '960px'; f.style.height = '540px'; });
  await page.waitForTimeout(300);

  // Clear the course quickly by placing cube and player in the goal zone; record must be saved.
  await frame.evaluate(() => {
    const w = window.__sixfold.world();
    const g = w.course.goal;
    w.cube.place([g.x0 + 1, g.height, 2], w.cube.state, w);
    w.player.spawn(g.x0 + 1, g.height + 0.05, 3.2);
  });
  await page.waitForTimeout(500);
  const cl = await dbg();
  const saved = await frame.evaluate(() => localStorage.getItem('sixfold.records.v1'));
  check('reaching the goal with cube and player clears the course', cl.state === 'cleared');
  check('record saved to localStorage', !!saved && JSON.parse(saved).base?.clears >= 1, saved || 'none');
  await page.screenshot({ path: join(outDir, '04-clear.png') });

  // Reload: record survives, main menu lists it.
  await frame.evaluate(() => location.reload());
  await page.waitForTimeout(1500);
  const frame2 = await (await page.$('#game')).contentFrame();
  await frame2.waitForFunction(() => !!window.__sixfold);
  const recText = await frame2.textContent('.records');
  check('record persists after reload', recText.includes('기본 코스'), recText.replace(/\s+/g, ' ').slice(0, 80));

  // Seeded course from the menu.
  await frame2.fill('input.seed', '4242');
  await frame2.click('text=시드 코스');
  await page.waitForTimeout(400);
  const sd = await frame2.evaluate(() => window.__sixfold.debug());
  check('seeded course starts from the menu', sd.state === 'playing' && sd.course === 'seed-4242');

  // Performance sample (software rendering in CI; real GPUs will be faster).
  await frame2.focus('#app');
  await page.waitForTimeout(2500);
  const perf = await frame2.evaluate(() => window.__sixfold.debug());
  check('draw calls within budget (<=100)', perf.drawCalls <= 100, `${perf.drawCalls} draw calls, ${perf.fps.toFixed(1)} fps (SwiftShader)`);

  // Storage blocked: game must still run.
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  });
  const errs2 = [];
  p2.on('pageerror', (e) => errs2.push(e.message));
  await p2.goto(`${base}${SUB}index.html`);
  await p2.waitForFunction(() => !!window.__sixfold);
  await p2.click('text=기본 코스');
  await p2.keyboard.press('ArrowRight');
  await p2.waitForTimeout(500);
  const s2 = await p2.evaluate(() => window.__sixfold.debug());
  const note = await p2.evaluate(() => document.querySelector('.note')?.textContent || '');
  check('playable with storage blocked', s2.state === 'playing' && s2.cube.cell[0] === 3 && errs2.length === 0, `${note || 'no note'} ${errs2.join(';')}`);
  await ctx2.close();

  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  server.close();
}

const distSize = async () => {
  const { readdir } = await import('node:fs/promises');
  const { gzipSync } = await import('node:zlib');
  let raw = 0, gz = 0;
  const walk = async (d) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else { const b = await readFile(p); raw += b.length; gz += gzipSync(b).length; }
    }
  };
  await walk(dist);
  return { raw, gz };
};
const size = await distSize();
console.log(`dist size: ${(size.raw / 1024).toFixed(1)} KB raw, ${(size.gz / 1024).toFixed(1)} KB gzip`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
await stat(outDir);
process.exit(failed.length ? 1 : 0);
