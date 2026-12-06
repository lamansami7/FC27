import { PITCH, PLAYER } from './constants.js';
import { clamp, dist, lerp } from './math.js';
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
  // sent-off players are ghosts: never pass to one, never let one defend
  const mates = match.players.filter((m) => m.team === team && m !== p && !m.sentOff);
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
    const side = Math.sign(p.z - gk.z) || (match.rand() < 0.5 ? -1 : 1);
    aimZ = clamp(gk.z + side * (gw * 0.85), -gw, gw);
    // blend toward the opposite post based on skill + distance
    aimZ = clamp(aimZ + (match.rand() - 0.5) * (1.6 - skill), -gw, gw);
  } else {
    aimZ = (match.rand() - 0.5) * gw;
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
  const elevation =
    d < 8 ? lerp(0.09, 0.2, match.rand()) : d < 20 ? lerp(0.12, 0.26, match.rand()) : lerp(0.16, 0.3, match.rand());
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

  // deterministic time source — never performance.now() inside the sim
  const t = match.clock;

  let targetX;
  let targetZ;

  if (!possessor) {
    // ---- loose ball ----
    if (p._chase) {
      // lead the ball's trajectory instead of chasing its current position
      const d = dist(p.x, p.z, ball.x, ball.z);
      const lead = clamp(d / 22, 0, 1) * 0.5;
      targetX = ball.x + ball.vx * lead;
      targetZ = ball.z + ball.vz * lead;
    } else if (p._support) {
      // second man: hold a screen behind the chase so a knock-down is ours
      targetX = ball.x - dir * 9;
      targetZ = ball.z * 0.6 + p.home.z * 0.4;
    } else {
      targetX = p.home.x + (ball.x - p.home.x) * 0.3;
      targetZ = p.home.z + (ball.z - p.home.z) * 0.28;
    }
  } else if (weHaveBall) {
    // ------------------------------------------------------------- attack
    const carrier = possessor;
    const inFinalThird = (ball.x * dir) > PITCH.halfL * 0.3;

    // How pressured the carrier is — shapes how high teammates push.
    const carrierPressure = carrier ? pressureOn(match, carrier, team) : 0;

    if (p.role === 'ST') {
      // Striker: responsive attacking runs. Push high into the channel behind
      // the defence when the carrier is advanced and unpressured; check back to
      // feet when deep or under pressure, offering a reset option. Two
      // strikers alternate near/far so they never occupy the same blade of grass.
      const phase = Math.sin(t * 0.55 + p.index * 2.4);
      const carrierAdvanced = inFinalThird && carrierPressure <= 1;
      const depth = carrierAdvanced ? 14 : inFinalThird ? 7 : 20;
      const targetZOffset = carrierAdvanced
        ? (p.index % 2 === 0 ? -4 : 4) + phase * 2
        : phase * (PITCH.boxWidth * 0.32) + (p.index % 2 === 0 ? -3.2 : 3.2);
      targetX = carrier.x + dir * depth + (ball.x - carrier.x) * 0.15;
      targetZ = carrier.z + targetZOffset;
      // don't run offside past the last man
      const lastDef = lastDefenderX(match, team);
      if (lastDef !== null) {
        const limit = lastDef - dir * 1.2;
        targetX = dir > 0 ? Math.min(targetX, limit) : Math.max(targetX, limit);
      }
    } else if (p.role === 'LB' || p.role === 'RB') {
      // Full-back: overlap on the flank, but only when the ball is on our side.
      // Push further upfield when the carrier is advanced and unpressured
      // (counterattack), otherwise hold a conservative shape.
      const flank = Math.sign(p.home.z) || 1;
      const join = inFinalThird && Math.abs(ball.z - p.home.z) < 26;
      const push = join ? (carrierPressure <= 1 ? 22 : 14) : 4;
      targetX = clamp(p.home.x + dir * push + (ball.x - carrier.x) * 0.25, -PITCH.halfL + 6, PITCH.halfL - 6);
      targetZ = flank * (join ? PITCH.halfW - 6 : PITCH.halfW - 12);
    } else {
      // Midfielder: offer a passing angle *beside* the carrier, pushed forward.
      const side = p.x < carrier.x ? -1 : 1;
      const lateral = Math.sign(p.home.z - carrier.z) || side;
      targetX = ball.x + dir * 7;
      targetZ = ball.z + lateral * 11;
      // rotate into space rather than crowding the ball
      targetZ += Math.sin(t * 0.4 + p.index) * 3;
      targetX = clamp(targetX, -PITCH.halfL + 8, PITCH.halfL - 8);
    }

    // Stay onside and inside the arena
    targetX = clamp(targetX, -PITCH.halfL + 5, PITCH.halfL - 4);
    targetZ = clamp(targetZ, -PITCH.halfW + 4, PITCH.halfW - 4);
  } else {
    // ----------------------------------------------------------- defending
    const carrier = possessor;
    const dToBall = dist(p.x, p.z, ball.x, ball.z);

    if (p._presser) {
      // Press the carrier: approach goal-side and slightly to his strong side
      // so he is funnelled toward the touchline.
      targetX = ball.x - dir * 0.4;
      targetZ = ball.z + Math.sign(p.home.z || 1) * 0.35;
    } else if (p._chase) {
      // Aggressive second presser — cut the passing lane to the striker
      const mate = nearestOpponentToGoal(match, team);
      if (mate && dToBall < 22) {
        targetX = lerp2(ball.x, mate.x, 0.45) - dir * 1.6;
        targetZ = lerp2(ball.z, mate.z, 0.45);
      } else {
        targetX = ball.x - dir * 2.2;
        targetZ = ball.z * 0.8 + p.home.z * 0.2;
      }
    } else {
      // Zonal marking: hold the shape, but pick up the nearest attacker who
      // wanders into your zone instead of standing on a fixed dot.
      const mark = nearestAttackerInZone(match, p, team);
      if (mark) {
        targetX = lerp2(p.home.x, mark.x, 0.55) - dir * 2.4;
        targetZ = lerp2(p.home.z, mark.z, 0.6);
      } else {
        const holder = carrier || ball;
        targetX = holder.x - dir * 5.5;
        targetZ = holder.z * 0.4 + p.home.z * 0.6;
      }
      // never get caught upfield: stay behind the ball when it is behind us
      if (ball.x * dir > p.home.x * dir) {
        targetX = Math.min(dir > 0 ? targetX : -targetX, dir > 0 ? ball.x - dir * 3 : -(ball.x - dir * 3));
        targetX = dir > 0 ? Math.min(targetX, ball.x - 3) : Math.max(targetX, ball.x + 3);
      }
      // compress toward the goal we defend, keeping the back line together
      targetZ = clamp(targetZ, -PITCH.halfW + 5, PITCH.halfW - 5);
    }
  }

  // ---- arena safety ----
  // Players must be able to reach a ball sitting against the boards, so the
  // clamp leaves only a body's width — anything tighter creates dead balls that
  // no AI can ever collect.
  p.aiTarget.x = clamp(targetX, -PITCH.halfL + 2, PITCH.halfL - 2);
  p.aiTarget.z = clamp(targetZ, -PITCH.halfW + 1.1, PITCH.halfW - 1.1);
}

