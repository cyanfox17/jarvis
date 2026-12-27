// Shapes for aircraft: fuselages lofted through cross-sections, wings from real airfoils,
// hinged control surfaces, propellers with motion blur, and decals wrapped to the skin.
import { THREE, V3, Q4, clamp, lerp } from '../core/math.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';

/** Fuselage described by stations [z, yCentre, halfWidth, halfTop, halfBottom, squareness]. Nose is -z. */
export class Hull {
  constructor(stations) {
    this.s = stations;
    this.z0 = stations[0][0];
    this.z1 = stations[stations.length - 1][0];
  }
  at(z) {
    const s = this.s;
    let i = 0;
    while (i < s.length - 2 && z > s[i + 1][0]) i++;
    const a = s[Math.max(0, i - 1)], b = s[i], c = s[i + 1], d = s[Math.min(s.length - 1, i + 2)];
    const t = clamp((z - b[0]) / (c[0] - b[0]));
    // Monotone-ish cubic keeps the skin smooth without bulges between stations.
    return [1, 2, 3, 4, 5].map((k) => {
      const w = c[0] - b[0], m0 = slope(a, b, c, k), m1 = slope(b, c, d, k), t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * w * m0 + (-2 * t3 + 3 * t2) * c[k] + (t3 - t2) * w * m1;
    });
  }
  /** Point on the skin. a = 0 is the right side, PI/2 the top. */
  point(z, a, out = 0) {
    const [y, w, top, bot, n] = this.at(z), c = Math.cos(a), s = Math.sin(a), p = 2 / n;
    const h = s >= 0 ? top : bot;
    return [Math.sign(c) * Math.pow(Math.abs(c), p) * (w + out), y + Math.sign(s) * Math.pow(Math.abs(s), p) * (h + out), z];
  }
  rings(count, seg, z0 = this.z0, z1 = this.z1, out = 0) {
    return Array.from({ length: count + 1 }, (_, i) => {
      // Crowd the rings toward nose and tail where the shape turns fastest.
      const t = i / count, e = lerp(t, 0.5 - 0.5 * Math.cos(t * Math.PI), 0.55), z = lerp(z0, z1, e);
      return Array.from({ length: seg }, (_, j) => this.point(z, (j / seg) * Math.PI * 2, out));
    });
  }
  /** A piece of skin with texture coordinates, for windows and lettering. */
  patch(z0, z1, a0, a1, nz = 12, na = 6, out = 0.012, shape = null) {
    const pos = [], uv = [], idx = [], flip = z1 < z0 !== a1 < a0;
    for (let i = 0; i <= nz; i++) for (let j = 0; j <= na; j++) {
      const u = i / nz, v = j / na;
      const [z, a] = shape ? shape(u, v) : [lerp(z0, z1, u), lerp(a0, a1, v)];
      pos.push(...this.point(z, a, out));
      uv.push(u, v);
      if (i < nz && j < na) {
        const k = i * (na + 1) + j;
        if (flip) idx.push(k, k + na + 1, k + 1, k + 1, k + na + 1, k + na + 2);
        else idx.push(k, k + 1, k + na + 1, k + 1, k + na + 2, k + na + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
}
function slope(a, b, c, k) {
  if (a === b || b === c) return 0;
  const d0 = (b[k] - a[k]) / Math.max(1e-6, b[0] - a[0]), d1 = (c[k] - b[k]) / Math.max(1e-6, c[0] - b[0]);
  if (d0 * d1 <= 0) return 0;
  return (2 * d0 * d1) / (d0 + d1); // harmonic mean: no overshoot
}

/** Airfoil outline from chord fraction `from` to `to`, unit chord, nose at 0. */
export function airfoil(thick, camber, from = 0, to = 1, n = 12) {
  const yt = (x) => 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const yc = (x) => camber * 4 * x * (1 - x);
  const up = [], lo = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, e = from < 0.01 ? 1 - Math.cos((t * Math.PI) / 2) : t, x = lerp(from, to, e);
    up.push([x, yc(x) + yt(x)]);
    lo.push([x, yc(x) - yt(x)]);
  }
  // Trailing edge, over the top to the nose, back underneath.
  return [...up.reverse(), ...lo.slice(from < 0.01 ? 1 : 0)];
}

/**
 * One span-wise panel between two sections { x, y, z (leading edge), c (chord), t (thickness), i (incidence) }.
 * `axis` 'x' for wings, 'y' for fins. Returns nothing; draws into b.
 */
export function panel(b, A, B, from, to, { camber = 0.02, axis = 'x', steps = 1, pivot = [0, 0, 0] } = {}) {
  const ring = (s) => airfoil(s.t, camber, from, to).map(([u, v]) => {
    const ci = Math.cos(s.i || 0), si = Math.sin(s.i || 0), dz = (u * ci + v * si) * s.c, dy = (v * ci - u * si) * s.c;
    return axis === 'x' ? [s.x - pivot[0], s.y + dy - pivot[1], s.z + dz - pivot[2]] : [s.x + dy - pivot[0], s.y - pivot[1], s.z + dz - pivot[2]];
  });
  const mix = (k) => Object.fromEntries(['x', 'y', 'z', 'c', 't', 'i'].map((n) => [n, lerp(A[n] || 0, B[n] || 0, k)]));
  const rings = Array.from({ length: steps + 1 }, (_, k) => ring(mix(k / steps)));
  const flip = axis === 'x' ? B.x > A.x : B.y < A.y;
  b.loft(rings, { flip });
  // Close both ends.
  [[rings[0], -1], [rings[steps], 1]].forEach(([r, dir]) => {
    const n = axis === 'x' ? [Math.sign(B.x - A.x) * dir, 0, 0] : [0, Math.sign(B.y - A.y) * dir, 0];
    const c = r.reduce((m, p) => [m[0] + p[0] / r.length, m[1] + p[1] / r.length, m[2] + p[2] / r.length], [0, 0, 0]);
    const m = b.vert(...c, ...n), ids = r.map((p) => b.vert(...p, ...n));
    ids.forEach((v, k) => {
      const w = ids[(k + 1) % ids.length];
      const p = r[k], q = r[(k + 1) % r.length];
      const cr = new V3(p[0] - c[0], p[1] - c[1], p[2] - c[2]).cross(new V3(q[0] - c[0], q[1] - c[1], q[2] - c[2]));
      b.idx.push(...(cr.dot(new V3(...n)) > 0 ? [m, v, w] : [m, w, v]));
    });
  });
}

/** Interpolates a section along a wing. k = 0 root, 1 tip. */
export const between = (A, B, k) => Object.fromEntries(['x', 'y', 'z', 'c', 't', 'i'].map((n) => [n, lerp(A[n] || 0, B[n] || 0, k)]));

/** A hinged surface as its own mesh, turning about its leading edge line. */
export function hinged(A, B, from, to, color, surf, opts = {}) {
  const b = new Build();
  b.use(color, surf);
  const h = (s) => new V3(s.x, s.y, s.z + s.c * from);
  const p = h(A), q = h(B);
  panel(b, A, B, from, to, { ...opts, pivot: [p.x, p.y, p.z] });
  const mesh = b.mesh();
  const g = new THREE.Group();
  g.position.copy(p);
  g.add(mesh);
  const axis = q.sub(p).normalize();
  if (opts.axis !== 'y' && axis.x < 0) axis.negate();
  return { group: g, set: (angle) => g.quaternion.setFromAxisAngle(axis, angle) };
}

let discTex = null;
function propDisc() {
  if (discTex) return discTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d'), im = g.createImageData(256, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const dx = (x - 127.5) / 127.5, dy = (y - 127.5) / 127.5, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    const o = (y * 256 + x) * 4, tip = r > 0.93 && r < 0.985;
    const v = r > 0.99 || r < 0.1 ? 0 : 0.17 + 0.07 * Math.sin(a * 4 + r * 3) + 0.05 * Math.sin(a * 13 + r * 20) - 0.1 * r + (tip ? 0.16 : 0);
    im.data[o] = tip ? 235 : 40;
    im.data[o + 1] = tip ? 190 : 42;
    im.data[o + 2] = tip ? 60 : 46;
    im.data[o + 3] = clamp(v) * 255;
  }
  g.putImageData(im, 0, 0);
  discTex = new THREE.CanvasTexture(c);
  discTex.colorSpace = THREE.SRGBColorSpace;
  return discTex;
}

/** Propeller with spinner. set(angle, rpm01) turns it and swaps blades for blur as it speeds up. */
export function propeller(r, blades, hue = 0x1c1d1f) {
  const g = new THREE.Group(), b = new Build();
  b.use(0x9ea3a5, S.bare).loft([-0.62, -0.5, -0.3, 0].map((z, i) => ring8([0.02, 0.13, 0.21, 0.25][i] * (r / 1.35) ** 0.5, z * (r / 1.35) ** 0.5)));
  const hub = b.mesh();
  const w = new Build();
  for (let k = 0; k < blades; k++) {
    const a = (k / blades) * Math.PI * 2, rings = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, R = lerp(0.14, 1, t) * r, ch = r * 0.115 * (0.55 + 1.5 * t * (1.25 - t)) * (t > 0.97 ? 0.5 : 1), tw = lerp(1.15, 0.32, Math.sqrt(t)), th = lerp(0.09, 0.03, t);
      rings.push([[-0.5, 0], [-0.2, th], [0.25, th * 0.8], [0.5, 0], [0.25, -th * 0.2], [-0.2, -th * 0.3]].map(([u, v]) => {
        const x = (u * Math.cos(tw) - v * Math.sin(tw)) * ch, z = (u * Math.sin(tw) + v * Math.cos(tw)) * ch;
        return [x * Math.cos(a) - R * Math.sin(a), x * Math.sin(a) + R * Math.cos(a), z - 0.18];
      }));
    }
    w.use(hue, S.fresh).loft(rings.slice(0, 8), { flip: true });
    w.use(0xd9a520, S.fresh).loft(rings.slice(7), { flip: true });
  }
  const mat = surfaceMaterial({ side: THREE.DoubleSide });
  const bl = w.mesh(mat);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 48), new THREE.MeshBasicMaterial({ map: propDisc(), transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0 }));
  disc.position.z = -0.18;
  disc.renderOrder = 6;
  g.add(hub, bl, disc);
  return {
    group: g, blades: bl, disc,
    set(angle, speed) {
      bl.rotation.z = angle;
      hub.rotation.z = angle;
      disc.rotation.z = angle * 0.13;
      disc.material.opacity = clamp((speed - 0.12) * 1.5);
      disc.visible = speed > 0.12;
      bl.visible = speed < 0.42;
    },
  };
}
function ring8(r, z, n = 16, y = 0, x = 0) {
  return Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r, z]);
}
export const circle = ring8;

