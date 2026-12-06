import * as THREE from 'three';
import { makeBallTexture } from './materials.js';
import {
  LEG,
  gaitMath,
  gaitProfileInto,
  idlePoseInto,
  kickFoot,
  legCycleInto,
  solveLegIKInto,
} from './gait.js';

/**
 * FC27 player rig.
 *
 * The body is built from lathed profiles and capsules, but what makes it move
 * like a footballer is `gait.js`: every frame the ankle target is placed from
 * the stride cycle and the hip/knee angles are solved from it. Feet stay planted
 * through the stance phase and lift through the swing, so nobody skates.
 *
 * Each player owns one rig with its own materials, number decal and hair, so a
 * squad reads as fourteen individuals rather than fourteen clones.
 */

const GEO = {};
const g = (key, make) => (GEO[key] ||= make());

const SKIN = [0xe6bb93, 0xd8a274, 0xc08354, 0x9d6338, 0x76492e, 0x563521, 0xefd0b0, 0x925c3a];
const HAIR = [0x14141a, 0x2a1d14, 0x4c2f18, 0x0b0b0e, 0x8a6a3a, 0x3b2a20, 0xd9c08a, 0x6b3a1e];
const BOOT = [0x0a0c12, 0xf2f6ff, 0x38e8b0, 0xff5a7a, 0xffd166, 0x7c5cff];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const { clamp, lerp, wrap01 } = gaitMath;

/** Torso profile: waist → chest → shoulders. Shared with the kit overlays. */
const TORSO = [
  [0.145, 0.0],
  [0.166, 0.05],
  [0.186, 0.13],
  [0.204, 0.22],
  [0.222, 0.32],
  [0.232, 0.42],
  [0.236, 0.5],
  [0.208, 0.548],
  [0.154, 0.578],
  [0.098, 0.586],
];

