import './style.css';
import { World } from './render/world.js';
import { UI } from './ui/ui.js';
import { Input } from './core/input.js';
import { GameAudio } from './core/audio.js';
import { Cloud, store } from './core/storage.js';
import { Match } from './game/match.js';
import { CLUBS, clubById } from './game/teams.js';
import { DIFFICULTY, MATCH_LENGTHS, QUALITY_PRESETS } from './game/constants.js';
import {
  applyResult,
  clearSeason,
  createSeason,
  loadSeason,
  nextFixture,
  saveSeason,
  seasonComplete,
  standings,
  userPosition,
} from './core/season.js';

const CLOUD_CONFIG = window.FC27_CONFIG || {};
const STEP = 1 / 60;

/**
 * What will this machine actually enjoy? A Chromebook or an old laptop with an
 * integrated GPU should start on the cheap path instead of discovering it after
 * two minutes of 15fps. The renderer string is the strongest signal, with the
 * core count and memory as fallbacks (Chrome often hides the GPU string).
 */
function detectQuality() {
  let name = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* WebGL is unavailable to the probe: fall through to the hardware hints */
  }
  const gpu = name.toLowerCase();
  const software = /swiftshader|llvmpipe|software|microsoft basic/.test(gpu);
  const weakGpu =
    /intel.*(hd|uhd) graphics [2-9]|celeron|pentium|atom|mali-[4t]|adreno.*[2-5]|powervr|radeon r[2-5]/.test(
      gpu,
    );
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  if (software) return 'low';
  if (weakGpu || cores <= 4 || mem <= 4) return 'low';
  if (cores <= 6) return 'medium';
  return 'high';
}

export class Game {
  constructor() {
    this.canvas = document.querySelector('#scene');
    this.hud = document.querySelector('#hud');
    this.settings = store.getSettings();
    this.audio = new GameAudio();
    this.cloud = new Cloud(CLOUD_CONFIG);

    this.autoQuality = detectQuality();
    this.world = new World(this.canvas, {
      quality: this.settings.quality === 'auto' ? this.autoQuality : this.settings.quality,
    });
    this.ui = new UI(this.hud);
    this.input = new Input(this.canvas, {
      stick: this.ui.stickEl,
      knob: this.ui.stickKnob,
      pass: this.ui.touchPass,
      shoot: this.ui.touchShoot,
      sprint: this.ui.touchSprint,
      switch: this.ui.touchSwitch,
    });

    this.match = null;
    this.mode = 'menu';
    this.paused = false;
    this.radarCtx = this.ui.radar.getContext('2d');
    this.lastTime = performance.now();
    this.simAccum = 0;
    this.frame = 0;
    this.fpsSamples = [];
    this.renderScaleReduced = false;
    this.crowdStep = 0; // adaptive ladder: 0 = full crowd, 1 = 14k, 2 = 7k
    this.perfAcc = 0;
    this.perfN = 0;
    this.perfMax = 0;
    this._lastQualityChange = 0;
    this.wallClock = 0;
    this.resultShown = false;

    this.season = loadSeason();
    this.currentContext = '';

    this.applyQuality(this.settings.quality, { silent: true });
    this.ui.setAudio(this.audio.enabled);
    this.ui.setTouchVisible(this.input.isTouch);
    // keep the touch controls in sync when the viewport flips between desktop
    // and mobile (pointer: coarse matches on phones/tablets)
    this._touchMq = matchMedia('(pointer: coarse)');
    this._touchMq.addEventListener('change', () => this.ui.setTouchVisible(this.input.isTouch));

    this.bindGlobal();
    this.bindUiEvents();

    // attract mode: a live match behind the menu
    this.attractMatch = this.makeMatch({ club: this.settings.club, difficulty: 'pro', minutes: 6 });
    this.world.attachMatch(this.attractMatch);

    this.showMenu();

    this.startLoop();
    setTimeout(() => document.querySelector('#loader')?.classList.add('hidden'), 300);

    this.cloud.health().then((ok) => {
      if (ok) console.info('[FC27] cloud leaderboard online');
    });
  }

