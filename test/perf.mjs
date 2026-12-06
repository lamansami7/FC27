/**
 * Render performance harness.
 *
 * Boots the *built* game (dist/) in headless Chromium, starts a live match and
 * measures, for each graphics configuration:
 *
 *   - steady-state wall time per render and the JS cost of World.render
 *   - draw calls + triangles per frame (renderer.info with autoReset disabled,
 *     so shadow passes and post-processing passes are included)
 *   - WebGL resource counts (geometries, textures) and JS heap
 *   - crowd instance count, shadow map size, bloom state
 *
 * Each configuration settles until two consecutive renders have identical draw
 * calls and triangles (so shader recompiles and camera easing stay out of the
 * measurement), then measures 4 steady-state renders.
 *
 * High-quality ablations isolate crowd, shadows, bloom, players and stadium
 * geometry; medium/low rows validate the actual quality presets.
 *
 * Headless Chromium renders through SwiftShader (software GL) here, so
 * absolute frame times are NOT representative of a real machine — but the same
 * build, same renderer and same scene make A/B deltas on this machine
 * meaningful, and draw-call / triangle counts are exact everywhere.
 *
 * Usage: node test/perf.mjs [url]        (build first: npm run build)
 *   PERF_MS=1600        legacy report metadata; timing is render-count based
 *   PERF_CONFIGS=high,high/no-bloom,preset-low
 *                       run only these comma-separated plan labels
 *   PERF_OUT=path       where to write the JSON report
 */
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const URL_ARG = process.env.FC27_URL || process.argv[2];
const WINDOW_MS = Number(process.env.PERF_MS) || 1600;
const ONLY = process.env.PERF_CONFIGS ? process.env.PERF_CONFIGS.split(',') : null;
const OUT = process.env.PERF_OUT || `test/shots/perf-${Date.now()}.json`;

const poll = async (fn, { timeoutMs = 20000, intervalMs = 150, label = '' } = {}) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`poll timed out${label ? ` (${label})` : ''} after ${timeoutMs}ms`);
};

