/**
 * The rule book.
 *
 * Fouls, cards, offside and the referee's judgement live here so the match state
 * machine stays readable and these decisions can be reasoned about (and tested)
 * on their own. No Three.js, no DOM.
 */
import { PITCH, RULES } from './constants.js';
import { clamp, dist } from './math.js';

/** Teams attack along +x (home) or -x (away). */
export const attackDir = (team) => (team === 'home' ? 1 : -1);

/** x of the goal a team defends. */
export const ownGoalX = (team) => -attackDir(team) * PITCH.halfL;

/** x of the goal a team attacks. */
export const targetGoalX = (team) => attackDir(team) * PITCH.halfL;

/** True when the point is inside the penalty area of `team`'s own goal. */
export function inOwnBox(team, x, z) {
  const dir = attackDir(team);
  const goalX = -dir * PITCH.halfL;
  const fromLine = Math.abs(x - goalX);
  return fromLine < PITCH.boxDepth && Math.abs(z) < PITCH.boxWidth / 2;
}

/** True when the point is inside the box `team` attacks. */
export function inAttackingBox(team, x, z) {
  return inOwnBox(team === 'home' ? 'away' : 'home', x, z);
}

/**
 * The second-last opponent's x — the offside line. The keeper is normally the
 * last man, so this is usually the deepest outfield defender.
 */
export function offsideLineX(match, team) {
  const dir = attackDir(team);
  const depths = [];
  for (const o of match.players) {
    if (o.team === team || o.sentOff) continue;
    depths.push(o.x);
  }
  if (!depths.length) return dir * PITCH.halfL;
  // deepest first — smallest x for a +x attack
  depths.sort((a, b) => (dir > 0 ? a - b : b - a));
  return depths[Math.min(1, depths.length - 1)];
}

/**
 * Teammates who are in an offside position the moment the ball is played.
 * Deliberately forgiving (a boot's width of tolerance) because a seven-a-side
 * arcade match should never be decided by a toenail.
 *
 * @returns {Array<object>} offending players
 */
export function offsideCandidates(match, passer) {
  const team = passer.team;
  const dir = attackDir(team);
  const line = offsideLineX(match, team);
  const ballX = match.ball.x;
  const out = [];
  for (const p of match.players) {
    if (p.team !== team || p === passer || p.isKeeper || p.sentOff) continue;
    const beyondLine = (p.x - line) * dir > RULES.offsideTolerance;
    const beyondBall = (p.x - ballX) * dir > RULES.offsideTolerance;
    // only the attacking third is policed — flagging a midfielder 25 metres
    // inside his own half for being a step ahead of the line kills the flow
    const inAttack = p.x * dir > PITCH.halfL * 0.34;
    if (beyondLine && beyondBall && inAttack) out.push(p);
  }
  return out;
}

/**
 * Is this a foul? Called by the tackle and charge code.
 *
 * `recklessness` 0..1 scales the danger of the challenge (a slide through a
 * player's back is a 1, a toe poke is a 0.2).
 */
export function judgeTackleFoul(match, attacker, victim, opts = {}) {
  if (match.practice || !victim || victim.team === attacker.team) return { foul: false };
  const fromBehind = opts.fromBehind ?? 0;
  const recklessness = clamp(opts.recklessness ?? 0.5, 0, 1);
  const aggro = attacker.team === match.userTeam ? 0.8 : match.diff.aggression;
  let chance =
    (RULES.foulBase + fromBehind * RULES.foulFromBehind) * (0.65 + aggro * 0.55) * (0.45 + recklessness);
  if (victim.isKeeper) chance += 0.22;
  // exhausted players mistime more challenges
  chance *= 1 + (1 - attacker.stamina) * 0.35;
  return {
    foul: Math.random() < clamp(chance, 0, 0.6),
    fromBehind,
    victimKeeper: !!victim.isKeeper,
  };
}

/**
 * Card for a foul. A foul that denies a clear goalscoring opportunity is a
 * straight red most of the time; persistent fouling earns a second yellow
 * through the normal booking counter.
 *
 * @returns {'yellow'|'red'|null}
 */
export function judgeCard(match, { fromBehind = 0, lastMan = false, severity = 0 } = {}) {
  if (match.practice) return null;
  if (lastMan && Math.random() < RULES.lastManRedChance) return 'red';
  const yellow = RULES.yellowChance * (0.65 + fromBehind * 0.9) + severity;
  if (Math.random() < yellow) return 'yellow';
  if (Math.random() < RULES.redChance) return 'red';
  return null;
}

/**
 * Does a challenge deny a clear goalscoring opportunity? The victim had to be
 * ahead of the last defender and heading at goal.
 */
export function isLastMan(match, victim) {
  if (!victim) return false;
  const dir = attackDir(victim.team);
  const goalX = dir * PITCH.halfL;
  if (dist(victim.x, victim.z, goalX, 0) > 26) return false;
  // the line for the victim's attack is made by the second-last defender
  const line = offsideLineX(match, victim.team);
  // the victim is beyond every defender except the keeper
  return (victim.x - line) * dir > 1.2;
}

/**
 * Team sheet for a substitution: the most tired outfield player who is not the
 * keeper, preferring the one who has been asked to do the most running.
 */
export function tiredPlayer(match, team) {
  let worst = null;
  let lowest = 0.72;
  for (const p of match.players) {
    if (p.team !== team || p.isKeeper || p.sentOff) continue;
    if (p.stamina < lowest) {
      lowest = p.stamina;
      worst = p;
    }
  }
  return worst;
}

/** Is the ball inside the goal mouth (used by penalty and shot logic)? */
export function insideGoalMouth(z, y) {
  return Math.abs(z) < PITCH.goalWidth / 2 + 0.2 && y < PITCH.goalHeight + 0.2;
}
