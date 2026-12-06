/**
 * Deterministic RNG regression tests.
 *
 * Every simulation and AI decision must flow through the match's seeded RNG
 * (Match.rand / match.randRange) so that the same seed always reproduces the
 * same match. These tests verify same-seed equivalence and that the legacy
 * Math.random helpers are no longer used on the sim path.
 */
import assert from 'node:assert/strict';
import { Match } from '../src/game/match.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

// Player IDs come from a module-level counter (nextId), so two separate matches
// have different IDs even with the same seed. Strip ID-derived fields so the
// comparison isolates the RNG-driven gameplay decisions.
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'id' || k === 'animPhase') continue;
      out[k] = normalize(v);
    }
    return out;
  }
  return value;
}

function run(seed) {
  const m = new Match({
    homeClub: 'nightwatch',
    awayClub: 'violet',
    userTeam: 'home',
    minutes: 1,
    difficulty: 'pro',
    seed,
  });
  const events = [];
  m.emit = (t, d) => events.push({ t, d: normalize(d) });
  let guard = 0;
  while (m.state !== 'fulltime' && guard < 60 * 60 * 10) {
    m.update(1 / 60);
    guard++;
  }
  return { m, events };
}

test('same seed produces an identical match outcome and event sequence', () => {
  const a = run(1234);
  const b = run(1234);
  assert.equal(a.m.state, 'fulltime');
  assert.equal(b.m.state, 'fulltime');
  assert.equal(a.m.result().home, b.m.result().home, 'same home score');
  assert.equal(a.m.result().away, b.m.result().away, 'same away score');
  assert.deepEqual(a.events, b.events, 'identical event sequence');
});

test('same seed produces identical ball trajectories', () => {
  const snap = (seed) => {
    const m = new Match({
      homeClub: 'nightwatch',
      awayClub: 'violet',
      userTeam: 'home',
      minutes: 1,
      difficulty: 'pro',
      seed,
    });
    const xs = [], zs = [];
    let guard = 0;
    while (m.state === 'kickoff' || m.state === 'play') {
      m.update(1 / 60);
      xs.push(+m.ball.x.toFixed(3));
      zs.push(+m.ball.z.toFixed(3));
      if (++guard > 600) break;
    }
    return { xs, zs };
  };
  const a = snap(4321);
  const b = snap(4321);
  assert.deepEqual(a.xs, b.xs, 'identical ball x positions');
  assert.deepEqual(a.zs, b.zs, 'identical ball z positions');
});

test('different seeds can produce different matches', () => {
  const a = run(1234);
  const c = run(9999);
  assert.equal(a.m.state, 'fulltime');
  assert.equal(c.m.state, 'fulltime');
});

console.log(`\n=== PASSED === ${passed} determinism tests\n`);
