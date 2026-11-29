import * as THREE from 'three';
import { PITCH } from '../game/constants.js';
import { makeCrowdTexture, makeGlowTexture, makeNetTexture, makePitchTexture } from './materials.js';

const LINE_Y = 0.012;
const LINE_W = 0.16;

function lineMat() {
  return new THREE.MeshBasicMaterial({
    color: 0xe9f6ff,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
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
export function buildStadium(scene, renderer) {
  const root = new THREE.Group();
  scene.add(root);

  const HL = PITCH.halfL;
  const HW = PITCH.halfW;

  // ---------------------------------------------------------------- pitch
  const pitchGeo = new THREE.PlaneGeometry(HL * 2 + 14, HW * 2 + 12, 1, 1);
  pitchGeo.rotateX(-Math.PI / 2);
  const pitchMat = new THREE.MeshStandardMaterial({
    map: makePitchTexture(renderer),
    roughness: 0.88,
    metalness: 0.0,
    color: 0xffffff,
  });
  const pitch = new THREE.Mesh(pitchGeo, pitchMat);
  pitch.receiveShadow = true;
  root.add(pitch);

  // Outer apron (running track style dark surround)
  const apronGeo = new THREE.RingGeometry(0, 1, 4, 1);
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 118).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x0a1220, roughness: 1 }),
  );
  apron.position.y = -0.02;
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

  // ---------------------------------------------------------------- stands
  const stands = buildStands();
  root.add(stands);

  // ---------------------------------------------------------------- lights
  const lights = buildFloodlights(root);

  // ---------------------------------------------------------------- atmosphere
  root.add(buildSky());
  const haze = buildHaze();
  root.add(haze);

  return {
    root,
    pitch,
    markings,
    goals,
    boards,
    stands,
    lights,
    haze,
    goalsInfo: { gw, gh: PITCH.goalHeight },
  };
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
  const netMat = new THREE.MeshStandardMaterial({
    map: netTex,
    alphaMap: netTex,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    color: 0xdff4ff,
    depthWrite: false,
    roughness: 1,
  });

  const back = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), netMat);
  back.position.set(-depth * s * 0 + (s > 0 ? depth : -depth), gh / 2, 0);
  back.rotation.y = Math.PI / 2;
  g.add(back);

  for (const z of [-gw / 2, gw / 2]) {
    const side = new THREE.Mesh(new THREE.PlaneGeometry(depth, gh), netMat);
    side.position.set((s > 0 ? depth : -depth) / 2, gh / 2, z);
    g.add(side);
  }
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(depth, gw), netMat);
  roof.rotation.x = Math.PI / 2;
  roof.position.set((s > 0 ? depth : -depth) / 2, gh, 0);
  g.add(roof);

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
  return g;
}

