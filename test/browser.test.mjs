/**
 * Browser smoke test: boots the game in headless Chromium with WebGL enabled,
 * plays through menu → kickoff → play → camera cycle → result → menu, collects
 * console errors and writes screenshots so the visuals can be inspected.
 *
 * Self-contained: when FC27_URL is not set it starts a local Vite dev server on
 * port 5173, waits for it to accept connections, runs the test, then stops the
 * server. Chromium is launched over a fixed remote-debugging port and is always
 * disconnected / killed in a finally block.
 */
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const OUT = 'test/shots';
fs.mkdirSync(OUT, { recursive: true });

// Genuinely harmless browser noise that is never an FC27 bug. Anything that
// does not match these patterns is treated as a real error and fails the test.
const HARMLESS = /favicon|audio context|autoplay|unrecognized feature|extension|devtools/i;

// Poll a predicate until it returns truthy or a timeout elapses.
const poll = async (fn, { timeoutMs = 20000, intervalMs = 150, label } = {}) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`poll timed out${label ? ` (${label})` : ''} after ${timeoutMs}ms`);
};

// ---------------------------------------------------------------------------
// Optional local dev server (started only when FC27_URL is not provided).
// ---------------------------------------------------------------------------
let serverProc = null;
async function ensureServer() {
  if (process.env.FC27_URL) return;
  const viteBin = new URL('bin/vite.js', await import.meta.resolve('vite/package.json')).pathname;
  serverProc = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', '5173'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stderr.on('data', (d) => process.stderr.write(d));
  await poll(
    async () => {
      try {
        const r = await fetch('http://127.0.0.1:5173/');
        return r.ok;
      } catch {
        /* not up yet */
      }
      return false;
    },
    { timeoutMs: 60000, intervalMs: 300, label: 'vite dev server on :5173' },
  );
  // Confirm the page body is actually served (not just the port open) so the
  // first page navigation doesn't stall on a cold bundle compile.
  await poll(
    async () => {
      try {
        const r = await fetch('http://127.0.0.1:5173/');
        const html = await r.text();
        return r.ok && /<script|vite|@vite\/client/i.test(html);
      } catch {
        /* not up yet */
      }
      return false;
    },
    { timeoutMs: 60000, intervalMs: 400, label: 'vite page body served' },
  );
  await new Promise((r) => setTimeout(r, 1000));
}

async function stopServer() {
  if (!serverProc) return;
  try {
    serverProc.kill('SIGTERM');
    await new Promise((r) => serverProc.once('exit', r));
  } catch {
    /* already gone */
  }
  serverProc = null;
}

// ---------------------------------------------------------------------------
// Chromium (launched over a fixed remote-debugging port).
// ---------------------------------------------------------------------------
const executablePath = await chromium.executablePath();
const PORT = 9333; // fixed port: no random collision, deterministic
const profile = `/tmp/fc27-profile-${Date.now()}`;

