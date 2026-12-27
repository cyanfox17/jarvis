// Collision shapes: oriented boxes and capsules, with a grid so a big site stays cheap.
// Used for the world and, in their own moving frame, for aircraft.
import { V3, clamp } from '../core/math.js';

const CELL = 48;

export class Solids {
  constructor(useGrid = true) {
    this.list = [];
    this.grid = useGrid ? new Map() : null;
    this.stamp = 0;
  }

  /** Box from centre, half sizes and optional quaternion. */
  box(c, h, q, opts = {}) {
    const ax = new V3(1, 0, 0), ay = new V3(0, 1, 0), az = new V3(0, 0, 1);
    if (q) [ax, ay, az].forEach((a) => a.applyQuaternion(q));
    return this.add({ kind: 0, c: c.clone(), h: h.clone(), ax, ay, az, R: h.length(), ...opts });
  }
  /** Capsule between two points. */
  capsule(a, b, r, opts = {}) {
    const c = a.clone().add(b).multiplyScalar(0.5);
    return this.add({ kind: 1, a: a.clone(), b: b.clone(), r, c, R: a.distanceTo(b) / 2 + r, ...opts });
  }
  add(s) {
    s.mark = 0;
    this.list.push(s);
    if (this.grid) {
      const x0 = Math.floor((s.c.x - s.R) / CELL), x1 = Math.floor((s.c.x + s.R) / CELL);
      const z0 = Math.floor((s.c.z - s.R) / CELL), z1 = Math.floor((s.c.z + s.R) / CELL);
      for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
        const k = i * 8192 + j;
        let g = this.grid.get(k);
        if (!g) this.grid.set(k, (g = []));
        g.push(s);
      }
    }
    return s;
  }
  remove(s) {
    this.list.splice(this.list.indexOf(s), 1);
    if (this.grid) for (const g of this.grid.values()) {
      const i = g.indexOf(s);
      if (i >= 0) g.splice(i, 1);
    }
  }

  /** Calls fn for every shape that might touch the sphere. */
  near(p, r, fn) {
    if (!this.grid) {
      for (const s of this.list) if (!s.off) fn(s);
      return;
    }
    const m = ++this.stamp;
    const x0 = Math.floor((p.x - r) / CELL), x1 = Math.floor((p.x + r) / CELL);
    const z0 = Math.floor((p.z - r) / CELL), z1 = Math.floor((p.z + r) / CELL);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const g = this.grid.get(i * 8192 + j);
      if (g) for (const s of g) if (s.mark !== m && !s.off) {
        s.mark = m;
        fn(s);
      }
    }
  }

  /** Pushes a sphere out of everything it overlaps. Calls hit(normal, depth, solid). */
  resolve(p, r, hit) {
    this.near(p, r, (s) => {
      _d.subVectors(p, s.c);
      const R = s.R + r;
      if (_d.lengthSq() > R * R) return;
      const depth = penetration(s, p, r, _n);
      if (depth > 0) {
        p.addScaledVector(_n, depth);
        hit(_n, depth, s);
      }
    });
  }

  /** Nearest hit along a ray. `fat` inflates shapes, for forgiving aim. */
  raycast(o, d, max, fat = 0, skip = null) {
    let best = null, t = max;
    const test = (s) => {
      if (skip && skip(s)) return;
      _d.subVectors(s.c, o);
      const along = _d.dot(d), R = s.R + fat;
      if (along < -R || along - R > t) return;
      if (_d.lengthSq() - along * along > R * R) return;
      const h = s.kind ? rayCapsule(o, d, s, s.r + fat, _n) : rayBox(o, d, s, fat, _n);
      if (h >= 0 && h < t) {
        t = h;
        best = best || { n: new V3() };
        best.t = h;
        best.n.copy(_n);
        best.solid = s;
      }
    };
    if (!this.grid) {
      for (const s of this.list) if (!s.off) test(s);
      return best;
    }
    // Walk the grid cells the ray crosses.
    const m = ++this.stamp;
    let x = Math.floor(o.x / CELL), z = Math.floor(o.z / CELL);
    const sx = d.x > 0 ? 1 : -1, sz = d.z > 0 ? 1 : -1;
    const dx = Math.abs(d.x) < 1e-9 ? 1e9 : Math.abs(CELL / d.x), dz = Math.abs(d.z) < 1e-9 ? 1e9 : Math.abs(CELL / d.z);
    let tx = Math.abs(d.x) < 1e-9 ? 1e9 : ((x + (sx > 0 ? 1 : 0)) * CELL - o.x) / d.x;
    let tz = Math.abs(d.z) < 1e-9 ? 1e9 : ((z + (sz > 0 ? 1 : 0)) * CELL - o.z) / d.z;
    for (let i = 0, from = 0; i < 400 && from < t; i++) {
      const g = this.grid.get(x * 8192 + z);
      if (g) for (const s of g) if (s.mark !== m && !s.off) {
        s.mark = m;
        test(s);
      }
      if (tx < tz) {
        from = tx;
        tx += dx;
        x += sx;
      } else {
        from = tz;
        tz += dz;
        z += sz;
      }
    }
    return best;
  }
}

