import * as THREE from 'three';
import { mergeStaticMeshes } from './merge.js';

/**
 * Volumetric floodlight shafts.
 *
 * Four additive cones hanging from the pylon banks down onto the pitch. They are
 * cheap (no raymarching), fake the light scattering in the night air, and give
 * the arena genuine vertical depth — the thing a flat pitch plane can never do.
 */
export function buildLightShafts() {
  const group = new THREE.Group();

  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xbfe0ff) },
      uIntensity: { value: 0.055 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying float vH;
      varying vec3 vWorld;
      void main() {
        vH = uv.y;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uTime;
      varying float vH;
      varying vec3 vWorld;
      void main() {
        // fade out at the base and the mouth, plus a slow scroll so the haze
        // drifts rather than sitting still
        float edge = smoothstep(0.0, 0.35, vH) * (1.0 - smoothstep(0.55, 1.0, vH));
        float drift = 0.85 + 0.15 * sin(vWorld.x * 0.07 + vWorld.z * 0.05 + uTime * 0.35);
        gl_FragColor = vec4(uColor, edge * uIntensity * drift);
      }
    `,
  });

  // one shaft per pylon, angled in toward the pitch
  const positions = [
    [-86, -64],
    [-86, 64],
    [86, -64],
    [86, 64],
  ];

  for (const [x, z] of positions) {
    // a tall cone: wide mouth at the lamp bank, narrow foot on the grass
    const geo = new THREE.CylinderGeometry(3.2, 13, 46, 20, 1, true);
    geo.translate(0, -23, 0);
    const mesh = new THREE.Mesh(geo, shaftMat.clone());
    mesh.position.set(x * 0.82, 44, z * 0.82);
    // lean the cone so it lands on the penalty area
    mesh.lookAt(0, 0, 0);
    mesh.rotateX(Math.PI / 2);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);
  }

  group.userData.update = (t) => {
    for (const m of group.children) m.material.uniforms.uTime.value = t;
  };

  return group;
}

/**
 * Night rain: two-vertex streaks in a GPU-wrapped volume around the bowl.
 *
 * Each drop's two ends share one wrapped base height so the streak never
 * stretches — the length is a constant offset applied after the wrap. Cheap
 * enough to run alongside the crowd and the shafts, and it is the single
 * strongest cue that this is a floodlit winter night.
 */
export function buildRain(count = 1500) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 2 * 3);
  const len = new Float32Array(count * 2);
  const speed = new Float32Array(count * 2);
  const H = 62;

  for (let i = 0; i < count; i++) {
    const x = (Math.random() - 0.5) * 240;
    const y = Math.random() * H;
    const z = (Math.random() - 0.5) * 210;
    const l = 0.35 + Math.random() * 0.55;
    const a = i * 6;
    pos[a] = x;
    pos[a + 1] = y;
    pos[a + 2] = z;
    pos[a + 3] = x;
    pos[a + 4] = y;
    pos[a + 5] = z;
    len[i * 2] = 0;
    len[i * 2 + 1] = -l;
    const sp = 17 + Math.random() * 13;
    speed[i * 2] = sp;
    speed[i * 2 + 1] = sp;
  }

  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aLen', new THREE.BufferAttribute(len, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uHeight: { value: H },
      uColor: { value: new THREE.Color(0xbcd8ff) },
    },
    vertexShader: /* glsl */ `
      attribute float aLen;
      attribute float aSpeed;
      uniform float uTime;
      uniform float uHeight;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        // wrap the shared base height, then offset the lower end of the streak
        float base = mod(p.y - uTime * aSpeed, uHeight);
        p.y = base + aLen;
        // a little wind shear
        p.x += sin(uTime * 0.35 + p.z * 0.09) * 0.6;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vAlpha = clamp(1.0 - (-mv.z) / 260.0, 0.1, 1.0);
        // fades out very close to the lens, where a streak becomes a white bar
        vAlpha *= smoothstep(1.5, 8.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        gl_FragColor = vec4(uColor, vAlpha * 0.16);
      }
    `,
  });

  // LineSegments rather than Points: drops need to be streaks to read at speed.
  const rain = new THREE.LineSegments(geo, mat);
  rain.frustumCulled = false;
  rain.renderOrder = 4;
  rain.userData.update = (t) => { mat.uniforms.uTime.value = t; };
  return rain;
}

/**
 * A cluster of floating dust motes in the floodlight beams — the small detail
 * that sells "huge dark room with lights in it".
 */
export function buildMotes(count = 260) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 190;
    pos[i * 3 + 1] = Math.random() * 34 + 1;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 170;
    seed[i] = Math.random() * 6.283;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xcfe6ff) } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      varying float vA;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.22 + aSeed) * 2.6;
        p.x += cos(uTime * 0.14 + aSeed * 1.7) * 2.2;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(46.0 / -mv.z, 1.0, 4.5);
        vA = 0.25 + 0.75 * (0.5 + 0.5 * sin(uTime * 0.9 + aSeed * 3.1));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vA;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = dot(d, d);
        if (r > 0.25) discard;
        gl_FragColor = vec4(uColor, (1.0 - r * 4.0) * vA * 0.5);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.userData.update = (t) => { mat.uniforms.uTime.value = t; };
  return points;
}

/**
 * The big centre-hung scoreboard. Reads as broadcast furniture and gives the
 * bowl a focal point above the pitch.
 */
export function buildScoreboard() {
  const group = new THREE.Group();

  const body = new THREE.MeshStandardMaterial({
    color: 0x0d1422,
    roughness: 0.55,
    metalness: 0.6,
  });
  // Screens are single-sided and face outward. DoubleSide plus a transparent
  // frame made the whole board look hollow from the aerial intro camera: you
  // could see straight through into the far screen's back.
  const screenMat = new THREE.MeshBasicMaterial({ color: 0x0a1a18, side: THREE.FrontSide });

  const size = 15;
  const H = size * 0.62;
  const box = new THREE.Mesh(new THREE.BoxGeometry(size, H, size), body);
  group.add(box);

  const faces = [
    { pos: [0, 0, size / 2 + 0.06], rot: [0, 0, 0] },
    { pos: [0, 0, -size / 2 - 0.06], rot: [0, Math.PI, 0] },
    { pos: [size / 2 + 0.06, 0, 0], rot: [0, Math.PI / 2, 0] },
    { pos: [-size / 2 - 0.06, 0, 0], rot: [0, -Math.PI / 2, 0] },
  ];
  // shared: sixteen bezel bars collapse into one draw after the merge below
  const bezelMat = new THREE.MeshBasicMaterial({ color: 0x2fe6c0, transparent: true, opacity: 0.5 });
  for (const f of faces) {
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.92, size * 0.54), screenMat);
    screen.position.set(...f.pos);
    screen.rotation.set(...f.rot);
    group.add(screen);

    // Neon bezel drawn as four thin bars around the screen edge.
    const W = size * 0.94;
    const HH = size * 0.56;
    const right = new THREE.Vector3(...f.rot).lengthSq() >= 0;
    void right;
    for (const [bw, bh, bx, by] of [
      [W, 0.1, 0, HH / 2],
      [W, 0.1, 0, -HH / 2],
      [0.1, HH, -W / 2, 0],
      [0.1, HH, W / 2, 0],
    ]) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), bezelMat);
      bar.position.set(...f.pos);
      bar.rotation.set(...f.rot);
      // offset the bar within the face's own plane
      bar.translateX(bx);
      bar.translateY(by);
      group.add(bar);
    }
  }

  // suspension cables
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x1a2233, metalness: 0.7, roughness: 0.5 });
  for (const [dx, dz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 20, 6), cableMat);
    cable.position.set(dx * size * 0.36, size * 0.31 + 10, dz * size * 0.36);
    group.add(cable);
  }

  group.position.set(0, 34, 0);
  // 25 static pieces (box, screens, bezels, cables) → four draws. The screens
  // animate through `screenMat`, which the merged mesh still shares.
  mergeStaticMeshes(group);
  group.userData.screenMat = screenMat;
  return group;
}
