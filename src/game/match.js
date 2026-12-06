import { BALL, MATCH, PITCH, PLAYER, DIFFICULTY, RULES } from './constants.js';
import { Ball } from './ball.js';
import { Player } from './player.js';
import { clubById, FORMATION, makeBench, makeSquad } from './teams.js';
import {
  attackDir,
  inAttackingBox,
  isLastMan,
  judgeCard,
  judgeTackleFoul,
  offsideCandidates,
  offsideLineX,
  targetGoalX,
  tiredPlayer,
} from './rules.js';
import { clamp, dist, makeRng, lerp, sign } from './math.js';
import {
  bestPass,
  chooseShot,
  goalDist,
  decideOnBall,
  updateAiOffBall,
  pressureOn,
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
      home: { shots: 0, onTarget: 0, goals: 0, passes: 0, passesDone: 0, tackles: 0, possession: 0, saves: 0, xg: 0, fouls: 0, offsides: 0, yellows: 0, reds: 0 },
      away: { shots: 0, onTarget: 0, goals: 0, passes: 0, passesDone: 0, tackles: 0, possession: 0, saves: 0, xg: 0, fouls: 0, offsides: 0, yellows: 0, reds: 0 },
    };
    this.possessionFrames = { home: 0, away: 0 };

    // ---------------------------------------------------------- discipline
    this.addedTime = { 1: 0, 2: 0 };
    this.subsUsed = { home: 0, away: 0 };
    this.bench = { home: [], away: [] };
    this.offsideWindow = null;
    this.foulLock = 0;
    this.setPiece = null;
    this.penalty = null;
    this.penaltyActive = null;
    this._subTimer = 0;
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
    this.bench.home = makeBench(this.homeClub, rng, homeSquad.map((p) => p.name));
    this.bench.away = makeBench(this.awayClub, rng, awaySquad.map((p) => p.name));
    this.squad = { home: homeSquad, away: awaySquad };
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
      if (o.team === p.team || o.sentOff) continue;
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
      if (p.team !== team || p.sentOff) continue;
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
    this.offsideWindow = null;
    this.penalty = null;
    this.penaltyActive = null;
    this.setPiece = null;
    this._subTimer = 0;
    for (const p of this.players) {
      if (p.sentOff) continue;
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
    const striker = this.players.find((p) => p.team === team && p.role === 'ST' && !p.sentOff);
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

  /** Draw a 0..1 float from this match's seeded RNG (deterministic sim path). */
  rand() {
    return this.rng();
  }

  /** Draw a float from [a, b) using this match's seeded RNG (deterministic sim path). */
  randRange(a, b) {
    return lerp(a, b, this.rand());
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
    if (this.foulLock > 0) this.foulLock -= dt;

    if (this.state === 'fulltime') {
      this.ball.step(dt, this._ballEvent);
      return;
    }

    if (
      this.state === 'kickoff' ||
      this.state === 'goal' ||
      this.state === 'halftime' ||
      this.state === 'outofplay' ||
      this.state === 'freekick' ||
      this.state === 'penalty'
    ) {
      this.stateTimer -= dt;
      if (
        this.state === 'kickoff' ||
        this.state === 'outofplay' ||
        this.state === 'freekick' ||
        this.state === 'penalty'
      ) {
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

    // Keep a loose ball inside the playable pitch. Board collision handles the
    // normal case; this is a safety net so a ball never briefly sits outside
    // the arena bounds between sub-steps.
    const b = this.ball;
    if (!b.inNet) {
      b.x = clamp(b.x, -PITCH.halfL + BALL.radius, PITCH.halfL - BALL.radius);
      b.z = clamp(b.z, -PITCH.halfW + BALL.radius, PITCH.halfW - BALL.radius);
    }

    this.updatePlayers(dt, false);
    this.resolveCollisions(dt);

    // keepers get a chance to deny anything heading toward goal
    for (const team of ['home', 'away']) {
      const gk = this.keeperOf(team);
      if (gk && !gk.sentOff) keeperSave(this, gk, dt);
    }

    this.updatePossession(dt);
    this.updateControlled(dt);
    this.updatePenalty(dt);
    this.tryHeaders(dt);
    this.checkOutOfPlay();
    this.checkSubstitutions(dt);

    if (!Number.isFinite(this.duration)) return;
    if (this.half === 1) {
      if (this.clock >= this.halfEnd) this.halftime();
    } else if (this.clock >= this.fullEnd) {
      this.fulltime();
    }
  }

  // ------------------------------------------------------------- clock
  /** End of the first half, including the time the referee added on. */
  get halfEnd() {
    return Number.isFinite(this.duration) ? this.duration / 2 + this.addedTime[1] : Infinity;
  }

  /**
   * End of the match, including second-half stoppage. The clock is reset to 45'
   * at half-time (the first half's added time is displayed, then banked), so
   * the second half runs from duration/2 to duration, not from halfEnd.
   */
  get fullEnd() {
    return Number.isFinite(this.duration) ? this.duration + this.addedTime[2] : Infinity;
  }

  /** Add time to the current half's stoppage allowance. */
  addStoppage(seconds) {
    if (!Number.isFinite(this.duration)) return;
    const half = this.half === 1 ? 1 : 2;
    this.addedTime[half] = Math.min(RULES.maxAddedTime, this.addedTime[half] + seconds);
  }

  /**
   * Broadcast clock: the compressed match is displayed as a 90-minute game, so
   * a four-minute match still reads as football. Stoppage time shows as 45+2'.
   */
  minuteLabel() {
    // Practice has no clock; a dash reads as "not timed", an infinity reads as
    // a broken display.
    if (!Number.isFinite(this.duration)) return '—';
    const halfLen = this.duration / 2;
    const scale = 45 / halfLen;
    if (this.half === 1) {
      if (this.clock <= halfLen) return `${Math.max(0, Math.floor(this.clock * scale))}'`;
      return `45+${Math.max(1, Math.ceil((this.clock - halfLen) * scale))}'`;
    }
    if (this.clock <= this.duration) {
      return `${Math.max(45, Math.floor(45 + (this.clock - halfLen) * scale))}'`;
    }
    return `90+${Math.max(1, Math.ceil((this.clock - this.duration) * scale))}'`;
  }

  /** Match minute as a number (for displays that want a bare value). */
  get minute() {
    if (!Number.isFinite(this.duration)) return 0;
    return Math.max(0, Math.min(90, (this.clock / this.duration) * 90));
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
    if (this.state === 'freekick') {
      const sp = this.setPiece;
      this.state = 'play';
      this.ball.frozen = false;
      this.ball.frameHit = null;
      this.setPiece = null;
      if (sp?.taker && !sp.taker.sentOff) {
        this.possessor = sp.taker;
        sp.taker.controlCd = 0.04;
        sp.taker.facing = Math.atan2(attackDir(sp.team), 0);
        // hand the restart to the user when it is their free kick
        if (sp.taker.team === this.userTeam) {
          if (this.controlled && this.controlled !== sp.taker) this.controlled.isUser = false;
          this.controlled = sp.taker;
          sp.taker.isUser = true;
          this.controlledSwitchLock = 0.8;
        }
      }
      return;
    }
    if (this.state === 'penalty') {
      const pa = this.penalty;
      this.state = 'play';
      this.ball.frozen = false;
      this.penalty = null;
      if (pa?.taker && !pa.taker.sentOff) {
        this.penaltyActive = { ...pa, t: 0, shot: false, release: 0 };
        this.possessor = pa.taker;
        pa.taker.controlCd = 0.04;
        pa.taker.facing = Math.atan2(attackDir(pa.team), 0);
      }
      return;
    }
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
      // the second half kicks off at 45', not at 45'+stoppage
      this.clock = this.duration / 2;
      // managers get their team talks in: freshen up tired legs at the break
      this.autoSubstitute('half-time');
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
    if (this.state !== 'play' || this.penaltyActive) return;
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
        .filter((p) => p.team === team && !p.isKeeper && !p.sentOff)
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
      if (p.sentOff) continue;
      const team = p.team;
      const isUserControlled = p === this.controlled && !paused && this.state === 'play';

      // a penalty freezes everybody except the taker and the keeper
      if (!paused && this.penaltyActive && p !== this.penaltyActive.taker) {
        if (p.isKeeper) this.aiOffBall(p, dt);
        else p.move(0, 0, false, dt);
        continue;
      }

      if (isUserControlled) {
        this.controlUser(p, dt);
        continue;
      }

      if (paused) {
        // Set pieces freeze in place: the taker must stay over the ball (walking
        // him to his formation spot left the restart 19m away and killed the
        // penalty), and a penalty freezes everyone where the referee placed them.
        // Celebrations freeze too: the scorer must not jog to his formation spot
        // while the goal camera is trying to frame him.
        if (
          this.state === 'goal' ||
          this.state === 'penalty' ||
          (this.state === 'freekick' && p === this.setPiece?.taker)
        ) {
          p.move(0, 0, false, dt);
          continue;
        }
        // walk back to formation during other stoppages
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
    const mag = Math.hypot(moveX, moveZ);

    // Idle time lives on the match, not the player: switching to a fresh
    // defender must not reset the AFK timer and hand the opponent a free man.
    const inputting = mag > 0.06 || sprint || !!this.input.action;
    this._userIdle = inputting ? 0 : (this._userIdle || 0) + dt;

    /**
     * AFK autopilot. If the controller goes quiet (a new player reading the
     * controls, a dropped gamepad, an AI-vs-AI test) the AI takes the wheel
     * until the next input. This must happen *before* the idle movement below:
     * decelerating first and then accelerating inside the same tick left the
     * player stuck at walking pace.
     */
    if (this._userIdle > 3.2) {
      if (this.possessor === p) this.aiOnBall(p, dt);
      else this.aiOffBall(p, dt);
      p.move(p._moveX || 0, p._moveZ || 0, p._sprint || false, dt);
      return;
    }

    if (mag > 0.06) {
      // facing is locked toward the goal when shooting, otherwise follows input
      p.move(moveX, moveZ, sprint, dt);
    } else {
      p.move(0, 0, false, dt);
      if (this.possessor === p) {
        // shield the ball: face the nearest opponent
        const near = this.nearestOpponent(p);
        if (near && near.d < 3) p.faceToward(near.player.x, near.player.z, dt);
        else p.faceToward(sign(p.team === 'home' ? 1 : -1) * PITCH.halfL, 0, dt);
      }
    }

    if (mag < 0.06) p.userIdle = (p.userIdle || 0) + dt;
    else {
      p.userIdle = 0;
      p._autoPassed = false;
    }

    // the ball is at the player's feet and he is not doing anything with it:
    // release it rather than let the match stall
    if (this.possessor === p && this._userIdle > 1.1 && !p._autoPassed) {
      p._autoPassed = true;
      const pass = bestPass(this, p, 34);
      if (pass) this.aiPass(p, pass.player);
      else if (goalDist(p, p.team) < 26) {
        const shot = chooseShot(this, p, 0.7);
        if (shot) this.aiShoot(p, shot);
      }
    }

    const action = this.consumeAction();
    if (action === 'pass') this.userPass(p);
    else if (action === 'through') this.userPass(p, { through: true });
    else if (action === 'shoot') this.userShoot(p);
    else if (action === 'finesse') this.userShoot(p, { finesse: true });
    else if (action === 'tackle') this.userTackle(p);
    else if (action === 'switch') this.switchPlayer(true);
    else if (action === 'sub') this.doSubstitution(p.team);
  }

  // ------------------------------------------------------------- user acts
  userPass(p, opts = {}) {
    if (this.possessor !== p) {
      // pressing pass without the ball is a tackle attempt
      this.userTackle(p);
      return;
    }
    if (p.kickCd > 0) return;
    if (opts.through) return this.userThrough(p);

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
      this.noteKick(p);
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
    this.noteKick(p);
    this.kickBall(p, tx - p.x, tz - p.z, sp, air, 0, p.power);
    this.stats[p.team].passes++;
    this.possessor = null;
    this._pendingPass = { from: p, to: best, time: 0.3 };
    this.emit('pass', { team: p.team, player: p, x: p.x, z: p.z });
  }

  /**
   * Through ball: played into the grass in front of the most advanced runner,
   * not at his feet, so he can run onto it.
   */
  userThrough(p) {
    if (this.possessor !== p || p.kickCd > 0) return;
    const dir = attackDir(p.team);
    const line = offsideLineX(this, p.team);
    let runner = null;
    let bestScore = -Infinity;
    for (const m of this.players) {
      if (m.team !== p.team || m === p || m.isKeeper || m.sentOff) continue;
      const ahead = (m.x - p.x) * dir;
      if (ahead < 3) continue;
      // never play a runner who is already offside — the flag would kill the
      // attack; hold the ball or pass to feet instead
      if (this.offsidePosition(m)) continue;
      const d = dist(p.x, p.z, m.x, m.z);
      if (d > 46) continue;
      let score = ahead * 0.5 + m.pace * 4;
      if (this.laneBlocked(p, m)) score -= 6;
      if (score > bestScore) {
        bestScore = score;
        runner = m;
      }
    }
    if (!runner) return this.userPass(p);

    const lead = clamp(dist(p.x, p.z, runner.x, runner.z) / 18, 0.5, 1.6);
    const tx = runner.x + runner.vx * lead + dir * 8;
    const tz = runner.z + runner.vz * lead;
    const d = dist(p.x, p.z, tx, tz);
    p.triggerKick(0.5);
    p.faceToward(tx, tz, 0.3);
    this.noteKick(p);
    this.kickBall(p, tx - p.x, tz - p.z, clamp(d * 1.35 + 6, 12, 27), clamp(d * 0.04, 0.6, 1.7), 0, p.power);
    this.stats[p.team].passes++;
    this.possessor = null;
    this._pendingPass = { from: p, to: runner, time: 0.4 };
    this.emit('pass', { team: p.team, player: p, x: p.x, z: p.z, through: true });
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

  userShoot(p, opts = {}) {
    if (this.possessor !== p) {
      this.userTackle(p);
      return;
    }
    if (p.kickCd > 0) return;
    if (this.penaltyActive) {
      this.penaltyActive.shot = true;
      this.penaltyActive.release = 0.55;
    }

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
    const finesse = !!opts.finesse;
    const placement = finesse ? 0.94 : gk ? 0.72 + lateral * 0.28 : 0.85;
    let aimZ = side * gw * placement;
    // If the keeper is already covering that side, go across him.
    if (gk && Math.sign(gk.z) === side && Math.abs(gk.z) > gw * 0.45 && lateral < 0.6) {
      aimZ = -side * gw * 0.9;
    }
    aimZ = clamp(aimZ, -gw, gw);

    const power = clamp(this.input.actionPower ?? 0.75, 0.3, 1);
    const d = dist(p.x, p.z, goalX, 0);

    // A shot from far out needs more elevation to reach the goal;
    // a close-range shot is kept low and driven. A finesse shot is slower and
    // bends around the keeper rather than trying to beat him with pace.
    const speed = finesse ? clamp(13 + power * 13, 12, 26) : clamp(17 + power * 20, 14, 37);
    const elev = finesse
      ? clamp(0.09 + d * 0.002, 0.08, 0.17)
      : d < 8
        ? 0.07 + this.rand() * 0.06
        : clamp(0.075 + d * 0.0035 + (power - 0.7) * 0.05, 0.06, 0.3);

    // curl away from the keeper for a bit of style
    const spin = finesse
      ? -side * clamp(2.4 + power * 3.4, 0, 5.5)
      : gk
        ? -side * clamp(1.5 + power * 3.5, 0, 5)
        : 0;

    p.triggerKick(power);
    p.faceToward(goalX, aimZ, 1);
    this.noteKick(p, { shot: true });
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
      if (p.controlCd > 0 || p.sentOff) continue;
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
      // a player who was beyond the last defender when the ball was played is
      // flagged the moment he touches it
      if (this.checkOffsideReception(best)) return;
      if (this.offsideWindow && best.team !== this.offsideWindow.team) this.offsideWindow = null;

      if (best.isKeeper) {
        // a keeper catching a shot counts as a save; picking up a dead ball at
        // their feet does not. High crosses get punched clear, not caught.
        if (b.y > 1.85 && b.speed > 9) {
          const dir = attackDir(best.team);
          b.vx = dir * 17;
          b.vz = b.vz * 0.3 + (this.rand() - 0.5) * 9;
          b.vy = 4.6;
          b.spin = 0;
          b.lastTouch = best;
          b.sinceKick = 0;
          b.shotId++;
          best.triggerKick(1);
          this.stats[best.team].saves++;
          this.emit('punch', { team: best.team, player: best, x: b.x, z: b.z });
          return;
        }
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

      // Contested ball. The man in possession has it under control, so a
      // defender only pinches it if he is clearly closer and gets a foot in —
      // otherwise every shoulder-to-shoulder moment would ricochet the ball
      // between the two teams and no attack could ever build.
      if (this.possessor && this.possessor !== best) {
        const holder = this.possessor;
        const holderD = dist(holder.x, holder.z, b.x, b.z);
        const clearWin = bestD + 0.3 < holderD;
        if (!clearWin || this.rand() > 0.3) return;
        this.emit('tackle', { winner: best, loser: holder, x: b.x, z: b.z });
        this.stats[best.team].tackles++;
        holder.flash = 1;
        holder.controlCd = 0.45;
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
      this.kickBall(gk, dir, (this.rand() - 0.5) * 0.2, 20, 2.6, 0, gk.power);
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
        b.vz += this.randRange(-2, 2);
        b.lastTouch = attacker;
      }
      return false;
    }
    const d = dist(attacker.x, attacker.z, holder.x, holder.z);
    if (d > radius + 1.7) return false;
    const diff = attacker.team === this.userTeam ? 0.78 : this.diff.aggression * 0.72;
    const success = this.rand() < chance * (0.55 + diff * 0.5) * (1 - holder.stamina * 0.2);

    // Was it a challenge or a foul? Coming through the back of a player is far
    // more likely to be punished than a clean poke, and a failed slide is the
    // classic booking.
    const fx = Math.sin(holder.facing);
    const fz = Math.cos(holder.facing);
    const bx = attacker.x - holder.x;
    const bz = attacker.z - holder.z;
    const len = Math.hypot(bx, bz) || 1;
    const behind = clamp(-(bx * fx + bz * fz) / len, 0, 1);
    const judged = judgeTackleFoul(this, attacker, holder, {
      fromBehind: behind,
      recklessness: success ? 0.25 : 0.85,
    });
    if (judged.foul) {
      this.commitFoul(attacker, holder, judged);
      return false;
    }

    if (success) {
      this.possessor = null;
      holder.flash = 1;
      holder.controlCd = 0.5;
      const dir = sign(attacker.team === 'home' ? 1 : -1);
      const b = this.ball;
      b.vx = dir * this.randRange(3, 8);
      b.vz = this.randRange(-5, 5);
      b.vy = this.randRange(0.5, 2.2);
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
      if (action.type === 'cross') {
        const t = action.target || {
          x: dir * (PITCH.halfL - 8),
          z: (this.rand() - 0.5) * 9,
        };
        const dx = t.x - p.x;
        const dz = t.z - p.z;
        const d = Math.hypot(dx, dz) || 1;
        p.triggerKick(0.8);
        this.noteKick(p);
        this.kickBall(
          p,
          dx / d,
          dz / d,
          clamp(d * 1.1 + 6, 14, 25),
          2.35,
          this.randRange(-1.6, 1.6),
          p.power,
        );
        this.stats[p.team].passes++;
        this.possessor = null;
        this.emit('pass', { team: p.team, player: p, x: p.x, z: p.z, cross: true });
        return;
      }
      if (action.type === 'clear') {
        p.triggerKick(1);
        this.kickBall(p, dir, this.randRange(-0.7, 0.7), 29, 3.4, 0, p.power);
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
      const side = Math.sign(dz) || (this.rand() < 0.5 ? -1 : 1);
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
    const pressure = pressureOn(this, p, p.team);
    // strikers get played in behind rather than always to feet. On a
    // counterattack (ball won back in our own half, no pressure) the through
    // ball is the primary weapon — play it aggressively into the channel.
    const counter = p.x * attackDir(p.team) < -14 && pressure === 0;
    // never thread a through ball to a striker already caught offside
    const through =
      target.role === 'ST' &&
      d > 12 &&
      !this.offsidePosition(target) &&
      this.rand() < (counter ? 0.8 : 0.34);
    const dir = attackDir(p.team);
    const lead = through ? 0.95 : clamp(d / 24, 0, 0.5);
    const tx = target.x + target.vx * lead + (through ? dir * 7 : 0) - p.x;
    const tz = target.z + target.vz * lead - p.z;
    const err = (1 - this.diff.accuracy) * 0.9;
    const sp = clamp(d * 1.55 + 5, 9, 30);
    p.triggerKick(0.6);
    this.noteKick(p);
    this.kickBall(
      p,
      tx + this.randRange(-err, err) * 2,
      tz + this.randRange(-err, err) * 2,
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
      shot.aimZ + this.randRange(-err, err),
      shot.elevation,
      speed,
      this.randRange(-2.5, 2.5),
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
        if (this.rand() < 1 - Math.exp(-rate * dt)) {
          p.tackleCd = this.randRange(0.6, 1.1);
          p.triggerTackle();
          this.attemptTackle(p, PLAYER.tackleRadius, 0.4 + this.diff.aggression * 0.35);
        }
      }
    }
    // keeper dive handling is done in updatePossession / shot resolution
  }

  // ------------------------------------------------------------ set pieces
  /** Choose who restarts play. Prefers the fouled player. */
  pickTaker(team, x, z, prefer) {
    if (prefer && !prefer.sentOff && !prefer.isKeeper) return prefer;
    let best = null;
    let bestD = Infinity;
    for (const p of this.players) {
      if (p.team !== team || p.isKeeper || p.sentOff) continue;
      const d = dist(p.x, p.z, x, z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /** Award a free kick. Play restarts after a short whistle-and-wall pause. */
  awardFreeKick(team, x, z, opts = {}) {
    if (this.state === 'fulltime' || this.state === 'halftime') return;
    const b = this.ball;
    const bx = clamp(x, -PITCH.halfL + 1.2, PITCH.halfL - 1.2);
    const bz = clamp(z, -PITCH.halfW + 1.2, PITCH.halfW - 1.2);
    b.place(bx, bz);
    b.frozen = true;
    b.frameHit = null;
    b.inNet = null;
    this.possessor = null;
    this.offsideWindow = null;
    this.penaltyActive = null;

    const taker = this.pickTaker(team, bx, bz, opts.victim);
    this.state = 'freekick';
    this.stateTimer = RULES.freeKickPause;
    // Every free kick in this league is direct: the offside restart used to be
    // flagged "indirect" but nothing enforced a second touch, so the flag was a
    // label that lied. A direct restart is honest and plays better.
    this.setPiece = { type: 'freekick', team, taker, x: bx, z: bz };

    if (taker) {
      const dir = attackDir(team);
      taker.x = bx - dir * 0.85;
      taker.z = bz;
      taker.vx = 0;
      taker.vz = 0;
      taker.facing = Math.atan2(dir, 0);
      taker.controlCd = 0;
      taker.kickCd = 0;
    }

    // nobody may stand over the ball: retreat the nearest defenders
    for (const p of this.players) {
      if (p.team === team || p.isKeeper || p.sentOff) continue;
      const d = dist(p.x, p.z, bx, bz);
      if (d < 4.4) {
        const nx = (p.x - bx) / (d || 1);
        const nz = (p.z - bz) / (d || 1);
        p.x = clamp(bx + nx * 4.8, -PITCH.halfL + 2, PITCH.halfL - 2);
        p.z = clamp(bz + nz * 4.8, -PITCH.halfW + 2, PITCH.halfW - 2);
        p.vx = 0;
        p.vz = 0;
      }
    }

    this.emit('freekick', { team, x: bx, z: bz, player: taker });
  }

  /** Award a penalty: everybody out of the area, taker on the spot. */
  awardPenalty(team) {
    const dir = attackDir(team);
    const spotX = dir * (PITCH.halfL - 11);
    const b = this.ball;
    b.place(spotX, 0);
    b.frozen = true;
    b.frameHit = null;
    b.inNet = null;
    this.possessor = null;
    this.offsideWindow = null;

    const defending = team === 'home' ? 'away' : 'home';
    const gk = this.keeperOf(defending);

    let taker = null;
    let best = -Infinity;
    for (const p of this.players) {
      if (p.team !== team || p.isKeeper || p.sentOff) continue;
      const score =
        p.power * 2 +
        (p.role === 'ST' ? 1.8 : p.role === 'CM' ? 1 : 0) +
        (p === this.controlled ? 0.5 : 0);
      if (score > best) {
        best = score;
        taker = p;
      }
    }
    if (!taker) return this.awardFreeKick(team, spotX, 0);

    const boxLine = PITCH.halfL - PITCH.boxDepth - 2.4;
    for (const p of this.players) {
      if (p.sentOff || p === taker || p === gk) continue;
      p.x = dir * (boxLine + this.randRange(0, 2.2));
      p.z = clamp(p.z * 0.6, -PITCH.boxWidth / 2 + 3, PITCH.boxWidth / 2 - 3);
      p.vx = 0;
      p.vz = 0;
      p.controlCd = Math.max(p.controlCd, 0.2);
    }

    taker.x = spotX - dir * 2.3;
    taker.z = 0;
    taker.vx = 0;
    taker.vz = 0;
    taker.facing = Math.atan2(dir, 0);
    taker.controlCd = 0;
    taker.kickCd = 0;
    if (gk) {
      gk.x = dir * (PITCH.halfL - 0.55);
      gk.z = 0;
      gk.vx = 0;
      gk.vz = 0;
      gk.facing = Math.atan2(-dir, 0);
    }

    // Only hand control to the taker when he is the user's player. Doing it
    // unconditionally made the user drive the opponent's striker from the spot.
    if (taker.team === this.userTeam) {
      if (this.controlled && this.controlled !== taker) this.controlled.isUser = false;
      this.controlled = taker;
      taker.isUser = true;
    } else {
      taker.isUser = false;
    }

    this.penalty = { team, taker, gk };
    this.state = 'penalty';
    this.stateTimer = RULES.penaltyPause;
    this.addStoppage(4);
    this.emit('penalty', { team, player: taker, x: spotX, z: 0 });
  }

  /**
   * The penalty itself: everybody else is frozen on the edge of the box until
   * the ball is struck, then the rebound is live.
   */
  updatePenalty(dt) {
    const pa = this.penaltyActive;
    if (!pa || this.state !== 'play') return;
    pa.t += dt;
    if (pa.release > 0) {
      pa.release -= dt;
      if (pa.release <= 0) this.penaltyActive = null;
      return;
    }
    if (pa.shot) return;

    const taker = pa.taker;
    if (!taker || taker.sentOff) {
      this.penaltyActive = null;
      return;
    }

    if (taker.team !== this.userTeam && pa.t >= RULES.penaltyShootDelay && this.possessor === taker) {
      const gk = pa.gk;
      const side = (Math.sign(-(gk?.z || 0)) || 1) * (this.rand() < 0.5 ? 1 : -1);
      const aimZ = side * (PITCH.goalWidth / 2 - 0.4);
      this.aiShoot(taker, {
        dir: attackDir(pa.team),
        aimZ,
        elevation: 0.1,
        power: 0.82,
        distance: 11,
      });
      pa.shot = true;
      pa.release = 0.55;
      return;
    }

    // the taker walked away instead of striking it
    if (this.possessor === taker && dist(taker.x, taker.z, this.ball.x, this.ball.z) > 3.6) {
      this.penaltyActive = null;
      return;
    }
    if (pa.t > 9) this.penaltyActive = null;
  }

  // ------------------------------------------------------------ discipline
  /**
   * Record a foul and restart play. Returns true if a foul was given.
   * Advantage is played when the fouled side keeps the ball and no card is due.
   */
  commitFoul(offender, victim, judged = {}) {
    if (this.state !== 'play' || this.foulLock > 0 || this.practice) return false;
    if (!offender || !victim || offender.team === victim.team || victim.sentOff) return false;
    this.foulLock = 3.2;
    this.stats[offender.team].fouls++;
    this.addStoppage(RULES.addTimeFoul);

    let card = judged.card || null;
    if (!card) {
      card = judgeCard(this, {
        fromBehind: judged.fromBehind || 0,
        lastMan: isLastMan(this, victim),
      });
    }
    // keepers are never sent off in this league, and a team never drops below five
    if (card === 'red') {
      const active = this.players.filter((p) => p.team === offender.team && !p.sentOff).length;
      if (offender.isKeeper || active <= 4) card = 'yellow';
    }

    const keepsBall = this.possessor && this.possessor.team === victim.team;
    if (keepsBall && !card && this.rand() < RULES.advantageChance) {
      victim.flash = 0.6;
      this.emit('advantage', {
        team: victim.team,
        player: victim,
        offender,
        x: victim.x,
        z: victim.z,
      });
      return true;
    }

    victim.flash = 1;
    const penalty = inAttackingBox(victim.team, victim.x, victim.z);
    this.emit('foul', {
      team: victim.team,
      offender,
      player: victim,
      x: victim.x,
      z: victim.z,
      penalty,
      card,
    });

    if (card) this.applyCard(offender, card);
    if (penalty) this.awardPenalty(victim.team);
    else this.awardFreeKick(victim.team, victim.x, victim.z, { victim });
    return true;
  }

  applyCard(p, color) {
    if (!p || p.sentOff) return;
    let card = color;
    if (card === 'yellow') {
      p.cards++;
      this.stats[p.team].yellows++;
      if (p.cards >= 2) card = 'red';
    }
    if (card === 'red') {
      this.stats[p.team].reds++;
      this.sendOff(p);
    }
    this.addStoppage(RULES.addTimeCard);
    this.emit('card', {
      color: card,
      player: p,
      team: p.team,
      x: p.x,
      z: p.z,
      booked: p.cards,
    });
  }

  sendOff(p) {
    p.sentOff = true;
    p.vx = 0;
    p.vz = 0;
    p.x = 0;
    p.z = -PITCH.halfW - 1.2;
    p.celebrate = 0;
    if (this.possessor === p) this.possessor = null;
    if (this.controlled === p) {
      p.isUser = false;
      const next = this.closestToBall(this.userTeam, true);
      this.controlled = next || null;
      if (next) next.isUser = true;
    }
    this.emit('sentoff', { player: p, team: p.team });
  }

  // -------------------------------------------------------------- offside
  /**
   * Is `p` in an offside position right now: beyond the second-last defender
   * and beyond the ball, inside the attacking third. Tolerance forgives a
   * boot's width so the arcade match is never decided by a toenail.
   */
  offsidePosition(p) {
    const dir = attackDir(p.team);
    const line = offsideLineX(this, p.team);
    const b = this.ball;
    return (
      (p.x - line) * dir > RULES.offsideTolerance &&
      (p.x - b.x) * dir > RULES.offsideTolerance &&
      p.x * dir > PITCH.halfL * 0.34
    );
  }

  /** Snapshot who was offside the moment the ball was played. */
  noteKick(passer, opts = {}) {
    void opts;
    if (this.practice) return;
    const offenders = offsideCandidates(this, passer);
    this.offsideWindow = offenders.length
      ? { team: passer.team, ids: new Set(offenders.map((p) => p.id)), at: this.clock }
      : null;
  }

  checkOffsideReception(player) {
    const win = this.offsideWindow;
    if (!win || this.practice) return false;
    if (win.team !== player.team) {
      this.offsideWindow = null;
      return false;
    }
    if (this.clock - win.at > RULES.offsideWindow) {
      this.offsideWindow = null;
      return false;
    }
    if (!win.ids.has(player.id)) return false;
    this.awardOffside(player);
    return true;
  }

  awardOffside(player) {
    const team = player.team;
    const defTeam = team === 'home' ? 'away' : 'home';
    this.stats[team].offsides++;
    this.offsideWindow = null;
    this.emit('offside', {
      player,
      team,
      defending: defTeam,
      x: player.x,
      z: player.z,
      minute: this.minuteLabel(),
    });
    this.awardFreeKick(defTeam, player.x, player.z, {});
  }

  // ------------------------------------------------------------- physics
  /**
   * Body-to-body contact. Players are solid; shoulder duels transfer momentum
   * and occasionally tip over into a foul.
   */
  resolveCollisions(dt) {
    void dt;
    const list = this.players;
    const minD = PLAYER.bodyRadius * 2;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.sentOff) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.sentOff) continue;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        if (d >= minD) continue;
        if (d < 1e-4) {
          dx = 1;
          dz = 0;
          d = 1;
        }
        const nx = dx / d;
        const nz = dz / d;
        const overlap = minD - d;
        const shareA = b.power / (a.power + b.power);
        const shareB = 1 - shareA;
        a.x -= nx * overlap * shareA * 0.5;
        a.z -= nz * overlap * shareA * 0.5;
        b.x += nx * overlap * shareB * 0.5;
        b.z += nz * overlap * shareB * 0.5;

        const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
        if (rel < 0) {
          const imp = -rel * 0.55;
          a.vx -= nx * imp * shareA;
          a.vz -= nz * imp * shareA;
          b.vx += nx * imp * shareB;
          b.vz += nz * imp * shareB;
        }

        const closing = Math.abs(rel);
        if (closing > 4.6 && this.foulLock <= 0 && this.state === 'play' && !this.practice) {
          const holder = this.possessor;
          const victim = holder === a ? a : holder === b ? b : null;
          const other = victim === a ? b : victim === b ? a : null;
          if (victim && other && victim.team !== other.team && this.rand() < 0.08) {
            this.commitFoul(other, victim, { fromBehind: 0.3, recklessness: 0.4 });
          }
        }
      }
    }

    // never let a shove put somebody through the advertising boards
    for (const p of list) {
      if (p.sentOff) continue;
      p.x = clamp(p.x, -PITCH.halfL + 0.6, PITCH.halfL - 0.6);
      p.z = clamp(p.z, -PITCH.halfW + 0.6, PITCH.halfW - 0.6);
    }
  }

  /**
   * Headers. A ball arriving above waist height can be attacked in the air:
   * attackers head at goal, defenders clear their lines.
   */
  tryHeaders(dt) {
    void dt;
    const b = this.ball;
    if (this.state !== 'play' || b.inNet || b.frozen) return;
    for (const p of this.players) {
      if (p.isKeeper || p.sentOff || p.headerCd > 0) continue;
      const d = dist(p.x, p.z, b.x, b.z);
      if (d > PLAYER.headerRadius) continue;
      const ceiling = PLAYER.headerHeight * (0.86 + p.power * 0.16);
      if (b.y < 1.02 || b.y > ceiling) continue;
      if (b.speed < 3 && Math.abs(b.vy) < 1.2) continue;

      p.triggerHeader();
      const dir = attackDir(p.team);
      const attacking = p.x * dir > -6;
      if (attacking) {
        const tx = targetGoalX(p.team);
        const tz = b.z * 0.35 + (this.rand() - 0.5) * 5;
        const dx = tx - b.x;
        const dz = tz - b.z;
        const len = Math.hypot(dx, dz) || 1;
        const pace = 13 + p.power * 7;
        b.kick((dx / len) * pace, 2.3, (dz / len) * pace, 0);
        this.stats[p.team].shots++;
        this.stats[p.team].onTarget++;
        this.stats[p.team].xg += 0.07;
      } else {
        const pace = 15 + p.power * 6;
        b.kick(dir * pace, 4.1, (this.rand() - 0.5) * 11, 0);
      }
      b.y = Math.max(b.y, 1.2);
      b.lastTouch = p;
      b.sinceKick = 0;
      b.spin = 0;
      b.shotId++;
      b._gkDuel = null;
      this.emit('header', { team: p.team, player: p, x: b.x, z: b.z });
      return;
    }
  }

  // ------------------------------------------------------------- rotation
  checkSubstitutions(dt) {
    if (this.practice || !Number.isFinite(this.duration)) return;
    if (this.clock < this.duration * MATCH.subWindow) return;
    this._subTimer = (this._subTimer || 0) + dt;
    if (this._subTimer < 4) return;
    this._subTimer = 0;
    for (const team of ['home', 'away']) {
      if (this.subsUsed[team] >= RULES.maxSubs || !this.bench[team].length) continue;
      const tiring = this.players.find(
        (p) => p.team === team && !p.isKeeper && !p.sentOff && p.stamina < 0.42,
      );
      if (tiring) this.doSubstitution(team, tiring);
    }
  }

  /** Managers empty the bench at half-time. */
  autoSubstitute(moment) {
    if (this.practice || !Number.isFinite(this.duration) || this.minutes < 2.5) return;
    for (const team of ['home', 'away']) {
      let guard = 0;
      while (this.subsUsed[team] < RULES.maxSubs && this.bench[team].length && guard < 2) {
        const out = tiredPlayer(this, team);
        if (!out) break;
        if (moment === 'half-time' ? out.stamina > 0.88 : out.stamina > 0.45) break;
        if (!this.doSubstitution(team, out)) break;
        guard++;
      }
    }
  }

  doSubstitution(team, out = null) {
    const deny = (reason) => {
      this.emit('subdenied', { team, reason });
      return false;
    };
    if (this.subsUsed[team] >= RULES.maxSubs) return deny('exhausted');
    const bench = this.bench[team];
    if (!bench || !bench.length) return deny('empty');
    const player = out || tiredPlayer(this, team);
    if (!player || player.sentOff) return deny('rested');

    let idx = bench.findIndex((b) => b.role === player.role);
    if (idx < 0) idx = bench.findIndex((b) => b.role !== 'GK');
    if (idx < 0) idx = 0;
    const entry = bench.splice(idx, 1)[0];
    const offName = player.name;
    const offNum = player.num;

    player.takeOver(entry);
    player.isUser = player === this.controlled;
    this.subsUsed[team]++;
    this.addStoppage(RULES.addTimeSub);
    this.emit('sub', {
      team,
      player,
      offName,
      offNum,
      onName: player.name,
      onNum: player.num,
      minute: this.minuteLabel(),
      remaining: RULES.maxSubs - this.subsUsed[team],
    });
    return true;
  }

  // --------------------------------------------------------------- goals
  registerGoal(team) {
    if (this.state === 'goal' || this.state === 'fulltime') return;
    const scorer = this.ball.lastTouch && this.ball.lastTouch.team === team ? this.ball.lastTouch : null;
    const isOwn = this.ball.lastTouch && this.ball.lastTouch.team !== team;

    // a goal from an offside position does not stand
    if (
      scorer &&
      this.offsideWindow &&
      this.offsideWindow.team === team &&
      this.offsideWindow.ids.has(scorer.id) &&
      this.clock - this.offsideWindow.at <= RULES.offsideWindow
    ) {
      this.awardOffside(scorer);
      return;
    }

    this.score[team]++;
    if (scorer) scorer.goals++;
    this.penaltyActive = null;
    this.addStoppage(RULES.addTimeGoal);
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
      minute: this.minuteLabel(),
    });
  }

  halftime() {
    if (this.state === 'halftime') return;
    this.state = 'halftime';
    this.stateTimer = MATCH.halftimePause;
    this.clock = this.halfEnd;
    this.penaltyActive = null;
    this.ball.frozen = false;
    this.emit('halftime', { score: { ...this.score }, added: this.addedTime[1] });
  }

  fulltime() {
    if (this.state === 'fulltime') return;
    this.state = 'fulltime';
    // leave the clock where the referee actually stopped it: rewinding to
    // duration hid the 90+3' finish and under-reported the match length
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
