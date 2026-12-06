/** Small vector / utility helpers used by the simulation. */

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sign = (v) => (v < 0 ? -1 : v > 0 ? 1 : 0);
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Draw a 0..1 float from a seeded RNG (deterministic sim path). */
export function seededRand(rng) {
  return rng();
}

/** Pick a random element from arr using a seeded RNG (deterministic sim path). */
export function seededPick(arr, rng) {
  return arr[Math.floor(rng() * arr.length)];
}

export const TAU = Math.PI * 2;

export function wrapAngle(a) {
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

export function angleLerp(a, b, t) {
  return a + wrapAngle(b - a) * clamp(t, 0, 1);
}

export function dist2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

export function dist(ax, az, bx, bz) {
  return Math.sqrt(dist2(ax, az, bx, bz));
}

/** Move `cur` toward `target` by at most `maxDelta`. */
export function approach(cur, target, maxDelta) {
  if (cur < target) return Math.min(cur + maxDelta, target);
  return Math.max(cur - maxDelta, target);
}

/** Acceleration-limited steering for a 2D vector. Returns new velocity. */
export function steer(vx, vz, tx, tz, maxSpeed, accel, dt) {
  const dx = tx - vx;
  const dz = tz - vz;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return [vx, vz];
  const step = Math.min(d, accel * dt);
  let nx = vx + (dx / d) * step;
  let nz = vz + (dz / d) * step;
  const speed = Math.hypot(nx, nz);
  if (speed > maxSpeed) {
    nx = (nx / speed) * maxSpeed;
    nz = (nz / speed) * maxSpeed;
  }
  return [nx, nz];
}

export function damp(v, lambda, dt) {
  return v * Math.exp(-lambda * dt);
}

/** Deterministic-ish PRNG (mulberry32) so a match seed reproduces a match. */
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