/** Lettering or a badge painted on a canvas. draw(g, w, h). */
export function paint(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
export function decal(geometry, map, opts = {}) {
  const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.5, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, ...opts }));
  m.receiveShadow = true;
  m.renderOrder = 1;
  return m;
}
const glassMat = new THREE.MeshStandardMaterial({ color: 0x070b0e, roughness: 0.05, metalness: 0.25, envMapIntensity: 1.4 });
export const glass = (geometry) => {
  const m = new THREE.Mesh(geometry, glassMat);
  m.receiveShadow = true;
  return m;
};

/** Wheel on an axle along x. */
export function wheel(b, x, y, z, r, w) {
  b.use(0x161616, S.rubber);
  const prof = [[-w / 2, r * 0.62], [-w / 2, r * 0.9], [-w * 0.32, r], [w * 0.32, r], [w / 2, r * 0.9], [w / 2, r * 0.62]];
  b.loft(prof.map(([dx, q]) => Array.from({ length: 22 }, (_, i) => [x + dx, y + Math.cos((i / 22) * 6.2832) * q, z + Math.sin((i / 22) * 6.2832) * q])));
  b.use(0x9ea3a5, S.steel).tube([x - w * 0.42, y, z], [x + w * 0.42, y, z], r * 0.62, r * 0.62, 18);
  b.use(0x5b5f62, S.steel).tube([x - w * 0.5, y, z], [x + w * 0.5, y, z], r * 0.2, r * 0.2, 10);
}

