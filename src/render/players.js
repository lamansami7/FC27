import * as THREE from 'three';
import { PITCH } from '../game/constants.js';
import { makeBallTexture } from './materials.js';

/** Shared low-poly geometry (cheap to reuse across 14 players). */
const GEO = {};

function geo(key, make) {
  if (!GEO[key]) GEO[key] = make();
  return GEO[key];
}

function kitColors(club) {
  return {
    primary: new THREE.Color(club.primary),
    secondary: new THREE.Color(club.secondary),
    accent: new THREE.Color(club.accent || club.secondary),
  };
}

/**
 * Stylised athlete: capsule torso, jointed limbs, floating name bar.
 * Deliberately readable at broadcast distance.
 */
export class PlayerModel {
  constructor(player, club, opts = {}) {
    this.player = player;
    this.club = club;
    this.isUser = opts.isUser || false;
    const isGK = player.isKeeper;
    const kit = kitColors(club);
    this.kit = kit;

    const root = new THREE.Group();
    this.root = root;

    const skinTones = [0xf2c9a0, 0xd19a6b, 0xa9714a, 0x8a5637, 0x6b412b, 0xf7d9b8];
    const skin = new THREE.MeshStandardMaterial({
      color: skinTones[(player.id * 7) % skinTones.length],
      roughness: 0.72,
    });
    const shirtColor = isGK ? new THREE.Color(isGK ? 0x1b1f2c : kit.primary) : kit.primary;
    const shirt = new THREE.MeshStandardMaterial({
      color: isGK ? 0x2b3350 : shirtColor,
      roughness: 0.52,
      metalness: 0.0,
    });
    const shorts = new THREE.MeshStandardMaterial({
      color: isGK ? 0x141824 : kit.secondary,
      roughness: 0.7,
    });
    const trim = new THREE.MeshStandardMaterial({
      color: isGK ? 0x38e8b0 : kit.accent,
      roughness: 0.5,
      emissive: isGK ? new THREE.Color(0x0d4a3c) : new THREE.Color(0x000000),
      emissiveIntensity: 0.6,
    });
    this.mats = { skin, shirt, shorts, trim };

    // torso — a truncated cone reads more like a sports shirt than a capsule
    const torsoGeo = geo('torso2', () => new THREE.CylinderGeometry(0.25, 0.285, 0.52, 12, 1));
    const torso = new THREE.Mesh(torsoGeo, shirt);
    torso.position.y = 1.15;
    torso.castShadow = true;
    root.add(torso);
    this.torso = torso;

    // kit pattern overlays (club identity, readable at broadcast distance)
    if (!isGK) {
      const pat = club.pattern || 'plain';
      const patMat = new THREE.MeshStandardMaterial({
        color: kit.secondary,
        roughness: 0.55,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      if (pat === 'stripes') {
        for (const z of [-0.13, 0, 0.13]) {
          const band = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.53, 0.3), patMat);
          band.position.set(0, 1.15, z);
          band.rotation.y = Math.PI / 2;
          root.add(band);
        }
      } else if (pat === 'hoops') {
        for (const y of [0.98, 1.16, 1.34]) {
          const hoop = new THREE.Mesh(new THREE.CylinderGeometry(0.258, 0.27, 0.075, 12), patMat);
          hoop.position.y = y;
          root.add(hoop);
        }
      } else if (pat === 'sash') {
        const sash = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 0.4), patMat);
        sash.position.set(0, 1.15, 0);
        sash.rotation.z = 0.7;
        root.add(sash);
      } else if (pat === 'pinstripes') {
        for (const z of [-0.16, -0.055, 0.055, 0.16]) {
          const pin = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.53, 0.3), patMat);
          pin.position.set(0, 1.15, z);
          pin.rotation.y = Math.PI / 2;
          root.add(pin);
        }
      }
    }
    // collar + number plate
    const collar = new THREE.Mesh(
      geo('collar', () => new THREE.TorusGeometry(0.115, 0.022, 6, 14)),
      trim,
    );
    collar.position.y = 1.42;
    collar.rotation.x = Math.PI / 2;
    root.add(collar);

    const backNum = new THREE.Mesh(
      geo('numplate', () => new THREE.PlaneGeometry(0.2, 0.2)),
      new THREE.MeshBasicMaterial({ color: 0x0a1018, transparent: true, opacity: 0.0 }),
    );
    backNum.position.set(0, 1.16, -0.28);
    backNum.rotation.y = Math.PI;
    root.add(backNum);

    // head
    const headGeo = geo('head', () => new THREE.SphereGeometry(0.155, 14, 12));
    const head = new THREE.Mesh(headGeo, skin);
    head.position.y = 1.63;
    head.castShadow = true;
    root.add(head);
    this.head = head;

    // hair
    const hairGeo = geo('hair', () => new THREE.SphereGeometry(0.163, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55));
    const hair = new THREE.Mesh(hairGeo, new THREE.MeshStandardMaterial({ color: [0x111114, 0x32241a, 0x6a4a25, 0x0c0c0e][player.id % 4], roughness: 0.9 }));
    hair.position.y = 1.655;
    root.add(hair);

    // shoulders/arms
    const armGeo = geo('arm', () => new THREE.CapsuleGeometry(0.072, 0.3, 3, 7));
    this.arms = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(armGeo, skin);
      arm.position.set(side * 0.3, 1.22, 0);
      arm.castShadow = true;
      root.add(arm);
      const sleeve = new THREE.Mesh(
        geo('sleeve', () => new THREE.CapsuleGeometry(0.085, 0.12, 3, 7)),
        shirt,
      );
      sleeve.position.set(side * 0.3, 1.36, 0);
      root.add(sleeve);
      this.arms.push({ mesh: arm, side });
    }

    // legs
    const legGeo = geo('leg', () => new THREE.CapsuleGeometry(0.088, 0.4, 3, 8));
    this.legs = [];
    for (const side of [-1, 1]) {
      const thigh = new THREE.Mesh(legGeo, shorts);
      thigh.position.set(side * 0.12, 0.74, 0);
      thigh.castShadow = true;
      root.add(thigh);
      const shin = new THREE.Mesh(
        geo('shin', () => new THREE.CapsuleGeometry(0.075, 0.32, 3, 7)),
        skin,
      );
      shin.position.set(side * 0.12, 0.33, 0);
      shin.castShadow = true;
      root.add(shin);
      const boot = new THREE.Mesh(
        geo('boot', () => new THREE.BoxGeometry(0.16, 0.09, 0.28)),
        new THREE.MeshStandardMaterial({ color: 0x0d0f16, roughness: 0.45, metalness: 0.2 }),
      );
      boot.position.set(side * 0.12, 0.07, 0.06);
      root.add(boot);
      this.legs.push({ thigh, shin, boot, side });
    }

    // selection ring for the user-controlled player
    const ringGeo = new THREE.RingGeometry(0.5, 0.66, 32).rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38e8b0,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.ring.position.y = 0.03;
    this.ring.visible = false;
    root.add(this.ring);

    // soft ground shadow blob (helps readability on the grass)
    const blob = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 18).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      }),
    );
    blob.position.y = 0.02;
    root.add(blob);
    this.blob = blob;

    // keeper gloves
    if (isGK) {
      for (const a of this.arms) {
        const glove = new THREE.Mesh(
          new THREE.SphereGeometry(0.1, 8, 8),
          new THREE.MeshStandardMaterial({ color: 0x38e8b0, emissive: 0x114a3a, emissiveIntensity: 0.7 }),
        );
        glove.position.set(a.side * 0.3, 1.0, 0);
        root.add(glove);
      }
    }

    this.t = Math.random() * 10;
    this._lastSpeed = 0;
  }

  setSelected(on) {
    this.ring.visible = on;
  }

  update(dt, state = {}) {
    const p = this.player;
    this.t += dt;
    const speed = p.speed;
    const run = Math.min(1, speed / 7);
    const phase = p.animPhase;

    this.root.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.facing;

    // body bob + lean
    const bob = Math.sin(phase * 2) * 0.035 * run;
    this.root.position.y = bob + (p.diveAnim > 0 ? -0.25 * p.diveAnim : 0);

    const leanZ = -10 * 0; // lean handled via rotation.x for forward tilt
    this.root.rotation.x = 0;
    this.torso.rotation.x = run * 0.22;
    this.torso.position.y = 1.16 + Math.abs(bob) * 0.5;

    // legs swing
    const swing = Math.sin(phase * 2) * 0.85 * run;
    this.legs.forEach((leg, i) => {
      const s = i === 0 ? swing : -swing;
      leg.thigh.rotation.x = s;
      leg.shin.rotation.x = Math.max(0, -s) * 0.9;
      leg.thigh.position.z = Math.sin(phase * 2 + (i ? Math.PI : 0)) * 0.02;
    });

    // arms counter-swing
    this.arms.forEach((arm, i) => {
      const s = i === 0 ? -swing : swing;
      arm.mesh.rotation.x = s * 0.7;
      arm.mesh.rotation.z = arm.side * (0.15 + run * 0.12);
    });

    // kick animation
    if (p.kickAnim > 0) {
      const k = p.kickAnim;
      const kick = Math.sin(k * Math.PI);
      this.legs[0].thigh.rotation.x = -1.5 * kick;
      this.legs[0].shin.rotation.x = 0.9 * kick;
      this.torso.rotation.x = -0.28 * kick;
    }

    // tackle slide
    if (p.tackleAnim > 0) {
      const k = p.tackleAnim;
      this.root.rotation.x = -0.85 * Math.sin(k * Math.PI) * 0.6;
      this.root.position.y = -0.22 * Math.sin(k * Math.PI);
    }

    // keeper dive
    if (p.diveAnim > 0) {
      const k = 1 - p.diveAnim;
      const e = Math.sin(k * Math.PI);
      this.root.position.z += 0;
      this.root.rotation.z = p.diveDir * 1.25 * e;
      this.root.position.y = -0.15 * e;
      this.arms.forEach((a) => {
        a.mesh.rotation.z = a.side * 2.4 * e;
      });
    }

    // hit flash
    const flash = p.flash;
    if (flash > 0 && this.mats.shirt.emissive) {
      this.mats.shirt.emissive.setRGB(0.4 * flash, 0.1 * flash, 0.15 * flash);
    } else if (this.mats.shirt.emissive) {
      this.mats.shirt.emissive.setRGB(0, 0, 0);
    }
    if (p.isKeeper) this.mats.shirt.emissive.setRGB(0, 0, 0);

    // direction indicator on kits — a small arrow for the selected player
    this.ring.position.y = 0.035 + Math.sin(this.t * 5) * 0.004;
    this.blob.position.y = 0.022;
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.isMesh && o.geometry && !Object.values(GEO).includes(o.geometry)) {
        // shared geometry survives
      }
    });
    this.root.parent?.remove(this.root);
  }
}

