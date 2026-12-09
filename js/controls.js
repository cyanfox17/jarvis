// Finger keys. Each finger is one key. Default: thumb Space, index F, middle D,
// ring S, pinky A (the left hand resting on the home row, thumb on Space).
//
// Hold mode: a finger is up while its key is held.
// Toggle mode: each press raises or lowers that one finger.
//
// Pure logic, so it is tested under Node. Keys are physical positions
// (KeyboardEvent.code), so the layout does not matter.

import { FINGER_ORDER, FINGER_BITS } from './gestures.js';

export const DEFAULT_KEYS = ['Space', 'KeyF', 'KeyD', 'KeyS', 'KeyA'];
export const MODES = ['hold', 'toggle'];

const NAMES = {
  Space: 'Space', Semicolon: ';', Comma: ',', Period: '.', Slash: '/', Quote: "'", Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`', Enter: 'Enter', Tab: 'Tab',
  ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
  AltLeft: 'Alt', AltRight: 'Alt', CapsLock: 'Caps',
};

/** A short label for a key code: KeyF → "F", Digit1 → "1", Space → "Space". */
export function keyLabel(code) {
  if (!code) return '?';
  if (NAMES[code]) return NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

/** Labels for each finger, keyed by finger name: { thumb: 'Space', index: 'F', ... }. */
export function fingerLabels(keys) {
  const out = {};
  FINGER_ORDER.forEach((f, i) => { out[f] = keyLabel(keys[i]); });
  return out;
}

export class FingerInput {
  constructor({ keys = DEFAULT_KEYS, mode = 'hold' } = {}) {
    this.keys = [...keys];
    this.mode = MODES.includes(mode) ? mode : 'hold';
    this.held = FINGER_ORDER.map(() => false);
    this.latched = FINGER_ORDER.map(() => false);
  }

  isFingerKey(code) { return this.keys.includes(code); }

  setMode(mode) {
    this.mode = MODES.includes(mode) ? mode : 'hold';
    this.reset();
  }

  /** Give finger i a new key. If another finger already uses it, the two swap. */
  bind(i, code) {
    const j = this.keys.indexOf(code);
    if (j >= 0 && j !== i) this.keys[j] = this.keys[i];
    this.keys[i] = code;
    this.reset();
    return [...this.keys];
  }

  resetKeys() {
    this.keys = [...DEFAULT_KEYS];
    this.reset();
    return [...this.keys];
  }

  /** Returns true if the key belongs to a finger. */
  keydown(code, repeat = false) {
    const i = this.keys.indexOf(code);
    if (i < 0) return false;
    if (!repeat) {
      if (this.mode === 'toggle') this.latched[i] = !this.latched[i];
      else this.held[i] = true;
    }
    return true;
  }

  keyup(code) {
    const i = this.keys.indexOf(code);
    if (i < 0) return false;
    if (this.mode === 'hold') this.held[i] = false;
    return true;
  }

  /** Window lost focus: nothing stays held down. Toggled fingers keep their place. */
  releaseHeld() { this.held.fill(false); }

  reset() { this.held.fill(false); this.latched.fill(false); }

  up(i) { return this.mode === 'toggle' ? this.latched[i] : this.held[i]; }

  /** The finger pattern as a 5-bit mask (see FINGER_BITS). */
  mask() {
    let m = 0;
    FINGER_ORDER.forEach((f, i) => { if (this.up(i)) m |= FINGER_BITS[f]; });
    return m;
  }
}
