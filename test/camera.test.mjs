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

console.log(`\n=== PASSED === ${passed} camera tests\n`);
