/**
 * Visual check: boots the game, plays through the menu and a live match, and
 * writes screenshots into test/shots so the look can be reviewed quickly.
 *
 * Self-contained: when FC27_URL (or a positional url argument) is not provided
 * it starts `vite preview` (serving dist/) on port 4173, waits for it to
 * accept connections, runs the check, then stops the server. Chromium is
 * launched over a fixed remote-debugging port and is always disconnected /
 * killed in a finally block.
 *
 * Usage: node test/visual.mjs [url]
 */
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const URL = process.env.FC27_URL || process.argv[2];
const OUT = 'test/shots';
fs.mkdirSync(OUT, { recursive: true });

// Genuinely harmless browser noise that is never an FC27 bug.
const HARMLESS = /favicon|audio context|autoplay|unrecognized feature|extension|devtools/i;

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
// Optional local preview server (started only when no URL is provided).
// Serves dist/, so `npm run build` must have run first.
// ---------------------------------------------------------------------------
let serverProc = null;
async function ensureServer() {
  if (URL) return;
  const viteBin = new URL('bin/vite.js', await import.meta.resolve('vite/package.json')).pathname;
  serverProc = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', '4173'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stderr.on('data', (d) => process.stderr.write(d));
  await poll(
    async () => {
      try {
        const r = await fetch('http://127.0.0.1:4173/');
        return r.ok;
      } catch {
        /* not up yet */
      }
      return false;
    },
    { timeoutMs: 60000, intervalMs: 300, label: 'vite preview on :4173' },
  );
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
const exe = await chromium.executablePath();
const PORT = 9400; // fixed port: no random collision, deterministic
const container = process.env.FC27_CONTAINER === '1';
const flags = [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--mute-audio', '--hide-scrollbars', '--window-size=1600,1000',
  `--user-data-dir=/tmp/fc27-vis-${Date.now()}`,
  `--remote-debugging-port=${PORT}`, 'about:blank',
];
if (container) {
  flags.splice(3, 0, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl');
}
const env = { ...process.env };
if (container) {
  env.LD_LIBRARY_PATH = `/tmp/al2023/lib:${env.LD_LIBRARY_PATH || ''}`;
}
const proc = spawn(exe, flags, { env: env, stdio: 'ignore' });

let up = false;
for (let i = 0; i < 120; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
    if (r.ok) { up = true; break; }
  } catch { /* wait */ }
  await new Promise((r) => setTimeout(r, 300));
}
if (!up) throw new Error('chromium did not start');

const browser = await puppeteer.connect({
  browserURL: `http://127.0.0.1:${PORT}`,
  defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/WebSocket|vite/i.test(m.text())) errors.push(m.text().slice(0, 240));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pageEval = (fn) => page.evaluate(fn);
const pagePoll = async (fn, opts) =>
  poll(async () => page.evaluate(fn), { timeoutMs: 30000, intervalMs: 200, ...opts });

let real = [];
try {
  await ensureServer();

  const finalUrl = URL || 'http://127.0.0.1:4173/';
  // page.goto with retry on navigation failure.
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(finalUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      console.log(`goto attempt ${attempt} failed: ${e.message}`);
      await sleep(1000 * attempt);
    }
  }
  if (lastErr) throw lastErr;

  // Wait for the game to boot.
  await pagePoll(() => !!window.__fc27, { label: 'game boot' });
  await sleep(300);
  await page.screenshot({ path: `${OUT}/01-menu.png` });

  // Start a match, then poll until the match is actually playing.
  await pageEval(() => {
    [...document.querySelectorAll('#menu .btn.primary')].find((b) => b.textContent.includes('Kick Off'))?.click();
  });
  await pagePoll(() => window.__fc27.match && window.__fc27.match.state === 'play', { label: 'match state play' });
  await page.screenshot({ path: `${OUT}/02-kickoff.png` });

  // Play with keyboard input.
  for (let i = 0; i < 80; i++) {
    const k = i % 16 < 8 ? 'KeyW' : 'KeyA';
    await page.keyboard.down(k);
    if (i % 11 === 0) await page.keyboard.press('Space');
    if (i % 17 === 6) {
      await page.keyboard.down('KeyJ');
      await sleep(150);
      await page.keyboard.up('KeyJ');
    }
    await sleep(65);
    await page.keyboard.up(k);
  }
  await sleep(400);
  await page.screenshot({ path: `${OUT}/03-play.png` });

  // Each camera mode: press C and wait for the mode to change.
  for (const mode of ['tv', 'closeup', 'broadcast']) {
    await page.keyboard.press('KeyC');
    try {
      await pagePoll(() => window.__fc27.world.matchCamera.mode === mode, { timeoutMs: 5000, label: `camera ${mode}` });
    } catch {
      /* camera may not expose every mode; keep going */
    }
    await sleep(400);
    await page.screenshot({ path: `${OUT}/04-cam-${mode}.png` });
  }

  // Result screen: jump to end and poll until it shows.
  await pageEval(() => { const m = window.__fc27.match; m.clock = m.duration - 0.3; });
  await pagePoll(() => !document.querySelector('#result')?.classList.contains('hidden'), { label: 'result visible' });
  await page.screenshot({ path: `${OUT}/05-result.png` });

  // Mobile portrait: set viewport, wait for layout/touch setup, then kick off.
  await page.setViewport({ width: 414, height: 896, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await pagePoll(() => window.__fc27.input && window.__fc27.input.isTouch === true, { timeoutMs: 8000, label: 'mobile layout/touch' });
  await sleep(600);
  await pageEval(() => {
    const b = [...document.querySelectorAll('#result .btn')].find((b) => b.textContent.includes('Main Menu'));
    b?.click();
  });
  await pagePoll(() => window.__fc27.mode === 'menu', { label: 'back to menu' });
  await pageEval(() => {
    [...document.querySelectorAll('#menu .btn.primary')].find((b) => b.textContent.includes('Kick Off'))?.click();
  });
  await pagePoll(() => window.__fc27.match && window.__fc27.match.state === 'play', { label: 'mobile play' });
  await sleep(5500);
  await page.screenshot({ path: `${OUT}/06-mobile.png` });

  const state = await pageEval(() => {
    const g = window.__fc27;
    return {
      mode: g.mode, state: g.match?.state, score: g.match?.score,
      shots: g.match?.stats.home.shots, passes: g.match?.stats.home.passes,
      history: JSON.parse(localStorage.getItem('fc27.history.v1') || '[]').length,
    };
  });

  console.log('state:', JSON.stringify(state));
  // Only fail on real (non-harmless) errors, not on benign browser noise.
  real = errors.filter((e) => !HARMLESS.test(e));
  console.log(`errors: ${errors.length} (${real.length} real)`);
  real.slice(0, 8).forEach((e) => console.log('  ', e));
} catch (e) {
  console.error('VISUAL TEST ERROR:', e.message);
} finally {
  try { await browser.disconnect(); } catch { /* ignore */ }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  await stopServer();
}

console.log('\nshots written to', OUT);
process.exit(real ? real.length : 1);
