// Geometry builder. Each call adds a shape to one merged mesh and, if asked, the matching
// collision shape. Surface look (paint, bare steel, concrete, ribbed sheet, glass) travels
// per vertex, so a whole harbour is a handful of draw calls.
import { THREE, V3, Q4, clamp, lerp } from '../core/math.js';
import { patch } from './air.js';

/** Surface presets: [roughness, metalness, pattern, wear]. Patterns: see SURFACE below. */
export const S = {
  paint: [0.55, 0.0, 0, 0.55], fresh: [0.38, 0.0, 0, 0.18], steel: [0.42, 0.85, 0, 0.3], dark: [0.7, 0.3, 0, 0.4],
  concrete: [0.92, 0, 3, 0.6], ribbed: [0.55, 0, 1, 0.75], sheet: [0.5, 0.25, 2, 0.6], glass: [0.06, 0.1, 4, 0],
  wood: [0.85, 0, 5, 0.5], rubber: [0.92, 0, 0, 0.1], turf: [1, 0, 6, 0], plain: [0.8, 0, 0, 0.25], lamp: [0.4, 0, 7, 0], cloth: [0.95, 0, 0, 0.3], skin: [0.36, 0.12, 8, 0.5], bare: [0.3, 0.75, 8, 0.45], pane: [0.07, 0.1, 9, 0],
  street: [0.4, 0, 10, 0],
};

const _v = new V3(), _n = new V3(), _q = new Q4(), _m = new THREE.Matrix4(), _c = new THREE.Color(), _m3 = new THREE.Matrix3();

