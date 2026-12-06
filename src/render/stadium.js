import * as THREE from 'three';
import { PITCH } from '../game/constants.js';
import {
  makeCrowdTexture,
  makeGlowTexture,
  makeNetTexture,
  makePitchNormal,
  makePitchTexture,
  makePitchWetness,
} from './materials.js';
import { buildLightShafts, buildMotes, buildScoreboard } from './atmosphere.js';
import {
  buildBowl,
  buildCrowdInstance,
  buildPylons,
  buildExterior,
  buildRoof,
  populateCrowd,
  randAt,
} from './bowl.js';
import { mergeStaticMeshes } from './merge.js';

const LINE_Y = 0.012;
const LINE_W = 0.16;

// One shared material for every pitch marking: ~30 line meshes with identical
// properties do not need ~30 materials (one program, one uniform set less).
let _lineMat = null;
function lineMat() {
  if (!_lineMat) {
    _lineMat = new THREE.MeshBasicMaterial({
      color: 0xe9f6ff,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
  }
  return _lineMat;
}

function makeLine(w, h) {
  const g = new THREE.PlaneGeometry(w, h);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, lineMat());
  m.position.y = LINE_Y;
  m.renderOrder = 1;
  return m;
}

function arc(cx, cz, radius, start, end, segments = 64) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const a = start + ((end - start) * i) / segments;
    pts.push(new THREE.Vector3(cx + Math.cos(a) * radius, LINE_Y, cz + Math.sin(a) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, segments, LINE_W * 0.5, 4, false);
  const m = new THREE.Mesh(geo, lineMat());
  m.renderOrder = 1;
  return m;
}

/**
 * Builds the whole arena: pitch, markings, goals, nets, boards, stands,
 * floodlights and the ambient night dome.
 */
/**
 * Lay out every spectator of one InstancedMesh across all four sides of the
 * bowl, in row order, leaving aisle gaps. Rows are jittered so it never reads as
 * a grid.
 */
function placeCrowd(mesh, rows, total, rand) {
  const HL = PITCH.halfL;
  const HW = PITCH.halfW;
  // Must match BANK_START / BANK_DEPTH / BANK_RISE in bowl.js, or the crowd
  // floats off the rake and leaves bald patches at the front and back.
  const start = 2.6;
  const depth = 27;
  const rise = 21.0;

  // Ends get a proportional share of the seats: their stand is shorter, so
  // they need fewer per row, but they still fill the whole rake.
  const specs = [
    { key: 'n', half: HL + 21, share: 0.3 },
    { key: 's', half: HL + 21, share: 0.3 },
    { key: 'e', half: HW + 22, share: 0.2 },
    { key: 'w', half: HW + 22, share: 0.2 },
  ];

  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  // Scratch axis vector: setFromAxisAngle allocates one otherwise, and this
  // loop runs up to 22k times per quality change.
  const upAxis = new THREE.Vector3(0, 1, 0);

  // Row-major across the four sides: each row fills n, s, e, w before the next
  // row starts. Truncating `mesh.count` (or re-placing with a smaller total)
  // then thins the crowd evenly around the bowl instead of emptying the east
  // and west stands first.
  let i = 0;
  for (let r = 0; r < rows && i < total; r++) {
    const t = (r + 1) / rows;
    const out = start + t * depth;
    const up = 0.7 + t * (rise - 0.7);

    for (const spec of specs) {
      const perSide = Math.floor(total * spec.share);
      const perRow = Math.max(8, Math.floor(perSide / rows));

      for (let c = 0; c < perRow && i < total; c++) {
        if (c > 0 && c % 34 === 0) continue; // narrow aisle

        const along = -spec.half + (c / Math.max(1, perRow - 1)) * spec.half * 2;
        const ja = (rand() - 0.5) * 0.4;
        const ju = (rand() - 0.5) * 0.14;
        const a = along + ja;
        const u = up + ju;

        if (spec.key === 'n') {
          pos.set(a, u, HW + out);
          q.setFromAxisAngle(upAxis, Math.PI);
        } else if (spec.key === 's') {
          pos.set(a, u, -(HW + out));
          q.setFromAxisAngle(upAxis, 0);
        } else if (spec.key === 'e') {
          pos.set(HL + out, u, a);
          q.setFromAxisAngle(upAxis, Math.PI / 2);
        } else {
          pos.set(-(HL + out), u, a);
          q.setFromAxisAngle(upAxis, -Math.PI / 2);
        }

        const s = 0.88 + rand() * 0.34;
        scl.set(s, s, s);
        matrix.compose(pos, q, scl);
        mesh.setMatrixAt(i, matrix);
        i++;
      }
    }
  }
  mesh.count = i;
  mesh.instanceMatrix.needsUpdate = true;
}

export function buildStadium(scene, renderer, quality = 'high') {
  const root = new THREE.Group();
  scene.add(root);

  const HL = PITCH.halfL;
  const HW = PITCH.halfW;

  // Fewer instanced spectators on low-end machines keeps the per-frame vertex
  // shading cost affordable without removing the crowd entirely.
  //
  // The InstancedMesh is always allocated at full capacity so a runtime quality
  // change (up or down) only re-places spectators — it never rebuilds the
  // mesh. Capacity costs ~1.4 MB of instance matrices; the tier's cost is the
  // drawn `count`.
  const CROWD_MAX = 22000;
  const crowdCount = quality === 'low' ? 7000 : quality === 'medium' ? 14000 : 22000;

  // ---------------------------------------------------------------- pitch
  const pitchGeo = new THREE.PlaneGeometry(HL * 2 + 14, HW * 2 + 12, 1, 1);
  pitchGeo.rotateX(-Math.PI / 2);
  // Wet night pitch. Two roughness maps do different jobs: the mown one adds
  // blade-level variation, the wetness one adds broad damp patches and worn
  // goalmouths. metalness stays near zero — a wet pitch is glossy, not metal —
  // and the low-roughness patches are what let the floodlights skate across it.
  const pitchMat = new THREE.MeshStandardMaterial({
    map: makePitchTexture(renderer),
    normalMap: makePitchNormal(),
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: makePitchWetness(),
    roughness: 1.0,
    metalness: 0.0,
    color: 0xffffff,
  });
  const pitch = new THREE.Mesh(pitchGeo, pitchMat);
  pitch.receiveShadow = true;
  root.add(pitch);


  // Outer apron: four strips forming a ring around the pitch, so the lit surface
  // has a hard edge instead of bleeding into pale grey. Built as strips rather
  // than one big plane underneath, which z-fights and swallows the grass.
  // Dark rubberised surround. Not pure black: from the intro's aerial angle a
  // true-black apron reads as a hole in the world.
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x0b1420,
    roughness: 0.82,
    metalness: 0.12,
  });
  const pitchW = HL * 2 + 14;
  const pitchD = HW * 2 + 12;
  const outerW = pitchW + 34;
  const outerD = pitchD + 34;
  const stripX = (outerW - pitchW) / 2;
  const stripZ = (outerD - pitchD) / 2;
  const apron = new THREE.Group();
  const apronPieces = [
    { w: outerW, d: stripZ, x: 0, z: (pitchD / 2 + stripZ / 2) },
    { w: outerW, d: stripZ, x: 0, z: -(pitchD / 2 + stripZ / 2) },
    { w: stripX, d: pitchD, x: pitchW / 2 + stripX / 2, z: 0 },
    { w: stripX, d: pitchD, x: -(pitchW / 2 + stripX / 2), z: 0 },
  ];
  for (const p of apronPieces) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.d).rotateX(-Math.PI / 2), apronMat);
    m.position.set(p.x, -0.06, p.z);
    m.receiveShadow = true;
    apron.add(m);
  }
  // four strips, one material → one draw
  mergeStaticMeshes(apron);
  root.add(apron);

  // ---------------------------------------------------------------- markings
  const markings = new THREE.Group();
  root.add(markings);

  // touchlines
  const tl1 = makeLine(HL * 2, LINE_W);
  tl1.position.z = -HW;
  const tl2 = makeLine(HL * 2, LINE_W);
  tl2.position.z = HW;
  const gl1 = makeLine(LINE_W, HW * 2);
  gl1.position.x = -HL;
  const gl2 = makeLine(LINE_W, HW * 2);
  gl2.position.x = HL;
  markings.add(tl1, tl2, gl1, gl2);

  // halfway line
  const halfway = makeLine(LINE_W, HW * 2);
  halfway.position.x = 0;
  markings.add(halfway);

  // centre circle + spot
  markings.add(arc(0, 0, PITCH.circleR, 0, Math.PI * 2));
  const spot = new THREE.Mesh(
    new THREE.CircleGeometry(0.16, 16).rotateX(-Math.PI / 2),
    lineMat(),
  );
  spot.position.y = LINE_Y;
  markings.add(spot);

  // penalty + six-yard boxes
  for (const s of [-1, 1]) {
    const bx = s * (HL - PITCH.boxDepth / 2);
    const boxTop = makeLine(PITCH.boxDepth, LINE_W);
    boxTop.position.set(bx, LINE_Y, -PITCH.boxWidth / 2);
    const boxBot = makeLine(PITCH.boxDepth, LINE_W);
    boxBot.position.set(bx, LINE_Y, PITCH.boxWidth / 2);
    const boxSide = makeLine(LINE_W, PITCH.boxWidth);
    boxSide.position.set(s * (HL - PITCH.boxDepth), LINE_Y, 0);
    markings.add(boxTop, boxBot, boxSide);

    const sx = s * (HL - PITCH.sixDepth / 2);
    const sTop = makeLine(PITCH.sixDepth, LINE_W);
    sTop.position.set(sx, LINE_Y, -PITCH.sixWidth / 2);
    const sBot = makeLine(PITCH.sixDepth, LINE_W);
    sBot.position.set(sx, LINE_Y, PITCH.sixWidth / 2);
    const sSide = makeLine(LINE_W, PITCH.sixWidth);
    sSide.position.set(s * (HL - PITCH.sixDepth), LINE_Y, 0);
    markings.add(sTop, sBot, sSide);

    // penalty spot + arc
    const pen = new THREE.Mesh(new THREE.CircleGeometry(0.15, 14).rotateX(-Math.PI / 2), lineMat());
    pen.position.set(s * (HL - 11), LINE_Y, 0);
    pen.renderOrder = 1;
    markings.add(pen);
    const arcStart = s > 0 ? Math.PI * 0.72 : -Math.PI * 0.28;
    markings.add(arc(s * (HL - 11), 0, PITCH.circleR, arcStart, arcStart + Math.PI * 0.56, 40));

    // corner arcs
    for (const cz of [-HW, HW]) {
      const a0 = s > 0 ? (cz > 0 ? Math.PI * 0.5 : Math.PI) : cz > 0 ? 0 : Math.PI * 1.5;
      markings.add(arc(s * HL, cz, PITCH.cornerR, a0, a0 + Math.PI * 0.5, 12));
    }
  }

  // ~25 line/arc/spot meshes share one material → one draw
  mergeStaticMeshes(markings);

  // ---------------------------------------------------------------- goals
  const goals = [];
  for (const s of [-1, 1]) {
    const goal = buildGoal(s);
    root.add(goal);
    goals.push(goal);
  }

  // ---------------------------------------------------------------- boards
  const boards = new THREE.Group();
  const boardMat = new THREE.MeshStandardMaterial({
    color: 0x0d1a2e,
    roughness: 0.55,
    metalness: 0.35,
    emissive: 0x0a2a3e,
    emissiveIntensity: 0.5,
  });
  const boardH = 0.9;
  const inset = 2.2;
  const stripMat = new THREE.MeshBasicMaterial({ color: 0x14b898, transparent: true, opacity: 0.7 });

  const makeBoard = (w, d, x, z, rotY) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, boardH, d), boardMat);
    body.position.y = boardH / 2;
    g.add(body);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.995, 0.07, d * 1.02), stripMat);
    strip.position.y = boardH * 0.82;
    g.add(strip);
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    boards.add(g);
    return g;
  };

  const BW = HW + inset;
  const BL = HL + inset;
  makeBoard(BL * 2 + 4, 0.22, 0, -BW, 0);
  makeBoard(BL * 2 + 4, 0.22, 0, BW, 0);

  // side boards split around the goal mouths
  const gw = PITCH.goalWidth / 2;
  for (const s of [-1, 1]) {
    const segLen = (BW - gw - 1.2) / 2;
    const zc = gw + 1.2 + segLen / 2;
    makeBoard(0.22, segLen, s * BL, -zc, 0);
    makeBoard(0.22, segLen, s * BL, zc, 0);
    // behind-goal board
    makeBoard(0.22, gw * 2 + 2.4, s * (BL + PITCH.goalDepth), 0, 0);
  }
  // nine board bodies + nine LED strips → two draws (the pulse keeps writing
  // the shared stripMat, which the merged strip mesh still uses)
  mergeStaticMeshes(boards);

  // ---------------------------------------------------------------- stands
  // ------------------------------------------------------- stadium bowl
  // Steep raked tiers + instanced crowd + cantilevered roof. The old arena was
  // three shallow boxes, so the camera had nothing to frame against.
  // Crowd palette weighted toward ordinary dark clothing, with the club's neon
  // colours as rare accents. An evenly bright palette reads as confetti rather
  // than a crowd of people at night.
  const crowdPalette = [];
  const crowdColors = [
    0x1b2135, // dark jacket
    0x252c42, // slate
    0x35302c, // brown coat
    0x2b3348, // navy
    0x4a4450, // plum
    0x38e8b0, // club teal
    0xffd166, // warm accent
    0xd8dbe6, // light top
  ];
  for (const c of crowdColors) crowdPalette.push(new THREE.Color(c));

  // The deck itself is seating, not people — the instanced sprites are the
  // crowd. Using the crowd texture on the deck too made the gaps between
  // spectators read as colourful static up close, and washed out to grey at
  // distance. A plain dark seat colour sits behind the figures far better.
  const crowdMat = new THREE.MeshStandardMaterial({
    color: 0x1d2536,
    roughness: 0.96,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const stands = new THREE.Group();
  stands.add(buildBowl(crowdMat));
  stands.add(buildRoof());
  stands.add(buildPylons());
  stands.add(buildExterior());

  // ---------------------------------------------------------- atmosphere
  // Volumetric light shafts, drifting motes and the centre-hung scoreboard.
  // These are what give the arena vertical depth beyond the pitch plane.
  const shafts = buildLightShafts();
  stands.add(shafts);
  const motes = buildMotes(300);
  stands.add(motes);
  // Additive, full-screen-ish effects are pure overdraw, and overdraw is what a
  // weak integrated GPU cannot pay for. Keep them for medium and high.
  if (quality === 'low') {
    shafts.visible = false;
    motes.visible = false;
  }
  const scoreboard = buildScoreboard();
  stands.add(scoreboard);
  const tifo = buildTifo(crowdMat);
  stands.add(tifo);

  // Pitch-side furniture: corner flags, two dugouts and the centre badge.
  // These are the details that separate a pitch from a stadium.
  const flags = buildCornerFlags();
  stands.add(flags);
  const dugouts = buildDugouts();
  stands.add(dugouts);
  const badge = buildCenterBadge();
  root.add(badge);

  // crowd: instanced spectators on the rake (count scales with quality)
  const crowd = buildCrowdInstance(CROWD_MAX, crowdPalette);
  const rows = 34;
  const crowdSeed = 20271129;
  let crowdPlaced = 0;
  /** Re-place the crowd at a new density. Deterministic: same seed each time. */
  const setCrowdCount = (n) => {
    const target = Math.max(1000, Math.min(CROWD_MAX, Math.floor(n)));
    if (target === crowdPlaced) return false;
    crowdPlaced = target;
    placeCrowd(crowd, rows, target, randAt(crowdSeed));
    return true;
  };
  setCrowdCount(crowdCount);

  stands.add(crowd);
  root.add(stands);

  // ---------------------------------------------------------------- lights
  const lights = buildFloodlights(root, quality === 'low');

  // ---------------------------------------------------------------- atmosphere
  const sky = buildSky();
  root.add(sky);
  const haze = buildHaze();
  root.add(haze);

  return {
    root,
    shafts,
    motes,
    scoreboard,
    pitch,
    markings,
    goals,
    boards,
    stands,
    tifo,
    crowd,
    flags,
    dugouts,
    badge,
    sky,
    lights,
    haze,
    setLightQuality: (low) => lights.userData.setQuality?.(low),
    setCrowdCount,
    // shared pulse material for every board LED strip (see World.render)
    stripMat,
    goalsInfo: { gw, gh: PITCH.goalHeight },
  };
}

/** Four corner flags on weighted bases, waving in the night air. */
function buildCornerFlags() {
  const group = new THREE.Group();
  const HL = PITCH.halfL;
  const HW = PITCH.halfW;
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xdfe9f5, metalness: 0.6, roughness: 0.3 });
  const flagMat = new THREE.MeshStandardMaterial({
    color: 0xffd166,
    roughness: 0.7,
    metalness: 0,
    side: THREE.DoubleSide,
    emissive: 0xffb020,
    emissiveIntensity: 0.22,
  });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x0c1622, roughness: 0.8 });
  const flags = [];
  const cloths = new Set();

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.1, 10), baseMat);
      base.position.y = 0.05;
      g.add(base);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 1.65, 7), poleMat);
      pole.position.y = 0.86;
      g.add(pole);

      const pivot = new THREE.Group();
      pivot.position.y = 1.62;
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.34, 6, 3), flagMat);
      cloth.position.set(0.26, -0.17, 0);
      pivot.add(cloth);
      cloths.add(cloth);
      g.add(pivot);
      flags.push(pivot);

      g.position.set(sx * HL, 0, sz * HW);
      group.add(g);
    }
  }

  group.userData.update = (t) => {
    flags.forEach((pivot, i) => {
      pivot.rotation.y = Math.sin(t * 1.6 + i) * 0.35 + 0.2;
      pivot.rotation.z = Math.sin(t * 2.3 + i * 1.7) * 0.08;
    });
  };

  // bases + poles (8 meshes, 2 materials) → two draws; the waving cloths are
  // excluded because their pivot groups animate every frame
  mergeStaticMeshes(group, { keep: (o) => cloths.has(o) });
  return group;
}

