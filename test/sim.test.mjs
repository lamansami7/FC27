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
    runs.push({ difficulty, seed, score: `${r.home}-${r.away}`, shots: m.stats.home.shots + m.stats.away.shots, poss: r.possession, simSeconds: t.toFixed(0) });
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

// A user-controlled match: simulate a human holding sprint + shooting.
{
  const m = new Match({
    homeClub: 'nightwatch',
    awayClub: 'harbor',
    userTeam: 'home',
    minutes: 1,
    difficulty: 'pro',
    seed: 99,
  });
  let t = 0;
  const dt = 1 / 60;
  while (m.state !== 'fulltime' && t < 300) {
    const b = m.ball;
    const p = m.controlled;
    let action = null;
    if (p) {
      const gx = 52.5;
      const dgoal = Math.hypot(p.x - gx, p.z);
      const dball = Math.hypot(p.x - b.x, p.z - b.z);
      if (dball < 1.4 && dgoal < 26) action = 'shoot';
      else if (dball < 1.4) action = 'pass';
      m.setInput({
        moveX: Math.sign(gx - p.x),
        moveZ: Math.sign(-p.z) * 0.2,
        sprint: true,
        action,
        actionPower: 0.9,
      });
    }
    m.update(dt);
    t += dt;
  }
  const r = m.result();
  console.log(`\n  user-bot match: ${r.home}-${r.away}  shots ${m.stats.home.shots}  passes ${m.stats.home.passes}`);
  assert(m.state === 'fulltime', 'user match completes');
  assert(m.stats.home.shots > 0, 'the user can actually shoot');
}

console.log('\n  aggregate goals/match:', (totalGoals / runs.length).toFixed(2), ' shots/match:', (totalShots / runs.length).toFixed(1));
assert(totalGoals > 0, 'matches produce goals');
assert(totalShots / runs.length > 2, 'teams create chances');

console.log(process.exitCode ? '\n=== FAILED ===\n' : '\n=== PASSED ===\n');
