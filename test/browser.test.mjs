/**
 * Browser smoke test: boots the game in headless Chromium with WebGL enabled,
 * plays a few seconds on each screen, collects console errors, and writes
 * screenshots so the visuals can be inspected.
 */
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import fs from 'node:fs';

const URL = process.env.FC27_URL || 'http://127.0.0.1:5173/';
const OUT = 'test/shots';
fs.mkdirSync(OUT, { recursive: true });

const executablePath = await chromium.executablePath();

/**
 * Launch Chromium ourselves and attach over CDP. Puppeteer's own launcher
 * deadlocks with this container image, but a plain remote-debugging launch
 * plus connect() works reliably.
 */
const { spawn } = await import('node:child_process');
const PORT = 9333 + Math.floor(Math.random() * 400);
const profile = `/tmp/fc27-profile-${Date.now()}`;
const proc = spawn(
  executablePath,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--mute-audio',
    '--hide-scrollbars',
    `--window-size=1440,900`,
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`,
    'about:blank',
  ],
  {
    env: { ...process.env, LD_LIBRARY_PATH: `/tmp/al2023/lib:${process.env.LD_LIBRARY_PATH || ''}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

const waitForDevtools = async (timeoutMs = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('devtools never came up');
};

const version = await waitForDevtools();
console.log('Chromium:', version.Browser);
const browser = await puppeteer.connect({
  browserURL: `http://127.0.0.1:${PORT}`,
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
const errors = [];
const warnings = [];
page.on('console', (m) => {
  const t = m.type();
  const text = m.text();
  if (t === 'error') errors.push(text);
  else if (t === 'warning') warnings.push(text);
});
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));

console.log('Loading', URL);
await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise((r) => setTimeout(r, 2500));

// WebGL sanity
const gl = await page.evaluate(() => {
  const c = document.createElement('canvas');
  const ctx = c.getContext('webgl2') || c.getContext('webgl');
  return ctx ? ctx.getParameter(ctx.VERSION) : null;
});
console.log('WebGL:', gl);

await page.screenshot({ path: `${OUT}/01-menu.png` });
const menuVisible = await page.evaluate(
  () => !document.querySelector('#menu')?.classList.contains('hidden'),
);
console.log('menu visible:', menuVisible);

// check the attract-mode 3D scene is actually drawing content
const drawStats = await page.evaluate(() => {
  const g = window.__fc27;
  if (!g) return { error: 'game not booted' };
  const r = g.world.renderer;
  return {
    frames: g.frame,
    drawCalls: r.info.render.calls,
    triangles: r.info.render.triangles,
    models: g.world.models.length,
    sceneChildren: g.world.scene.children.length,
    bloom: !!g.world.postfx,
    mode: g.mode,
    camera: g.world.camera.position.toArray().map((n) => +n.toFixed(1)),
  };
});
console.log('attract scene:', JSON.stringify(drawStats));

// start a match via the UI
const clicked = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('#menu .btn.primary')].find((b) =>
    b.textContent.includes('Kick Off'),
  );
  if (!btn) return false;
  btn.click();
  return true;
});
console.log('kick off clicked:', clicked);
await new Promise((r) => setTimeout(r, 1500));

// let the intro camera settle and the match run
await new Promise((r) => setTimeout(r, 4000));
await page.screenshot({ path: `${OUT}/02-kickoff.png` });

const afterStart = await page.evaluate(() => {
  const g = window.__fc27;
  const m = g.match;
  return {
    mode: g.mode,
    state: m.state,
    score: m.score,
    controlled: m.controlled?.name,
    ball: [+m.ball.x.toFixed(1), +m.ball.y.toFixed(1), +m.ball.z.toFixed(1)],
    drawCalls: g.world.renderer.info.render.calls,
    triangles: g.world.renderer.info.render.triangles,
    hudVisible: !document.querySelector('#scoreboard').classList.contains('hidden'),
  };
});
console.log('after kick off:', JSON.stringify(afterStart));

