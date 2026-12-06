/**
 * Referee unit tests.
 *
 * These cover the decisions the match engine delegates to src/game/rules.js:
 * the offside line, foul probability gates, cards and substitutions. Pure
 * functions, no renderer, no DOM.
 */
import assert from 'node:assert/strict';
import { PITCH } from '../src/game/constants.js';
import {
  attackDir,
  inAttackingBox,
  inOwnBox,
  insideGoalMouth,
  isLastMan,
  judgeCard,
  judgeTackleFoul,
  offsideCandidates,
  offsideLineX,
  tiredPlayer,
} from '../src/game/rules.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const player = (team, x, z, extra = {}) => ({
  team,
  x,
  z,
  stamina: 0.9,
  sentOff: false,
  isKeeper: false,
  ...extra,
});

function fakeMatch(players, ball = { x: 0, z: 0 }) {
  return {
    players,
    ball,
    practice: false,
    userTeam: 'home',
    diff: { aggression: 0.5 },
    // match.rand() is the deterministic sim RNG (src/game/match.js); expose it
    // on the test double so judgeTackleFoul/judgeCard can be exercised.
    rand: () => Math.random(),
  };
}

/** Run `fn` with Math.random pinned, then restore it. */
function withRandom(value, fn) {
  const old = Math.random;
  Math.random = () => value;
  try {
    return fn();
  } finally {
    Math.random = old;
  }
}

test('home attacks +x, away attacks -x', () => {
  assert.equal(attackDir('home'), 1);
  assert.equal(attackDir('away'), -1);
});

test('penalty areas are at the right end for each team', () => {
  assert.equal(inOwnBox('home', -PITCH.halfL + 5, 0), true);
  assert.equal(inOwnBox('home', PITCH.halfL - 5, 0), false);
  assert.equal(inAttackingBox('home', PITCH.halfL - 5, 0), true);
  assert.equal(inOwnBox('away', PITCH.halfL - 5, 0), true);
  assert.equal(inOwnBox('home', -PITCH.halfL + 5, PITCH.boxWidth), false);
});

test('the offside line is the second-deepest defender', () => {
  const m = fakeMatch([
    player('home', 0, 0),
    player('away', -10, 0),
    player('away', -4, 0),
    player('away', 6, 0),
  ]);
  assert.equal(offsideLineX(m, 'home'), -4);
});

test('offside flags only attackers beyond both line and ball in the final third', () => {
  const m = fakeMatch(
    [
      player('home', 0, 0),
      player('away', -10, 0),
      player('away', -5, 0),
      player('home', 30, 0), // beyond the line, beyond the ball, attacking third
      player('home', 8, 0), // beyond the line but not the final third
      player('home', -20, 0), // nowhere near it
    ],
    { x: 20, z: 0 },
  );
  const flagged = offsideCandidates(m, m.players[0]);
  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].x, 30);
});

test('a player level with the line is onside', () => {
  const m = fakeMatch(
    [player('home', 0, 0), player('away', 10, 0), player('away', 20, 0), player('home', 20.4, -10)],
    { x: 0, z: 0 },
  );
  // line = 20, tolerance forgives a boot's width
  assert.equal(offsideCandidates(m, m.players[0]).length, 0);
});

test('practice mode and same-team contacts are never fouls', () => {
  const m = fakeMatch([player('home', 0, 0), player('home', 1, 0), player('away', 2, 0)]);
  assert.equal(judgeTackleFoul(m, m.players[0], m.players[1]).foul, false);
  m.practice = true;
  assert.equal(judgeTackleFoul(m, m.players[0], m.players[2]).foul, false);
});

test('fouls respect the random gate', () => {
  const m = fakeMatch([player('home', 0, 0), player('away', 1, 0)]);
  assert.equal(withRandom(0, () => judgeTackleFoul(m, m.players[0], m.players[1]).foul), true);
  assert.equal(withRandom(0.999, () => judgeTackleFoul(m, m.players[0], m.players[1]).foul), false);
});

test('cards: last-man fouls go red, ordinary fouls can go yellow', () => {
  const m = fakeMatch([player('home', 0, 0), player('away', 1, 0)]);
  const cardAt = (r, opts) => withRandom(r, () => judgeCard(m, opts));
  assert.equal(cardAt(0, { lastMan: true }), 'red');
  assert.equal(cardAt(0, {}), 'yellow');
  assert.equal(cardAt(0.999, { lastMan: true, severity: 0 }), null);
  m.practice = true;
  assert.equal(judgeCard(m, { lastMan: true }), null);
});

test('last man requires proximity to goal and a clear run', () => {
  const m = fakeMatch([
    player('home', 0, 0),
    player('away', -10, 0),
    player('away', -5, 0),
    player('home', 35, 0),
    player('home', 2, 0),
  ]);
  assert.equal(isLastMan(m, m.players[3]), true);
  assert.equal(isLastMan(m, m.players[4]), false);
  assert.equal(isLastMan(m, null), false);
});

test('substitution picks the most tired outfield player', () => {
  const m = fakeMatch([
    player('home', 0, 0, { stamina: 0.8 }),
    player('home', 0, 0, { stamina: 0.2 }),
    player('home', 0, 0, { stamina: 0.5 }),
    player('home', 0, 0, { stamina: 0.1, isKeeper: true }),
    player('away', 0, 0, { stamina: 0.05 }),
  ]);
  assert.equal(tiredPlayer(m, 'home').stamina, 0.2);
  assert.equal(tiredPlayer(m, 'away').stamina, 0.05);
});

test('goal mouth check includes the frame and rejects a wide ball', () => {
  assert.equal(insideGoalMouth(0, 1), true);
  assert.equal(insideGoalMouth(PITCH.goalWidth / 2 + 0.5, 1), false);
  assert.equal(insideGoalMouth(0, PITCH.goalHeight + 1), false);
});

console.log(`\n=== PASSED === ${passed} rules tests\n`);
