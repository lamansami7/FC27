/**
 * Unified input: keyboard, mouse, gamepad and a drag-anywhere touch stick.
 *
 * Exposes a normalised movement vector in *screen space* (moveX = right,
 * moveZ = down) plus edge-triggered actions. The camera converts screen space
 * into pitch space, which is what keeps controls intuitive in every camera mode.
 */
export class Input {
  constructor(canvas, touchEls) {
    this.canvas = canvas;
    this.keys = new Set();
    this.moveX = 0;
    this.moveZ = 0;
    this.sprint = false;
    this.actions = [];
    this.charging = false;
    this.chargeStart = 0;
    this.chargeValue = 0;

    /** touch stick state, in screen space */
    this.stick = { x: 0, z: 0, active: false, id: null, ox: 0, oy: 0 };
    this.touchSprint = false;

    this.listeners = { camera: [], pause: [], mute: [], fullscreen: [], restart: [], help: [] };
    this._padPrev = {};
    this._hasGamepad = false;

    this._bindKeyboard();
    this._bindMouse();
    if (touchEls) this._bindTouch(touchEls);
    this._bindGamepadEvents();
  }

  on(evt, fn) {
    (this.listeners[evt] ||= []).push(fn);
    return this;
  }

  fire(evt, ...args) {
    (this.listeners[evt] || []).forEach((f) => f(...args));
  }

