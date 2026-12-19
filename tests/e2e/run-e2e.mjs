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

  // Start a run by clicking the menu button (real pointer input).
  await frame.click('text=Play');
  await page.waitForTimeout(300);
  check('a run starts from the menu', (await dbg()).state === 'playing');
  // 검사용: 캐릭터를 윗면 가운데에 세우고, 큐브 조작 검사 동안에는 죽지 않게 한다.
  const calm = () => frame.evaluate(() => {
    const w = window.__sixfold.world();
    w.cube.setup(w.cube.row, w.cube.lane, 0);
    const r = w.rider; r.u = r.v = r.vu = r.vv = r.vh = 0; r.y = w.cube.size; r.grounded = true; r.attached = true;
    w.danger = false;
  });
  const safe = (on) => frame.evaluate((on) => { const w = window.__sixfold.world(); if (on) w.die = () => {}; else delete w.die; }, on);

  // The cube does not roll by itself.
  const r0 = (await dbg()).cube.row;
  await page.waitForTimeout(1500);
  check('the cube stays put until you roll it', (await dbg()).cube.row === r0);
  await safe(true);
  await calm();

  // Scroll prevention + side roll.
  await frame.focus('#app');
  const scroll0 = await page.evaluate(() => window.scrollY);
  const c0 = (await dbg()).cube;
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(500);
  const c1 = (await dbg()).cube;
  check('left arrow rolls the cube one lane sideways', c1.lane === c0.lane - 1 && c1.row === c0.row, `lane ${c0.lane} -> ${c1.lane}, top ${c0.top} -> ${c1.top}`);
  await calm();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(500);
  await calm();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(400);
  const scroll1 = await page.evaluate(() => window.scrollY);
  check('arrows/space do not scroll the host page', scroll1 === scroll0, `scrollY ${scroll0} -> ${scroll1}`);

  // Yaw keeps the cell, changes orientation.
  await calm();
  const c2 = (await dbg()).cube;
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(400);
  const c3 = (await dbg()).cube;
  check('E turns the cube in place', c3.lane === c2.lane && c3.row === c2.row && c3.state !== c2.state, JSON.stringify([c2, c3, (await dbg()).alive, (await dbg()).cause]));
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(400);
  check('Q turns it back', (await dbg()).cube.state === c2.state);

  // Up arrow rolls forward right away.
  const f0 = (await dbg()).cube.row;
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(600);
  check('up arrow rolls forward', (await dbg()).cube.row === f0 + 1);
  await safe(false);

  // Move + jump at the same time while riding.
  await calm();
  const p0 = (await dbg()).rider;
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(40);
  const maxH = frame.evaluate(() => new Promise((res) => {
    let m = 0; const t0 = performance.now();
    const f = () => { m = Math.max(m, window.__sixfold.world().rider.h); if (performance.now() - t0 < 700) requestAnimationFrame(f); else res(m); };
    f();
  }));
  await page.keyboard.press('Space');
  await page.waitForTimeout(60);
  await page.keyboard.up('KeyA');
  const air = { rider: { h: await maxH } };
  await page.waitForTimeout(500);
  const p1 = (await dbg()).rider;
  check('move + jump on top of the cube', p1.u < p0.u - 0.3 && air.rider.h > 0.2 && p1.attached,
    `u ${p0.u.toFixed(2)} -> ${p1.u.toFixed(2)}, h mid-jump ${air.rider.h.toFixed(2)}`);
  await page.screenshot({ path: join(outDir, '02-play.png') });

  // Esc pauses, blur pauses and clears input.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const pausedAt = (await dbg()).ticks;
  await page.waitForTimeout(400);
  const pd = await dbg();
  check('Esc pauses and the simulation stops', pd.state === 'paused' && pd.ticks === pausedAt);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  check('Esc resumes', (await dbg()).state === 'playing');
  await frame.evaluate(() => { const r = window.__sixfold.world().rider; r.u = 0; r.v = 0; r.vu = 0; r.vv = 0; });
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(60);
  await frame.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(100);
  check('focus loss pauses the game', (await dbg()).state === 'paused');
  await page.keyboard.up('KeyD');
  await frame.click('text=Resume');
  await page.waitForTimeout(200);
  const pu = (await dbg()).rider.u;
  await page.waitForTimeout(300);
  check('input is cleared after focus loss (no stuck key)', Math.abs((await dbg()).rider.u - pu) < 0.05 && (await dbg()).alive);

  // The rider is not carried: roll without moving and you are left behind into the lava.
  await calm();
  const before = await dbg();
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(150);
  const mid = await dbg();
  check('rolling does not carry the rider', Math.abs(mid.rider.z - before.rider.z) < 1e-6 && Math.abs(mid.rider.x - before.rider.x) < 1e-6,
    `z ${before.rider.z.toFixed(2)} -> ${mid.rider.z.toFixed(2)}`);
  await page.waitForTimeout(1800);

  // Resize: canvas follows the iframe size.
  await page.evaluate(() => { const f = document.getElementById('game'); f.style.width = '640px'; f.style.height = '720px'; });
  await page.waitForTimeout(500);
  const rs = await dbg();
  const dpr = await frame.evaluate(() => Math.min(window.devicePixelRatio, 1.5));
  check('canvas resizes with its container', Math.abs(rs.canvas.w - 640 * dpr) <= 2 && Math.abs(rs.canvas.h - 720 * dpr) <= 2, `${rs.canvas.w}x${rs.canvas.h}`);
  await page.screenshot({ path: join(outDir, '03-resized.png') });
  await page.evaluate(() => { const f = document.getElementById('game'); f.style.width = '960px'; f.style.height = '540px'; });
  await page.waitForTimeout(300);

  const go = await dbg();
  check('left behind = into the lava (game over)', go.state === 'over' && go.cause === 'fell', `${go.state} ${go.cause}`);
  const overShown = await frame.isVisible('text=Game Over');
  const saved = await frame.evaluate(() => localStorage.getItem('sixfold.run.v1'));
  check('game over screen shows and best is saved', overShown && !!saved && JSON.parse(saved).best === go.score && go.score > 0, saved || 'none');
  await page.screenshot({ path: join(outDir, '04-over.png') });

  await frame.click('text=Retry');
  await page.waitForTimeout(300);
  const rt = await dbg();
  check('Retry starts a new run', rt.state === 'playing' && rt.rows === 0 && rt.alive);

  // Reload: best survives and shows on the menu.
  await frame.evaluate(() => location.reload());
  await page.waitForTimeout(1500);
  const frame2 = await (await page.$('#game')).contentFrame();
  await frame2.waitForFunction(() => !!window.__sixfold);
  const bestText = await frame2.textContent('.best');
  check('best persists after reload', bestText.includes(String(go.score)), bestText);
  await frame2.click('text=Play');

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
  await p2.click('text=Play');
  await p2.keyboard.press('ArrowRight');
  await p2.waitForTimeout(500);
  const s2 = await p2.evaluate(() => window.__sixfold.debug());
  check('playable with storage blocked', s2.state === 'playing' && s2.cube.lane === 4 && errs2.length === 0, errs2.join(';'));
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
