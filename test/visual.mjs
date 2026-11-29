/**
 * Visual check: boots the game, plays through the menu and a live match, and
 * writes screenshots into test/shots so the look can be reviewed quickly.
 * Usage: node test/visual.mjs [url]
 */
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const URL = process.argv[2] || 'http://127.0.0.1:5173/';
const OUT = 'test/shots';
fs.mkdirSync(OUT, { recursive: true });
const exe = await chromium.executablePath();
const PORT = 9400 + Math.floor(Math.random() * 400);

const proc = spawn(
  exe,
  [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--mute-audio', '--hide-scrollbars', '--window-size=1600,1000',
    `--user-data-dir=/tmp/fc27-vis-${Date.now()}`,
    `--remote-debugging-port=${PORT}`, 'about:blank',
  ],
  { env: { ...process.env, LD_LIBRARY_PATH: `/tmp/al2023/lib:${process.env.LD_LIBRARY_PATH || ''}` }, stdio: 'ignore' },
);

let up = false;
for (let i = 0; i < 80; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { up = true; break; } } catch { /* wait */ }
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
  if (m.type() === 'error' && !/WebSocket|vite|favicon/i.test(m.text())) errors.push(m.text().slice(0, 240));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await sleep(3000);
await page.screenshot({ path: `${OUT}/01-menu.png` });

// start a match
await page.evaluate(() => {
  [...document.querySelectorAll('#menu .btn.primary')].find((b) => b.textContent.includes('Kick Off'))?.click();
});
await sleep(6200); // through the intro sweep
await page.screenshot({ path: `${OUT}/02-kickoff.png` });

// play with keyboard input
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

// each camera mode
for (const mode of ['tv', 'closeup', 'broadcast']) {
  await page.keyboard.press('KeyC');
  await sleep(1400);
  await page.screenshot({ path: `${OUT}/04-cam-${mode}.png` });
}

// result screen
await page.evaluate(() => { const m = window.__fc27.match; m.clock = m.duration - 0.3; });
await sleep(2600);
await page.screenshot({ path: `${OUT}/05-result.png` });

// mobile portrait
await page.setViewport({ width: 414, height: 896, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await sleep(600);
await page.evaluate(() => {
  [...document.querySelectorAll('#result .btn')].find((b) => b.textContent.includes('Main Menu'))?.click();
});
await sleep(1000);
await page.evaluate(() => {
  [...document.querySelectorAll('#menu .btn.primary')].find((b) => b.textContent.includes('Kick Off'))?.click();
});
await sleep(5500);
await page.screenshot({ path: `${OUT}/06-mobile.png` });

const state = await page.evaluate(() => {
  const g = window.__fc27;
  return {
    mode: g.mode, state: g.match?.state, score: g.match?.score,
    shots: g.match?.stats.home.shots, passes: g.match?.stats.home.passes,
    history: JSON.parse(localStorage.getItem('fc27.history.v1') || '[]').length,
  };
});

console.log('state:', JSON.stringify(state));
console.log('errors:', errors.length);
errors.slice(0, 8).forEach((e) => console.log('  ', e));

await browser.disconnect();
proc.kill('SIGKILL');
console.log('\nshots written to', OUT);
process.exit(errors.length ? 1 : 0);
