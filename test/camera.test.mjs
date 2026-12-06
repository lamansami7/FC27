/**
 * Camera regression tests.
 *
 * Exercises src/render/camera.js headlessly (Three.js loads without a GPU in
 * Node): cycleMode, setMode, screenToPitch. src/render/camera.js has no DOM
 * dependency and constructs a real Three.js camera, so it is testable here.
 */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MatchCamera } from '../src/render/camera.js';
import { CAMERA_MODES } from '../src/game/constants.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

function makeCamera() {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1000);
  const scene = new THREE.Scene();
  const cam = new MatchCamera(camera, scene);
  return { cam, camera };
}

test('cycleMode cycles through all 4 modes in order', () => {
  const { cam } = makeCamera();
  const order = [];
  for (let i = 0; i < 8; i++) {
    order.push(cam.cycleMode());
  }
  // starts at broadcast, then tv, closeup, player, broadcast, ...
  const expected = ['tv', 'closeup', 'player', 'broadcast', 'tv', 'closeup', 'player', 'broadcast'];
  assert.deepEqual(order, expected, 'cycles broadcast -> tv -> closeup -> player -> repeat');
  // every one of the 4 modes appears
  const modes = new Set(order);
  for (const m of CAMERA_MODES.map((c) => c.id)) {
    assert.ok(modes.has(m), `mode ${m} reached`);
  }
});

test('setMode ignores unknown modes', () => {
  const { cam, camera } = makeCamera();
  const beforeMode = cam.mode;
  const beforeFov = camera.fov;
  cam.setMode('not-a-mode');
  assert.equal(cam.mode, beforeMode, 'unknown mode is ignored');
  assert.equal(camera.fov, beforeFov, 'fov unchanged for unknown mode');
});

test('setMode switches to a known mode and applies fov', () => {
  const { cam, camera } = makeCamera();
  cam.setMode('player');
  assert.equal(cam.mode, 'player');
  assert.equal(camera.fov, 55, 'player preset fov applied');
  cam.setMode('tv');
  assert.equal(cam.mode, 'tv');
  assert.equal(camera.fov, 42, 'tv preset fov applied');
});

test('screenToPitch returns a unit (never exceeding unit) vector', () => {
  const { cam } = makeCamera();
  const dirs = [
    { x: 0, z: -1 }, // straight forward
    { x: 1, z: 0 }, // straight right
    { x: 0, z: 1 }, // straight back
    { x: -1, z: 0 }, // straight left
    { x: 0.7, z: -0.7 }, // diagonal (sub-unit input -> unit-ish)
    { x: 2, z: -2 }, // large input -> normalized to unit
  ];
  for (const d of dirs) {
    const out = cam.screenToPitch(d.x, d.z);
    const mag = Math.hypot(out.x, out.z);
    assert.ok(mag <= 1.000001, `magnitude <= 1 for (${d.x},${d.z}), got mag ${mag}`);
    // inputs with magnitude >= 1 come out exactly unit
    if (Math.hypot(d.x, d.z) >= 1) {
      assert.ok(Math.abs(mag - 1) < 1e-6, `unit for (${d.x},${d.z}), got mag ${mag}`);
    }
  }
  // zero input -> zero vector
  const zero = cam.screenToPitch(0, 0);
  assert.equal(zero.x, 0);
  assert.equal(zero.z, 0);
});

/**
 * The camera exists to keep the ball on screen. This projects the ball at a
 * grid of pitch positions, for every rig and both aspects, and fails if it
 * leaves the frame or ends up behind the camera — the exact bug that made the
 * near touchline unplayable when the lens was tightened.
 */
test('the ball stays on screen everywhere, in every mode and both aspects', () => {
  const spots = [
    [0, 0],
    [20, 0],
    [-20, 0],
    [0, 20],
    [0, -20],
    [0, 30],
    [0, -30],
    [40, 28],
    [40, -28],
    [-40, 28],
    [-40, -28],
    [50, 0],
    [-50, 0],
    [10, 33],
    [-10, -33],
    [-15, 7],
    [15, -7],
  ];
  const modes = ['broadcast', 'tv', 'closeup', 'player'];
  const aspects = [16 / 9, 9 / 16];
  for (const mode of modes) {
    for (const aspect of aspects) {
      const { cam, camera } = makeCamera();
      for (const [x, z] of spots) {
        cam.setMode(mode);
        cam.applyAspect(aspect);
        cam.introActive = false;
        cam.goalFocus = null;
        const match = {
          ball: { x, z, y: 0, vx: 0, vz: 0, speed: 0 },
          controlled: null,
          state: 'play',
        };
        for (let i = 0; i < 160; i++) cam.update(1 / 60, match);
        camera.updateMatrixWorld(true);
        const v = new THREE.Vector3(x, 0.12, z).project(camera);
        assert.ok(v.z < 1, `${mode} ${aspect.toFixed(2)}: ball at (${x}, ${z}) is behind the camera`);
        assert.ok(
          Math.abs(v.x) <= 0.995 && Math.abs(v.y) <= 0.995,
          `${mode} ${aspect.toFixed(2)}: ball at (${x}, ${z}) projects to (${v.x.toFixed(2)}, ${v.y.toFixed(2)})`,
        );
      }
    }
  }
});

/**
 * The behind-player rig used to stare down the player's run, which lost the
 * ball whenever the player ran away from it. The ball and the player both have
 * to stay in shot, in both aspects, facing towards and away from the ball.
 */
test('the behind-player rig keeps the ball and the player in frame', () => {
  const pairs = [
    [[0, 20], [8, 26]],
    [[-35, -20], [-20, -12]],
    [[40, 10], [30, 18]],
    [[10, -30], [10, -20]],
    [[0, 32], [6, 28]],
    [[50, -29], [50, -32]],
    [[0, 5], [0, 2]],
  ];
  for (const [[x, z], [cx, cz]] of pairs) {
    for (const aspect of [16 / 9, 9 / 16]) {
      for (const flip of [0, Math.PI]) {
        const { cam, camera } = makeCamera();
        cam.setMode('player');
        cam.applyAspect(aspect);
        cam.introActive = false;
        cam.goalFocus = null;
        const facing = Math.atan2(x - cx, z - cz) + flip;
        const match = {
          ball: { x, z, y: 0, vx: 0, vz: 0, speed: 0 },
          controlled: { x: cx, z: cz, facing },
          state: 'play',
        };
        for (let i = 0; i < 160; i++) cam.update(1 / 60, match);
        camera.updateMatrixWorld(true);
        const ball = new THREE.Vector3(x, 0.12, z).project(camera);
        assert.ok(
          ball.z < 1 && Math.abs(ball.x) <= 0.995 && Math.abs(ball.y) <= 0.995,
          `player ${aspect.toFixed(2)} flip ${flip ? 1 : 0}: ball at (${x}, ${z}) projects to (${ball.x.toFixed(2)}, ${ball.y.toFixed(2)})`,
        );
        const guy = new THREE.Vector3(cx, 0.9, cz).project(camera);
        assert.ok(
          guy.z < 1 && Math.abs(guy.x) <= 1.01 && Math.abs(guy.y) <= 1.01,
          `player ${aspect.toFixed(2)} flip ${flip ? 1 : 0}: player at (${cx}, ${cz}) projects to (${guy.x.toFixed(2)}, ${guy.y.toFixed(2)})`,
        );
      }
    }
  }
});

console.log(`\n=== PASSED === ${passed} camera tests\n`);
