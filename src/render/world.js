import * as THREE from 'three';
import { buildStadium } from './stadium.js';
import { BallModel, PlayerModel } from './players.js';
import { Referee } from './referee.js';
import { buildRain } from './atmosphere.js';
import { Effects } from './effects.js';
import { MatchCamera } from './camera.js';
import { PostFX } from './postfx.js';
import { PITCH } from '../game/constants.js';
import { clamp } from '../game/math.js';

/**
 * The renderer: owns the scene, camera, models and effects.
 * Receives plain state from the Match engine and animates it.
 */
export class World {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.quality = opts.quality || 'high';

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality !== 'low',
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality === 'low' ? 1 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.shadowMap.enabled = this.quality !== 'low';
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x070d1a, 260, 620);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.4, 700);
    camera.position.set(0, 26, 48);
    this.camera = camera;

    this.stadium = buildStadium(scene, renderer, this.quality);
    this.effects = new Effects(scene);
    this.ballModel = new BallModel(scene);
    this.ballModel.setCamera(this.camera);
    this.matchCamera = new MatchCamera(camera, scene);
    this.models = [];
    this._proj = new THREE.Vector3();

    // Night rain and the man in black. Both are scene-wide, so they are built
    // once and reused by every match (like the stadium itself).
    this.rain = buildRain(this.quality === 'low' ? 900 : 2400);
    this.rain.visible = this.quality !== 'low';
    scene.add(this.rain);
    this.referee = new Referee(scene);
    this.referee.model.root.visible = false;
    this._excite = 0;
    this._clock = 0;
    this._renderScale = 1;

    this.useBloom = this.quality !== 'low';
    if (this.useBloom) {
      try {
        this.postfx = new PostFX(renderer, scene, camera);
      } catch (e) {
        console.warn('PostFX unavailable, falling back', e);
        this.useBloom = false;
      }
    }

    this.ambientRain = null;
    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  /** Rebuild player models for a new match. */
  attachMatch(match) {
    for (const m of this.models) {
      m.root.parent?.remove(m.root);
    }
    this.models = [];

    for (const p of match.players) {
      const club = p.team === 'home' ? match.homeClub : match.awayClub;
      const model = new PlayerModel(p, club, { isUser: p.team === match.userTeam });
      model.team = p.team;
      model.isUserTeam = p.team === match.userTeam;
      this.scene.add(model.root);
      this.models.push(model);
    }
    this.match = match;
    this.ballModel.reset();
    this.matchCamera.startIntro();

    // the officials take the field with the players
    this.referee.model.root.visible = true;
    this.referee.pseudo.x = 0;
    this.referee.pseudo.z = 18;
  }

  /** A substitute's shirt number changed: redraw the decal. */
  refreshPlayer(player) {
    const model = this.models.find((m) => m.player === player);
    model?.refresh();
  }

  /**
   * Project every player to screen space so the HTML label layer can draw
   * crisp nameplates — far sharper than canvas sprites and free to restyle.
   */
  projectLabels(viewW, viewH) {
    const out = [];
    if (!this.match) return out;
    const v = this._proj;
    for (const p of this.match.players) {
      v.set(p.x, p.isKeeper ? 2.35 : 2.3, p.z);
      v.project(this.camera);
      if (v.z > 1) continue; // behind the camera
      const x = (v.x * 0.5 + 0.5) * viewW;
      const y = (-v.y * 0.5 + 0.5) * viewH;
      if (x < -80 || x > viewW + 80 || y < -40 || y > viewH + 40) continue;
      out.push({
        player: p,
        x,
        y,
        dist: this.camera.position.distanceTo(v.set(p.x, 1.5, p.z)),
        selected: this.match.controlled === p,
        userTeam: p.team === this.match.userTeam,
      });
    }
    return out;
  }

  setQuality(q) {
    this.quality = q;
    this.renderer.shadowMap.enabled = q !== 'low';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === 'low' ? 1 : 2));
    if (this.rain) this.rain.visible = q !== 'low';
    this.resize();
  }

  /** Adjust the render resolution scale (0.25..2). Clamps invalid input, no-ops when unchanged. */
  setRenderScale(s) {
    const scale = Number(s);
    const valid = Number.isFinite(scale) ? scale : 1;
    const clamped = clamp(valid, 0.25, 2);
    if (clamped === this._renderScale) return;
    this._renderScale = clamped;
    this.renderer.setPixelRatio(clamped * (window.devicePixelRatio || 1));
    this.resize();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.matchCamera.applyAspect(w / h);
    this.camera.updateProjectionMatrix();
    this.postfx?.setSize(w, h, this.renderer.getPixelRatio());
  }

  /** Convert a simulation event to visual feedback. */
  onEvent(type, data, match) {
    const fx = this.effects;
    switch (type) {
      case 'goal': {
        const side = data.team === 'home' ? 1 : -1;
        const color = new THREE.Color(data.team === 'home' ? match.homeClub.primary : match.awayClub.primary);
        fx.goalBeam(side, color, 3.4);
        fx.burst(data.x, 1.2, data.z, { count: 70, color, speed: 14, size: 2.0, life: 1.4, up: 9 });
        fx.ring(clamp(data.x, -PITCH.halfL, PITCH.halfL), data.z, color, 12, 0.9);
        fx.confettiBurst(data.x * 0.5, data.z * 0.5);
        this.matchCamera.addShake(1.6);
        this.matchCamera.celebrate(3.4, data.scorer || null);
        this.postfx?.flash(0.9);
        this._excite = 1;
        // stagger the net ripple across a couple of frames so it reads as the
        // ball hitting the mesh, not a mesh that was already moving
        this.pendingNet = { side, y: clamp(match.ball.y, 0.2, 2.2), z: match.ball.z };
        break;
      }
      case 'card': {
        this.referee.showCard(data.color);
        break;
      }
      case 'sub': {
        this.refreshPlayer(data.player);
        break;
      }
      case 'penalty':
      case 'freekick': {
        this.matchCamera.addShake(0.10);
        this._excite = Math.max(this._excite, 0.45);
        break;
      }
      case 'header': {
        fx.burst(data.x, 1.8, data.z, { count: 8, color: new THREE.Color(0xdff8ee), speed: 3, size: 0.7, life: 0.3, up: 1 });
        break;
      }
      case 'punch': {
        this.matchCamera.addShake(0.25);
        break;
      }
      case 'foul': {
        this._excite = Math.max(this._excite, 0.35);
        break;
      }
      case 'sentoff': {
        this._excite = Math.max(this._excite, 0.7);
        break;
      }
      case 'offside': {
        this._excite = Math.max(this._excite, 0.25);
        break;
      }
      case 'post':
      case 'crossbar': {
        fx.burst(data.x, 2.2, data.z, { count: 18, color: new THREE.Color(0xffffff), speed: 7, size: 1.1, life: 0.6, up: 3 });
        fx.ring(data.x, data.z, new THREE.Color(0xffffff), 2.4, 0.4);
        this.matchCamera.addShake(0.55);
        this.postfx?.flash(0.18);
        break;
      }
      case 'parry':
      case 'save': {
        const c = new THREE.Color(data.team === 'home' ? match.homeClub.primary : match.awayClub.primary);
        fx.burst(data.x, 1.1, data.z, { count: 14, color: c, speed: 6, size: 1.1, life: 0.5, up: 2 });
        break;
      }
      case 'tackle': {
        fx.burst(data.x, 0.6, data.z, { count: 12, color: new THREE.Color(0xffd166), speed: 5, size: 0.9, life: 0.4, up: 1.5 });
        break;
      }
      case 'wall': {
        if (data) fx.burst(data.x, 0.4, data.z, { count: 5, color: new THREE.Color(0x8fd8ff), speed: 3, size: 0.6, life: 0.3, up: 0.6 });
        break;
      }
      case 'shot': {
        this.matchCamera.addShake(0.18);
        break;
      }
      default:
        break;
    }
  }

  render(dt, match) {
    this._clock += dt;

    // sync models — each one gets the ball so heads turn to follow it
    for (const m of this.models) {
      m.update(dt, match.ball);
      m.setSelected(this.selectRingFor(m));
      m.root.visible = !m.player.sentOff;
    }
    this.ballModel.update(dt, match.ball);

    // the referee jogs the diagonal and brandishes cards
    if (match.state !== 'fulltime') this.referee.update(dt, match);

    // weather + crowd atmosphere
    this.rain.userData.update?.(this._clock);
    let targetExcite = 0.06;
    if (match.state === 'goal') targetExcite = 0.95;
    else if (match.state === 'penalty') targetExcite = 0.8;
    else if (match.state === 'freekick') targetExcite = 0.38;
    else {
      targetExcite =
        clamp(match.ball.speed / 38, 0, 1) * 0.22 +
        (Math.abs(match.ball.x) > PITCH.halfL - 22 ? 0.14 : 0);
    }
    this._excite += (targetExcite - this._excite) * Math.min(1, dt * 2.4);
    const crowdUniforms = this.stadium.crowd?.material?.uniforms;
    if (crowdUniforms?.uExcite) crowdUniforms.uExcite.value = this._excite;

    // Goal net ripple, triggered on the frame after the ball crosses the line so
    // the bulge lands where the ball actually went.
    if (this.stadium?.goals) {
      for (const goal of this.stadium.goals) {
        if (this.pendingNet && goal.userData.side === this.pendingNet.side) {
          goal.userData.hitNet(this.pendingNet.y, this.pendingNet.z);
          this.pendingNet = null;
        }
        goal.userData.updateNet(dt);
      }
    }
    this.effects.update(dt);
    this.matchCamera.update(dt, match);

    // gentle board pulse
    const t = performance.now() * 0.001;
    this.stadium.boards.children.forEach((b, i) => {
      const strip = b.children[1];
      if (strip && strip.material) {
        strip.material.opacity = 0.45 + Math.sin(t * 1.4 + i) * 0.18;
      }
    });

    // drift the volumetric shafts, motes and scoreboard pulse
    const atmosT = this._clock;
    this.stadium.sky?.userData?.update?.(atmosT);
    this.stadium.shafts?.userData?.update?.(atmosT);
    this.stadium.motes?.userData?.update?.(atmosT);
    this.stadium.flags?.userData?.update?.(atmosT);
    if (this.stadium.scoreboard) {
      this.stadium.scoreboard.rotation.y += dt * 0.06;
    }

    if (this.postfx) {
      this.postfx.setSpeed(Math.min(1, (match?.ball?.speed ?? 0) / 38));
    }
    if (this.useBloom && this.postfx) this.postfx.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  selectRingFor(model) {
    return this.match && this.match.controlled === model.player && this.match.state !== 'fulltime';
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}
