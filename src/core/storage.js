/**
 * Persistence layer. Local-first (localStorage) with an optional Supabase
 * leaderboard backend that activates when credentials are configured.
 *
 * Local history always works so the game is playable offline.
 */

const KEY_HISTORY = 'fc27.history.v1';
const KEY_SETTINGS = 'fc27.settings.v1';
const KEY_NAME = 'fc27.name.v1';

export const DEFAULT_SETTINGS = {
  club: 'nightwatch',
  difficulty: 'pro',
  length: 'quick',
  camera: 'broadcast',
  audio: true,
  // Auto starts every machine on a preset it can actually run; the detector
  // picks low on weak integrated GPUs and high on a real card.
  quality: 'auto',
  name: 'You',
};

function safeGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const store = {
  getSettings() {
    return { ...DEFAULT_SETTINGS, ...safeGet(KEY_SETTINGS, {}) };
  },
  saveSettings(patch) {
    const next = { ...this.getSettings(), ...patch };
    safeSet(KEY_SETTINGS, next);
    return next;
  },
  getName() {
    try {
      return localStorage.getItem(KEY_NAME) || 'You';
    } catch {
      return 'You';
    }
  },
  setName(n) {
    try {
      localStorage.setItem(KEY_NAME, String(n || 'You').slice(0, 18));
    } catch {
      /* ignore */
    }
  },
  getHistory() {
    return safeGet(KEY_HISTORY, []);
  },
  addResult(res) {
    const history = this.getHistory();
    const entry = {
      at: Date.now(),
      outcome: res.outcome,
      home: res.home,
      away: res.away,
      userScore: res.userScore,
      oppScore: res.oppScore,
      club: res.userClub.id,
      opponent: res.oppClub.id,
      difficulty: res.difficulty,
      possession: res.possession,
      shots: res.stats.user.shots,
      points: res.points,
      name: this.getName(),
    };
    history.unshift(entry);
    safeSet(KEY_HISTORY, history.slice(0, 60));
    return entry;
  },
  /** Local leaderboard derived from match history. */
  leaderboard(limit = 6) {
    const map = new Map();
    for (const h of this.getHistory()) {
      const k = h.name || 'You';
      const cur = map.get(k) || { name: k, pts: 0, wins: 0, played: 0 };
      cur.pts += h.points || 0;
      cur.played++;
      if (h.outcome === 'win') cur.wins++;
      map.set(k, cur);
    }
    return [...map.values()]
      .sort((a, b) => b.pts - a.pts || b.wins - a.wins)
      .slice(0, limit)
      .map((r) => ({ ...r, pts: r.pts, me: r.name === this.getName() }));
  },
  stats() {
    const h = this.getHistory();
    const wins = h.filter((x) => x.outcome === 'win').length;
    const goals = h.reduce((a, x) => a + (x.userScore || 0), 0);
    return { played: h.length, wins, goals };
  },
};

/**
 * Optional Supabase backend. The game works without it; when a project URL and
 * anon key are supplied (via window.FC27_CONFIG or env at build time) results
 * are also published to a shared leaderboard.
 */
export class Cloud {
  constructor(config = {}) {
    this.url = (config.supabaseUrl || '').replace(/\/$/, '');
    this.key = config.supabaseKey || '';
    this.table = config.table || 'fc27_scores';
    this.enabled = !!(this.url && this.key);
    this.online = false;
  }

  async health() {
    if (!this.enabled) return false;
    try {
      const r = await fetch(`${this.url}/rest/v1/${this.table}?select=id&limit=1`, {
        headers: { apikey: this.key, Authorization: `Bearer ${this.key}` },
      });
      this.online = r.ok;
      return r.ok;
    } catch {
      this.online = false;
      return false;
    }
  }

  async publish(entry) {
    if (!this.enabled) return false;
    try {
      const r = await fetch(`${this.url}/rest/v1/${this.table}`, {
        method: 'POST',
        headers: {
          apikey: this.key,
          Authorization: `Bearer ${this.key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          name: entry.name,
          club: entry.club,
          opponent: entry.opponent,
          home_score: entry.home,
          away_score: entry.away,
          outcome: entry.outcome,
          points: entry.points,
          difficulty: entry.difficulty,
          created_at: new Date(entry.at).toISOString(),
        }),
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  async top(limit = 8) {
    if (!this.enabled) return null;
    try {
      const r = await fetch(
        `${this.url}/rest/v1/${this.table}?select=name,points,club,outcome,created_at&order=points.desc&limit=${limit}`,
        { headers: { apikey: this.key, Authorization: `Bearer ${this.key}` } },
      );
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    }
  }
}
