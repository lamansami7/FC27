import * as THREE from 'three';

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
  const screenMat = new THREE.MeshBasicMaterial({ color: 0x0a1a18 });

  // four screens in a cube, hung from the roof
  const size = 15;
  const box = new THREE.Mesh(new THREE.BoxGeometry(size, size * 0.62, size), body);
  group.add(box);

  const faces = [
    { pos: [0, 0, size / 2 + 0.06], rot: [0, 0, 0] },
    { pos: [0, 0, -size / 2 - 0.06], rot: [0, Math.PI, 0] },
    { pos: [size / 2 + 0.06, 0, 0], rot: [0, Math.PI / 2, 0] },
    { pos: [-size / 2 - 0.06, 0, 0], rot: [0, -Math.PI / 2, 0] },
  ];
  for (const f of faces) {
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.92, size * 0.54), screenMat);
    screen.position.set(...f.pos);
    screen.rotation.set(...f.rot);
    group.add(screen);

    // neon frame
    const frame = new THREE.Mesh(
      new THREE.PlaneGeometry(size * 0.95, size * 0.57),
      new THREE.MeshBasicMaterial({ color: 0x2fe6c0, transparent: true, opacity: 0.5 }),
    );
    frame.position.set(...f.pos);
    frame.rotation.set(...f.rot);
    frame.scale.setScalar(1.02);
    group.add(frame);
  }

  // suspension cables
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x1a2233, metalness: 0.7, roughness: 0.5 });
  for (const [dx, dz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 20, 6), cableMat);
    cable.position.set(dx * size * 0.36, size * 0.31 + 10, dz * size * 0.36);
    group.add(cable);
  }

  group.position.set(0, 34, 0);
  group.userData.screenMat = screenMat;
  return group;
}
