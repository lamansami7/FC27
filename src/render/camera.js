import * as THREE from 'three';
import { PITCH } from '../game/constants.js';
import { clamp, lerp } from '../game/math.js';

/**
 * Camera presets.
 *
 * `height`, `back` and `span` are in pitch units. `span` is how many metres of
 * pitch the lens should cover at the focal distance: it is what keeps the
 * players a readable size. A fixed FOV from a fixed height framed the whole
 * 105m pitch and turned every player into a speck, so the update loop solves
 * the lens from the real distance to the ball every frame. `fov` is only the
 * starting value for a mode (and for the portrait widening) before that first
 * solve.
 */
const PRESETS = {
  broadcast: {
    height: 11.2,
    span: 22,
    lateral: 0.28,
    smoothing: 3.6,
    fov: 36,
    // the camera sits outside the touchline looking across the pitch
    mode: 'side',
  },
  tv: {
    height: 15.5,
    span: 36,
    lateral: 0.06,
    smoothing: 2.8,
    fov: 42,
    mode: 'side',
  },
  closeup: {
    height: 8.4,
    span: 18,
    lateral: 0.2,
    smoothing: 4.4,
    fov: 42,
    mode: 'side',
  },
  player: {
    // Low enough that the player himself stays in shot when the aim leans
    // towards a ball he is running away from.
    height: 4.4,
    back: 11,
    lateral: 0,
    lookAhead: 9,
    smoothing: 5.4,
    fov: 55,
    span: 14,
    mode: 'behind',
  },
};

const MODE_ORDER = ['broadcast', 'tv', 'closeup', 'player'];

/**
 * Match camera with four distinct rigs, cinematic intro, goal celebration
 * swoop, trauma-based shake and a proper aspect-aware framing.
 */
export class MatchCamera {
  constructor(camera, scene) {
    this.camera = camera;
    this.mode = 'broadcast';
    this.baseFov = PRESETS.broadcast.fov;
    this.cur = new THREE.Vector3(0, 26, 42);
    this.curLook = new THREE.Vector3(0, 0, 0);
    this.goalZoom = 0;
    /** the scorer, orbited by the celebration camera */
    this.goalFocus = null;
    this.goalT = 0;
    /** trauma-based shake: squared in the shaker for a punchy falloff */
    this.trauma = 0;
    this.shakeTime = 0;

    this.introActive = true;
    this.introT = 0;

    this.aspect = 16 / 9;
    this._v = new THREE.Vector3();
    this._shake = new THREE.Vector3();

    this.camera.position.copy(this.cur);
    this.camera.lookAt(0, 0, 0);
  }

  get preset() {
    return PRESETS[this.mode] || PRESETS.broadcast;
  }

  setMode(mode) {
    if (PRESETS[mode]) {
      this.mode = mode;
      this.applyFov();
    }
  }

  cycleMode() {
    this.mode = MODE_ORDER[(MODE_ORDER.indexOf(this.mode) + 1) % MODE_ORDER.length];
    this.applyFov();
    return this.mode;
  }

  startIntro() {
    this.introActive = true;
    this.introT = 0;
    // The old sweep started outside the bowl and flew in over the roof: the
    // opaque shell filled the frame with black wall for the first seconds.
    // Start low by the corner flag instead, inside the bowl, and crane up.
    this.camera.position.set(30, 2.6, 26);
    this.cur.set(30, 2.6, 26);
    this.curLook.set(4, 1.2, -6);
    this.camera.lookAt(this.curLook);
  }

  /** Add screen shake. `amount` is added to the trauma meter (0..1). */
  addShake(amount = 0.4) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /**
   * Celebration rig: push in and slowly orbit the scorer while the goal is
   * being replayed in the crowd's heads. `focus` is optional so a goal without
   * a recorded scorer still tightens the lens.
   */
  celebrate(seconds = 3, focus = null) {
    this.goalZoom = Math.max(this.goalZoom, seconds);
    if (focus) {
      this.goalFocus = focus;
      this.goalT = 0;
    }
  }