function buildStands() {
  const group = new THREE.Group();
  const crowd = makeCrowdTexture();
  const HL = PITCH.halfL;
  const HW = PITCH.halfW;

  const tiers = [
    { inset: 5.2, height: 1.1, rows: 3, color: 0x101a2c },
    { inset: 9.4, height: 2.4, rows: 5, color: 0x0c1524 },
    { inset: 15.0, height: 4.2, rows: 7, color: 0x091120 },
  ];

  for (const side of [-1, 1]) {
    // long sides (north/south)
    for (const tier of tiers) {
      const z = side * (HW + tier.inset);
      const w = HL * 2 + 30 + tier.inset;
      const geo = new THREE.BoxGeometry(w, tier.height, 4.2);
      const mat = new THREE.MeshStandardMaterial({ color: tier.color, roughness: 0.9 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, tier.height / 2, z);
      mesh.receiveShadow = true;
      group.add(mesh);

      // crowd plane on top
      const cm = new THREE.Mesh(
        new THREE.PlaneGeometry(w, 4.0).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: crowd, transparent: true, opacity: 0.95, color: 0xffffff, fog: true }),
      );
      cm.position.set(0, tier.height + 0.01, z);
      group.add(cm);
    }
  }

  // ends
  for (const side of [-1, 1]) {
    for (const tier of tiers) {
      const x = side * (HL + tier.inset + 3);
      const w = HW * 2 + 26 + tier.inset;
      const geo = new THREE.BoxGeometry(4.2, tier.height, w);
      const mat = new THREE.MeshStandardMaterial({ color: tier.color, roughness: 0.9 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, tier.height / 2, 0);
      mesh.receiveShadow = true;
      group.add(mesh);
      const cm = new THREE.Mesh(
        new THREE.PlaneGeometry(4.0, w).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: crowd, transparent: true, opacity: 0.95 }),
      );
      cm.position.set(x, tier.height + 0.01, 0);
      group.add(cm);
    }
  }

  // stadium roof: a covered bowl with neon trim under the lip
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x080d18,
    roughness: 0.82,
    metalness: 0.28,
    side: THREE.DoubleSide,
  });
  const trimMat = new THREE.MeshBasicMaterial({ color: 0x2fd6b4, transparent: true, opacity: 0.5 });
  const trimMat2 = new THREE.MeshBasicMaterial({ color: 0x2f6bff, transparent: true, opacity: 0.35 });

  const ROOF_Y = 15.5;
  const innerZ = HW + 9.5;
  const outerZ = HW + 30;
  const innerX = HL + 9.5;
  const outerX = HL + 30;

  // long-side canopies, sloping slightly upward toward the crowd
  for (const side of [-1, 1]) {
    const w = outerX * 2 + 20;
    const depth = outerZ - innerZ;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w, 0.45, depth), roofMat);
    roof.position.set(0, ROOF_Y + 1.4, side * (innerZ + depth / 2));
    group.add(roof);

    const fascia = new THREE.Mesh(new THREE.BoxGeometry(w, 1.5, 0.35), roofMat);
    fascia.position.set(0, ROOF_Y + 0.7, side * innerZ);
    group.add(fascia);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, 0.1), trimMat);
    trim.position.set(0, ROOF_Y + 0.06, side * (innerZ - 0.2));
    group.add(trim);

    // floodlight strip hidden under the canopy
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.16, 0.5), trimMat2);
    strip.position.set(0, ROOF_Y - 0.1, side * (innerZ + 0.9));
    group.add(strip);

    // support columns
    for (const cx of [-outerX + 8, 0, outerX - 8]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, ROOF_Y + 1.5, 8), roofMat);
      col.position.set(cx, (ROOF_Y + 1.5) / 2, side * (innerZ + depth * 0.9));
      group.add(col);
    }
  }

  // end canopies
  for (const side of [-1, 1]) {
    const d = outerX - innerX;
    const w = outerZ * 2 + 20;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(d, 0.45, w), roofMat);
    roof.position.set(side * (innerX + d / 2), ROOF_Y + 1.4, 0);
    group.add(roof);
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.5, w), roofMat);
    fascia.position.set(side * innerX, ROOF_Y + 0.7, 0);
    group.add(fascia);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, w), trimMat);
    trim.position.set(side * (innerX - 0.2), ROOF_Y + 0.06, 0);
    group.add(trim);
  }

  return group;
}

function buildFloodlights(root) {
  const group = new THREE.Group();
  root.add(group);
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

    const spot = new THREE.SpotLight(0xeaf6ff, 120, 260, Math.PI / 4.2, 0.72, 1.1);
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
  const top = new THREE.DirectionalLight(0xf4f9ff, 0.62);
  top.position.set(18, 60, 26);
  top.castShadow = true;
  top.shadow.mapSize.set(1536, 1536);
  top.shadow.camera.left = -68;
  top.shadow.camera.right = 68;
  top.shadow.camera.top = 48;
  top.shadow.camera.bottom = -48;
  top.shadow.camera.near = 1;
  top.shadow.camera.far = 150;
  top.shadow.bias = -0.0009;
  top.shadow.normalBias = 0.03;
  group.add(top);

  const hemi = new THREE.HemisphereLight(0x9cc0e8, 0x0c2018, 0.42);
  group.add(hemi);

  const fill = new THREE.DirectionalLight(0x7ea8e8, 0.16);
  fill.position.set(-26, 34, -22);
  group.add(fill);

  return group;
}

function buildSky() {
  const geo = new THREE.SphereGeometry(420, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x03060f) },
      mid: { value: new THREE.Color(0x0a1630) },
      bottom: { value: new THREE.Color(0x102032) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 mid; uniform vec3 bottom;
      varying vec3 vPos;
      void main() {
        float h = normalize(vPos).y;
        vec3 c = mix(bottom, mid, smoothstep(-0.1, 0.35, h));
        c = mix(c, top, smoothstep(0.3, 0.95, h));
        // subtle stars
        vec3 dir = normalize(vPos);
        float star = step(0.9992, fract(sin(dot(dir.xy * 640.0, vec2(12.9898, 78.233))) * 43758.5453));
        c += star * smoothstep(0.15, 0.7, h) * 0.9;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  return sky;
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
  // light pools drifting above the stands, well outside the playing volume
  for (let i = 0; i < 10; i++) {
    const s = new THREE.Sprite(mat.clone());
    const sc = 42 + Math.random() * 40;
    s.scale.set(sc, sc * 0.42, 1);
    const side = i % 2 ? 1 : -1;
    s.position.set(
      (Math.random() - 0.5) * 150,
      22 + Math.random() * 10,
      side * (74 + Math.random() * 24),
    );
    group.add(s);
  }
  return group;
}
