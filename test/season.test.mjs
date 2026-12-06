/**
 * Season / league regression tests.
 *
 * Exercises src/core/season.js: applyResult, standings, userPosition,
 * seasonComplete, nextFixture. Pure logic, no renderer, no DOM, seeded RNG.
 */
import assert from 'node:assert/strict';
import { createSeason, applyResult, standings, userPosition, seasonComplete, nextFixture, LEAGUE_SIZE } from '../src/core/season.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const season = (overrides = {}) => createSeason({ clubId: 'nightwatch', difficulty: 'pro', seed: 9, ...overrides });

test('season builds with a full table and double round-robin fixtures', () => {
  const s = season();
  assert.equal(s.clubId, 'nightwatch');
  assert.equal(s.table.length, LEAGUE_SIZE);
  // every club plays every other twice
  const playedPairs = new Set();
  for (const f of s.fixtures) playedPairs.add(`${f.home}|${f.away}`);
  assert.equal(s.fixtures.length, LEAGUE_SIZE * (LEAGUE_SIZE - 1));
  // no fixture is marked played yet
  assert.ok(s.fixtures.every((f) => !f.played));
  assert.equal(nextFixture(s)?.played, undefined || false);
});

test('nextFixture returns the next unplayed fixture involving the user club', () => {
  const s = season();
  const first = nextFixture(s);
  assert.ok(first, 'there is a next fixture');
  assert.ok(first.home === 'nightwatch' || first.away === 'nightwatch', 'involves the user club');
  assert.equal(first.played, false);
});

test('applyResult updates the user club row: win = 3 pts', () => {
  const s = season();
  const fx = nextFixture(s);
  // nightwatch wins its fixture
  const result = { home: fx.home === 'nightwatch' ? 2 : 1, away: fx.home === 'nightwatch' ? 1 : 2 };
  applyResult(s, result);
  assert.equal(fx.played, true);
  assert.equal(fx.hs, result.home);
  assert.equal(fx.as, result.away);
  const st = standings(s);
  const row = st.find((t) => t.club === 'nightwatch');
  assert.ok(row, 'nightwatch in the table');
  assert.equal(row.played, 1, 'nightwatch played exactly its own fixture');
  assert.equal(row.won, 1);
  assert.equal(row.drawn, 0);
  assert.equal(row.lost, 0);
  assert.equal(row.pts, 3, 'a win is worth 3 points');
  const nwGf = fx.home === 'nightwatch' ? result.home : result.away;
  const nwGa = fx.home === 'nightwatch' ? result.away : result.home;
  assert.equal(row.gf, nwGf);
  assert.equal(row.ga, nwGa);
});

test('a draw awards 1 point to the user club', () => {
  const s = season();
  const fx = nextFixture(s);
  applyResult(s, { home: 1, away: 1 });
  const st = standings(s);
  const row = st.find((t) => t.club === 'nightwatch');
  assert.equal(row.played, 1);
  assert.equal(row.drawn, 1);
  assert.equal(row.won, 0);
  assert.equal(row.lost, 0);
  assert.equal(row.pts, 1, 'a draw is worth 1 point');
  assert.equal(row.gf, 1);
  assert.equal(row.ga, 1);
});

test('standings are sorted by points, then GD, then GF', () => {
  const s = season();
  const fx = nextFixture(s);
  applyResult(s, { home: 3, away: 0 });
  const st = standings(s);
  // nightwatch won its fixture, so it has 3 pts and +3 GD
  const nw = st.find((t) => t.club === 'nightwatch');
  assert.equal(nw.pts, 3);
  assert.equal(nw.gd, 3);
  // array must be sorted descending by pts, then gd, then gf
  for (let i = 1; i < st.length; i++) {
    const a = st[i - 1];
    const b = st[i];
    assert.ok(
      a.pts > b.pts ||
        (a.pts === b.pts && a.gd > b.gd) ||
        (a.pts === b.pts && a.gd === b.gd && a.gf >= b.gf),
      `standings not sorted at ${i}: ${a.pts}/${a.gd}/${a.gf} vs ${b.pts}/${b.gd}/${b.gf}`,
    );
  }
});

test('userPosition returns 1-based rank', () => {
  const s = season();
  const fx = nextFixture(s);
  applyResult(s, { home: 3, away: 0 });
  const pos = userPosition(s);
  assert.ok(pos >= 1 && pos <= LEAGUE_SIZE);
  const st = standings(s);
  assert.equal(st[pos - 1].club, s.clubId);
});

test('season completes after every fixture is played', () => {
  const s = season();
  let guard = 0;
  while (!seasonComplete(s) && guard < 200) {
    const fx = nextFixture(s);
    assert.ok(fx, 'expected another fixture');
    const hs = 1;
    const as = 1;
    applyResult(s, { home: fx.home === s.clubId ? hs : as, away: fx.away === s.clubId ? as : hs });
    guard++;
  }
  assert.ok(seasonComplete(s), 'season should be complete once all fixtures are played');
  assert.equal(nextFixture(s), null, 'no next fixture once complete');
});

test('applyResult is a no-op when no fixtures remain', () => {
  const s = season();
  while (!seasonComplete(s)) {
    const fx = nextFixture(s);
    applyResult(s, { home: 1, away: 1 });
  }
  const before = JSON.stringify(s);
  applyResult(s, { home: 9, away: 9 });
  assert.equal(JSON.stringify(s), before, 'no further changes after completion');
});

console.log(`\n=== PASSED === ${passed} season tests\n`);