  /**
   * Aim assist data: where the user is pushing the stick, in camera space.
   * Returns unit-ish vector in world pitch coordinates.
   */
  screenToPitch(screenX, screenZ) {
    const p = this.camera.position;
    // ground-plane forward direction (away from camera)
    let fx = -p.x;
    let fz = -p.z;
    const flen = Math.hypot(fx, fz);
    if (flen < 1e-3) {
      fx = 0;
      fz = -1;
    } else {
      fx /= flen;
      fz /= flen;
    }
    // right = forward rotated -90° about Y  ->  (fz, -fx) gives screen-right
    const rx = fz;
    const rz = -fx;

    // stick up (screenZ < 0) drives "forward", stick right (screenX > 0) "right"
    let x = fx * -screenZ + rx * screenX;
    let z = fz * -screenZ + rz * screenX;

    const m = Math.hypot(x, z);
    if (m < 1e-5) return { x: 0, z: 0 };
    return { x: x / Math.max(1, m), z: z / Math.max(1, m) };
  }

  /** The pitch-direction the camera is facing, used for aiming shots/passes. */
  forward() {
    const p = this.camera.position;
    let fx = -p.x;
    let fz = -p.z;
    const len = Math.hypot(fx, fz) || 1;
    return { x: fx / len, z: fz / len };
  }

  /** Lens that covers `span` metres at the nominal rig distance. */
  lensFor(span, distance = 36) {
    const fov = (2 * Math.atan(span * 0.5 / Math.max(6, distance)) * 180) / Math.PI;
    return clamp(fov, 15, 62);
  }

