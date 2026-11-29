import './style.css';
import * as THREE from 'three';
import { World } from './render/world.js';
import { UI } from './ui/ui.js';
import { Input } from './core/input.js';
import { GameAudio } from './core/audio.js';
import { Cloud, store } from './core/storage.js';
import { Match } from './game/match.js';
import { CLUBS, clubById } from './game/teams.js';
import {
  CAMERA_MODES,
  DIFFICULTY,
  MATCH_LENGTHS,
  PITCH,
} from './game/constants.js';
import { clamp, formatClock } from './game/math.js';

const CLOUD_CONFIG = window.FC27_CONFIG || {};

class Game {
  constructor() {
    this.canvas = document.querySelector('#scene');
    this.hud = document.querySelector('#hud');
    this.settings = store.getSettings();
    this.audio = new GameAudio();
    this.cloud = new Cloud(CLOUD_CONFIG);

    this.world = new World(this.canvas, { quality: this.settings.quality });
    this.ui = new UI(this.hud);
    this.input = new Input(this.canvas, {
      stick: this.ui.stickEl,
      knob: this.ui.stickKnob,
      pass: this.ui.touchPass,
      shoot: this.ui.touchShoot,
      sprint: this.ui.touchSprint,
    });

    this.match = null;
    this.mode = 'menu';
    this.paused = false;
    this.radarCtx = this.ui.radar.getContext('2d');
    this.lastTime = performance.now();
    this.accum = 0;
    this.frame = 0;
    this.fpsSamples = [];
    this.best = 0;
    this.wallClock = 0;
    this.simAccum = 0;
    this.perfSamples = [];
    this.renderScaleReduced = false;
    this.targetFps = 60;
    this.rafPending = false;

    this.bindGlobal();
    this.bindUiEvents();
    this.showMenu();
    this.ui.setAudio(this.audio.enabled);

    // keep a subtle "attract" scene behind the menu
    this.attractMatch = this.makeMatch({ minutes: 6, difficulty: 'pro', club: 'nightwatch' });
    this.world.attachMatch(this.attractMatch);
    this.attractControlled = this.attractMatch.controlled;
    this.attractMatch.setInput({ moveX: 0, moveZ: 0 });

    this.startClocks();
    setTimeout(() => document.querySelector('#loader')?.classList.add('hidden'), 320);
    this.cloud.health().then((ok) => {
      if (ok) console.info('[FC27] cloud leaderboard online');
    });
  }

  makeMatch({ club, difficulty, length, minutes }) {
    const userClub = clubById(club || this.settings.club);
    const pool = CLUBS.filter((c) => c.id !== userClub.id);
    const opp = pool[Math.floor(Math.random() * pool.length)];
    const lens = MATCH_LENGTHS[length] || MATCH_LENGTHS.quick;
    const match = new Match({
      homeClub: userClub.id,
      awayClub: opp.id,
      userTeam: 'home',
      minutes: minutes ?? lens.minutes,
      difficulty: difficulty || this.settings.difficulty,
      seed: Math.floor(Math.random() * 1e9),
    });
    return match;
  }

  // -------------------------------------------------------------- menu
  showMenu() {
    this.mode = 'menu';
    this.ui.showMenu(
      {
        clubs: CLUBS,
        club: this.settings.club,
        difficulty: this.settings.difficulty,
        length: this.settings.length,
        camera: this.settings.camera,
        difficulties: Object.values(DIFFICULTY),
        lengths: Object.values(MATCH_LENGTHS),
      },
      {
        start: (cfg) => this.startMatch(cfg),
        leaderboard: store.leaderboard(),
        leaderboardTag: this.cloud.enabled ? 'Shared online' : 'Local records',
      },
    );
    this.ui.showHud(false);
  }