// simulate play: hold sprint + shoot a few times
const keys = ['KeyW', 'KeyD'];
for (let i = 0; i < 90; i++) {
  await page.keyboard.down(keys[i % 2]);
  if (i % 12 === 0) {
    await page.keyboard.press('Space');
  }
  if (i % 20 === 5) {
    await page.keyboard.down('KeyJ');
    await new Promise((r) => setTimeout(r, 180));
    await page.keyboard.up('KeyJ');
  }
  await new Promise((r) => setTimeout(r, 60));
  await page.keyboard.up(keys[i % 2]);
}
await page.screenshot({ path: `${OUT}/03-play.png` });

const during = await page.evaluate(() => {
  const g = window.__fc27;
  const m = g.match;
  return {
    clock: +m.clock.toFixed(1),
    state: m.state,
    score: m.score,
    controlled: m.controlled?.name,
    controlledPos: m.controlled ? [+m.controlled.x.toFixed(1), +m.controlled.z.toFixed(1)] : null,
    ballSpeed: +m.ball.speed3.toFixed(1),
    shots: m.stats.home.shots,
    passes: m.stats.home.passes,
    fps: +(g.fpsEstimate(1 / 60)).toFixed(0),
  };
});
console.log('during play:', JSON.stringify(during));

// camera cycles
for (const mode of ['tv', 'closeup', 'broadcast']) {
  await page.keyboard.press('KeyC');
  await new Promise((r) => setTimeout(r, 900));
  await page.screenshot({ path: `${OUT}/04-cam-${mode}.png` });
}
const camMode = await page.evaluate(() => window.__fc27.world.matchCamera.mode);
console.log('camera mode after cycling:', camMode);

// jump to the end of the match and check the result screen
await page.evaluate(() => {
  const m = window.__fc27.match;
  m.clock = m.duration - 0.4;
});
await new Promise((r) => setTimeout(r, 2600));
await page.screenshot({ path: `${OUT}/05-result.png` });
const result = await page.evaluate(() => {
  const g = window.__fc27;
  return {
    mode: g.mode,
    resultVisible: !document.querySelector('#result')?.classList.contains('hidden'),
    resultText: document.querySelector('#result')?.innerText?.slice(0, 220) || '',
    history: JSON.parse(localStorage.getItem('fc27.history.v1') || '[]').length,
  };
});
console.log('result screen:', JSON.stringify(result));

// pause menu
await page.evaluate(() => {
  const b = [...document.querySelectorAll('#result .btn')].find((x) => x.textContent.includes('Main Menu'));
  b?.click();
});
await new Promise((r) => setTimeout(r, 1200));
const backToMenu = await page.evaluate(() => ({
  mode: window.__fc27.mode,
  menu: !document.querySelector('#menu')?.classList.contains('hidden'),
  leaderboardRows: document.querySelectorAll('#menu .board-row').length,
}));
console.log('back to menu:', JSON.stringify(backToMenu));
await page.screenshot({ path: `${OUT}/06-menu-after.png` });

// mobile viewport check
await page.setViewport({ width: 414, height: 896, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await new Promise((r) => setTimeout(r, 800));
await page.evaluate(() => {
  const b = [...document.querySelectorAll('#menu .btn.primary')].find((x) => x.textContent.includes('Kick Off'));
  b?.click();
});
await new Promise((r) => setTimeout(r, 4200));
await page.screenshot({ path: `${OUT}/07-mobile.png` });
const mobile = await page.evaluate(() => ({
  state: window.__fc27.match?.state,
  touchVisible: getComputedStyle(document.querySelector('#touch')).display,
  renderer: window.__fc27.world.renderer.info.render.calls,
}));
console.log('mobile:', JSON.stringify(mobile));

// ---- report ----
const filtered = errors.filter(
  (e) => !/favicon|AudioContext was not allowed|autoplay|Unrecognized feature/i.test(e),
);
console.log('\n--- console errors:', filtered.length);
filtered.slice(0, 12).forEach((e) => console.log('   ERR', e.slice(0, 300)));
console.log('--- warnings:', warnings.length);
warnings.slice(0, 6).forEach((w) => console.log('   WARN', w.slice(0, 200)));

await browser.disconnect();
proc.kill('SIGKILL');

const ok =
  menuVisible &&
  drawStats.drawCalls > 5 &&
  afterStart.mode === 'play' &&
  result.resultVisible &&
  filtered.length === 0;
console.log(ok ? '\n=== BROWSER TEST PASSED ===\n' : '\n=== BROWSER TEST FAILED ===\n');
process.exit(ok ? 0 : 1);
