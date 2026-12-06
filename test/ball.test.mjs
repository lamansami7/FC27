/**
 * Ball physics regression tests.
 *
 * Exercises src/game/ball.js: post/crossbar/board/goal-line detection,
 * inNet logic, and NaN protection. Headless, deterministic, seeded.
 */
import assert from 'node:assert/strict';
import { Ball } from '../src/game/ball.js';
import { PITCH, BALL } from '../src/game/constants.js';

const R = BALL.radius;
const HALF = PITCH.halfL;
const GW = PITCH.goalWidth / 2;
const GH = PITCH.goalHeight;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

function events() {
  const ev = [];
  return { ev, emit: (t, d) => ev.push({ t, d }) };
}

test('goal-line detection sets inNet and emits goal', () => {
  const b = new Ball();
  const { ev, emit } = events();
  b.place(HALF + R + 0.6, 0, R); // beyond the goal line, in the mouth
  b.step(1 / 60, emit);
  assert.equal(b.inNet, 'home', 'ball crossed into the home goal');
  assert.ok(ev.some((e) => e.t === 'goal'), 'goal event emitted');
});

test('a ball wide of the goal mouth hits the board, not the net', () => {
  const b = new Ball();
  const { ev, emit } = events();
  b.place(HALF + R + 0.6, GW + 1, R); // beyond line but outside the mouth
  b.step(1 / 60, emit);
  assert.equal(b.inNet, null, 'wide ball is not a goal');
  assert.ok(ev.some((e) => e.t === 'wall'), 'board wall hit instead');
});

test('a fast low shot tunnels through the goal line and registers a goal', () => {
  const b = new Ball();
  const { ev, emit } = events();
  // start just inside the goal-line zone, centre of the mouth
  b.place(HALF + R - 0.05, 0, R);
  b.kick(40, 0, 0, 0); // toward the home goal (+x), clamped to maxSpeed
  b.step(1 / 60, emit);
  assert.equal(b.inNet, 'home', 'tunnelling low shot registered as a goal');
  assert.ok(ev.some((e) => e.t === 'goal'), 'goal event emitted on tunnel');
});

test('a fast wide shot crossing the goal line hits the board, not the net', () => {
  const b = new Ball();
  const { ev, emit } = events();
  // just inside the line zone but wide of the mouth
  b.place(HALF + R - 0.05, GW + 1, R);
  b.kick(30, 0, 0, 0);
  b.step(1 / 60, emit);
  assert.equal(b.inNet, null, 'wide shot crossing the line is not a goal');
  assert.ok(ev.some((e) => e.t === 'wall'), 'board wall hit instead of a goal');
});

test('post collision emits post and sets frameHit', () => {
  const b = new Ball();
  const { ev, emit } = events();
  const gx = HALF;
  const pz = GW;
  b.place(gx + 0.1, pz + 0.1, 1);
  b.kick(-5, 0, -5, 0); // moving into the post
  const beforeRoll = b.rollDist;
  b.step(1 / 60, emit);
  assert.ok(ev.some((e) => e.t === 'post'), 'post event emitted');
  assert.ok(b.frameHit && b.frameHit.kind === 'post', 'frameHit recorded as post');
});

test('crossbar collision emits crossbar', () => {
  const b = new Ball();
  const { ev, emit } = events();
  b.place(HALF, 0, GH);
  b.kick(0, 5, 0, 0); // moving up into the crossbar
  b.step(1 / 60, emit);
  assert.ok(ev.some((e) => e.t === 'crossbar'), 'crossbar event emitted');
  assert.ok(b.frameHit && b.frameHit.kind === 'crossbar', 'frameHit recorded as crossbar');
});

test('side board reflects the ball and emits wall', () => {
  const b = new Ball();
  const { ev, emit } = events();
  b.place(0, PITCH.halfW - R + 0.5, R);
  b.kick(0, 0, 10, 0); // moving toward the far touchline
  b.step(1 / 60, emit);
  assert.ok(ev.some((e) => e.t === 'wall'), 'side wall hit');
  assert.ok(b.z <= PITCH.halfW - R + 0.01, 'ball clamped inside the touchline');
  assert.ok(b.vz < 0, 'ball bounced back inward');
});

test('inNet is null until a goal and stays set after', () => {
  const b = new Ball();
  assert.equal(b.inNet, null);
  const { ev, emit } = events();
  b.place(HALF + R + 0.6, 0, R);
  b.step(1 / 60, emit);
  assert.equal(b.inNet, 'home');
  b.step(1 / 60, emit); // keep stepping, inNet persists
  assert.equal(b.inNet, 'home', 'inNet remains set inside the net');
});

test('reset clears inNet and returns ball to centre', () => {
  const b = new Ball();
  const { ev, emit } = events();
  b.place(HALF + R + 0.6, 0, R);
  b.step(1 / 60, emit);
  assert.equal(b.inNet, 'home');
  b.reset(0, 0);
  assert.equal(b.inNet, null);
  assert.equal(b.x, 0);
  assert.equal(b.z, 0);
  assert.equal(b.y, R);
});

test('NaN protection resets the ball safely to centre', () => {
  const b = new Ball();
  const { ev, emit } = events();
  b.kick(20, 5, 20, 0);
  // inject NaN into position and velocity
  b.x = NaN;
  b.y = NaN;
  b.z = NaN;
  b.vx = NaN;
  b.vy = NaN;
  b.vz = NaN;
  b.step(1 / 60, emit);
  assert.equal(b.x, 0, 'NaN position reset to centre x');
  assert.equal(b.z, 0, 'NaN position reset to centre z');
  assert.equal(b.y, R, 'NaN height reset to ball radius');
  assert.equal(b.vx, 0, 'NaN velocity zeroed');
  assert.equal(b.vy, 0, 'NaN velocity zeroed');
  assert.equal(b.vz, 0, 'NaN velocity zeroed');
  assert.equal(b.inNet, null, 'inNet cleared after reset');
});

test('partial NaN in velocity only is zeroed without full reset', () => {
  const b = new Ball();
  const { ev, emit } = events();
  b.place(5, 5, R);
  b.vx = NaN;
  b.step(1 / 60, emit);
  assert.equal(b.vx, 0, 'NaN vx zeroed');
  assert.ok(Number.isFinite(b.x) && Number.isFinite(b.z), 'position still finite');
});

console.log(`\n=== PASSED === ${passed} ball tests\n`);