  startMatch(cfg) {
    this.audio.resume();
    this.settings = store.saveSettings({
      club: cfg.club,
      difficulty: cfg.difficulty,
      length: cfg.length,
    });
    this.match = this.makeMatch({ ...cfg, minutes: MATCH_LENGTHS[cfg.length].minutes });
    this.match.emit = (type, data) => this.handleEvent(type, data);
    this.world.attachMatch(this.match);
    this.world.matchCamera.setMode(cfg.camera || this.settings.camera);
    this.world.quality = this.settings.quality;
    this.ui.hideMenu();
    this.ui.hideResult();
    this.ui.hidePause();
    this.ui.bindMatch(this.match);
    this.ui.showHud(true);
    this.mode = 'play';
    this.paused = false;
    this.matchStartAt = performance.now();
    this.audio.setCrowd(0.2);
    this.ui.announce('Kick Off', `${this.match.homeClub.name} vs ${this.match.awayClub.name}`, '');
    this.audio.whistle();
    this.input.takeActions();
    this.lastGoalHandled = false;
    this.resultShown = false;
  }

  bindGlobal() {
    this.input.on('camera', () => {
      const mode = this.world.matchCamera.cycleMode();
      this.settings = store.saveSettings({ camera: mode });
      this.ui.setCameraMode(mode);
    });
    this.input.on('pause', () => this.togglePause());
    this.input.on('mute', () => {
      this.audio.resume();
      const on = this.audio.toggle();
      this.settings = store.saveSettings({ audio: on });
      this.ui.setAudio(on);
      this.ui.toast(on ? 'Sound on' : 'Sound off');
    });
    this.input.on('fullscreen', () => this.toggleFullscreen());
    this.input.on('restart', () => {
      if (this.match && this.mode === 'play') this.restartMatch();
    });

    window.addEventListener('resize', () => this.ui.drawRadar?.(this.match, this.radarCtx));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'play' && !this.paused) this.togglePause();
    });
  }

  bindUiEvents() {
    this.ui.btnCam.onclick = () => {
      this.audio.tick();
      const mode = this.world.matchCamera.cycleMode();
      this.settings = store.saveSettings({ camera: mode });
      this.ui.setCameraMode(mode);
    };
    this.ui.btnAudio.onclick = () => {
      this.audio.resume();
      const on = this.audio.toggle();
      this.ui.setAudio(on);
      this.ui.toast(on ? 'Sound on' : 'Sound off');
    };
    this.ui.btnPause.onclick = () => this.togglePause();
    this.ui.btnFullscreen.onclick = () => this.toggleFullscreen();
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  togglePause() {
    if (this.mode !== 'play' || !this.match) return;
    this.paused = !this.paused;
    if (this.paused) {
      this.ui.showPause(this.match, {
        resume: () => this.togglePause(),
        restart: () => this.restartMatch(),
        quit: () => this.quitToMenu(),
      });
      this.audio.setCrowd(0.07);
    } else {
      this.ui.hidePause();
      this.audio.setCrowd(0.2);
      this.lastTime = performance.now();
    }
  }

  restartMatch() {
    if (!this.match) return;
    const cfg = {
      club: this.match.userTeam === 'home' ? this.match.homeClub.id : this.match.awayClub.id,
      difficulty: this.match.diff.id,
      length: 'quick',
      minutes: this.match.minutes,
    };
    this.paused = false;
    this.ui.hidePause();
    this.startMatch(cfg);
  }

  quitToMenu() {
    this.mode = 'menu';
    this.paused = false;
    this.match = null;
    this.ui.hidePause();
    this.ui.hideResult();
    this.ui.showHud(false);
    this.audio.setCrowd(0.12);
    this.showMenu();
  }

  // -------------------------------------------------------------- events
  handleEvent(type, data) {
    const m = this.match;
    if (!m) return;
    this.world.onEvent(type, data, m);

    switch (type) {
      case 'goal': {
        const isUser = data.team === m.userTeam;
        this.audio.goal(isUser);
        this.audio.kick(1);
        this.world.effects.confettiBurst(data.x, data.z);
        this.ui.goalFlash(data.team, isUser);
        const club = data.team === 'home' ? m.homeClub : m.awayClub;
        const scorerLine = data.ownGoal
          ? `Own goal · ${club.short}`
          : data.scorer
            ? `${data.scorer.name} #${data.scorer.num} · ${club.short}`
            : club.name;
        this.ui.announce('GOAL', scorerLine, isUser ? '' : 'away');
        this.ui.feedItem(
          `<b>${m.score.home}–${m.score.away}</b> ${data.ownGoal ? 'own goal' : data.scorer ? data.scorer.name : club.short} · ${formatClock(m.clock)}`,
          isUser ? 'goal' : 'against',
        );
        break;
      }
      case 'post':
      case 'crossbar':
        this.audio.post();
        this.ui.feedItem(`Off the ${type === 'post' ? 'post' : 'bar'}!`, '');
        break;
      case 'save':
        this.audio.bounce(6);
        break;
      case 'tackle':
        this.audio.tackle();
        break;
      case 'pass':
        this.audio.kick(0.35);
        break;
      case 'shot':
        this.audio.kick(0.85);
        break;
      case 'bounce':
        this.audio.bounce(data?.power || 2);
        break;
      case 'wall':
        this.audio.bounce(1.5);
        break;
      case 'whistle':
        this.audio.whistle();
        break;
      case 'halftime':
        this.audio.whistle(true);
        this.ui.announce('Half Time', `${m.score.home} – ${m.score.away}`, '');
        break;
      case 'fulltime':
        this.finishMatch(data);
        break;
      default:
        break;
    }
  }

  finishMatch(res) {
    if (this.resultShown) return;
    this.resultShown = true;
    this.audio.whistle(true);
    this.audio.setCrowd(res.outcome === 'win' ? 0.42 : 0.16);

    // scoring: 3 pts win, 1 draw, + goals + clean-ish bonus
    const base = res.outcome === 'win' ? 3 : res.outcome === 'draw' ? 1 : 0;
    const goalBonus = res.userScore;
    const diffBonus = res.difficulty === 'legendary' ? 2 : res.difficulty === 'pro' ? 1 : 0;
    res.points = base * 3 + goalBonus + (base > 0 ? diffBonus : 0);

    const entry = store.addResult(res);
    if (this.cloud.enabled) this.cloud.publish(entry).catch(() => {});

    this.mode = 'result';
    const stats = store.stats();
    this.best = Math.max(this.best, res.points);

    setTimeout(() => {
      this.ui.showResult(res, {
        rematch: () => this.startMatch({
          club: res.userClub.id,
          difficulty: res.difficulty,
          length: this.settings.length,
        }),
        menu: () => this.quitToMenu(),
      });
      if (res.outcome === 'win') this.ui.announce('Full Time', `${res.userScore} – ${res.oppScore} · +${res.points} pts`, '');
    }, 900);
  }

  // -------------------------------------------------------------- loop
  /**
   * Game loop.
   *
   * The simulation runs on a fixed timestep driven by real elapsed time
   * (setInterval at 60 Hz), so the match always plays at real speed no matter
   * what the renderer is doing. Rendering happens on animation frames when the
   * browser provides them, with a timer fallback — a throttled or headless
   * rAF can never stall the match.
   */
  loop = (now = performance.now()) => {
    let frameDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!Number.isFinite(frameDt) || frameDt < 0) frameDt = 0;
    frameDt = Math.min(frameDt, 0.25); // clamp after tab switches
    this.wallClock += frameDt;
    this.simAccum = (this.simAccum || 0) + frameDt;

    // ---- simulation: fixed 60 Hz steps, catch up to real time ----
    const STEP = 1 / 60;
    let steps = 0;
    const active = this.mode === 'play' || this.mode === 'result';
    const dtForHealth = frameDt;

    if (active && !this.paused && this.match) {
      while (this.simAccum >= STEP && steps < 8) {
        this.stepMatch(STEP);
        this.simAccum -= STEP;
        steps++;
      }
      if (steps === 8) this.simAccum = 0; // don't build a backlog
    } else if (this.mode === 'menu' && this.attractMatch) {
      while (this.simAccum >= STEP && steps < 4) {
        this.stepAttract(STEP);
        this.simAccum -= STEP;
        steps++;
      }
    } else {
      this.simAccum = 0;
    }

    // ---- render ----
    this.renderFrame(dtForHealth);

    // ---- adaptive quality ----
    this.qualityCheck(frameDt);
  };

  /** One fixed simulation step, including input sampling. */
  stepMatch(STEP) {
    this.input.update();
    const acts = this.input.takeActions();
    let action = null;
    let power = 0.7;
    for (const a of acts) {
      if (typeof a === 'string') action = a;
      else if (a.type === 'shoot') {
        action = 'shoot';
        power = a.power;
      }
    }
    const mv = this.world.matchCamera.screenToPitch(this.input.moveX, this.input.moveZ);
    this.match.setInput({
      moveX: mv.x,
      moveZ: mv.z,
      sprint: this.input.sprint,
      action,
      actionPower: power,
    });
    this.match.update(STEP);
    this.ui.updatePower(this.input.chargeValue);
  }

  stepAttract(STEP) {
    this.input.update();
    this.input.takeActions();
    const mv = this.world.matchCamera.screenToPitch(this.input.moveX, this.input.moveZ);
    this.attractMatch.setInput({ moveX: mv.x * 0.7, moveZ: mv.z * 0.7, sprint: false });
    this.attractMatch.update(STEP);
  }

  /** Draw the current frame and refresh the HUD. */
  renderFrame(dt) {
    const m = this.match || this.attractMatch;
    this.world.render(dt, m);
    if (this.match && this.mode !== 'menu') {
      this.ui.updateScore(this.match);
      if (this.frame % 4 === 0) this.ui.updateTelemetry(this.match);
      if (this.frame % 2 === 0) this.ui.drawRadar(this.match, this.radarCtx);
    }
  }

  /**
   * Step quality down if the machine can't hold a smooth frame rate:
   * bloom first, then resolution, then shadows.
   */
  qualityCheck(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.perfSamples.push(dt);
    if (this.perfSamples.length > 90) this.perfSamples.shift();
    if (this.perfSamples.length < 90) return;
    const avg = this.perfSamples.reduce((a, b) => a + b, 0) / this.perfSamples.length;
    const fps = 1 / avg;
    this.perfSamples.length = 0;
    if (fps > 46) return;

    if (this.world.useBloom) {
      this.world.useBloom = false;
      this.world.postfx = null;
      this.ui.toast('Performance mode · bloom off');
      return;
    }
    if (!this.renderScaleReduced) {
      this.renderScaleReduced = true;
      this.world.setRenderScale(0.75);
      return;
    }
    if (this.world.renderer.shadowMap.enabled) {
      this.world.renderer.shadowMap.enabled = false;
      this.world.scene.traverse((o) => {
        if (o.isMesh) o.castShadow = false;
      });
      this.ui.toast('Performance mode · shadows off');
    }
  }

  /**
   * Single self-scheduling loop with a time-debt budget.
   *
   * Every iteration we advance the simulation by the real elapsed time (in
   * fixed 60 Hz steps) and then render — but only while we are inside a frame
   * budget. If the machine can't keep up, frames are skipped instead of the
   * match slowing down, so the game always plays at real speed and degrades
   * smoothly from 60 fps to 30 fps and beyond.
   */
  loop = (now = performance.now()) => {
    const started = performance.now();
    let frameDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!Number.isFinite(frameDt) || frameDt < 0) frameDt = 0;
    frameDt = Math.min(frameDt, 0.2); // ignore tab-switch spikes
    this.wallClock += frameDt;

    // ---- simulation: always catch up with real time ----
    const STEP = 1 / 60;
    this.simAccum += frameDt;
    let steps = 0;
    const active = this.mode === 'play' || this.mode === 'result';
    if (active && !this.paused && this.match) {
      while (this.simAccum >= STEP && steps < 12) {
        this.stepMatch(STEP);
        this.simAccum -= STEP;
        steps++;
      }
      if (steps === 12) this.simAccum = 0;
    } else if (this.mode === 'menu' && this.attractMatch) {
      while (this.simAccum >= STEP && steps < 6) {
        this.stepAttract(STEP);
        this.simAccum -= STEP;
        steps++;
      }
      if (steps === 6) this.simAccum = 0;
    } else {
      this.simAccum = 0;
    }

    // ---- render, but respect a soft frame budget ----
    // If the previous frame blew the budget we skip drawing this iteration:
    // the simulation above still ran, so nothing stalls.
    const budget = 1000 / (this.targetFps || 60);
    if (this.skipNextRender) {
      this.skipNextRender = false;
    } else {
      this.renderFrame(frameDt);
    }

    this.qualityCheck(frameDt);

    const spent = performance.now() - started;
    this.skipNextRender = spent > budget * 1.55;

    // Schedule the next iteration. rAF is preferred (vsync-aligned); when the
    // page is backgrounded or rAF is throttled we fall back to a timer so the
    // match keeps its real-time pace.
    this.scheduleNext();
  };

  scheduleNext() {
    this.rafPending = true;
    this.rafHandle = requestAnimationFrame((t) => {
      this.rafPending = false;
      this.loop(t);
    });
    // watchdog: if rAF hasn't fired shortly, drive the loop from a timer
    clearTimeout(this.rafWatchdog);
    this.rafWatchdog = setTimeout(() => {
      if (!this.rafPending) return;
      cancelAnimationFrame(this.rafHandle);
      this.rafPending = false;
      this.loop(performance.now());
    }, 34);
  }

  /** One fixed simulation step, including input sampling. */
  stepMatch(STEP) {
    this.input.update();
    const acts = this.input.takeActions();
    let action = null;
    let power = 0.7;
    for (const a of acts) {
      if (typeof a === 'string') action = a;
      else if (a.type === 'shoot') {
        action = 'shoot';
        power = a.power;
      }
    }
    const mv = this.world.matchCamera.screenToPitch(this.input.moveX, this.input.moveZ);
    this.match.setInput({
      moveX: mv.x,
      moveZ: mv.z,
      sprint: this.input.sprint,
      action,
      actionPower: power,
    });
    this.match.update(STEP);
    this.ui.updatePower(this.input.chargeValue);
  }

  stepAttract(STEP) {
    this.input.update();
    this.input.takeActions();
    const mv = this.world.matchCamera.screenToPitch(this.input.moveX, this.input.moveZ);
    this.attractMatch.setInput({ moveX: mv.x * 0.7, moveZ: mv.z * 0.7, sprint: false });
    this.attractMatch.update(STEP);
  }

  /** Draw the current frame and refresh the HUD. */
  renderFrame(dt) {
    this.frame++;
    const m = this.match || this.attractMatch;
    this.world.render(dt, m);
    if (this.match && this.mode !== 'menu') {
      this.ui.updateScore(this.match);
      if (this.frame % 4 === 0) this.ui.updateTelemetry(this.match);
      if (this.frame % 2 === 0) this.ui.drawRadar(this.match, this.radarCtx);
    }
  }

  /** Kick off the loop. */
  startClocks() {
    this.lastTime = performance.now();
    this.simAccum = 0;
    this.loop(this.lastTime);
  }

  fpsEstimate(dt) {
    this.fpsSamples.push(1 / Math.max(dt, 0.0001));
    if (this.fpsSamples.length > 30) this.fpsSamples.shift();
    return this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length;
  }
}

// Boot
window.addEventListener('DOMContentLoaded', () => {
  try {
    window.__fc27 = new Game();
  } catch (err) {
    console.error(err);
    const loader = document.querySelector('#loader');
    if (loader) {
      loader.innerHTML = `<div style="max-width:520px;text-align:center;padding:24px;font-family:system-ui">
        <div style="font-size:22px;font-weight:800;margin-bottom:10px">WebGL could not start</div>
        <div style="color:#9fb0c8;font-size:13px;line-height:1.6">${String(err?.message || err)}</div>
      </div>`;
    }
  }
});