export class Build {
  constructor(solids = null) {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.sur = [];
    this.idx = [];
    this.solids = solids;
    this.color = [0.6, 0.6, 0.6];
    this.surf = S.paint;
    this.mat = new THREE.Matrix4();
    this.stack = [];
    this.tag = {};
  }
  /** Paint for what follows. Colour is sRGB hex. */
  use(hex, surf) {
    _c.set(hex);
    this.color = [_c.r, _c.g, _c.b];
    if (surf) this.surf = surf;
    return this;
  }
  push(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) {
    this.stack.push(this.mat.clone());
    _m.makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z);
    this.mat.multiply(_m);
    return this;
  }
  pop() {
    this.mat = this.stack.pop();
    return this;
  }
  vert(x, y, z, nx, ny, nz) {
    _v.set(x, y, z).applyMatrix4(this.mat);
    _n.set(nx, ny, nz).transformDirection(this.mat);
    this.pos.push(_v.x, _v.y, _v.z);
    this.nor.push(_n.x, _n.y, _n.z);
    this.col.push(...this.color);
    this.sur.push(...this.surf);
    return this.pos.length / 3 - 1;
  }
  quad(a, b, c, d, n) {
    const i = [a, b, c, d].map((p) => this.vert(p[0], p[1], p[2], n[0], n[1], n[2]));
    this.idx.push(i[0], i[1], i[2], i[0], i[2], i[3]);
    return this;
  }
  /** Box by centre and full size. opts: solid, skip (faces to leave out: 'x-','x+','y-'...). */
  box(x, y, z, w, h, d, opts = {}) {
    const a = w / 2, b = h / 2, c = d / 2, s = opts.skip || '';
    const P = (i, j, k) => [x + i * a, y + j * b, z + k * c];
    if (!s.includes('x+')) this.quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), [1, 0, 0]);
    if (!s.includes('x-')) this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), [-1, 0, 0]);
    if (!s.includes('y+')) this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), [0, 1, 0]);
    if (!s.includes('y-')) this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), [0, -1, 0]);
    if (!s.includes('z+')) this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), [0, 0, 1]);
    if (!s.includes('z-')) this.quad(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), [0, 0, -1]);
    if (opts.solid) this.solid(x, y, z, w, h, d, opts);
    return this;
  }
  /** Collision box only. */
  solid(x, y, z, w, h, d, opts = {}) {
    if (!this.solids) return this;
    _v.set(x, y, z).applyMatrix4(this.mat);
    _q.setFromRotationMatrix(this.mat);
    this.solids.box(_v, new V3(w / 2, h / 2, d / 2), _q, { ...this.tag, ...(opts.tag || {}) });
    return this;
  }
  /** Square beam between two points. */
  beam(a, b, w, h = w, opts = {}) {
    const A = new V3(...a), B = new V3(...b), len = A.distanceTo(B);
    if (len < 1e-4) return this;
    const z = B.clone().sub(A).multiplyScalar(1 / len);
    const ref = Math.abs(z.y) > 0.98 ? new V3(1, 0, 0) : new V3(0, 1, 0);
    const x = new V3().crossVectors(ref, z).normalize(), y = new V3().crossVectors(z, x);
    _m.makeBasis(x, y, z).setPosition(A.add(B).multiplyScalar(0.5));
    this.stack.push(this.mat.clone());
    this.mat.multiply(_m);
    this.box(0, 0, 0, w, h, len, opts);
    return this.pop();
  }
  /** Round tube or cone between two points. */
  tube(a, b, r0, r1 = r0, seg = 10, opts = {}) {
    const A = new V3(...a), B = new V3(...b), z = B.clone().sub(A), len = z.length();
    if (len < 1e-4) return this;
    z.multiplyScalar(1 / len);
    const ref = Math.abs(z.y) > 0.98 ? new V3(1, 0, 0) : new V3(0, 1, 0);
    const x = new V3().crossVectors(ref, z).normalize(), y = new V3().crossVectors(z, x);
    const slope = (r0 - r1) / len, base = this.pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      const dx = x.x * c + y.x * s, dy = x.y * c + y.y * s, dz = x.z * c + y.z * s;
      const n = [dx + z.x * slope, dy + z.y * slope, dz + z.z * slope];
      this.vert(A.x + dx * r0, A.y + dy * r0, A.z + dz * r0, ...n);
      this.vert(B.x + dx * r1, B.y + dy * r1, B.z + dz * r1, ...n);
      if (i < seg) {
        const k = base + i * 2;
        this.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
    if (opts.caps !== false) for (const [p, r, sg] of [[A, r0, -1], [B, r1, 1]]) {
      if (r < 0.01) continue;
      const m = this.vert(p.x, p.y, p.z, z.x * sg, z.y * sg, z.z * sg), first = m + 1;
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2, c = Math.cos(t) * r, s = Math.sin(t) * r;
        this.vert(p.x + x.x * c + y.x * s, p.y + x.y * c + y.y * s, p.z + x.z * c + y.z * s, z.x * sg, z.y * sg, z.z * sg);
        if (i < seg) this.idx.push(...(sg > 0 ? [m, first + i, first + i + 1] : [m, first + i + 1, first + i]));
      }
    }
    if (opts.solid && this.solids) {
      const p = new V3(...a).applyMatrix4(this.mat), q = new V3(...b).applyMatrix4(this.mat);
      this.solids.capsule(p, q, Math.max(r0, r1), { ...this.tag, ...(opts.tag || {}) });
    }
    return this;
  }
  /** Lattice truss: four chords with zig-zag bracing. One collision box round the lot. */
  truss(a, b, w, h, bays, t = 0.22, opts = {}) {
    const A = new V3(...a), B = new V3(...b), len = A.distanceTo(B), z = B.clone().sub(A).multiplyScalar(1 / len);
    const ref = Math.abs(z.y) > 0.98 ? new V3(1, 0, 0) : new V3(0, 1, 0);
    const x = new V3().crossVectors(ref, z).normalize(), y = new V3().crossVectors(z, x);
    _m.makeBasis(x, y, z).setPosition(A);
    this.stack.push(this.mat.clone());
    this.mat.multiply(_m);
    const X = w / 2, Y = h / 2, C = [[-X, -Y], [X, -Y], [X, Y], [-X, Y]];
    for (const [p, q] of C) this.beam([p, q, 0], [p, q, len], t);
    for (let i = 0; i < bays; i++) {
      const z0 = (i / bays) * len, z1 = ((i + 1) / bays) * len;
      for (let k = 0; k < 4; k++) {
        const p = C[k], q = C[(k + 1) % 4];
        this.beam(i & 1 ? [...q, z0] : [...p, z0], i & 1 ? [...p, z1] : [...q, z1], t * 0.62);
        this.beam([...p, z1], [...q, z1], t * 0.55);
      }
    }
    if (opts.solid !== false) this.solid(0, 0, len / 2, w + t, h + t, len, opts);
    return this.pop();
  }
  /** Skin over a row of closed cross-sections: rings[i] = array of [x, y, z]. Outside is around x along. */
  loft(rings, opts = {}) {
    const m = rings[0].length, base = this.pos.length / 3, P = (i, j) => rings[i][((j % m) + m) % m];
    for (let i = 0; i < rings.length; i++) for (let j = 0; j <= m; j++) {
      const p = P(i, j), u0 = P(Math.max(0, i - 1), j), u1 = P(Math.min(rings.length - 1, i + 1), j), v0 = P(i, j - 1), v1 = P(i, j + 1);
      _v.set(v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]).cross(_n.set(u1[0] - u0[0], u1[1] - u0[1], u1[2] - u0[2])).normalize();
      if (opts.flip) _v.negate();
      const n = [_v.x, _v.y, _v.z];
      if (!isFinite(n[0]) || (!n[0] && !n[1] && !n[2])) n.splice(0, 3, 0, 1, 0);
      this.vert(p[0], p[1], p[2], n[0], n[1], n[2]);
    }
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < m; j++) {
      if (opts.hole && opts.hole(i, j)) continue;
      const a = base + i * (m + 1) + j, b = a + 1, c = a + m + 1, d = c + 1;
      if (opts.flip) this.idx.push(a, c, b, b, c, d);
      else this.idx.push(a, b, c, b, d, c);
    }
    return this;
  }
  ball(x, y, z, r, seg = 10, sy = 1) {
    const base = this.pos.length / 3, rows = Math.max(4, seg >> 1);
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= seg; j++) {
      const a = (i / rows) * Math.PI, b = (j / seg) * Math.PI * 2, s = Math.sin(a);
      const nx = s * Math.cos(b), ny = Math.cos(a), nz = s * Math.sin(b);
      this.vert(x + nx * r, y + ny * r * sy, z + nz * r, nx, ny, nz);
      if (i < rows && j < seg) {
        const k = base + i * (seg + 1) + j;
        this.idx.push(k, k + 1, k + seg + 1, k + 1, k + seg + 2, k + seg + 1);
      }
    }
    return this;
  }
  get empty() {
    return !this.pos.length;
  }
  /** A light seen from afar, placed with the current transform. */
  glow(x, y, z, color, size = 0.6, opts) {
    if (!this.lamps) return this;
    _v.set(x, y, z).applyMatrix4(this.mat);
    this.lamps.add(_v.x, _v.y, _v.z, color, size, opts);
    return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(this.sur, 4));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    return g;
  }
  mesh(material = surfaceMaterial(), shadow = true) {
    const m = new THREE.Mesh(this.geometry(), material);
    m.castShadow = m.receiveShadow = shadow;
    return m;
  }
}

