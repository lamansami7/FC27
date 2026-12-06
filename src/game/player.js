import { PLAYER } from './constants.js';
import { angleLerp, approach, clamp } from './math.js';

let nextId = 1;

export class Player {
  /**
   * @param {object} opts
   * @param {'home'|'away'} opts.team
   * @param {number} opts.index slot in the formation
   */
  constructor(opts) {
    this.id = nextId++;
    this.team = opts.team;
    this.index = opts.index;
    this.role = opts.role;
    this.label = opts.label;
    this.num = opts.num;
    this.name = opts.name || 'Player';
    this.pace = opts.pace ?? 1;
    this.power = opts.power ?? 1;
    this.isUser = !!opts.isUser;

    this.home = { x: opts.x, z: opts.z };
    this.x = opts.x;
    this.z = opts.z;
    this.vx = 0;
    this.vz = 0;
    this.facing = opts.team === 'home' ? 0 : Math.PI;
    this.stamina = 1;
    this.fatigue = 0;
    this.kickCd = 0;
    this.controlCd = 0;
    this.tackleCd = 0;
    this._moveX = 0;
    this._moveZ = 0;
    this._sprint = false;
    this._presser = false;
    this.sprinting = false;
    // deterministic per-player phase so identical rigs never animate in lockstep
    this.animPhase = ((this.id * 0.13) % 1) * 10;
    this.kickAnim = 0;
    this.tackleAnim = 0;
    this.diveAnim = 0;
    this.diveDir = 0;
    this.flash = 0;
    this.celebrate = 0;
    this.lastAction = '';
    this.decisionTimer = 0;
    this.aiTarget = { x: opts.x, z: opts.z };
    this.aiLook = 0.6;
    this.holdTimer = 0;

    // --- discipline -------------------------------------------------
    /** bookings for this player; two yellows make a red */
    this.cards = 0;
    this.sentOff = false;
    this.goals = 0;

    // --- aerial + animation state owned by the simulation --------
    this.headerCd = 0;
    this.headerAnim = 0;
    this.jumpAnim = 0;
    /** which leg strikes the ball (1 = right, 0 = left) */
    this.kickLeg = this.id % 2;
    this.kickProgress = 1;
    this.diveHold = 0;
  }

  /**
   * Bring a substitute on in this player's body. Copying identity onto the
   * existing object keeps every reference (models, possession, the controlled
   * pointer) valid, which is what makes mid-match subs safe.
   */
  takeOver(entry) {
    this.name = entry.name;
    this.num = entry.num;
    this.pace = entry.pace;
    this.power = entry.power;
    this.role = entry.role;
    this.label = entry.label;
    this.stamina = 1;
    this.fatigue = 0;
    this.flash = 0.7;
    this.cards = 0;
    this.celebrate = 0;
    this.kickCd = 0;
    this.controlCd = 0.25;
    this.headerCd = 0;
  }

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  get isKeeper() {
    return this.role === 'GK';
  }

  maxSpeed() {
    const f = 1 - this.fatigue * 0.3;
    const base = this.sprinting ? PLAYER.sprintSpeed : PLAYER.runSpeed;
    return base * this.pace * f;
  }

  resetTo(x, z) {
    this.x = x;
    this.z = z;
    this.vx = 0;
    this.vz = 0;
    this.kickCd = 0;
    this.controlCd = 0;
  }

  /** Apply a desired movement direction (unit-ish) for this frame. */
  move(dirX, dirZ, sprint, dt) {
    // Never let a non-finite state poison the match: bail out and park the
    // player at his home slot so the simulation keeps running.
    if (
      !Number.isFinite(dirX) ||
      !Number.isFinite(dirZ) ||
      !Number.isFinite(this.x) ||
      !Number.isFinite(this.z) ||
      !Number.isFinite(this.vx) ||
      !Number.isFinite(this.vz)
    ) {
      this.x = this.home.x;
      this.z = this.home.z;
      this.vx = 0;
      this.vz = 0;
      return;
    }

    const mag = Math.hypot(dirX, dirZ);
    this.sprinting = sprint && this.fatigue < 0.92 && mag > 0.15;
    const cap = this.maxSpeed();
    let tx = 0;
    let tz = 0;
    if (mag > 1e-4) {
      tx = (dirX / Math.max(1, mag)) * cap;
      tz = (dirZ / Math.max(1, mag)) * cap;
    }
    const accel = mag > 1e-4 ? PLAYER.accel : PLAYER.decel;
    const dvx = tx - this.vx;
    const dvz = tz - this.vz;
    const d = Math.hypot(dvx, dvz);
    const step = Math.min(d, accel * dt);
    if (d > 1e-5) {
      this.vx += (dvx / d) * step;
      this.vz += (dvz / d) * step;
    }

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // stamina model
    const effort = this.speed / PLAYER.sprintSpeed;
    if (this.sprinting) {
      this.stamina = clamp(this.stamina - PLAYER.staminaDrain * dt, 0, 1);
    } else {
      this.stamina = clamp(this.stamina + PLAYER.staminaRegen * dt * (1 - effort * 0.5), 0, 1);
    }
    this.fatigue = 1 - this.stamina;

    // facing follows movement
    if (this.speed > 0.5) {
      const want = Math.atan2(this.vx, this.vz);
      this.facing = angleLerp(this.facing, want, PLAYER.turnRate * dt * 0.5);
    }

    this.animPhase += this.speed * dt * 2.1;
    if (this.kickCd > 0) this.kickCd -= dt;
    if (this.controlCd > 0) this.controlCd -= dt;
    if (this.tackleCd > 0) this.tackleCd -= dt;
    if (this.headerCd > 0) this.headerCd -= dt;
    if (this.kickAnim > 0) this.kickAnim = Math.max(0, this.kickAnim - dt * 3.6);
    // progress through the strike: the rig uses this to time the boot
    this.kickProgress = Math.min(1, this.kickProgress + dt * 3.6);
    if (this.tackleAnim > 0) this.tackleAnim = Math.max(0, this.tackleAnim - dt * 3.2);
    if (this.diveAnim > 0) this.diveAnim = Math.max(0, this.diveAnim - dt * 1.9);
    if (this.headerAnim > 0) this.headerAnim = Math.max(0, this.headerAnim - dt * 2.4);
    if (this.jumpAnim > 0) this.jumpAnim = Math.max(0, this.jumpAnim - dt * 2.4);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 2);
    if (this.celebrate > 0) this.celebrate = Math.max(0, this.celebrate - dt * 0.55);
  }

  faceToward(x, z, dt) {
    const want = Math.atan2(x - this.x, z - this.z);
    this.facing = angleLerp(this.facing, want, 10 * dt);
  }

  triggerKick(power = 1) {
    this.kickAnim = 1;
    this.kickProgress = 0;
    this.kickCd = PLAYER.kickCooldown;
    this.lastAction = 'kick';
    this._kickPower = power;
  }

  triggerTackle() {
    this.tackleAnim = 1;
    this.lastAction = 'tackle';
  }

  /** A headed clearance or attempt. */
  triggerHeader() {
    this.headerAnim = 1;
    this.jumpAnim = 1;
    this.headerCd = PLAYER.headerCooldown;
    this.lastAction = 'header';
  }

  dive(dir) {
    this.diveAnim = 1;
    this.diveDir = dir;
    this.lastAction = 'dive';
  }

  /** Body lean while accelerating — used for animation flavour. */
  lean() {
    return clamp(this.speed / PLAYER.sprintSpeed, 0, 1);
  }
}

export function formationPositions(team) {
  return team === 'home' ? 1 : -1;
}
