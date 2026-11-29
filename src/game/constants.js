/**
 * FC27 · NIGHT LEAGUE — world constants.
 * Coordinates: x = along the pitch length, z = across the width, y = up.
 * Home team defends -x and attacks +x. Away is mirrored.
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
  wallRestitution: 0.66,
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
  staminaDrain: 0.115, // per second sprinting
  staminaRegen: 0.085,
  kickCooldown: 0.28,
  controlCooldown: 0.22,
  tackleRadius: 1.0,
  keeperReach: 3.6,
};

export const MATCH = {
  dt: 1 / 60,
  maxSubSteps: 5,
  kickoffPause: 1.9,
  celebrationTime: 3.6,
  halftimePause: 4.2,
  autoSwitchRadius: 26,
};

export const DIFFICULTY = {
  rookie: {
    id: 'rookie',
    label: 'Rookie',
    blurb: 'Relaxed pace, forgiving defending',
    speed: 0.86,
    reaction: 0.34,
    accuracy: 0.5,
    aggression: 0.55,
    keeper: 0.62,
    aiShotRange: 24,
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    blurb: 'Balanced, competitive football',
    speed: 0.95,
    reaction: 0.19,
    accuracy: 0.72,
    aggression: 0.78,
    keeper: 0.8,
    aiShotRange: 29,
  },
  legendary: {
    id: 'legendary',
    label: 'Legendary',
    blurb: 'Ruthless pressing, clinical finishing',
    speed: 1.045,
    reaction: 0.09,
    accuracy: 0.9,
    aggression: 0.95,
    keeper: 0.93,
    aiShotRange: 34,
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
];
