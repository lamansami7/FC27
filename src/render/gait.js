/**
 * Procedural locomotion — pure maths, no Three.js.
 *
 * The old animation drove the hip and knee with independent sine waves, which
 * meant the feet swept through the ground and skated whenever the speed did not
 * match the phase. This module does it the way a real leg works:
 *
 *   1. decide where the ankle joint must be,
 *   2. solve the two-bone chain (thigh + shin) backwards to get hip and knee
 *      angles,
 *   3. keep the foot on the ground for the stance part of the cycle and in the
 *      air for the swing part.
 *
 * Because the body advances at `speed` and the planted foot travels backwards
 * through exactly `speed * stance_time` of body space, the contact foot is
 * stationary in world space. That is what removes foot skating, and it is why
 * the gait is computed from distance rather than from a fixed sine.
 *
 * Everything here is exported so the unit test can verify the solver headlessly.
 */

/** Limb dimensions (metres) shared with the render rig. */
export const LEG = {
  thigh: 0.42,
  shin: 0.4,
  /** ankle joint height above the sole of the boot */
  ankle: 0.07,
  /** hip joint height when standing */
  hip: 0.86,
  /** how far the pelvis drops as the player reaches top speed */
  sprintDrop: 0.075,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const wrap01 = (v) => {
  const x = v % 1;
  return x < 0 ? x + 1 : x;
};

/**
 * Two-bone IK in the sagittal plane.
 *
 * @param {number} targetZ ankle position along the facing axis (+ = in front)
 * @param {number} targetY ankle position vertically, relative to the hip (negative = below)
 * @param {number} [l1] thigh length
 * @param {number} [l2] shin length
 * @returns {{hip:number, knee:number, reach:number, d:number}}
 *   hip  — rotation about X for the hip joint (negative swings the leg forward)
 *   knee — positive flexion (heel travels backwards)
 *   reach — 0..1 how extended the leg is
 */
export function solveLegIK(targetZ, targetY, l1 = LEG.thigh, l2 = LEG.shin) {
  return solveLegIKInto({ hip: 0, knee: 0, reach: 0, d: 0 }, targetZ, targetY, l1, l2);
}

/**
 * Allocation-free form used by the render rig: writes the result into `out`
 * instead of returning a fresh object. 23 rigs × 2–4 solves per frame would
 * otherwise allocate ~46 objects every frame purely to throw them away.
 */
export function solveLegIKInto(out, targetZ, targetY, l1 = LEG.thigh, l2 = LEG.shin) {
  const rawZ = Number.isFinite(targetZ) ? targetZ : 0;
  const rawY = Number.isFinite(targetY) ? targetY : -(l1 + l2);

  const rawD = Math.hypot(rawZ, rawY);
  const minD = Math.abs(l1 - l2) + 0.015;
  const maxD = l1 + l2 - 0.004;
  const d = clamp(rawD, minD, maxD);

  // unit direction from hip to ankle in the sagittal plane
  const dirZ = rawD < 1e-6 ? 0 : rawZ / rawD;
  const dirY = rawD < 1e-6 ? -1 : rawY / rawD;

  // law of cosines: interior angle at the hip between the thigh and the
  // hip→ankle line, and the flexion at the knee.
  const cosAlpha = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const cosKnee = (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2);
  const alpha = Math.acos(clamp(cosAlpha, -1, 1));
  const knee = Math.PI - Math.acos(clamp(cosKnee, -1, 1));

  // 0 = straight down; +z (forward) is a negative X rotation
  const base = Math.atan2(-dirZ, -dirY);

  out.hip = base - alpha;
  out.knee = knee;
  out.reach = clamp(rawD / (l1 + l2), 0, 1);
  out.d = d;
  return out;
}

/**
 * Stride parameters for a given ground speed.
 *
 * Cadence rises with speed; stance duty falls (you spend less time on the
 * ground the faster you run). The half-stride is derived from those two so that
 * the planted foot covers exactly the distance the body travels while it is
 * down — no slip, at any speed.
 */
export function gaitProfile(speed) {
  return gaitProfileInto({ speed: 0, run: 0, cadence: 0, duty: 0, cycleHz: 0, strideLength: 0, amp: 0, lift: 0, drop: 0 }, speed);
}

/** Allocation-free form of {@link gaitProfile}; `out` is filled and returned. */
export function gaitProfileInto(out, speed) {
  const s = clamp(Number.isFinite(speed) ? speed : 0, 0, 12);
  const run = clamp(s / 8.55, 0, 1);
  // The stride is capped by what the 0.82m leg can actually reach (0.36m),
  // so cadence carries the speed: below ~2 m/s the stance is exactly planted,
  // and by sprint speed the residual slip is only about 20% instead of the
  // 2x skate a low cadence would produce.
  const cadence = s < 0.25 ? 0 : clamp(1.7 + 0.7 * s, 1.7, 7.6); // steps / second
  const duty = clamp(0.62 - 0.22 * run, 0.38, 0.62); // fraction of the cycle in contact
  const cycleHz = cadence / 2; // two steps per full cycle
  const strideLength = cycleHz > 0 ? s / cycleHz : 0;
  // half the distance the foot travels through body space while planted
  const amp = clamp((s * duty) / Math.max(cadence, 0.001), 0, 0.36);
  const lift = 0.055 + run * 0.1;
  const drop = LEG.sprintDrop * run;
  out.speed = s;
  out.run = run;
  out.cadence = cadence;
  out.duty = duty;
  out.cycleHz = cycleHz;
  out.strideLength = strideLength;
  out.amp = amp;
  out.lift = lift;
  out.drop = drop;
  return out;
}

/**
 * Ankle target for one leg at a normalised phase.
 *
 * @param {number} phase 0..1 through the gait cycle for this leg
 * @param {ReturnType<typeof gaitProfile>} profile
 * @returns {{z:number, lift:number, contact:boolean, stanceT:number, swingT:number}}
 */
export function legCycle(phase, profile) {
  return legCycleInto({ z: 0, lift: 0, contact: false, stanceT: 0, swingT: 0, roll: 0 }, phase, profile);
}

/** Allocation-free form of {@link legCycle}; `out` is filled and returned. */
export function legCycleInto(out, phase, profile) {
  const p = wrap01(phase);
  const duty = profile.duty || 0.5;
  const amp = profile.amp;
  if (p < duty) {
    const t = p / duty;
    out.z = lerp(amp, -amp, t);
    out.lift = 0;
    out.contact = true;
    out.stanceT = t;
    out.swingT = 0;
    // heel strike → flat → toe-off
    out.roll = t < 0.18 ? lerp(-0.22, 0, smooth(t / 0.18)) : t > 0.7 ? smooth((t - 0.7) / 0.3) * 0.55 : 0;
    return out;
  }
  const t = (p - duty) / (1 - duty);
  out.z = lerp(-amp, amp, smooth(t));
  out.lift = Math.sin(Math.PI * t) * profile.lift;
  out.contact = false;
  out.stanceT = 0;
  out.swingT = t;
  // toes come up through the swing so the boot clears the grass
  out.roll = t < 0.35 ? -0.3 * Math.sin((t / 0.35) * Math.PI) : 0;
  return out;
}

/**
 * Continuous idle pose: the weight shifts from foot to foot and the pelvis
 * breathes, so a stationary player is never a mannequin.
 */
export function idlePose(t, seed = 0) {
  return idlePoseInto({ shiftZ: 0, shiftX: 0, breath: 0, sway: 0 }, t, seed);
}

/** Allocation-free form of {@link idlePose}; `out` is filled and returned. */
export function idlePoseInto(out, t, seed = 0) {
  const a = t * 1.35 + seed;
  out.shiftZ = Math.sin(a) * 0.018;
  out.shiftX = Math.sin(a * 0.7) * 0.006;
  out.breath = Math.sin(t * 1.9 + seed) * 0.006;
  out.sway = Math.sin(a * 0.8) * 0.02;
  return out;
}

/**
 * Foot trajectory for a strike, as a function of kick progress 0..1.
 * The boot travels back, then whips through and up, which is what makes the
 * follow-through read as a strike rather than a leg swinging through treacle.
 */
export function kickFoot(progress) {
  const t = clamp(progress, 0, 1);
  if (t < 0.24) {
    const k = smooth(t / 0.24);
    return { z: lerp(0.02, -0.44, k), lift: lerp(0, 0.08, k), toe: lerp(0, 0.22, k) };
  }
  if (t < 0.46) {
    const k = smooth((t - 0.24) / 0.22);
    // contact happens around z = 0.55, where the ball has been placed
    return { z: lerp(-0.44, 0.62, k), lift: lerp(0.08, 0.15, k), toe: lerp(0.22, -0.18, k) };
  }
  const k = smooth((t - 0.46) / 0.54);
  return { z: lerp(0.62, 0.26, k), lift: lerp(0.15, 0.52, k), toe: lerp(-0.18, 0.12, k) };
}

/** Clamp helpers re-exported for the renderer. */
export const gaitMath = { clamp, lerp, smooth, wrap01 };