const lerp2 = (a, b, t) => a + (b - a) * t;

/** x of the deepest outfield defender on the opposing team (for offside). */
function lastDefenderX(match, team) {
  let best = null;
  for (const o of match.players) {
    if (o.team === team || o.isKeeper || o.sentOff) continue;
    if (best === null) best = o.x;
    else {
      const dir = dirOf(team);
      if (dir > 0 ? o.x < best : o.x > best) best = o.x;
    }
  }
  return best;
}

/** The opponent closest to the goal we are defending — usually their striker. */
function nearestOpponentToGoal(match, team) {
  const dir = dirOf(team);
  const goalX = -dir * PITCH.halfL;
  let best = null;
  let bestD = Infinity;
  for (const o of match.players) {
    if (o.team === team || o.isKeeper) continue;
    const d = Math.abs(o.x - goalX) + Math.abs(o.z) * 0.4;
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best;
}

/** Nearest opposing outfield player inside this defender's zone. */
function nearestAttackerInZone(match, p, team) {
  let best = null;
  let bestD = Infinity;
  for (const o of match.players) {
    if (o.team === team || o.isKeeper) continue;
    const d = dist(p.home.x, p.home.z, o.x, o.z);
    if (d < 22 && d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best;
}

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

  // A through ball loose in our half heading at the mouth: rush off the line
  // to intercept it before a striker can run onto it. Only for low rolling
  // balls — high shots are handled by keeperSave's dive. The keeper comes out
  // to narrow the angle or smother the ball at its feet.
  if (
    !match.possessor &&
    cross &&
    ball.y < 1.6 &&
    ball.speed > 5 &&
    ball.speed < 22 &&
    Math.abs(cross.z) <= PITCH.goalWidth / 2 + 1 &&
    cross.t > 0 &&
    cross.t < 2.2 &&
    fromGoal < 24
  ) {
    targetX = defendX + attackDir * clamp(2 + fromGoal * 0.1, 1.6, 10);
    targetZ = clamp(cross.z, -PITCH.goalWidth / 2 - 0.6, PITCH.goalWidth / 2 + 0.6);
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
  // Attackers should be hungry in the box: the old thresholds left them
  // passing sideways inside the six-yard box.
  if (gd < diff.aiShotRange) {
    const shot = chooseShot(match, p, diff.accuracy);
    const clearLook = gd < 16 && pressure <= 1;
    const speculative = pressure === 0 && gd < diff.aiShotRange * 0.85;
    const inBox = gd < 17;
    if (
      shot &&
      (clearLook ||
        speculative ||
        inBox ||
        (p.decisionTimer <= 0 && match.rand() < diff.aggression * 0.8))
    ) {
      p.decisionTimer = 0.35 + match.rand() * 0.3;
      return { type: 'shoot', shot };
    }
  }

  if (p.decisionTimer > 0) return null;
  p.decisionTimer = 0.2 + match.rand() * (0.22 + diff.reaction * 0.6);

  // --- under real pressure: find a pass or get it clear ---
  if (pressure >= 2) {
    const pass = bestPass(match, p, 28);
    if (pass) return { type: 'pass', target: pass.player };
    const shot = chooseShot(match, p, diff.accuracy * 0.6);
    if (shot) return { type: 'shoot', shot };
    return { type: 'clear' };
  }

  // --- wide in the attacking third: whip a cross into the box ---
  const wide = Math.abs(p.z) > 15;
  const advanced = p.x * dir > PITCH.halfL * 0.12;
  if (wide && advanced && pressure <= 1 && match.rand() < 0.6) {
    const boxX = dir * (PITCH.halfL - 8);
    const target = { x: boxX, z: clamp(-p.z * 0.35 + lerp(-3, 3, match.rand()), -8, 8) };
    return { type: 'cross', target };
  }

  // --- pass to a better-placed teammate ---
  const pass = bestPass(match, p, 42);
  if (pass) {
    const ahead = (pass.player.x - p.x) * dir;
    const openSpace = pass.score > 6;
    // pass more often when it is progressive; otherwise carry
    if (ahead > 2 && (openSpace || match.rand() < 0.5 + diff.accuracy * 0.3)) {
      return { type: 'pass', target: pass.player };
    }
    if (pressure === 0 && ahead > 12 && match.rand() < 0.55) {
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
    if (p.team !== team || p.isKeeper || p.sentOff) continue;
    // weight by distance but also by how far out of position they are
    const d = dist(p.x, p.z, ball.x, ball.z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}
