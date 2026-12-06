/**
 * AI regression tests.
 *
 * Exercises src/game/ai.js directly against a real (headless) Match:
 * bestPass, chooseShot, decideOnBall, updateAiOffBall, selectPresser.
 * All matches are seeded; results are deterministic.
 */
import assert from 'node:assert/strict';
import { Match } from '../src/game/match.js';
import {
  bestPass,
  chooseShot,
  decideOnBall,
  updateAiOffBall,
  selectPresser,
} from '../src/game/ai.js';
import { DIFFICULTY, PITCH } from '../src/game/constants.js';

const DT = 1 / 60;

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
  // advance past kickoff into live play
  let guard = 0;
  while (m.state !== 'play' && guard < 1200) { m.tick(DT); guard++; }
  return m;
}

/** Reposition players deterministically for a controlled scenario. */
function setPlayers(m) {
  const home = m.players.filter((p) => p.team === 'home');
  const away = m.players.filter((p) => p.team === 'away');
  // home attacker with the ball near the away goal
  const striker = home.find((p) => p.role === 'ST');
  striker.x = 40;
  striker.z = 0;
  striker.vx = 0;
  striker.vz = 0;
  // a teammate to pass to
  const cm = home.find((p) => p.role === 'CM');
  cm.x = 30;
  cm.z = 8;
  cm.vx = 0;
  cm.vz = 0;
  // defenders spread out, not blocking lanes
  away.forEach((p, i) => {
    p.x = -40 + i * 4;
    p.z = -20 + i * 6;
    p.vx = 0;
    p.vz = 0;
  });
  m.ball.place(striker.x + 0.5, striker.z);
  m.possessor = striker;
  m.controlled = striker;
}

test('bestPass never returns a sent-off player', () => {
  const m = makeMatch(1);
  setPlayers(m);
  const striker = m.players.find((p) => p.team === 'home' && p.role === 'ST');
  const mate = m.players.find((p) => p.team === 'home' && p.role === 'CM');
  // send the only viable teammate off
  mate.sentOff = true;
  const pass = bestPass(m, striker, 34);
  assert.ok(!pass || pass.player.sentOff === false, 'no sent-off player returned as a pass option');
});

test('bestPass respects max distance and laneClear', () => {
  const m = makeMatch(1);
  setPlayers(m);
  const striker = m.players.find((p) => p.team === 'home' && p.role === 'ST');
  const cm = m.players.find((p) => p.team === 'home' && p.role === 'CM');
  // move the mate beyond maxDist
  cm.x = 90;
  cm.z = 0;
  const pass = bestPass(m, striker, 34);
  assert.equal(pass, null, 'no pass beyond maxDist');
  // put mate back in range but block the lane with an opponent
  cm.x = 30;
  cm.z = 0;
  const blocker = m.players.find((p) => p.team === 'away' && !p.isKeeper);
  blocker.x = 30;
  blocker.z = 0;
  const blocked = bestPass(m, striker, 34);
  // lane from (40,0) to (30,0) passes through (30,0) where blocker sits -> blocked
  assert.ok(blocked === null || blocked.player !== cm, 'blocked lane is not chosen');
});

test('chooseShot returns null beyond range', () => {
  const m = makeMatch(1);
  setPlayers(m);
  const striker = m.players.find((p) => p.team === 'home' && p.role === 'ST');
  // home attacks +x, away goal at +halfL
  striker.x = -40; // far from goal
  m.ball.place(striker.x, striker.z);
  const shot = chooseShot(m, striker, 0.8);
  assert.equal(shot, null, 'no shot beyond range');
});

