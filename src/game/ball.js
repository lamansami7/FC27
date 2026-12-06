import { BALL, PITCH } from './constants.js';
import { clamp } from './math.js';

const R = BALL.radius;
const POST_R = 0.07;

/**
 * Deterministic ball simulation with spin (Magnus curve), bounce, board walls,
 * goal posts, crossbar and net capture. The pitch is a boarded indoor arena:
 * the ball never leaves play, which keeps the arcade pace high.
 */
export class Ball {
  constructor() {
    this.reset(0, 0);
  }

  reset(x = 0, z = 0) {
    this.x = x;
    this.y = R;
    this.z = z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.spin = 0; // y-axis spin -> horizontal curve
    this.rollDist = 0;
    this.inNet = null; // 'home' | 'away' when ball has crossed the line
    this.lastTouch = null;
    this.lastKickSpeed = 0;
    this.airborne = false;
    this.bounces = 0;
    this.frozen = false;
    this.shotId = 0;
    this._gkDuel = null;
    /** set when the ball strikes a post or bar: {kind, goal, at} */
    this.frameHit = null;
    /** seconds since the last kick — used to stop instant re-capture */
    this.sinceKick = 99;
  }

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  get speed3() {
    return Math.hypot(this.vx, this.vy, this.vz);
  }

  place(x, z, y = R) {
    this.x = x;
    this.z = z;
    this.y = y;
    this.vx = this.vy = this.vz = 0;
    this.spin = 0;
    this.airborne = false;
    this.inNet = null;
  }

  kick(vx, vy, vz, spin = 0) {
    this.vx = vx;
    this.vy = vy;
    this.vz = vz;
    this.spin = spin;
    this.airborne = vy > 0.8;
    this.lastKickSpeed = Math.hypot(vx, vy, vz);
    this.inNet = null;
    this.shotId++;
    this._gkDuel = null;
    this.sinceKick = 0;
  }

  step(dt, emit = () => {}) {
    // --- NaN / non-finite protection ---
    // If a bad value ever leaks into position, reset the ball to centre and
    // keep the match running rather than letting NaN propagate.
    if (!Number.isFinite(this.x) || !Number.isFinite(this.y) || !Number.isFinite(this.z)) {
      this.reset(0, 0);
      return;
    }
    if (!Number.isFinite(this.vx)) this.vx = 0;
    if (!Number.isFinite(this.vy)) this.vy = 0;
    if (!Number.isFinite(this.vz)) this.vz = 0;

    this.sinceKick += dt;
    if (this.frozen) return;

    const wasAir = this.y > R + 0.02 || Math.abs(this.vy) > 0.05;

    // --- Magnus effect (curved shots) ---
    if (this.spin !== 0 && this.speed > 2) {
      const ax = this.spin * this.vz * BALL.magnus * 60;
      const az = -this.spin * this.vx * BALL.magnus * 60;
      this.vx += ax * dt;
      this.vz += az * dt;
      this.spin *= Math.exp(-1.1 * dt);
    }

    // --- gravity + drag ---
    this.vy += BALL.gravity * dt;
    const drag = Math.exp(-(wasAir ? BALL.airDrag : BALL.rollDrag) * dt);
    this.vx *= drag;
    this.vz *= drag;

    // clamp speed
    const sp = this.speed;
    if (sp > BALL.maxSpeed) {
      this.vx = (this.vx / sp) * BALL.maxSpeed;
      this.vz = (this.vz / sp) * BALL.maxSpeed;
    }

    // Track the previous state so we can detect goal-line tunnelling between
    // sub-steps (a fast low shot can cross the line in a single tick).
    const prevX = this.x;
    const prevY = this.y;
    const prevZ = this.z;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    this.rollDist += Math.hypot(this.vx, this.vz) * dt;

    // --- swept goal-line detection (tunnelling safety net) ---
    // If the ball was at or inside the goal line zone and is now outside it,
    // it crossed the line between sub-steps. Register a goal even if _boards
    // never got a chance to see it at |x| > hx + R. A crossing only counts as
    // a goal when it happens within the goal mouth and below the crossbar;
    // anything else hits the advertising board behind the goal.
    const hx = PITCH.halfL;
    const gw = PITCH.goalWidth / 2;
    const gh = PITCH.goalHeight;
    if (!this.inNet && Math.abs(prevX) <= hx + R && Math.abs(this.x) > hx + R) {
      const s = Math.sign(this.x);
      const lineX = s * hx;
      const dx = this.x - prevX;
      const t = dx !== 0 ? (lineX - prevX) / dx : 1;
      const tt = clamp(t, 0, 1);
      const zAtLine = prevZ + (this.z - prevZ) * tt;
      const yAtLine = prevY + (this.y - prevY) * tt;
      if (Math.abs(zAtLine) <= gw + R && yAtLine >= -R && yAtLine <= gh + R) {
        const team = s > 0 ? 'home' : 'away'; // home attacks +x
        this.inNet = team;
        emit('goal', { team, x: lineX, z: zAtLine, y: yAtLine });
      }
    }

    // --- ground ---
    if (this.y <= R) {
      this.y = R;
      if (this.vy < -1.4) {
        const impact = -this.vy;
        this.vy = impact * BALL.groundRestitution;
        this.vx *= 0.965;
        this.vz *= 0.965;
        this.bounces++;
        emit('bounce', { x: this.x, z: this.z, power: impact });
      } else {
        this.vy = 0;
        this.airborne = false;
      }
      if (Math.abs(this.vy) < 1.4) this.airborne = false;
    } else if (this.y > R + 0.05) {
      this.airborne = true;
    }

    this._goalFrame(emit);
    if (!this.inNet) this._boards(emit);
    else this._net(dt, emit);
  }

