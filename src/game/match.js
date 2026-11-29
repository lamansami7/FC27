import { BALL, MATCH, PITCH, PLAYER, DIFFICULTY } from './constants.js';
import { Ball } from './ball.js';
import { Player } from './player.js';
import { clubById, FORMATION, makeSquad } from './teams.js';
import {
  clamp,
  dist,
  makeRng,
  rand,
  sign,
  wrapAngle,
} from './math.js';
import {
  bestPass,
  chooseShot,
  goalDist,
  decideOnBall,
  selectPresser,
  updateAiOffBall,
} from './ai.js';
import { keeperSave } from './keeper.js';

export class Match {
  /**
   * @param {object} cfg
   * @param {string} cfg.homeClub
   * @param {string} cfg.awayClub
   * @param {number} cfg.minutes        match length in real minutes
   * @param {string} cfg.difficulty     difficulty id
   * @param {boolean} cfg.userHome      is the user's team at home?
   * @param {'home'|'away'} [cfg.userTeam]
   * @param {number} [cfg.seed]
   */
  constructor(cfg) {
    this.cfg = cfg;
    this.balanced = cfg.balanced ?? 1; // matches team strength
    this.seed = cfg.seed ?? Math.floor(Math.random() * 1e9);
    this.rng = makeRng(this.seed);
    this.diff = DIFFICULTY[cfg.difficulty] || DIFFICULTY.pro;

    this.homeClub = clubById(cfg.homeClub);
    this.awayClub = clubById(cfg.awayClub);
    this.userTeam = cfg.userTeam || 'home';
    this.userHome = this.userTeam === 'home';
    this.awayTeam = this.userHome ? 'home' : 'away';

    /** Training mode: no clock, opponents hold shape and do not press. */
    this.practice = !!cfg.practice;
    this.minutes = cfg.minutes ?? 4;
    this.clock = 0;
    this.duration = this.practice ? Infinity : this.minutes * 60;
    this.half = 1;
    this.halftimeAt = this.practice ? Infinity : this.duration / 2;

    this.score = { home: 0, away: 0 };
    this.state = 'kickoff'; // kickoff | play | goal | halftime | fulltime
    this.stateTimer = MATCH.kickoffPause;
    this.kickoffTeam = this.userTeam;
    this.lastGoal = null;

    this.firstKickoff = this.userTeam;
    this.ball = new Ball();
    this.players = [];
    this.possessor = null;
    this.presser = null;
    this.controlled = null;
    this.controlledSwitchLock = 0;

    this.stats = {
      home: { shots: 0, onTarget: 0, goals: 0, passes: 0, passesDone: 0, tackles: 0, possession: 0, saves: 0, xg: 0 },
      away: { shots: 0, onTarget: 0, goals: 0, passes: 0, passesDone: 0, tackles: 0, possession: 0, saves: 0, xg: 0 },
    };
    this.possessionFrames = { home: 0, away: 0 };
    this.events = [];
    this.emit = () => {};
    this.input = {
      moveX: 0,
      moveZ: 0,
      sprint: false,
      action: null, // 'pass' | 'shoot' | 'tackle' | 'switch'
      actionPower: 0.7,
      /** world-space aim direction derived from the stick by the camera */
      aimX: 0,
      aimZ: 0,
      /** 'left' | 'right' | null — used to pick which side of the goal to hit */
      aimSide: null,
    };
    this.celebrateTimer = 0;
    this.cameraShake = 0;
    this.highlight = null;
    this.build();
    this.placeKickoff(this.kickoffTeam);
  }

  build() {
    const rng = this.rng;
    const homeSquad = makeSquad(this.homeClub, rng, this.userHome);
    const awaySquad = makeSquad(this.awayClub, rng, !this.userHome);
    const diff = this.diff;

    FORMATION.forEach((slot, i) => {
      const home = new Player({
        team: 'home',
        index: i,
        role: slot.role,
        label: slot.label,
        num: slot.num,
        name: homeSquad[i].name,
        pace: homeSquad[i].pace * (this.userHome ? 1 : diff.speed),
        power: homeSquad[i].power,
        isUser: false,
        x: slot.x,
        z: slot.z,
      });
      const away = new Player({
        team: 'away',
        index: i,
        role: slot.role,
        label: slot.label,
        num: slot.num,
        name: awaySquad[i].name,
        pace: awaySquad[i].pace * (this.userHome ? diff.speed : 1),
        power: awaySquad[i].power,
        isUser: false,
        x: -slot.x,
        z: -slot.z,
      });
      this.players.push(home, away);
    });

    // user club gets a nice pace bump so it feels responsive
    for (const p of this.players) {
      if (p.team === this.userTeam) p.pace *= 1.015;
    }
    this.controlled = this.closestToBall(this.userTeam, true);
    if (this.controlled) this.controlled.isUser = this.controlled.team === this.userTeam;
  }

  playersOf(team) {
    return this.players.filter((p) => p.team === team);
  }

  keeperOf(team) {
    return this.players.find((p) => p.team === team && p.isKeeper);
  }

  opponentsOf(team) {
    return this.players.filter((p) => p.team !== team);
  }