test('chooseShot aimZ stays within the goal mouth', () => {
  const m = makeMatch(1);
  setPlayers(m);
  const striker = m.players.find((p) => p.team === 'home' && p.role === 'ST');
  striker.x = 45;
  striker.z = 0;
  m.ball.place(striker.x, striker.z);
  const gw = PITCH.goalWidth / 2 - 0.55;
  for (let i = 0; i < 20; i++) {
    const shot = chooseShot(m, striker, 0.8);
    assert.ok(shot, 'shot available in range');
    assert.ok(Math.abs(shot.aimZ) <= gw + 1e-6, `aimZ ${shot.aimZ} inside goal mouth ${gw}`);
  }
});

test('decideOnBall respects difficulty shot range (rookie vs legendary)', () => {
  const strikerInRange = 26; // between rookie 24 and legendary 34
  const mk = (diff) => {
    const m = makeMatch(1, diff);
    setPlayers(m);
    const striker = m.players.find((p) => p.team === 'home' && p.role === 'ST');
    striker.x = strikerInRange;
    m.ball.place(striker.x, striker.z);
    m.possessor = striker;
    return { m, striker };
  };
  const rookie = mk('rookie');
  const legendary = mk('legendary');

  let rookieShot = null;
  let legendaryShot = null;
  // decideOnBall consumes RNG; run a few ticks to let decisionTimer expire
  for (let i = 0; i < 60; i++) {
    if (rookieShot === null) rookieShot = decideOnBall(rookie.m, rookie.striker, DT, DIFFICULTY.rookie);
    if (legendaryShot === null) legendaryShot = decideOnBall(legendary.m, legendary.striker, DT, DIFFICULTY.legendary);
    if (rookieShot && legendaryShot) break;
  }
  // legendary is more likely to shoot from this mid-range; rookie holds
  // (not a hard guarantee due to RNG, but over repeated trials legendary shoots more)
  let rShots = 0, lShots = 0;
  const trials = 40;
  for (let t = 0; t < trials; t++) {
    const r = makeMatch(100 + t, 'rookie');
    setPlayers(r);
    const rs = r.players.find((p) => p.team === 'home' && p.role === 'ST');
    rs.x = strikerInRange;
    r.ball.place(rs.x, rs.z);
    r.possessor = rs;
    for (let i = 0; i < 30; i++) {
      const a = decideOnBall(r, rs, DT, DIFFICULTY.rookie);
      if (a && a.type === 'shoot') { rShots++; break; }
    }
    const l = makeMatch(100 + t, 'legendary');
    setPlayers(l);
    const ls = l.players.find((p) => p.team === 'home' && p.role === 'ST');
    ls.x = strikerInRange;
    l.ball.place(ls.x, ls.z);
    l.possessor = ls;
    for (let i = 0; i < 30; i++) {
      const a = decideOnBall(l, ls, DT, DIFFICULTY.legendary);
      if (a && a.type === 'shoot') { lShots++; break; }
    }
  }
  assert.ok(lShots >= rShots, `legendary shoots at least as often as rookie from mid-range (l=${lShots} r=${rShots})`);
});

test('updateAiOffBall targets stay inside pitch clamps', () => {
  const m = makeMatch(1);
  const diff = DIFFICULTY.pro;
  for (const p of m.players) {
    if (p.sentOff || p.isKeeper) continue;
    updateAiOffBall(m, p, DT, diff);
    assert.ok(p.aiTarget.x >= -PITCH.halfL + 2 && p.aiTarget.x <= PITCH.halfL - 2, `${p.name} targetX ${p.aiTarget.x} out of clamp`);
    assert.ok(p.aiTarget.z >= -PITCH.halfW + 1.1 && p.aiTarget.z <= PITCH.halfW - 1.1, `${p.name} targetZ ${p.aiTarget.z} out of clamp`);
  }
});

