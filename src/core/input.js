/**
 * Unified input: keyboard + mouse + gamepad + touch stick/buttons.
 * Exposes a normalised vector plus edge-triggered actions.
 */
export class Input {
  constructor(canvas, touchEls) {
    this.canvas = canvas;
    this.keys = new Set();
    this.moveX = 0;
    this.moveZ = 0;
    this.sprint = false;
    this.actions = [];
    this.chargeStart = 0;
    this.charging = false;
    this.chargeValue = 0;
    this.touch = { x: 0, z: 0, active: false };
    this.listeners = { camera: [], pause: [], mute: [], fullscreen: [], restart: [] };
    this.sensitivity = 1;
    this._gestureStart = 0;
    this._bindKeyboard();
    this._bindMouse();
    this._bindGamepad();
    if (touchEls) this._bindTouch(touchEls);
  }

  on(evt, fn) {
    (this.listeners[evt] ||= []).push(fn);
    return this;
  }

  fire(evt, ...args) {
    (this.listeners[evt] || []).forEach((f) => f(...args));
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) {
        if (['Space'].includes(e.code)) e.preventDefault();
        return;
      }
      const k = e.code;
      this.keys.add(k);
      if (k === 'KeyC') this.fire('camera');
      if (k === 'Escape' || k === 'KeyP') this.fire('pause');
      if (k === 'KeyM') this.fire('mute');
      if (k === 'KeyF') this.fire('fullscreen');
      if (k === 'KeyR') this.fire('restart');
      if (k === 'Space') {
        e.preventDefault();
        this.pushAction('pass');
      }
      if (k === 'KeyJ' || k === 'KeyX') {
        e.preventDefault();
        this.startCharge();
      }
      if (k === 'KeyK' || k === 'KeyZ') {
        e.preventDefault();
        this.pushAction('tackle');
      }
      if (k === 'KeyQ') this.pushAction('switch');
    });
    window.addEventListener('keyup', (e) => {
      const k = e.code;
      this.keys.delete(k);
      if (k === 'KeyJ' || k === 'KeyX') this.releaseCharge();
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  _bindMouse() {
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.startCharge();
      if (e.button === 2) this.pushAction('pass');
    });
    this.canvas.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.releaseCharge();
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _bindGamepad() {
    this.pad = null;
  }

  _bindTouch(t) {
    const stick = t.stick;
    const knob = t.knob;
    const R = 52;
    let activeId = null;

    const start = (e) => {
      const touch = e.changedTouches[0];
      activeId = touch.identifier;
      this.touch.active = true;
      stick.setPointerCapture?.(touch.identifier);
      move(e);
      e.preventDefault();
    };
    const move = (e) => {
      const touch = [...e.touches].find((x) => x.identifier === activeId);
      if (!touch) return;
      const rect = stick.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = touch.clientX - cx;
      let dy = touch.clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > R) {
        dx = (dx / d) * R;
        dy = (dy / d) * R;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // screen x -> pitch z (across), screen y -> pitch x (down = toward +x,
      // i.e. toward the near touchline of the broadcast camera)
      this.touch.z = dx / R;
      this.touch.x = dy / R;
      e.preventDefault();
    };
    const end = (e) => {
      activeId = null;
      this.touch.active = false;
      this.touch.x = 0;
      this.touch.z = 0;
      knob.style.transform = 'translate(0,0)';
      e.preventDefault();
    };

    stick.addEventListener('touchstart', start, { passive: false });
    stick.addEventListener('touchmove', move, { passive: false });
    stick.addEventListener('touchend', end);
    stick.addEventListener('touchcancel', end);

    const bindBtn = (btn, down, up) => {
      btn.addEventListener('touchstart', (e) => {
        down();
        e.preventDefault();
      }, { passive: false });
      btn.addEventListener('touchend', (e) => {
        if (up) up();
        e.preventDefault();
      });
      btn.addEventListener('mousedown', down);
      btn.addEventListener('mouseup', up || (() => {}));
    };

    bindBtn(t.pass, () => this.pushAction('pass'));
    bindBtn(t.shoot, () => this.startCharge(), () => this.releaseCharge());
    bindBtn(t.sprint, () => {
      this.touchSprint = true;
    }, () => {
      this.touchSprint = false;
    });
  }

  pushAction(a) {
    this.actions.push(a);
  }

  startCharge() {
    if (this.charging) return;
    this.charging = true;
    this.chargeStart = performance.now();
    this.chargeValue = 0.28;
  }

  releaseCharge() {
    if (!this.charging) return;
    this.charging = false;
    const held = (performance.now() - this.chargeStart) / 1000;
    const power = Math.min(1, 0.34 + held * 0.95);
    this.actions.push({ type: 'shoot', power });
    this.chargeValue = 0;
  }

  update() {
    // keyboard vector
    let x = 0;
    let z = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;

    // touch overrides when active
    if (this.touch.active) {
      x = this.touch.x;
      z = this.touch.z;
    }

    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && pads[0];
    if (pad) {
      const ax = pad.axes[0] || 0;
      const ay = pad.axes[1] || 0;
      if (Math.hypot(ax, ay) > 0.18) {
        x = ax;
        z = ay;
      }
      if (pad.buttons[0]?.pressed) this.pushAction('pass');
      if (pad.buttons[7]?.pressed && !this._padShoot) {
        this._padShoot = true;
        this.startCharge();
      }
      if (!pad.buttons[7]?.pressed && this._padShoot) {
        this._padShoot = false;
        this.releaseCharge();
      }
      if (pad.buttons[1]?.pressed && !this._padTackle) {
        this._padTackle = true;
        this.pushAction('tackle');
      }
      if (!pad.buttons[1]?.pressed) this._padTackle = false;
    }

    const mag = Math.hypot(x, z);
    if (mag > 1) {
      x /= mag;
      z /= mag;
    }
    this.moveX = x;
    this.moveZ = z;
    this.sprint =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      !!this.touchSprint ||
      (pad && pad.buttons[5]?.pressed);

    if (this.charging) {
      const held = (performance.now() - this.chargeStart) / 1000;
      this.chargeValue = Math.min(1, 0.34 + held * 0.95);
    }
  }

  takeActions() {
    const a = this.actions;
    this.actions = [];
    return a;
  }
}
