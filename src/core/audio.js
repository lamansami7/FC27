/**
 * Fully synthesized audio — no samples, no downloads.
 * Crowd bed (filtered noise), kicks, whistles, posts, goal roar.
 */
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.ready = false;
    this.master = null;
    this.crowdGain = null;
    this.crowdTarget = 0.16;
    this._goalCooldown = 0;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(ctx.destination);

    // master soft limiter
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    comp.connect(this.master);

    this.bus = ctx.createGain();
    this.bus.gain.value = 0.95;
    this.bus.connect(comp);

    // ----- crowd: brown-ish noise in a big band -----
    const len = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 640;
    bp.Q.value = 0.55;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0;
    this.crowdFilter = bp;
    src.connect(bp).connect(lp).connect(this.crowdGain).connect(this.bus);
    src.start();

    this.ready = true;
    this.setCrowd(0.16);
  }

  resume() {
    if (!this.ctx) this.init();
    if (this.ctx?.state === 'suspended') this.ctx.resume();
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.master) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.9 : 0, this.ctx.currentTime, 0.05);
    }
    return this.enabled;
  }

  setCrowd(v) {
    if (!this.crowdGain || !this.ctx) return;
    this.crowdTarget = v;
    this.crowdGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.4);
  }

  /** Excited crowd swell: raises the crowd bed temporarily. */
  crowdSwell(amount = 0.5, seconds = 3) {
    if (!this.ctx) return;
    if (this._goalCooldown > 0 && amount > 0.5) return;
    this._goalCooldown = seconds * 0.6;
    const t = this.ctx.currentTime;
    const g = this.crowdGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(Math.max(0.08, this.crowdTarget), t);
    g.linearRampToValueAtTime(this.crowdTarget + amount, t + 0.22);
    g.exponentialRampToValueAtTime(Math.max(0.06, this.crowdTarget), t + seconds);

    // a bright harmonic layer for the roar
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 900;
    filt.Q.value = 0.9;
    osc.type = 'sawtooth';
    osc.frequency.value = 110;
    og.gain.value = 0;
    osc.connect(filt).connect(og).connect(this.bus);
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.035 * amount, t + 0.2);
    og.gain.exponentialRampToValueAtTime(0.0008, t + seconds);
    osc.start(t);
    osc.stop(t + seconds + 0.1);
  }

  /** Kick thump: short noise burst + pitch-dropping sine. */
  kick(power = 1) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(this.bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5 * power, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180 + power * 90, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.14);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + 0.18);

    // leather texture
    const n = ctx.createBufferSource();
    const len = Math.floor(ctx.sampleRate * 0.06);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    n.buffer = buf;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 1800;
    const ng = ctx.createGain();
    ng.gain.value = 0.16 * power;
    n.connect(nf).connect(ng).connect(this.bus);
    n.start(t);
  }

  bounce(power = 1) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const v = Math.min(1, power / 12);
    const g = ctx.createGain();
    g.connect(this.bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16 * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(90, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.09);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  post() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(this.bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.42, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    for (const [f, mul] of [[820, 1], [1240, 0.55], [2460, 0.3], [3720, 0.15]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      const og = ctx.createGain();
      og.gain.value = mul;
      osc.connect(og).connect(g);
      osc.start(t);
      osc.stop(t + 0.9);
    }
    this.crowdSwell(0.22, 2.2);
  }

  whistle(long = false) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = long ? 0.85 : 0.32;
    const g = ctx.createGain();
    g.connect(this.bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
    g.gain.setValueAtTime(0.2, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 2350;
    const vib = ctx.createOscillator();
    vib.frequency.value = 22;
    const vg = ctx.createGain();
    vg.gain.value = 90;
    vib.connect(vg).connect(osc.frequency);
    osc.connect(g);
    osc.start(t);
    vib.start(t);
    osc.stop(t + dur + 0.05);
    vib.stop(t + dur + 0.05);
  }

  goal(isUser = true) {
    if (!this.ctx || !this.enabled) return;
    this.crowdSwell(isUser ? 0.72 : 0.42, 4.2);
    this.whistle(true);
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // low impact boom
    const g = ctx.createGain();
    g.connect(this.bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t);
    osc.frequency.exponentialRampToValueAtTime(36, t + 1.2);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + 1.5);
  }

  /** A booking: the ref's whistle plus a dull, disappointed thud from the crowd. */
  card() {
    if (!this.ctx || !this.enabled) return;
    this.whistle(false);
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(this.bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.24, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(64, t + 0.42);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + 0.5);
    this.crowdSwell(0.12, 1.6);
  }

  /** Whistle for a set piece, quieter than the goal whistle. */
  setPiece() {
    this.whistle(false);
  }

  tackle() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.14);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.4);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1300;
    const g = ctx.createGain();
    g.gain.value = 0.18;
    src.connect(f).connect(g).connect(this.bus);
    src.start(t);
  }

  tick() {
    // UI click
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(this.bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 900;
    osc.connect(g);
    osc.start(t);
    osc.stop(t + 0.09);
  }
}