test('selectPresser returns closest non-keeper, non-sent-off player', () => {
  const m = makeMatch(1);
  const ball = m.ball;
  const presser = selectPresser(m, 'home');
  assert.ok(presser && !presser.isKeeper && !presser.sentOff, 'presser is an outfield, non-sent-off player');
  // it must be the closest eligible player to the ball
  let best = null, bestD = Infinity;
  for (const p of m.players) {
    if (p.team !== 'home' || p.isKeeper || p.sentOff) continue;
    const d = Math.hypot(p.x - ball.x, p.z - ball.z);
    if (d < bestD) { bestD = d; best = p; }
  }
  assert.equal(presser, best, 'presser is the closest eligible player');
  // a sent-off player closer than everyone else is skipped
  const ghost = m.players.find((p) => p.team === 'home' && p !== presser && !p.isKeeper);
  ghost.sentOff = true;
  ghost.x = ball.x;
  ghost.z = ball.z;
  const presser2 = selectPresser(m, 'home');
  assert.notEqual(presser2, ghost, 'sent-off player never selected as presser');
  assert.ok(!presser2.sentOff);
});

test('ai determinism: same seed yields identical decideOnBall / chooseShot results', () => {
  const run = (seed) => {
    const m = makeMatch(seed);
    setPlayers(m);
    const striker = m.players.find((p) => p.team === 'home' && p.role === 'ST');
    const shots = [];
    const targets = [];
    for (let i = 0; i < 30; i++) {
      const s = chooseShot(m, striker, 0.8);
      shots.push(s ? { aimZ: s.aimZ, power: s.power, distance: s.distance } : null);
      const a = decideOnBall(m, striker, DT, DIFFICULTY.pro);
      targets.push(a ? a.type : null);
      m.tick(DT);
    }
    return { shots, targets };
  };
  const a = run(555);
  const b = run(555);
  assert.deepEqual(a, b, 'same seed → identical AI decisions');
  const c = run(556);
  assert.ok(
    JSON.stringify(a.shots) !== JSON.stringify(c.shots) || JSON.stringify(a.targets) !== JSON.stringify(c.targets),
    'different seed → different AI decisions',
  );
});

test('offsidePosition flags an attacker beyond the last man and the ball in the final third', () => {
  const m = makeMatch(1);
  const home = m.players.filter((p) => p.team === 'home');
  const striker = home.find((p) => p.role === 'ST');
  // home attacks +x; station the away defenders shallow so the offside line is at x = 5
  m.players.filter((p) => p.team === 'away' && !p.isKeeper).forEach((p) => {
    p.x = 5;
    p.z = 0;
    p.vx = 0;
    p.vz = 0;
  });
  striker.x = 40;
  striker.z = 0;
  m.ball.place(20, 0);
  assert.equal(m.offsidePosition(striker), true, 'attacker beyond line + ball + final third is offside');
});

test('offsidePosition is false when the attacker is level with or behind the last man', () => {
  const m = makeMatch(1);
  const home = m.players.filter((p) => p.team === 'home');
  const striker = home.find((p) => p.role === 'ST');
  m.players.filter((p) => p.team === 'away' && !p.isKeeper).forEach((p) => {
    p.x = 5;
    p.z = 0;
    p.vx = 0;
    p.vz = 0;
  });
  striker.x = 4; // behind the line at x = 5
  striker.z = 0;
  m.ball.place(20, 0);
  assert.equal(m.offsidePosition(striker), false, 'attacker behind the last man is onside');
});

test('offsidePosition is false outside the attacking third', () => {
  const m = makeMatch(1);
  const home = m.players.filter((p) => p.team === 'home');
  const striker = home.find((p) => p.role === 'ST');
  m.players.filter((p) => p.team === 'away' && !p.isKeeper).forEach((p) => {
    p.x = -50;
    p.z = 0;
    p.vx = 0;
    p.vz = 0;
  });
  striker.x = -40; // beyond the shallow line but in the defending half
  striker.z = 0;
  m.ball.place(-45, 0);
  assert.equal(m.offsidePosition(striker), false, 'offside is not policed outside the final third');
});

console.log(`\n=== PASSED === ${passed} AI tests\n`);
