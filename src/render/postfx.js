import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Post-processing chain: render -> bloom -> tonemap/output.
 * Bloom is what gives the neon boards and floodlights their glow.
 */
export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: 2,
    });

    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      0.3, // strength
      0.7, // radius
      0.9, // threshold — only genuinely bright things glow
    );
    this.composer.addPass(this.bloom);

    this.output = new OutputPass();
    this.composer.addPass(this.output);
  }

  setSize(w, h, dpr) {
    this.composer.setSize(w, h);
    this.composer.setPixelRatio?.(dpr);
    this.bloom.setSize(w, h);
  }

  render(dt) {
    this.composer.render(dt);
  }

  get enabled() {
    return this._enabled !== false;
  }

  setEnabled(v) {
    this._enabled = v;
  }
}