  // ------------------------------------------------------------- matches
  makeMatch({ club, difficulty, length, minutes, homeClub, awayClub, userTeam = 'home' }) {
    const userClub = clubById(club || this.settings.club);
    const away = homeClub && awayClub
      ? { homeClub, awayClub }
      : this.pickOpponent(userClub.id);
    const lens = MATCH_LENGTHS[length] || MATCH_LENGTHS.quick;
    return new Match({
      homeClub: away.homeClub,
      awayClub: away.awayClub,
      userTeam,
      minutes: minutes ?? lens.minutes,
      difficulty: difficulty || this.settings.difficulty,
      seed: Math.floor(Math.random() * 1e9),
    });
  }

  pickOpponent(clubId) {
    const pool = CLUBS.filter((c) => c.id !== clubId);
    const opp = pool[Math.floor(Math.random() * pool.length)];
    return { homeClub: clubId, awayClub: opp.id };
  }

  // ---------------------------------------------------------------- menu
  showMenu() {
    this.mode = 'menu';
    this.match = null;
    this.paused = false;
    this.resultShown = false;
    this.ui.hidePause();
    this.ui.hideResult();
    this.ui.hideModal();
    this.ui.showHud(false);
    this.ui.clearAnnounce();

    // keep the attract match fresh
    if (!this.attractMatch || this.attractMatch.state === 'fulltime') {
      this.attractMatch = this.makeMatch({ club: this.settings.club, difficulty: 'pro', minutes: 6 });
      this.world.attachMatch(this.attractMatch);
    }

    this.ui.showMenu(
      {
        clubs: CLUBS,
        club: this.settings.club,
        difficulty: this.settings.difficulty,
        length: this.settings.length,
        mode: this.menuMode || 'friendly',
      },
      {
        start: (cfg) => this.startMatch(cfg),
        settings: () => this.openSettings(),
        leaderboard: store.leaderboard(),
        season: this.season,
        nextFixture: this.season ? nextFixture(this.season) : null,
        abandonSeason: () => {
          this.season = null;
          clearSeason();
          this.ui.toast('Season abandoned');
          this.showMenu();
        },
      },
    );
  }

  startMatch(cfg) {
    // Building 22 players and swapping in their materials hitches; give the
    // first frames a moment before the ladder judges them.
    this.qualityWarmUntil = performance.now() + 3000;
    this.perfAcc = 0;
    this.perfN = 0;
    this.perfMax = 0;
    this.audio.resume();
    this.menuMode = cfg.mode;
    this.settings = store.saveSettings({
      club: cfg.club,
      difficulty: cfg.difficulty,
      length: cfg.length,
    });

    const userClub = clubById(cfg.club);
    let homeClub = userClub.id;
    let awayClub;
    let context = 'Friendly';

    if (cfg.mode === 'league') {
      // continue an existing season or start a new one for this club
      if (!this.season || this.season.clubId !== cfg.club) {
        this.season = createSeason({
          clubId: cfg.club,
          difficulty: cfg.difficulty,
          seed: Math.floor(Math.random() * 1e9),
        });
        saveSeason(this.season);
      }
      if (seasonComplete(this.season)) {
        this.showSeasonComplete();
        return;
      }
      const fx = nextFixture(this.season);
      homeClub = fx.home;
      awayClub = fx.away;
      context = `Matchday ${this.season.round + 1}`;
    } else {
      awayClub = this.pickOpponent(userClub.id).awayClub;
    }

    // the user's club can be either side in a league fixture
    const userTeam = homeClub === userClub.id ? 'home' : 'away';

    this.match = new Match({
      homeClub,
      awayClub,
      userTeam,
      minutes: MATCH_LENGTHS[cfg.length].minutes,
      difficulty: cfg.difficulty,
      practice: cfg.mode === 'practice',
      seed: Math.floor(Math.random() * 1e9),
    });
    this.match.emit = (type, data) => this.handleEvent(type, data);
    this.world.attachMatch(this.match);
    this.world.matchCamera.setMode(this.settings.camera);
    this.currentContext = context;
    this.mode = cfg.mode === 'practice' ? 'practice' : 'play';
    this.paused = false;
    this.resultShown = false;

    this.ui.hideMenu();
    this.ui.hideResult();
    this.ui.hidePause();
    this.ui.bindMatch(this.match);
    this.ui.showHud(true);
    this.ui.banner(this.currentContext);

    this.audio.setCrowd(0.2);
    this.ui.announce(
      context === 'Friendly' ? 'Kick Off' : context,
      `${this.match.homeClub.name} vs ${this.match.awayClub.name}`,
      '',
      2200,
    );
    this.audio.whistle();
    this.input.takeActions();
  }

