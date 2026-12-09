import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FingerInput, DEFAULT_KEYS, keyLabel, fingerLabels } from '../js/controls.js';
import { FINGER_BITS } from '../js/gestures.js';

const { thumb, index, middle, ring, pinky } = FINGER_BITS;

test('default keys: thumb Space, index F, middle D, ring S, pinky A', () => {
  assert.deepEqual(DEFAULT_KEYS, ['Space', 'KeyF', 'KeyD', 'KeyS', 'KeyA']);
  assert.deepEqual(fingerLabels(DEFAULT_KEYS), { thumb: 'Space', index: 'F', middle: 'D', ring: 'S', pinky: 'A' });
});

test('hold mode: a finger is up only while its key is held', () => {
  const input = new FingerInput({ mode: 'hold' });
  assert.equal(input.mask(), 0);
  input.keydown('KeyF');
  assert.equal(input.mask(), index);
  input.keydown('KeyD');
  assert.equal(input.mask(), index | middle, 'two keys, two fingers');
  input.keyup('KeyF');
  assert.equal(input.mask(), middle, 'releasing one finger lowers only that finger');
  input.keyup('KeyD');
  assert.equal(input.mask(), 0);
});

test('hold mode: all five keys make the open hand', () => {
  const input = new FingerInput({ mode: 'hold' });
  for (const k of DEFAULT_KEYS) input.keydown(k);
  assert.equal(input.mask(), 31);
});

test('auto-repeat does not change anything', () => {
  const input = new FingerInput({ mode: 'toggle' });
  input.keydown('KeyF');
  input.keydown('KeyF', true);
  input.keydown('KeyF', true);
  assert.equal(input.mask(), index, 'still exactly one press');
});

test('toggle mode: each press flips one finger and releasing changes nothing', () => {
  const input = new FingerInput({ mode: 'toggle' });
  input.keydown('KeyF'); input.keyup('KeyF');
  assert.equal(input.mask(), index, 'stays up after release');
  input.keydown('KeyD'); input.keyup('KeyD');
  assert.equal(input.mask(), index | middle);
  input.keydown('KeyF'); input.keyup('KeyF');
  assert.equal(input.mask(), middle, 'second press lowers index again');
});

test('losing focus drops held fingers but keeps toggled ones', () => {
  const hold = new FingerInput({ mode: 'hold' });
  hold.keydown('KeyA');
  hold.releaseHeld();
  assert.equal(hold.mask(), 0);

  const toggle = new FingerInput({ mode: 'toggle' });
  toggle.keydown('KeyA');
  toggle.releaseHeld();
  assert.equal(toggle.mask(), pinky);
});

test('keys outside the finger set are ignored', () => {
  const input = new FingerInput();
  assert.equal(input.keydown('KeyQ'), false);
  assert.equal(input.keyup('KeyQ'), false);
  assert.equal(input.isFingerKey('KeyQ'), false);
  assert.equal(input.isFingerKey('Space'), true);
});

test('rebinding a finger to a key used by another finger swaps the two', () => {
  const input = new FingerInput();
  const keys = input.bind(1, 'KeyD'); // index takes D, which middle had
  assert.equal(keys[1], 'KeyD');
  assert.equal(keys[2], 'KeyF', 'middle takes over index\'s old key');
  input.keydown('KeyD');
  assert.equal(input.mask(), index);
});

test('rebinding to a fresh key just moves the finger', () => {
  const input = new FingerInput();
  input.bind(4, 'KeyJ');
  assert.equal(input.keys[4], 'KeyJ');
  assert.equal(input.keys[0], 'Space');
});

test('switching mode clears everything', () => {
  const input = new FingerInput({ mode: 'toggle' });
  input.keydown('KeyF');
  input.setMode('hold');
  assert.equal(input.mask(), 0);
});

test('key labels read naturally', () => {
  assert.equal(keyLabel('KeyF'), 'F');
  assert.equal(keyLabel('Space'), 'Space');
  assert.equal(keyLabel('Semicolon'), ';');
  assert.equal(keyLabel('Digit7'), '7');
  assert.equal(keyLabel('ShiftLeft'), 'Shift');
});
