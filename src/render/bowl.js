import * as THREE from 'three';
import { mergeStaticMeshes } from './merge.js';

/**
 * A stadium bowl, not a fence.
 *
 * The old arena was three shallow boxes ~4m tall, so the broadcast camera looked
 * clean over the top of everything and the frame was all grass. This builds a
 * proper multi-tier rake: the seating rises steeply away from the touchline,
 * filled with instanced crowd, capped by a cantilevered roof and a lit fascia.
 * From pitch level you now see a wall of people and sky above them.
 *
 * All four sides are generated from one corner-aware path so the stands meet
 * cleanly at the ends instead of overlapping boxes.
 */

// Geometry of the bowl, in metres out from the touchline.
const BANK_START = 2.6; // first row sits just beyond the boards
const BANK_DEPTH = 27; // horizontal run of the seating rake
const BANK_RISE = 21.0; // how high the back row sits
const WALK_WIDTH = 3.0; // concourse at the top
const ROOF_HEIGHT = 23.5;

/**
 * A raked seating deck extruded along one straight side.
 *
 * The deck is a triangular prism: a vertical face at the front, a sloped face
 * carrying the crowd, and a flat top. We build it as a custom BufferGeometry so
 * the profile is exact rather than a stack of boxes.
 */
function rakeDeck({ length, start, rise, depth }) {
  const h = start;
  const w = length / 2;

  const g = new THREE.BufferGeometry();
  // profile points in (out, up): front-bottom, back-bottom, back-top, front-top
  const p = [
    [0, 0],
    [depth, 0],
    [depth, rise],
    [0, h],
  ];
  const verts = [];
  const norms = [];
  const uv = [];

  // front face (vertical-ish): p0 -> p3
  const faces = [
    [0, 3, 2, 1], // front slope (the seating surface)
    [1, 2, 2, 1], // filler, replaced below
  ];

  // Build the sloped seating surface: from (0, h) to (depth, rise)
  const slope = [
    [-w, h, 0],
    [w, h, 0],
    [w, rise, depth],
    [-w, rise, depth],
  ];
  // quad
  pushQuad(verts, norms, uv, slope[0], slope[1], slope[2], slope[3], [0, 1, 0]);

  // front vertical face (the wall below the front row)
  pushQuad(
    verts,
    norms,
    uv,
    [-w, 0, 0],
    [w, 0, 0],
    [w, h, 0],
    [-w, h, 0],
    [0, 0, -1],
  );

  // back wall
  pushQuad(
    verts,
    norms,
    uv,
    [w, 0, depth],
    [-w, 0, depth],
    [-w, rise, depth],
    [w, rise, depth],
    [0, 0, 1],
  );

  // top deck
  pushQuad(
    verts,
    norms,
    uv,
    [-w, rise, depth],
    [w, rise, depth],
    [w, rise, depth + 1.2],
    [-w, rise, depth + 1.2],
    [0, 1, 0],
  );

  // end caps
  pushQuad(
    verts,
    norms,
    uv,
    [-w, 0, 0],
    [-w, h, 0],
    [-w, rise, depth],
    [-w, 0, depth],
    [-1, 0, 0],
  );
  pushQuad(
    verts,
    norms,
    uv,
    [w, 0, depth],
    [w, rise, depth],
    [w, h, 0],
    [w, 0, 0],
    [1, 0, 0],
  );

  void faces;
  void p;

  // group 0 = structural faces, group 1 = the two end caps (24 verts, 8 tris).
  // These caps face down the pitch and are what shows as a pale slab at the
  // edges of a broadcast frame, so they get the crowd texture instead.
  const total = verts.length / 3;
  const capVerts = 24;
  g.addGroup(0, total - capVerts, 0);
  g.addGroup(total - capVerts, capVerts, 1);

  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function pushQuad(verts, norms, uv, a, b, c, d, n) {
  const tri = (p1, p2, p3, uv1, uv2, uv3) => {
    verts.push(...p1, ...p2, ...p3);
    for (let i = 0; i < 3; i++) norms.push(...n);
    uv.push(...uv1, ...uv2, ...uv3);
  };
  tri(a, b, c, [0, 0], [1, 0], [1, 1]);
  tri(a, c, d, [0, 0], [1, 1], [0, 1]);
}

/**
 * Raked seating is one deck per side. The corners are filled with wedge decks so
 * the bowl closes without gaps.
 */
function buildBowl(crowdMat) {
  const group = new THREE.Group();
  const HL = 52.5;
  const HW = 34;

  const concrete = new THREE.MeshStandardMaterial({
    color: 0x161d30,
    roughness: 0.95,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  const sides = [
    // long sides: run along x, deck extends +z
    { len: HL * 2 + 44, pos: [0, 0, HW + BANK_START], rotY: 0, key: 'n' },
    { len: HL * 2 + 44, pos: [0, 0, -(HW + BANK_START)], rotY: Math.PI, key: 's' },
    // ends: run along z
    { len: HW * 2 + 44, pos: [HL + BANK_START, 0, 0], rotY: -Math.PI / 2, key: 'e' },
    { len: HW * 2 + 44, pos: [-(HL + BANK_START), 0, 0], rotY: Math.PI / 2, key: 'w' },
  ];

  for (const s of sides) {
    const geo = rakeDeck({
      length: s.len,
      start: 0.8,
      rise: BANK_RISE,
      depth: BANK_DEPTH,
    });
    const mesh = new THREE.Mesh(geo, [concrete, crowdMat]);
    mesh.position.set(...s.pos);
    mesh.rotation.y = s.rotY;
    mesh.receiveShadow = true;
    group.add(mesh);


    // crowd deck: a second mesh sharing the exact slope, so instanced people sit
    // on the rake. Offset a hair above the concrete to avoid z-fighting.
    const seat = new THREE.Mesh(geo.clone(), crowdMat);
    seat.position.set(...s.pos);
    seat.rotation.y = s.rotY;
    seat.scale.y = 1.001;
    seat.renderOrder = 2;
    group.add(seat);
  }

  // ---------------------------------------------------------- corner infill
  // Wrap the seating in a continuous dark wall so the blank grey end-caps of the
  // rake are never visible from the pitch.
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x0e1728,
    roughness: 0.95,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  // shared so the four boards / four strips can merge into one draw each
  const boardMat = new THREE.MeshBasicMaterial({ color: 0x1d5cff, transparent: true, opacity: 0.55 });
  const stripMat = new THREE.MeshBasicMaterial({ color: 0x2fe6c0, transparent: true, opacity: 0.5 });
  const wallH = 5.5;
  const perimX = HL + BANK_START + 1;
  const perimZ = HW + BANK_START + 1;
  const walls = [
    { w: perimX * 2, pos: [0, wallH / 2, perimZ], rotY: 0 },
    { w: perimX * 2, pos: [0, wallH / 2, -perimZ], rotY: 0 },
    { w: perimZ * 2, pos: [perimX, wallH / 2, 0], rotY: Math.PI / 2 },
    { w: perimZ * 2, pos: [-perimX, wallH / 2, 0], rotY: Math.PI / 2 },
  ];
  for (const wl of walls) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(wl.w, wallH), wallMat);
    wall.position.set(...wl.pos);
    wall.rotation.y = wl.rotY;
    wall.receiveShadow = true;
    group.add(wall);

    // advertising hoarding band at eye level
    const board = new THREE.Mesh(new THREE.PlaneGeometry(wl.w, 1.5), boardMat);
    board.position.set(wl.pos[0], 1.1, wl.pos[2]);
    board.rotation.y = wl.rotY;
    // nudge the board just inside the wall
    const nudge = 0.06;
    if (Math.abs(wl.pos[2]) > 1) board.position.z -= Math.sign(wl.pos[2]) * nudge;
    else board.position.x -= Math.sign(wl.pos[0]) * nudge;
    group.add(board);

    // neon strip along the top of the wall
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(wl.w, 0.12), stripMat);
    strip.position.set(wl.pos[0], wallH - 0.15, wl.pos[2]);
    strip.rotation.y = wl.rotY;
    if (Math.abs(wl.pos[2]) > 1) strip.position.z -= Math.sign(wl.pos[2]) * nudge;
    else strip.position.x -= Math.sign(wl.pos[0]) * nudge;
    group.add(strip);
  }

  // Collapse the static furniture (walls, hoardings, strips, seat decks) into
  // one draw each. The multi-material rake decks are left alone on purpose —
  // their groups are separate draws anyway.
  mergeStaticMeshes(group);

  return group;
}

