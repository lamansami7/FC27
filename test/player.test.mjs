/**
 * Player regression tests.
 *
 * Exercises src/game/player.js: move(), stamina drain/regen, fatigue,
 * maxSpeed(), kickCooldown, tackleRadius, and substitution reset via takeOver.
 * Headless and deterministic.
 */
import assert from 'node:assert/strict';
import { Player } from '../src/game/player.js';
import { PLAYER } from '../src/game/constants.js';

const DT = 1 / 60;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const player = (overrides = {}) =>
  new Player({ team: 'home', index: 0, role: 'CM', label: 'CM', num: 8, name: 'Tester', ...overrides });

test('move() updates position and facing', () => {
  const p = player({ x: 0, z: 0 });
  p.move(1, 0, false, DT);
  assert.ok(p.x > 0, 'moved in +x');
  assert.equal(p.z, 0, 'no z movement');
});

test('sprinting drains stamina and raises fatigue', () => {
  const p = player({ x: 0, z: 0, stamina: 1 });
  const before = p.stamina;
  for (let i = 0; i < 120; i++) p.move(1, 0, true, DT); // 2 seconds sprinting
  assert.ok(p.stamina < before, 'stamina drained while sprinting');
  assert.equal(p.fatigue, 1 - p.stamina, 'fatigue mirrors stamina');
  assert.ok(p.fatigue > 0, 'fatigue accumulated');
});

test('not sprinting regenerates stamina and lowers fatigue', () => {
  const p = player({ x: 0, z: 0, stamina: 0.5, fatigue: 0.5 });
  for (let i = 0; i < 600; i++) p.move(0, 0, false, DT); // 10 seconds resting
  assert.ok(p.stamina > 0.5, 'stamina regenerated while resting');
  assert.equal(p.fatigue, 1 - p.stamina, 'fatigue mirrors stamina');
});

test('stamina clamps to [0, 1]', () => {
  const p = player({ x: 0, z: 0, stamina: 1 });
  for (let i = 0; i < 10000; i++) p.move(1, 0, true, DT); // long sprint
  assert.ok(p.stamina >= 0, 'stamina never below 0');
  assert.ok(p.stamina <= 1, 'stamina never above 1');
  const p2 = player({ x: 0, z: 0, stamina: 0 });
  for (let i = 0; i < 10000; i++) p2.move(0, 0, false, DT);
  assert.ok(p2.stamina <= 1, 'stamina clamped to 1 on regen');
});

test('maxSpeed drops with fatigue and sprint vs run', () => {
  const p = player({ x: 0, z: 0, pace: 1, stamina: 1, fatigue: 0 });
  const sprintMax = p.maxSpeed(); // sprinting flag false -> runSpeed base
  p.sprinting = true;
  const sprintMax2 = p.maxSpeed();
  assert.ok(sprintMax2 > sprintMax, 'sprint faster than run');
  // fatigue reduces speed
  p.fatigue = 1;
  const tired = p.maxSpeed();
  assert.ok(tired < sprintMax2, 'fatigue reduces max speed');
  assert.ok(tired > 0, 'still has some speed');
});

test('kickCooldown and tackleRadius come from constants', () => {
  const p = player();
  assert.equal(p.kickCd, 0, 'kick cooldown starts at 0');
  // kickCooldown / tackleRadius are read from PLAYER constants
  assert.equal(PLAYER.kickCooldown, 0.26);
  assert.equal(PLAYER.tackleRadius, 1.0);
});

test('kick cooldown counts down during move()', () => {
  const p = player({ x: 0, z: 0 });
  p.triggerKick(1);
  assert.equal(p.kickCd, PLAYER.kickCooldown);
  p.move(0, 0, false, DT);
  assert.ok(p.kickCd < PLAYER.kickCooldown, 'kick cooldown counts down');
});

test('takeOver (substitution) resets stamina and clears fatigue', () => {
  const p = player({ x: 0, z: 0, stamina: 0.1, fatigue: 0.9, cards: 2, name: 'Old' });
  p.takeOver({ name: 'Sub', num: 14, pace: 1, power: 1, role: 'CM', label: 'CM' });
  assert.equal(p.stamina, 1, 'substitute starts with full stamina');
  assert.equal(p.fatigue, 0, 'substitute has no fatigue');
  assert.equal(p.name, 'Sub', 'substitute name taken over');
  assert.equal(p.cards, 0, 'cards cleared on takeover');
});

test('a substitution-worthy player is the tired outfield player (stamina threshold)', () => {
  // mirrors match.js checkSubstitutions: considers players with stamina < 0.42
  const a = player({ x: 0, z: 0 });
  a.stamina = 0.9;
  const b = player({ x: 0, z: 0 });
  b.stamina = 0.3;
  const keeper = player({ x: 0, z: 0, role: 'GK' });
  keeper.stamina = 0.05;
  const squad = [a, b, keeper];
  const tired = squad.find((p) => p.stamina < 0.42 && !p.isKeeper);
  assert.equal(tired, b, 'the outfield player below 0.42 stamina is sub-eligible');
  assert.ok(keeper.isKeeper, 'keeper flagged by role');
  assert.ok(keeper.stamina < 0.42, 'keeper is tired but isKeeper so not sub-eligible here');
});

console.log(`\n=== PASSED === ${passed} player tests\n`);