const radiusAt = (y) => {
  if (y <= TORSO[0][1]) return TORSO[0][0];
  for (let i = 1; i < TORSO.length; i++) {
    const [r1, y1] = TORSO[i];
    const [r0, y0] = TORSO[i - 1];
    if (y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return TORSO[TORSO.length - 1][0];
};

/** A shirt-number decal, drawn once per player. */
function makeNumberTexture(num, accent) {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  ctx.font = 'bold 92px "Arial Black", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // soft drop shadow, then the number itself with a fine outline so it reads
  // against both light and dark kits
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillText(String(num), S / 2 + 3, S / 2 + 4);
  ctx.lineWidth = 7;
  ctx.strokeStyle = accent || 'rgba(0,0,0,0.65)';
  ctx.strokeText(String(num), S / 2, S / 2);
  ctx.fillStyle = '#f7fbff';
  ctx.fillText(String(num), S / 2, S / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Build a stylised but genuinely articulated footballer. */
export class PlayerModel {
  constructor(player, club, opts = {}) {
    this.player = player;
    this.club = club;
    this.isKeeper = player.isKeeper;
    this.opts = opts;
    this.cosmetics = [];

    // On the cheap path every material is Lambert: same colour, map and
    // transparency, a fraction of the per-fragment work of a PBR shader.
    // That is what makes 22 players affordable on an integrated GPU.
    const mat = (o) => {
      if (!opts.cheap) return new THREE.MeshStandardMaterial(o);
      const { roughness, metalness, ...rest } = o;
      return new THREE.MeshLambertMaterial(rest);
    };
    const cosmetic = (m) => {
      this.cosmetics.push(m);
      return m;
    };

    const isGK = this.isKeeper;
    const primary = new THREE.Color(opts.primary ?? (isGK ? 0x2a3350 : club.primary));
    const secondary = new THREE.Color(opts.secondary ?? (isGK ? 0x1b2136 : club.secondary));
    const accent = new THREE.Color(opts.accent ?? (isGK ? 0x38e8b0 : club.accent || club.secondary));
    const skinColor = SKIN[player.id % SKIN.length];
    const hairColor = HAIR[(player.id * 3 + 1) % HAIR.length];
    const bootColor = BOOT[(player.id * 5) % BOOT.length];

    const matSkin = mat({ color: skinColor, roughness: 0.72, metalness: 0 });
    const matShirt = mat({ color: primary, roughness: 0.58, metalness: 0.02 });
    const matShorts = mat({ color: secondary, roughness: 0.66, metalness: 0.02 });
    const matSock = mat({ color: primary, roughness: 0.72, metalness: 0 });
    const matAccent = mat({
      color: accent,
      roughness: 0.45,
      metalness: 0.05,
      emissive: accent.clone().multiplyScalar(0.14),
    });
    const matBoot = mat({ color: bootColor, roughness: 0.38, metalness: 0.25 });
    const matHair = mat({ color: hairColor, roughness: 0.92, metalness: 0 });
    const matEye = mat({ color: 0x14161c, roughness: 0.35 });
    this.mats = { matShirt, matShorts, matSkin, matAccent, matBoot };

    // ------------------------------------------------------- skeleton root
    const root = new THREE.Group();
    this.root = root;

    const hips = new THREE.Group();
    hips.position.y = LEG.hip + 0.03;
    root.add(hips);
    this.hips = hips;

    // legs are children of the hips: when the pelvis drops, the IK bends the
    // knees instead of pushing the boots through the grass
    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.101, -0.03, 0);
      hips.add(hip);

      // The thigh itself is skin now; the shorts are a separate garment over
      // it. Before, the thigh was shorts-coloured and an open-ended tube was
      // pushed over it, which left the inside of the tube showing as a jagged
      // dark hem.
      const thigh = new THREE.Mesh(
        g('thigh', () => new THREE.CapsuleGeometry(0.082, 0.24, 4, 10)),
        matSkin,
      );
      thigh.position.y = -0.21;
      thigh.castShadow = true;
      hip.add(thigh);

      // closed, slightly flared shorts leg that swings with the thigh
      const shortsLeg = new THREE.Mesh(
        g('shortsLeg', () => new THREE.CylinderGeometry(0.114, 0.128, 0.24, 14)),
        matShorts,
      );
      shortsLeg.position.set(0, -0.145, 0);
      shortsLeg.rotation.z = -side * 0.035;
      shortsLeg.castShadow = true;
      hip.add(shortsLeg);

      const stripe = cosmetic(
        new THREE.Mesh(g('shortStripe', () => new THREE.BoxGeometry(0.012, 0.17, 0.12)), matAccent),
      );
      stripe.position.set(side * 0.123, -0.16, 0);
      hip.add(stripe);

      const knee = new THREE.Group();
      knee.position.y = -LEG.thigh;
      hip.add(knee);

      // calf: widest just below the knee, tapering to a narrow ankle
      const CALF = [
        [0.041, 0.0],
        [0.05, 0.06],
        [0.06, 0.13],
        [0.069, 0.21],
        [0.064, 0.28],
        [0.052, 0.33],
        [0.043, 0.37],
      ];
      const shin = new THREE.Mesh(
        g('shin', () => {
          const pts = CALF.map(([r, y]) => new THREE.Vector2(r, y));
          return new THREE.LatheGeometry(pts, 12);
        }),
        matSkin,
      );
      shin.position.y = -0.4;
      shin.castShadow = true;
      knee.add(shin);

      // sock: the same calf silhouette inflated slightly, plus a turnover band
      const sock = new THREE.Mesh(
        g('sock', () => {
          const pts = [
            [0.046, 0.0],
            [0.058, 0.07],
            [0.07, 0.14],
            [0.075, 0.2],
            [0.07, 0.26],
            [0.06, 0.3],
          ].map(([r, y]) => new THREE.Vector2(r + 0.006, y));
          return new THREE.LatheGeometry(pts, 12);
        }),
        matSock,
      );
      sock.position.y = -0.4;
      sock.castShadow = true;
      knee.add(sock);

      const sockTop = cosmetic(new THREE.Mesh(
        g('sockTop', () => new THREE.TorusGeometry(0.069, 0.016, 5, 12)),
        matAccent,
      ));
      sockTop.position.y = -0.4 + 0.28;
      sockTop.rotation.x = Math.PI / 2;
      knee.add(sockTop);

      const ankle = new THREE.Group();
      ankle.position.y = -LEG.shin;
      knee.add(ankle);

      // boot: sole plate, shaped upper, heel
      const boot = new THREE.Group();
      const sole = new THREE.Mesh(
        g('bootSole', () => new THREE.BoxGeometry(0.1, 0.028, 0.25)),
        matBoot,
      );
      sole.position.set(0, -0.055, 0.055);
      sole.castShadow = true;
      boot.add(sole);

      const heel = cosmetic(new THREE.Mesh(
        g('bootHeel', () => new THREE.BoxGeometry(0.085, 0.02, 0.07)),
        matBoot,
      ));
      heel.position.set(0, -0.075, -0.055);
      boot.add(heel);

      const upper = new THREE.Mesh(
        g('bootUpper', () => {
          const geo = new THREE.CapsuleGeometry(0.052, 0.1, 3, 8);
          geo.rotateX(Math.PI / 2);
          geo.scale(1, 0.8, 1);
          return geo;
        }),
        matBoot,
      );
      upper.position.set(0, -0.022, 0.055);
      upper.castShadow = true;
      boot.add(upper);

      const lace = cosmetic(new THREE.Mesh(
        g('bootLace', () => new THREE.BoxGeometry(0.045, 0.012, 0.09)),
        matAccent,
      ));
      lace.position.set(0, 0.012, 0.065);
      lace.rotation.x = -0.25;
      boot.add(lace);

      ankle.add(boot);
      this.legs.push({ side, hip, knee, ankle, thigh, shin, sideIndex: side < 0 ? 0 : 1 });
    }

    // -------------------------------------------------------------- pelvis
    const pelvis = new THREE.Mesh(
      g('pelvis', () => new THREE.CylinderGeometry(0.19, 0.162, 0.24, 14, 1)),
      matShorts,
    );
    pelvis.position.y = -0.035;
    pelvis.scale.set(1.06, 1, 0.84);
    pelvis.castShadow = true;
    hips.add(pelvis);


    // ---------------------------------------------------------------- torso
    const torso = new THREE.Group();
    hips.add(torso);
    this.torso = torso;

    const chest = new THREE.Mesh(
      g('chestLathe', () => {
        const pts = TORSO.map(([r, y]) => new THREE.Vector2(r, y));
        return new THREE.LatheGeometry(pts, 18);
      }),
      matShirt,
    );
    chest.scale.set(1.06, 1, 0.82);
    chest.castShadow = true;
    chest.receiveShadow = true;
    torso.add(chest);

    // deltoid caps give the silhouette real shoulders
    for (const side of [-1, 1]) {
      const delt = new THREE.Mesh(g('deltoid', () => new THREE.SphereGeometry(0.086, 12, 9)), matShirt);
      delt.position.set(side * 0.203, 0.45, 0);
      delt.scale.set(1.06, 1.12, 1.04);
      delt.castShadow = true;
      torso.add(delt);
    }

    if (!opts.plain) {
      this._addKitPattern(torso, club.pattern, matShirt, mat({
        color: secondary,
        roughness: 0.6,
        metalness: 0.02,
      }), accent, matAccent);
    }

    // collar
    const collar = new THREE.Mesh(
      g('collar', () => new THREE.TorusGeometry(0.104, 0.023, 5, 14)),
      matAccent,
    );
    collar.position.y = 0.508;
    collar.rotation.x = Math.PI / 2;
    torso.add(collar);

    // number on the back
    this.numberMat = mat({
      transparent: true,
      roughness: 0.62,
      metalness: 0,
      depthWrite: false,
      alphaTest: 0.08,
    });
    this.numberTex = null;
    // Sit the decal on the curved back instead of inside it: the torso is a
    // lathe of radiusAt(0.35) and the old fixed z buried the number in the
    // shirt at this height. The plate bends by the cylinder sagitta so its
    // corners touch the shirt rather than floating off the sides.
    const plateY = 0.35;
    const halfW = 0.135;
    // Use the widest part of the chest behind the plate: the lathe bulges at
    // the shoulders, and a plate sized from the mid-chest alone disappeared
    // into the shirt at its top edge.
    const torsoR = Math.max(radiusAt(plateY - 0.15), radiusAt(plateY), radiusAt(plateY + 0.15));
    // The chest is an ellipse: x = 1.06r, z = 0.82r. Sample the real back
    // surface at the plate's outer edge and offset 5mm outward from it.
    const denom = 1.06 * torsoR;
    const backAtEdge = 0.82 * torsoR * Math.sqrt(Math.max(0.02, 1 - (halfW / denom) ** 2));
    const edgeZ = backAtEdge + 0.005;
    const sag = 0.82 * torsoR + 0.005 - edgeZ;
    const numberGeo = g('numberDecal', () => {
      const geo = new THREE.PlaneGeometry(halfW * 2, 0.3, 6, 4);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        // local +z becomes outward (towards the camera behind the player) after
        // the 180° flip, so the sagitta is positive here
        pos.setZ(i, sag * (1 - (x / halfW) ** 2));
      }
      geo.computeVertexNormals();
      return geo;
    });
    this.numberPlate = new THREE.Mesh(numberGeo, this.numberMat);
    this.numberPlate.position.set(0, plateY, -edgeZ);
    this.numberPlate.rotation.y = Math.PI;
    this.numberPlate.renderOrder = 2;
    // refresh() rewrites this material's map when a sub changes number, so the
    // quality pass must not swap it for a cached clone.
    this.numberPlate.userData.keepMaterial = true;
    torso.add(this.numberPlate);
    this.refresh();


    // neck + head
    const neck = new THREE.Mesh(g('neck', () => new THREE.CylinderGeometry(0.058, 0.068, 0.09, 7)), matSkin);
    neck.position.y = 0.565;
    torso.add(neck);

    const head = new THREE.Group();
    head.position.y = 0.71;
    // Stylised, but not a bobblehead: the raw skull is 0.31m tall on a 1.86m
    // body (a real head is about 0.23m), so the whole head group is scaled down
    // as one unit. Features are children, so they follow.
    head.scale.setScalar(0.87);
    torso.add(head);
    this.head = head;

    const skull = new THREE.Mesh(
      g('skull', () => {
        const geo = new THREE.SphereGeometry(0.147, 18, 15);
        geo.scale(0.92, 1.05, 0.95);
        // jaw: pull the lower rear of the sphere in towards the chin
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          if (y < -0.02) {
            const k = clamp01((-y - 0.02) / 0.13);
            pos.setX(i, pos.getX(i) * (1 - k * 0.22));
            pos.setZ(i, pos.getZ(i) * (1 - k * 0.08));
          }
        }
        geo.computeVertexNormals();
        return geo;
      }),
      matSkin,
    );
    skull.castShadow = true;
    head.add(skull);

    // ears
    for (const side of [-1, 1]) {
      const ear = cosmetic(
        new THREE.Mesh(g('ear', () => new THREE.SphereGeometry(0.032, 7, 6)), matSkin),
      );
      ear.position.set(side * 0.138, -0.004, -0.004);
      ear.scale.set(0.5, 1, 0.8);
      head.add(ear);
    }

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(g('eye', () => new THREE.SphereGeometry(0.017, 7, 6)), matEye);
      eye.position.set(side * 0.05, 0.012, 0.128);
      eye.scale.set(1, 1.1, 0.55);
      head.add(eye);

      const brow = cosmetic(
        new THREE.Mesh(g('brow', () => new THREE.BoxGeometry(0.045, 0.008, 0.012)), matHair),
      );
      brow.position.set(side * 0.052, 0.043, 0.128);
      brow.rotation.z = side * 0.14;
      head.add(brow);
    }

    const nose = new THREE.Mesh(g('nose', () => new THREE.ConeGeometry(0.018, 0.043, 7)), matSkin);
    nose.position.set(0, -0.02, 0.137);
    nose.rotation.x = Math.PI / 2;
    head.add(nose);

    const mouth = new THREE.Mesh(
      g('mouth', () => new THREE.BoxGeometry(0.05, 0.008, 0.01)),
      mat({ color: 0x7a3f3f, roughness: 0.8 }),
    );
    mouth.position.set(0, -0.068, 0.124);
    head.add(mouth);

    this._addHair(head, matHair, player.id % 5);

    // ---------------------------------------------------------------- arms
    this.arms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.222, 0.442, 0);
      shoulder.rotation.z = -side * 0.09; // arms hang a touch away from the body
      torso.add(shoulder);

      // rounded cap where the sleeve meets the shoulder, so the jersey does
      // not end in a flat pad sticking out sideways
      const shoulderCap = new THREE.Mesh(
        g('shoulderCap', () => new THREE.SphereGeometry(0.077, 12, 9)),
        matShirt,
      );
      shoulderCap.position.y = 0.002;
      shoulderCap.scale.set(1, 0.95, 0.96);
      shoulderCap.castShadow = true;
      shoulder.add(shoulderCap);

      const sleeve = new THREE.Mesh(
        g('sleeve', () => new THREE.CylinderGeometry(0.072, 0.085, 0.15, 12)),
        matShirt,
      );
      sleeve.position.y = -0.058;
      sleeve.scale.z = 0.94;
      sleeve.castShadow = true;
      shoulder.add(sleeve);


      // short sleeve trim
      const cuff = cosmetic(new THREE.Mesh(
        g('cuff', () => new THREE.TorusGeometry(0.08, 0.009, 5, 12)),
        matAccent,
      ));
      cuff.position.y = -0.132;
      cuff.rotation.x = Math.PI / 2;
      shoulder.add(cuff);

      const upper = new THREE.Mesh(g('upperArm', () => new THREE.CapsuleGeometry(0.052, 0.16, 3, 8)), matSkin);
      upper.position.y = -0.15;
      upper.castShadow = true;
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.y = -0.26;
      shoulder.add(elbow);

      const fore = new THREE.Mesh(g('foreArm', () => new THREE.CapsuleGeometry(0.043, 0.155, 3, 8)), matSkin);
      fore.position.y = -0.115;
      fore.castShadow = true;
      elbow.add(fore);

      const hand = new THREE.Mesh(
        g('hand', () => new THREE.SphereGeometry(0.052, 8, 6)),
        isGK ? matAccent : matSkin,
      );
      hand.position.y = -0.225;
      hand.scale.set(0.85, 1.1, 0.6);
      elbow.add(hand);

      this.arms.push({ side, shoulder, elbow, hand, sleeve });
    }

    // captain's armband, worn on the left sleeve
    if (opts.captain) {
      const band = new THREE.Mesh(
        g('armband', () => new THREE.CylinderGeometry(0.063, 0.063, 0.042, 12, 1, true)),
        matAccent,
      );
      band.position.y = -0.075;
      this.arms[0].shoulder.add(band);
    }

    // gloves for the keeper
    if (isGK) {
      for (const arm of this.arms) {
        const glove = new THREE.Mesh(g('glove', () => new THREE.BoxGeometry(0.085, 0.11, 0.05)), matAccent);
        glove.position.y = -0.235;
        arm.elbow.add(glove);
      }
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
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false }),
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

    // animation state
    this.phase = Math.random();
    this.age = Math.random() * 8;
    this.speedSmooth = 0;
    if (opts.cheap) this.setLowDetail(true);
    this.turnSmooth = 0;
    this._prevFacing = player.facing;
    this._lean = 0;
    this._kickWas = 0;
    this._jump = 0;

    // Scratch objects for the per-frame gait solve. The rig runs ~4 IK solves
    // and 5 gait evaluations per frame; allocating fresh objects for those was
    // ~200 throwaway allocations per frame across a 23-rig scene.
    this._profile = { speed: 0, run: 0, cadence: 0, duty: 0, cycleHz: 0, strideLength: 0, amp: 0, lift: 0, drop: 0 };
    this._idle = { shiftZ: 0, shiftX: 0, breath: 0, sway: 0 };
    this._cyc = { z: 0, lift: 0, contact: false, stanceT: 0, swingT: 0, roll: 0 };
    this._solA = { hip: 0, knee: 0, reach: 0, d: 0 };
    this._solB = { hip: 0, knee: 0, reach: 0, d: 0 };
  }

  /** Redraw the shirt number (after a substitution). */
  refresh() {
    if (this.numberTex) this.numberTex.dispose();
    this.numberTex = makeNumberTexture(this.player.num, this.club?.accent);
    this.numberMat.map = this.numberTex;
    this.numberMat.needsUpdate = true;
  }

  /** Turn the sub-pixel details off on weak hardware. */
  setLowDetail(on) {
    for (const m of this.cosmetics) m.visible = !on;
  }

  _addHair(head, matHair, variant) {
    const cosmetic = (m) => {
      this.cosmetics.push(m);
      return m;
    };
    // A plain spherical cap has the same hairline all the way round, which is
    // why the back of the head read as a receding bald patch. This cap is cut
    // on a curve: high above the brows at the front, down to the nape at the
    // back, and just above the ears at the sides.
    const cap = new THREE.Mesh(
      g('hairCap2', () => {
        const R = 0.154;
        const geo = new THREE.SphereGeometry(R, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.78);
        const pos = geo.attributes.position;
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i);
          const az = Math.atan2(v.x, v.z);
          // 1.02 rad at the face, ~1.57 at the temples, 2.12 at the nape:
          // a low, even hairline across the forehead instead of a widow's peak
          const maxTheta = 1.02 + 0.55 * (1 - Math.cos(az));
          const r = v.length() || 1;
          const theta = Math.acos(clamp(v.y / r, -1, 1));
          if (theta > maxTheta) {
            const st = Math.sin(maxTheta);
            const ct = Math.cos(maxTheta);
            const h = Math.hypot(v.x, v.z) || 1;
            v.set((v.x / h) * st * R, ct * R, (v.z / h) * st * R);
            pos.setXYZ(i, v.x, v.y, v.z);
          }
        }
        geo.computeVertexNormals();
        geo.scale(0.95, 1.02, 0.97);
        return geo;
      }),
      matHair,
    );
    cap.position.set(0, 0.004, -0.004);
    cap.castShadow = true;
    head.add(cap);

    if (variant === 1) {
      // tight fade: a thinner layer beneath the cap
      const fade = new THREE.Mesh(
        g('hairFade', () => new THREE.SphereGeometry(0.148, 14, 10, 0, Math.PI * 2, Math.PI * 0.3, Math.PI * 0.22)),
        matHair,
      );
      fade.position.y = 0.008;
      head.add(fade);
    } else if (variant === 2) {
      // afro
      const afro = cosmetic(
        new THREE.Mesh(g('hairAfro', () => new THREE.SphereGeometry(0.178, 16, 12)), matHair),
      );
      afro.position.set(0, 0.028, -0.018);
      afro.scale.set(1, 0.9, 1);
      afro.castShadow = true;
      head.add(afro);
    } else if (variant === 3) {
      // top knot, sitting on the crown rather than floating above it
      const bun = cosmetic(
        new THREE.Mesh(g('hairBun', () => new THREE.SphereGeometry(0.052, 10, 8)), matHair),
      );
      bun.position.set(0, 0.105, -0.062);
      bun.scale.set(1, 0.85, 1);
      head.add(bun);
    } else if (variant === 4) {
      // long hair down the back
      const long = cosmetic(
        new THREE.Mesh(
          g('hairLong', () => {
            const geo = new THREE.SphereGeometry(0.156, 16, 12, 0, Math.PI, 0, Math.PI * 0.8);
            geo.scale(0.94, 1.3, 0.98);
            return geo;
          }),
          matHair,
        ),
      );
      long.position.set(0, -0.012, -0.012);
      long.rotation.y = Math.PI;
      head.add(long);
    }
  }

  /**
   * Kit patterns drawn as thin shells that follow the torso profile, so a sash
   * or a hoop sits on the shirt instead of intersecting it.
   */
  _addKitPattern(torso, pattern, baseMat, altMat, accent, matAccent) {
    if (!pattern || pattern === 'plain') return;

    const sample = (y0, y1, pad = 0.006) => {
      const steps = Math.max(2, Math.ceil((y1 - y0) / 0.05));
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const y = y0 + ((y1 - y0) * i) / steps;
        pts.push(new THREE.Vector2(radiusAt(y) + pad, y));
      }
      return pts;
    };

    // The chest lathe is squashed into an ellipse (1.06 across, 0.82 deep).
    // Kit overlays built as plain circles sit inside the shirt at the sides and
    // float off the chest at the front, so they get the same ellipse.
    const HOOP = (geo) => {
      const m = new THREE.Mesh(geo, altMat);
      m.scale.set(1.06, 1, 0.82);
      return m;
    };
    const hoop = (y0, y1) => HOOP(new THREE.LatheGeometry(sample(y0, y1), 18));
    const wedge = (phiStart, phiLen) =>
      HOOP(new THREE.LatheGeometry(sample(0.02, 0.56), 18, phiStart, phiLen));

    if (pattern === 'stripes') {
      for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        torso.add(wedge(a - 0.16, 0.32));
      }
    } else if (pattern === 'hoops') {
      for (const [y0, y1] of [[0.05, 0.12], [0.21, 0.28], [0.37, 0.44]]) {
        torso.add(hoop(y0, y1));
      }
    } else if (pattern === 'sash') {
      // A conforming diagonal sash. A tilted torus cannot follow a lathe that
      // narrows to the waist, so it floated off the ribs like a hula hoop; this
      // band instead rides a sine wave in height around the torso and samples
      // radiusAt() at every step, so it sits on the shirt all the way round.
      const segs = 44;
      const halfBand = 0.052;
      const pos = [];
      const idx = [];
      for (let i = 0; i <= segs; i++) {
        const phi = (i / segs) * Math.PI * 2;
        const midY = 0.285 + 0.15 * Math.sin(phi + 2.1);
        for (const s of [1, -1]) {
          const y = midY + s * halfBand;
          const r = radiusAt(y) + 0.008;
          pos.push(r * 1.06 * Math.sin(phi), y, r * 0.82 * Math.cos(phi));
        }
        if (i < segs) {
          const a = i * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const sashMat = altMat.clone();
      sashMat.side = THREE.DoubleSide;
      const sash = new THREE.Mesh(geo, sashMat);
      sash.castShadow = true;
      torso.add(sash);
    } else if (pattern === 'pinstripes') {
      for (let i = 0; i < 8; i++) {
        torso.add(wedge((i / 8) * Math.PI * 2 - 0.035, 0.07));
      }
    }

    // No shoulder bar: at shoulder height a half-lathe reads as a coat hanger
    // across the back. The collar, cuffs and kit pattern carry the design.
    void baseMat;
    void accent;
  }

  setSelected(on) {
    this.ring.visible = on;
  }

  /** Full skeletal animation drive. */
  update(dt, ball) {
    const p = this.player;
    this.age += dt;

    this.root.visible = !p.sentOff;
    if (p.sentOff) return;

    this.root.position.set(p.x, 0, p.z);
    this.root.rotation.set(0, p.facing, 0);

    // ------------------------------------------------------------ movement
    const rawSpeed = p.speed;
    this.speedSmooth += (rawSpeed - this.speedSmooth) * Math.min(1, dt * 12);
    const speed = this.speedSmooth;
    const profile = gaitProfileInto(this._profile, speed);
    const run = profile.run;

    // turn rate drives the bank into a corner
    const dFacing = Math.atan2(
      Math.sin(p.facing - this._prevFacing),
      Math.cos(p.facing - this._prevFacing),
    );
    this._prevFacing = p.facing;
    const turn = dt > 0 ? dFacing / dt : 0;
    this.turnSmooth += (clamp(turn, -6, 6) - this.turnSmooth) * Math.min(1, dt * 8);

    // stride phase advances with cadence, so contact matches ground speed
    if (profile.cadence > 0.01) {
      this.phase = wrap01(this.phase + profile.cycleHz * dt);
    } else {
      // settle to a standing pose instead of freezing mid-stride
      const settle = dt * 2.4;
      this.phase = wrap01(this.phase + (this.phase > 0.25 && this.phase < 0.75 ? -settle : settle));
    }

    // ------------------------------------------------------------ skeleton
    const idle = idlePoseInto(this._idle, this.age, p.id * 1.7);
    const bob = Math.cos(this.phase * Math.PI * 4) * 0.014 * run;
    const hipY = LEG.hip + 0.03 - profile.drop + bob + idle.breath;

    // ------------------------------------------------ one leg at a time
    const gaitPhase = this.phase;
    const moveBlend = clamp01(speed / 1.1);

    const setLeg = (leg, phase, zOffset = 0, extraLift = 0, toe = 0) => {
      const cyc = legCycleInto(this._cyc, phase, profile);
      const z = lerp(0.015 * leg.side, cyc.z + zOffset, moveBlend);
      const lift = cyc.lift * moveBlend + extraLift;
      const targetY = -(hipY - 0.03 - (LEG.ankle + lift));
      const sol = solveLegIKInto(this._solA, z, targetY);
      leg.hip.rotation.x = sol.hip;
      leg.knee.rotation.x = sol.knee;
      leg.ankle.rotation.x = -(sol.hip + sol.knee) + cyc.roll * moveBlend + toe;
      return sol;
    };

    setLeg(this.legs[0], gaitPhase);
    setLeg(this.legs[1], wrap01(gaitPhase + 0.5));

    // --------------------------------------------------------------- kick
    let kickActive = false;
    if (p.kickAnim > 0) {
      const kp = clamp01(p.kickProgress);
      const strike = kickFoot(kp);
      const leg = this.legs[p.kickLeg || 0];
      const other = this.legs[(p.kickLeg || 0) ? 0 : 1];
      const targetY = -(hipY - 0.03 - (LEG.ankle + strike.lift));
      const sol = solveLegIKInto(this._solA, strike.z, targetY);
      leg.hip.rotation.x = sol.hip;
      leg.knee.rotation.x = sol.knee;
      leg.ankle.rotation.x = -(sol.hip + sol.knee) + strike.toe;

      // plant the standing foot just behind the ball
      const plantY = -(hipY - 0.03 - LEG.ankle);
      const plant = solveLegIKInto(this._solB, -0.16, plantY);
      other.hip.rotation.x = plant.hip;
      other.knee.rotation.x = plant.knee;
      other.ankle.rotation.x = -(plant.hip + plant.knee);

      this.torso.rotation.y = -0.55 * Math.sin(kp * Math.PI);
      this.hips.rotation.y = -0.22 * Math.sin(kp * Math.PI);
      this.arms.forEach((a) => {
        const swing = a.side === (p.kickLeg ? -1 : 1) ? -1 : 1;
        a.shoulder.rotation.x = -0.9 * swing * Math.sin(kp * Math.PI);
        a.shoulder.rotation.z = a.side * (0.2 + 0.35 * Math.sin(kp * Math.PI));
        a.elbow.rotation.x = -0.5 - 0.4 * Math.sin(kp * Math.PI);
      });
      kickActive = true;
    } else {
      this.torso.rotation.y = Math.sin(this.phase * Math.PI * 2) * 0.07 * run;
      this.hips.rotation.y = Math.sin(this.phase * Math.PI * 2) * 0.05 * run;
    }

    // ------------------------------------------------------------- tackle
    if (p.tackleAnim > 0) {
      const k = Math.sin(p.tackleAnim * Math.PI);
      this.hips.position.y = hipY - 0.36 * k;
      this.root.rotation.x = -0.55 * k;
      this.torso.rotation.x = 0.25 * k;

      const lead = this.legs[0];
      const trail = this.legs[1];
      const groundY = -(hipY - 0.36 * k - 0.03 - (LEG.ankle + 0.02));
      const s1 = solveLegIKInto(this._solA, 0.62 * k + 0.1, groundY);
      lead.hip.rotation.x = s1.hip;
      lead.knee.rotation.x = s1.knee;
      lead.ankle.rotation.x = -(s1.hip + s1.knee) + 0.25;
      const s2 = solveLegIKInto(this._solB, -0.34, groundY + 0.18);
      trail.hip.rotation.x = s2.hip;
      trail.knee.rotation.x = s2.knee;
      trail.ankle.rotation.x = -(s2.hip + s2.knee);

      this.arms.forEach((a) => {
        a.shoulder.rotation.x = -0.5;
        a.shoulder.rotation.z = a.side * 1.1;
        a.elbow.rotation.x = -0.25;
      });
    }

    // -------------------------------------------------------------- header
    if (p.headerAnim > 0 && p.jumpAnim > 0) {
      const k = Math.sin(clamp01(p.headerAnim) * Math.PI);
      const jump = Math.sin(clamp01(p.jumpAnim) * Math.PI);
      this.root.position.y = jump * 0.42;
      this._jump = jump;
      this.torso.rotation.x = -0.35 * k;
      this.head.rotation.x = 0.35 * k;
      this.arms.forEach((a) => {
        a.shoulder.rotation.x = -1.4 * k;
        a.shoulder.rotation.z = a.side * (0.5 + 0.5 * k);
      });
      this.legs.forEach((leg) => {
        const targetY = -(hipY - 0.03 - (LEG.ankle + 0.3 * k));
        const s = solveLegIKInto(this._solA, 0.24 * k, targetY);
        leg.hip.rotation.x = s.hip;
        leg.knee.rotation.x = s.knee;
        leg.ankle.rotation.x = -(s.hip + s.knee);
      });
    } else {
      this.root.position.y = 0;
    }

    // --------------------------------------------------------------- dive
    if (p.diveAnim > 0) {
      const k = Math.sin((1 - p.diveAnim) * Math.PI);
      const dir = p.diveDir || 1;
      this.root.rotation.z = dir * 1.18 * k;
      this.hips.position.y = hipY - 0.34 * k;
      this.arms.forEach((a) => {
        a.shoulder.rotation.z = a.side * (0.2 + 2.0 * k);
        a.shoulder.rotation.x = -1.2 * k;
        a.elbow.rotation.x = -0.12;
      });
    } else if (!kickActive) {
      this.root.rotation.z = 0;
    }

    // -------------------------------------------------------- celebration
    if (p.celebrate > 0) {
      const k = clamp01(p.celebrate);
      const rise = 1 - Math.pow(1 - k, 2);
      this.arms.forEach((a) => {
        a.shoulder.rotation.x = -2.2 * rise;
        a.shoulder.rotation.z = a.side * (0.1 + 0.46 * rise);
        a.elbow.rotation.x = -0.25;
      });
      this.hips.position.y = hipY + Math.abs(Math.sin(this.age * 9)) * 0.075 * rise;
      this.head.rotation.x = -0.35 * rise;
      this.torso.rotation.x = -0.12 * rise;
    } else if (!kickActive) {
      // ------------------------------------------------------------ arms
      const swing = Math.sin(this.phase * Math.PI * 2) * (0.55 + 0.45 * run) * moveBlend;
      for (let i = 0; i < 2; i++) {
        const arm = this.arms[i];
        const s = i === 0 ? swing : -swing;
        arm.shoulder.rotation.x = -s;
        arm.shoulder.rotation.z = arm.side * (0.14 + run * 0.2);
        arm.elbow.rotation.x = -0.4 - run * 0.55 - Math.max(0, -s) * 0.25;
      }
      this.head.rotation.x = 0;
    }

    // ------------------------------------------------------- hips / torso
    if (p.tackleAnim <= 0 && p.diveAnim <= 0) {
      this.hips.position.y = hipY;
    }
    this.hips.rotation.z = -this.turnSmooth * 0.012;

    const targetLean = run * 0.16 + (p.sprinting ? 0.1 : 0) + Math.abs(this.turnSmooth) * 0.012;
    this._lean += (targetLean - this._lean) * Math.min(1, dt * 7);
    if (!kickActive && p.tackleAnim <= 0 && p.headerAnim <= 0) this.torso.rotation.x = this._lean;
    this.torso.rotation.z = -this.turnSmooth * 0.022 + Math.sin(this.phase * Math.PI * 4) * 0.018 * run;

    // ------------------------------------------------------- head looks at ball
    if (ball && p.celebrate <= 0 && p.headerAnim <= 0) {
      const dx = ball.x - p.x;
      const dz = ball.z - p.z;
      const distToBall = Math.hypot(dx, dz);
      const want = Math.atan2(dx, dz) - p.facing;
      const yaw = Math.atan2(Math.sin(want), Math.cos(want));
      const pitch = Math.atan2(ball.y - 1.6, Math.max(distToBall, 0.6));
      this.head.rotation.y = clamp(yaw, -0.75, 0.75) * 0.75;
      this.head.rotation.x = clamp(pitch, -0.5, 0.45) * 0.35;
    } else {
      this.head.rotation.y *= 1 - Math.min(1, dt * 4);
    }

    // ------------------------------------------------------------ feedback
    this.mats.matShirt.emissive.setRGB(0, 0, 0);
    if (p.flash > 0) {
      this.mats.matShirt.emissive.setRGB(0.55 * p.flash, 0.12 * p.flash, 0.18 * p.flash);
    }

    const pulse = 0.9 + Math.sin(this.age * 5) * 0.08;
    this.ring.scale.setScalar(pulse);
    this.ring.position.y = 0.032;

    const streakAmt = clamp01((speed - 6.2) / 3.2);
    this.streak.material.opacity = streakAmt * 0.22;
    this.streak.scale.set(1, 1 + streakAmt * 0.6, 1);
    this.streak.position.z = -0.5;

    this.blob.material.opacity = 0.3 - (p.diveAnim > 0 ? 0.12 : 0);
    this._kickWas = p.kickAnim;
  }
}

