import * as THREE from 'three';
import { makeBallTexture } from './materials.js';

/** Shared geometry, built once and reused by all 14 players. */
const GEO = {};
const g = (key, make) => (GEO[key] ||= make());

const SKIN = [0xf2c9a0, 0xd9a273, 0xb87a4e, 0x94603a, 0x6f4630, 0xf7d9b8, 0x7d4f33];
const HAIR = [0x14141a, 0x2b1d14, 0x5a3a1d, 0x0b0b0e, 0x8a6a3a, 0x3b2a20];

/** Build a stylised but genuinely articulated footballer. */
export class PlayerModel {
  constructor(player, club, opts = {}) {
    this.player = player;
    this.club = club;
    this.isKeeper = player.isKeeper;

    const isGK = this.isKeeper;
    const primary = new THREE.Color(isGK ? 0x2a3350 : club.primary);
    const secondary = new THREE.Color(isGK ? 0x1b2136 : club.secondary);
    const accent = new THREE.Color(isGK ? 0x38e8b0 : (club.accent || club.secondary));
    const skinColor = SKIN[player.id % SKIN.length];

    const matSkin = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.74, metalness: 0 });
    const matShirt = new THREE.MeshStandardMaterial({ color: primary, roughness: 0.56, metalness: 0 });
    const matShorts = new THREE.MeshStandardMaterial({ color: secondary, roughness: 0.66, metalness: 0 });
    const matSock = new THREE.MeshStandardMaterial({ color: primary, roughness: 0.7, metalness: 0 });
    const matAccent = new THREE.MeshStandardMaterial({
      color: accent,
      roughness: 0.45,
      metalness: 0,
      emissive: accent.clone().multiplyScalar(0.12),
    });
    const matBoot = new THREE.MeshStandardMaterial({ color: 0x0a0c12, roughness: 0.4, metalness: 0.15 });
    const matHair = new THREE.MeshStandardMaterial({
      color: HAIR[(player.id >> 1) % HAIR.length],
      roughness: 0.92,
      metalness: 0,
    });
    this.mats = { matShirt, matShorts, matSkin, matAccent };

    // ------------------------------------------------------- skeleton root
    const root = new THREE.Group();
    this.root = root;

    // hips: everything above the legs hangs off this so we can lean and bob
    const hips = new THREE.Group();
    hips.position.y = 0.92;
    root.add(hips);
    this.hips = hips;

    // torso
    const torso = new THREE.Group();
    hips.add(torso);
    this.torso = torso;

    const chest = new THREE.Mesh(
      g('chest', () => new THREE.CylinderGeometry(0.245, 0.28, 0.5, 10, 1)),
      matShirt,
    );
    chest.position.y = 0.25;
    chest.castShadow = true;
    torso.add(chest);

    const shoulders = new THREE.Mesh(
      g('shoulders', () => new THREE.SphereGeometry(0.255, 10, 8)),
      matShirt,
    );
    shoulders.position.y = 0.5;
    shoulders.scale.set(1, 0.55, 0.85);
    shoulders.castShadow = true;
    torso.add(shoulders);

    // kit pattern overlays
    if (!isGK) {
      this._addKitPattern(torso, club.pattern, matShirt, new THREE.MeshStandardMaterial({
        color: secondary, roughness: 0.6, metalness: 0,
      }), accent);
    }

    // collar
    const collar = new THREE.Mesh(
      g('collar', () => new THREE.TorusGeometry(0.105, 0.024, 5, 12)),
      matAccent,
    );
    collar.position.y = 0.5;
    collar.rotation.x = Math.PI / 2;
    torso.add(collar);

    // neck + head
    const neck = new THREE.Mesh(g('neck', () => new THREE.CylinderGeometry(0.06, 0.07, 0.1, 6)), matSkin);
    neck.position.y = 0.56;
    torso.add(neck);

    const head = new THREE.Group();
    head.position.y = 0.7;
    torso.add(head);
    this.head = head;

    const skull = new THREE.Mesh(g('skull', () => new THREE.SphereGeometry(0.15, 14, 12)), matSkin);
    skull.castShadow = true;
    head.add(skull);

    const hairMesh = new THREE.Mesh(
      g('hair', () => new THREE.SphereGeometry(0.157, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6)),
      matHair,
    );
    hairMesh.position.y = 0.012;
    head.add(hairMesh);

    // ---------------------------------------------------------------- arms
    this.arms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.26, 0.46, 0);
      torso.add(shoulder);

      const upper = new THREE.Mesh(
        g('upperArm', () => new THREE.CapsuleGeometry(0.062, 0.19, 3, 6)),
        matSkin,
      );
      upper.position.y = -0.13;
      upper.castShadow = true;
      shoulder.add(upper);

      const sleeve = new THREE.Mesh(
        g('sleeve', () => new THREE.CylinderGeometry(0.082, 0.072, 0.12, 8)),
        matShirt,
      );
      sleeve.position.y = -0.04;
      shoulder.add(sleeve);

      const elbow = new THREE.Group();
      elbow.position.y = -0.26;
      shoulder.add(elbow);

      const fore = new THREE.Mesh(
        g('foreArm', () => new THREE.CapsuleGeometry(0.052, 0.17, 3, 6)),
        matSkin,
      );
      fore.position.y = -0.11;
      fore.castShadow = true;
      elbow.add(fore);

      const hand = new THREE.Mesh(
        g('hand', () => new THREE.SphereGeometry(0.055, 8, 6)),
        isGK ? matAccent : matSkin,
      );
      hand.position.y = -0.23;
      elbow.add(hand);

      this.arms.push({ side, shoulder, elbow, hand });
    }

    // ---------------------------------------------------------------- legs
    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.105, 0.9, 0);
      root.add(hip);

      const thigh = new THREE.Mesh(
        g('thigh', () => new THREE.CapsuleGeometry(0.082, 0.2, 3, 7)),
        matShorts,
      );
      thigh.position.y = -0.14;
      thigh.castShadow = true;
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.y = -0.3;
      hip.add(knee);

      const shin = new THREE.Mesh(
        g('shin', () => new THREE.CapsuleGeometry(0.062, 0.22, 3, 7)),
        matSkin,
      );
      shin.position.y = -0.15;
      shin.castShadow = true;
      knee.add(shin);

      const sock = new THREE.Mesh(
        g('sock', () => new THREE.CylinderGeometry(0.066, 0.06, 0.14, 8)),
        matSock,
      );
      sock.position.y = -0.25;
      knee.add(sock);

      const ankle = new THREE.Group();
      ankle.position.y = -0.33;
      knee.add(ankle);

      const boot = new THREE.Mesh(
        g('boot', () => new THREE.BoxGeometry(0.105, 0.06, 0.22)),
        matBoot,
      );
      boot.position.set(0, -0.02, 0.045);
      boot.castShadow = true;
      ankle.add(boot);

      this.legs.push({ side, hip, knee, ankle, thigh, shin });
    }

    // ------------------------------------------------------- selection ring
    this.ring = new THREE.Mesh(
      g('ring', () => new THREE.RingGeometry(0.44, 0.56, 32).rotateX(-Math.PI / 2)),
      new THREE.MeshBasicMaterial({
        color: 0x38e8b0,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.ring.position.y = 0.03;
    this.ring.visible = false;
    root.add(this.ring);

    // soft contact shadow
    this.blob = new THREE.Mesh(
      g('blob', () => new THREE.CircleGeometry(0.46, 16).rotateX(-Math.PI / 2)),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      }),
    );
    this.blob.position.y = 0.022;
    root.add(this.blob);

    // sprint streak
    this.streak = new THREE.Mesh(
      g('streak', () => new THREE.PlaneGeometry(0.5, 1.5).rotateX(-Math.PI / 2)),
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.streak.position.y = 0.028;
    root.add(this.streak);

    this.t = Math.random() * 8;
    this._lean = 0;
    this._wasSpeed = 0;
  }

  /** Kit patterns: sash, stripes, hoops, pinstripes. */
  _addKitPattern(torso, pattern, baseMat, altMat, accent) {
    if (!pattern || pattern === 'plain') return;
    if (pattern === 'stripes') {
      for (const z of [-0.13, 0.13]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.5, 0.062), altMat);
        band.position.set(0, 0.25, z);
        torso.add(band);
      }
      for (const x of [-0.16, 0.16]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.055), altMat);
        band.position.set(x, 0.25, 0);
        torso.add(band);
      }
    } else if (pattern === 'hoops') {
      for (const y of [0.08, 0.26, 0.44]) {
        const hoop = new THREE.Mesh(
          new THREE.CylinderGeometry(0.252, 0.265, 0.062, 10, 1, true),
          altMat,
        );
        hoop.position.y = y;
        torso.add(hoop);
      }
    } else if (pattern === 'sash') {
      const sash = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.56, 0.3), altMat);
      sash.position.set(0, 0.25, 0);
      sash.rotation.z = 0.72;
      sash.rotation.x = 0.12;
      torso.add(sash);
    } else if (pattern === 'pinstripes') {
      for (const x of [-0.16, -0.055, 0.055, 0.16]) {
        const pin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.5, 0.055), altMat);
        pin.position.set(x, 0.25, 0.18);
        torso.add(pin);
      }
    }
    // subtle accent trim on the shoulders
    for (const side of [-1, 1]) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.05), accent);
      trim.position.set(side * 0.17, 0.47, 0);
      torso.add(trim);
    }
  }

  setSelected(on) {
    this.ring.visible = on;
  }

  /** Full skeletal animation drive. */
  update(dt) {
    const p = this.player;
    this.t += dt;

    const speed = p.speed;
    const run = Math.min(1, speed / 7.2);
    const sprint = p.sprinting ? 1 : 0;
    const phase = p.animPhase;

    this.root.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.facing;

    // --- lean into the run, bob with the stride ---
    const targetLean = run * (0.14 + sprint * 0.1);
    this._lean += (targetLean - this._lean) * Math.min(1, dt * 8);
    this.torso.rotation.x = this._lean * 0.85;
    this.torso.rotation.z = -Math.sin(phase) * 0.05 * run;

    const bob = Math.abs(Math.sin(phase)) * 0.055 * run;
    this.hips.position.y = 0.92 + bob - (p.diveAnim > 0 ? 0.3 * p.diveAnim : 0);
    this.hips.rotation.y = Math.sin(phase) * 0.09 * run;

    // --- legs: hip swing with knee flexion on the back-swing ---
    const swing = Math.sin(phase) * (0.55 + sprint * 0.42) * run;
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i];
      const s = i === 0 ? swing : -swing;
      leg.hip.rotation.x = s;
      // knee bends when the leg is coming forward
      leg.knee.rotation.x = Math.max(0, -s * 1.35 + run * 0.22);
      leg.ankle.rotation.x = -leg.knee.rotation.x * 0.45;
    }

    // --- arms counter-swing, elbows bent ---
    for (let i = 0; i < 2; i++) {
      const arm = this.arms[i];
      const s = i === 0 ? -swing : swing;
      arm.shoulder.rotation.x = -s * 0.85;
      arm.shoulder.rotation.z = arm.side * (0.14 + run * 0.16);
      arm.elbow.rotation.x = -0.35 - run * 0.5 - Math.max(0, s) * 0.3;
    }

    // --- kicking: the striking leg snaps through the ball ---
    if (p.kickAnim > 0) {
      const k = p.kickAnim;
      const snap = Math.sin(k * Math.PI);
      const leg = this.legs[0];
      leg.hip.rotation.x = -1.35 * snap;
      leg.knee.rotation.x = 0.95 * snap;
      this.torso.rotation.x = -0.24 * snap;
      this.arms[1].shoulder.rotation.x = -1.5 * snap;
      this.arms[0].shoulder.rotation.x = 0.8 * snap;
    }

    // --- slide tackle ---
    if (p.tackleAnim > 0) {
      const k = Math.sin(p.tackleAnim * Math.PI);
      this.root.rotation.x = -0.7 * k;
      this.hips.position.y -= 0.42 * k;
      this.legs[0].hip.rotation.x = -1.5 * k;
      this.legs[1].hip.rotation.x = 0.5 * k;
    }

    // --- keeper dive ---
    if (p.diveAnim > 0) {
      const k = Math.sin((1 - p.diveAnim) * Math.PI);
      const dir = p.diveDir || 1;
      this.root.rotation.z = dir * 1.15 * k;
      this.hips.position.y -= 0.34 * k;
      this.arms.forEach((a) => {
        a.shoulder.rotation.z = a.side * (0.2 + 2.0 * k);
        a.shoulder.rotation.x = -1.1 * k;
        a.elbow.rotation.x = -0.15;
      });
    }

    // --- celebration: arms up, small hop ---
    if (p.celebrate > 0) {
      const k = clamp01(p.celebrate);
      const rise = 1 - Math.pow(1 - k, 2);
      this.arms.forEach((a) => {
        a.shoulder.rotation.x = -2.2 * rise;
        a.shoulder.rotation.z = a.side * (0.1 + 0.42 * rise);
        a.elbow.rotation.x = -0.25;
      });
      this.hips.position.y += Math.abs(Math.sin(this.t * 8)) * 0.07 * rise;
      // look up at the crowd
      this.head.rotation.x = -0.35 * rise;
    } else {
      this.head.rotation.x = 0;
    }

    // --- hit flash ---
    this.mats.matShirt.emissive.setRGB(0, 0, 0);
    if (p.flash > 0) {
      this.mats.matShirt.emissive.setRGB(0.55 * p.flash, 0.12 * p.flash, 0.18 * p.flash);
    }

    // --- selection ring pulse + sprint streak ---
    const pulse = 0.9 + Math.sin(this.t * 5) * 0.08;
    this.ring.scale.setScalar(pulse);
    this.ring.position.y = 0.032;

    const streakAmt = clamp01((speed - 6.2) / 3.2);
    this.streak.material.opacity = streakAmt * 0.22;
    this.streak.scale.set(1, 1 + streakAmt * 0.6, 1);
    this.streak.position.z = -0.5;

    this.blob.material.opacity = 0.3 - (p.diveAnim > 0 ? 0.12 : 0);
  }
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The ball: rolling sphere, subtle ground glow, motion trail. */
export class BallModel {
  constructor(scene) {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 24, 18),
      new THREE.MeshStandardMaterial({
        map: makeBallTexture(),
        roughness: 0.36,
        metalness: 0.05,
      }),
    );
    this.mesh.castShadow = true;
    scene.add(this.mesh);

    this.glow = new THREE.Mesh(
      new THREE.CircleGeometry(0.3, 18).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xdff8ee,
        transparent: true,
        opacity: 0.05,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.glow.position.y = 0.018;
    scene.add(this.glow);

    const N = 28;
    this.trailN = N;
    this.trailPos = new Float32Array(N * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    geo.setDrawRange(0, 0);
    this.trail = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({
        color: 0xa8f7dd,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.trail.frustumCulled = false;
    scene.add(this.trail);
    this.points = [];
    this._axis = new THREE.Vector3();
  }

  update(dt, ball) {
    this.mesh.position.set(ball.x, ball.y, ball.z);

    // roll: rotate about the axis perpendicular to travel
    const v = Math.hypot(ball.vx, ball.vz);
    if (v > 0.02) {
      this._axis.set(ball.vz, 0, -ball.vx).normalize();
      this.mesh.rotateOnWorldAxis(this._axis, (v * dt) / 0.145);
    }

    this.glow.position.set(ball.x, 0.018, ball.z);
    const heightFade = Math.max(0, 1 - ball.y / 7);
    this.glow.material.opacity = 0.03 + heightFade * 0.045;
    this.glow.scale.setScalar(1 + Math.min(v / 38, 1) * 0.55);

    // trail
    if (v > 13 || Math.abs(ball.vy) > 8) {
      this.points.unshift(new THREE.Vector3(ball.x, ball.y, ball.z));
      if (this.points.length > this.trailN) this.points.pop();
    } else if (this.points.length) {
      this.points.pop();
    }
    const n = this.points.length;
    for (let i = 0; i < n; i++) {
      this.trailPos[i * 3] = this.points[i].x;
      this.trailPos[i * 3 + 1] = this.points[i].y;
      this.trailPos[i * 3 + 2] = this.points[i].z;
    }
    this.trail.geometry.setDrawRange(0, n);
    this.trail.geometry.attributes.position.needsUpdate = true;
    this.trail.material.opacity = Math.min(0.5, v / 70);
  }

  reset() {
    this.points.length = 0;
    this.trail.geometry.setDrawRange(0, 0);
  }
}
