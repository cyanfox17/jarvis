// Sign logic for the finger-key hand. A hand is five fingers, each up or down,
// stored as a 5-bit mask. A sign is an exact finger pattern. CircleDetector
// spots circles drawn with the mouse. No DOM here, so the tests run in Node.

import { TAU, wrapAngle } from './util.js';

export const POSE = {
  NONE: 'none',       // a finger pattern that is not a sign
  OPEN: 'open',       // all five fingers up
  FIST: 'fist',       // all fingers down
  POINT: 'point',     // index only
  VICTORY: 'victory', // index + middle
  HORNS: 'horns',     // index + pinky
  THUMB: 'thumb',     // thumb only
};

// Bit per finger, in the order the hand is drawn.
export const FINGER_ORDER = ['thumb', 'index', 'middle', 'ring', 'pinky'];
export const FINGER_BITS = { thumb: 1, index: 2, middle: 4, ring: 8, pinky: 16 };

export const SIGN_MASKS = {
  [POSE.OPEN]: 31,
  [POSE.FIST]: 0,
  [POSE.POINT]: FINGER_BITS.index,
  [POSE.VICTORY]: FINGER_BITS.index | FINGER_BITS.middle,
  [POSE.HORNS]: FINGER_BITS.index | FINGER_BITS.pinky,
  [POSE.THUMB]: FINGER_BITS.thumb,
};

/** The sign a finger pattern makes, or POSE.NONE for any other pattern. */
export function poseFor(mask) {
  for (const [pose, m] of Object.entries(SIGN_MASKS)) if (m === mask) return pose;
  return POSE.NONE;
}

/**
 * Least-squares circle through the points pts[from..to). Returns null when the
 * points are (nearly) on a line.
 */
export function fitCircle(pts, from, to) {
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  const m = to - from;
  for (let k = from; k < to; k++) {
    const x = pts[k].x, y = pts[k].y, z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    sz += z; sxz += x * z; syz += y * z;
  }
  // Solve [sxx sxy sx; sxy syy sy; sx sy m] · [D E F] = -[sxz syz sz] for x²+y²+Dx+Ey+F = 0.
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, m]];
  const b = [-sxz, -syz, -sz];
  const det3 = (A) => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1])
    - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0])
    + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  const d = det3(M);
  if (Math.abs(d) < 1e-9) return null;
  const solve = (col) => det3(M.map((row, r) => row.map((v, c) => (c === col ? b[r] : v)))) / d;
  const D = solve(0), E = solve(1), F = solve(2);
  const cx = -D / 2, cy = -E / 2;
  const r2 = cx * cx + cy * cy - F;
  if (!(r2 > 0)) return null;
  return { cx, cy, r: Math.sqrt(r2) };
}

/**
 * Spots a circle traced with the mouse. Feed it cursor positions with times in
 * ms. It looks back over the last couple of seconds for a stretch of path that
 * fits one circle, at a steady distance, and winds most of the way round it.
 */
export class CircleDetector {
  constructor({ windowMs = 2200, minRadius = 40, maxRadius = 600, maxSpread = 0.3, minSweep = 0.86 * TAU, minPoints = 10 } = {}) {
    Object.assign(this, { windowMs, minRadius, maxRadius, maxSpread, minSweep, minPoints });
    this.points = [];
    this._progress = 0;
  }
  reset() { this.points.length = 0; this._progress = 0; }

  /** Progress of the loop being drawn, 0..1 (for on-screen feedback). */
  get progress() { return this._progress; }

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
      const fit = fitCircle(pts, i, n);
      if (!fit || fit.r < this.minRadius || fit.r > this.maxRadius) continue;
      let sq = 0, sweep = 0, prev = null;
      for (let k = i; k < n; k++) {
        const dx = pts[k].x - fit.cx, dy = pts[k].y - fit.cy;
        const off = Math.hypot(dx, dy) - fit.r;
        sq += off * off;
        const a = Math.atan2(dy, dx);
        if (prev !== null) sweep += wrapAngle(a - prev);
        prev = a;
      }
      if (Math.sqrt(sq / (n - i)) / fit.r > this.maxSpread) continue;
      const turned = Math.abs(sweep);
      this._progress = Math.max(this._progress, Math.min(1, turned / this.minSweep));
      if (turned >= this.minSweep) {
        this.reset();
        return { x: fit.cx, y: fit.cy, r: fit.r };
      }
    }
    return null;
  }
}