/** One instanced crowd: thousands of tiny people on the rake, shader-swapped. */
function buildCrowdInstance(count, palette) {
  const geo = new THREE.PlaneGeometry(0.5, 0.92);
  geo.translate(0, 0.46, 0);

  // Allocate the per-instance attributes up front with sane non-zero defaults.
  // Adding them later means the shader is compiled before they exist and every
  // instance reads 0 — which silently renders nothing.
  const zeros = new Float32Array(count);
  const one = new Float32Array(count).fill(1);
  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(
    Array.from({ length: count }, () => Math.random() * 6.2831)), 1));
  geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(
    Array.from({ length: count }, () => Math.floor(Math.random() * 8))), 1));
  geo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(new Float32Array(
    Array.from({ length: count }, () => 1.3 + Math.random() * 2.4)), 1));
  void zeros; void one;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPalette: { value: palette },
      // 0 = quiet, 1 = bedlam. Driven by the match: shots, saves, goals.
      uExcite: { value: 0 },
    },
    side: THREE.DoubleSide,
    transparent: true,
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aTint;
      attribute float aSpeed;
      varying float vPhase;
      varying float vTint;
      varying float vLift;
      varying vec2 vUv;
      varying float vFade;
      uniform float uTime;
      uniform float uExcite;
      void main() {
        vPhase = aPhase;
        vTint = aTint;
        vUv = uv;
        // everyone bobs out of sync; excitement speeds them up and lifts them
        // out of their seats when the ball is near the box
        float bob = sin(uTime * aSpeed * (1.0 + uExcite * 1.1) + aPhase * 6.2831)
          * (0.5 + uExcite * 0.34) + 0.5;
        vLift = bob;
        vec3 p = position;
        p.y += bob * (0.16 + uExcite * 0.1);
        // A raw ShaderMaterial does NOT apply the instance matrix on its own —
        // without this every spectator renders stacked at the world origin.
        vec4 world = instanceMatrix * vec4(p, 1.0);
        // fade out with distance from the camera so the far tier softens
        vec4 mv = modelViewMatrix * world;
        vFade = 1.0 - smoothstep(90.0, 230.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPalette[8];
      uniform float uExcite;
      varying float vPhase;
      varying float vTint;
      varying float vLift;
      varying vec2 vUv;
      varying float vFade;

      void main() {
        int idx = int(clamp(vTint, 0.0, 7.0));
        vec3 c = uPalette[0];
        if (idx == 1) c = uPalette[1];
        else if (idx == 2) c = uPalette[2];
        else if (idx == 3) c = uPalette[3];
        else if (idx == 4) c = uPalette[4];
        else if (idx == 5) c = uPalette[5];
        else if (idx == 6) c = uPalette[6];
        else c = uPalette[7];

        // Body silhouette. A plain quad reads as confetti from the broadcast
        // camera and as a bare rectangle up close; carving a head, torso and
        // shoulders out of it costs almost nothing and makes the stand look
        // like people.
        float x = vUv.x * 2.0 - 1.0;   // -1..1 across the seat
        float y = vUv.y;               //  0..1 up the figure
        float body = step(abs(x), 0.74) * step(0.02, y) * step(y, 0.70);
        // shoulders taper in slightly at the bottom
        body *= step(abs(x) * (0.92 + y * 0.18), 0.80);
        // head
        float head = 1.0 - step(0.30, length(vec2(x, (y - 0.845) * 1.28)));
        float mask = max(body, head);
        // soft edge so the silhouette is not aliased at distance
        if (mask < 0.5) discard;

        // Ambient occlusion between rows: dark at the base, brighter near the
        // shoulders. Without this the crowd reads as a flat field of confetti.
        float ao = smoothstep(0.0, 0.9, vLift);
        c *= 0.62 + ao * 0.42;
        // head gets a touch more light than the torso
        c *= mix(1.0, 1.18, head);
        // phone flashes, and a lot more of them when the crowd is up
        c += vec3(0.9, 0.95, 1.0) * step(0.9965 - uExcite * 0.004, fract(vPhase * 31.7));

        // fade the very back rows so the stand does not end in a hard edge
        gl_FragColor = vec4(c, vFade);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

/**
 * Fill the rake with instanced spectators.
 *
 * Rows are laid out in the deck's local frame (x along the side, z outward) so
 * the same routine fills all four sides. We jitter rows so it does not read as a
 * grid, and skip a few seats to leave aisles.
 */
function populateCrowd(mesh, side, rows, perRow, rand) {
  const HL = 52.5;
  const HW = 34;
  const seatPad = 0.9;
  let i = 0;

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);

  const halfLen = side === 'n' || side === 's' ? HL + 22 : HW + 22;

  // The rake deck spans from BANK_START to BANK_START + BANK_DEPTH and rises to
  // BANK_RISE. Derive both out and up from one parameter so the spectators stay
  // ON the deck. Using (r+1)/rows here pushed the back row 1.8m past the top of
  // the rake, so the crowd floated above the roofline.
  const railInset = 0.9;
  for (let r = 0; r < rows; r++) {
    const t = r / Math.max(1, rows - 1);
    const out = BANK_START + railInset + t * (BANK_DEPTH - railInset - 0.6);
    const up = 0.85 + ((out - BANK_START) / BANK_DEPTH) * BANK_RISE;

    // leave aisles every ~14 seats
    for (let c = 0; c < perRow; c++) {
      if (i >= mesh.count) break;
      if (c % 30 === 0) continue; // aisle gap

      const along = -halfLen + (c / (perRow - 1)) * halfLen * 2;
      const jitterA = (rand() - 0.5) * 0.35;
      const jitterU = (rand() - 0.5) * 0.12;

      if (side === 'n') pos.set(along + jitterA, up + jitterU, HW + out);
      else if (side === 's') pos.set(along + jitterA, up + jitterU, -(HW + out));
      else if (side === 'e') pos.set(HL + out, up + jitterU, along + jitterA);
      else pos.set(-(HL + out), up + jitterU, along + jitterA);

      // all spectators face the pitch
      if (side === 'n') quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      else if (side === 's') quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0);
      else if (side === 'e') quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
      else quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);

      const s = seatPad * (0.85 + rand() * 0.3);
      scale.set(s, s, s);
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);
      i++;
    }
  }
  mesh.count = i;
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function randAt(seed) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

