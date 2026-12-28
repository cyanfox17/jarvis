// Keyboard, mouse, gamepad and touch, folded into one small state object the game reads.
// Mouse look prefers pointer lock; where that is refused it falls back to moving the pointer,
// with the screen edges turning the view.
import { clamp } from './math.js';

const KEYS = {
  Space: 'jump', KeyE: 'hook', KeyF: 'act', ShiftLeft: 'reel', ShiftRight: 'reel', KeyZ: 'pay', KeyC: 'camera', KeyG: 'gear', KeyV: 'flaps', KeyB: 'drop', KeyX: 'flare',
  Escape: 'pause', KeyP: 'pause', KeyR: 'restart', Enter: 'ok',
};

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.move = { x: 0, y: 0 };
    this.held = {};
    this.pressed = {};
    this.look = { x: 0, y: 0 };
    this.keys = new Set();
    this.mouse = {};
    this.touch = { x: 0, y: 0, held: {}, on: false };
    this.sens = 1;
    this.invert = false;
    this.locked = false;
    this.free = false; // pointer lock refused
    this.active = false; // game has the controls
    this.device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys';
    this.edge = { x: 0, y: 0 };
    this.padHeld = {};
    this.tapped = -1e9;
    this.onDevice = () => {};
    const on = (t, e, f, o) => t.addEventListener(e, f, o);
    on(window, 'keydown', (e) => {
      if (!this.active && e.code !== 'Escape') return;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Quote'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.setDevice('keys');
      this.keys.add(e.code);
      if (KEYS[e.code]) this.pressed[KEYS[e.code]] = true;
    });
    on(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => this.release());
    // A tap on the picture itself, where no controls are up, skips the scene. The mouse click that
    // browsers make up after a tap is not a mouse.
    on(canvas, 'pointerdown', (e) => e.pointerType === 'touch' && this.active && (this.pressed.ok = true));
    on(canvas, 'mousedown', (e) => {
      if (!this.active || performance.now() - this.tapped < 1000) return;
      this.setDevice('keys');
      this.wantLock();
      if (e.button === 0) this.pressed.hook = this.mouse.left = true;
      if (e.button === 2) this.mouse.right = true;
      if (e.button === 1) this.mouse.mid = true;
    });
    on(window, 'mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
      if (e.button === 1) this.mouse.mid = false;
    });
    on(canvas, 'contextmenu', (e) => e.preventDefault());
    on(window, 'mousemove', (e) => {
      if (!this.active || this.device === 'touch') return;
      if (this.locked || this.free) {
        // Some browsers report a single wild jump right after locking.
        if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
        this.look.x += e.movementX * 0.0022 * this.sens;
        this.look.y += e.movementY * 0.0022 * this.sens;
      }
      if (this.free) {
        const x = (e.clientX / innerWidth) * 2 - 1, y = (e.clientY / innerHeight) * 2 - 1;
        this.edge.x = Math.sign(x) * clamp((Math.abs(x) - 0.7) / 0.3);
        this.edge.y = Math.sign(y) * clamp((Math.abs(y) - 0.78) / 0.22);
      }
    });
    on(document, 'mouseleave', () => (this.edge.x = this.edge.y = 0));
    on(document, 'pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this.free = false;
      if (was && !this.locked && this.active) this.onUnlock?.();
    });
    on(document, 'pointerlockerror', () => (this.free = true));
    const touched = (e) => {
      if (e.pointerType !== 'touch') return;
      this.tapped = performance.now();
      this.setDevice('touch');
    };
    on(window, 'pointerdown', touched, true);
    on(window, 'pointerup', touched, true);
    on(window, 'wheel', (e) => this.active && (this.wheel = Math.sign(e.deltaY)), { passive: true });
  }
  setDevice(d) {
    if (this.device === d) return;
    this.device = d;
    this.onDevice(d);
  }
  wantLock() {
    if (this.locked || this.device === 'touch') return;
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p?.catch) p.catch(() => (this.free = true));
      if (!this.canvas.requestPointerLock) this.free = true;
    } catch {
      this.free = true;
    }
  }
  unlock() {
    if (this.locked) document.exitPointerLock?.();
    this.release();
  }
  release() {
    this.keys.clear();
    this.mouse = {};
    this.edge.x = this.edge.y = 0;
    this.touch.x = this.touch.y = 0;
    this.touch.held = {};
  }

  /** Reads every device. Call once per frame; `pressed` lasts until clear(). */
  poll(dt) {
    const k = (c) => (this.keys.has(c) ? 1 : 0), h = this.held, t = this.touch;
    let x = k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft'), y = k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown');
    h.jump = !!k('Space');
    h.act = !!k('KeyF');
    h.hook = !!(k('KeyE') || this.mouse.left);
    h.reel = !!(k('ShiftLeft') || k('ShiftRight') || this.mouse.right);
    h.pay = !!k('KeyZ');
    h.rudL = !!k('KeyQ');
    h.rudR = !!k('KeyE');
    h.brake = !!(k('Space') || k('KeyB'));
    this.throttle = Math.min(1, k('ShiftLeft') + k('ShiftRight')) - k('KeyZ');
    if (this.free) {
      this.look.x += this.edge.x * dt * 2.4;
      this.look.y += this.edge.y * dt * 1.4;
    }
    if (t.on) {
      x += t.x;
      y += t.y;
      for (const n in t.held) if (t.held[n]) h[n] = true;
      if (t.held.reel || t.held.thrUp) this.throttle = 1;
      if (t.held.pay || t.held.thrDn) this.throttle = -1;
    }
    this.pad(dt, (px, py) => {
      x += px;
      y += py;
    });
    const l = Math.hypot(x, y);
    this.move.x = l > 1 ? x / l : x;
    this.move.y = l > 1 ? y / l : y;
  }
  pad(dt, add) {
    let g = null;
    try {
      g = [...(navigator.getGamepads?.() || [])].find((p) => p && p.connected && p.axes.length >= 4);
    } catch {
      return;
    }
    if (!g) return;
    const dz = (v) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84), b = (i) => (g.buttons[i]?.value || 0) > 0.4;
    const ax = dz(g.axes[0]), ay = dz(g.axes[1]), lx = dz(g.axes[2]), ly = dz(g.axes[3]);
    const map = { jump: b(0), camera: b(3), act: b(2), pay: b(4), hook: b(7) || b(5), reel: b(6), flare: b(1), gear: b(13), flaps: b(12), drop: b(0), pause: b(9), restart: b(8) };
    if (ax || ay || lx || ly || Object.values(map).some(Boolean)) this.setDevice('pad');
    if (this.device !== 'pad') return;
    add(ax, -ay);
    this.look.x += lx * Math.abs(lx) * dt * 3.4 * this.sens;
    this.look.y += ly * Math.abs(ly) * dt * 2.4 * this.sens;
    for (const n in map) {
      if (map[n]) this.held[n] = true;
      if (map[n] && !this.padHeld[n]) this.pressed[n] = true;
    }
    this.held.brake ||= b(0);
    this.throttle += (b(7) ? 1 : 0) - (b(6) ? 1 : 0);
    this.held.rudL ||= b(4);
    this.held.rudR ||= b(5);
    this.padHeld = map;
  }
  clear() {
    this.pressed = {};
    this.look.x = this.look.y = 0;
    this.wheel = 0;
  }
}