  // ------------------------------------------------------------- keyboard
  _bindKeyboard() {
    const MOVE_KEYS = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Space', 'KeyJ', 'KeyK', 'KeyX', 'KeyZ', 'KeyB', 'KeyV', 'KeyT', 'ShiftLeft', 'ShiftRight',
    ]);

    window.addEventListener('keydown', (e) => {
      // never hijack keys while typing in a field
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const k = e.code;
      if (MOVE_KEYS.has(k)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(k);

      switch (k) {
        case 'KeyC': this.fire('camera'); break;
        case 'Escape': case 'KeyP': this.fire('pause'); break;
        case 'KeyM': this.fire('mute'); break;
        case 'KeyF': this.fire('fullscreen'); break;
        case 'KeyH': case 'Slash': this.fire('help'); break;
        case 'KeyR': this.fire('restart'); break;
        case 'Space': this.pushAction('pass'); break;
        case 'KeyJ': case 'KeyX': this.startCharge(); break;
        case 'KeyB': this.pushAction('finesse'); break;
        case 'KeyV': this.pushAction('through'); break;
        case 'KeyK': case 'KeyZ': this.pushAction('tackle'); break;
        case 'KeyT': this.pushAction('sub'); break;
        case 'KeyQ': case 'Tab': this.pushAction('switch'); break;
        default: break;
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyJ' || e.code === 'KeyX') this.releaseCharge();
    });

    // dropping focus must not leave the player sprinting forever
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.charging = false;
      this.chargeValue = 0;
    });
  }

  // ---------------------------------------------------------------- mouse
  _bindMouse() {
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.startCharge();
      if (e.button === 2) this.pushAction('pass');
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.releaseCharge();
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---------------------------------------------------------------- touch
  _bindTouch(t) {
    const zone = t.stick;
    const knob = t.knob;
    const R = 54;

    const setStick = (dx, dy) => {
      const d = Math.hypot(dx, dy);
      if (d > R) {
        dx = (dx / d) * R;
        dy = (dy / d) * R;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // screen space: +x right, +y down
      this.stick.x = dx / R;
      this.stick.z = dy / R;
    };

    const onStart = (e) => {
      const touch = e.changedTouches[0];
      this.stick.id = touch.identifier;
      this.stick.active = true;
      const rect = zone.getBoundingClientRect();
      this.stick.ox = rect.left + rect.width / 2;
      this.stick.oy = rect.top + rect.height / 2;
      setStick(touch.clientX - this.stick.ox, touch.clientY - this.stick.oy);
      e.preventDefault();
    };

    const onMove = (e) => {
      if (this.stick.id === null) return;
      const touch = [...e.touches].find((x) => x.identifier === this.stick.id);
      if (!touch) return;
      setStick(touch.clientX - this.stick.ox, touch.clientY - this.stick.oy);
      e.preventDefault();
    };

    const onEnd = (e) => {
      if (this.stick.id === null) return;
      this.stick.id = null;
      this.stick.active = false;
      this.stick.x = 0;
      this.stick.z = 0;
      knob.style.transform = 'translate(0,0)';
      e.preventDefault();
    };

    zone.addEventListener('touchstart', onStart, { passive: false });
    zone.addEventListener('touchmove', onMove, { passive: false });
    zone.addEventListener('touchend', onEnd);
    zone.addEventListener('touchcancel', onEnd);

    const bindBtn = (btn, down, up) => {
      if (!btn) return;
      btn.addEventListener('touchstart', (e) => {
        down();
        e.preventDefault();
        e.stopPropagation();
      }, { passive: false });
      btn.addEventListener('touchend', (e) => {
        (up || (() => {}))();
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('mousedown', (e) => {
        down();
        e.preventDefault();
      });
      btn.addEventListener('mouseup', (e) => {
        (up || (() => {}))();
        e.preventDefault();
      });
    };

    bindBtn(t.pass, () => this.pushAction('pass'));
    bindBtn(t.shoot, () => this.startCharge(), () => this.releaseCharge());
    bindBtn(t.sprint, () => { this.touchSprint = true; }, () => { this.touchSprint = false; });
    bindBtn(t.switch, () => this.pushAction('switch'));
  }

  // -------------------------------------------------------------- gamepad
  _bindGamepadEvents() {
    window.addEventListener('gamepadconnected', () => {
      this._hasGamepad = true;
    });
    window.addEventListener('gamepaddisconnected', () => {
      this._hasGamepad = false;
    });
  }

  /** True when the device has a coarse pointer (touch). Re-evaluated live so
    viewport changes (desktop ↔ mobile) update touch UI accordingly. */
  get isTouch() {
    return (
      typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
    ) || 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  }

  pushAction(a) {
    // one pending action at a time is plenty and avoids double-shots
    this.actions.push(a);
  }

  startCharge() {
    if (this.charging) return;
    this.charging = true;
    this.chargeStart = performance.now();
    this.chargeValue = 0.3;
  }

  releaseCharge() {
    if (!this.charging) return;
    this.charging = false;
    const held = (performance.now() - this.chargeStart) / 1000;
    const power = Math.min(1, 0.36 + held * 1.05);
    this.actions.push({ type: 'shoot', power });
    this.chargeValue = 0;
  }

  /** Read the first connected gamepad, if any. */
  _pollGamepad() {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (pad && pad.connected) return pad;
    }
    return null;
  }

  update() {
    let x = 0;
    let z = 0;
    let sprint = false;

    // ---- keyboard ----
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    // ---- touch overrides when the stick is held ----
    if (this.stick.active) {
      x = this.stick.x;
      z = this.stick.z;
    }
    if (this.touchSprint) sprint = true;

    // ---- gamepad ----
    const pad = this._pollGamepad();
    if (pad) {
      const ax = pad.axes[0] || 0;
      const ay = pad.axes[1] || 0;
      if (Math.hypot(ax, ay) > 0.2) {
        x = ax;
        z = ay;
      }
      const pressed = (i) => !!pad.buttons[i]?.pressed;
      const edge = (i, name) => {
        const now = pressed(i);
        if (now && !this._padPrev[name]) this._padPrev[name] = true;
        else if (!now) this._padPrev[name] = false;
        return now && !this._padPrev[name + '_fired'] && (this._padPrev[name + '_fired'] = now);
      };
      // A / cross: pass. B / circle: tackle. X: shoot charge. RT: sprint.
      if (pressed(0) && !this._padPrev.a) this.pushAction('pass');
      this._padPrev.a = pressed(0);
      if (pressed(1) && !this._padPrev.b) this.pushAction('tackle');
      this._padPrev.b = pressed(1);
      if (pressed(2) && !this._padPrev.x) this.startCharge();
      if (!pressed(2) && this._padPrev.x) this.releaseCharge();
      this._padPrev.x = pressed(2);
      if (pressed(4) && !this._padPrev.lb) this.pushAction('switch');
      this._padPrev.lb = pressed(4);
      if (pressed(5)) sprint = true;
      if (pressed(9) && !this._padPrev.start) this.fire('pause');
      this._padPrev.start = pressed(9);
      void edge;
    }

    // normalise, keeping sub-unit magnitudes so you can walk slowly
    const mag = Math.hypot(x, z);
    if (mag > 1) {
      x /= mag;
      z /= mag;
    }
    // deadzone to stop stick drift
    if (Math.hypot(x, z) < 0.12) {
      x = 0;
      z = 0;
    }

    this.moveX = x;
    this.moveZ = z;
    this.sprint = sprint;

    if (this.charging) {
      const held = (performance.now() - this.chargeStart) / 1000;
      this.chargeValue = Math.min(1, 0.36 + held * 1.05);
    }
  }

  takeActions() {
    const a = this.actions;
    this.actions = [];
    return a;
  }
}
