// Run with: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handFeatures, classify, POSE, PoseStabilizer, CircleDetector } from '../js/gestures.js';

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/hands.json', import.meta.url))).hands;
const toPts = (arr) => arr.map(([x, y, z]) => ({ x, y, z }));
const classifyFixture = (h) => classify(handFeatures(toPts(h.world), toPts(h.image), h.aspect));

test('real hand photos are classified as the sign they show', () => {
  for (const h of fixtures) {
    const { pose, confidence } = classifyFixture(h);
    assert.equal(pose, h.expect, `${h.source} hand ${h.hand}: got ${pose}`);
    assert.ok(confidence > 0.5, `${h.source} hand ${h.hand}: weak confidence ${confidence.toFixed(2)}`);
  }
});

// Build a "horns" hand from the real pointing hand by straightening its pinky
// along the line of its knuckle, keeping the real bone lengths.
function straightenFinger(world, ids) {
  const w = world.map((p) => ({ ...p }));
  const [mcp, pip, dip, tip] = ids;
  const dir = { x: w[mcp].x - w[0].x, y: w[mcp].y - w[0].y, z: w[mcp].z - w[0].z };
  const len = Math.hypot(dir.x, dir.y, dir.z);
  const seg = [[mcp, pip], [pip, dip], [dip, tip]].map(([a, b]) => Math.hypot(w[b].x - w[a].x, w[b].y - w[a].y, w[b].z - w[a].z));
  let acc = 0;
  [pip, dip, tip].forEach((id, i) => {
    acc += seg[i];
    w[id] = { x: w[mcp].x + (dir.x / len) * acc, y: w[mcp].y + (dir.y / len) * acc, z: w[mcp].z + (dir.z / len) * acc };
  });
  return w;
}

test('index + pinky reads as horns', () => {
  const pointing = fixtures.find((h) => h.source === 'pointing_up.jpg');
  const world = straightenFinger(toPts(pointing.world), [17, 18, 19, 20]);
  assert.equal(classify(handFeatures(world, toPts(pointing.image), pointing.aspect)).pose, POSE.HORNS);
});

test('a half-bent finger is reported as unsure rather than guessed', () => {
  const open = fixtures.find((h) => h.source === 'right_hands.jpg');
  const world = toPts(open.world);
  // Pull the ring finger partway back toward its knuckle (reach ≈ 1.3).
  const mcp = 13;
  const keep = { 14: 0.8, 15: 0.55, 16: 0.36 };
  for (const id of [14, 15, 16]) {
    const k = keep[id];
    world[id] = { x: world[mcp].x + (world[id].x - world[mcp].x) * k, y: world[mcp].y + (world[id].y - world[mcp].y) * k, z: world[mcp].z + (world[id].z - world[mcp].z) * k };
  }
  assert.equal(classify(handFeatures(world, toPts(open.image), open.aspect)).pose, POSE.NONE);
});

test('stabilizer ignores one-frame flickers but follows a real change', () => {
  const s = new PoseStabilizer(170, 0.6);
  let t = 0;
  const feed = (pose, frames) => { for (let i = 0; i < frames; i++) { s.push(pose, t); t += 33; } };
  feed(POSE.OPEN, 8);
  assert.equal(s.pose, POSE.OPEN);
  feed(POSE.FIST, 1);
  feed(POSE.OPEN, 3);
  assert.equal(s.pose, POSE.OPEN, 'single flicker must not switch');
  feed(POSE.FIST, 4);
  assert.equal(s.pose, POSE.FIST);
});

function trace(points, detector, dtMs = 33) {
  let hit = null;
  points.forEach(([x, y], i) => { hit = detector.add(x, y, i * dtMs) || hit; });
  return hit;
}
const circlePath = (cx, cy, r, turns, n, noise = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / (n - 1)) * turns * Math.PI * 2;
    return [cx + Math.cos(a) * r + (Math.random() - 0.5) * noise, cy + Math.sin(a) * r + (Math.random() - 0.5) * noise];
  });

test('a hand-drawn circle is detected with its centre and size', () => {
  const hit = trace(circlePath(400, 300, 120, 1, 40, 18), new CircleDetector({ minRadius: 40 }));
  assert.ok(hit, 'circle not detected');
  assert.ok(Math.hypot(hit.x - 400, hit.y - 300) < 30, `centre off: ${hit.x},${hit.y}`);
  assert.ok(Math.abs(hit.r - 120) < 30, `radius off: ${hit.r}`);
});

test('arcs, lines and zig-zags are not circles', () => {
  assert.equal(trace(circlePath(400, 300, 120, 0.6, 30), new CircleDetector()), null, 'arc');
  assert.equal(trace(Array.from({ length: 40 }, (_, i) => [100 + i * 12, 300]), new CircleDetector()), null, 'line');
  assert.equal(trace(Array.from({ length: 40 }, (_, i) => [100 + i * 10, 300 + (i % 2 ? 60 : -60)]), new CircleDetector()), null, 'zigzag');
  assert.equal(trace(circlePath(400, 300, 15, 1, 40), new CircleDetector({ minRadius: 40 })), null, 'tiny circle');
});