/**
 * Cantilevered roof over the bowl, with the lit fascia that makes a night
 * stadium read as a night stadium.
 */
function buildRoof() {
  const group = new THREE.Group();
  const HL = 52.5;
  const HW = 34;

  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x0b1120,
    roughness: 0.72,
    metalness: 0.35,
    side: THREE.DoubleSide,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x11182a,
    roughness: 0.62,
    metalness: 0.55,
  });
  const neon = new THREE.MeshBasicMaterial({ color: 0x2fe6c0, transparent: true, opacity: 0.85 });
  const neon2 = new THREE.MeshBasicMaterial({ color: 0x2f7bff, transparent: true, opacity: 0.6 });
  // shared: 30 gantry lamps collapse into one draw after the merge below
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xdff2ff });

  const innerOut = BANK_START + 1.5;
  const roofDepth = BANK_DEPTH + 10;
  const roofW = { long: HL * 2 + 52, short: HW * 2 + 52 };

  for (const side of [-1, 1]) {
    // long side canopy
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(roofW.long, 0.5, roofDepth),
      roofMat,
    );
    roof.position.set(0, ROOF_HEIGHT, side * (HW + innerOut + roofDepth / 2 - 2));
    roof.rotation.x = side * 0.055;
    group.add(roof);

    // fascia, right above the back row
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(roofW.long, 2.6, 0.4), roofMat);
    fascia.position.set(0, ROOF_HEIGHT - 1.3, side * (HW + innerOut));
    group.add(fascia);

    // neon trim lines on the fascia
    for (const [y, mat] of [
      [ROOF_HEIGHT - 0.15, neon],
      [ROOF_HEIGHT - 2.5, neon2],
    ]) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(roofW.long, 0.09, 0.08), mat);
      trim.position.set(0, y, side * (HW + innerOut - 0.22));
      group.add(trim);
    }

    // lighting gantry under the roof lip — a visible source for the pitch light
    const gantry = new THREE.Mesh(new THREE.BoxGeometry(roofW.long * 0.96, 0.3, 1.4), steelMat);
    gantry.position.set(0, ROOF_HEIGHT - 3.4, side * (HW + innerOut + 2.4));
    group.add(gantry);
    for (let i = -7; i <= 7; i++) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 0.8), lampMat);
      lamp.position.set(i * 7.2, ROOF_HEIGHT - 3.62, side * (HW + innerOut + 2.4));
      group.add(lamp);
    }

    // vertical steel columns holding the roof
    for (const cx of [-roofW.long / 2 + 9, -14, 14, roofW.long / 2 - 9]) {
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.42, ROOF_HEIGHT, 10),
        steelMat,
      );
      col.position.set(cx, ROOF_HEIGHT / 2, side * (HW + innerOut + roofDepth - 6));
      group.add(col);
    }
  }

  // end canopies
  for (const side of [-1, 1]) {
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(roofDepth, 0.5, roofW.short),
      roofMat,
    );
    roof.position.set(side * (HL + innerOut + roofDepth / 2 - 2), ROOF_HEIGHT, 0);
    roof.rotation.z = -side * 0.055;
    group.add(roof);

    const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.6, roofW.short), roofMat);
    fascia.position.set(side * (HL + innerOut), ROOF_HEIGHT - 1.3, 0);
    group.add(fascia);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, roofW.short), neon);
    trim.position.set(side * (HL + innerOut - 0.22), ROOF_HEIGHT - 0.15, 0);
    group.add(trim);

    for (const cz of [-roofW.short / 2 + 9, -12, 12, roofW.short / 2 - 9]) {
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.42, ROOF_HEIGHT, 10),
        steelMat,
      );
      col.position.set(side * (HL + innerOut + roofDepth - 6), ROOF_HEIGHT / 2, cz);
      group.add(col);
    }
  }

  // ~60 static pieces → a handful of draws (roof, fascia, trims, steel, lamps)
  mergeStaticMeshes(group);
  return group;
}