const SURF_V = /* glsl */ `
attribute vec4 aSurf; varying vec4 vSurf; varying vec3 vOP, vON, vTan;`;
const SURF_V2 = /* glsl */ `
vSurf = aSurf; vOP = position; vON = normal;
vec3 tn0 = abs(normal.y) > .7 ? vec3(1., 0., 0.) : normalize(cross(vec3(0., 1., 0.), normal));
#ifdef USE_INSTANCING
  vOP += instanceMatrix[3].xyz * vec3(.731, 0., .417);
  vTan = normalMatrix * (mat3(instanceMatrix) * tn0);
#else
  vTan = normalMatrix * tn0;
#endif`;
const SURFACE = /* glsl */ `
  vec3 oN = normalize(vON), bw = pow(abs(oN), vec3(4.));
  bw /= bw.x + bw.y + bw.z;
  float kind = floor(vSurf.z + .5), wear = vSurf.w, pd = length(vViewPosition);
  vec4 g1 = texture2D(uNoise, vOP.zy * .043) * bw.x + texture2D(uNoise, vOP.xz * .043) * bw.y + texture2D(uNoise, vOP.xy * .043) * bw.z;
  vec4 g2 = texture2D(uNoise, vOP.zy * .31 + .3) * bw.x + texture2D(uNoise, vOP.xz * .31 + .3) * bw.y + texture2D(uNoise, vOP.xy * .31 + .3) * bw.z;
  vec3 tan1 = abs(oN.y) > .7 ? vec3(1., 0., 0.) : normalize(cross(vec3(0., 1., 0.), oN));
  float across = dot(vOP, tan1), sRough = vSurf.x, sMetal = vSurf.y;
  vec3 tilt = vec3(0.);
  vec3 base = diffuseColor.rgb;
  // Dirt settles in blotches; rain drags it down the walls.
  float run = texture2D(uNoise, vec2(across * .33, vOP.y * .021)).g * .6 + texture2D(uNoise, vec2(across * 1.7, vOP.y * .05)).b * .4;
  float grime = clamp((g1.r - .42) * 1.7 + (run - .5) * 1.5 * (1. - abs(oN.y)), 0., 1.) * wear;
  base *= 1. - grime * .5;
  base *= .9 + .2 * g2.g;
  if (kind == 1. || kind == 2.) {
    // Pressed sheet: container ribs or roofing.
    float pitch = kind == 1. ? 3.6 : 9.;
    float ph = fract(across * pitch), k = 1. - smoothstep(.12, .42, fwidth(across * pitch));
    float up = smoothstep(.08, .2, ph) - smoothstep(.2, .32, ph), dn = smoothstep(.58, .7, ph) - smoothstep(.7, .82, ph);
    tilt += vTan * (dn - up) * .95 * k;
    base *= mix(.94, mix(.8, 1.05, smoothstep(.14, .26, ph) - smoothstep(.64, .76, ph)), k);
  } else if (kind == 3.) {
    vec2 j = abs(fract(vec2(across, abs(oN.y) > .7 ? vOP.z : vOP.y) / vec2(5., abs(oN.y) > .7 ? 5. : 3.)) - .5);
    float seam = smoothstep(.492, .497, max(j.x, j.y)) * (1. - smoothstep(40., 160., pd));
    base *= (1. - .45 * seam) * (.8 + .4 * g2.r);
    tilt += (vec3(g2.r, g2.g, g2.b) - .5) * .12;
  } else if (kind == 5.) {
    float pl = fract(across * 5.);
    base *= mix(1., .55 + .45 * smoothstep(0., .1, pl), 1. - smoothstep(12., 60., pd)) * (.8 + .4 * texture2D(uNoise, vec2(floor(across * 5.) * .17, vOP.y * .02 + vOP.z * .02)).g);
  } else if (kind == 8.) {
    // Aircraft skin: riveted panels, each a slightly different tone, streaked by the airflow.
    bool lies = abs(oN.y) > .62;
    vec2 pq = lies ? vOP.xz : vec2(vOP.y * 1.25, vOP.z);
    vec2 size = vec2(.86, 1.34), cl = pq / size, id = floor(cl), ed = (.5 - abs(fract(cl) - .5)) * size;
    float kk = 1. - smoothstep(.004, .022, fwidth(pq.y) + fwidth(pq.x) * .5), hh = fract(sin(dot(id, vec2(41.3, 17.7)) + (lies ? 3. : 0.)) * 4375.5);
    float line = smoothstep(.012, .005, min(ed.x, ed.y)) * kk;
    vec2 rv = vec2(ed.x < ed.y ? pq.y : pq.x, min(ed.x, ed.y) - .038);
    float dotr = length(vec2((fract(rv.x / .062) - .5) * .062, rv.y));
    float riv = smoothstep(.0085, .004, dotr) * kk;
    base *= (1. - line * .55) * (.93 + .12 * hh) * (1. - riv * .22);
    float st = texture2D(uNoise, vec2((lies ? vOP.x : vOP.y) * 1.1 + .3, vOP.z * .045)).g * .6 + texture2D(uNoise, vec2((lies ? vOP.x : vOP.y) * 4.3, vOP.z * .11)).b * .4;
    base *= 1. - smoothstep(.46, .78, st) * .42 * wear;
    sRough = clamp(sRough + (hh - .5) * .1, .05, 1.);
  } else if (kind == 6.) {
    base *= .6 + .8 * g2.g;
    tilt += (vec3(g2.g, g2.b, g2.r) - .5) * .7;
  }
  if (kind > 8.5) {
    // House windows and street lamps: off by day, and only on where there is power.
    vec3 cell = floor(vOP * .45);
    float lit = step(.42, fract(sin(dot(cell, vec3(12.99, 78.23, 37.7))) * 43758.5453));
    float pd = distance(vAirPos.xz, uPower.xy);
    float on = pd > uPower.w ? 1. : 1. - smoothstep(uPower.z - 90., uPower.z, pd + (kind == 9. ? 60. * fract(cell.x * .37 + cell.z * .71) : 0.));
    totalEmissiveRadiance += on * (kind == 9. ? vec3(1., .5, .17) * lit * uDark * uDark * 2.2 : base * 9. * smoothstep(0., .06, uDark));
  }
  // Paint fails at random and rusts.
  float rust = smoothstep(.63, .74, g2.r * .55 + g1.g * .3 + g2.b * .15 + (wear - .5) * .22) * step(.31, wear) * step(kind, 2.5) * step(kind + sRough, 2.9);
  base = mix(base, mix(vec3(.11, .042, .017), vec3(.2, .085, .03), g2.b), rust * .85);
  sRough = mix(clamp(sRough + (g2.g - .5) * .3 + grime * .2, .04, 1.), .9, rust);
  sMetal *= 1. - rust * .8;
  if (kind == 7.) totalEmissiveRadiance += base * 9.;
  diffuseColor.rgb = base;
`;

let shared = null;
/** The one material every Build mesh uses. */
export function surfaceMaterial(extra = null) {
  if (shared && !extra) return shared;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...(extra || {}) });
  patch(m, 'surface' + JSON.stringify(Object.keys(extra || {})), (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + SURF_V).replace('#include <begin_vertex>', '#include <begin_vertex>' + SURF_V2);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vSurf; varying vec3 vOP, vON, vTan; uniform vec4 uPower;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + tilt);');
  });
  if (!extra) shared = m;
  return m;
}
export { clamp, lerp };
