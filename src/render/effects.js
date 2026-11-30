import * as THREE from 'three';
import { makeGlowTexture, makeSparkTexture } from './materials.js';
import { rand } from '../game/math.js';

/**
 * Pooled particle system + impact rings for goals, shots, tackles and posts.
 * Everything is additive-blended so it pops against the night pitch.
 */
export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    // --- spark particles ---
    const MAX = 420;
    this.max = MAX;
    const geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(MAX * 3);
    this.colors = new Float32Array(MAX * 3);
    this.sizes = new Float32Array(MAX);
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(this.sizes, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: makeSparkTexture() } },
      vertexShader: /* glsl */ `
        attribute float size;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * (300.0 / -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        varying vec3 vColor;
        void main() {
          vec4 t = texture2D(uTex, gl_PointCoord);
          gl_FragColor = vec4(vColor, 1.0) * t;
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.group.add(this.points);

    this.particles = [];
    for (let i = 0; i < MAX; i++) {
      this.particles.push({ life: 0, maxLife: 1, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, size: 1 });
    }
    this.cursor = 0;

    // --- shockwave rings ---
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.4, 0.55, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: 0x38e8b0,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      m.visible = false;
      this.group.add(m);
      this.rings.push({ mesh: m, life: 0, max: 1, scale: 1 });
    }

    // --- goal beam ---
    // Deliberately short and narrow: a tall cone at the goal line fills the
    // whole screen during the celebration camera swoop.
    this.beams = [];
    for (const s of [-1, 1]) {
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 1.5, 26, 16, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0x38e8b0,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      beam.position.set(s * 52.5, 13, 0);
      this.group.add(beam);
      this.beams.push({ mesh: beam, life: 0, side: s });
    }

    // --- confetti burst ---
    this.confetti = [];
    const confGeo = new THREE.PlaneGeometry(0.22, 0.12);
    for (let i = 0; i < 120; i++) {
      const m = new THREE.Mesh(
        confGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color().setHSL(Math.random(), 0.8, 0.6),
          transparent: true,
          opacity: 1,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      m.visible = false;
      this.group.add(m);
      this.confetti.push({
        mesh: m,
        vx: 0, vy: 0, vz: 0, life: 0, spin: 0, spinAxis: new THREE.Vector3(),
      });
    }
  }

  _spawn(x, y, z, vx, vy, vz, color, size, life) {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = life; p.maxLife = life;
    p.size = size;
    p.r = color.r; p.g = color.g; p.b = color.b;
    return p;
  }

  burst(x, y, z, opts = {}) {
    const {
      count = 24,
      color = new THREE.Color(0x38e8b0),
      speed = 8,
      size = 1.4,
      life = 0.8,
      spread = 1,
      up = 4,
    } = opts;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const el = rand(-0.3, 1) * spread;
      const sp = speed * rand(0.4, 1.2);
      this._spawn(
        x, y, z,
        Math.cos(a) * sp,
        Math.abs(el) * sp + up * rand(0.2, 1),
        Math.sin(a) * sp,
        color,
        size * rand(0.6, 1.5),
        life * rand(0.6, 1.3),
      );
    }
  }

  ring(x, z, color = 0x38e8b0, maxScale = 9, life = 0.7) {
    const r = this.rings.find((r) => r.life <= 0) || this.rings[0];
    r.mesh.position.set(x, 0.06, z);
    r.mesh.material.color.set(color);
    r.mesh.material.opacity = 0.85;
    r.mesh.scale.setScalar(1);
    r.mesh.visible = true;
    r.life = life;
    r.max = life;
    r.scale = maxScale;
  }

  goalBeam(side, color = 0x38e8b0, duration = 3.2) {
    const b = this.beams.find((b) => b.side === side);
    if (!b) return;
    b.mesh.material.color.set(color);
    b.life = duration;
    b.max = duration;
  }

  confettiBurst(x, z) {
    let spawned = 0;
    for (const c of this.confetti) {
      if (spawned >= 90) break;
      if (c.life > 0) continue;
      c.mesh.visible = true;
      c.mesh.position.set(x + (Math.random() - 0.5) * 2, 1 + Math.random() * 3, z + (Math.random() - 0.5) * 2);
      c.vx = (Math.random() - 0.5) * 14;
      c.vy = 8 + Math.random() * 12;
      c.vz = (Math.random() - 0.5) * 14;
      c.life = 3.4;
      c.spin = Math.random() * 6;
      c.spinAxis.set(Math.random(), Math.random(), Math.random()).normalize();
      c.mesh.material.color.setHSL(Math.random(), 0.85, 0.62);
      spawned++;
    }
  }

  update(dt) {
    // particles
    const pos = this.positions;
    const col = this.colors;
    const siz = this.sizes;
    for (let i = 0; i < this.max; i++) {
      const p = this.particles[i];
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= 16 * dt;
        p.vx *= 0.98;
        p.vz *= 0.98;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.y < 0.05) {
          p.y = 0.05;
          p.vy *= -0.35;
        }
        const t = Math.max(0, p.life / p.maxLife);
        pos[i * 3] = p.x;
        pos[i * 3 + 1] = p.y;
        pos[i * 3 + 2] = p.z;
        col[i * 3] = p.r * t;
        col[i * 3 + 1] = p.g * t;
        col[i * 3 + 2] = p.b * t;
        siz[i] = p.size * (0.4 + t * 0.9);
      } else {
        pos[i * 3 + 1] = -999;
        siz[i] = 0;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
    this.points.geometry.attributes.size.needsUpdate = true;

    // rings
    for (const r of this.rings) {
      if (r.life > 0) {
        r.life -= dt;
        const t = 1 - Math.max(0, r.life) / r.max;
        r.mesh.scale.setScalar(1 + t * r.scale);
        r.mesh.material.opacity = (1 - t) * 0.85;
        if (r.life <= 0) r.mesh.visible = false;
      }
    }

    // beams
    for (const b of this.beams) {
      if (b.life > 0) {
        b.life -= dt;
        const t = 1 - Math.max(0, b.life) / b.max;
        const pulse = Math.sin(t * Math.PI);
        b.mesh.material.opacity = pulse * 0.13;
        b.mesh.scale.set(1 + pulse * 0.22, 1, 1 + pulse * 0.22);
        b.mesh.rotation.y += dt * 0.4;
        if (b.life <= 0) b.mesh.material.opacity = 0;
      }
    }

    // confetti
    for (const c of this.confetti) {
      if (c.life <= 0) continue;
      c.life -= dt;
      c.vy -= 14 * dt;
      c.vx *= 0.985;
      c.vz *= 0.985;
      c.mesh.position.x += c.vx * dt;
      c.mesh.position.y += c.vy * dt;
      c.mesh.position.z += c.vz * dt;
      c.mesh.rotation.x += c.spin * dt;
      c.mesh.rotation.y += c.spin * 0.7 * dt;
      if (c.mesh.position.y < 0.1) {
        c.mesh.position.y = 0.1;
        c.vy = 0;
        c.vx *= 0.9;
        c.vz *= 0.9;
      }
      c.mesh.material.opacity = Math.min(1, c.life / 1.2);
      if (c.life <= 0) c.mesh.visible = false;
    }
  }
}