/**
 * Two technical areas on the far touchline. Low-detail on purpose: from the
 * broadcast camera they are silhouettes under a canopy, and the point is that
 * the touchline has staff and substitutes on it rather than an empty strip.
 */
function buildDugouts() {
  const group = new THREE.Group();
  const HW = PITCH.halfW;
  const shell = new THREE.MeshStandardMaterial({ color: 0x111c2c, metalness: 0.25, roughness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x2a4460,
    metalness: 0.4,
    roughness: 0.25,
    transparent: true,
    opacity: 0.5,
  });
  const trim = new THREE.MeshBasicMaterial({ color: 0x14b898, transparent: true, opacity: 0.55 });
  const kitA = [0x00e39a, 0xf4f0ff, 0xffd166];
  const kitB = [0x7c5cff, 0x0b1420, 0xff5a7a];
  // shared figure materials so the seated silhouettes merge down to a few draws
  const figureMats = new Map();
  const figureMat = (color, opts) => {
    const key = `${color}|${opts}`;
    if (!figureMats.has(key)) {
      figureMats.set(
        key,
        new THREE.MeshStandardMaterial({ color, roughness: opts === 'skin' ? 0.8 : opts === 'legs' ? 0.85 : 0.75 }),
      );
    }
    return figureMats.get(key);
  };

  [-13, 13].forEach((x, side) => {
    const g = new THREE.Group();
    const W = 7.6;
    const back = new THREE.Mesh(new THREE.BoxGeometry(W, 2.1, 0.12), shell);
    back.position.set(0, 1.05, -0.75);
    g.add(back);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.1, 1.9), shell);
    roof.position.set(0, 2.28, -0.05);
    roof.rotation.x = -0.06;
    g.add(roof);

    const strip = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.06, 0.05), trim);
    strip.position.set(0, 2.16, 0.85);
    g.add(strip);

    const screen = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.3, 0.9), glass);
    screen.position.set(0, 1.35, 0.84);
    g.add(screen);

    const bench = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, 0.12, 0.5), shell);
    bench.position.set(0, 0.52, 0.18);
    g.add(bench);

    // four seated figures, shoulders visible above the advertising boards
    for (let i = 0; i < 4; i++) {
      const px = -W / 2 + 1.1 + i * 1.8;
      const kit = (side === 0 ? kitA : kitB)[i % 3];
      const torso = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.17, 0.26, 3, 8),
        figureMat(kit, 'kit'),
      );
      torso.position.set(px, 0.98, 0.12);
      torso.rotation.x = 0.12;
      g.add(torso);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 9, 8),
        figureMat(0xd8a777, 'skin'),
      );
      head.position.set(px, 1.28, 0.13);
      g.add(head);

      const legs = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.18, 0.5),
        figureMat(0x0d1522, 'legs'),
      );
      legs.position.set(px, 0.62, 0.3);
      g.add(legs);
    }

    g.position.set(x, 0, -(HW + 1.9));
    group.add(g);
  });

  // shell, glazing, trim and the seated figures collapse to a handful of draws
  mergeStaticMeshes(group);
  return group;
}