/** Closest point on (or in) a shape. */
export function closest(s, p, out) {
  if (s.kind) {
    _e.subVectors(s.b, s.a);
    const t = clamp(_f.subVectors(p, s.a).dot(_e) / Math.max(1e-9, _e.lengthSq()));
    out.copy(s.a).addScaledVector(_e, t);
    _f.subVectors(p, out);
    const l = _f.length();
    return out.addScaledVector(_f, l > s.r ? s.r / l : 1);
  }
  _f.subVectors(p, s.c);
  return out.copy(s.c)
    .addScaledVector(s.ax, clamp(_f.dot(s.ax), -s.h.x, s.h.x))
    .addScaledVector(s.ay, clamp(_f.dot(s.ay), -s.h.y, s.h.y))
    .addScaledVector(s.az, clamp(_f.dot(s.az), -s.h.z, s.h.z));
}

function penetration(s, p, r, n) {
  if (s.kind) {
    _e.subVectors(s.b, s.a);
    const t = clamp(_f.subVectors(p, s.a).dot(_e) / Math.max(1e-9, _e.lengthSq()));
    n.copy(p).sub(_f.copy(s.a).addScaledVector(_e, t));
    const l = n.length();
    if (l >= r + s.r) return 0;
    if (l < 1e-6) n.set(0, 1, 0);
    else n.multiplyScalar(1 / l);
    return r + s.r - l;
  }
  _f.subVectors(p, s.c);
  const x = _f.dot(s.ax), y = _f.dot(s.ay), z = _f.dot(s.az), h = s.h;
  const cx = clamp(x, -h.x, h.x), cy = clamp(y, -h.y, h.y), cz = clamp(z, -h.z, h.z);
  const dx = x - cx, dy = y - cy, dz = z - cz, d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > r * r) return 0;
  if (d2 > 1e-10) {
    const d = Math.sqrt(d2);
    n.set(0, 0, 0).addScaledVector(s.ax, dx / d).addScaledVector(s.ay, dy / d).addScaledVector(s.az, dz / d);
    return r - d;
  }
  // Centre is inside: leave by the nearest face.
  const ex = h.x - Math.abs(x), ey = h.y - Math.abs(y), ez = h.z - Math.abs(z);
  if (ey <= ex && ey <= ez) {
    n.copy(s.ay).multiplyScalar(y >= 0 ? 1 : -1);
    return ey + r;
  }
  if (ex <= ez) {
    n.copy(s.ax).multiplyScalar(x >= 0 ? 1 : -1);
    return ex + r;
  }
  n.copy(s.az).multiplyScalar(z >= 0 ? 1 : -1);
  return ez + r;
}

function rayBox(o, d, s, fat, n) {
  _f.subVectors(o, s.c);
  let t0 = -1e9, t1 = 1e9, axis = null, sign = 1;
  for (const [a, h] of [[s.ax, s.h.x + fat], [s.ay, s.h.y + fat], [s.az, s.h.z + fat]]) {
    const p = _f.dot(a), v = d.dot(a);
    if (Math.abs(v) < 1e-9) {
      if (Math.abs(p) > h) return -1;
      continue;
    }
    let a0 = (-h - p) / v, a1 = (h - p) / v, sg = -1;
    if (a0 > a1) {
      [a0, a1] = [a1, a0];
      sg = 1;
    }
    if (a0 > t0) {
      t0 = a0;
      axis = a;
      sign = sg;
    }
    if (a1 < t1) t1 = a1;
    if (t0 > t1) return -1;
  }
  if (t1 < 0 || t0 < 0) return -1; // behind us, or we start inside
  n.copy(axis).multiplyScalar(sign);
  return t0;
}

function rayCapsule(o, d, s, r, n) {
  const ba = _e.subVectors(s.b, s.a), oa = _f.subVectors(o, s.a);
  const baba = ba.dot(ba), bard = ba.dot(d), baoa = ba.dot(oa), rdoa = d.dot(oa), oaoa = oa.dot(oa);
  const a = baba - bard * bard;
  let b = baba * rdoa - baoa * bard, c = baba * oaoa - baoa * baoa - r * r * baba, h = b * b - a * c, t = -1;
  if (h >= 0 && a > 1e-9) {
    t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (!(y > 0 && y < baba)) {
      _g.subVectors(o, y <= 0 ? s.a : s.b);
      b = d.dot(_g);
      c = _g.dot(_g) - r * r;
      h = b * b - c;
      t = h > 0 ? -b - Math.sqrt(h) : -1;
    }
  }
  if (t < 0) return -1;
  _g.copy(o).addScaledVector(d, t);
  const k = clamp(_h.subVectors(_g, s.a).dot(ba) / baba);
  n.copy(_g).sub(_h.copy(s.a).addScaledVector(ba, k)).normalize();
  return t;
}
const _d = new V3(), _e = new V3(), _f = new V3(), _g = new V3(), _h = new V3(), _n = new V3();