/** Collision for a tube-shaped hull: a ring of slabs, solid from outside and hollow within. */
export function hullSolids(solids, hull, z0, z1, { slabs = 12, thick = 0.24, skip = () => false, tag = {} } = {}) {
  const zc = (z0 + z1) / 2, L = (z1 - z0) / 2;
  for (let i = 0; i < slabs; i++) {
    const a0 = (i / slabs) * Math.PI * 2, a1 = ((i + 1) / slabs) * Math.PI * 2;
    if (skip((a0 + a1) / 2)) continue;
    const p0 = [hull.point(z0, a0), hull.point(z0, a1)], p1 = [hull.point(z1, a0), hull.point(z1, a1)];
    const A = new V3(...p0[0]), B = new V3(...p0[1]), C = new V3(...p1[0]), D = new V3(...p1[1]);
    const mid = A.clone().add(B).add(C).add(D).multiplyScalar(0.25);
    const along = C.clone().add(D).sub(A).sub(B).normalize(), around = B.clone().add(D).sub(A).sub(C).normalize();
    const out = around.clone().cross(along).normalize();
    around.crossVectors(along, out).normalize();
    const q = new Q4().setFromRotationMatrix(new THREE.Matrix4().makeBasis(around, out, along));
    const half = Math.max(A.distanceTo(B), C.distanceTo(D)) / 2 + 0.03;
    const deep = typeof thick === 'function' ? thick((a0 + a1) / 2) : thick;
    solids.box(mid.addScaledVector(out, -deep / 2), new V3(half, deep / 2, A.clone().add(B).sub(C).sub(D).length() / 4), q, tag);
  }
  return [zc, L];
}
/** Collision for a closed, tapering stretch of hull: a chain of capsules whose tops follow the skin, so feet meet metal. */
export function taperSolids(solids, hull, z0, z1, n, { max = 9, tag = { hull: 1 } } = {}) {
  const top = (z) => hull.at(z)[0] + hull.at(z)[2], size = (z) => Math.min(hull.at(z)[1], (hull.at(z)[2] + hull.at(z)[3]) / 2, max);
  // A ball of radius r that touches the skin from inside, square to its slope
  const ball = (z, r) => {
    const s = (top(z + 0.2) - top(z - 0.2)) / 0.4, k = r / Math.hypot(1, s);
    return new V3(0, top(z) - k, z + s * k);
  };
  for (let i = 0; i < n; i++) {
    const a = z0 + ((z1 - z0) * i) / n, b = z0 + ((z1 - z0) * (i + 1)) / n, r = (size(a) + size(b)) / 2;
    solids.capsule(ball(a, r), ball(b, r), r, tag);
  }
}
/** Collision for a wing panel: one thin box. */
export function wingSolid(solids, A, B, tag = {}) {
  const a = new V3(A.x, A.y + A.c * A.t * 0.1, A.z + A.c / 2), b = new V3(B.x, B.y + B.c * B.t * 0.1, B.z + B.c / 2);
  const span = b.clone().sub(a), len = span.length(), x = span.normalize(), z = new V3(0, 0, 1), y = new V3().crossVectors(z, x);
  if (y.y < 0) y.negate();
  z.crossVectors(x, y).normalize();
  if (z.z < 0) z.negate();
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  if (m.determinant() < 0) m.makeBasis(x.negate(), y, z);
  solids.box(a.add(b).multiplyScalar(0.5), new V3(len / 2, (A.c * A.t + B.c * B.t) * 0.22, (A.c + B.c) / 4), new Q4().setFromRotationMatrix(m), tag);
}
