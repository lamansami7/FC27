import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Cinematic finishing pass.
 *
 * Adds, on top of bloom:
 *  - vignette (pulls the eye to the centre of the pitch)
 *  - subtle chromatic aberration at the edges (lens realism)
 *  - film grain (kills banding in the dark sky, adds texture)
 *  - speed-driven radial blur toward the frame edges
 *
 * Everything is one cheap full-screen pass rather than a chain.
 */
const CinematicShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.28 },
    uGrain: { value: 0.011 },
    uAberration: { value: 0.0006 },
    uSpeed: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uFlash: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uAberration;
    uniform float uSpeed;
    uniform float uFlash;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centre = uv - 0.5;
      float r2 = dot(centre, centre);
      float r = sqrt(r2);

      // radial speed blur: sample a few taps outward from the centre
      vec3 col;
      if (uSpeed > 0.01) {
        vec3 acc = vec3(0.0);
        float total = 0.0;
        for (int i = 0; i < 5; i++) {
          float t = float(i) / 4.0;
          float scale = 1.0 + t * uSpeed * 0.055 * smoothstep(0.05, 0.5, r);
          vec2 suv = 0.5 + centre * scale;
          float w = 1.0 - t * 0.55;
          acc += texture2D(tDiffuse, suv).rgb * w;
          total += w;
        }
        col = acc / total;
      } else {
        col = texture2D(tDiffuse, uv).rgb;
      }

      // chromatic aberration, strongest at the edges
      if (uAberration > 0.0) {
        float amt = uAberration * smoothstep(0.0, 0.75, r) * 3.0;
        col.r = texture2D(tDiffuse, uv + centre * amt).r;
        col.b = texture2D(tDiffuse, uv - centre * amt).b;
      }

      // vignette
      float vig = smoothstep(0.95, 0.18, r);
      col *= mix(1.0, vig, uVignette);

      // film grain, animated so it shimmers rather than sitting still
      float grain = hash(uv * uResolution + uTime * 61.7) - 0.5;
      col += grain * uGrain;

      // Goal flash: a short, subtle ping. This used to add a flat 0.35 lift to
      // every pixel, which greyed out the entire frame for a second because it
      // lifts the blacks as much as the highlights. Keep it low and let the
      // bloom pulse (see render()) carry the punch.
      col += vec3(uFlash) * 0.05;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostFX {
  constructor(renderer, scene, camera, opts = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      // MSAA on the HDR buffer: 2 samples by default, callers on tight
      // budgets can pass { samples: 0 } to skip it entirely.
      samples: opts.samples ?? 2,
    });

    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      0.3, // strength
      0.55, // radius
      0.88, // threshold — only genuinely bright things glow
    );
    this.composer.addPass(this.bloom);

    this.cinematic = new ShaderPass(CinematicShader);
    this.cinematic.uniforms.uResolution.value.set(size.x, size.y);
    this.composer.addPass(this.cinematic);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this._time = 0;
    this._flash = 0;
    this._speed = 0;
    this._baseBloom = this.bloom.strength;
  }

  setSize(w, h, dpr) {
    // The composer works in CSS pixels × pixel ratio; the bloom pass needs the
    // actual buffer size or its mip chain is built at the wrong resolution.
    const ratio = dpr || 1;
    const bw = Math.max(1, Math.round(w * ratio));
    const bh = Math.max(1, Math.round(h * ratio));
    this.composer.setPixelRatio?.(ratio);
    this.composer.setSize(w, h);
    this.bloom.setSize(bw, bh);
    this.cinematic.uniforms.uResolution.value.set(bw, bh);
  }

  /**
   * Release every GPU resource this instance holds (render targets, bloom mip
   * chain, passes). Called whenever quality drops bloom — dropping the
   * reference without this leaks the whole HalfFloat target chain.
   */
  dispose() {
    try {
      this.bloom?.dispose?.();
      this.composer?.dispose?.();
    } catch (e) {
      console.warn('PostFX dispose failed', e);
    }
    this.composer = null;
    this.bloom = null;
    this.renderPass = null;
    this.cinematic = null;
    this.output = null;
  }

  /** 0..1, drives the radial blur. Pass the ball speed. */
  setSpeed(normalised) {
    this._speed = Math.max(0, Math.min(1, normalised));
  }

  /** Bright flash, used on goals. Pulses the bloom rather than washing the frame. */
  flash(amount = 1) {
    this._flash = Math.min(1, this._flash + amount);
  }

  render(dt) {
    this._time += dt;
    const u = this.cinematic.uniforms;
    u.uTime.value = this._time;
    u.uSpeed.value += (this._speed - u.uSpeed.value) * Math.min(1, dt * 8);
    // fast decay: a flash should read as a hit, not a fade
    this._flash *= Math.exp(-11 * dt);
    u.uFlash.value = this._flash;
    this.bloom.strength = this._baseBloom + this._flash * 0.55;
    this.composer.render(dt);
  }

  get enabled() {
    return this._enabled !== false;
  }

  setEnabled(v) {
    this._enabled = v;
  }
}
