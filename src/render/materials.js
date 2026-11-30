import * as THREE from 'three';

const cache = new Map();

function cached(key, make) {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
}

/**
 * Grass normal map: a tileable blade pattern plus broad mow bands whose normals
 * alternate so the stripes actually catch the floodlights. This is what makes a
 * flat plane read as turf under a night rig.
 */
export function makePitchNormal() {
  return cached('pitchNormal', () => {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');

    // neutral normal
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, S, S);

    // blades: short strokes leaning in the light direction
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * S;
      const y = Math.random() * S;
      const lean = (Math.random() - 0.5) * 70;
      const lum = 128 + lean;
      const b = 255 - Math.abs(lean) * 0.5;
      ctx.strokeStyle = `rgba(${Math.round(lum)},${Math.round(128 + lean * 0.35)},${Math.round(b)},0.5)`;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + lean * 0.14, y - 2.2);
      ctx.stroke();
    }

    // mow bands: alternate the normal's X tilt so light skims differently
    const bands = 16;
    for (let i = 0; i < bands; i++) {
      const w = S / bands;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(150,128,255,0.28)' : 'rgba(106,128,255,0.28)';
      ctx.fillRect(i * w, 0, w, S);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 4);
    tex.colorSpace = THREE.NoColorSpace;
    return tex;
  });
}

/** Roughness map so worn areas in front of goal look drier than the flanks. */
export function makePitchRoughness() {
  return cached('pitchRough', () => {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#b8b8b8';
    ctx.fillRect(0, 0, S, S);
    // slightly glossier down the middle where the ball rolls
    const g = ctx.createLinearGradient(0, 0, S, 0);
    g.addColorStop(0, 'rgba(150,150,150,0.5)');
    g.addColorStop(0.5, 'rgba(190,190,190,0.5)');
    g.addColorStop(1, 'rgba(150,150,150,0.5)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 2000; i++) {
      ctx.fillStyle = `rgba(${180 + Math.random() * 60},0,0,0)`;
      ctx.globalAlpha = 0.05;
      ctx.fillRect(Math.random() * S, Math.random() * S, 2, 2);
    }
    ctx.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.NoColorSpace;
    return tex;
  });
}

/** Procedural grass with mowing stripes + subtle noise. */
export function makePitchTexture(renderer) {
  return cached('pitch', () => {
    const W = 2048;
    const H = 2048;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    // base pitch green, slightly desaturated for a night look
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0d5a33');
    g.addColorStop(0.5, '#0b4b2b');
    g.addColorStop(1, '#0a3f27');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // mowing stripes down the pitch (alternating light/dark bands)
    // mowing stripes: many narrow bands, only just perceptible. Wide bands read
    // as banding artefacts rather than grass.
    const stripes = 34;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.026)' : 'rgba(0,0,0,0.022)';
      ctx.fillRect((i * W) / stripes, 0, W / stripes, H);
    }
    // subtle diagonal mow pattern for depth
    ctx.save();
    ctx.globalAlpha = 0.035;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 26;
    for (let i = -H; i < W; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + H, H);
      ctx.stroke();
    }
    ctx.restore();

    // grain
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 16;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.7));
    }
    ctx.putImageData(img, 0, 0);

    // faint wear around the goals and centre
    const wear = (x, y, r) => {
      const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(120, 100, 60, 0.10)');
      rg.addColorStop(1, 'rgba(120, 100, 60, 0)');
      ctx.fillStyle = rg;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    };
    wear(W * 0.08, H * 0.5, 260);
    wear(W * 0.92, H * 0.5, 260);
    wear(W * 0.5, H * 0.5, 300);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    return tex;
  });
}

/** Ball texture: classic truncated-icosahedron-ish panel look. */
export function makeBallTexture() {
  return cached('ball', () => {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f6f8fb';
    ctx.fillRect(0, 0, S, S);

    // pentagon panels in a repeating pattern
    const panel = (cx, cy, r, rot) => {
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = rot + (i / 5) * Math.PI * 2 - Math.PI / 2;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = '#101722';
      ctx.fill();
    };

    const step = S / 4;
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        const off = row % 2 ? step / 2 : 0;
        panel(col * step + off, row * step, step * 0.42, row * 0.4);
      }
    }
    // thin seams
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, S - 2, S - 2);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  });
}

/** Net texture with transparency (alpha from a weave pattern). */
/**
 * Hard-edged spark: a bright core with a short falloff.
 *
 * makeGlowTexture is very soft, which is right for haze and light pools but
 * turns a 70-particle goal burst into a cloud of soft blobs. Sparks need a tight
 * bright centre so they read as individual points of light.
 */
export function makeSparkTexture() {
  return cached('spark', () => {
    const S = 64;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0.0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.28)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(c);
    return tex;
  });
}

export function makeNetTexture() {
  return cached('net', () => {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    const n = 16;
    for (let i = 0; i <= n; i++) {
      const p = (i / n) * S;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, S);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(S, p);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 3);
    return tex;
  });
}

/** Crowd texture — thousands of little dots with light variation. */
/**
 * Wetness map for the pitch.
 *
 * Night games are played on a watered surface, and the floodlights skate across
 * it. This builds large soft patches of low roughness (wet, glossy) over a
 * generally matte field, so the sheen is uneven the way a real pitch is — the
 * centre circle and the goalmouths catch the light harder than the flanks.
 */
export function makePitchWetness() {
  return cached('pitchWet', () => {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');

    // base: mostly matte
    ctx.fillStyle = '#eaeaea';
    ctx.fillRect(0, 0, S, S);

    // broad damp patches
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * S;
      const y = Math.random() * S;
      const r = 40 + Math.random() * 110;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(150,150,150,0.45)');
      g.addColorStop(1, 'rgba(150,150,150,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // the centre circle and both goalmouths get worn and glossy
    const hotspots = [
      [S / 2, S / 2, S * 0.20],
      [S * 0.09, S / 2, S * 0.16],
      [S * 0.91, S / 2, S * 0.16],
    ];
    for (const [x, y, r] of hotspots) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(125,125,125,0.6)');
      g.addColorStop(1, 'rgba(125,125,125,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // mow-band streaks following the stripes
    ctx.globalAlpha = 0.22;
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 ? '#dedede' : '#f4f4f4';
      ctx.fillRect(0, (i / 16) * S, S, S / 16);
    }
    ctx.globalAlpha = 1;

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 3);
    return tex;
  });
}

export function makeCrowdTexture() {
  return cached('crowd', () => {
    const W = 1024;
    const H = 512;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, W, H);
    const palette = ['#38e8b0', '#7c6cff', '#ff5a7a', '#ffd166', '#8be9ff', '#f4f0ff', '#2f7bff'];
    for (let i = 0; i < 14000; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const s = 1 + Math.random() * 2.2;
      const col = palette[Math.floor(Math.random() * palette.length)];
      ctx.globalAlpha = 0.12 + Math.random() * 0.5;
      ctx.fillStyle = collider(col);
      ctx.beginPath();
      ctx.arc(x, y, s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(10, 3);
    return tex;
  });
}

function collider(c) {
  return c;
}

/** A soft radial glow used for sprites / light pools. */
export function makeGlowTexture(color = '#38e8b0') {
  return cached(`glow-${color}`, () => {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, color);
    g.addColorStop(0.25, hexA(color, 0.55));
    g.addColorStop(1, hexA(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });
}

function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function disposeCache() {
  for (const v of cache.values()) if (v?.dispose) v.dispose();
  cache.clear();
}
