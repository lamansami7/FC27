/**
 * FC27 · NIGHT LEAGUE — world constants and gameplay tuning.
 * Coordinates: x = along the pitch length, z = across the width, y = up.
 * Home attacks +x. Away attacks -x.
 */

export const PITCH = {
  length: 105,
  width: 68,
  halfL: 52.5,
  halfW: 34,
  goalWidth: 7.32,
  goalHeight: 2.44,
  goalDepth: 2.0,
  boxDepth: 16.5,
  boxWidth: 40.32,
  sixDepth: 5.5,
  sixWidth: 18.32,
  circleR: 9.15,
  cornerR: 1,
};

export const BALL = {
  radius: 0.14,
  gravity: -17.5,
  groundRestitution: 0.62,
  wallRestitution: 0.78,
  postRestitution: 0.72,
  rollDrag: 1.35, // per-second exponential damping on ground
  airDrag: 0.055,
  magnus: 0.00042, // curve from spin
  maxSpeed: 42,
  controlRadius: 1.12,
  shotRadius: 1.45,
};

export const PLAYER = {
  radius: 0.44,
  height: 1.82,
  walkSpeed: 3.4,
  runSpeed: 6.6,
  sprintSpeed: 8.55,
  accel: 26,
  decel: 34,
  turnRate: 12,
  staminaDrain: 0.105, // per second sprinting
  staminaRegen: 0.095,
  kickCooldown: 0.26,
  controlCooldown: 0.2,
  tackleRadius: 1.0,
  keeperReach: 3.6,
};

export const MATCH = {
  dt: 1 / 60,
  maxSubSteps: 5,
  kickoffPause: 1.6,
  celebrationTime: 3.2,
  halftimePause: 3.6,
  outOfPlayPause: 1.3,
  autoSwitchRadius: 26,
};

/**
 * Difficulty presets. Every value is a *multiplier on the opponent's* ability,
 * so the user's team is always authored at par and the AI is scaled around it.
 */
export const DIFFICULTY = {
  rookie: {
    id: 'rookie',
    label: 'Rookie',
    blurb: 'Relaxed pace, forgiving defending',
    speed: 0.87,
    reaction: 0.36,
    accuracy: 0.48,
    aggression: 0.5,
    keeper: 0.6,
    aiShotRange: 24,
    press: 0.75,
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    blurb: 'Balanced, competitive football',
    speed: 0.96,
    reaction: 0.2,
    accuracy: 0.72,
    aggression: 0.78,
    keeper: 0.8,
    aiShotRange: 29,
    press: 1,
  },
  legendary: {
    id: 'legendary',
    label: 'Legendary',
    blurb: 'Ruthless pressing, clinical finishing',
    speed: 1.04,
    reaction: 0.1,
    accuracy: 0.9,
    aggression: 0.95,
    keeper: 0.92,
    aiShotRange: 34,
    press: 1.25,
  },
};

export const MATCH_LENGTHS = {
  blitz: { id: 'blitz', label: 'Blitz', minutes: 2, blurb: '~2 min. pure chaos' },
  quick: { id: 'quick', label: 'Quick', minutes: 4, blurb: '~4 min. warm-up' },
  standard: { id: 'standard', label: 'Standard', minutes: 6, blurb: '~6 min. full match' },
  epic: { id: 'epic', label: 'Epic', minutes: 10, blurb: '~10 min. marathon' },
};

export const CAMERA_MODES = [
  { id: 'broadcast', label: 'Broadcast' },
  { id: 'tv', label: 'Tactical' },
  { id: 'closeup', label: 'Dynamic' },
  { id: 'player', label: 'Behind Player' },
];

export const QUALITY_PRESETS = {
  auto: { id: 'auto', label: 'Auto', blurb: 'Adapts to your machine' },
  high: { id: 'high', label: 'High', blurb: 'Bloom + shadows + full res' },
  medium: { id: 'medium', label: 'Medium', blurb: 'No bloom, full res' },
  low: { id: 'low', label: 'Low', blurb: 'Fastest — for older laptops' },
};

export const GAME_MODES = {
  league: {
    id: 'league',
    label: 'League',
    blurb: 'Play a season of fixtures',
    icon: '🏆',
  },
  friendly: {
    id: 'friendly',
    label: 'Friendly',
    blurb: 'One-off match',
    icon: '⚽',
  },
  practice: {
    id: 'practice',
    label: 'Practice',
    blurb: 'Open pitch, no pressure',
    icon: '🎯',
  },
};
