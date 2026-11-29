/**
 * Season / league mode.
 *
 * A generated fixture list over a small league table. Everything is stored
 * locally so a season survives a browser restart.
 */
import { CLUBS } from '../game/teams.js';
import { makeRng } from '../game/math.js';

const SEASON_KEY = 'fc27.season.v1';

export const LEAGUE_SIZE = 6;

/** Build a fresh season for a club. */
export function createSeason({ clubId, difficulty, seed }) {
  const rng = makeRng(seed ?? Math.floor(Math.random() * 1e9));
  const others = CLUBS.filter((c) => c.id !== clubId);
  // pick a stable set of opponents for the season
  const opponents = [];
  const pool = [...others];
  while (opponents.length < LEAGUE_SIZE - 1 && pool.length) {
    opponents.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  }

  const table = [clubId, ...opponents.map((o) => o.id)].map((id) => ({
    club: id,
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    gf: 0,
    ga: 0,
    pts: 0,
  }));

  // double round robin among the whole league
  const ids = table.map((t) => t.club);
  const fixtures = [];
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const home = round === 0 ? ids[i] : ids[j];
        const away = round === 0 ? ids[j] : ids[i];
        fixtures.push({ home, away, played: false, hs: null, as: null });
      }
    }
  }
  // shuffle fixture order for variety
  for (let i = fixtures.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [fixtures[i], fixtures[j]] = [fixtures[j], fixtures[i]];
  }

  return {
    clubId,
    difficulty,
    seed,
    table,
    fixtures,
    round: 0,
    createdAt: Date.now(),
  };
}

/** The next fixture that involves the user's club. */
export function nextFixture(season) {
  return season.fixtures.find((f) => !f.played && (f.home === season.clubId || f.away === season.clubId)) || null;
}

export function userFixtures(season) {
  return season.fixtures.filter((f) => f.home === season.clubId || f.away === season.clubId);
}

/** Apply a match result (and simulate the other games in that round). */
export function applyResult(season, result) {
  const fixture = nextFixture(season);
  if (!fixture) return season;

  fixture.played = true;
  fixture.hs = result.home;
  fixture.as = result.away;
  recordResult(season, fixture.home, fixture.away, result.home, result.away);

  // simulate every other outstanding fixture between the same two clubs' league
  // mates so the table keeps moving — a simple strength-based model
  const others = season.fixtures.filter(
    (f) => !f.played && f !== fixture && f.home !== season.clubId && f.away !== season.clubId,
  );
  const rng = makeRng((season.seed ?? 1) + fixture.played + (season.round || 0) * 977);
  // play a quarter of the outstanding games each round so the season unfolds
  const toSim = others.slice(0, Math.ceil(others.length / 8));
  for (const f of toSim) {
    const hs = Math.floor(rng() * 4);
    const as = Math.floor(rng() * 4);
    f.played = true;
    f.hs = hs;
    f.as = as;
    recordResult(season, f.home, f.away, hs, as);
  }

  season.round += 1;
  return season;
}

function recordResult(season, homeId, awayId, hs, as) {
  const home = season.table.find((t) => t.club === homeId);
  const away = season.table.find((t) => t.club === awayId);
  if (!home || !away) return;
  home.played += 1;
  away.played += 1;
  home.gf += hs;
  home.ga += as;
  away.gf += as;
  away.ga += hs;
  if (hs > as) {
    home.won += 1;
    home.pts += 3;
    away.lost += 1;
  } else if (hs < as) {
    away.won += 1;
    away.pts += 3;
    home.lost += 1;
  } else {
    home.drawn += 1;
    away.drawn += 1;
    home.pts += 1;
    away.pts += 1;
  }
}

/** League table, sorted by points, then goal difference, then goals scored. */
export function standings(season) {
  return [...season.table]
    .map((t) => ({ ...t, gd: t.gf - t.ga }))
    .sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf);
}

export function userPosition(season) {
  const sorted = standings(season);
  return sorted.findIndex((t) => t.club === season.clubId) + 1;
}

export function seasonComplete(season) {
  return !nextFixture(season);
}

// ---------------------------------------------------------------- storage
export function loadSeason() {
  try {
    const raw = localStorage.getItem(SEASON_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSeason(season) {
  try {
    localStorage.setItem(SEASON_KEY, JSON.stringify(season));
  } catch {
    /* storage full or blocked — season just won't persist */
  }
}

export function clearSeason() {
  try {
    localStorage.removeItem(SEASON_KEY);
  } catch {
    /* ignore */
  }
}