/**
 * Four floodlight pylons behind the corners — the classic silhouette that says
 * "stadium" from any angle.
 */
function buildPylons() {
  const group = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x1a2233,
    roughness: 0.55,
    metalness: 0.6,
  });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xf2f9ff });
  // shared so the four backing halos merge into one draw
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xbfe4ff,
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const H = 44;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * (52.5 + 34);
      const pz = sz * (34 + 30);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.95, H, 10), steelMat);
      mast.position.set(px, H / 2, pz);
      group.add(mast);

      // lamp bank: a rack facing the pitch
      const rack = new THREE.Group();
      rack.position.set(px, H, pz);
      rack.lookAt(0, 0, 0);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(9, 5, 0.35), steelMat);
      rack.add(frame);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 6; c++) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.1, 0.2), glowMat);
          lamp.position.set(-3.6 + c * 1.45, -1.6 + r * 1.6, 0.26);
          rack.add(lamp);
        }
      }
      // backing glow so the bank reads from a distance
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(13, 9), haloMat);
      halo.position.z = 0.3;
      rack.add(halo);
      group.add(rack);
    }
  }

  // masts+frames, lamp banks and halos each collapse to a single draw
  mergeStaticMeshes(group);
  return group;
}


/**
 * The outside of the stadium.
 *
 * Everything above the ground plane was built for the inside: raked decks, a
 * roof, pylons. Seen from any wide or aerial camera the whole thing read as a
 * black slab floating in space, with the roof columns hanging in mid-air below
 * it. This closes the volume: a concourse facade running right round the bowl,
 * a lit band at roof height and columns that actually reach the ground.
 */
