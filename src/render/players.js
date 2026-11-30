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

    // Torso: a lathed profile so the body tapers from broad shoulders to a
    // narrow waist and flares slightly at the hips, like an athlete. A plain
    // cylinder reads as a cardboard box at close camera range.
    const bodyProfile = [
      [0.155, 0.0],   // waist bottom
      [0.175, 0.06],
      [0.19, 0.16],
      [0.215, 0.30],
      [0.235, 0.42],  // chest
      [0.245, 0.50],  // shoulders
      [0.225, 0.545], // trapezius slope
      [0.15, 0.575],
      [0.11, 0.585],
    ];
    const chest = new THREE.Mesh(
      g('chestLathe', () => {
        const pts = bodyProfile.map(([r, y]) => new THREE.Vector2(r, y));
        return new THREE.LatheGeometry(pts, 16);
      }),
      matShirt,
    );
    chest.castShadow = true;
    chest.receiveShadow = true;
    torso.add(chest);

    // Slight front/back flattening so the chest is not a perfect cylinder.
    chest.scale.set(1.06, 1, 0.82);

    // Deltoid caps: small spheres at each shoulder joint make the silhouette
    // read as a person rather than a tube with arms poking out.
    for (const side of [-1, 1]) {
      const delt = new THREE.Mesh(
        g('deltoid', () => new THREE.SphereGeometry(0.093, 10, 8)),
        matShirt,
      );
      delt.position.set(side * 0.205, 0.455, 0);
      delt.scale.set(1.05, 1.15, 1.05);
      delt.castShadow = true;
      torso.add(delt);
    }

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

    const skull = new THREE.Mesh(
      g('skull', () => {
        const geo = new THREE.SphereGeometry(0.145, 16, 14);
        geo.scale(0.94, 1.06, 0.96);
        return geo;
      }),
      matSkin,
    );
    skull.castShadow = true;
    head.add(skull);

    // eyes: two small dark discs. At gameplay distance they read as a face and
    // stop the head looking like a mannequin.
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.4 });
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(
        g('eye', () => new THREE.SphereGeometry(0.017, 6, 5)),
        eyeMat,
      );
      eye.position.set(side * 0.048, 0.012, 0.132);
      eye.scale.set(1, 1.15, 0.6);
      head.add(eye);
    }
    const nose = new THREE.Mesh(
      g('nose', () => new THREE.ConeGeometry(0.018, 0.042, 6)),
      matSkin,
    );
    nose.position.set(0, -0.022, 0.138);
    nose.rotation.x = Math.PI / 2;
    head.add(nose);

    const hairMesh = new THREE.Mesh(
      g('hair', () => {
        const geo = new THREE.SphereGeometry(0.152, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
        geo.scale(0.96, 1.02, 0.98);
        return geo;
      }),
      matHair,
    );
    hairMesh.position.y = 0.008;
    hairMesh.castShadow = true;
    head.add(hairMesh);

    // ---------------------------------------------------------------- arms
    this.arms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.26, 0.46, 0);
      torso.add(shoulder);

      const upper = new THREE.Mesh(
        g('upperArm', () => new THREE.CapsuleGeometry(0.055, 0.19, 3, 8)),
        matSkin,
      );
      upper.position.y = -0.14;
      upper.castShadow = true;
      shoulder.add(upper);

      // shirt sleeve caps the shoulder
      const sleeve = new THREE.Mesh(
        g('sleeve', () => new THREE.CylinderGeometry(0.09, 0.068, 0.15, 10)),
        matShirt,
      );
      sleeve.position.y = -0.055;
      sleeve.castShadow = true;
      shoulder.add(sleeve);

      const elbow = new THREE.Group();
      elbow.position.y = -0.26;
      shoulder.add(elbow);

      const fore = new THREE.Mesh(
        g('foreArm', () => new THREE.CapsuleGeometry(0.044, 0.18, 3, 8)),
        matSkin,
      );
      fore.position.y = -0.12;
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

    // Pelvis / shorts: a tapered block that ties the legs to the torso.
    const pelvis = new THREE.Mesh(
      g('pelvis', () => new THREE.CylinderGeometry(0.19, 0.165, 0.26, 12, 1)),
      matShorts,
    );
    pelvis.position.y = 0.83;
    pelvis.scale.set(1.08, 1, 0.86);
    pelvis.castShadow = true;
    root.add(pelvis);

    // ---------------------------------------------------------------- legs
    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.105, 0.9, 0);
      root.add(hip);

      // upper thigh in shorts fabric, then bare lower thigh
      const thigh = new THREE.Mesh(
        g('thigh', () => new THREE.CapsuleGeometry(0.098, 0.2, 4, 9)),
        matShorts,
      );
      thigh.position.y = -0.13;
      thigh.castShadow = true;
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.y = -0.3;
      hip.add(knee);

      // calf: widest just below the knee, tapering to a narrow ankle
      const CALF = [
        [0.044, 0.0], [0.052, 0.06], [0.062, 0.13],
        [0.072, 0.21], [0.068, 0.27], [0.058, 0.31],
      ];
      const shin = new THREE.Mesh(
        g('shin', () => new THREE.LatheGeometry(CALF.map(([r, y]) => new THREE.Vector2(r, y)), 12)),
        matSkin,
      );
      shin.position.y = -0.31;
      shin.castShadow = true;
      knee.add(shin);

      // sock: the same calf silhouette inflated slightly, so it wraps the leg
      // rather than intersecting it
      const sock = new THREE.Mesh(
        g('sock', () => {
          const pts = [
            [0.047, 0.0], [0.058, 0.07], [0.067, 0.14], [0.074, 0.19],
          ].map(([r, y]) => new THREE.Vector2(r + 0.006, y));
          return new THREE.LatheGeometry(pts, 12);
        }),
        matSock,
      );
      sock.position.y = -0.31;
      sock.castShadow = true;
      knee.add(sock);

      const ankle = new THREE.Group();
      ankle.position.y = -0.33;
      knee.add(ankle);

      // boot: a rounded sole with a raised heel, angled toe box
      const boot = new THREE.Group();
      const sole = new THREE.Mesh(
        g('bootSole', () => new THREE.BoxGeometry(0.098, 0.028, 0.235)),
        matBoot,
      );
      sole.position.set(0, -0.038, 0.05);
      sole.castShadow = true;
      boot.add(sole);

      const upper = new THREE.Mesh(
        g('bootUpper', () => {
          const geo = new THREE.CapsuleGeometry(0.05, 0.09, 3, 8);
          geo.rotateX(Math.PI / 2);
          geo.scale(1, 0.72, 1);
          return geo;
        }),
        matBoot,
      );
      upper.position.set(0, -0.012, 0.03);
      upper.castShadow = true;
      boot.add(upper);

      boot.position.set(0, -0.01, 0.02);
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
  /**
   * Kit patterns drawn as thin shells that follow the torso profile.
   *
   * Earlier versions used boxes pushed into the chest, which worked on a
   * cylinder but poked straight through the lathed body and read as a dark
   * triangle floating on the shirt. Every pattern here is built from the same
   * profile as the torso, inflated by a couple of millimetres, so it sits on
   * the surface no matter how the body curves.
   */
  _addKitPattern(torso, pattern, baseMat, altMat, accent) {
    if (!pattern || pattern === 'plain') return;

    // same profile as the chest lathe, so overlays can be inflated off it
    const PROFILE = [
      [0.155, 0.0], [0.175, 0.06], [0.19, 0.16], [0.215, 0.30],
      [0.235, 0.42], [0.245, 0.50], [0.225, 0.545], [0.15, 0.575],
    ];
    const radiusAt = (y) => {
      if (y <= PROFILE[0][1]) return PROFILE[0][0];
      for (let i = 1; i < PROFILE.length; i++) {
        const [r1, y1] = PROFILE[i];
        const [r0, y0] = PROFILE[i - 1];
        if (y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
      }
      return PROFILE[PROFILE.length - 1][0];
    };
    const sample = (y0, y1, pad = 0.006) => {
      const steps = Math.max(2, Math.ceil((y1 - y0) / 0.05));
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const y = y0 + ((y1 - y0) * i) / steps;
        pts.push(new THREE.Vector2(radiusAt(y) + pad, y));
      }
      return pts;
    };

    // a band wrapping the whole torso between two heights
    const hoop = (y0, y1) => new THREE.Mesh(
      new THREE.LatheGeometry(sample(y0, y1), 16),
      altMat,
    );
    // a vertical stripe: a narrow wedge of the same shell
    const wedge = (phiStart, phiLen) => new THREE.Mesh(
      new THREE.LatheGeometry(sample(0.02, 0.56), 16, phiStart, phiLen),
      altMat,
    );

    if (pattern === 'stripes') {
      for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        torso.add(wedge(a - 0.16, 0.32));
      }
    } else if (pattern === 'hoops') {
      for (const [y0, y1] of [[0.05, 0.12], [0.21, 0.28], [0.37, 0.44]]) {
        torso.add(hoop(y0, y1));
      }
    } else if (pattern === 'sash') {
      // A single ring tilted across the chest is a continuous diagonal band;
      // building it from stacked arcs leaves a visible staircase.
      const sash = new THREE.Mesh(
        new THREE.TorusGeometry(0.225, 0.042, 6, 24),
        altMat,
      );
      sash.position.y = 0.27;
      sash.rotation.set(Math.PI / 2 - 0.62, 0, 0.16);
      sash.scale.set(1.06, 1.06, 0.82);
      torso.add(sash);
    } else if (pattern === 'pinstripes') {
      for (let i = 0; i < 8; i++) {
        torso.add(wedge((i / 8) * Math.PI * 2 - 0.035, 0.07));
      }
    }

    // accent trim across the shoulders
    for (const side of [-1, 1]) {
      const trim = new THREE.Mesh(
        new THREE.LatheGeometry(sample(0.47, 0.5, 0.008), 8, side > 0 ? 0 : Math.PI, Math.PI),
        accent,
      );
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

    // Trail: a camera-facing ribbon rather than a 1px line, so the ball reads as
    // something moving fast through space instead of a dot with a thin thread.
    const N = 30;
    this.trailN = N;
    this.trailPos = new Float32Array(N * 2 * 3);
    this.trailAlpha = new Float32Array(N * 2);
    const colors = new Float32Array(N * 2 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.trailAlpha, 1));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const idx = [];
    for (let i = 0; i < N - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    this.trail = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.trail.frustumCulled = false;
    scene.add(this.trail);
    this.points = [];
    this._axis = new THREE.Vector3();
    this._side = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._toCam = new THREE.Vector3();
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
    const colAttr = this.trail.geometry.attributes.color;
    const camPos = this._camPos || (this._camPos = new THREE.Vector3());
    if (this.camera) camPos.copy(this.camera.position);
    else camPos.set(0, 20, 0);

    for (let i = 0; i < n; i++) {
      const p = this.points[i];
      const q = this.points[Math.min(i + 1, n - 1)];
      const pr = this.points[Math.max(i - 1, 0)];

      // tangent along the trail, and the view direction to this point
      this._dir.set(q.x - pr.x, q.y - pr.y, q.z - pr.z);
      if (this._dir.lengthSq() < 1e-8) this._dir.set(0, 0, 1);
      this._dir.normalize();
      this._toCam.set(camPos.x - p.x, camPos.y - p.y, camPos.z - p.z).normalize();
      // ribbon width axis = tangent x view, so the strip always faces the camera
      this._side.crossVectors(this._dir, this._toCam).normalize();

      // taper: fat at the ball, thin at the tail
      const f = 1 - i / Math.max(1, n - 1);
      const w = 0.02 + f * 0.11 * Math.min(1, v / 22);
      const a = i * 2;
      this.trailPos[a * 3] = p.x + this._side.x * w;
      this.trailPos[a * 3 + 1] = p.y + this._side.y * w;
      this.trailPos[a * 3 + 2] = p.z + this._side.z * w;
      const b = a + 1;
      this.trailPos[b * 3] = p.x - this._side.x * w;
      this.trailPos[b * 3 + 1] = p.y - this._side.y * w;
      this.trailPos[b * 3 + 2] = p.z - this._side.z * w;

      const alpha = Math.pow(f, 1.6) * 0.85;
      this.trailAlpha[a] = alpha;
      this.trailAlpha[b] = alpha;
      const c = 0.55 + f * 0.45;
      colAttr.array[a * 3] = c * 0.66;
      colAttr.array[a * 3 + 1] = c;
      colAttr.array[a * 3 + 2] = c * 0.92;
      colAttr.array[b * 3] = c * 0.66;
      colAttr.array[b * 3 + 1] = c;
      colAttr.array[b * 3 + 2] = c * 0.92;
    }

    this.trail.geometry.setDrawRange(0, Math.max(0, (n - 1) * 6));
    this.trail.geometry.attributes.position.needsUpdate = true;
    this.trail.geometry.attributes.aAlpha.needsUpdate = true;
    this.trail.geometry.attributes.color.needsUpdate = true;
    this.trail.material.opacity = Math.min(0.9, 0.15 + v / 46);
  }

  setCamera(cam) {
    this.camera = cam;
  }

  reset() {
    this.points.length = 0;
    this.trail.geometry.setDrawRange(0, 0);
  }
}
