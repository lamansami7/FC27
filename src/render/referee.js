import * as THREE from 'three';
import { PlayerModel } from './players.js';
import { PITCH } from '../game/constants.js';
import { clamp } from '../game/math.js';

/**
 * The man in black.
 *
 * A full player rig driven by its own little brain: he holds a diagonal so he
 * is always side-on to the play, jogs to keep up with the ball, and stops to
 * brandish a card. Purely visual — the simulation owns every decision.
 */
export class Referee {
  constructor(scene) {
    this.pseudo = {
      id: 909,
      name: 'Referee',
      num: 1,
      team: 'home',
      isKeeper: false,
      sentOff: false,
      x: 0,
      z: 18,
      vx: 0,
      vz: 0,
      speed: 0,
      facing: 0,
      sprinting: false,
      stamina: 1,
      kickAnim: 0,
      kickProgress: 1,
      kickLeg: 1,
      tackleAnim: 0,
      diveAnim: 0,
      diveDir: 0,
      flash: 0,
      celebrate: 0,
      headerAnim: 0,
      jumpAnim: 0,
    };

    this.model = new PlayerModel(
      this.pseudo,
      { primary: '#171b24', secondary: '#0b0d13', accent: '#ffd166', pattern: 'plain' },
      {
        primary: 0x171b24,
        secondary: 0x0b0d13,
        accent: 0xffd166,
        plain: true,
        captain: false,
      },
    );
    this.model.setSelected(false);
    this.model.ring.visible = false;
    this.model.streak.visible = false;
    this.model.blob.material.opacity = 0.26;
    scene.add(this.model.root);

    // the card itself: a small coloured panel that appears in his hand
    this.card = new THREE.Mesh(
      new THREE.PlaneGeometry(0.13, 0.18),
      new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide, transparent: true, opacity: 0 }),
    );
    this.card.position.set(0.16, -0.28, 0.12);
    this.card.rotation.x = -0.3;
    this.model.arms[1].elbow.add(this.card);

    this.cardTimer = 0;
    this.target = { x: 0, z: 18 };
    this.hold = 0;
    this.t = 0;
  }

  /** Raise a card for a couple of seconds. */
  showCard(color, seconds = 2.2) {
    this.card.material.color.set(color === 'red' ? 0xff3355 : 0xffd166);
    this.cardTimer = seconds;
    this.card.material.opacity = 1;
    this.hold = seconds;
  }

  update(dt, match) {
    const p = this.pseudo;
    this.t += dt;
    const ball = match.ball;

    if (this.hold > 0) {
      this.hold -= dt;
      p.speed = 0;
      p.vx = 0;
      p.vz = 0;
      // arm out with the card
      const a = this.model.arms[1];
      a.shoulder.rotation.x = -1.95;
      a.shoulder.rotation.z = 0.5;
      a.elbow.rotation.x = -0.4;
      this.card.material.opacity = Math.min(1, this.cardTimer * 2);
      if (this.cardTimer > 0) this.cardTimer -= dt;
    } else {
      this.card.material.opacity = Math.max(0, this.card.material.opacity - dt * 3);
      // stay on the diagonal, goal-side of the ball but out of the way
      const side = this.t % 24 < 12 ? 1 : -1;
      this.target.x = clamp(ball.x * 0.82, -PITCH.halfL + 8, PITCH.halfL - 8);
      this.target.z = clamp(ball.z * 0.5 + side * 10, -PITCH.halfW + 5, PITCH.halfW - 5);

      const dx = this.target.x - p.x;
      const dz = this.target.z - p.z;
      const d = Math.hypot(dx, dz);
      const want = d > 2.5 ? Math.min(6.3, 2.5 + d * 0.35) : 0;
      const ax = d > 0.01 ? (dx / d) * want : 0;
      const az = d > 0.01 ? (dz / d) * want : 0;
      const accel = 16;
      const dvx = ax - p.vx;
      const dvz = az - p.vz;
      const dv = Math.hypot(dvx, dvz);
      const step = Math.min(dv, accel * dt);
      if (dv > 1e-5) {
        p.vx += (dvx / dv) * step;
        p.vz += (dvz / dv) * step;
      }
      p.x = clamp(p.x + p.vx * dt, -PITCH.halfL + 3, PITCH.halfL - 3);
      p.z = clamp(p.z + p.vz * dt, -PITCH.halfW + 3, PITCH.halfW - 3);
      p.speed = Math.hypot(p.vx, p.vz);
      p.sprinting = p.speed > 5;
      if (p.speed > 0.4) {
        const face = Math.atan2(p.vx, p.vz);
        p.facing += Math.atan2(Math.sin(face - p.facing), Math.cos(face - p.facing)) * Math.min(1, dt * 9);
      } else {
        // watch the ball while standing
        const face = Math.atan2(ball.x - p.x, ball.z - p.z);
        p.facing += Math.atan2(Math.sin(face - p.facing), Math.cos(face - p.facing)) * Math.min(1, dt * 3);
      }
    }

    this.model.update(dt, ball);
  }
}