  nearestOpponent(p) {
    let best = null;
    let bd = Infinity;
    for (const o of this.players) {
      if (o.team === p.team) continue;
      const d = dist(p.x, p.z, o.x, o.z);
      if (d < bd) {
        bd = d;
        best = { player: o, d };
      }
    }
    return best;
  }

  closestToBall(team, excludeKeeper = true) {
    let best = null;
    let bd = Infinity;
    for (const p of this.players) {
      if (p.team !== team) continue;
      if (excludeKeeper && p.isKeeper) continue;
      const d = dist(p.x, p.z, this.ball.x, this.ball.z);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  /** Reset positions for a kickoff / restart. */
  placeKickoff(team) {
    this.kickoffTeam = team;
    const b = this.ball;
    b.reset(0, 0);
    b.frameHit = null;
    this._outKeeper = null;
    b.frozen = false;
    this.possessor = null;
    for (const p of this.players) {
      const side = p.team === 'home' ? 1 : -1; // home attacks +x
      const slot = FORMATION[p.index];
      // defence sits deep in its own half
      p.home.x = slot.x * (p.team === 'home' ? 1 : -1);
      p.home.z = slot.z * (p.team === 'home' ? 1 : -1);
      p.x = p.isKeeper
        ? -side * (PITCH.halfL - 3.4)
        : -side * (14 + Math.abs(slot.x) * 0.42);
      p.z = slot.z * (p.team === 'home' ? 1 : -1) * 0.92;
      p.vx = p.vz = 0;
      p.stamina = Math.min(1, p.stamina + 0.06);
      p.fatigue = 1 - p.stamina;
      p.facing = side > 0 ? 0 : Math.PI;
      p.kickCd = 0;
      p.controlCd = 0.2;
      p._moveX = p._moveZ = 0;
      p._sprint = false;
    }
    // the kicking team's striker stands over the ball
    const striker = this.players.find((p) => p.team === team && p.role === 'ST');
    if (striker) {
      striker.x = -1.6;
      striker.z = 0;
    }
    this.controlled = this.closestToBall(this.userTeam, true) || this.closestToBall(this.userTeam, false);
    for (const p of this.players) p.isUser = false;
    if (this.controlled) {
      this.controlled.isUser = true;
    }
    if (team === this.userTeam && striker && striker.team === this.userTeam) {
      b.place(-1.0, 0);
      this.possessor = striker;
      this.controlled = striker;
      striker.isUser = true;
    } else {
      b.place(1.0, 0);
    }
    this.state = 'kickoff';
    this.stateTimer = MATCH.kickoffPause;
  }

  setInput(input) {
    this.input.moveX = input.moveX || 0;
    this.input.moveZ = input.moveZ || 0;
    this.input.sprint = !!input.sprint;
    this.input.aimX = input.aimX ?? input.moveX ?? 0;
    this.input.aimZ = input.aimZ ?? input.moveZ ?? 0;
    this.input.aimSide = input.aimSide ?? null;
    if (input.action) {
      this.input.action = input.action;
      this.input.actionPower = input.actionPower ?? 0.7;
    }
  }

  consumeAction() {
    const a = this.input.action;
    this.input.action = null;
    return a;
  }

  /** Switch the user's controlled player. */
  switchPlayer(force = false) {
    if (this.controlledSwitchLock > 0 && !force) return;
    const target = this.closestToBall(this.userTeam, true);
    if (target && target !== this.controlled) {
      if (this.controlled) this.controlled.isUser = false;
      this.controlled = target;
      target.isUser = true;
      this.controlledSwitchLock = 0.25;
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- update
  update(dt) {
    // Catch up with real elapsed time so the match never runs in slow motion
    // on a slow frame, but never explode after a long tab-switch either.
    dt = Math.min(dt, 0.1);
    const steps = Math.max(1, Math.min(MATCH.maxSubSteps, Math.ceil(dt / MATCH.dt)));
    const sub = dt / steps;
    for (let i = 0; i < steps; i++) this.tick(sub);
  }

  /** Single funnel for ball physics events so goals are only reported once. */
  _ballEvent = (type, data) => {
    if (type === 'goal') {
      if (this.state === 'play') this.registerGoal(data.team);
      return;
    }
    this.emit(type, data);
  };

  tick(dt) {
    if (this.controlledSwitchLock > 0) this.controlledSwitchLock -= dt;
    if (this.cameraShake > 0) this.cameraShake = Math.max(0, this.cameraShake - dt * 1.8);

    if (this.state === 'fulltime') {
      this.ball.step(dt, this._ballEvent);
      return;
    }

    if (
      this.state === 'kickoff' ||
      this.state === 'goal' ||
      this.state === 'halftime' ||
      this.state === 'outofplay'
    ) {
      this.stateTimer -= dt;
      if (this.state === 'kickoff' || this.state === 'outofplay') {
        this.ball.frozen = true;
      } else {
        this.ball.step(dt, this._ballEvent);
      }
      // keep players walking into position during a pause
      this.updatePlayers(dt, true);
      if (this.stateTimer <= 0) this.endPause();
      return;
    }

    // --- live play ---
    this._lastDt = dt;
    this.clock += dt;
    this.ball.step(dt, this._ballEvent);
    this.updatePlayers(dt, false);

    // keepers get a chance to deny anything heading toward goal
    for (const team of ['home', 'away']) {
      const gk = this.keeperOf(team);
      if (gk) keeperSave(this, gk, dt);
    }

    this.updatePossession(dt);
    this.updateControlled(dt);
    this.checkOutOfPlay();

    if (Number.isFinite(this.duration) && this.clock >= this.duration) this.fulltime();
    else if (this.half === 1 && this.clock >= this.halftimeAt) this.halftime();
  }

  /**
   * Arcade out-of-play rules.
   *
   * A ball that hits the frame and rebounds back into the pitch is a dead ball
   * in real football only if it crossed the line — but a rebound *behind* the
   * goal mouth is ambiguous, so we treat a post/bar hit as "out" once the ball
   * has travelled away from the goal again. That stops the odd situation where
   * a ricochet just hangs around the six-yard box.
   */
  checkOutOfPlay() {
    const b = this.ball;
    if (this.state !== 'play' || b.inNet) return;

    // Stalemate breaker: if the ball has been motionless and unclaimed for a
    // while (typically wedged in a corner against the boards) restart play from
    // the nearest goal. Without this a match can silently stall forever.
    if (!this.possessor && b.speed < 0.7) {
      this._stuckTimer = (this._stuckTimer || 0) + this._lastDt;
      if (this._stuckTimer > 3.5) {
        this._stuckTimer = 0;
        this.deadBall(b.x > 0 ? 'home' : 'away', 'stuck');
        return;
      }
    } else {
      this._stuckTimer = 0;
    }

    if (b.frameHit) {
      // wait until the ball has moved a moment away from the frame
      const moved = b.rollDist - b.frameHit.at;
      const away = Math.abs(b.x) < PITCH.halfL - 2.5;
      if (moved > 6 && away) {
        this.deadBall(b.frameHit.goal === 1 ? 'home' : 'away', 'frame');
      }
    }
  }

  /** Restart after a dead ball: goal kick to the defending team. */
  deadBall(attackingTeam, reason) {
    const b = this.ball;
    b.frameHit = null;
    const defending = attackingTeam === 'home' ? 'away' : 'home';
    const gk = this.keeperOf(defending);
    this.state = 'outofplay';
    this.stateTimer = MATCH.outOfPlayPause;
    this.lastOutReason = reason;
    b.place(
      (defending === 'home' ? -1 : 1) * (PITCH.halfL - 6.5),
      clamp(b.z, -9, 9),
    );
    b.frozen = true;
    this.possessor = null;
    if (gk) {
      gk.controlCd = 0.35;
      this._outKeeper = gk;
    }
    this.emit('outofplay', { team: defending, reason });
  }

  endPause() {
    if (this.state === 'outofplay') {
      const gk = this._outKeeper;
      this._outKeeper = null;
      this.state = 'play';
      this.ball.frozen = false;
      this.ball.frameHit = null;
      if (gk) {
        this.possessor = gk;
        gk.holdTimer = 0.55;
      }
      return;
    }
    if (this.state === 'goal') {
      this.placeKickoff(this.lastGoal === 'home' ? 'away' : 'home');
      this.state = 'kickoff';
      this.stateTimer = MATCH.kickoffPause;
      return;
    }
    if (this.state === 'halftime') {
      this.half = 2;
      // whoever did not kick off the first half gets the second half
      this.placeKickoff(this.firstKickoff === 'home' ? 'away' : 'home');
      return;
    }
    this.state = 'play';
    this.ball.frozen = false;
    this.possessor = this.closestToBallPlayer();
    if (this.possessor) this.possessor.controlCd = 0.4;
  }

  closestToBallPlayer() {
    let best = null;
    let bd = Infinity;
    for (const p of this.players) {
      if (p.isKeeper) continue;
      const d = dist(p.x, p.z, this.ball.x, this.ball.z);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return bd < BALL.controlRadius + 0.6 ? best : null;
  }

  updateControlled(dt) {
    if (this.state !== 'play') return;
    // auto-switch when the ball is loose and close to a teammate
    if (this.controlledSwitchLock <= 0) {
      const nearest = this.closestToBall(this.userTeam, true);
      if (nearest && nearest !== this.controlled) {
        const c = this.controlled;
        const cd = c ? dist(c.x, c.z, this.ball.x, this.ball.z) : 999;
        const nd = dist(nearest.x, nearest.z, this.ball.x, this.ball.z);
        if (nd + 2.5 < cd && this.possessor?.team !== this.userTeam) {
          this.switchPlayer(true);
        }
      }
    }
  }

  /**
   * Move every player. For AI-controlled teams this runs the tactical brain.
   * Input-driven behaviour is applied to the user's controlled player.
   */
  updatePlayers(dt, paused) {
    const ball = this.ball;
    const diff = this.diff;

    // each team picks a presser + the two closest players to hunt a loose ball
    for (const team of ['home', 'away']) {
      const sorted = this.players
        .filter((p) => p.team === team && !p.isKeeper)
        .sort(
          (a, b) =>
            dist(a.x, a.z, ball.x, ball.z) - dist(b.x, b.z, ball.x, ball.z),
        );
      if (team === this.userTeam) this.presser = sorted[0];
      for (let i = 0; i < sorted.length; i++) {
        sorted[i]._presser = i === 0;
        sorted[i]._chase = i < 2;
        sorted[i]._support = i === 2;
      }
    }

    for (const p of this.players) {
      const team = p.team;
      const isUserControlled = p === this.controlled && !paused && this.state === 'play';

      if (isUserControlled) {
        this.controlUser(p, dt);
        continue;
      }

      if (paused) {
        // walk back to formation during stoppages
        const dx = p.home.x - p.x;
        const dz = p.home.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 1.2) {
          p.move(dx / d, dz / d, false, dt * 1.4);
        } else {
          p.move(0, 0, false, dt);
        }
        continue;
      }

        // ---------------- AI ----------------
      const isOurCarrier = this.possessor === p;
      if (isOurCarrier) {
        this.aiOnBall(p, dt);
      } else {
        this.aiOffBall(p, dt);
      }
      p.move(p._moveX || 0, p._moveZ || 0, p._sprint || false, dt);
    }
  }

  controlUser(p, dt) {
    const { moveX, moveZ, sprint } = this.input;
    if (p.kickCd > 0) p.kickCd -= dt;
    if (p.controlCd > 0) p.controlCd -= dt;
    if (p.tackleCd > 0) p.tackleCd -= dt;
    const mag = Math.hypot(moveX, moveZ);
    if (mag > 0.06) {
      // facing is locked toward the goal when shooting, otherwise follows input
      p.move(moveX, moveZ, sprint, dt);
    } else {
      p.move(0, 0, sprint && false, dt);
      if (this.possessor === p) {
        // shield the ball: face the nearest opponent
        const near = this.nearestOpponent(p);
        if (near && near.d < 3) p.faceToward(near.player.x, near.player.z, dt);
        else p.faceToward(sign(p.team === 'home' ? 1 : -1) * PITCH.halfL, 0, dt);
      }
    }

    // idle assist: if the player sits on the ball with no input, the team
    // keeps playing instead of freezing the match
    if (this.possessor === p && mag < 0.06) {
      p.userIdle = (p.userIdle || 0) + dt;
      if (p.userIdle > 1.1) {
        p.userIdle = 0;
        const pass = bestPass(this, p, 34);
        if (pass) this.aiPass(p, pass.player);
        else if (goalDist(p, p.team) < 26) {
          const shot = chooseShot(this, p, 0.7);
          if (shot) this.aiShoot(p, shot);
        }
      }
    } else {
      p.userIdle = 0;
    }

    const action = this.consumeAction();
    if (action === 'pass') this.userPass(p);
    else if (action === 'shoot') this.userShoot(p);
    else if (action === 'tackle') this.userTackle(p);
    else if (action === 'switch') this.switchPlayer(true);
  }

  // ------------------------------------------------------------- user acts
  userPass(p) {
    if (this.possessor !== p) {
      // pressing pass without the ball is a tackle attempt
      this.userTackle(p);
      return;
    }
    if (p.kickCd > 0) return;

    const dir = sign(p.team === 'home' ? 1 : -1);

    // Aim comes from the stick in world space; with no stick input we pass
    // forward toward the goal. This is what makes passing feel intentional.
    let aimX = this.input.aimX;
    let aimZ = this.input.aimZ;
    let hasAim = Math.hypot(aimX, aimZ) > 0.18;
    if (!hasAim) {
      aimX = dir;
      aimZ = 0;
    }

    // Pick the teammate that best matches the aim direction, is reachable, and
    // whose lane is not blocked by an opponent.
    let best = null;
    let bestScore = -Infinity;
    for (const m of this.players) {
      if (m.team !== p.team || m === p) continue;
      const dx = m.x - p.x;
      const dz = m.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 2.4 || d > 48) continue;

      const dot = (dx * aimX + dz * aimZ) / (d * (Math.hypot(aimX, aimZ) || 1));
      // generous cone when we have a real aim, tighter when falling back
      const minDot = hasAim ? 0.05 : 0.45;
      if (dot < minDot) continue;

      let score = dot * 3.4 - d * 0.028;
      // reward progressive passes (toward the goal we attack)
      score += clamp((dx * dir) / 12, -1.1, 1.4);
      // reward space around the receiver
      let space = 12;
      for (const o of this.players) {
        if (o.team === p.team) continue;
        const od = dist(o.x, o.z, m.x, m.z);
        if (od < space) space = od;
      }
      score += clamp(space, 0, 9) * 0.22;
      // don't pass back to the keeper unless he is clearly the option
      if (m.isKeeper) score -= 2.4;
      // blocked lane? strongly discourage
      if (this.laneBlocked(p, m)) score -= 2.2;

      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }

    if (!best) {
      // no receiver: knock it into space ahead
      this.kickBall(p, aimX * dir, aimZ, 16, 1.5, 0, p.power);
      this.stats[p.team].passes++;
      this.possessor = null;
      this.emit('pass', { team: p.team, player: p, x: p.x, z: p.z });
      return;
    }

    // lead the receiver slightly so passes meet them in stride
    const dx = best.x - p.x;
    const dz = best.z - p.z;
    const d = Math.hypot(dx, dz);
    const lead = clamp(d / 26, 0, 0.4);
    const tx = best.x + best.vx * lead;
    const tz = best.z + best.vz * lead;
    const sp = clamp(d * 1.45 + 5.5, 8, 29);
    const air = d > 20 ? clamp(d * 0.05, 0.9, 2.2) : clamp(d * 0.035, 0.4, 1.2);

    p.triggerKick(0.55);
    p.faceToward(tx, tz, 0.3);
    this.kickBall(p, tx - p.x, tz - p.z, sp, air, 0, p.power);
    this.stats[p.team].passes++;
    this.possessor = null;
    this._pendingPass = { from: p, to: best, time: 0.3 };
    this.emit('pass', { team: p.team, player: p, x: p.x, z: p.z });
  }

  /** Is a teammate's receiving lane blocked by an opponent? */
  laneBlocked(from, to) {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) return false;
    for (const o of this.players) {
      if (o.team === from.team) continue;
      const t = clamp(((o.x - from.x) * dx + (o.z - from.z) * dz) / (len * len), 0, 1);
      if (t < 0.12 || t > 0.92) continue;
      const px = from.x + dx * t;
      const pz = from.z + dz * t;
      if (dist(px, pz, o.x, o.z) < 2.3) return true;
    }
    return false;
  }

  userShoot(p) {
    if (this.possessor !== p) {
      this.userTackle(p);
      return;
    }
    if (p.kickCd > 0) return;

    const dir = sign(p.team === 'home' ? 1 : -1);
    const goalX = dir * PITCH.halfL;
    const gk = this.keeperOf(p.team === 'home' ? 'away' : 'home');
    const gw = PITCH.goalWidth / 2 - 0.45;

    // Aim: the stick selects which side of the mouth to hit. Pushing laterally
    // (in world space) picks that post; pushing straight ahead aims at the
    // corner away from the keeper.
    const stickZ = this.input.aimZ;
    const lateral = Math.abs(stickZ);
    let side;
    if (lateral > 0.22) {
      side = sign(stickZ);
    } else if (gk) {
      side = sign(p.z - gk.z) || sign(-gk.z) || 1;
    } else {
      side = sign(-p.z) || 1;
    }

    // Blend between "safe corner" and full-power top corner.
    const placement = gk ? 0.72 + lateral * 0.28 : 0.85;
    let aimZ = side * gw * placement;
    // If the keeper is already covering that side, go across him.
    if (gk && Math.sign(gk.z) === side && Math.abs(gk.z) > gw * 0.45 && lateral < 0.6) {
      aimZ = -side * gw * 0.9;
    }
    aimZ = clamp(aimZ, -gw, gw);

    const power = clamp(this.input.actionPower ?? 0.75, 0.3, 1);
    const d = dist(p.x, p.z, goalX, 0);

    // A shot from far out needs more elevation to reach the goal;
    // a close-range shot is kept low and driven.
    const speed = clamp(17 + power * 20, 14, 37);
    const elev = d < 8
      ? 0.07 + Math.random() * 0.06
      : clamp(0.075 + d * 0.0035 + (power - 0.7) * 0.05, 0.06, 0.3);

    // curl away from the keeper for a bit of style
    const spin = gk ? -side * clamp(1.5 + power * 3.5, 0, 5) : 0;

    p.triggerKick(power);
    p.faceToward(goalX, aimZ, 1);
    this.kickBallGoal(p, goalX, aimZ, elev, speed, spin, p.power);

    const s = this.stats[p.team];
    s.shots++;
    // closer and more central = higher xG
    const central = 1 - Math.min(1, Math.abs(p.z) / (PITCH.goalWidth / 2 + 6));
    s.xg += clamp(0.62 - d * 0.021, 0.02, 0.62) * (0.65 + central * 0.35);
    this.possessor = null;
    this.emit('shot', { team: p.team, player: p, x: p.x, z: p.z, side });
  }

  userTackle(p) {
    if (p.tackleCd > 0) return;
    p.tackleCd = 0.5;
    p.triggerTackle();

    // lunge toward the ball, not blindly down the pitch
    const b = this.ball;
    const dx = b.x - p.x;
    const dz = b.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    p.vx += (dx / d) * 3.4;
    p.vz += (dz / d) * 3.4;

    this.attemptTackle(p, PLAYER.tackleRadius + 0.75, 0.92);
  }

  // ------------------------------------------------------------- ball kicks
  kickBall(p, dx, dz, speed, elevation, spin, powerMul = 1) {
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const ball = this.ball;
    ball.x = p.x + nx * 0.55;
    ball.z = p.z + nz * 0.55;
    if (ball.y < BALL.radius) ball.y = BALL.radius;
    ball.kick(nx * speed, elevation * powerMul * 4.2, nz * speed, spin);
    ball.lastTouch = p;
    p.controlCd = Math.max(p.controlCd, 0.34);
    p.faceToward(ball.x + nx * 6, ball.z + nz * 6, 0.2);
  }

  /** Aimed kick toward a 3D point (goal, teammate). */
  kickBallGoal(p, gx, gz, elevation, speed, spin, powerMul = 1) {
    const ball = this.ball;
    const dx = gx - p.x;
    const dz = gz - p.z;
    const len = Math.hypot(dx, dz) || 1;
    ball.x = p.x + (dx / len) * 0.55;
    ball.z = p.z + (dz / len) * 0.55;
    ball.y = Math.max(ball.y, BALL.radius);
    ball.kick((dx / len) * speed, 2.2 + elevation * speed * 0.62, (dz / len) * speed, spin);
    ball.lastTouch = p;
    p.controlCd = Math.max(p.controlCd, 0.34);
  }

  // ------------------------------------------------------------- possession
  updatePossession(dt) {
    const b = this.ball;
    if (this.state !== 'play') return;
    if (b.inNet) return;

    // A ball that has just been struck is in flight: nobody controls it and the
    // kicker cannot magnet it back. This guard is what makes shooting work.
    if (b.lastTouch && b.sinceKick < 0.2) return;

    // possession stat (smoothed by frames)
    const own = this.possessor?.team;
    if (own) this.possessionFrames[own] += dt;

    // find the closest player who can control the ball
    let best = null;
    let bestD = Infinity;
    for (const p of this.players) {
      if (p.controlCd > 0) continue;
      // A player who has just struck the ball cannot immediately re-take it.
      if (b.lastTouch === p && b.sinceKick < 0.22) continue;
      const d = dist(p.x, p.z, b.x, b.z);
      const reach = p.isKeeper ? 1.5 : BALL.controlRadius + (p.speed * 0.045);
      if (d > reach) continue;
      if (b.y > (p.isKeeper ? 2.5 : 1.5)) continue;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }

    if (best) {
      if (best.isKeeper) {
        // a keeper grabbing a live shot counts as a save; picking up a dead
        // ball at their feet does not
        const live = b.speed > 9 || b.airborne;
        if (live) {
          this.stats[best.team].saves++;
          this.emit('save', { team: best.team, player: best, x: b.x, z: b.z });
        }
        this.possessor = best;
        this.keepBall(best);
        best.holdTimer = 0;
        return;
      }

      // a tackle check: opponent carrier? handled elsewhere
      if (this.possessor && this.possessor !== best) {
        // contested — the faster/closer player wins it
        const holder = this.possessor;
        const holderD = dist(holder.x, holder.z, b.x, b.z);
        if (holderD < bestD * 0.85 && Math.random() < 0.72) return;
        this.emit('tackle', { winner: best, loser: holder, x: b.x, z: b.z });
        this.stats[best.team].tackles++;
        holder.flash = 1;
      }
      this.possessor = best;
      best.controlCd = Math.max(best.controlCd, 0.12);
      this.keepBall(best);
      if (this.stats[best.team].passes > 0 && this._pendingPass && this._pendingPass.to === best) {
        this.stats[best.team].passesDone++;
        this._pendingPass = null;
      }
    } else if (this.possessor) {
      const d = dist(this.possessor.x, this.possessor.z, b.x, b.z);
      // a player who has just kicked the ball has released it, full stop
      if (b.lastTouch === this.possessor && b.sinceKick < 0.25) {
        this.possessor = null;
      } else if (d > BALL.controlRadius + 0.5) {
        this.possessor = null;
      }
    }
    if (this.possessor) {
      // the ball only escapes a carrier when it is moving noticeably faster
      // than they are (a deflection, a block, a mistimed touch)
      const holder = this.possessor;
      const d = dist(holder.x, holder.z, b.x, b.z);
      if (d > 1.75 && b.speed > holder.speed + 5) this.possessor = null;
    }
    if (this.possessor && this.possessor.isKeeper) {
      // keeper holds then distributes
      this.possessor.holdTimer += dt;
      if (this.possessor.holdTimer > 0.9) this.keeperDistribute(this.possessor);
    }
  }

  keepBall(p) {
    const b = this.ball;
    // dribbling: nudge the ball just ahead of the player's run
    const sp = Math.hypot(p.vx, p.vz);
    let tx;
    let tz;
    if (sp > 1.2) {
      tx = p.x + (p.vx / sp) * 0.62;
      tz = p.z + (p.vz / sp) * 0.62;
    } else {
      tx = p.x + Math.sin(p.facing) * 0.62;
      tz = p.z + Math.cos(p.facing) * 0.62;
    }
    b.x += (tx - b.x) * 0.42;
    b.z += (tz - b.z) * 0.42;
    b.y = BALL.radius;
    b.vy = 0;
    b.vx = p.vx * 0.85;
    b.vz = p.vz * 0.85;
    b.rollDist += sp * 0.016;
    b.spin = 0;
    b.lastTouch = p;
    p.holdTimer = p.isKeeper ? p.holdTimer : 0;

    // clamp inside the pitch
    b.x = clamp(b.x, -PITCH.halfL + 0.4, PITCH.halfL - 0.4);
    b.z = clamp(b.z, -PITCH.halfW + 0.4, PITCH.halfW - 0.4);
  }

  keeperDistribute(gk) {
    gk.holdTimer = 0;
    this.possessor = null;
    const team = gk.team;
    const dir = sign(team === 'home' ? 1 : -1);
    // throw it to the most advanced open teammate
    let best = null;
    let bestScore = -Infinity;
    for (const m of this.players) {
      if (m.team !== team || m.isKeeper) continue;
      const d = dist(gk.x, gk.z, m.x, m.z);
      if (d < 8 || d > 52) continue;
      let score = (m.x - gk.x) * dir * 0.1 + d * 0.03;
      const nearest = this.nearestOpponent(m);
      score += clamp(nearest ? nearest.d : 10, 0, 12) * 0.22;
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    if (best) {
      gk.triggerKick(1);
      const dx = best.x - gk.x;
      const dz = best.z - gk.z;
      const d = Math.hypot(dx, dz);
      const air = clamp(d * 0.06, 1.2, 3.0);
      this.kickBall(gk, dx / d, dz / d, clamp(d * 1.05, 12, 26), air, 0, gk.power);
      this.stats[team].passes++;
      this._pendingPass = { from: gk, to: best };
      this.emit('save', { team, player: gk, x: gk.x, z: gk.z });
    } else {
      gk.triggerKick(1);
      this.kickBall(gk, dir, (Math.random() - 0.5) * 0.2, 20, 2.6, 0, gk.power);
    }
  }

  // ----------------------------------------------------------- tackles
  attemptTackle(attacker, radius = PLAYER.tackleRadius, chance = 0.7) {
    const holder = this.possessor;
    if (!holder || holder.team === attacker.team) {
      // loose ball: just bump it
      const b = this.ball;
      if (dist(attacker.x, attacker.z, b.x, b.z) < radius + 0.4) {
        const dir = sign(attacker.team === 'home' ? 1 : -1);
        b.vx += dir * 5;
        b.vz += rand(-2, 2);
        b.lastTouch = attacker;
      }
      return false;
    }
    const d = dist(attacker.x, attacker.z, holder.x, holder.z);
    if (d > radius + 1.7) return false;
    const diff = attacker.team === this.userTeam ? 0.78 : this.diff.aggression * 0.72;
    const success = Math.random() < chance * (0.55 + diff * 0.5) * (1 - holder.stamina * 0.2);
    if (success) {
      this.possessor = null;
      holder.flash = 1;
      holder.controlCd = 0.5;
      const dir = sign(attacker.team === 'home' ? 1 : -1);
      const b = this.ball;
      b.vx = dir * rand(3, 8);
      b.vz = rand(-5, 5);
      b.vy = rand(0.5, 2.2);
      b.lastTouch = attacker;
      this.stats[attacker.team].tackles++;
      this.emit('tackle', { winner: attacker, loser: holder, x: b.x, z: b.z });
      return true;
    }
    attacker.flash = 1;
    return false;
  }

  // ----------------------------------------------------------- AI actions
  aiOnBall(p, dt) {
    const action = decideOnBall(this, p, dt, this.diff);
    const dir = sign(p.team === 'home' ? 1 : -1);
    const goalX = dir * PITCH.halfL;

    // default intent: drive at goal
    p._moveX = dir;
    p._moveZ = 0;
    p._sprint = false;

    if (action) {
      if (action.type === 'shoot') {
        this.aiShoot(p, action.shot);
        return;
      }
      if (action.type === 'pass') {
        this.aiPass(p, action.target);
        return;
      }
      if (action.type === 'clear') {
        p.triggerKick(1);
        this.kickBall(p, dir, rand(-0.7, 0.7), 29, 3.4, 0, p.power);
        this.stats[p.team].passes++;
        this.possessor = null;
        return;
      }
    }

    // carry: steer toward the goal, drifting around the nearest defender
    let aimZ = 0;
    const gk = this.keeperOf(p.team === 'home' ? 'away' : 'home');
    if (gk) aimZ = clamp(-gk.z * 0.35, -8, 8);

    // avoid running straight into a defender: swerve to the open side
    const near = this.nearestOpponent(p);
    if (near && near.d < 6) {
      const dz = p.z - near.player.z;
      const side = Math.sign(dz) || (Math.random() < 0.5 ? -1 : 1);
      aimZ = clamp(p.z + side * 9, -PITCH.halfW + 5, PITCH.halfW - 5);
    }
    // don't hug the boards
    if (Math.abs(p.z) > PITCH.halfW - 7) aimZ = -Math.sign(p.z) * 8;

    const dx = goalX - p.x;
    const dz = aimZ - p.z;
    const len = Math.hypot(dx, dz) || 1;
    p._moveX = dx / len;
    p._moveZ = dz / len;
    // sprint when there is room to run into
    p._sprint = (!near || near.d > 4.5) && p.stamina > 0.18 && Math.abs(goalX - p.x) > 12;
  }

  aiPass(p, target, power) {
    if (p.kickCd > 0 || !target || this.possessor !== p) return;
    const d = dist(p.x, p.z, target.x, target.z);
    const lead = clamp(d / 24, 0, 0.5);
    const tx = target.x + target.vx * lead - p.x;
    const tz = target.z + target.vz * lead - p.z;
    const err = (1 - this.diff.accuracy) * 0.9;
    const sp = clamp(d * 1.55 + 5, 9, 30);
    p.triggerKick(0.6);
    this.kickBall(
      p,
      tx + rand(-err, err) * 2,
      tz + rand(-err, err) * 2,
      sp,
      clamp(d * 0.045, 0.5, 2.4),
      0,
      p.power,
    );
    this.stats[p.team].passes++;
    this._pendingPass = { from: p, to: target };
    this.possessor = null;
    this.emit('pass', { team: p.team, player: p, x: p.x, z: p.z });
  }

  aiShoot(p, shot) {
    if (p.kickCd > 0 || this.possessor !== p) return;
    const err = (1 - this.diff.accuracy) * 1.4;
    const speed = clamp(18 + shot.power * 20, 16, 38);
    p.triggerKick(shot.power);
    p.faceToward(shot.dir * PITCH.halfL, shot.aimZ, 0.2);
    this.kickBallGoal(
      p,
      shot.dir * PITCH.halfL,
      shot.aimZ + rand(-err, err),
      shot.elevation,
      speed,
      rand(-2.5, 2.5),
      p.power,
    );
    const s = this.stats[p.team];
    s.shots++;
    s.xg += clamp(0.5 - shot.distance * 0.015, 0.02, 0.6);
    this.possessor = null;
    this.emit('shot', { team: p.team, player: p, x: p.x, z: p.z });
  }

  aiOffBall(p, dt) {
    updateAiOffBall(this, p, dt, this.diff);
    const tx = p.aiTarget.x;
    const tz = p.aiTarget.z;
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) {
      p._moveX = 0;
      p._moveZ = 0;
      p._sprint = false;
      return;
    }
    const urgency = d > 6 ? 1 : d / 6;
    p._moveX = (dx / d) * urgency;
    p._moveZ = (dz / d) * urgency;
    const teamHasBall = this.possessor?.team === p.team;
    p._sprint = d > 9 && (p._presser || teamHasBall || p.stamina > 0.35);

    // defenders press: tackle the carrier, at a human rate (~2 attempts/sec)
    if (!this.practice && this.possessor && this.possessor.team !== p.team) {
      const pd = dist(p.x, p.z, this.possessor.x, this.possessor.z);
      if (pd < PLAYER.tackleRadius + 0.7 && p.tackleCd <= 0) {
        const rate = 1.1 + this.diff.aggression * 1.9; // attempts per second
        if (Math.random() < 1 - Math.exp(-rate * dt)) {
          p.tackleCd = rand(0.6, 1.1);
          p.triggerTackle();
          this.attemptTackle(p, PLAYER.tackleRadius, 0.4 + this.diff.aggression * 0.35);
        }
      }
    }
    // keeper dive handling is done in updatePossession / shot resolution
  }

  // --------------------------------------------------------------- goals
  registerGoal(team) {
    if (this.state === 'goal' || this.state === 'fulltime') return;
    const scorer = this.ball.lastTouch && this.ball.lastTouch.team === team ? this.ball.lastTouch : null;
    const isOwn = this.ball.lastTouch && this.ball.lastTouch.team !== team;
    this.score[team]++;
    this.stats[team].goals++;
    // count as shot on target
    const shotStat = this.stats[team];
    if (scorer) shotStat.onTarget++;
    this.lastGoal = team;
    this.state = 'goal';
    this.stateTimer = MATCH.celebrationTime;
    this.ball.frozen = false;
    this.cameraShake = 1;
    this.lastScorer = scorer;
    this.emit('goal', {
      team,
      scorer,
      ownGoal: !!isOwn,
      x: this.ball.x,
      z: this.ball.z,
      score: { ...this.score },
      minute: Math.floor(this.clock / 60),
    });
  }

  halftime() {
    if (this.state === 'halftime') return;
    this.state = 'halftime';
    this.stateTimer = MATCH.halftimePause;
    this.clock = this.halftimeAt;
    this.emit('halftime', { score: { ...this.score } });
  }

  fulltime() {
    if (this.state === 'fulltime') return;
    this.state = 'fulltime';
    this.clock = this.duration;
    this.ball.frozen = false;
    this.emit('fulltime', this.result());
  }

  result() {
    const home = this.score.home;
    const away = this.score.away;
    const userScore = this.userTeam === 'home' ? home : away;
    const oppScore = this.userTeam === 'home' ? away : home;
    const outcome = userScore > oppScore ? 'win' : userScore < oppScore ? 'loss' : 'draw';
    const stats = this.stats;
    const totalPoss = this.possessionFrames.home + this.possessionFrames.away || 1;
    return {
      home,
      away,
      userScore,
      oppScore,
      outcome,
      userTeam: this.userTeam,
      userClub: this.userTeam === 'home' ? this.homeClub : this.awayClub,
      oppClub: this.userTeam === 'home' ? this.awayClub : this.homeClub,
      stats: {
        user: stats[this.userTeam],
        opp: stats[this.userTeam === 'home' ? 'away' : 'home'],
      },
      possession: Math.round((this.possessionFrames[this.userTeam] / totalPoss) * 100),
      duration: this.clock,
      difficulty: this.diff.id,
    };
  }

  /** 0..1 progress through the match. */
  get progress() {
    return Number.isFinite(this.duration) ? clamp(this.clock / this.duration, 0, 1) : 0;
  }
}