  /** Posts + crossbar collision for both goals. */
  _goalFrame(emit) {
    const hx = PITCH.halfL;
    const gw = PITCH.goalWidth / 2;
    const gh = PITCH.goalHeight;

    for (const sx of [-1, 1]) {
      const gx = sx * hx;
      // only care near the goal line
      if (Math.abs(this.x - gx) > 1.4) continue;

      // posts
      for (const pz of [-gw, gw]) {
        const dx = this.x - gx;
        const dz = this.z - pz;
        const d = Math.hypot(dx, dz);
        const min = R + POST_R;
        if (d < min && this.y < gh + 0.2) {
          const nx = dx / (d || 1);
          const nz = dz / (d || 1);
          const push = min - d;
          this.x += nx * push;
          this.z += nz * push;
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            this.vx -= 1.75 * vn * nx;
            this.vz -= 1.75 * vn * nz;
            this.frameHit = { kind: 'post', goal: sx, at: this.rollDist };
            emit('post', { x: this.x, z: this.z, side: sx });
          }
        }
      }

      // crossbar
      if (Math.abs(this.z) < gw && Math.abs(this.y - gh) < R + POST_R) {
        const vn = this.vy;
        const dx = this.x - gx;
        if (Math.abs(dx) < R + POST_R) {
          if (vn > 0) this.vy = -vn * BALL.postRestitution;
          else this.vy = Math.abs(vn) * BALL.postRestitution;
          this.y = gh + (this.y > gh ? 1 : -1) * (R + POST_R);
          this.frameHit = { kind: 'crossbar', goal: sx, at: this.rollDist };
          emit('crossbar', { x: this.x, z: this.z, side: sx });
        }
      }
    }
  }

  /** Board walls around the arena, with openings at the two goals. */
  _boards(emit) {
    const hx = PITCH.halfL;
    const hz = PITCH.halfW;
    const gw = PITCH.goalWidth / 2;

    // side lines
    if (Math.abs(this.z) > hz - R) {
      const s = Math.sign(this.z);
      this.z = s * (hz - R);
      this.vz = -this.vz * BALL.wallRestitution;
      this.vx *= 0.94;
      emit('wall', { x: this.x, z: this.z, side: s });
    }

    // goal lines: board except inside goal mouth
    if (Math.abs(this.x) > hx - R) {
      const s = Math.sign(this.x);
      const inMouth = Math.abs(this.z) < gw - R * 0.5 && this.y < PITCH.goalHeight - R * 0.5;
      if (!inMouth) {
        this.x = s * (hx - R);
        this.vx = -this.vx * BALL.wallRestitution;
        this.vz *= 0.94;
        emit('wall', { x: this.x, z: this.z, side: s });
      } else if (Math.abs(this.x) > hx + R) {
        // crossed the line -> goal
        const team = s > 0 ? 'home' : 'away'; // home attacks +x
        this.inNet = team;
        emit('goal', { team, x: this.x, z: this.z, y: this.y });
      }
    }
  }

  /** Net drags the ball to a stop inside the goal. */
  _net(dt, emit) {
    const s = this.inNet === 'home' ? 1 : -1;
    const backX = s * (PITCH.halfL + PITCH.goalDepth);
    this.vx *= Math.exp(-6.5 * dt);
    this.vy *= Math.exp(-6.5 * dt);
    this.vz *= Math.exp(-6.5 * dt);
    if (s > 0 && this.x > backX - R) {
      this.x = backX - R;
      this.vx = -Math.abs(this.vx) * 0.18;
      emit('net', { x: this.x, z: this.z });
    } else if (s < 0 && this.x < backX + R) {
      this.x = backX + R;
      this.vx = Math.abs(this.vx) * 0.18;
      emit('net', { x: this.x, z: this.z });
    }
    this.z = clamp(this.z, -PITCH.goalWidth / 2 + R, PITCH.goalWidth / 2 - R);
  }
}

/** Predicted ball position a short time ahead (used by AI + keeper). */
export function predictBall(ball, t, out = { x: 0, z: 0, y: 0 }) {
  out.x = ball.x + ball.vx * t;
  out.y = Math.max(R, ball.y + ball.vy * t + 0.5 * BALL.gravity * t * t);
  out.z = ball.z + ball.vz * t;
  return out;
}

/** Where a ball rolling toward a goal line will cross it (z at the line). */
export function crossPoint(ball, goalX) {
  if (Math.abs(ball.vx) < 0.4) return null;
  const t = (goalX - ball.x) / ball.vx;
  if (t < 0 || t > 2.4) return null;
  const z = ball.z + ball.vz * t;
  const y = Math.max(0.1, ball.y + ball.vy * t + 0.5 * BALL.gravity * t * t);
  if (Math.abs(z) > PITCH.goalWidth / 2 + 0.6 || y > PITCH.goalHeight + 0.4) return null;
  return { z, y, t };
}