  applyFov() {
    const p = this.preset;
    // Before the first frame of a mode, start from the preset's nominal lens.
    // update() then solves the real one from the distance to the ball, which is
    // what keeps the players a constant, readable size.
    let fov = p.fov;
    if (this.aspect < 1) fov = Math.min(80, fov * (1 + (1 - this.aspect) * 0.55));
    this.baseFov = fov;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  applyAspect(aspect) {
    this.aspect = aspect;
    this.applyFov();
  }

  update(dt, match) {
    const preset = this.preset;
    const ball = match.ball;
    const ctrl = match.controlled;

    // ---------------------------------------------------------- intro sweep
    if (this.introActive) {
      this.introT += dt;
      const t = clamp(this.introT / 3.6, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      // Crane shot from the near corner flag up to the broadcast box. Every
      // waypoint is inside the bowl and above the boards, so the pitch is in
      // frame from the first frame to the last.
      const startX = 30;
      const startY = 2.6;
      const startZ = 26;
      const endX = clamp((ball?.x ?? 0) * 0.4, -16, 16);
      const endZ = this.aspect < 1 ? PITCH.halfW - 5.5 : PITCH.halfW + 1.1;
      this.camera.position.set(
        lerp(startX, endX, ease),
        lerp(startY, preset.height, ease) + Math.sin(ease * Math.PI) * 4.2,
        lerp(startZ, endZ, ease),
      );
      this.curLook.lerp(
        this._v.set(lerp(4, 0, ease), 1.2, lerp(-6, -12, ease)),
        1 - Math.exp(-5 * dt),
      );
      this.camera.lookAt(this.curLook);
      if (t >= 1) {
        this.introActive = false;
        this.cur.copy(this.camera.position);
      }
      return;
    }

    // ----------------------------------------------------- goal celebration
    if (this.goalFocus && match.state === 'goal') {
      const f = this.goalFocus;
      this.goalT += dt;
      // Stand between the scorer and the centre circle, so the shot looks
      // outward at him with the goal and the crowd behind — orbiting freely
      // put a blank grey stand wall behind him half the time.
      const toCentre = Math.atan2(-f.x, -f.z);
      const a = toCentre + Math.sin(this.goalT * 0.45) * 0.32;
      const px = clamp(f.x + Math.sin(a) * 4.7, -PITCH.halfL + 1.5, PITCH.halfL - 1.5);
      const pz = clamp(f.z + Math.cos(a) * 4.7, -PITCH.halfW + 1.5, PITCH.halfW - 1.5);
      const py = 2.0 + Math.sin(this.goalT * 0.8) * 0.18;
      const k = 1 - Math.exp(-3.4 * dt);
      this.camera.position.x += (px - this.camera.position.x) * k;
      this.camera.position.y += (py - this.camera.position.y) * k;
      this.camera.position.z += (pz - this.camera.position.z) * k;
      this.curLook.x += (f.x - this.curLook.x) * (1 - Math.exp(-6 * dt));
      this.curLook.y += (1.15 - this.curLook.y) * (1 - Math.exp(-6 * dt));
      this.curLook.z += (f.z - this.curLook.z) * (1 - Math.exp(-6 * dt));
      this.camera.lookAt(this.curLook);
      // keep the side rig's smoothed position in sync so nothing snaps on exit
      this.cur.copy(this.camera.position);
      const fov = Math.max(24, this.baseFov - 7);
      if (Math.abs(this.camera.fov - fov) > 0.05) {
        this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-3 * dt));
        this.camera.updateProjectionMatrix();
      }
      return;
    }
    if (match.state !== 'goal') this.goalFocus = null;

    // ------------------------------------------------------- framing target
    // Blend the ball and the user's player so the player is never off-screen.
    let fx = ball.x;
    let fz = ball.z;
    if (ctrl) {
      const d = Math.hypot(ctrl.x - ball.x, ctrl.z - ball.z);
      const w = clamp(1 - d / 30, 0, 0.62);
      fx = lerp(ball.x, ctrl.x, w * 0.55);
      fz = lerp(ball.z, ctrl.z, w * 0.55);
    }

    // portrait screens pull back a little further
    const zoomOut = this.aspect < 1 ? 1 + (1 - this.aspect) * 0.5 : 1;
    const portrait = this.aspect < 1;

    const back = preset.back * zoomOut;
    // Celebration: keep the rig exactly where it is and tighten the lens. Moving
    // the camera toward the pitch pushes it into the tier behind.
    let goalTighten = 0;
    if (this.goalZoom > 0) {
      this.goalZoom -= dt;
      const k = clamp(this.goalZoom / 3.2, 0, 1);
      goalTighten = Math.sin(Math.min(1, k * 1.3) * Math.PI) * 0.55 + k * 0.2;
    }

    let desiredX;
    let desiredY;
    let desiredZ;
    let lookX;
    let lookY;
    let lookZ;

    if (preset.mode === 'behind' && ctrl) {
      // over-the-shoulder rig that trails the player's run
      const facing = ctrl.facing;
      const fxDir = Math.sin(facing);
      const fzDir = Math.cos(facing);
      // Anchor the over-the-shoulder spot on the ball when the player is
      // running away from it, or the rig passes straight over the ball and
      // leaves it behind the camera.
      const towardsBall = (ball.x - ctrl.x) * fxDir + (ball.z - ctrl.z) * fzDir;
      const ax = towardsBall < 0 ? ball.x : ctrl.x;
      const az = towardsBall < 0 ? ball.z : ctrl.z;
      desiredX = ax - fxDir * back * 0.75;
      desiredZ = az - fzDir * back * 0.75;
      desiredY = preset.height;
      // Aim between where the player is running and the ball. Looking straight
      // down the player's run lost the ball completely whenever he ran away
      // from it; the ball is what the player is actually playing with.
      const toBall = Math.hypot(ball.x - ctrl.x, ball.z - ctrl.z);
      // Even a ball at the player's feet keeps a share of the aim: the old
      // weight was zero inside 3 m and the ball fell off the side of the frame.
      const lock = clamp(0.45 + toBall / 30, 0.45, 0.9);
      lookX = lerp(ctrl.x + fxDir * preset.lookAhead, ball.x, lock);
      // bias the look target away from the near touchline so the far stand is
      // in frame rather than a wall of foreground grass
      lookZ = lerp(ctrl.z + fzDir * preset.lookAhead - 7, ball.z, lock);
      // Aim low: with the aim swinging out to a distant ball, a waist-high
      // target drops the player himself off the bottom of the frame.
      lookY = 0.4;
    } else {
      // Side-on rig: the camera always stands OUTSIDE the touchline so the frame
      // is filled with the field rather than the near-side grass. It pans along
      // the length of the pitch with the ball and leans in for goalmouth action.
      const lateralDrift = Math.sin(performance.now() * 0.00013) * preset.lateral * 4;
      // Stay well clear of the end stands: past +-27m the rig would be looking
      // through the corner of the bowl.
      // Portrait has a narrow horizontal FOV: follow the ball's x harder or a
      // ball near the far touchline sits outside the frame.
      desiredX = clamp(fx * (portrait ? 0.85 : 0.62), -27, 27) + lateralDrift;
      // 0 in the middle of the pitch, 1 on the near touchline. The landscape rig
      // has to adapt there: from a fixed touchline spot the ball ends up almost
      // under the camera and drops out of the bottom of the frame.
      const nearEdge = clamp((fz - (PITCH.halfW - 20)) / 20, 0, 1);
      // Sit in the apron between the touchline and the first row.
      //
      // The near stand's rake starts at z = halfW + 2.6 (36.6) and climbs
      // outward from there; the perimeter wall is at halfW + 3.6 (38). Any z at
      // or beyond 36.6 is inside the stand, and a rig there either buries itself
      // in the near deck (blank grey wedges down both edges of the frame) or
      // clips the wall. The gap between the touchline and the front row is the
      // only place outside the bowl, so the rig lives there.
      //
      // Portrait sits over the pitch and follows the ball in z, staying on the
      // near side of it: a fixed z put the near fifth of the pitch behind the
      // camera entirely.
      desiredZ = portrait
        ? clamp(fz + 13, -PITCH.halfW + 4, PITCH.halfW + 2)
        : PITCH.halfW + 1.15;
      // Lift the landscape rig as the ball comes towards it, so the near strip
      // is a shot rather than a floor.
      desiredY = portrait ? preset.height * 1.15 : preset.height + nearEdge * 3;
      lookX = fx + clamp(ball.vx * 0.09, -3, 3);
      // Aim a few metres past the ball, not at it: that puts the action in the
      // lower third with the pitch and the far stand above it, which is what a
      // broadcast shot looks like. The offset shrinks towards the near side,
      // which is what keeps the ball itself inside the frame.
      const aim = (portrait ? 6 : 9) * (1 - nearEdge * 0.45);
      lookZ = clamp(fz - aim, -PITCH.halfW, PITCH.halfW);
      lookY = 1.15;
    }

    const k = 1 - Math.exp(-preset.smoothing * dt);
    this.cur.x += (desiredX - this.cur.x) * k;
    this.cur.y += (desiredY - this.cur.y) * k;
    this.cur.z += (desiredZ - this.cur.z) * k;
    this.camera.position.copy(this.cur);

    const lk = 1 - Math.exp(-7 * dt);
    this.curLook.x += (lookX - this.curLook.x) * lk;
    this.curLook.y += (lookY - this.curLook.y) * lk;
    this.curLook.z += (lookZ - this.curLook.z) * lk;
    this.camera.lookAt(this.curLook);

    // ------------------------------------------------------------- shake
    if (this.trauma > 0.001) {
      this.shakeTime += dt;
      const s = this.trauma * this.trauma * 0.85;
      const t = this.shakeTime * 34;
      this._shake.set(
        (Math.sin(t * 1.7) + Math.sin(t * 3.1)) * 0.5,
        (Math.sin(t * 2.3) + Math.sin(t * 4.7)) * 0.5,
        (Math.sin(t * 1.3) + Math.sin(t * 2.9)) * 0.5,
      );
      this.camera.position.x += this._shake.x * s;
      this.camera.position.y += this._shake.y * s * 0.7;
      this.camera.position.z += this._shake.z * s;
      this.trauma *= Math.exp(-4.2 * dt);
    }

    // ------------------------------------------------------------ the lens
    // Solve the FOV from the real distance to the focus so the players keep a
    // constant, readable size instead of shrinking as the ball runs away. This
    // is the difference between watching the whole pitch from the roof and
    // watching a football match.
    const distToFocus = Math.hypot(lookX - this.cur.x, lookY - this.cur.y, lookZ - this.cur.z);
    const span = (preset.span ?? 24) * (portrait ? 1.45 : 1);
    this.baseFov = this.lensFor(span, distToFocus);

    // ------------------------------------------------- dynamic lens (speed)
    const targetFov =
      this.baseFov +
      clamp(ball.speed / 42, 0, 1) * 2.5 -
      (goalTighten || 0) * 9;
    if (Math.abs(this.camera.fov - targetFov) > 0.08) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-2.2 * dt));
      this.camera.updateProjectionMatrix();
    }
  }
}
