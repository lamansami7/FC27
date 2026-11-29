import { PITCH, PLAYER } from './constants.js';
import { clamp, dist } from './math.js';
import { crossPoint } from './ball.js';

/**
 * Goalkeeper shot-stopping.
 *
 * Each shot is a single committed duel: the first tick we can project the ball
 * onto the goal line, the keeper rolls once against its skill and how far it is
 * from the projected crossing point. That roll decides the outcome for the
 * whole shot, so keepers can't retry sixty times a second.
 */
export function keeperSave(match, gk, dt) {
  const ball = match.ball;
  if (ball.inNet) return false;
  if (match.possessor === gk) return false;

  const attackDir = gk.team === 'home' ? 1 : -1;
  const goalX = -attackDir * PITCH.halfL;
  const diff = match.diff;
  const skill = gk.team === match.userTeam ? 0.84 : diff.keeper;

  // only balls travelling at our goal
  const towardGoal = attackDir > 0 ? ball.vx < -1.5 : ball.vx > 1.5;
  if (!towardGoal) {
    ball._gkDuel = null;
    return false;
  }

  const cross = crossPoint(ball, goalX);
  if (!cross) {
    ball._gkDuel = null;
    return false;
  }

  // resolve the duel once per shot
  if (ball._gkDuel && ball._gkDuel.id === ball.shotId) {
    if (ball._gkDuel.saved && cross.t < 0.12) return executeSave(match, gk, cross, ball._gkDuel);
    return false;
  }

  // keeper "reacts" only when the ball is close enough to commit to a dive
  if (cross.t > 0.62) return false;

  const reach = PLAYER.keeperReach * (0.62 + skill * 0.62);
  const gap = Math.abs(cross.z - gk.z);
  const offLine = Math.abs(gk.x - goalX) * 0.22;
  const placement = gap / (reach + 0.001);
  const pace = clamp(ball.speed / 40, 0, 1);
  const corner = clamp(Math.abs(cross.z) / (PITCH.goalWidth / 2 + 0.3), 0, 1);

  // hard shots into the corner are very hard to stop; central daisy-cutters are easy
  let chance = skill * 1.25 - placement * 0.75 - pace * 0.28 - corner * 0.3 + 0.18;
  chance = clamp(chance - offLine, 0.06, 0.93);

  const saved = Math.random() < chance;
  ball._gkDuel = {
    id: ball.shotId,
    saved,
    parry: saved && (ball.speed > 27 || Math.random() < 0.28),
    side: Math.sign(cross.z - gk.z) || (Math.random() < 0.5 ? -1 : 1),
    cross,
  };
  gk.dive(ball._gkDuel.side);

  if (!saved && cross.t < 0.1) {
    // beaten: keep the dive for show
    return false;
  }
  return false;
}

function executeSave(match, gk, cross, duel) {
  const ball = match.ball;
  const team = gk.team;
  const attackDir = team === 'home' ? 1 : -1;
  const goalX = -attackDir * PITCH.halfL;
  ball._gkDuel = null;

  match.stats[team].saves++;
  match.stats[team === 'home' ? 'away' : 'home'].onTarget++;

  if (duel.parry) {
    ball.x = goalX + attackDir * 0.5;
    ball.z = cross.z;
    ball.y = Math.max(0.4, cross.y);
    ball.vx = attackDir * Math.abs(ball.vx) * 0.32;
    ball.vz = (ball.vz + duel.side * 4.5) * 0.55;
    ball.vy = Math.abs(ball.vy) * 0.3 + 2.2;
    ball.spin = 0;
    ball.lastTouch = gk;
    gk.controlCd = 0.25;
    match.emit('parry', { team, player: gk, x: ball.x, z: ball.z });
    return true;
  }

  // clean catch
  ball.x = goalX + attackDir * 0.85;
  ball.z = clamp(cross.z, -PITCH.goalWidth / 2, PITCH.goalWidth / 2);
  ball.y = 1.0;
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.spin = 0;
  ball.lastTouch = gk;
  match.possessor = gk;
  gk.holdTimer = 0;
  match.emit('save', { team, player: gk, x: ball.x, z: ball.z });
  return true;
}
