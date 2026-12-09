// Hand-sign recognition. Pure functions and small state machines over the
// 21 MediaPipe hand landmarks; no DOM, so tests run them under Node.
//
// Landmark ids: 0 wrist · thumb 1-4 · index 5-8 · middle 9-12 · ring 13-16 · pinky 17-20
// (each finger: knuckle/MCP, PIP, DIP, tip).

import { smoothstep, wrapAngle, TAU } from './util.js';

export const POSE = {
  NONE: 'none',
  OPEN: 'open',       // all four fingers up
  FIST: 'fist',       // all curled
  POINT: 'point',     // index only
  VICTORY: 'victory', // index + middle
  HORNS: 'horns',     // index + pinky
  THUMB: 'thumb',     // thumbs up
};

const FINGERS = { index: [5, 8], middle: [9, 12], ring: [13, 16], pinky: [17, 20] };

const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

/**
 * Per-finger extension scores in 0..1, measured on the metric 3D "world"
 * landmarks so they do not depend on how the hand is turned.
 *
 * A finger's reach is (wrist→tip) / (wrist→knuckle). On real hands a straight
 * finger measures 1.55–2.35 and a curled one 0.7–1.1, so the 1.15–1.45 band
 * leaves a wide margin for half-bent fingers to read as "unsure".
 *
 * @param world  21 points in metres (HandLandmarkerResult.worldLandmarks[i])
 * @param image  21 normalised image points (HandLandmarkerResult.landmarks[i]), optional
 * @param aspect image width / height, so image directions are measured in pixels
 */
export function handFeatures(world, image, aspect = 1) {
  const ext = {};
  for (const [name, [mcp, tip]] of Object.entries(FINGERS)) {
    const reach = d3(world[0], world[tip]) / (d3(world[0], world[mcp]) || 1e-6);
    ext[name] = smoothstep(1.15, 1.45, reach);
  }
  // Thumb: a tucked thumb rests on the middle finger (≈0.2–0.6 palm lengths
  // from its PIP joint); a thumb held out is a full palm length away.
  const palm = d3(world[0], world[9]) || 1e-6;
  const thumbExt = smoothstep(0.62, 0.85, d3(world[4], world[10]) / palm);
  // How upright the thumb is on screen: 1 = straight up, 0 = sideways.
  let thumbUp = 0;
  if (image) {
    const vx = (image[4].x - image[2].x) * aspect;
    const vy = image[4].y - image[2].y;
    thumbUp = -vy / (Math.hypot(vx, vy) || 1e-6);
  }
  return { ext, thumbExt, thumbUp };
}

const ON = 0.62;
const OFF = 0.38;

/** Classify one frame. Returns { pose, confidence } with confidence in 0..1. */
export function classify(features) {
  const { ext, thumbExt, thumbUp } = features;
  const order = ['index', 'middle', 'ring', 'pinky'];
  let key = '';
  let confidence = 1;
  for (const f of order) {
    const v = ext[f];
    if (v >= ON) key += '1';
    else if (v <= OFF) key += '0';
    else return { pose: POSE.NONE, confidence: 0 };
    confidence = Math.min(confidence, Math.abs(v - 0.5) * 2);
  }
  switch (key) {
    case '1111': return { pose: POSE.OPEN, confidence };
    case '1000': return { pose: POSE.POINT, confidence };
    case '1100': return { pose: POSE.VICTORY, confidence };
    case '1001': return { pose: POSE.HORNS, confidence };
    case '0000':
      if (thumbExt >= 0.6 && thumbUp >= 0.55) {
        return { pose: POSE.THUMB, confidence: Math.min(confidence, thumbExt, thumbUp) };
      }
      return { pose: POSE.FIST, confidence };
    default: return { pose: POSE.NONE, confidence: 0 };
  }
}

/**
 * Turns noisy per-frame guesses into a steady pose: a new pose only takes over
 * once it fills most of a short sliding window (~3 frames at 30 fps).
 */
export class PoseStabilizer {
  constructor(windowMs = 170, share = 0.6) {
    this.windowMs = windowMs;
    this.share = share;
    this.history = [];
    this.pose = POSE.NONE;
    this.since = 0;
  }
  /** Feed one frame; returns true when the steady pose changed. */
  push(pose, t) {
    const h = this.history;
    h.push({ pose, t });
    while (h.length && t - h[0].t > this.windowMs) h.shift();
    const counts = new Map();
    for (const e of h) counts.set(e.pose, (counts.get(e.pose) || 0) + 1);
    let best = this.pose;
    let bestCount = 0;
    for (const [p, c] of counts) if (c > bestCount) { best = p; bestCount = c; }
    if (best !== this.pose && h.length >= 2 && bestCount / h.length >= this.share) {
      this.pose = best;
      this.since = t;
      return true;
    }
    return false;
  }
  reset(t = 0) { this.history.length = 0; this.pose = POSE.NONE; this.since = t; }
}

/**
 * Spots a circle traced in the air. Feed it the fingertip in screen pixels;
 * it looks back over the last couple of seconds for a stretch of path that
 * winds most of the way round one centre at an even distance.
 */
export class CircleDetector {
  constructor({ windowMs = 2200, minRadius = 40, maxSpread = 0.3, minSweep = 0.86 * TAU, minPoints = 10 } = {}) {
    Object.assign(this, { windowMs, minRadius, maxSpread, minSweep, minPoints });
    this.points = [];
  }
  reset() { this.points.length = 0; }

  /** Progress of the loop being drawn, 0..1 (for on-screen feedback). */
  get progress() { return this._progress || 0; }

  add(x, y, t) {
    const pts = this.points;
    const last = pts[pts.length - 1];
    if (last && Math.hypot(x - last.x, y - last.y) < 2) { last.t = t; return null; }
    pts.push({ x, y, t });
    while (pts.length && t - pts[0].t > this.windowMs) pts.shift();
    this._progress = 0;
    const n = pts.length;
    if (n < this.minPoints) return null;

    // Try the longest stretch first so a full loop wins over a partial one.
    for (let i = 0; i <= n - this.minPoints; i++) {
      let cx = 0, cy = 0;
      for (let k = i; k < n; k++) { cx += pts[k].x; cy += pts[k].y; }
      const m = n - i;
      cx /= m; cy /= m;
      let sum = 0, sq = 0, sweep = 0, prev = null;
      for (let k = i; k < n; k++) {
        const dx = pts[k].x - cx, dy = pts[k].y - cy;
        const r = Math.hypot(dx, dy);
        sum += r; sq += r * r;
        const a = Math.atan2(dy, dx);
        if (prev !== null) sweep += wrapAngle(a - prev);
        prev = a;
      }
      const mean = sum / m;
      if (mean < this.minRadius) continue;
      const spread = Math.sqrt(Math.max(0, sq / m - mean * mean)) / mean;
      if (spread > this.maxSpread) continue;
      const turned = Math.abs(sweep);
      this._progress = Math.max(this._progress, Math.min(1, turned / this.minSweep));
      if (turned >= this.minSweep) {
        this.reset();
        return { x: cx, y: cy, r: mean };
      }
    }
    return null;
  }
}