/** The ball: rolling sphere with a trail light and spin. */
export class BallModel {
  constructor(scene) {
    const geo = new THREE.SphereGeometry(0.145, 24, 18);
    const mat = new THREE.MeshStandardMaterial({
      map: makeBallTexture(),
      roughness: 0.38,
      metalness: 0.08,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = true;
    scene.add(this.mesh);
    this.spin = new THREE.Vector3();

    // glow under the ball for readability
    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(0.34, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xdff8ee,
        transparent: true,
        opacity: 0.05,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    glow.position.y = 0.015;
    scene.add(glow);
    this.glow = glow;

    // trail
    const trailGeo = new THREE.BufferGeometry();
    const N = 26;
    this.trailN = N;
    this.trailPos = new Float32Array(N * 3);
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    trailGeo.setDrawRange(0, 0);
    this.trail = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({
        color: 0x9ff5d8,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.trail.frustumCulled = false;
    scene.add(this.trail);
    this.trailPoints = [];
  }

  update(dt, ball) {
    this.mesh.position.set(ball.x, ball.y, ball.z);
    // rolling rotation from velocity
    const v = Math.hypot(ball.vx, ball.vz);
    if (v > 0.01) {
      const axis = new THREE.Vector3(ball.vz, 0, -ball.vx).normalize();
      const angle = (v * dt) / 0.145;
      this.mesh.rotateOnWorldAxis(axis, angle);
    }
    this.glow.position.set(ball.x, 0.02, ball.z);
    const heightFade = Math.max(0, 1 - ball.y / 8);
    this.glow.material.opacity = 0.03 + heightFade * 0.05;
    this.glow.scale.setScalar(1 + Math.min(v / 40, 1) * 0.6);

    // trail only when the ball is moving fast
    if (v > 12) {
      this.trailPoints.unshift(new THREE.Vector3(ball.x, ball.y, ball.z));
      if (this.trailPoints.length > this.trailN) this.trailPoints.pop();
    } else if (this.trailPoints.length) {
      this.trailPoints.pop();
    }
    const n = this.trailPoints.length;
    for (let i = 0; i < n; i++) {
      this.trailPos[i * 3] = this.trailPoints[i].x;
      this.trailPos[i * 3 + 1] = this.trailPoints[i].y;
      this.trailPos[i * 3 + 2] = this.trailPoints[i].z;
    }
    this.trail.geometry.setDrawRange(0, n);
    this.trail.geometry.attributes.position.needsUpdate = true;
    this.trail.material.opacity = Math.min(0.6, v / 60);
  }

  reset() {
    this.trailPoints.length = 0;
    this.trail.geometry.setDrawRange(0, 0);
  }
}

/** Nameplate + number sprite above each player. */
export function makeNameSprite(text, color = '#eaf2ff', sub = '') {
  const c = document.createElement('canvas');
  const W = 256;
  const H = 96;
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  // pill
  const pad = 10;
  ctx.fillStyle = 'rgba(6,11,20,0.82)';
  const r = 22;
  const x = pad;
  const y = 16;
  const w = W - pad * 2;
  const h = 52;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,220,255,0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.font = '800 30px "Bahnschrift", Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.toUpperCase().slice(0, 12), W / 2, y + h / 2 + 1);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.9, 0.71, 1);
  sprite.position.y = 2.42;
  sprite.renderOrder = 10;
  return sprite;
}
