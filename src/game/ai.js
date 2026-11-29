import { PITCH, PLAYER } from './constants.js';
import { clamp, dist, rand } from './math.js';
import { crossPoint } from './ball.js';

const T = {};

/** Team attacking direction: home -> +1, away -> -1. */
const dirOf = (team) => (team === 'home' ? 1 : -1);

/**
 * Cheap "is this pass lane clear?" check — samples the segment and looks for
 * opponents close to it.
 */
function laneClear(match, fromX, fromZ, toX, toZ, team, radius = 2.2) {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const len = Math.hypot(dx, dz);
  if (len < 0.001) return true;
  const steps = Math.min(8, Math.max(3, Math.round(len / 5)));
  const opponents = match.players.filter((p) => p.team !== team && !p.isKeeper);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = fromX + dx * t;
    const z = fromZ + dz * t;
    for (const o of opponents) {
      if (dist(x, z, o.x, o.z) < radius) return false;
    }
  }
  return true;
}

/**
 * Score every teammate as a pass option from `p`.
 * Higher is better. Returns best option or null.
 */
export function bestPass(match, p, maxDist = 34) {
  const team = p.team;
  const dir = dirOf(team);
  const mates = match.players.filter((m) => m.team === team && m !== p);
  let best = null;
  let bestScore = -Infinity;

  for (const m of mates) {
    const d = dist(p.x, p.z, m.x, m.z);
    if (d < 3.2 || d > maxDist) continue;
    if (!laneClear(match, p.x, p.z, m.x, m.z, team, m.isKeeper ? 1.4 : 2.4)) continue;

    // Prefer progressive passes, then open players
    const progress = (m.x - p.x) * dir;
    const nearestOpp = nearestOpponentDist(match, m, team);
    let score = progress * 0.7 + Math.min(d, 22) * 0.28;
    score += clamp(nearestOpp, 0, 12) * 0.55;
    if (m.isKeeper) score -= 14;
    // avoid passing into the boards
    if (Math.abs(m.z) > PITCH.halfW - 4) score -= 3;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best ? { player: best, score: bestScore } : null;
}

export function nearestOpponentDist(match, p, team) {
  let best = 999;
  for (const o of match.players) {
    if (o.team === team) continue;
    const d = dist(p.x, p.z, o.x, o.z);
    if (d < best) best = d;
  }
  return best;
}

export function pressureOn(match, p, team) {
  let count = 0;
  for (const o of match.players) {
    if (o.team === team) continue;
    if (dist(p.x, p.z, o.x, o.z) < 4.2) count++;
  }
  return count;
}

/** Distance from p to the opponent goal it is attacking. */
export function goalDist(p, team) {
  const gx = dirOf(team) * PITCH.halfL;
  return dist(p.x, p.z, gx, 0);
}

/**
 * Pick a shot: returns { aimZ, elevation, power } or null if not worth it.
 */
export function chooseShot(match, p, skill = 0.8) {
  const team = p.team;
  const dir = dirOf(team);
  const gx = dir * PITCH.halfL;
  const d = dist(p.x, p.z, gx, 0);
  if (d > 30) return null;
  const gk = match.keeperOf(team === 'home' ? 'away' : 'home');
  // aim away from the keeper
  const gw = PITCH.goalWidth / 2 - 0.55;
  let aimZ;
  if (gk) {
    const side = Math.sign(p.z - gk.z) || (Math.random() < 0.5 ? -1 : 1);
    aimZ = clamp(gk.z + side * (gw * 0.85), -gw, gw);
    // blend toward the opposite post based on skill + distance
    aimZ = clamp(aimZ + (Math.random() - 0.5) * (1.6 - skill), -gw, gw);
  } else {
    aimZ = (Math.random() - 0.5) * gw;
  }
  const blocked = match.players.some(
    (o) =>
      o.team !== team &&
      !o.isKeeper &&
      dist(o.x, o.z, p.x, p.z) < 5.5 &&
      Math.abs(o.z - p.z) < Math.abs(p.z - aimZ) * 0.9 + 0.6,
  );
  let power = clamp(0.62 + d / 42, 0.55, 1);
  if (blocked) power = Math.min(1, power + 0.12);
  const elevation = d < 8 ? rand(0.09, 0.2) : d < 20 ? rand(0.12, 0.26) : rand(0.16, 0.3);
  return { aimZ, elevation, power, distance: d, dir };
}

/**
 * Main AI routine for an off-ball player.
 * Writes a movement target into p.aiTarget.
 */
export function updateAiOffBall(match, p, dt, diff) {
  const team = p.team;
  const dir = dirOf(team);
  const ball = match.ball;
  const possessor = match.possessor;
  const weHaveBall = !!possessor && possessor.team === team;

  if (p.isKeeper) {
    updateAiKeeper(match, p, dt, diff);
    return;
  }

  let targetX;
  let targetZ;

  if (!possessor) {
    // ---- loose ball: the two closest players on each side hunt it down ----
    if (p._chase) {
      const t = clamp(dist(p.x, p.z, ball.x, ball.z) / 18, 0, 1);
      targetX = ball.x + ball.vx * t * 0.42;
      targetZ = ball.z + ball.vz * t * 0.42;
    } else {
      // hold a supporting shape
      targetX = p.home.x + (ball.x - p.home.x) * 0.35;
      targetZ = p.home.z + (ball.z - p.home.z) * 0.3;
    }
  } else if (weHaveBall) {
    // ---- we have it: make runs, offer angles ----
    const support = p.role === 'ST' ? 16 : p.role === 'CM' ? 11 : 6;
    targetX = clamp(
      p.home.x + (ball.x - p.home.x) * 0.45 + support * 0.6,
      -PITCH.halfL + 7,
      PITCH.halfL - 5,
    );
    targetZ = p.home.z + (ball.z - p.home.z) * 0.5;
    if (p.role === 'ST') {
      targetZ += Math.sin(performance.now() * 0.0006 + p.index * 2.1) * 7;
    }
    if (p.role === 'LB' || p.role === 'RB') targetZ += Math.sign(p.home.z) * 5;
  } else {
    // ---- defending ----
    const carrier = possessor;
    const dToBall = dist(p.x, p.z, ball.x, ball.z);

    if (p._presser) {
      // hunt the ball: aim slightly goal-side so we cut off the route forward
      targetX = ball.x - dir * 0.5;
      targetZ = ball.z;
    } else if (p._chase && dToBall < 15) {
      // support press: squeeze the carrier, staying between ball and goal
      targetX = ball.x - dir * 1.8;
      targetZ = ball.z * 0.85 + p.home.z * 0.15;
    } else {
      // block the path to goal, keep the defensive line compact
      const holder = carrier || ball;
      targetX = holder.x - dir * 4.5;
      targetZ = holder.z * 0.45 + p.home.z * 0.55;
      // don't let attackers stand in behind
      targetX = Math.min(targetX, p.home.x + 14);
      if (dir < 0) targetX = Math.max(targetX, p.home.x - 14);
    }
  }

  // ---- arena safety: never wander into the boards or past the goal line ----
  p.aiTarget.x = clamp(targetX, -PITCH.halfL + 4, PITCH.halfL - 4);
  p.aiTarget.z = clamp(targetZ, -PITCH.halfW + 3.5, PITCH.halfW - 3.5);
}

/**
 * Goalkeeper: hold a line between the ball and the goal it DEFENDS,
 * narrowing the angle and sweeping up loose through balls.
 */
export function updateAiKeeper(match, p, dt, diff) {
  const team = p.team;
  const attackDir = dirOf(team);
  const defendX = -attackDir * PITCH.halfL; // the goal we are guarding
  const ball = match.ball;

  // distance from our goal line along x (0 = on the line)
  const fromGoal = Math.abs(ball.x - defendX);

  // come off the line when the ball is far away, sit deep when it is close
  const advance = clamp(2 + fromGoal * 0.16, 1.6, 12) * (0.72 + diff.keeper * 0.5);

  // stand on the bisector between the ball and the goal centre
  const dx = ball.x - defendX;
  const dz = ball.z;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;

  let targetX = defendX + ux * advance;
  let targetZ = uz * advance * 0.85;

  // never stray outside the frame of the goal
  targetZ = clamp(targetZ, -PITCH.goalWidth / 2 - 0.7, PITCH.goalWidth / 2 + 0.7);
  targetX = clamp(targetX, -PITCH.halfL + 1.2, PITCH.halfL - 1.2);

  // a shot is on its way: track exactly where it will cross the line
  const cross = crossPoint(ball, defendX);
  if (cross) {
    targetX = defendX + attackDir * 0.9;
    targetZ = clamp(cross.z, -PITCH.goalWidth / 2 + 0.6, PITCH.goalWidth / 2 - 0.6);
  }

  // smother a loose ball in the six-yard box
  if (fromGoal < 13 && Math.abs(ball.z) < 13 && !match.possessor && ball.speed < 10) {
    targetX = ball.x + attackDir * 0.3;
    targetZ = clamp(ball.z, -11, 11);
  }

  p.aiTarget.x = targetX;
  p.aiTarget.z = targetZ;
}

/** Decide what the AI on-ball player does. Returns an action or null (carry). */
export function decideOnBall(match, p, dt, diff) {
  const dir = dirOf(p.team);
  const gd = goalDist(p, p.team);
  const pressure = pressureOn(match, p, p.team);

  p.holdTimer += dt;
  p.decisionTimer -= dt;

  if (p.kickCd > 0) return null;

  // --- shoot, if we are in range ---
  if (gd < diff.aiShotRange) {
    const shot = chooseShot(match, p, diff.accuracy);
    const clearLook = gd < 15 && pressure <= 1;
    const speculative = pressure === 0 && gd < 24;
    if (shot && (clearLook || speculative || (p.decisionTimer <= 0 && Math.random() < diff.aggression * 0.55))) {
      p.decisionTimer = 0.45 + Math.random() * 0.4;
      return { type: 'shoot', shot };
    }
  }

  if (p.decisionTimer > 0) return null;
  p.decisionTimer = 0.2 + Math.random() * (0.22 + diff.reaction * 0.6);

  // --- under real pressure: find a pass or get it clear ---
  if (pressure >= 2) {
    const pass = bestPass(match, p, 28);
    if (pass) return { type: 'pass', target: pass.player };
    const shot = chooseShot(match, p, diff.accuracy * 0.6);
    if (shot) return { type: 'shoot', shot };
    return { type: 'clear' };
  }

  // --- pass to a better-placed teammate ---
  const pass = bestPass(match, p, 40);
  if (pass) {
    const ahead = (pass.player.x - p.x) * dir;
    const openSpace = pass.score > 6;
    // pass more often when it is progressive; otherwise carry
    if (ahead > 3 && (openSpace || Math.random() < 0.4 + diff.accuracy * 0.25)) {
      return { type: 'pass', target: pass.player };
    }
    if (pressure === 0 && ahead > 12 && Math.random() < 0.45) {
      return { type: 'pass', target: pass.player }; // long switch
    }
  }

  // --- otherwise carry the ball forward ---
  return { type: 'dribble' };
}

/** Which of our players should press the ball? Closest to it. */
export function selectPresser(match, team) {
  const ball = match.ball;
  let best = null;
  let bestD = Infinity;
  for (const p of match.players) {
    if (p.team !== team || p.isKeeper) continue;
    // weight by distance but also by how far out of position they are
    const d = dist(p.x, p.z, ball.x, ball.z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}
