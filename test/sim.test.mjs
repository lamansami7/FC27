/**
 * Headless simulation smoke test — runs full matches without a browser so we can
 * catch NaN physics, stuck states and empty scorelines before the GPU sees them.
 */
import { Match } from '../src/game/match.js';

function runMatch(opts) {
  const m = new Match(opts);
  let events = 0;
  const tally = {};
  m.emit = (type) => {
    events++;
    tally[type] = (tally[type] || 0) + 1;
  };
  let t = 0;
  let guard = 0;
  const dt = 1 / 60;
  while (m.state !== 'fulltime' && guard < 60 * 60 * 30) {
    m.update(dt);
    t += dt;
    guard++;
    if (!Number.isFinite(m.ball.x) || !Number.isFinite(m.ball.y) || !Number.isFinite(m.ball.z)) {
      throw new Error(`Ball went NaN at t=${t.toFixed(1)}`);
    }
    for (const p of m.players) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) {
        throw new Error(`Player ${p.name} NaN at t=${t.toFixed(1)}`);
      }
      if (Math.abs(p.x) > 60 || Math.abs(p.z) > 44) {
        throw new Error(`Player ${p.name} escaped the arena: ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
      }
    }
    if (Math.abs(m.ball.x) > 60 || Math.abs(m.ball.z) > 40) {
      throw new Error(`Ball escaped arena: ${m.ball.x.toFixed(1)},${m.ball.z.toFixed(1)}`);
    }
  }
  return { m, t, events, tally, guard };
}

function assert(cond, msg) {
  if (!cond) {
    console.error('  FAIL:', msg);
    process.exitCode = 1;
    return false;
  }
  return true;
}

console.log('\n=== FC27 engine test ===\n');

let totalGoals = 0;
let totalShots = 0;
const runs = [];

for (const difficulty of ['rookie', 'pro', 'legendary']) {
  for (const seed of [1, 7, 42]) {
    const { m, t, tally } = runMatch({
      homeClub: 'nightwatch',
      awayClub: 'violet',
      userTeam: 'home',
      minutes: 1.5,
      difficulty,
      seed,
    });
    const r = m.result();
    totalGoals += r.home + r.away;
    totalShots += m.stats.home.shots + m.stats.away.shots;
    runs.push({ difficulty, seed, score: `${r.home}-${r.away}`, shots: m.stats.home.shots + m.stats.away.shots, poss: r.possession });
    console.log(
      `  ${difficulty.padEnd(10)} seed ${String(seed).padStart(2)}  ${String(r.home)}-${r.away}`.padEnd(42) +
        `shots ${String(m.stats.home.shots + m.stats.away.shots).padStart(3)}  poss ${r.possession}%  ` +
        `goals:${tally.goal || 0} saves:${tally.save || 0} posts:${(tally.post || 0) + (tally.crossbar || 0)}`,
    );
    assert(m.state === 'fulltime', 'match reaches full time');
    assert(r.possession >= 0 && r.possession <= 100, 'possession is a percentage');
    assert(Math.abs(m.ball.x) < 60 && Math.abs(m.ball.z) < 40, 'ball stays inside the arena');
  }
}

/** Drive a match with a scripted "human": chase, carry, shoot near goal. */
function runUserMatch(opts) {
  const m = new Match(opts);
  const dt = 1 / 60;
  let t = 0;
  while (m.state !== 'fulltime' && t < 400) {
    const b = m.ball;
    const p = m.controlled;
    if (p) {
      const dx = b.x - p.x;
      const dz = b.z - p.z;
      const dd = Math.hypot(dx, dz) || 1;
      const dgoal = Math.hypot(52.5 - p.x, p.z);
      let action = null;
      let mvx;
      let mvz;
      if (m.possessor === p) {
        if (dgoal < 30 && Math.abs(p.z) < 18) action = 'shoot';
        else if (Math.random() < 0.04) action = 'pass';
        mvx = 1;
        mvz = Math.sign(-p.z) * 0.45;
      } else {
        mvx = dx / dd;
        mvz = dz / dd;
        if (dd < 1.5) action = 'tackle';
      }
      m.setInput({
        moveX: mvx,
        moveZ: mvz,
        aimX: mvx,
        aimZ: mvz,
        sprint: Math.random() < 0.7,
        action,
        actionPower: 0.8,
      });
    }
    m.update(dt);
    t += dt;
  }
  return { m, t };
}

// A user-controlled match must produce real attacking play across several seeds.
{
  let shotsTotal = 0;
  let passesTotal = 0;
  for (const seed of [11, 99, 404]) {
    const { m } = runUserMatch({
      homeClub: 'nightwatch',
      awayClub: 'harbor',
      userTeam: 'home',
      minutes: 2,
      difficulty: 'pro',
      seed,
    });
    const r = m.result();
    shotsTotal += m.stats.home.shots;
    passesTotal += m.stats.home.passes;
    console.log(
      `  user-bot  seed ${String(seed).padStart(3)}  ${r.home}-${r.away}`.padEnd(26) +
        `shots ${String(m.stats.home.shots).padStart(2)}  passes ${String(m.stats.home.passes).padStart(3)}  poss ${r.possession}%`,
    );
    assert(m.state === 'fulltime', 'user match completes');
  }
  assert(shotsTotal > 0, 'the user can actually shoot');
  assert(passesTotal > 12, 'the user can actually pass');
}

console.log('\n  aggregate goals/match:', (totalGoals / runs.length).toFixed(2), ' shots/match:', (totalShots / runs.length).toFixed(1));

if (process.exitCode) {
  console.log('\n=== FAILED ===\n');
} else {
  console.log('\n=== PASSED ===\n');
}