// ---------------------------------------------------------------------------
// Optional preview server (serves dist/, so `npm run build` must have run).
// ---------------------------------------------------------------------------
let serverProc = null;
async function ensureServer() {
  if (URL_ARG) return;
  const viteBin = new URL('bin/vite.js', await import.meta.resolve('vite/package.json')).pathname;
  serverProc = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', '4174'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stderr.on('data', (d) => process.stderr.write(d));
  await poll(
    async () => {
      try {
        const r = await fetch('http://127.0.0.1:4174/');
        return r.ok;
      } catch {
        return false;
      }
    },
    { timeoutMs: 60000, intervalMs: 300, label: 'vite preview on :4174' },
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
// Chromium
// ---------------------------------------------------------------------------
const exe = await chromium.executablePath();
const PORT = 9401;
const container = process.FC27_CONTAINER === '1' || process.env.FC27_CONTAINER === '1';
const flags = [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--mute-audio', '--hide-scrollbars', '--window-size=1280,720',
  '--enable-precise-memory-info',
  `--user-data-dir=/tmp/fc27-perf-${Date.now()}`,
  `--remote-debugging-port=${PORT}`, 'about:blank',
];
if (container) {
  flags.splice(3, 0, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl');
}
const env = { ...process.env };
if (container) {
  env.LD_LIBRARY_PATH = `/tmp/al2023/lib:${env.LD_LIBRARY_PATH || ''}`;
}
const proc = spawn(exe, flags, { env, stdio: 'ignore' });

let up = false;
for (let i = 0; i < 120; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
    if (r.ok) {
      up = true;
      break;
    }
  } catch {
    /* wait */
  }
  await new Promise((r) => setTimeout(r, 300));
}
if (!up) throw new Error('chromium did not start');

const browser = await puppeteer.connect({
  browserURL: `http://127.0.0.1:${PORT}`,
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/WebSocket|vite/i.test(m.text())) errors.push(m.text().slice(0, 240));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// In-page measurement (runs inside the game's own rAF loop).
//
// Software GL on a shared machine renders this scene far slower than any real
// target device, and the first render after a configuration change includes
// synchronous shader compilation. So each config:
//   1. settles until two consecutive renders report identical draw calls AND
//      triangles — the camera eases after the menu→match transition and after
//      every config change, and a moving camera changes frustum culling, which
//      would contaminate exactly the counts we are measuring,
//   2. then measures a fixed number of steady-state renders.
// Per-render wall time = elapsed / renders, which is robust to rAF throttling.
// ---------------------------------------------------------------------------
async function measureInPage({ settleMaxMs = 45000, renders = 4, maxMs = 60000 }) {
  return page.evaluate(
    async (opts) => {
      const g = window.__fc27;
      const w = g.world;
      const r = w.renderer;

      // Wrap World.render: counts rendered frames, times the JS side, and
      // records per-render draw-call / triangle deltas (info accumulates with
      // autoReset=false, so each render's delta is exact).
      if (!w.__perfWrapped) {
        w.__perfWrapped = true;
        const orig = w.render.bind(w);
        w.__renderMs = [];
        w.__renderStats = [];
        w.__renderCount = 0;
        w.render = (dt, match) => {
          const t0 = performance.now();
          const c0 = r.info.render.calls;
          const t0t = r.info.render.triangles;
          orig(dt, match);
          w.__renderMs.push(performance.now() - t0);
          w.__renderStats.push({
            calls: r.info.render.calls - c0,
            triangles: r.info.render.triangles - t0t,
          });
          w.__renderCount++;
        };
      }

      const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const waitFor = async (pred, timeout) => {
        const t = Date.now();
        while (Date.now() - t < timeout) {
          if (pred()) return true;
          await sleep(50);
        }
        return pred();
      };

      // 1. settle: the camera keeps easing after the menu→match transition and
      // after each configuration change, and a moving camera changes which
      // objects are frustum-culled — which is exactly what these counts
      // measure. Wait until two consecutive renders report identical draw
      // calls AND identical triangles: the scene is frozen when culling stops
      // changing. (The first render after a config change also absorbs any
      // synchronous shader compilation, keeping recompile cost out of the
      // wall-time measurement below.)
      w.__renderStats.length = 0;
      const settleFrom = w.__renderCount;
      let prevSettle = null;
      let stableStreak = 0;
      const settleStart = Date.now();
      while (Date.now() - settleStart < opts.settleMaxMs) {
        const n = w.__renderCount;
        const advanced = await waitFor(() => w.__renderCount > n, 30000);
        if (!advanced) break; // no render within 30s — measure what we have
        const stats = w.__renderStats;
        const s = stats[stats.length - 1];
        if (!s) break;
        if (prevSettle && s.calls === prevSettle.calls && s.triangles === prevSettle.triangles) {
          stableStreak++;
          if (stableStreak >= 1) break; // two consecutive identical renders
        } else {
          stableStreak = 0;
        }
        prevSettle = s;
      }
      const settleRenders = w.__renderCount - settleFrom;

      // 2. measure steady-state renders
      r.info.autoReset = false;
      r.info.reset();
      w.__renderMs.length = 0;
      w.__renderStats.length = 0;
      const frames0 = w.__renderCount;
      const t0 = performance.now();
      const ok = await waitFor(() => w.__renderCount >= frames0 + opts.renders, opts.maxMs);
      const elapsed = performance.now() - t0;
      const rendered = w.__renderCount - frames0;

      const sorted = w.__renderMs.slice().sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
      const med = (arr) => {
        const s = arr.slice().sort((a, b) => a - b);
        return s.length ? s[Math.floor(s.length / 2)] : 0;
      };

      // scene statistics
      let meshes = 0;
      let visibleMeshes = 0;
      let objects = 0;
      w.scene.traverse((o) => {
        objects++;
        if (o.isMesh || o.isInstancedMesh || o.isPoints || o.isLineSegments) {
          meshes++;
          if (o.visible) visibleMeshes++;
        }
      });

      let shadow = null;
      let lightOn = false;
      w.scene.traverse((o) => {
        if (o.isDirectionalLight && o.castShadow) {
          shadow = {
            mapSize: [o.shadow.mapSize.x, o.shadow.mapSize.y],
            camera: [o.shadow.camera.left, o.shadow.camera.right, o.shadow.camera.top, o.shadow.camera.bottom],
            visible: o.visible,
          };
          if (o.visible) lightOn = true;
        }
      });

      const perRender = Math.max(1, rendered);
      const stats = w.__renderStats;
      return {
        settled: ok,
        settleRenders,
        rendered,
        elapsedMs: Math.round(elapsed),
        wallMsPerRender: +(elapsed / perRender).toFixed(1),
        jsRenderMs: { med: +pct(0.5).toFixed(2), p95: +pct(0.95).toFixed(2) },
        calls: med(stats.map((s) => s.calls)),
        callsMin: Math.min(...stats.map((s) => s.calls)),
        callsMax: Math.max(...stats.map((s) => s.calls)),
        triangles: med(stats.map((s) => s.triangles)),
        lines: Math.round(r.info.render.lines / perRender),
        points: Math.round(r.info.render.points / perRender),
        geometries: r.info.memory.geometries,
        textures: r.info.memory.textures,
        heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
        quality: w.quality,
        crowd: w.stadium?.crowd ? { count: w.stadium.crowd.count, total: w.stadium.crowd.instanceMatrix.count } : null,
        shadow,
        bloom: !!w.useBloom && !!w.postfx,
        pixelRatio: +r.getPixelRatio().toFixed(2),
        renderSize: [r.domElement.width, r.domElement.height],
        meshes,
        visibleMeshes,
        objects,
        models: w.models.length,
        mode: g.mode,
        lightOn,
      };
    },
    { settleMaxMs, renders, maxMs },
  );
}

// Apply a named configuration in-page and restore shadow casters from the
// snapshot taken at boot (applyQuality('low') clears them globally and does not
// put them back — that is one of the bugs under test).
function configure(name) {
  return page.evaluate((cfg) => {
    const g = window.__fc27;
    const w = g.world;

    // Every configuration starts from a known state: high tier (which also
    // restores crowd density and bloom through World.setQuality), everything
    // visible, rain on, HUD on. Ablations below then remove exactly one thing.
    //
    // The match is frozen too: a stopped ball gives a stationary broadcast
    // camera, so frustum culling — and therefore the draw-call count — is
    // comparable across configurations instead of drifting with play.
    g.settings.quality = 'high'; // disable the adaptive ladder while measuring
    g.paused = true;
    g.applyQuality('high');
    if (g.mode !== 'play' && g.mode !== 'practice') {
      throw new Error(`perf: expected in-match mode, got ${g.mode}`);
    }
    // Old builds never re-create bloom on a tier change (the bug under test),
    // so force it back on explicitly for fair A/B; new builds no-op here.
    if (typeof w.setBloom === 'function') w.setBloom(true);
    else {
      w.useBloom = true;
      if (!w.postfx && window.__bootPostfx) w.postfx = window.__bootPostfx;
    }
    w.rain.visible = true;
    // Restore stadium geometry from a boot-time snapshot. Hiding the root
    // would also hide the floodlight rig's DirectionalLight/SpotLights, which
    // silently kills the whole shadow pass — an ablation that removes far
    // more than "stadium geometry". Snapshot-based restore is also robust to
    // meshes whose visibility is toggled during play.
    if (!w.__meshVis) {
      w.__meshVis = new Map();
      w.stadium.root.traverse((o) => {
        if (o.isMesh || o.isInstancedMesh || o.isPoints || o.isLineSegments) w.__meshVis.set(o, o.visible);
      });
    }
    for (const [o, v] of w.__meshVis) o.visible = v;
    w.stadium.crowd.visible = true;
    // PlayerModel.update re-asserts root.visible every frame (sent-off logic),
    // so hide/show the children — that is what actually sticks.
    for (const m of w.models) for (const c of m.root.children) c.visible = true;
    w.renderer.shadowMap.enabled = true;
    document.getElementById('hud').style.display = '';

    switch (cfg) {
      case 'high':
        break;
      case 'medium':
        g.applyQuality('medium');
        break;
      case 'low':
        g.applyQuality('low');
        break;
      case 'no-bloom':
        if (typeof w.setBloom === 'function') w.setBloom(false);
        else w.useBloom = false;
        break;
      case 'no-crowd':
        w.stadium.crowd.visible = false;
        break;
      case 'no-shadows':
        w.renderer.shadowMap.enabled = false;
        break;
      case 'no-players':
        for (const m of w.models) for (const c of m.root.children) c.visible = false;
        break;
      case 'no-stadium':
        w.stadium.root.traverse((o) => {
          if ((o.isMesh || o.isInstancedMesh || o.isPoints || o.isLineSegments) && o !== w.stadium.crowd) o.visible = false;
        });
        w.stadium.crowd.visible = true; // crowd has its own ablation
        break;
      default:
        break;
    }
    return cfg;
  }, name);
}

const results = [];
async function runConfig(label, cfg, opts = {}) {
  await configure(cfg);
  const m = await measureInPage({ renders: 4, maxMs: 60000, ...opts });
  results.push({ label, cfg, ...m });
  console.log(
    `${label.padEnd(16)} ${String(m.wallMsPerRender).padStart(9)}ms/render  ` +
      `js ${String(m.jsRenderMs.med).padStart(6)}ms  ` +
      `${String(m.calls).padStart(6)} calls  ${String(m.triangles).padStart(8)} tris  ` +
      `crowd ${String(m.crowd?.count ?? '-').padStart(6)}  ` +
      `shadow ${m.shadow ? m.shadow.mapSize.join('x') : 'off'}  ` +
      `bloom ${m.bloom ? 'on ' : 'off'}  ` +
      `heap ${m.heapMB}MB` +
      (m.settled ? '' : '  (did not settle)'),
  );
  return m;
}

try {
  await ensureServer();
  const finalUrl = URL_ARG || 'http://127.0.0.1:4174/';
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(finalUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      await sleep(1000 * attempt);
    }
  }
  if (lastErr) throw lastErr;

  await poll(() => page.evaluate(() => !!window.__fc27), { timeoutMs: 40000, label: 'game boot' });

  const gpu = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return 'no-webgl';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  console.log('renderer:', gpu);

  // Start a match so the player models exist.
  await sleep(400);
  await page.evaluate(() => {
    const g = window.__fc27;
    if (g.match && g.match.state !== 'fulltime') return;
    const btn = [...document.querySelectorAll('#menu .btn.primary')].find((b) => b.textContent.includes('Kick Off'));
    if (btn) btn.click();
    else g.startMatch({ mode: 'friendly', club: g.settings.club, difficulty: 'pro', length: 'quick' });
  });
  await poll(
    () =>
      page.evaluate(() => {
        const g = window.__fc27;
        if (g.match && ['kickoff', 'play', 'goal', 'freekick', 'penalty'].includes(g.match.state)) return true;
        if (!g.match && g.mode === 'menu') {
          // menu still up: start the match directly
          g.startMatch({ mode: 'friendly', club: g.settings.club, difficulty: 'pro', length: 'quick' });
        }
        return false;
      }),
    { timeoutMs: 30000, label: 'match play' },
  );
  await sleep(1200);

  // Pin the manual quality tier so the adaptive ladder never runs mid-measure.
  await page.evaluate(() => {
    window.__fc27.settings.quality = 'high';
    window.__fc27.applyQuality('high', { silent: true });
    window.__bootPostfx = window.__fc27.world.postfx || null;
  });

  console.log(`\nsteady-state renders per config (settle: until culling stable, measure: 4)\n`);
  console.log(
    `${'config'.padEnd(16)} ${'wall'.padStart(10)}   ${'js'.padStart(8)}   ${'calls'.padStart(6)}   ${'triangles'.padStart(8)}   state`,
  );

  // ---- ablations at high quality + quality presets ------------------------
  // Kept deliberately small: software GL renders this scene in seconds per
  // frame here, so every config costs real time.
  const plan = [
    ['high', 'high'],
    ['high/no-bloom', 'no-bloom'],
    ['high/no-crowd', 'no-crowd'],
    ['high/no-shadows', 'no-shadows'],
    ['high/no-players', 'no-players'],
    ['high/no-stadium', 'no-stadium'],
    ['preset-medium', 'medium'],
    ['preset-low', 'low'],
  ];
  for (const [label, cfg] of plan) {
    if (ONLY && !ONLY.includes(label)) continue;
    await runConfig(label, cfg);
  }

  const report = {
    when: new Date().toISOString(),
    url: finalUrl,
    settle: 'until-2-consecutive-renders-identical',
    measureRenders: 4,
    windowMs: WINDOW_MS,
    loadavg: os.loadavg().map((n) => +n.toFixed(2)),
    gpu,
    errors: errors.slice(0, 20),
    results,
  };
  fs.mkdirSync(OUT.replace(/\/[^/]+$/, ''), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(`\nreport: ${OUT}`);
} catch (e) {
  console.error('PERF ERROR:', e.message);
  process.exitCode = 1;
} finally {
  if (errors.length) {
    console.log(`\npage errors (${errors.length}):`);
    errors.slice(0, 8).forEach((e) => console.log('  ', e));
  }
  try {
    await browser.disconnect();
  } catch {
    /* ignore */
  }
  try {
    proc.kill('SIGKILL');
  } catch {
    /* ignore */
  }
  await stopServer();
}
