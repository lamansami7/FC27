/**
 * Storage regression tests.
 *
 * Exercises src/core/storage.js (settings, history, name) against a mock
 * localStorage. Verifies round-trips and defaults when storage is empty.
 * Pure logic, no renderer, no DOM.
 */
import assert from 'node:assert/strict';
import { store, DEFAULT_SETTINGS } from '../src/core/storage.js';

// --- minimal localStorage shim so storage.js works headless ---
class FakeStorage {
  constructor() {
    this._map = {};
  }
  getItem(k) {
    return Object.prototype.hasOwnProperty.call(this._map, k) ? this._map[k] : null;
  }
  setItem(k, v) {
    this._map[k] = String(v);
  }
  removeItem(k) {
    delete this._map[k];
  }
  clear() {
    this._map = {};
  }
  get length() {
    return Object.keys(this._map).length;
  }
  key() {
    return null;
  }
}

const fake = new FakeStorage();
const orig = globalThis.localStorage;
globalThis.localStorage = fake;

function clearAll() {
  fake._map = {};
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

test('defaults are used when storage is empty', () => {
  clearAll();
  const s = store.getSettings();
  assert.deepEqual(s, DEFAULT_SETTINGS);
  assert.equal(store.getName(), 'You');
  assert.deepEqual(store.getHistory(), []);
});

test('settings round-trip through localStorage', () => {
  clearAll();
  const saved = store.saveSettings({ difficulty: 'legendary', length: 'epic', audio: false });
  assert.equal(saved.difficulty, 'legendary');
  assert.equal(saved.length, 'epic');
  assert.equal(saved.audio, false);
  // untouched fields keep their defaults
  assert.equal(saved.camera, 'broadcast');
  // auto is the default so a weak machine starts on a preset it can run
  assert.equal(saved.quality, 'auto');

  const loaded = store.getSettings();
  assert.equal(loaded.difficulty, 'legendary');
  assert.equal(loaded.length, 'epic');
  assert.equal(loaded.audio, false);
  assert.equal(loaded.camera, 'broadcast');
});

test('settings merge: partial patch keeps existing values', () => {
  clearAll();
  store.saveSettings({ difficulty: 'rookie' });
  const again = store.saveSettings({ length: 'quick' });
  assert.equal(again.difficulty, 'rookie', 'previous patch retained');
  assert.equal(again.length, 'quick', 'new patch applied');
});

test('name get/set round-trips and clamps to 18 chars', () => {
  clearAll();
  assert.equal(store.getName(), 'You', 'default name');
  store.setName('Sam');
  assert.equal(store.getName(), 'Sam');
  const long = 'A'.repeat(40);
  store.setName(long);
  assert.equal(store.getName().length, 18, 'name clamped to 18 chars');
});

test('history addResult round-trips and is capped at 60', () => {
  clearAll();
  store.setName('Tester');
  const res = {
    outcome: 'win',
    home: 3,
    away: 1,
    userScore: 3,
    oppScore: 1,
    userClub: { id: 'nightwatch' },
    oppClub: { id: 'violet' },
    difficulty: 'pro',
    possession: 55,
    stats: { user: { shots: 6 } },
    points: 3,
  };
  const entry = store.addResult(res);
  assert.equal(entry.outcome, 'win');
  assert.equal(entry.home, 3);
  assert.equal(entry.away, 1);
  assert.equal(entry.points, 3);
  assert.equal(entry.name, 'Tester');

  const hist = store.getHistory();
  assert.equal(hist.length, 1);
  assert.equal(hist[0].outcome, 'win');
});

test('history is capped at 60 entries', () => {
  clearAll();
  store.setName('Capper');
  const res = {
    outcome: 'win',
    home: 1,
    away: 0,
    userScore: 1,
    oppScore: 0,
    userClub: { id: 'nightwatch' },
    oppClub: { id: 'violet' },
    difficulty: 'pro',
    possession: 50,
    stats: { user: { shots: 1 } },
    points: 3,
  };
  for (let i = 0; i < 70; i++) store.addResult(res);
  const hist = store.getHistory();
  assert.equal(hist.length, 60, 'capped at 60');
  assert.ok(hist.every((e) => e.name === 'Capper'));
});

test('leaderboard ranks by points then wins', () => {
  clearAll();
  store.setName('Alpha');
  store.addResult({ outcome: 'win', home: 2, away: 0, userScore: 2, oppScore: 0, userClub: { id: 'a' }, oppClub: { id: 'b' }, difficulty: 'pro', possession: 50, stats: { user: { shots: 2 } }, points: 3 });
  store.setName('Beta');
  store.addResult({ outcome: 'win', home: 1, away: 0, userScore: 1, oppScore: 0, userClub: { id: 'a' }, oppClub: { id: 'b' }, difficulty: 'pro', possession: 50, stats: { user: { shots: 1 } }, points: 3 });
  store.setName('Alpha');
  store.addResult({ outcome: 'draw', home: 1, away: 1, userScore: 1, oppScore: 1, userClub: { id: 'a' }, oppClub: { id: 'b' }, difficulty: 'pro', possession: 50, stats: { user: { shots: 1 } }, points: 1 });

  const lb = store.leaderboard();
  assert.equal(lb[0].name, 'Alpha', 'Alpha first with more points (4)');
  assert.equal(lb[0].pts, 4);
  assert.equal(lb[1].name, 'Beta');
  assert.equal(lb[1].pts, 3);
});

test('stats aggregate played/wins/goals', () => {
  clearAll();
  assert.deepEqual(store.stats(), { played: 0, wins: 0, goals: 0 });
  store.addResult({ outcome: 'win', home: 3, away: 1, userScore: 3, oppScore: 1, userClub: { id: 'a' }, oppClub: { id: 'b' }, difficulty: 'pro', possession: 50, stats: { user: { shots: 3 } }, points: 3 });
  store.addResult({ outcome: 'loss', home: 0, away: 2, userScore: 0, oppScore: 2, userClub: { id: 'a' }, oppClub: { id: 'b' }, difficulty: 'pro', possession: 40, stats: { user: { shots: 0 } }, points: 0 });
  const st = store.stats();
  assert.equal(st.played, 2);
  assert.equal(st.wins, 1);
  assert.equal(st.goals, 3);
});

test('safeGet/safeSet tolerate a throwing localStorage', () => {
  clearAll();
  const bad = {
    getItem() { throw new Error('nope'); },
    setItem() { throw new Error('nope'); },
  };
  const saved = globalThis.localStorage;
  globalThis.localStorage = bad;
  try {
    assert.deepEqual(store.getSettings(), DEFAULT_SETTINGS, 'defaults when get throws');
    const next = store.saveSettings({ difficulty: 'rookie' });
    assert.equal(next.difficulty, 'rookie', 'patch object still returned');
    assert.equal(store.getName(), 'You', 'default name when get throws');
    assert.deepEqual(store.getHistory(), [], 'default history when get throws');
  } finally {
    globalThis.localStorage = saved;
  }
});

console.log(`\n=== PASSED === ${passed} storage tests\n`);

// restore
globalThis.localStorage = orig;