/** The centre-circle crest: a painted badge the players kick off over. */
function buildCenterBadge() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);

  ctx.translate(S / 2, S / 2);
  ctx.strokeStyle = 'rgba(230, 246, 255, 0.5)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(0, 0, 232, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(56, 232, 176, 0.35)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 178, 0, Math.PI * 2);
  ctx.stroke();

  // stars around the rim
  ctx.fillStyle = 'rgba(230, 246, 255, 0.5)';
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * 206, Math.sin(a) * 206, i % 4 === 0 ? 7 : 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(235, 248, 255, 0.62)';
  ctx.font = 'bold 96px "Arial Black", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FC27', 0, -18);
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(56, 232, 176, 0.6)';
  ctx.fillText('NIGHT LEAGUE', 0, 62);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(4.8, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    }),
  );
  mesh.position.y = LINE_Y + 0.002;
  mesh.renderOrder = 1;
  return mesh;
}


function buildGoal(s) {
  const g = new THREE.Group();
  const gw = PITCH.goalWidth;
  const gh = PITCH.goalHeight;
  const depth = PITCH.goalDepth;
  const postMat = new THREE.MeshStandardMaterial({
    color: 0xf4fbff,
    roughness: 0.28,
    metalness: 0.5,
    emissive: 0x8fd8ff,
    emissiveIntensity: 0.22,
  });
  const r = 0.075;
  const postGeo = new THREE.CylinderGeometry(r, r, gh, 12);
  for (const z of [-gw / 2, gw / 2]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(0, gh / 2, z);
    post.castShadow = true;
    g.add(post);
  }
  const barGeo = new THREE.CylinderGeometry(r, r, gw + r * 2, 12);
  barGeo.rotateX(Math.PI / 2);
  const bar = new THREE.Mesh(barGeo, postMat);
  bar.position.set(0, gh, 0);
  bar.castShadow = true;
  g.add(bar);

  // net (back, sides, roof)
  const netTex = makeNetTexture();
  netTex.wrapS = netTex.wrapT = THREE.RepeatWrapping;
  netTex.repeat.set(gw / 1.1, gh / 1.1);
  const netMat = new THREE.MeshStandardMaterial({
    map: netTex,
    alphaMap: netTex,
    transparent: true,
    // A goal net at night is lit by the floodlights and reads clearly against
    // the dark stand behind it. At 0.55 with depthWrite off it vanished
    // entirely and the goal looked like a bare frame.
    opacity: 0.92,
    side: THREE.DoubleSide,
    color: 0xe8f6ff,
    depthWrite: false,
    roughness: 0.9,
    emissive: 0x8fc8e8,
    emissiveIntensity: 0.18,
  });

  // Nets are subdivided so the goal mesh can be rippled on impact. Kept in a
  // dedicated group so the deformation only touches the netting, not the frame.
  const net = new THREE.Group();
  g.add(net);

  const back = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh, 10, 8), netMat);
  back.position.set(s > 0 ? depth : -depth, gh / 2, 0);
  back.rotation.y = Math.PI / 2;
  net.add(back);

  for (const z of [-gw / 2, gw / 2]) {
    const side = new THREE.Mesh(new THREE.PlaneGeometry(depth, gh, 6, 8), netMat);
    side.position.set((s > 0 ? depth : -depth) / 2, gh / 2, z);
    net.add(side);
  }
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(depth, gw, 6, 10), netMat);
  roof.rotation.x = Math.PI / 2;
  roof.position.set((s > 0 ? depth : -depth) / 2, gh, 0);
  net.add(roof);

  // net frame bars
  const thin = new THREE.MeshStandardMaterial({ color: 0x9fd8ee, metalness: 0.6, roughness: 0.4 });
  for (const z of [-gw / 2, gw / 2]) {
    const bg = new THREE.CylinderGeometry(0.03, 0.03, gh, 6);
    const b = new THREE.Mesh(bg, thin);
    b.position.set(s > 0 ? depth : -depth, gh / 2, z);
    g.add(b);
  }
  const topBack = new THREE.CylinderGeometry(0.03, 0.03, gw, 6);
  topBack.rotateX(Math.PI / 2);
  const tb = new THREE.Mesh(topBack, thin);
  tb.position.set(s > 0 ? depth : -depth, gh, 0);
  g.add(tb);

  g.position.x = s * PITCH.halfL;

  // Cache each net vertex's rest position so the ripple can spring back to it.
  const rest = [];
  net.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry = o.geometry.clone();
    const pos = o.geometry.attributes.position;
    rest.push({ mesh: o, base: Float32Array.from(pos.array) });
  });

  g.userData = {
    side: s,
    depth,
    width: gw,
    height: gh,
    net,
    rest,
    // seconds of ripple left, and where along the goal the ball struck
    ripple: 0,
    hit: new THREE.Vector3(),
  };

  /**
   * Kick off a net ripple. `worldY`/`worldZ` locate the impact within the goal
   * mouth so the bulge appears where the ball actually went.
   */
  g.userData.hitNet = (worldY, worldZ) => {
    g.userData.ripple = 1;
    g.userData.hit.set(0, worldY, worldZ);
  };

  g.userData.updateNet = (dt) => {
    const u = g.userData;
    if (u.ripple <= 0) return;
    u.ripple = Math.max(0, u.ripple - dt * 0.62);
    const t = u.ripple;
    const amp = Math.sin(t * Math.PI) * 0.42 * t;
    const phase = (1 - t) * 26;

    for (const { mesh, base } of u.rest) {
      const pos = mesh.geometry.attributes.position;
      const arr = pos.array;
      for (let i = 0; i < arr.length; i += 3) {
        const bx = base[i];
        const by = base[i + 1];
        const bz = base[i + 2];
        // distance from the impact point, in the goal's local frame
        const dy = by - u.hit.y;
        const dz = bz - u.hit.z;
        const d = Math.sqrt(dy * dy + dz * dz * 0.35 + bx * bx * 0.08);
        const falloff = Math.exp(-d * 0.55);
        const wave = Math.sin(d * 2.4 - phase) * falloff * amp;
        // push the netting away from the pitch along the goal's axis
        arr[i] = bx + wave * 0.9 * Math.sign(bx || 1);
        arr[i + 1] = by + wave * 0.25;
        arr[i + 2] = bz + wave * 0.55;
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  };

  // Frame only: posts + crossbar and the net-frame bars collapse to two draws.
  // The netting is excluded — its three meshes are deformed every ripple.
  mergeStaticMeshes(g, { keep: (o) => o.parent === net });

  return g;
}



function buildFloodlights(root, cheap = false) {
  const group = new THREE.Group();
  root.add(group);
  const washes = [];
  const targets = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  const rigMat = new THREE.MeshStandardMaterial({ color: 0x1b2436, metalness: 0.6, roughness: 0.5 });
  const panelMat = new THREE.MeshBasicMaterial({ color: 0xdff2ff });

  for (const [sx, sz] of targets) {
    const x = sx * (PITCH.halfL + 24);
    const z = sz * (PITCH.halfW + 22);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 26, 8), rigMat);
    pole.position.set(x, 13, z);
    group.add(pole);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.16, 0.16), rigMat);
    arm.position.set(x, 25.4, z);
    arm.lookAt(x - sx * 10, 25.4, z - sz * 10);
    group.add(arm);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.4, 0.7), rigMat);
    housing.position.set(x - sx * 2.4, 25.2, z - sz * 2.4);
    housing.lookAt(0, 0, 0);
    group.add(housing);

    const panel = new THREE.Mesh(new THREE.PlaneGeometry(4.7, 1.9), panelMat);
    panel.position.set(x - sx * 2.6, 25.1, z - sz * 2.6);
    panel.lookAt(0, 0, 0);
    group.add(panel);

    const spot = new THREE.SpotLight(0xeaf6ff, 190, 300, Math.PI / 3.9, 0.68, 1.05);
    spot.position.set(x - sx * 2.4, 25, z - sz * 2.4);
    spot.target.position.set(0, 1, 0);
    // dynamic shadows come from the overhead rig only — four extra shadow
    // maps would cost more than they add visually
    spot.castShadow = false;
    group.add(spot);
    group.add(spot.target);
  }

  // Base illumination: a bright overhead "stadium roof" light keeps every
  // surface readable, then the four corner floods model the real rig.
  // One shadow-casting key light from high above the roof. This is what puts
  // player shadows on the grass — without it the squad looks like stickers.
  const top = new THREE.DirectionalLight(0xf4f9ff, 0.78);
  top.position.set(16, 62, 24);
  top.castShadow = true;
  top.shadow.mapSize.set(2048, 2048);
  top.shadow.camera.left = -76;
  top.shadow.camera.right = 76;
  top.shadow.camera.top = 58;
  top.shadow.camera.bottom = -58;
  top.shadow.camera.near = 1;
  top.shadow.camera.far = 170;
  top.shadow.bias = -0.0006;
  top.shadow.normalBias = 0.022;
  top.shadow.radius = 2.2;
  group.add(top);

  const hemi = new THREE.HemisphereLight(0x9cc0e8, 0x0c2018, 0.42);
  group.add(hemi);

  // Dedicated bowl fill: a soft ambient plus four downward-facing washes so the
  // seating and roof structure read at night instead of silhouetting to black.
  const bowlAmbient = new THREE.AmbientLight(0x8fb4e8, 0.3);
  group.add(bowlAmbient);

  for (const [sx, sz] of targets) {
    const wash = new THREE.SpotLight(0xcfe4ff, 40, 190, Math.PI / 2.6, 0.95, 1.4);
    wash.position.set(sx * 26, 30, sz * 26);
    wash.target.position.set(sx * 72, 12, sz * 62);
    group.add(wash);
    group.add(wash.target);
    washes.push(wash);
  }

  const fill = new THREE.DirectionalLight(0x7ea8e8, 0.2);
  fill.position.set(-26, 34, -22);
  group.add(fill);

  // Every extra light is another loop of work in every fragment shader. The
  // four corner floods and the key light carry the pitch; the decorative washes
  // and the rim fill only shape the stands, so they are the first thing to go.
  group.userData.setQuality = (low) => {
    for (const w of washes) w.visible = !low;
    fill.visible = !low;
    // With the washes off, the stands would silhouette to pure black. Ambient
    // and hemisphere light cost almost nothing and keep the bowl readable, so
    // the empty seats stay seats instead of holes in the night.
    hemi.intensity = low ? 0.95 : 0.42;
    bowlAmbient.intensity = low ? 0.62 : 0.3;
  };
  group.userData.setQuality(cheap);

  // rig poles/arms/housings and the lit panels: two draws instead of 16.
  // Lights and their targets are not meshes, so the merge leaves them alone.
  mergeStaticMeshes(group);

  return group;
}

