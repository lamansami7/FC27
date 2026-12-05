/**
 * Set-piece integration tests.
 *
 * The rules module is unit-tested in rules.test.mjs; this file drives a real
 * Match through the restart flows that the UI and the crowd actually see:
 * a penalty has to be taken, a free kick has to stay with its taker, and the
 * clock has to read 45' at the second-half kickoff and 90+x' at the whistle.
 */
import assert from 'node:assert/strict';
import { bestPass, selectPresser } from '../src/game/ai.js';
import { Match } from '../src/game/match.js';

const DT = 1 / 60;

function makeMatch(seed = 5) {
  const match = new Match({
    homeClub: 'nightwatch',
    awayClub: 'frostwolves',
    userTeam: 'home',
    minutes: 2,
    difficulty: 'pro',
    seed,
  });
  const events = [];
  match.emit = (t, d) => events.push({ t, d });
  return { match, events };
}

function tick(match, seconds) {
  for (let i = 0; i < Math.round(seconds / DT); i++) match.tick(DT);
}

function toPlay(match) {
  let guard = 0;
  while (match.state !== 'play' && guard++ < 1200) match.tick(DT);
  assert.equal(match.state, 'play', 'kickoff never ended');
}

const gap = (p, x, z) => Math.hypot(p.x - x, p.z - z);

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

test('an AI penalty is actually taken and the ball leaves the spot', () => {
  const { match, events } = makeMatch(5);
  toPlay(match);
  match.awardPenalty('away');
  const spot = { x: match.ball.x, z: match.ball.z };
  const taker = match.penalty.taker;

  assert.equal(match.state, 'penalty');
  assert.equal(taker.team, 'away');
  // the user must NOT be handed the opponent's striker
  assert.notEqual(match.controlled, taker);
  assert.notEqual(match.controlled?.team, 'away');

  // through the whistle/wall pause (which is longer than a free kick's)
  let guard = 0;
  while (match.state === 'penalty' && guard++ < 300) match.tick(DT);
  assert.equal(match.state, 'play');
  assert.ok(gap(taker, match.ball.x, match.ball.z) < 3.4, 'taker walked off the spot');

  tick(match, 4);
  assert.ok(events.some((e) => e.t === 'shot'), 'no shot was struck');
  assert.ok(gap(match.ball, spot.x, spot.z) > 0.8, 'ball never left the spot');
});

test('the user takes their own penalty', () => {
  const { match } = makeMatch(6);
  toPlay(match);
  match.awardPenalty('home');
  assert.equal(match.controlled.team, 'home');
  assert.equal(match.controlled, match.penalty.taker);
});

test('a free kick keeps its taker over the ball and restarts', () => {
  const { match } = makeMatch(7);
  toPlay(match);
  match.awardFreeKick('away', 10, 5);
  const taker = match.setPiece.taker;
  const spot = { x: match.ball.x, z: match.ball.z };

  assert.ok(taker && taker.team === 'away');
  assert.ok(gap(taker, spot.x, spot.z) < 1.6, 'taker not placed at the ball');

  tick(match, 1.0);
  assert.ok(gap(taker, spot.x, spot.z) < 1.6, 'taker walked away during the pause');

  // through the restart whistle
  let guard = 0;
  while (match.state === 'freekick' && guard++ < 300) match.tick(DT);
  assert.equal(match.state, 'play', 'free kick pause never ended');

  tick(match, 3.5);
  assert.ok(gap(match.ball, spot.x, spot.z) > 0.8, 'free kick was never played');
});

test('half-time resets the clock to 45 and full-time keeps 90+', () => {
  const { match } = makeMatch(8);
  match.clock = match.duration / 2 + 4;
  match.halftime();
  assert.equal(match.state, 'halftime');
  match.stateTimer = 0;
  match.endPause();
  assert.equal(match.half, 2);
  assert.equal(match.clock, match.duration / 2);
  assert.equal(match.minuteLabel(), "45'");

  match.clock = match.duration + 3;
  match.fulltime();
  assert.equal(match.clock, match.duration + 3, 'full time rewound the clock');
  assert.match(match.minuteLabel(), /^90\+3'$/);
});

test('the first half still shows stoppage time', () => {
  const { match } = makeMatch(9);
  match.addStoppage(5);
  match.clock = match.duration / 2 + 2;
  assert.match(match.minuteLabel(), /^45\+/);
  assert.ok(match.halfEnd > match.duration / 2);
});

test('the user can strike their own penalty with input', () => {
  const { match, events } = makeMatch(11);
  toPlay(match);
  match.awardPenalty('home');
  let guard = 0;
  while (match.state === 'penalty' && guard++ < 300) match.tick(DT);
  assert.equal(match.state, 'play');
  assert.equal(match.controlled, match.penaltyActive.taker);

  match.input.action = 'shoot';
  match.input.actionPower = 0.9;
  tick(match, 0.5);
  assert.ok(events.some((e) => e.t === 'shot'), 'the user penalty never fired');
});

test('a sent-off player is never a pass option or the presser', () => {
  const { match } = makeMatch(10);
  toPlay(match);
  const ghost = match.players.find((p) => p.team === 'home' && !p.isKeeper);
  ghost.sentOff = true;
  ghost.x = match.ball.x + 2;
  ghost.z = match.ball.z;
  const carrier = match.players.find((p) => p.team === 'home' && p !== ghost && !p.isKeeper);

  const pass = bestPass(match, carrier);
  assert.notEqual(pass?.player, ghost);
  assert.notEqual(selectPresser(match, 'home'), ghost);
});

console.log(`\n=== PASSED === ${passed} set-piece tests\n`);
