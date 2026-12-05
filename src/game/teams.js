/**
 * Clubs, kits and formations. Everything is fictional so the game is free to
 * ship, but the kits are designed to read instantly at a distance on broadcast cam.
 */

export const CLUBS = [
  {
    id: 'nightwatch',
    name: 'Nightwatch FC',
    short: 'NGT',
    primary: '#00e39a',
    secondary: '#0a1626',
    accent: '#0a1626',
    pattern: 'sash',
    style: 'balanced',
    motto: 'Own the dark.',
  },
  {
    id: 'violet',
    name: 'Violet Athletic',
    short: 'VIO',
    primary: '#7c5cff',
    secondary: '#f4f0ff',
    accent: '#f4f0ff',
    pattern: 'stripes',
    style: 'technical',
    motto: 'Play between the lines.',
  },
  {
    id: 'harbor',
    name: 'Harbor City',
    short: 'HBC',
    primary: '#2f7bff',
    secondary: '#ffffff',
    accent: '#ffffff',
    pattern: 'hoops',
    style: 'counter',
    motto: 'Built on the docks.',
  },
  {
    id: 'redline',
    name: 'Redline SC',
    short: 'RED',
    primary: '#ff3355',
    secondary: '#161013',
    accent: '#161013',
    pattern: 'stripes',
    style: 'pressing',
    motto: 'No brakes.',
  },
  {
    id: 'kites',
    name: 'Golden Kites',
    short: 'GLD',
    primary: '#ffc63d',
    secondary: '#132038',
    accent: '#132038',
    pattern: 'sash',
    style: 'possession',
    motto: 'Float above.',
  },
  {
    id: 'veridian',
    name: 'Veridian Park',
    short: 'VRD',
    primary: '#8fd94a',
    secondary: '#0e2a20',
    accent: '#0e2a20',
    pattern: 'hoops',
    style: 'balanced',
    motto: 'Grow, then strike.',
  },
  {
    id: 'frost',
    name: 'Frost Wolves',
    short: 'FRW',
    primary: '#8be9ff',
    secondary: '#0b1c33',
    accent: '#0b1c33',
    pattern: 'pinstripes',
    style: 'counter',
    motto: 'Cold blood, warm heart.',
  },
  {
    id: 'ember',
    name: 'Ember Rovers',
    short: 'EMB',
    primary: '#ff7a29',
    secondary: '#1b1016',
    accent: '#1b1016',
    pattern: 'stripes',
    style: 'pressing',
    motto: 'Burn the ninety.',
  },
  {
    id: 'cobalt',
    name: 'Cobalt Union',
    short: 'COB',
    primary: '#1b3dcb',
    secondary: '#e8eeff',
    accent: '#e8eeff',
    pattern: 'sash',
    style: 'possession',
    motto: 'One city, one blue.',
  },
  {
    id: 'blackline',
    name: 'Blackline 27',
    short: 'BLK',
    primary: '#151a22',
    secondary: '#c8ff2e',
    accent: '#c8ff2e',
    pattern: 'pinstripes',
    style: 'technical',
    motto: 'Twenty-seven forever.',
  },
  {
    id: 'tide',
    name: 'Tidewater',
    short: 'TID',
    primary: '#12b8b0',
    secondary: '#f6f9ff',
    accent: '#f6f9ff',
    pattern: 'hoops',
    style: 'possession',
    motto: 'Roll in, roll out.',
  },
  {
    id: 'onyx',
    name: 'Onyx Rangers',
    short: 'ONX',
    primary: '#2b2f3a',
    secondary: '#ff3d81',
    accent: '#ff3d81',
    pattern: 'sash',
    style: 'pressing',
    motto: 'No quarter given.',
  },
];

export function clubById(id) {
  return CLUBS.find((c) => c.id === id) || CLUBS[0];
}

/**
 * Formation for a 7-a-side shape (GK + 6). Coordinates are given for a team
 * attacking +x; the mirror handles the other team.
 * role weights drive AI behaviour.
 */
export const FORMATION = [
  { role: 'GK', x: -47.5, z: 0, num: 1, label: 'GK' },
  { role: 'LB', x: -28, z: -17, num: 3, label: 'LB' },
  { role: 'CB', x: -32, z: 0, num: 5, label: 'CB' },
  { role: 'RB', x: -28, z: 17, num: 2, label: 'RB' },
  { role: 'CM', x: -9, z: -12, num: 8, label: 'LM' },
  { role: 'CM', x: -9, z: 12, num: 6, label: 'RM' },
  { role: 'ST', x: 14, z: 0, num: 9, label: 'ST' },
];

export const PLAYER_NAMES = [
  'Adeyemi', 'Braga', 'Castillo', 'Duarte', 'Eriksen', 'Fontaine', 'Gato', 'Halvorsen',
  'Ibarra', 'Jovic', 'Kalu', 'Lindqvist', 'Moreau', 'Nakamura', 'Okafor', 'Petrov',
  'Quinn', 'Ramos', 'Sorensen', 'Tanaka', 'Ueda', 'Varga', 'Walsh', 'Ximenes',
  'Yilmaz', 'Zubiri', 'Achterberg', 'Bianchi', 'Cardenas', 'Dlamini', 'Eze', 'Ferreira',
];

/**
 * Substitutes. Four shirts on the bench: a midfielder, a striker, a defender
 * and a spare keeper, which is what a seven-a-side squad sheet looks like.
 */
export const BENCH = [
  { role: 'CM', label: 'CM', num: 14 },
  { role: 'ST', label: 'ST', num: 19 },
  { role: 'CB', label: 'CB', num: 15 },
  { role: 'GK', label: 'GK', num: 13 },
];

export function makeBench(club, rng, taken = null) {
  // no duplicate shirts: a bench name that matches a starter produced
  // "Ximenes > Ximenes" substitutions on the feed
  const used = new Set(taken || []);
  return BENCH.map((slot, i) => {
    let name;
    let guard = 0;
    do {
      name = PLAYER_NAMES[Math.floor(rng() * PLAYER_NAMES.length)];
      guard++;
    } while (used.has(name) && guard < 60);
    used.add(name);
    const base = slot.role === 'GK' ? 0.89 : 0.845;
    return {
      id: `${club.id}-bench-${i}`,
      name,
      num: slot.num,
      role: slot.role,
      label: slot.label,
      pace: base + rng() * 0.16,
      power: base + rng() * 0.16,
    };
  });
}

export function makeSquad(club, rng, isUser = false) {
  const used = new Set();
  return FORMATION.map((slot, i) => {
    let name;
    let guard = 0;
    do {
      name = PLAYER_NAMES[Math.floor(rng() * PLAYER_NAMES.length)];
      guard++;
    } while (used.has(name) && guard < 60);
    used.add(name);
    // small per-player ability spread so squads feel human
    const base = slot.role === 'GK' ? 0.9 : 0.86;
    return {
      id: `${club.id}-${slot.role}-${i}`,
      name,
      num: slot.num,
      role: slot.role,
      label: slot.label,
      pace: base + rng() * 0.18,
      power: base + rng() * 0.18,
      isUser,
    };
  });
}