function buildSky() {
  const geo = new THREE.SphereGeometry(420, 40, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x01030a) },
      mid: { value: new THREE.Color(0x081226) },
      bottom: { value: new THREE.Color(0x16283e) },
      glow: { value: new THREE.Color(0x2b4a6b) },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; uniform vec3 glow;
      uniform float uTime;
      varying vec3 vPos;

      // cheap value noise for the star twinkle
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

      void main() {
        vec3 dir = normalize(vPos);
        float h = dir.y;

        vec3 c = mix(bottom, mid, smoothstep(-0.06, 0.30, h));
        c = mix(c, top, smoothstep(0.22, 0.9, h));

        // City glow along the horizon: the arena is in a city, and a totally
        // black horizon reads as a void rather than a night sky.
        float horizon = 1.0 - smoothstep(-0.02, 0.22, abs(h - 0.015));
        c += glow * horizon * 0.30;

        // Two star layers at different densities so the field does not look
        // like one uniform noise pattern.
        vec2 sp = vec2(atan(dir.z, dir.x), asin(clamp(h, -1.0, 1.0)));
        float s1 = step(0.9986, hash(floor(sp * 220.0)));
        float s2 = step(0.99975, hash(floor(sp * 90.0) + 17.0));
        float twinkle = 0.72 + 0.28 * sin(uTime * 1.7 + hash(floor(sp * 220.0)) * 40.0);
        float stars = (s1 * 0.85 + s2 * 1.5) * twinkle;
        // stars only above the roof line
        c += vec3(0.88, 0.93, 1.0) * stars * smoothstep(0.12, 0.45, h);

        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  sky.userData.update = (t) => { mat.uniforms.uTime.value = t; };
  return sky;
}

