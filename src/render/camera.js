import * as THREE from 'three';
import { PITCH } from '../game/constants.js';
import { clamp, lerp } from '../game/math.js';

const PRESETS = {
  broadcast: {
    height: 18,
    back: 20,
    lateral: 0.55,
    lookAhead: 5,
    smoothing: 3.4,
    fov: 42,
    zoomMin: 30,
    zoomMax: 58,
  },
  tv: {
    height: 27,
    back: 17,
    lateral: 0.1,
    lookAhead: 2,
    smoothing: 2.4,
    fov: 46,
    zoomMin: 55,
    zoomMax: 95,
  },
  closeup: {
    height: 8.5,
    back: 16,
    lateral: 0.25,
    lookAhead: 7,
    smoothing: 4.2,
    fov: 52,
    zoomMin: 14,
    zoomMax: 34,
  },
};

/** Cinematic match camera: follows the action, frames the whole pitch, shakes on goals. */
export class MatchCamera {
  constructor(camera, scene) {
    this.camera = camera;
    this.mode = 'broadcast';
    this.target = new THREE.Vector3();
    this.cur = new THREE.Vector3(0, 26, 40);
    this.look = new THREE.Vector3(0, 0, 0);
    this.curLook = new THREE.Vector3(0, 0, 0);
    this.shake = 0;
    this.goalZoom = 0;
    this.focus = null;
    this.dollyTime = 0;
    this.introT = 0;
    this.introActive = true;
    this._v = new THREE.Vector3();
    this.orbit = 0;
    this.orbitSpeed = 0;

    camera.position.copy(this.cur);
    camera.lookAt(0, 0, 0);
  }

  setMode(mode) {
    if (PRESETS[mode]) this.mode = mode;
  }

  cycleMode() {
    const keys = Object.keys(PRESETS);
    this.mode = keys[(keys.indexOf(this.mode) + 1) % keys.length];
    return this.mode;
  }

  startIntro() {
    this.introActive = true;
    this.introT = 0;
    this.orbit = -Math.PI * 0.75;
  }

  addShake(amount = 1) {
    this.shake = Math.min(2.4, this.shake + amount);
  }

  celebrate(seconds = 3) {
    this.goalZoom = seconds;
  }

  update(dt, match) {
    const preset = PRESETS[this.mode];
    const ball = match.ball;

    // camera target: blend between ball and the user's controlled player
    const ctrl = match.controlled;
    let fx = ball.x;
    let fz = ball.z;
    if (ctrl) {
      const d = Math.hypot(ctrl.x - ball.x, ctrl.z - ball.z);
      const w = clamp(1 - d / 28, 0, 0.5);
      fx = lerp(ball.x, ctrl.x, w * 0.5);
      fz = lerp(ball.z, ctrl.z, w * 0.5);
    }

    // keep the camera inside the arena
    const cx = clamp(fx, -PITCH.halfL + 8, PITCH.halfL - 8);
    const cz = clamp(fz, -PITCH.halfW + 6, PITCH.halfW - 6);

    this.target.set(cx, 0, cz);

    // Intro sweep: orbit around the centre spot
    if (this.introActive) {
      this.introT += dt;
      this.orbit += dt * 0.35;
      const t = clamp(this.introT / 4.6, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      const r = lerp(78, 46, ease);
      const h = lerp(12, preset.height, ease);
      const desired = this._v.set(
        Math.sin(this.orbit) * r,
        h,
        Math.cos(this.orbit) * r * 0.82,
      );
      this.camera.position.lerp(desired, 1 - Math.exp(-3.0 * dt));
      this.curLook.lerp(this._v.set(0, 1.6, 0), 1 - Math.exp(-4 * dt));
      this.camera.lookAt(this.curLook);
      if (t >= 1) {
        this.introActive = false;
        this.cur.copy(this.camera.position);
      }
      return;
    }

    // Dynamic distance based on how spread out the action is + goal zoom
    const baseBack = preset.back;
    const spreadBoost = clamp(match.ball.speed / 26, 0, 1) * 4;
    let back = baseBack + spreadBoost;

    if (this.goalZoom > 0) {
      this.goalZoom -= dt;
      const k = clamp(this.goalZoom / 3.4, 0, 1);
      // swoop in on the celebration, then ease back out to the restart
      const ease = Math.sin(Math.min(1, k * 1.35) * Math.PI) * 0.55 + k * 0.45;
      back = lerp(back, baseBack * 0.55, ease);
    }

    // mode-specific offsets
    const lateral = Math.sin(performance.now() * 0.00016) * preset.lateral * 10;
    const goalDir = clamp(cz / PITCH.halfW, -1, 1);
    const desiredX = cx - 1.0 + lateral * 0.4;
    const desiredZ = cz + back * 0.92;
    const desiredY = preset.height * (1 + clamp(Math.abs(cx) / PITCH.halfL, 0, 1) * 0.12);

    const smoothing = preset.smoothing;
    const k = 1 - Math.exp(-smoothing * dt);
    this.cur.x += (desiredX - this.cur.x) * k;
    this.cur.y += (desiredY - this.cur.y) * k;
    this.cur.z += (desiredZ - this.cur.z) * k;

    this.camera.position.copy(this.cur);

    // look target slightly ahead of the ball toward the attacking goal
    const aheadX = this._v.set(cx + clamp(ball.vx * 0.12, -4, 4), 1.2, cz + clamp(ball.vz * 0.1, -3, 3));
    const lk = 1 - Math.exp(-6 * dt);
    this.curLook.lerp(aheadX, lk);
    this.camera.lookAt(this.curLook);

    // camera shake
    if (this.shake > 0.001) {
      const s = this.shake * this.shake * 0.6;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-4.5 * dt);
    }

    // subtle dynamic FOV for speed
    const targetFov = preset.fov + clamp(match.ball.speed / 40, 0, 1) * 3;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-2 * dt));
      this.camera.updateProjectionMatrix();
    }
  }

  /** Map screen-space stick input (-1..1) to pitch-space movement. */
  screenToPitch(screenX, screenZ) {
    if (Math.abs(screenX) + Math.abs(screenZ) < 1e-4) return { x: 0, z: 0 };
    // The camera sits at +z looking toward -z. Screen up (screenZ < 0) pushes
    // the player away from the camera: +x. Screen right (screenX > 0) is -z.
    let x = -screenZ;
    let z = -screenX;
    // in top-down modes the axes rotate so "up" means "toward the far end"
    if (this.mode === 'tv') {
      x = -screenZ;
      z = -screenX;
    }
    const m = Math.hypot(x, z) || 1;
    return { x: x / Math.max(1, m), z: z / Math.max(1, m) };
  }

  applyAspect(aspect) {
    if (aspect < 1) {
      // portrait: widen the lens and raise the camera so the pitch still fits
      const preset = PRESETS[this.mode];
      this.camera.fov = Math.min(78, preset.fov * (1 + (1 - aspect) * 0.85));
      this.portrait = 1;
    } else {
      this.camera.fov = PRESETS[this.mode].fov;
      this.portrait = 0;
    }
    this.camera.updateProjectionMatrix();
  }
}