function buildExterior() {
  const group = new THREE.Group();
  const HL = 52.5;
  const HW = 34;

  // Footprint sits just outside the back of the seating rake.
  const halfX = HL + BANK_START + BANK_DEPTH + 3;
  const halfZ = HW + BANK_START + BANK_DEPTH + 3;
  const H = ROOF_HEIGHT; // facade rises to the roof line

  const facadeMat = new THREE.MeshStandardMaterial({
    color: 0x0a101d,
    roughness: 0.88,
    metalness: 0.22,
    side: THREE.DoubleSide,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0e1c2e,
    roughness: 0.28,
    metalness: 0.65,
    emissive: 0x16324f,
    emissiveIntensity: 0.5,
  });
  // shared so the four neon lines merge into one draw
  const trimMat = new THREE.MeshBasicMaterial({ color: 0x2fe6c0, transparent: true, opacity: 0.6 });

  // Four facade walls, each with a band of lit glazing at concourse level so the
  // exterior is not a black cube at night.
  const walls = [
    { w: halfX * 2, pos: [0, H / 2, halfZ], rotY: 0 },
    { w: halfX * 2, pos: [0, H / 2, -halfZ], rotY: 0 },
    { w: halfZ * 2, pos: [halfX, H / 2, 0], rotY: Math.PI / 2 },
    { w: halfZ * 2, pos: [-halfX, H / 2, 0], rotY: Math.PI / 2 },
  ];
  for (const wl of walls) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(wl.w, H), facadeMat);
    wall.position.set(...wl.pos);
    wall.rotation.y = wl.rotY;
    group.add(wall);

    // glazing band
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(wl.w * 0.94, 3.2), glassMat);
    glass.position.set(wl.pos[0], 7.4, wl.pos[2]);
    glass.rotation.y = wl.rotY;
    const n = Math.abs(wl.pos[2]) > 1 ? Math.sign(wl.pos[2]) : 0;
    if (n) glass.position.z -= n * 0.15;
    else glass.position.x -= Math.sign(wl.pos[0]) * 0.15;
    group.add(glass);

    // neon line under the roof, matching the trim inside
    const trim = new THREE.Mesh(new THREE.PlaneGeometry(wl.w, 0.22), trimMat);
    trim.position.set(wl.pos[0], H - 1.2, wl.pos[2]);
    trim.rotation.y = wl.rotY;
    if (n) trim.position.z -= n * 0.15;
    else trim.position.x -= Math.sign(wl.pos[0]) * 0.15;
    group.add(trim);
  }

  // Corner returns so the four walls meet cleanly.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, H + 1.2, 1.4),
        facadeMat,
      );
      post.position.set(sx * halfX, (H + 1.2) / 2, sz * halfZ);
      group.add(post);
    }
  }

  // Ground slab so there is no void under the building.
  const slab = new THREE.Mesh(
    new THREE.PlaneGeometry(halfX * 2.6, halfZ * 2.6),
    new THREE.MeshStandardMaterial({ color: 0x0e1725, roughness: 0.9, metalness: 0.1 }),
  );
  slab.rotation.x = -Math.PI / 2;
  slab.position.y = -0.4;
  group.add(slab);

  // walls + corner posts, glazing band and neon trim: four draws instead of 13
  mergeStaticMeshes(group);
  return group;
}