  quitToMenu() {
    this.mode = 'menu';
    this.paused = false;
    this.match = null;
    this.audio.setCrowd(0.12);
    this.showMenu();
  }

  restartMatch() {
    if (!this.match) return;
    const cfg = {
      mode: this.menuMode || 'friendly',
      club: this.match.userTeam === 'home' ? this.match.homeClub.id : this.match.awayClub.id,
      difficulty: this.match.diff.id,
      length: this.settings.length,
    };
    // restarting a league match must not double-count the fixture
    if (cfg.mode === 'league' && this.season) {
      // keep the same fixture: rebuild against the same clubs
      const fx = nextFixture(this.season);
      if (fx) {
        const userClub = cfg.club;
        this.match = new Match({
          homeClub: fx.home,
          awayClub: fx.away,
          userTeam: fx.home === userClub ? 'home' : 'away',
          minutes: MATCH_LENGTHS[cfg.length].minutes,
          difficulty: cfg.difficulty,
          seed: Math.floor(Math.random() * 1e9),
        });
        this.match.emit = (type, data) => this.handleEvent(type, data);
        this.world.attachMatch(this.match);
        this.ui.bindMatch(this.match);
        this.mode = 'play';
        this.paused = false;
        this.resultShown = false;
        this.ui.hidePause();
        this.ui.hideResult();
        this.audio.whistle();
        return;
      }
    }
    this.paused = false;
    this.ui.hidePause();
    this.startMatch(cfg);
  }