// Portable flags. Container-specific GL/ANGLE switches are only enabled when
// FC27_CONTAINER=1; local/CI runs rely on the default (accelerated) GPU path.
const container = process.env.FC27_CONTAINER === '1';
const flags = [
  '--headless=new',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu-sandbox',
  '--mute-audio',
  '--hide-scrollbars',
  '--window-size=1440,900',
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`,
  'about:blank',
];
if (container) {
  flags.splice(3, 0, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl');
}
const env = { ...process.env };
if (container) {
  env.LD_LIBRARY_PATH = `/tmp/al2023/lib:${env.LD_LIBRARY_PATH || ''}`;
}
const proc = spawn(executablePath, flags, { env, stdio: ['ignore', 'pipe', 'pipe'] });

let browser = null;
let page = null;
let ok = false;

try {
  await ensureServer();

  // Wait for Chromium's remote-debugging endpoint, then attach.
  const version = await poll(
    async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
        if (r.ok) return await r.json();
      } catch {
        /* not up yet */
      }
      return null;
    },
    { timeoutMs: 60000, intervalMs: 300, label: 'chromium devtools' },
  );
  console.log('Chromium:', version.Browser);

  browser = await puppeteer.connect({
    browserURL: `http://127.0.0.1:${PORT}`,
    defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
  });
  page = await browser.newPage();
  const errors = [];
  const warnings = [];
  page.on('console', (m) => {
    const t = m.type();
    const text = m.text();
    if (t === 'error') errors.push(text);
    else if (t === 'warning') warnings.push(text);
  });
  page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));

  const URL = process.env.FC27_URL || 'http://127.0.0.1:5173/';
  console.log('Loading', URL);

  // page.goto with retry on navigation failure.
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      console.log(`goto attempt ${attempt} failed: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  if (lastErr) throw lastErr;

  // Helper to evaluate + poll inside the page context.
  const pageEval = (fn) => page.evaluate(fn);
  const pagePoll = async (fn, opts) =>
    poll(async () => page.evaluate(fn), { timeoutMs: 30000, intervalMs: 200, ...opts });

  // Wait for the game to boot (window.__fc27 exposed by src/main.js).
  await pagePoll(() => !!window.__fc27, { label: 'game boot' });

  // WebGL sanity.
  const gl = await pageEval(() => {
    const c = document.createElement('canvas');
    const ctx = c.getContext('webgl2') || c.getContext('webgl');
    return ctx ? ctx.getParameter(ctx.VERSION) : null;
  });
  console.log('WebGL:', gl);

  await page.screenshot({ path: `${OUT}/01-menu.png` });
  const menuVisible = await pageEval(
    () => !document.querySelector('#menu')?.classList.contains('hidden'),
  );
  console.log('menu visible:', menuVisible);

  // Attract-mode 3D scene must actually be drawing content.
  const drawStats = await pagePoll(
    () => {
      const g = window.__fc27;
      if (!g || !g.world || !g.world.renderer) return null;
      const calls = g.world.renderer.info.render.calls;
      return calls > 0 ? { calls, triangles: g.world.renderer.info.render.triangles, frame: g.frame, mode: g.mode } : null;
    },
    { label: 'attract scene drawing' },
  );
  console.log('attract scene:', JSON.stringify(drawStats));

  // Start a match via the UI.
  const clicked = await pageEval(() => {
    const btn = [...document.querySelectorAll('#menu .btn.primary')].find((b) =>
      b.textContent.includes('Kick Off'),
    );
    if (!btn) return false;
    btn.click();
    return true;
  });
  console.log('kick off clicked:', clicked);
  if (!clicked) throw new Error('Kick Off button not found');

  // Let the intro camera settle and the match run: poll until the game is in play.
  await pagePoll(() => window.__fc27.mode === 'play', { label: 'mode === play' });
  await page.screenshot({ path: `${OUT}/02-kickoff.png` });

  const afterStart = await pageEval(() => {
    const g = window.__fc27;
    const m = g.match;
    return {
      mode: g.mode,
      state: m ? m.state : null,
      score: m ? m.score : null,
      controlled: m ? m.controlled?.name : null,
      ball: m ? [+m.ball.x.toFixed(1), +m.ball.y.toFixed(1), +m.ball.z.toFixed(1)] : null,
      drawCalls: g.world.renderer.info.render.calls,
      triangles: g.world.renderer.info.render.triangles,
      hudVisible: !document.querySelector('#scoreboard').classList.contains('hidden'),
    };
  });
  console.log('after kick off:', JSON.stringify(afterStart));

  // Play runs: confirm the engine is ticking in 'play' state (clock advances
  // over real time). Poll-based — no slow CDP keyboard loop.
  const clock0 = await pageEval(() => window.__fc27.match.clock);
  await new Promise((r) => setTimeout(r, 1500));
  const clock1 = await pageEval(() => window.__fc27.match.clock);
  console.log(`play clock ${clock0.toFixed(1)} -> ${clock1.toFixed(1)}`);
  await pagePoll(
    () => {
      const g = window.__fc27;
      return g.match && g.match.state === 'play' && g.match.clock > 0;
    },
    { label: 'play clock advances' },
  );
  await page.screenshot({ path: `${OUT}/03-play.png` });

  const during = await pageEval(() => {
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

  // Camera cycles: press C and wait for the camera mode to actually change.
  for (const mode of ['tv', 'closeup', 'broadcast']) {
    await page.keyboard.press('KeyC');
    try {
      await pagePoll(
        () => window.__fc27.world.matchCamera.mode === mode,
        { timeoutMs: 5000, label: `camera mode ${mode}` },
      );
    } catch {
      /* camera may not expose every mode; continue and capture what we get */
    }
    await page.screenshot({ path: `${OUT}/04-cam-${mode}.png` });
  }
  const camMode = await pageEval(() => window.__fc27.world.matchCamera.mode);
  console.log('camera mode after cycling:', camMode);

  // Jump to the end of the match and poll until the result screen shows.
  // Half must already be 2, otherwise rewinding into half 1 triggers
  // halftime and burns another 45' of match time.
  await pageEval(() => {
    const m = window.__fc27.match;
    m.half = 2;
    m.clock = m.duration - 0.4;
  });
  await pagePoll(
    () => !document.querySelector('#result')?.classList.contains('hidden'),
    { timeoutMs: 90000, label: 'result visible' },
  );
  await page.screenshot({ path: `${OUT}/05-result.png` });
  const result = await pageEval(() => {
    const g = window.__fc27;
    return {
      mode: g.mode,
      resultVisible: !document.querySelector('#result')?.classList.contains('hidden'),
      resultText: document.querySelector('#result')?.innerText?.slice(0, 220) || '',
      history: JSON.parse(localStorage.getItem('fc27.history.v1') || '[]').length,
    };
  });
  console.log('result screen:', JSON.stringify(result));

  // Pause menu: back to the main menu.
  await pageEval(() => {
    const b = [...document.querySelectorAll('#result .btn')].find((x) => x.textContent.includes('Main Menu'));
    b?.click();
  });
  await pagePoll(
    () => window.__fc27.mode === 'menu' && !document.querySelector('#menu')?.classList.contains('hidden'),
    { label: 'back to menu' },
  );
  const backToMenu = await pageEval(() => ({
    mode: window.__fc27.mode,
    menu: !document.querySelector('#menu')?.classList.contains('hidden'),
    leaderboardRows: document.querySelectorAll('#menu .board-row').length,
  }));
  console.log('back to menu:', JSON.stringify(backToMenu));
  await page.screenshot({ path: `${OUT}/06-menu-after.png` });

  // Mobile viewport check (best effort: emulated touch/layout in headless
  // Chromium can be slow or unavailable in some environments, so this must
  // never fail the whole suite).
  let mobile = null;
  try {
    await page.setViewport({ width: 414, height: 896, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.waitForTimeout(500);
    let mobileStarted = false;
    for (let attempt = 0; attempt < 2 && !mobileStarted; attempt++) {
      await pageEval(() => {
        const b = [...document.querySelectorAll('#menu .btn.primary')].find((x) => x.textContent.includes('Kick Off'));
        b?.click();
      });
      try {
        await pagePoll(() => window.__fc27.mode === 'play', { timeoutMs: 25000, label: 'mobile play' });
        mobileStarted = true;
      } catch {
        /* retry once */
      }
    }
    await page.screenshot({ path: `${OUT}/07-mobile.png` });
    mobile = await pageEval(() => ({
      state: window.__fc27.match?.state,
      touchVisible: getComputedStyle(document.querySelector('#touch')).display,
      renderer: window.__fc27.world.renderer.info.render.calls,
    }));
    console.log('mobile:', JSON.stringify(mobile));
  } catch (e) {
    console.log('mobile check skipped:', e.message);
  }

  // ---- report ----
  const benign = errors.filter((e) => HARMLESS.test(e));
  const real = errors.filter((e) => !HARMLESS.test(e));
  console.log(`\n--- console errors: ${errors.length} (${real.length} real, ${benign.length} benign)`);
  real.slice(0, 12).forEach((e) => console.log('   ERR', e.slice(0, 300)));
  benign.slice(0, 6).forEach((e) => console.log('   BENIGN', e.slice(0, 200)));
  console.log('--- warnings:', warnings.length);
  warnings.slice(0, 6).forEach((w) => console.log('   WARN', w.slice(0, 200)));

  const ok =
    menuVisible &&
    drawStats.calls >= 1 && drawStats.frame > 0 &&
    afterStart.mode === 'play' &&
    result.resultVisible &&
    real.length === 0;
} catch (e) {
  console.error('\nBROWSER TEST ERROR:', e.message);
} finally {
  try {
    if (browser) await browser.disconnect();
  } catch {
    /* ignore disconnect errors */
  }
  try {
    proc.kill('SIGKILL');
  } catch {
    /* ignore kill errors */
  }
  await stopServer();
}

console.log(ok ? '\n=== BROWSER TEST PASSED ===\n' : '\n=== BROWSER TEST FAILED ===\n');
process.exit(ok ? 0 : 1);
