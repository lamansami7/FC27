import * as THREE from 'three';
import { buildStadium } from './stadium.js';
import { BallModel, PlayerModel, makeNameSprite } from './players.js';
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
    scene.fog = new THREE.Fog(0x060b16, 120, 320);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.4, 700);
    camera.position.set(0, 26, 48);
    this.camera = camera;

    this.stadium = buildStadium(scene, renderer);
    this.effects = new Effects(scene);
    this.ballModel = new BallModel(scene);
    this.matchCamera = new MatchCamera(camera, scene);
    this.models = [];

    this.useBloom = this.quality !== 'low';
    if (this.useBloom) {
      try {
        this.postfx = new PostFX(renderer, scene, camera); console.log('POSTFX OK');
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
      m.nameSprite?.parent?.remove(m.nameSprite);
    }
    this.models = [];

    for (const p of match.players) {
      const club = p.team === 'home' ? match.homeClub : match.awayClub;
      const model = new PlayerModel(p, club, { isUser: p.team === match.userTeam });
      this.scene.add(model.root);
      const color = `#${new THREE.Color(club.primary).getHexString()}`;
      const sprite = makeNameSprite(p.name, color);
      // only show names for nearby / relevant players
      sprite.material.opacity = p.team === match.userTeam ? 0.95 : 0.55;
      model.root.add(sprite);
      model.nameSprite = sprite;
      model.team = p.team;
      this.models.push(model);
    }
    this.match = match;
    this.ballModel.reset();
    this.matchCamera.startIntro();
  }

  /** Scale the drawing buffer down when frames are expensive. */
  setRenderScale(scale) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr * scale);
    this.resize();
  }

  setQuality(q) {
    this.quality = q;
    this.renderer.shadowMap.enabled = q !== 'low';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === 'low' ? 1 : 2));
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
        this.matchCamera.celebrate(3.4);
        break;
      }
      case 'post':
      case 'crossbar': {
        fx.burst(data.x, 2.2, data.z, { count: 18, color: new THREE.Color(0xffffff), speed: 7, size: 1.1, life: 0.6, up: 3 });
        this.matchCamera.addShake(0.55);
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
    // sync models
    for (const m of this.models) {
      m.update(dt);
      // name sprites fade with distance for readability
      if (m.nameSprite) {
        const isUserTeam = m.team === match.userTeam;
        const d = this.camera.position.distanceTo(m.root.position);
        const base = isUserTeam ? 0.9 : 0.42;
        const fade = clamp(1 - (d - 40) / 70, 0.25, 1);
        m.nameSprite.material.opacity = base * fade;
        m.nameSprite.visible = d < 105;
      }
      m.setSelected(this.selectRingFor(m));
    }
    this.ballModel.update(dt, match.ball);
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
