/**
 * Goalkeeper regression tests.
 *
 * Exercises src/game/keeper.js keeperSave against a headless, seeded Match:
 * save vs parry distinction, keeper within the goal frame, dives on shots
 * toward goal, and determinism via the match RNG.
 */
import assert from 'node:assert/strict';
import { Match } from '../src/game/match.js';
import { keeperSave } from '../src/game/keeper.js';
import { PITCH } from '../src/game/constants.js';

const DT = 1 / 60;
const GW = PITCH.goalWidth / 2;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

function makeMatch(seed = 1, difficulty = 'pro') {
  const m = new Match({
    homeClub: 'nightwatch',
    awayClub: 'violet',
    userTeam: 'home',
    minutes: 6,
    difficulty,
    seed,
  });
  const events = [];
  m.emit = (t, d) => events.push({ t, d });
  let guard = 0;
  while (m.state !== 'play' && guard < 1200) { m.tick(DT); guard++; }
  return m;
}

/**
 * Place the ball rolling toward the away goal (home attacks +x) close to the
 * line so cross.t < 0.12 and the keeper commits to a duel on the first tick.
 */
function shootAtAwayGoal(m, speed = 32) {
  const gk = m.keeperOf('away');
  const goalX = PITCH.halfL; // away goal at +x
  m.ball.place(goalX - 2.5, 0);
  m.ball.kick(speed, 0, 0, 0);
  gk.x = goalX - 0.5;
  gk.z = 0;
  gk.vx = 0;
  gk.vz = 0;
  return { gk, goalX };
}

test('keeperSave returns false when the ball is not heading to goal', () => {
  const m = makeMatch(1);
  const gk = m.keeperOf('away');
  // ball rolling away from the away goal (toward -x)
  m.ball.place(-40, 0);
  m.ball.kick(-10, 0, 0, 0);
  const before = gk.diveAnim;
  const result = keeperSaveCall(m, gk);
  assert.equal(result, false);
  assert.equal(gk.diveAnim, before, 'no dive when the ball is not toward goal');
});

function keeperSaveCall(m, gk) {
  return keeperSave(m, gk, DT);
}

test('the keeper dives on shots toward goal', () => {
  const m = makeMatch(1);
  const { gk } = shootAtAwayGoal(m);
  const before = gk.diveAnim;
  keeperSaveCall(m, gk);
  assert.equal(gk.diveAnim, 1, 'keeper dives when a shot is on its way');
  assert.ok(gk.diveDir === -1 || gk.diveDir === 1, 'dive has a direction');
});

test('save vs parry are distinct outcomes', () => {
  const outcomes = new Set();
  const sides = new Set();
  let saves = 0;
  let parries = 0;
  let cleanSaves = 0;
  // slow shots: parry only on rand<0.28, so clean saves (saved, no parry) appear
  for (let seed = 1; seed <= 40; seed++) {
    const m = makeMatch(seed);
    const { gk } = shootAtAwayGoal(m, 20);
    keeperSave(m, gk, DT);
    const duel = m.ball._gkDuel;
    if (duel && duel.id === m.ball.shotId && duel.saved) {
      saves++;
      sides.add(duel.side);
      outcomes.add(`${duel.saved}|${duel.parry}`);
      assert.ok(!duel.parry || duel.saved, 'a parry is always a save');
      assert.ok(duel.side === -1 || duel.side === 1, 'dive side is valid');
      if (!duel.parry) cleanSaves++;
    }
  }
  // fast shots: speed > 27 forces parry whenever a save happens
  for (let seed = 41; seed <= 80; seed++) {
    const m = makeMatch(seed);
    const { gk } = shootAtAwayGoal(m, 32);
    keeperSave(m, gk, DT);
    const duel = m.ball._gkDuel;
    if (duel && duel.id === m.ball.shotId && duel.saved) {
      assert.equal(duel.parry, true, 'a fast saved shot is always a parry');
      parries++;
    }
  }
  assert.ok(saves > 0, 'at least one save across slow-shot seeds');
  assert.ok(cleanSaves > 0, 'at least one clean save (saved, not parry)');
  assert.ok(parries > 0, 'at least one parry across fast-shot seeds');
  assert.ok(sides.size === 2, 'keeper dives both left and right');
  console.log(`    saves=${saves} cleanSaves=${cleanSaves} parries=${parries} outcomes=${[...outcomes].join(', ')}`);
});

test('an executed save or parry keeps the ball inside the goal frame', () => {
  let checked = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const m = makeMatch(seed);
    const { gk, goalX } = shootAtAwayGoal(m);
    const attackDir = gk.team === 'home' ? 1 : -1;

    keeperSave(m, gk, DT); // set up duel
    const duelBefore = m.ball._gkDuel;
    const wasSaved = duelBefore && duelBefore.saved;
    const beforeX = m.ball.x;
    keeperSave(m, gk, DT); // second tick: execute if saved & cross.t < 0.12
    if (wasSaved && m.ball.x !== beforeX) {
      // executeSave ran: ball placed at goal line, clamped into the mouth
      assert.ok(Math.abs(m.ball.z) <= GW + 0.01, `saved ball z=${m.ball.z} outside goal mouth ${GW}`);
      assert.ok(
        m.ball.x === goalX + attackDir * 0.85 || m.ball.x === goalX + attackDir * 0.5,
        'ball placed at goal line',
      );
      checked++;
    }
  }
  assert.ok(checked > 0, 'executed at least one save/parry across seeds');
  console.log(`    executed saves/parries checked=${checked}`);
});

test('keeper determinism: same seed yields identical save/parry/side outcomes', () => {
  const run = (seed) => {
    const m = makeMatch(seed);
    const { gk } = shootAtAwayGoal(m);

    keeperSave(m, gk, DT);
    const duel = m.ball._gkDuel;
    return duel ? { saved: duel.saved, parry: duel.parry, side: duel.side } : null;
  };
  const a = run(777);
  const b = run(777);
  assert.deepEqual(a, b, 'same seed → identical keeper decision');
  // a different seed may coincidentally match, so we only require same-seed equivalence
  console.log(`    seed777=${JSON.stringify(a)}`);
});

console.log(`\n=== PASSED === ${passed} keeper tests\n`);