/**
 * Corner wedges: the four gaps between the side decks and the end decks.
 *
 * The rake is built as four independent decks, and because the ends are shorter
 * than the sides, the inner corner of each intersection is cut away. From ground
 * level the perimeter wall hides it, but from the aerial intro camera those four
 * notches are glaring black holes right where the crowd should be densest.
 *
 * Each wedge is a filled triangle fanned from the corner point along the rake,
 * so it continues the seating slope rather than sitting flat.
 */
function buildCornerWedges(crowdMat) {
  const group = new THREE.Group();
  const HL = 52.5;
  const HW = 34;

  // The deck inner edges, matching buildBowl's side positions.
  const innerX = HL + BANK_START;
  const innerZ = HW + BANK_START;
  const OUT = BANK_DEPTH; // run of the rake
  const RISE = BANK_RISE;

  const concrete = new THREE.MeshStandardMaterial({
    color: 0x161d30,
    roughness: 0.95,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  // A wedge quad: from the corner of the inner edge, out along both axes to the
  // back of the rake, following the same slope.
  const makeWedge = (sx, sz) => {
    // Four corners of the wedge in world space:
    //  A: inner corner (on the pitch side)
    //  B: out along x only
    //  C: out along z only
    const A = [sx * innerX, 0.8, sz * innerZ];
    const B = [sx * (innerX + OUT), RISE, sz * innerZ];
    const C = [sx * innerX, RISE, sz * (innerZ + OUT)];
    const pos = new Float32Array([...A, ...B, ...C]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, [concrete, crowdMat]);
  };

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(makeWedge(sx, sz));
    }
  }
  return group;
}

export { buildBowl, buildCrowdInstance, populateCrowd, buildRoof, buildPylons, buildExterior, buildCornerWedges, randAt };
export const BANK = { BANK_START, BANK_DEPTH, BANK_RISE, ROOF_HEIGHT };