/**
 * The ball: rolling sphere with real spin, a ground glow and a camera-facing
 * motion ribbon on struck balls.
 */
export class BallModel {
  constructor(scene) {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 26, 20),
      new THREE.MeshStandardMaterial({
        map: makeBallTexture(),
        roughness: 0.34,
        metalness: 0.06,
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
    // Ring buffer of trail points. Preallocated so a struck ball does not
    // allocate (and later GC) a Vector3 per point per frame; `_start` is the
    // newest point and the buffer walks backwards from there.
    this._pts = new Array(N);
    for (let i = 0; i < N; i++) this._pts[i] = new THREE.Vector3();
    this._start = 0;
    this._count = 0;
    // last point count uploaded, so unchanged attributes are not re-sent
    this._lastN = -1;
    this._axis = new THREE.Vector3();
    this._side = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._toCam = new THREE.Vector3();
  }

  update(dt, ball) {
    this.mesh.position.set(ball.x, ball.y, ball.z);

    // roll about the axis perpendicular to travel, plus the spin the striker put
    // on it — a curling ball should visibly rotate
    const v = Math.hypot(ball.vx, ball.vz);
    if (v > 0.02) {
      this._axis.set(ball.vz, 0, -ball.vx).normalize();
      this.mesh.rotateOnWorldAxis(this._axis, (v * dt) / 0.145);
    }
    if (Math.abs(ball.spin) > 0.01) {
      this.mesh.rotateY(ball.spin * dt * 1.6);
    }

    this.glow.position.set(ball.x, 0.018, ball.z);
    const heightFade = Math.max(0, 1 - ball.y / 7);
    this.glow.material.opacity = 0.03 + heightFade * 0.045;
    this.glow.scale.setScalar(1 + Math.min(v / 38, 1) * 0.55);

    if (v > 13 || Math.abs(ball.vy) > 8) {
      // push a new newest point, dropping the oldest when the buffer is full
      this._start = (this._start - 1 + this.trailN) % this.trailN;
      this._pts[this._start].set(ball.x, ball.y, ball.z);
      if (this._count < this.trailN) this._count++;
    } else if (this._count) {
      this._count--;
    }

    const n = this._count;
    if (n === 0) {
      // Idle most of the time: do not touch the GPU buffers at all.
      if (this._lastN !== 0) {
        this.trail.geometry.setDrawRange(0, 0);
        this._lastN = 0;
      }
      return;
    }

    const at = (i) => this._pts[(this._start + i) % this.trailN];
    const colAttr = this.trail.geometry.attributes.color;
    const alphaAttr = this.trail.geometry.attributes.aAlpha;
    const camPos = this._camPos || (this._camPos = new THREE.Vector3());
    if (this.camera) camPos.copy(this.camera.position);
    else camPos.set(0, 20, 0);

    // Alpha and colour are a pure function of the index within the current
    // point count, so they only change when a point is added or removed.
    const countChanged = n !== this._lastN;

    for (let i = 0; i < n; i++) {
      const p = at(i);
      const q = at(Math.min(i + 1, n - 1));
      const pr = at(Math.max(i - 1, 0));

      this._dir.set(q.x - pr.x, q.y - pr.y, q.z - pr.z);
      if (this._dir.lengthSq() < 1e-8) this._dir.set(0, 0, 1);
      this._dir.normalize();
      this._toCam.set(camPos.x - p.x, camPos.y - p.y, camPos.z - p.z).normalize();
      this._side.crossVectors(this._dir, this._toCam).normalize();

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

      if (countChanged) {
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
    }

    this.trail.geometry.setDrawRange(0, Math.max(0, (n - 1) * 6));
    this.trail.geometry.attributes.position.needsUpdate = true;
    if (countChanged) {
      alphaAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      this._lastN = n;
    }
    this.trail.material.opacity = Math.min(0.9, 0.15 + v / 46);
  }

  setCamera(cam) {
    this.camera = cam;
  }

  reset() {
    this._start = 0;
    this._count = 0;
    this._lastN = -1;
    this.trail.geometry.setDrawRange(0, 0);
  }
}
