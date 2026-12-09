import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHand } from '../js/hand.js';
import { FINGER_BITS, POSE } from '../js/gestures.js';

const len = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('raised fingers reach further from the palm than folded ones', () => {
  const up = makeHand({ mask: FINGER_BITS.index, x: 500, y: 400, size: 90, originX: 500, originY: 900 });
  const down = makeHand({ mask: 0, x: 500, y: 400, size: 90, originX: 500, originY: 900 });
  assert.equal(up.up.index, true);
  assert.equal(down.up.index, false);
  assert.ok(len(up.palm, up.tips.index) > 2 * len(down.palm, down.tips.index));
});

test('the hand reports the sign its fingers make', () => {
  const h = makeHand({ mask: FINGER_BITS.thumb, x: 0, y: 0, size: 90, originX: 0, originY: 100 });
  assert.equal(h.pose, POSE.THUMB);
  assert.equal(makeHand({ mask: 31, x: 0, y: 0, originX: 0, originY: 100 }).pose, POSE.OPEN);
});

test('aim runs from the cast origin through the cursor', () => {
  const h = makeHand({ mask: 0, x: 600, y: 200, originX: 600, originY: 700 });
  assert.ok(Math.abs(h.aim.x) < 1e-9);
  assert.ok(Math.abs(h.aim.y + 1) < 1e-9, 'pointing straight up the screen');
});

test('the index tip is the fingertip used for bolts', () => {
  const h = makeHand({ mask: FINGER_BITS.index, x: 300, y: 300, originX: 300, originY: 700 });
  assert.deepEqual(h.tip, h.tips.index);
});