  // ------------------------------------------------------------- events
  bindGlobal() {
    this.input.on('camera', () => this.cycleCamera());
    this.input.on('pause', () => {
      if (this.ui.modalOpen) {
        this.ui.hideModal();
        return;
      }
      this.togglePause();
    });
    this.input.on('help', () => this.openHelp());
    this.input.on('mute', () => this.toggleAudio());
    this.input.on('fullscreen', () => this.toggleFullscreen());
    this.input.on('restart', () => {
      if (this.match && (this.mode === 'play' || this.mode === 'practice')) this.restartMatch();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.match && !this.paused && this.mode !== 'menu') {
        this.togglePause();
      }
    });
  }

  bindUiEvents() {
    this.ui.btnCam.onclick = () => this.cycleCamera();
    this.ui.btnAudio.onclick = () => this.toggleAudio();
    this.ui.btnHelp.onclick = () => this.openHelp();
    this.ui.btnPause.onclick = () => this.togglePause();
    this.ui.btnFullscreen.onclick = () => this.toggleFullscreen();
  }

  cycleCamera() {
    const mode = this.world.matchCamera.cycleMode();
    this.settings = store.saveSettings({ camera: mode });
    this.ui.setCameraMode(mode);
    this.audio.tick();
  }

  toggleAudio() {
    this.audio.resume();
    const on = this.audio.toggle();
    this.settings = store.saveSettings({ audio: on });
    this.ui.setAudio(on);
    this.ui.toast(on ? 'Sound on' : 'Sound off', 1100);
    return on;
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  togglePause() {
    if (!this.match || this.mode === 'menu') return;
    if (this.ui.modalOpen) {
      this.ui.hideModal();
      return;
    }
    this.paused = !this.paused;
    if (this.paused) {
      this.ui.showPause(this.match, {
        resume: () => this.togglePause(),
        settings: () => this.openSettings(),
        restart: () => this.restartMatch(),
        quit: () => this.quitToMenu(),
      }, { context: this.currentContext });
      this.audio.setCrowd(0.07);
    } else {
      this.ui.hidePause();
      this.audio.setCrowd(0.2);
      this.lastTime = performance.now();
    }
  }

  // ------------------------------------------------------------ overlays
  openSettings() {
    this.wasPaused = this.paused;
    this.paused = true;
    this.ui.showSettings(this.settings, {
      setName: (n) => {
        store.setName(n);
        this.settings = { ...this.settings, name: n };
      },
      setQuality: (q) => {
        this.settings = store.saveSettings({ quality: q });
        this.applyQuality(q);
      },
      setCamera: (c) => {
        this.settings = store.saveSettings({ camera: c });
        this.world.matchCamera.setMode(c);
      },
      toggleAudio: () => this.toggleAudio(),
      toggleLabels: () => {
        const on = this.settings.labels === false;
        this.settings = store.saveSettings({ labels: on });
        this.ui.labels.setEnabled(on);
        return on;
      },
      close: () => this.closeModal(),
    });
  }

  openHelp() {
    this.wasPaused = this.paused;
    if (this.match) this.paused = true;
    this.ui.showHelp({ close: () => this.closeModal() });
  }

  closeModal() {
    this.ui.hideModal();
    this.paused = this.wasPaused === true ? this.paused && false : false;
    this.lastTime = performance.now();
  }

  applyQuality(q, opts = {}) {
    // World.setQuality owns the whole tier: pixel ratio (respecting render
    // scale), shadow resolution, rain, crowd density, lights, materials and the
    // bloom chain (created or disposed — no more "restart if bloom is
    // missing"). Auto resolves to the preset this machine can run.
    const effective = q === 'auto' ? this.autoQuality : q;
    this.world.setQuality(effective);
    // A tier change restarts the adaptive ladder from the top rung of THAT
    // tier: on low the crowd is already at its floor, so resetting to 0 would
    // let the first slow window RAISE it to 14k on exactly the machines that
    // cannot afford it.
    this.crowdStep = effective === 'low' ? 2 : 0;
    this._lastQualityChange = performance.now();
    // Fresh shaders and a rebuilt crowd hitch for a moment: do not let that
    // moment be judged as the machine's frame rate.
    this.qualityWarmUntil = performance.now() + 3000;
    if (!opts.silent) {
      const label = effective[0].toUpperCase() + effective.slice(1);
      this.ui.toast(q === 'auto' ? `Auto · running ${effective}` : `${label} quality`, 1600);
    }
  }

  // ------------------------------------------------------- match events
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
        this.ui.goalFlash(data.team);
        const club = data.team === 'home' ? m.homeClub : m.awayClub;
        const line = data.ownGoal
          ? `Own goal · ${club.short}`
          : data.scorer
            ? `${data.scorer.name} #${data.scorer.num} · ${club.short}`
            : club.name;
        this.ui.announce('GOAL', line, isUser ? '' : 'away', 2400);
        this.ui.feedItem(
          `<b>${m.score.home}–${m.score.away}</b> ${line} · ${m.minuteLabel()}`,
          isUser ? 'goal' : 'against',
        );
        // the scorer celebrates
        if (data.scorer) data.scorer.celebrate = 1;
        break;
      }
      case 'post':
      case 'crossbar':
        this.audio.post();
        this.ui.feedItem(`Off the ${type === 'post' ? 'post' : 'bar'}!`);
        break;
      case 'save':
        this.audio.bounce(6);
        break;
      case 'parry':
        this.audio.bounce(4);
        break;
      case 'tackle':
        this.audio.tackle();
        break;
      case 'pass':
        this.audio.kick(0.3);
        break;
      case 'shot':
        this.audio.kick(0.85);
        break;
      case 'bounce':
        if (data?.power > 3) this.audio.bounce(data.power);
        break;
      case 'wall':
        this.audio.bounce(1.4);
        break;
      case 'outofplay':
        this.audio.whistle();
        this.ui.feedItem(data.reason === 'frame' ? 'Off the woodwork — goal kick' : 'Goal kick');
        break;
      case 'foul': {
        this.audio.whistle();
        const club = data.offender.team === 'home' ? m.homeClub : m.awayClub;
        this.ui.feedItem(
          `${data.penalty ? '<b>PENALTY</b>' : 'Free kick'} · ${data.player.name} fouled by ${data.offender.name}`,
          'foul',
        );
        if (data.penalty) this.ui.announce('Penalty', `${club.short} concede inside the box`, '', 2200);
        break;
      }
      case 'card': {
        this.audio.card();
        const club = data.team === 'home' ? m.homeClub : m.awayClub;
        const label = data.color === 'red' ? 'Red Card' : 'Yellow Card';
        this.ui.announce(label, `${data.player.name} · ${club.short}`, data.color === 'red' ? 'away' : '', 2400);
        this.ui.feedItem(
          `${data.color === 'red' ? '🟥' : '🟨'} ${data.player.name} · ${club.short}`,
          data.color === 'red' ? 'against' : 'booking',
        );
        break;
      }
      case 'sentoff': {
        this.ui.feedItem(`${data.player.name} is off — ${clubShort(m, data.team)} down to ${this.match.players.filter((p) => p.team === data.team && !p.sentOff).length}`, 'against');
        break;
      }
      case 'penalty': {
        this.audio.whistle(true);
        this.ui.announce('Penalty', `${data.player.name} steps up`, '', 2600);
        break;
      }
      case 'freekick': {
        this.audio.setPiece();
        break;
      }
      case 'offside': {
        this.audio.setPiece();
        this.ui.feedItem(`Offside · ${data.player.name}`, 'offside');
        break;
      }
      case 'sub': {
        this.audio.tick();
        this.ui.feedItem(
          `Sub · ${data.offName} ➜ ${data.onName} (${data.remaining} left)`,
          'offside',
        );
        break;
      }
      case 'header': {
        this.audio.kick(0.55);
        break;
      }
      case 'subdenied': {
        const why =
          data.reason === 'exhausted'
            ? 'No substitutions left'
            : data.reason === 'empty'
              ? 'The bench is empty'
              : 'No tired player to bring off yet';
        this.ui.toast(why, 1700);
        break;
      }
      case 'punch': {
        this.audio.tackle();
        this.ui.feedItem('Punched clear', 'offside');
        break;
      }
      case 'advantage': {
        this.ui.feedItem('Advantage played', 'foul');
        break;
      }
      case 'halftime': {
        this.audio.whistle(true);
        this.ui.announce(
          'Half Time',
          `${m.score.home} – ${m.score.away}${data?.added ? ` · +${Math.max(1, Math.round((data.added / (m.duration / 2)) * 45))}` : ''}`,
          '',
          2600,
        );
        break;
      }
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
    this.audio.setCrowd(res.outcome === 'win' ? 0.4 : 0.16);

    // points: win 9, draw 3, plus a goal bonus and a difficulty bonus
    const base = res.outcome === 'win' ? 9 : res.outcome === 'draw' ? 3 : 0;
    const goalBonus = res.userScore;
    const diffBonus = res.difficulty === 'legendary' ? 3 : res.difficulty === 'pro' ? 1 : 0;
    res.points = base + goalBonus + (base > 0 ? diffBonus : 0);

    const entry = store.addResult(res);
    if (this.cloud.enabled) this.cloud.publish(entry).catch(() => {});

    // league bookkeeping
    let leagueLine = '';
    let nextLabel = 'Rematch ▸';
    if (this.menuMode === 'league' && this.season && this.match) {
      applyResult(this.season, {
        home: res.home,
        away: res.away,
      });
      saveSeason(this.season);
      const pos = userPosition(this.season);
      const fx = nextFixture(this.season);
      leagueLine = `Matchday ${this.season.round} complete · you are ${pos}${ordinal(pos)} in the league`;
      nextLabel = fx ? 'Next Fixture ▸' : 'Season Review ▸';
    }

    res.leagueLine = leagueLine;
    res.nextLabel = nextLabel;
    this.mode = 'result';

    setTimeout(() => {
      this.ui.showResult(res, {
        rematch: () => {
          if (this.menuMode === 'league') {
            if (seasonComplete(this.season)) this.showSeasonComplete();
            else this.startMatch({ mode: 'league', club: this.settings.club, difficulty: this.settings.difficulty, length: this.settings.length });
          } else {
            this.startMatch({
              mode: this.menuMode || 'friendly',
              club: res.userClub.id,
              difficulty: res.difficulty,
              length: this.settings.length,
            });
          }
        },
        menu: () => this.quitToMenu(),
      });
    }, 800);
  }

  showSeasonComplete() {
    if (!this.season) return this.showMenu();
    const sorted = standings(this.season);
    const pos = userPosition(this.season);
    const lines = sorted
      .map((row, i) => {
        const c = clubById(row.club);
        return `<div class="board-row${row.club === this.season.clubId ? ' me' : ''}">
          <span class="pos">${i + 1}</span><span class="nm">${c.short}</span><span class="pts">${row.pts}</span></div>`;
      })
      .join('');

    this.ui.result.classList.remove('hidden');
    this.ui.result.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'panel overlay-card wide';
    card.innerHTML = `
      <div class="kicker">Season Complete</div>
      <div class="big ${pos === 1 ? 'win' : pos <= 3 ? 'draw' : 'loss'}">${pos}${ordinal(pos)} Place</div>
      <p>${clubById(this.season.clubId).name} · ${this.season.round} matchdays</p>
      <div class="board" style="margin-bottom:20px">${lines}</div>`;
    const actions = document.createElement('div');
    actions.className = 'overlay-actions';
    const newSeason = document.createElement('button');
    newSeason.className = 'btn primary clickable';
    newSeason.textContent = 'New Season ▸';
    newSeason.onclick = () => {
      this.season = createSeason({
        clubId: this.settings.club,
        difficulty: this.settings.difficulty,
        seed: Math.floor(Math.random() * 1e9),
      });
      saveSeason(this.season);
      this.ui.hideResult();
      this.startMatch({
        mode: 'league',
        club: this.settings.club,
        difficulty: this.settings.difficulty,
        length: this.settings.length,
      });
    };
    const menu = document.createElement('button');
    menu.className = 'btn clickable';
    menu.textContent = 'Main Menu';
    menu.onclick = () => this.quitToMenu();
    actions.append(newSeason, menu);
    card.appendChild(actions);
    this.ui.result.appendChild(card);
  }

  // ---------------------------------------------------------------- loop
  startLoop() {
    this.lastTime = performance.now();
    this.simAccum = 0;
    this.tick(performance.now());
  }

  /**
   * Real-time loop.
   *
   * The simulation always advances by real elapsed time in fixed steps, so the
   * match never runs in slow motion on a slow machine. Rendering is skipped
   * when a frame overruns its budget, which degrades smoothly instead of
   * stalling the clock.
   */
  tick = (now = performance.now()) => {
    const started = performance.now();
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    dt = Math.min(dt, 0.2);
    this.wallClock += dt;

    const simulating = !this.paused && !this.ui.modalOpen;
    const inMatch = this.match && (this.mode === 'play' || this.mode === 'practice' || this.mode === 'result');

    this.simAccum += dt;
    let steps = 0;

    if (inMatch && simulating) {
      while (this.simAccum >= STEP && steps < 12) {
        this.stepMatch(STEP);
        this.simAccum -= STEP;
        steps++;
      }
      if (steps === 12) this.simAccum = 0;
    } else if (this.mode === 'menu' && this.attractMatch && !this.ui.modalOpen) {
      while (this.simAccum >= STEP && steps < 4) {
        this.stepAttract(STEP);
        this.simAccum -= STEP;
        steps++;
      }
      if (steps === 4) this.simAccum = 0;
    } else {
      this.simAccum = 0;
    }

    // render with a soft budget
    const budget = 1000 / 60;
    if (this.skipNextRender) {
      this.skipNextRender = false;
    } else {
      this.renderFrame(dt);
    }
    this.qualityCheck(dt);

    this.skipNextRender = performance.now() - started > budget * 1.6;
    this.scheduleNext();
  };

  scheduleNext() {
    this.rafPending = true;
    this.rafHandle = requestAnimationFrame((t) => {
      this.rafPending = false;
      this.tick(t);
    });
    clearTimeout(this.rafWatchdog);
    this.rafWatchdog = setTimeout(() => {
      if (!this.rafPending) return;
      cancelAnimationFrame(this.rafHandle);
      this.rafPending = false;
      this.tick(performance.now());
    }, 34);
  }

  stepMatch(dt) {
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

    // screen -> pitch, camera relative
    const mv = this.world.matchCamera.screenToPitch(this.input.moveX, this.input.moveZ);

    this.match.setInput({
      moveX: mv.x,
      moveZ: mv.z,
      aimX: mv.x,
      aimZ: mv.z,
      aimSide: this.input.moveX > 0.3 ? 'right' : this.input.moveX < -0.3 ? 'left' : null,
      sprint: this.input.sprint,
      action,
      actionPower: power,
    });
    this.match.update(dt);
    this.ui.updatePower(this.input.chargeValue);
  }

  stepAttract(dt) {
    this.input.update();
    this.input.takeActions();
    const mv = this.world.matchCamera.screenToPitch(this.input.moveX, this.input.moveZ);
    this.attractMatch.setInput({ moveX: mv.x * 0.7, moveZ: mv.z * 0.7, sprint: false });
    this.attractMatch.update(dt);
  }

  renderFrame(dt) {
    this.frame++;
    const m = this.match || this.attractMatch;
    this.world.render(dt, m);

    if (this.match && this.mode !== 'menu') {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (this.settings.labels !== false && this.frame % 2 === 0) {
        this.ui.updateLabels(this.world.projectLabels(w, h));
      }
      this.ui.updateScore(this.match);
      if (this.frame % 4 === 0) this.ui.updateTelemetry(this.match);
      if (this.frame % 2 === 0) this.ui.drawRadar(this.match, this.radarCtx);
    }
  }

  /**
   * Adaptive quality: only active when the user chose "Auto". Drops bloom,
   * then resolution, then shadows, and never fights a manual setting.
   */
  qualityCheck(dt) {
    if (this.settings.quality !== 'auto') return;
    // Background tabs throttle rAF to ~1fps; that is the browser sleeping, not
    // the game being slow, and must not cost the player their preset.
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (document.hidden || this.mode === 'menu') {
      this.perfAcc = 0;
      this.perfN = 0;
      this.perfMax = 0;
      return;
    }
    // Warm-up after a match start or a quality change: shader compiles and a
    // crowd rebuild are not the machine's steady frame rate.
    if (performance.now() < (this.qualityWarmUntil || 0)) return;
    // Wall-clock window, with a minimum frame count and a hitch guard: one 2.6s
    // stall (a compile, a tab regaining focus) must not read as "0.4fps" and
    // pin a capable laptop to the low tier. A real 1fps machine produces small
    // dt values that are under the guard, so it still gets rescued.
    this.perfAcc += dt;
    this.perfN += 1;
    this.perfMax = Math.max(this.perfMax, dt);
    if (this.perfAcc < 2.5 && this.perfN < 180) return;
    const frames = this.perfN;
    const span = this.perfAcc;
    const worst = this.perfMax;
    this.perfAcc = 0;
    this.perfN = 0;
    this.perfMax = 0;
    if (frames < 3 || worst > 1.5) return;
    const fps = frames / span;
    const w = this.world;

    // Minimum interval between quality changes so we never oscillate.
    const now = performance.now();
    if (now - this._lastQualityChange < 4000) return;
    this._lastQualityChange = now;

    // Pathological frame times: the machine is not "a bit slow", it is
    // unplayable while every cheaper rung is still to be climbed. Jump straight
    // to the low tier (materials, lights, crowd, resolution) instead of taking
    // half a minute to walk down the ladder one rung at a time.
    if (fps < 18 && w.quality !== 'low') {
      w.setQuality('low');
      this.crowdStep = 2;
      this.renderScaleReduced = false;
      this.ui.toast('Auto quality · low detail', 1800);
      return;
    }

    // Step down when the frame budget is missed for a sustained stretch:
    // bloom off → crowd down → render scale down → shadows off. Never fights
    // a manual choice. The crowd rung is the cheapest big win: it removes
    // vertex/shader work without touching resolution or lighting.
    // Below 28, not below 44: a 30 Hz panel (or a browser capping rAF at 30)
    // reports ~30fps while being perfectly smooth, and must not be punished.
    if (fps < 28) {
      if (w.useBloom) {
        w.setBloom(false);
        this.ui.toast('Auto quality · bloom off', 1400);
        return;
      }
      // The crowd rungs only make sense above the low tier, which is already
      // at its floor: stepping them there would raise the crowd on a slow
      // machine, the exact opposite of the point.
      if (this.crowdStep < 2 && w.quality !== 'low') {
        this.crowdStep++;
        w.stadium.setCrowdCount(this.crowdStep === 1 ? 14000 : 7000);
        this.ui.toast(`Auto quality · crowd ${this.crowdStep === 1 ? '14k' : '7k'}`, 1400);
        return;
      }
      if (!this.renderScaleReduced) {
        this.renderScaleReduced = true;
        if (typeof w.setRenderScale === 'function') w.setRenderScale(0.75);
        return;
      }
      if (w.renderer.shadowMap.enabled) {
        w.renderer.shadowMap.enabled = false;
        this.ui.toast('Auto quality · shadows off', 1400);
        return;
      }
      // Everything on this tier is already as cheap as it goes and it is still
      // short of budget: step down to the low tier, the only rung left.
      if (w.quality !== 'low') {
        w.setQuality('low');
        this.crowdStep = 2;
        this.renderScaleReduced = false;
        this.ui.toast('Auto quality · low detail', 1800);
      }
      return;
    }

    // Step back up when performance is comfortably above budget, in the order
    // the ladder was climbed down (cheap, safe rungs first on the way back).
    if (fps > 58 && w.quality !== 'low') {
      if (this.renderScaleReduced) {
        this.renderScaleReduced = false;
        if (typeof w.setRenderScale === 'function') w.setRenderScale(1);
        this.ui.toast('Auto quality · render scale restored', 1400);
        return;
      }
      if (!w.renderer.shadowMap.enabled) {
        w.renderer.shadowMap.enabled = true;
        this.ui.toast('Auto quality · shadows on', 1400);
        return;
      }
      if (this.crowdStep > 0) {
        this.crowdStep--;
        w.stadium.setCrowdCount(this.crowdStep === 1 ? 14000 : 22000);
        this.ui.toast(`Auto quality · crowd ${this.crowdStep === 1 ? '14k' : '22k'}`, 1400);
        return;
      }
      if (!w.useBloom) {
        // setBloom creates the chain if it is missing and reports failure by
        // leaving useBloom false
        w.setBloom(true);
        if (w.useBloom) this.ui.toast('Auto quality · bloom on', 1400);
      }
    }
  }

  fpsEstimate(dt) {
    this.fpsSamples.push(1 / Math.max(dt, 0.0001));
    if (this.fpsSamples.length > 30) this.fpsSamples.shift();
    return this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length;
  }
}

function clubShort(match, team) {
  return (team === 'home' ? match.homeClub : match.awayClub).short;
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

// boot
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
        <div style="color:#6b7c93;font-size:11px;line-height:1.6;margin-top:14px">
          Try enabling hardware acceleration in your browser settings, or open chrome://gpu to check.
        </div>
      </div>`;
    }
  }
});
