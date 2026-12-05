/**
 * Gait and leg-IK tests.
 *
 * The character rig is driven by pure maths in src/render/gait.js, so the thing
 * that actually matters — the ankle lands where the solver was told to put it,
 * and a planted foot does not slide — can be checked without a browser.
 */
import assert from 'node:assert/strict';
import { LEG, gaitProfile, idlePose, kickFoot, legCycle, solveLegIK } from '../src/render/gait.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const close = (a, b, eps, label) =>
  assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} != ${b} (eps ${eps})`);

/** Forward kinematics: rebuild the ankle from the solved joint angles. */
function ankleFrom(hip, knee) {
  const z = -LEG.thigh * Math.sin(hip) - LEG.shin * Math.sin(hip + knee);
  const y = -LEG.thigh * Math.cos(hip) - LEG.shin * Math.cos(hip + knee);
  return { z, y };
}

test('IK reaches every reachable ankle target', () => {
  const targets = [
    [0, -0.81],
    [0.2, -0.78],
    [-0.25, -0.7],
    [0.35, -0.55],
    [-0.38, -0.45],
    [0.1, -0.4],
    [0, -0.3],
    [-0.15, -0.2],
  ];
  for (const [z, y] of targets) {
    const { hip, knee } = solveLegIK(z, y);
    const ankle = ankleFrom(hip, knee);
    close(ankle.z, z, 2e-3, `z for ${z},${y}`);
    close(ankle.y, y, 2e-3, `y for ${z},${y}`);
  }
});

test('knees only bend forwards and never hyperextend', () => {
  for (let i = 0; i < 60; i++) {
    const z = -0.5 + (i / 59) * 0.9;
    const y = -0.25 - (i % 7) * 0.08;
    const { knee } = solveLegIK(z, y);
    assert.ok(knee >= -1e-9, `knee flexed backwards: ${knee}`);
    assert.ok(knee < Math.PI, `knee beyond a full fold: ${knee}`);
  }
});

test('unreachable targets clamp to full extension instead of NaN', () => {
  for (const [z, y] of [[4, -3], [-9, -9], [0, -0.05], [0, 0], [NaN, NaN]]) {
    const r = solveLegIK(z, y);
    assert.ok(Number.isFinite(r.hip) && Number.isFinite(r.knee), `non-finite for ${z},${y}`);
  }
});

test('stance travel exactly matches body travel (no foot skating)', () => {
  // The stride is derived so the planted foot covers the ground the body
  // actually covers, and the test checks that algebra exactly. It holds while
  // the stride fits inside the leg's comfortable range; a 0.82m leg cannot
  // stride 1.5m at sprint speed, so above the cap the foot must slip a little
  // and the stride is clamped instead of the boots leaving the leg behind.
  for (const speed of [0.8, 1.5, 1.8]) {
    const prof = gaitProfile(speed);
    // one full cycle is two steps, so this step is in contact for duty * 2/cadence
    const stanceTime = (prof.duty * 2) / prof.cadence;
    const bodyTravel = speed * stanceTime;
    const footTravel = prof.amp * 2;
    close(footTravel, bodyTravel, 1e-9, `speed ${speed}`);
  }
});

test('stride never exceeds what the leg can reach', () => {
  for (let speed = 0; speed <= 12; speed += 0.5) {
    const prof = gaitProfile(speed);
    assert.ok(prof.amp <= 0.36 + 1e-9, `stride ${prof.amp} at ${speed}`);
  }
});

test('sprint foot slip stays under 35%', () => {
  const prof = gaitProfile(8.55);
  const stanceTime = (prof.duty * 2) / prof.cadence;
  const slip = (8.55 * stanceTime) / (prof.amp * 2);
  assert.ok(slip < 1.35, `sprint slip ${slip.toFixed(2)}x`);
});

test('a standing player has no cadence or stride', () => {
  const prof = gaitProfile(0);
  assert.equal(prof.cadence, 0);
  assert.equal(prof.amp, 0);
  assert.equal(prof.strideLength, 0);
});

test('higher speed means higher cadence and lower stance duty', () => {
  const walk = gaitProfile(2);
  const run = gaitProfile(8);
  assert.ok(run.cadence > walk.cadence);
  assert.ok(run.duty <= walk.duty);
  assert.ok(run.drop > walk.drop);
  assert.ok(run.lift > walk.lift);
});

test('contact feet stay on the floor and swing feet lift off it', () => {
  const prof = gaitProfile(5);
  let sawContact = false;
  let sawSwing = false;
  for (let i = 0; i < 200; i++) {
    const phase = i / 200;
    const leg = legCycle(phase, prof);
    if (leg.contact) {
      sawContact = true;
      assert.equal(leg.lift, 0, 'contact foot lifted');
      assert.ok(Math.abs(leg.z) <= prof.amp + 1e-9);
    } else {
      sawSwing = true;
      assert.ok(leg.lift >= 0);
    }
  }
  assert.ok(sawContact && sawSwing);
});

test('phase is continuous where the swing hands over to stance', () => {
  const prof = gaitProfile(6);
  const before = legCycle(prof.duty - 1e-6, prof);
  const after = legCycle(prof.duty + 1e-6, prof);
  close(before.z, after.z, 2e-3, 'z at handover');
  close(after.lift, 0, 1e-4, 'lift at handover');
});

test('kick winds back, strikes at ball height and follows through upward', () => {
  const wind = kickFoot(0.2);
  const contact = kickFoot(0.44);
  const end = kickFoot(1);
  assert.ok(wind.z < 0, 'kick does not wind back');
  assert.ok(contact.z > 0.5, `contact too short: ${contact.z}`);
  assert.ok(contact.lift < 0.2, 'contact foot is too high');
  assert.ok(end.lift > 0.4, 'no follow-through lift');
  assert.ok(end.z < contact.z, 'foot does not swing back after contact');
});

test('idle pose stays subtle', () => {
  for (let t = 0; t < 12; t += 0.37) {
    const pose = idlePose(t, 3);
    assert.ok(Math.abs(pose.shiftZ) < 0.03);
    assert.ok(Math.abs(pose.shiftX) < 0.02);
    assert.ok(Math.abs(pose.breath) < 0.01);
  }
});

test('limb proportions stay human', () => {
  assert.ok(LEG.thigh > 0.3 && LEG.thigh < 0.55);
  assert.ok(LEG.shin > 0.3 && LEG.shin < 0.55);
  assert.ok(LEG.hip > LEG.thigh && LEG.hip < 1.05);
});

console.log(`\n=== PASSED === ${passed} gait tests\n`);