/**
 * TIFO banners hanging over the back of each stand.
 *
 * Big cloth sheets with procedurally drawn club crests and slogans. They are what
 * a real ultra section looks like from a broadcast camera, and they break up the
 * regular grid of the crowd.
 */
function buildTifo(crowdMat) {
  const group = new THREE.Group();
  const HL = 52.5;
  const HW = 34;

  const slogans = ['NIGHT LEAGUE', 'ULTRAS', 'FC27', 'NORTE', 'CURVA SUD', 'FORZA'];
  const cols = [0x38e8b0, 0x7c6cff, 0xff5a7a, 0xffd166];

  const makeBannerTexture = (text, rgb, mirrored = false) => {
    const W = 512;
    const H = 256;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    // cloth base with a subtle weave
    ctx.fillStyle = '#0d1526';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`;
      ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
    }

    // colour bar
    ctx.fillStyle = rgb;
    ctx.fillRect(0, 0, W, 26);
    ctx.fillRect(0, H - 26, W, 26);
    ctx.globalAlpha = 0.16;
    ctx.fillRect(0, 26, W, H - 52);
    ctx.globalAlpha = 1;

    // slogan
    ctx.fillStyle = '#f2f7ff';
    ctx.font = 'bold 84px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, W / 2, H / 2);

    // a few star motifs
    ctx.fillStyle = rgb;
    for (let i = 0; i < 5; i++) {
      const x = 46 + i * 14;
      ctx.beginPath();
      ctx.arc(x, 13 + (i % 2) * 230, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    // The +x and -z stands face away from the pitch, so a DoubleSide banner there
    // shows its mirrored back and the slogan reads backwards from the camera.
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.x = mirrored ? -1 : 1;
    return tex;
  };

  const placements = [
    { x: 0, z: HW + 3.4, rotY: Math.PI, w: 21 },
    { x: -27, z: HW + 3.4, rotY: Math.PI, w: 14 },
    { x: 27, z: HW + 3.4, rotY: Math.PI, w: 14 },
    { x: 0, z: -(HW + 3.4), rotY: 0, w: 21 },
    { x: HL + 3.4, z: 0, rotY: -Math.PI / 2, w: 18 },
    { x: -(HL + 3.4), z: 0, rotY: Math.PI / 2, w: 18 },
  ];

  placements.forEach((pl, i) => {
    const text = slogans[i % slogans.length];
    const rgb = '#' + new THREE.Color(cols[i % cols.length]).getHexString();
    const mirrored = pl.rotY < 0;
    const tex = makeBannerTexture(text, rgb, mirrored);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0,
      side: THREE.DoubleSide,
      // A banner is cloth catching stadium light, not a light source. The
      // emissive map has to stay very low or it blows out into a solid bar.
      emissive: new THREE.Color(0xffffff),
      emissiveMap: tex,
      emissiveIntensity: 0.16,
    });
    // subtle vertical drape: subdivide so it can sag
    const h = pl.w * 0.20;
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(pl.w, h, 12, 4), mat);
    // sag the middle rows down a little, like cloth hung from a rail
    const pos = banner.geometry.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v);
      const x = pos.getX(v);
      const sag = (1 - Math.abs(x) / (pl.w / 2)) * 0.22 * (1 - (y / (h / 2) + 1) / 2);
      pos.setZ(v, sag);
    }
    banner.geometry.computeVertexNormals();
    banner.position.set(pl.x, 4.6, pl.z);
    banner.rotation.y = pl.rotY;
    group.add(banner);
    void crowdMat;
  });

  return group;
}

function buildHaze() {
  const group = new THREE.Group();
  const mat = new THREE.SpriteMaterial({
    map: makeGlowTexture('#9fd8ff'),
    color: 0xbfe6ff,
    transparent: true,
    opacity: 0.045,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });
  // Light pools drifting above the stands.
  //
  // These are camera-facing billboards up to 80m across. Placed at z = +-78 with
  // that width, the near edge reached z = 37 — inside the broadcast rig's travel
  // — and any camera that entered the quad got a full-screen grey wash. They
  // have to start beyond the back of the stand, and the half-width has to be
  // accounted for when picking that distance.
  const CAM_MAX_Z = 58; // furthest the rigs ever travel from the centre line
  for (let i = 0; i < 10; i++) {
    const s = new THREE.Sprite(mat.clone());
    const sc = 30 + Math.random() * 22; // <= 52 wide => half-width <= 26
    s.scale.set(sc, sc * 0.42, 1);
    const side = i % 2 ? 1 : -1;
    s.position.set(
      (Math.random() - 0.5) * 150,
      34 + Math.random() * 10,
      side * (CAM_MAX_Z + 26 + 14 + Math.random() * 16),
    );
    group.add(s);
  }
  return group;
}
