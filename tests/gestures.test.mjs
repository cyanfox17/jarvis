// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POSE, SIGN_MASKS, FINGER_BITS, poseFor, CircleDetector } from '../js/gestures.js';

const B = FINGER_BITS;

test('each sign is an exact finger pattern', () => {
  assert.equal(poseFor(31), POSE.OPEN, 'all five');
  assert.equal(poseFor(0), POSE.FIST, 'no fingers');
  assert.equal(poseFor(B.index), POSE.POINT, 'index only');
  assert.equal(poseFor(B.index | B.middle), POSE.VICTORY, 'index and middle');
  assert.equal(poseFor(B.index | B.pinky), POSE.HORNS, 'index and pinky');
  assert.equal(poseFor(B.thumb), POSE.THUMB, 'thumb only');
});

test('a pattern that is not a sign does nothing', () => {
  assert.equal(poseFor(B.index | B.middle | B.ring), POSE.NONE);
  assert.equal(poseFor(31 & ~B.thumb), POSE.NONE, 'four fingers without the thumb');
  assert.equal(poseFor(B.pinky), POSE.NONE);
});

test('every sign mask is distinct', () => {
  const masks = Object.values(SIGN_MASKS);
  assert.equal(new Set(masks).size, masks.length);
});

function trace(points, detector, dtMs = 33) {
  let hit = null;
  points.forEach(([x, y], i) => { hit = detector.add(x, y, i * dtMs) || hit; });
  return hit;
}
const circle = (cx, cy, r, turns, n) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / (n - 1)) * turns * Math.PI * 2;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });

test('a circle drawn with the mouse is detected, with its centre and size', () => {
  const hit = trace(circle(400, 300, 120, 1, 40), new CircleDetector({ minRadius: 40 }));
  assert.ok(hit, 'circle not detected');
  assert.ok(Math.hypot(hit.x - 400, hit.y - 300) < 4, `centre off: ${hit.x},${hit.y}`);
  assert.ok(Math.abs(hit.r - 120) < 4, `radius off: ${hit.r}`);
});

test('arcs, lines and zig-zags are not circles', () => {
  assert.equal(trace(circle(400, 300, 120, 0.6, 30), new CircleDetector()), null, 'arc');
  assert.equal(trace(Array.from({ length: 40 }, (_, i) => [100 + i * 12, 300]), new CircleDetector()), null, 'line');
  assert.equal(trace(Array.from({ length: 40 }, (_, i) => [100 + i * 10, 300 + (i % 2 ? 60 : -60)]), new CircleDetector()), null, 'zigzag');
  assert.equal(trace(circle(400, 300, 15, 1, 40), new CircleDetector({ minRadius: 40 })), null, 'tiny circle');
});
