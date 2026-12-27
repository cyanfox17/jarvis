// People. A body is sculpted once as a distance field (muscle, cloth folds, boots, helmet),
// turned into a mesh with surface nets, and skinned to 19 bones. Poses are given as hand and
// foot targets plus torso angles; two-bone IK finds the elbows and knees.
import { THREE, V3, Q4, clamp, lerp, smooth } from '../core/math.js';
import { makeNoise } from '../core/noise.js';
import { patch } from '../gfx/air.js';

const ARM = 40 * Math.PI / 180, AX = Math.cos(ARM), AY = -Math.sin(ARM);
const UA = 0.285, LA = 0.265, TH = 0.43, SH = 0.42;
const SHO = [0.185, 1.455, 0.012], HIP = [0.095, 0.945, 0];

/** Joint positions in the rest pose. Right side has +x, the figure faces -z. */
export const JOINTS = (() => {
  const j = {
    hips: [0, 0.98, 0], spine: [0, 1.1, 0.005], chest: [0, 1.27, 0.01], neck: [0, 1.5, 0.012], head: [0, 1.58, 0],
  };
  for (const [s, k] of [['L', -1], ['R', 1]]) {
    j['arm' + s] = [k * SHO[0], SHO[1], SHO[2]];
    j['fore' + s] = [k * (SHO[0] + AX * UA), SHO[1] + AY * UA, SHO[2]];
    j['hand' + s] = [k * (SHO[0] + AX * (UA + LA)), SHO[1] + AY * (UA + LA), SHO[2]];
    j['thigh' + s] = [k * HIP[0], HIP[1], HIP[2]];
    j['shin' + s] = [k * HIP[0], HIP[1] - TH, HIP[2]];
    j['foot' + s] = [k * HIP[0], HIP[1] - TH - SH, HIP[2]];
    j['toe' + s] = [k * HIP[0], 0.035, -0.12];
  }
  return j;
})();
export const BONES = Object.keys(JOINTS);
const ID = Object.fromEntries(BONES.map((b, i) => [b, i]));

const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Shapes: groups 0 torso, 1 arm, 2 leg, 3 head, 4 pack. Limbs are mirrored through |x|. */
function sculpt(o) {
  const cone = (a, b, r0, r1, g, k = 0.03) => ({ t: 0, a, d: [b[0] - a[0], b[1] - a[1], b[2] - a[2]], r0, r1, g, k });
  const egg = (c, r, g, k = 0.05) => ({ t: 1, c, r, g, k });
  const block = (c, h, r, g, k = 0.012) => ({ t: 2, c, h, r, g, k });
  const S = SHO, E = [S[0] + AX * UA, S[1] + AY * UA, S[2]], W = [S[0] + AX * (UA + LA), S[1] + AY * (UA + LA), S[2]];
  const m = o.bulk || 1;
  const list = [
    egg([0, 0.985, 0.006], [0.158 * m, 0.115, 0.112 * m], 0), egg([0, 1.12, 0.004], [0.138 * m, 0.13, 0.1 * m], 0, 0.09), egg([0, 1.3, 0.008], [0.168 * m, 0.185, 0.118 * m], 0, 0.09),
    cone([0, 1.452, 0.014], [0.165, 1.452, 0.014], 0.07 * m, 0.058 * m, 0, 0.07), cone([0, 1.44, 0.018], [0, 1.58, 0.005], 0.078, 0.056, 0, 0.05), egg([0.074, 0.93, 0.045], [0.092, 0.1, 0.088], 0, 0.05),
    // Arm: deltoid, biceps, forearm, cuff, glove
    egg([S[0] + 0.012, S[1] - 0.004, S[2]], [0.07 * m, 0.068 * m, 0.068 * m], 1, 0.05), cone([S[0], S[1], S[2]], E, 0.058 * m, 0.045 * m, 1, 0.04), cone(E, [lerp(E[0], W[0], 0.45), lerp(E[1], W[1], 0.45), S[2]], 0.046 * m, 0.045 * m, 1, 0.03),
    cone([lerp(E[0], W[0], 0.4), lerp(E[1], W[1], 0.4), S[2]], W, 0.045 * m, 0.034, 1, 0.03), cone([W[0] - AX * 0.05, W[1] - AY * 0.05, S[2]], [W[0] + AX * 0.005, W[1] + AY * 0.005, S[2]], 0.041, 0.039, 1, 0.01),
    egg([W[0] + AX * 0.06, W[1] + AY * 0.06, S[2]], [0.048, 0.042, 0.04], 1, 0.03), cone([W[0] + AX * 0.085, W[1] + AY * 0.085, S[2] - 0.012], [W[0] + AX * 0.1 - AY * -0.03, W[1] + AY * 0.1 - 0.035, S[2] - 0.008], 0.026, 0.023, 1, 0.02),
    cone([W[0] + AX * 0.04, W[1] + AY * 0.04, S[2] - 0.034], [W[0] + AX * 0.095, W[1] + AY * 0.095, S[2] - 0.05], 0.016, 0.013, 1, 0.015),
    // Leg: thigh, knee, calf, boot
    cone([0.092, 0.93, 0.004], [0.095, 0.53, -0.002], 0.088 * m, 0.062 * m, 2, 0.05), egg([0.095, 0.515, -0.022], [0.053, 0.062, 0.05], 2, 0.03), cone([0.095, 0.51, 0.002], [0.095, 0.2, 0.012], 0.058 * m, 0.047, 2, 0.03), egg([0.095, 0.39, 0.032], [0.05, 0.1, 0.048], 2, 0.04),
    cone([0.095, 0.27, 0.014], [0.095, 0.1, 0.012], 0.057, 0.053, 2, 0.012), cone([0.095, 0.06, 0.05], [0.096, 0.052, -0.13], 0.046, 0.041, 2, 0.02), block([0.095, 0.012, -0.036], [0.034, 0.004, 0.115], 0.014, 2, 0.006),
  ];
  if (o.helmet === 'full') {
    list.push(egg([0, 1.695, 0.012], [0.122, 0.142, 0.148], 3, 0.02), egg([0, 1.635, -0.045], [0.088, 0.075, 0.108], 3, 0.05), block([0, 1.8, 0.045], [0.004, 0.012, 0.07], 0.012, 3, 0.03));
  } else {
    list.push(egg([0, 1.665, 0.0], [0.082, 0.118, 0.1], 3, 0.03), egg([0, 1.61, -0.045], [0.05, 0.055, 0.05], 3, 0.04), egg([0, 1.65, -0.098], [0.015, 0.028, 0.022], 3, 0.02), egg([0.084, 1.655, 0.008], [0.014, 0.032, 0.022], 3, 0.012));
    list.push(egg([0, 1.725, 0.012], [0.114, 0.088, 0.128], 3, 0.006), block([0, 1.7, -0.115], [0.07, 0.002, 0.03], 0.008, 3, 0.02)); // helmet or cap
  }
  if (o.pack === 'hero') list.push(block([0, 1.31, 0.162], [0.085, 0.135, 0.022], 0.045, 4), block([0, 1.12, 0.145], [0.075, 0.03, 0.016], 0.035, 4, 0.02));
  if (o.pack === 'guard') {
    list.push(block([0, 1.3, 0.165], [0.095, 0.125, 0.025], 0.045, 4)); // parachute
    list.push(block([0, 1.27, -0.118], [0.115, 0.13, 0.008], 0.022, 4, 0.02)); // plate carrier
    for (const x of [0, 0.075]) list.push(block([x, 1.17, -0.15], [0.022, 0.045, 0.006], 0.012, 4, 0.008));
  }
  if (o.pack === 'coat') list.push(cone([0, 1.0, 0.02], [0, 0.62, 0.03], 0.165, 0.2, 0, 0.05), cone([0, 1.5, 0.02], [0, 1.545, 0.015], 0.105, 0.1, 0, 0.03));

  const eval1 = (q, x, y, z) => {
    if (q.t === 0) {
      const px = x - q.a[0], py = y - q.a[1], pz = z - q.a[2], [dx, dy, dz] = q.d;
      const t = clamp((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz));
      return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - lerp(q.r0, q.r1, t);
    }
    if (q.t === 1) {
      const a = (x - q.c[0]) / q.r[0], b = (y - q.c[1]) / q.r[1], c = (z - q.c[2]) / q.r[2], l = Math.hypot(a, b, c);
      return (l * (l - 1)) / Math.max(1e-6, Math.hypot(a / q.r[0], b / q.r[1], c / q.r[2]));
    }
    const a = Math.abs(x - q.c[0]) - q.h[0], b = Math.abs(y - q.c[1]) - q.h[1], c = Math.abs(z - q.c[2]) - q.h[2];
    return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - q.r;
  };
  const n = makeNoise(77);
  const folds = (x, y, z, ax) => {
    // Cloth gathers at elbows, knees, waist and ankles.
    const arm = ax > 0.2 ? (ax - SHO[0]) / AX : -1;
    let k = 0, along = y;
    if (arm > 0) {
      along = arm;
      k = Math.exp(-(((arm - UA) / 0.09) ** 2)) + 0.45 * Math.exp(-(((arm - 0.06) / 0.07) ** 2)) + 0.6 * Math.exp(-(((arm - UA - LA * 0.75) / 0.06) ** 2));
      if (arm > UA + LA - 0.05) return 0;
    } else if (y < 0.98) k = Math.exp(-(((y - 0.53) / 0.1) ** 2)) + 0.8 * Math.exp(-(((y - 0.3) / 0.05) ** 2)) + 0.6 * Math.exp(-(((y - 0.88) / 0.08) ** 2)) * (y > 0.27 ? 1 : 0);
    else if (y < 1.5) k = 0.7 * Math.exp(-(((y - 1.1) / 0.09) ** 2));
    if (y < 0.27) return 0;
    const w = n.n3(x * 9, y * 9, z * 9) * 2.2;
    return (Math.sin(along * 125 + w * 2.6 + z * 18) * 0.0042 + n.n3(x * 16, y * 16, z * 16) * 0.004) * k * (o.cloth ?? 1);
  };
  const f = (x, y, z, near = list) => {
    const ax = Math.abs(x);
    let d = 1e9;
    for (let i = 0; i < near.length; i++) {
      const q = near[i];
      d = smin(d, eval1(q, ax, y, z), q.k);
    }
    return Math.abs(d) < 0.03 && y < 1.5 ? d - folds(x, y, z, ax) : d;
  };
  /** Only the shapes that can matter within `r` of a point. Makes sculpting several times faster. */
  f.near = (x, y, z, r) => {
    const ax = Math.abs(x), ds = list.map((q) => eval1(q, ax, y, z)), min = Math.min(...ds);
    return min > r + 0.05 ? null : list.filter((q, i) => ds[i] < min + r * 2.4 + 0.1);
  };
  const groups = (x, y, z) => {
    const ax = Math.abs(x), g = [1e9, 1e9, 1e9, 1e9, 1e9];
    for (const q of list) g[q.g] = Math.min(g[q.g], eval1(q, ax, y, z));
    return g;
  };
  return { f, groups };
}

/** Naive surface nets over a sparse grid. */
function mesh(f, cell, lo, hi) {
  const n = lo.map((a, i) => Math.ceil((hi[i] - a) / cell) + 1), [nx, ny, nz] = n;
  const blocks = new Map(), v = new Float32Array(nx * ny * nz).fill(1), at = (i, j, k) => (k * ny + j) * nx + i, B = 5, reach = B * cell * 0.9 + 0.02;
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const mx = lo[0] + (i + B / 2) * cell, my = lo[1] + (j + B / 2) * cell, mz = lo[2] + (k + B / 2) * cell, near = f.near(mx, my, mz, reach);
    if (!near) continue;
    const c = f(mx, my, mz, near);
    if (c > reach) continue;
    blocks.set(((k / B) * 4096 + j / B) * 4096 + i / B, near);
    for (let kk = k; kk < Math.min(nz, k + B); kk++) for (let jj = j; jj < Math.min(ny, j + B); jj++) for (let ii = i; ii < Math.min(nx, i + B); ii++)
      v[at(ii, jj, kk)] = c < -reach ? -1 : f(lo[0] + ii * cell, lo[1] + jj * cell, lo[2] + kk * cell, near);
  }
  const ids = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [];
  const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]], E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const c = C.map(([a, b, d]) => v[at(i + a, j + b, k + d)]);
    let neg = 0;
    for (const q of c) if (q < 0) neg++;
    if (!neg || neg === 8) continue;
    let x = 0, y = 0, z = 0, m = 0;
    for (const [a, b] of E) {
      if (c[a] < 0 === c[b] < 0) continue;
      const t = c[a] / (c[a] - c[b]);
      x += lerp(C[a][0], C[b][0], t);
      y += lerp(C[a][1], C[b][1], t);
      z += lerp(C[a][2], C[b][2], t);
      m++;
    }
    ids[at(i, j, k)] = pos.length / 3;
    pos.push(lo[0] + (i + x / m) * cell, lo[1] + (j + y / m) * cell, lo[2] + (k + z / m) * cell);
  }
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = v[at(i, j, k)] < 0;
    if (s !== v[at(i + 1, j, k)] < 0) quad(ids[at(i, j - 1, k - 1)], ids[at(i, j, k - 1)], ids[at(i, j, k)], ids[at(i, j - 1, k)], !s);
    if (s !== v[at(i, j + 1, k)] < 0) quad(ids[at(i - 1, j, k - 1)], ids[at(i - 1, j, k)], ids[at(i, j, k)], ids[at(i, j, k - 1)], !s);
    if (s !== v[at(i, j, k + 1)] < 0) quad(ids[at(i - 1, j - 1, k)], ids[at(i, j - 1, k)], ids[at(i, j, k)], ids[at(i - 1, j, k)], !s);
  }
  const near = (x, y, z) => blocks.get((Math.floor((z - lo[2]) / cell / B) * 4096 + Math.floor((y - lo[1]) / cell / B)) * 4096 + Math.floor((x - lo[0]) / cell / B));
  return { pos, idx, near };
}

const cache = {};
function bodyGeometry(kind) {
  if (cache[kind]) return cache[kind];
  const o = KINDS[kind], { f, groups } = sculpt(o), { pos, idx, near } = mesh(f, o.cell, [-0.74, -0.03, -0.24], [0.74, 1.88, 0.27]);
  const n = pos.length / 3, nor = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), part = new Float32Array(n);
  const e = 0.004;
  for (let i = 0; i < n; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], gx, gy, gz;
    const L = near(x, y, z);
    for (let k = 0; k < 2; k++) {
      const d = f(x, y, z, L);
      gx = f(x + e, y, z, L) - f(x - e, y, z, L);
      gy = f(x, y + e, z, L) - f(x, y - e, z, L);
      gz = f(x, y, z + e, L) - f(x, y, z - e, L);
      const l = Math.hypot(gx, gy, gz) || 1;
      gx /= l;
      gy /= l;
      gz /= l;
      if (!k) {
        x -= gx * d * 0.9;
        y -= gy * d * 0.9;
        z -= gz * d * 0.9;
      }
    }
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    nor.set([gx, gy, gz], i * 3);
    const g = groups(x, y, z);
    let b = 0;
    for (let k = 1; k < 5; k++) if (g[k] < g[b]) b = k;
    part[i] = b;
    weigh(x, y, z, b, g, i, si, sw);
  }
  const G = new THREE.BufferGeometry();
  G.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  G.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  G.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  G.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  G.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  G.setIndex(idx);
  G.boundingSphere = new THREE.Sphere(new V3(0, 0.95, 0), 1.7);
  return (cache[kind] = G);
}

function weigh(x, y, z, part, g, i, si, sw) {
  const s = x < 0 ? 'L' : 'R', ax = Math.abs(x), w = {};
  const add = (b, v) => v > 0.001 && (w[b] = (w[b] || 0) + v);
  // Torso chain by height
  const torso = (k) => {
    const a = smooth(1.0, 1.14, y), b = smooth(1.14, 1.32, y), c = smooth(1.5, 1.57, y), d = smooth(1.565, 1.6, y);
    add('hips', k * (1 - a));
    add('spine', k * a * (1 - b));
    add('chest', k * b * (1 - c));
    add('neck', k * c * (1 - d));
    add('head', k * d);
  };
  if (part === 3) add('head', 1);
  else if (part === 4) add('chest', 1);
  else if (part === 1 || (part === 0 && g[1] < 0.05 && y > 1.2)) {
    const t = (ax - SHO[0]) * AX + (y - SHO[1]) * AY, off = Math.hypot(ax - SHO[0] - AX * t, y - SHO[1] - AY * t, z - SHO[2]);
    let k = smooth(-0.05, 0.075, t);
    if (part === 0) k *= smooth(0.13, 0.06, off);
    const f = smooth(UA - 0.055, UA + 0.055, t), h = smooth(UA + LA - 0.03, UA + LA + 0.03, t);
    add('arm' + s, k * (1 - f));
    add('fore' + s, k * f * (1 - h));
    add('hand' + s, k * f * h);
    torso(1 - k);
  } else if (part === 2 || (part === 0 && y < 1.02)) {
    const k = smooth(HIP[1] + 0.05, HIP[1] - 0.09, y) * (part === 2 ? 1 : smooth(0.0, 0.05, ax)), f = smooth(0.575, 0.455, y), b = smooth(0.13, 0.075, y), t = b * smooth(-0.075, -0.115, z);
    add('thigh' + s, k * (1 - f));
    add('shin' + s, k * f * (1 - b));
    add('foot' + s, k * f * b * (1 - t));
    add('toe' + s, k * f * t);
    torso(1 - k);
  } else torso(1);
  const e = Object.entries(w).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = e.reduce((m, q) => m + q[1], 0);
  e.forEach(([b, v], k) => {
    si[i * 4 + k] = ID[b];
    sw[i * 4 + k] = v / sum;
  });
}

// ---- Materials: patterns are drawn per pixel on the rest pose, so edges stay crisp ----
const HERO_SUIT = /* glsl */ `
  // Magpie: black above, white shoulders and belly, blue-green sheen.
  vec3 ink = vec3(.013, .016, .021), chalk = vec3(.66, .66, .62), hot = vec3(.86, .07, .022);
  float armT = (ax - .185) * .766 - (p.y - 1.455) * .643;
  base = ink; rough = .5; metal = 0.;
  float sh = smoothstep(.0, .004, armT + .06 - abs(p.z - .01) * .55) * smoothstep(.215, .211, armT + p.z * .5);
  float belly = smoothstep(.004, -.004, p.z + .02) * smoothstep(.0, .004, .1 - ax * .9 - abs(p.y - 1.13) * .42) * step(p.y, 1.245) * step(1.0, p.y);
  if (part < 1.5) base = mix(base, chalk, max(sh * step(1.2, p.y), belly));
  float sheen = 1.;
  if (part > 1.5 && part < 2.5) {
    // Legs: teal side flash, dark knees, boots with pale soles
    float fl = smoothstep(.004, 0., abs(p.z + .004 + (p.y - .7) * .06) - .016) * step(.31, p.y) * step(p.y, .9) * step(.095, ax);
    base = mix(base, vec3(.015, .16, .17), fl);
    if (p.z < -.02 && abs(p.y - .515) < .062) { base = vec3(.034, .036, .04); rough = .62; base *= .75 + .5 * step(.5, fract(p.y * 46.)); }
    if (p.y < .272) { base = vec3(.03, .024, .02); rough = .55; sheen = 0.; if (p.y > .25) base = hot * .8; float lace = step(p.z, -.02) * step(ax - .095, .02) * step(.075 - (ax - .095), .096) * step(.1, p.y) * step(.55, fract(p.y * 42.)); base = mix(base, vec3(.3, .29, .26), lace * step(abs(ax - .095), .018)); }
    if (p.y < .026) base = vec3(.32, .31, .28);
  }
  if (part > .5 && part < 1.5) {
    if (armT > .5) { base = vec3(.026, .027, .03); rough = .7; sheen = 0.; if (armT < .515) base = hot; if (armT > .6 && p.z < .02) base *= 1.8; }
  }
  // Harness webbing
  float web = 0.;
  if (part < .5 && p.y < 1.5) {
    float sx = .088 + (1.45 - p.y) * .1;
    web = max(web, smoothstep(.0205, .0185, abs(ax - sx)) * step(1.02, p.y));
    web = max(web, smoothstep(.0225, .0205, abs(p.y - 1.035)));
    web = max(web, smoothstep(.0145, .0125, abs(p.y - 1.345)) * step(ax, sx) * step(p.z, 0.));
  }
  if (part < 2.5 && p.y < 1. && p.y > .6) web = max(web, smoothstep(.0205, .0185, abs(p.y - .865 - (ax - .09) * .75 + p.z * .22)));
  if (web > 0.) {
    vec3 strap = vec3(.055, .058, .062);
    float edge = 0.;
    base = mix(base, strap, web); rough = mix(rough, .8, web); sheen *= 1. - web;
    float stitch = step(.5, fract((p.x + p.y * 1.3 + p.z) * 95.));
    base = mix(base, hot, web * step(.996, 1. - abs(fract(p.y * 5.5) - .5) * .006) * .0 + web * edge);
    base *= .85 + .3 * stitch * web + (1. - web) * .15;
  }
  // Buckles
  if (part < .5 && p.z < 0. && length(vec2(ax - .14, p.y - 1.03)) < .022) { base = vec3(.55); metal = .9; rough = .3; }
  if (part < .5 && p.z < 0. && length(vec2(ax, p.y - 1.345)) < .017) { base = hot; rough = .4; }
  if (part > 3.5) {
    // Pack: black with a white back panel carrying the bird
    base = vec3(.02, .021, .024); rough = .75; sheen = 0.;
    vec2 q = vec2(p.x, p.y - 1.315);
    if (p.z > .2) {
      float pan = smoothstep(.002, -.002, max(abs(q.x) - .078, abs(q.y) - .118) );
      base = mix(base, chalk, pan);
      // A magpie in flight, seen from behind: long tail, two swept wings with white tips
      vec2 b = vec2(abs(q.x), q.y - .022);
      float arch = .03 * sin(min(b.x / .066, 1.) * 2.2);
      float wing = max(abs(b.y - arch - .004) - .02 * (1. - b.x / .078), b.x - .07);
      float body = length(vec2(b.x * 2.4, b.y - .004)) - .036, tail = max(b.x - .006 - max(0., -b.y) * .1, max(b.y, -.098 - b.y));
      float bird = min(min(wing, body), tail), tip = step(.04, b.x) * step(abs(b.y - arch + .002), .0045);
      base = mix(base, ink, smoothstep(.0012, -.0012, bird) * pan * (1. - tip));
    }
    if (p.y < 1.165) base = mix(vec3(.02), hot, step(abs(p.x), .06) * step(1.1, p.y) * step(p.y, 1.135) * step(.15, p.z));
  }
  if (part > 2.5 && part < 3.5) {
    // Helmet: gloss black, white cheek blaze, mirrored visor
    base = ink * 1.1; rough = .16; clear = 1.;
    vec3 h = p - vec3(0., 1.69, .01);
    float az = atan(ax, -h.z);
    float vis = max(abs(h.y - .012 + az * az * .012) - .047 + az * .012, az - 1.32);
    float blaze = max(abs(az - 1.72 - h.y * 1.3) - .13, abs(h.y - .01) - .1);
    base = mix(base, chalk, smoothstep(.004, 0., blaze));
    if (vis < .007) base = vec3(.02);
    if (vis < 0.) { base = vec3(.012, .06, .068); rough = .045; metal = .9; clear = 0.; irid = 1.; sheen = 0.; }
    if (h.y < -.085 && h.z < -.02 && ax < .035) { base = vec3(.03); rough = .8; base *= .6 + .8 * step(.5, fract(h.y * 90.)); }
  }
  if (sheen > 0. && base.r < .1) irid = max(irid, .42 * sheen);
`;
const GUARD_SUIT = /* glsl */ `
  float armT = (ax - .185) * .766 - (p.y - 1.455) * .643;
  float n1 = texture2D(uNoise, p.xy * .55 + p.zy * .31).g, n2 = texture2D(uNoise, p.zy * .9 + p.xy * .4 + .37).r;
  vec3 kh = vec3(.105, .088, .062);
  base = mix(kh, vec3(.05, .045, .034), smoothstep(.5, .54, n1)); base = mix(base, vec3(.17, .145, .105), smoothstep(.57, .6, n2) * .8);
  rough = .92; metal = 0.;
  if (part > .5 && part < 1.5) {
    if (armT > .5) { base = vec3(.022); rough = .75; }
    if (abs(armT - .17) < .03) base = vec3(.42, .24, .03);
  }
  if (part > 1.5 && part < 2.5) {
    if (p.z < -.02 && abs(p.y - .515) < .06) { base = vec3(.03); rough = .6; }
    if (p.y < .272) { base = vec3(.028, .024, .02); rough = .6; }
    if (p.y < .024) base = vec3(.05);
    if (abs(p.y - .82 - (ax - .1) * .3) < .014) base = vec3(.03);
  }
  if (part < .5 && abs(p.y - 1.03) < .025) { base = vec3(.03); rough = .7; if (p.z < 0. && ax < .03) { base = vec3(.4); metal = .8; rough = .4; } }
  if (part > 3.5) {
    base = vec3(.042, .045, .04); rough = .85;
    if (p.z < 0.) { base *= .7 + .6 * step(.3, fract(p.y * 26.)); if (abs(p.y - 1.385) < .017 && ax < .06) base = vec3(.5, .48, .42); }
    else if (abs(ax - .06) < .009) base = vec3(.42, .24, .03);
  }
  if (part > 2.5 && part < 3.5) {
    base = vec3(.026); rough = .9;                        // balaclava
    if (p.y > 1.682 + .1 * step(p.z, -.02) * smoothstep(.0, .0, 1.) - .0 || p.y > 1.7) { base = mix(vec3(.085, .072, .05), vec3(.05, .043, .032), smoothstep(.5, .54, n1)); rough = .75; }
    if (p.z < -.055 && abs(p.y - 1.672) < .02 && ax < .066) { base = vec3(.012, .013, .014); rough = .06; metal = .4; irid = .25; } // goggles
    else if (p.z < -.04 && abs(p.y - 1.672) < .029) base = vec3(.05);
  }
`;
const DRAY_SUIT = /* glsl */ `
  float armT = (ax - .185) * .766 - (p.y - 1.455) * .643;
  vec3 coat = vec3(.055, .03, .018);
  base = coat; rough = .46; metal = 0.;
  base *= .8 + .45 * texture2D(uNoise, p.xy * 1.3 + p.zy * .7).g;
  if (part < .5 && p.z < -.02 && ax < .03 + (1.5 - p.y) * .12 && p.y > 1.02) { base = vec3(.4, .38, .33); rough = .9; }
  if (part < .5 && p.y > 1.485) { base = vec3(.36, .3, .22); rough = .95; }      // sheepskin collar
  if (part < .5 && abs(p.y - 1.03) < .024) { base = vec3(.02); }
  if (part > .5 && part < 1.5 && armT > .5) { base = vec3(.02); rough = .5; }
  if (part > 1.5 && part < 2.5) { base = vec3(.045, .05, .058); rough = .9; if (p.y < .32) { base = vec3(.03, .02, .014); rough = .4; } if (p.y < .024) base = vec3(.05); }
  if (part > 3.5) { base = vec3(.07, .06, .045); rough = .9; }
  if (part > 2.5 && part < 3.5) {
    base = vec3(.36, .2, .14); rough = .62;               // face
    if (p.y < 1.632 && p.z < -.01) base = vec3(.13, .125, .12) * (.7 + .5 * texture2D(uNoise, p.xy * 6.).b); // grey beard
    if (p.y > 1.7) { base = vec3(.05, .028, .017); rough = .5; }   // flying helmet
    if (p.z < -.06 && abs(p.y - 1.71) < .02) { base = vec3(.05, .035, .02); if (length(vec2(ax - .034, p.y - 1.71)) < .024) { base = vec3(.1, .06, .02); rough = .06; metal = .6; } }
    if (p.y < 1.7 && ax > .06 && p.z > -.06) base = vec3(.05, .028, .017);
  }
`;
const KINDS = {
  hero: { helmet: 'full', pack: 'hero', cell: 0.0138, suit: HERO_SUIT },
  guard: { helmet: 'cap', pack: 'guard', cell: 0.0185, bulk: 1.09, cloth: 1.3, suit: GUARD_SUIT },
  dray: { helmet: 'cap', pack: 'coat', cell: 0.0175, bulk: 1.12, cloth: 1.2, suit: DRAY_SUIT },
};
const mats = {};
function bodyMaterial(kind) {
  if (mats[kind]) return mats[kind];
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff });
  patch(m, 'body-' + kind, (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPart; flat varying float vPart; varying vec3 vBP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aPart; vBP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nflat varying float vPart; varying vec3 vBP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 p = vBP, base = vec3(.1); float ax = abs(p.x), part = floor(vPart + .5), rough = .8, metal = 0., irid = 0., clear = 0.;
  ${KINDS[kind].suit}
  float weave = texture2D(uNoise, p.xy * 3.1 + p.zy * 1.7).b;
  if (part < 2.5 || part > 3.5) { base *= .82 + .36 * weave; rough = clamp(rough + (weave - .5) * .25, .1, 1.); }
  diffuseColor.rgb = base;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', `
  // Feather sheen: blue to green as the surface turns away.
  float nv = clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
  vec3 iri = mix(vec3(.02, .19, .23), vec3(.05, .06, .3), smoothstep(.15, .75, nv + weave * .2 - .1));
  diffuseColor.rgb += iri * irid * pow(1. - nv, 1.6) * .32;
  if (irid > .9) diffuseColor.rgb = mix(vec3(.02, .25, .27), vec3(.16, .1, .33), smoothstep(.2, .95, nv));`);
  });
  return (mats[kind] = m);
}

// ---- Pose vector: names to slots ----
const SLOTS = ['hx', 'hy', 'hz', 'hp', 'hw', 'hr', 'cp', 'cw', 'cr', 'np', 'nw', 'nr',
  'lx', 'ly', 'lz', 'lex', 'ley', 'lez', 'rx', 'ry', 'rz', 'rex', 'rey', 'rez',
  'fx', 'fy', 'fz', 'fp', 'fk', 'gx', 'gy', 'gz', 'gp', 'gk'];
export const P = Object.fromEntries(SLOTS.map((s, i) => [s, i]));
export const REST = { hx: 0, hy: 0, hz: 0, hp: 0, hw: 0, hr: 0, cp: 0, cw: 0, cr: 0, np: 0, nw: 0, nr: 0, lx: -0.07, ly: -0.5, lz: -0.05, lex: -0.35, ley: -0.2, lez: 1, rx: 0.07, ry: -0.5, rz: -0.05, rex: 0.35, rey: -0.2, rez: 1, fx: -0.11, fy: 0.095, fz: 0, fp: 0, fk: 0.12, gx: 0.11, gy: 0.095, gz: 0, gp: 0, gk: 0.12 };

export class Figure {
  constructor(scene, kind = 'hero') {
    this.kind = kind;
    this.bones = BONES.map(() => {
      const b = new THREE.Object3D();
      b.matrixAutoUpdate = b.matrixWorldAutoUpdate = false;
      return b;
    });
    const inv = BONES.map((n) => new THREE.Matrix4().makeTranslation(-JOINTS[n][0], -JOINTS[n][1], -JOINTS[n][2]));
    this.skeleton = new THREE.Skeleton(this.bones, inv);
    this.mesh = new THREE.SkinnedMesh(bodyGeometry(kind), bodyMaterial(kind));
    this.mesh.bindMode = 'detached';
    this.mesh.skeleton = this.skeleton;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.root.add(this.mesh);
    scene.add(this.root);
    this.pose = new Float32Array(SLOTS.length);
    this.want = new Float32Array(SLOTS.length);
    this.reset();
    this.pose.set(this.want);
    this.j = Object.fromEntries(BONES.map((b) => [b, new V3(...JOINTS[b])])); // joint positions, body space
    this.r = Object.fromEntries(BONES.map((b) => [b, new Q4()])); // joint rotations, body space
    this.pin = { L: new V3(), R: new V3(), l: 0, r: 0 }; // hands held to fixed points, body space
    this.pos = new V3();
    this.quat = new Q4();
    this.attached = [];
  }
  reset() {
    for (const k in REST) this.want[P[k]] = REST[k];
    return this;
  }
  set(o) {
    for (const k in o) this.want[P[k]] = o[k];
    return this;
  }
  add(o) {
    for (const k in o) this.want[P[k]] += o[k];
    return this;
  }
  snap() {
    this.pose.set(this.want);
  }
  /** Fixes an object to a bone. The object's own position is in the rest pose. */
  attach(object, bone) {
    object.matrixAutoUpdate = false;
    object.updateMatrix();
    this.attached.push({ object, bone, m: object.matrix.clone(), hold: new THREE.Matrix4().makeTranslation(-JOINTS[bone][0], -JOINTS[bone][1], -JOINTS[bone][2]).multiply(object.matrix) });
    this.root.add(object);
    return object;
  }
  set visible(v) {
    this.root.visible = v;
  }

  /** Eases toward the wanted pose, solves the limbs and writes the bones. */
  update(dt, rate = 14) {
    const p = this.pose, w = this.want, k = 1 - Math.exp(-rate * dt), { j, r } = this;
    for (let i = 0; i < p.length; i++) p[i] += (w[i] - p[i]) * k;
    const g = (n) => p[P[n]];
    const rot = (out, a, b, c) => out.setFromEuler(_e.set(a, b, c, 'YXZ'));
    rot(r.hips, g('hp'), g('hw'), g('hr'));
    rot(_q, g('cp') * 0.45, g('cw') * 0.45, g('cr') * 0.45);
    r.spine.copy(r.hips).multiply(_q);
    rot(_q, g('cp') * 0.55, g('cw') * 0.55, g('cr') * 0.55);
    r.chest.copy(r.spine).multiply(_q);
    rot(_q, g('np') * 0.4, g('nw') * 0.4, g('nr') * 0.4);
    r.neck.copy(r.chest).multiply(_q);
    rot(_q, g('np') * 0.6, g('nw') * 0.6, g('nr') * 0.6);
    r.head.copy(r.neck).multiply(_q);
    j.hips.set(g('hx'), JOINTS.hips[1] + g('hy'), g('hz'));
    const chain = (c, par) => j[c].fromArray(JOINTS[c]).sub(_a.fromArray(JOINTS[par])).applyQuaternion(r[par]).add(j[par]);
    chain('spine', 'hips');
    chain('chest', 'spine');
    chain('neck', 'chest');
    chain('head', 'neck');
    for (const [s, sg, x, y, z, ex, ey, ez] of [['L', -1, 'lx', 'ly', 'lz', 'lex', 'ley', 'lez'], ['R', 1, 'rx', 'ry', 'rz', 'rex', 'rey', 'rez']]) {
      chain('arm' + s, 'chest');
      _t.set(g(x), g(y), g(z)).applyQuaternion(r.chest).add(j['arm' + s]);
      const pin = s === 'L' ? this.pin.l : this.pin.r;
      if (pin > 0.001) _t.lerp(this.pin[s], pin);
      _pole.set(g(ex), g(ey), g(ez)).applyQuaternion(r.chest);
      this.limb('arm' + s, 'fore' + s, 'hand' + s, _t, _pole, UA, LA, _rest.set(sg * AX, AY, 0), _side.set(0, 0, 1));
      r['hand' + s].copy(r['fore' + s]);
    }
    for (const [s, x, y, z, fp, fk, sg] of [['L', 'fx', 'fy', 'fz', 'fp', 'fk', -1], ['R', 'gx', 'gy', 'gz', 'gp', 'gk', 1]]) {
      chain('thigh' + s, 'hips');
      _t.set(g(x), g(y), g(z));
      _pole.set(sg * g(fk), 0, -1).applyQuaternion(r.hips);
      this.limb('thigh' + s, 'shin' + s, 'foot' + s, _t, _pole, TH, SH, _rest.set(0, -1, 0), _side.set(0, 0, -1));
      // Feet keep level with the ground unless told otherwise.
      _q.setFromAxisAngle(_X, g(fp));
      _q2.setFromAxisAngle(_Y, g('hw') * 0.6 - sg * g(fk) * 0.6);
      r['foot' + s].copy(_q2).multiply(_q);
      r['toe' + s].copy(r['foot' + s]).multiply(_q.setFromAxisAngle(_X, clamp(-g(fp), 0, 0.6)));
      chain('toe' + s, 'foot' + s);
    }
    BONES.forEach((n, i) => this.bones[i].matrixWorld.compose(j[n], r[n], _one));
    this.root.matrix.compose(this.pos, this.quat, _one);
    this.root.matrixWorldNeedsUpdate = true;
    for (const a of this.attached) {
      a.object.matrix.compose(j[a.bone], r[a.bone], _one).multiply(a.hold);
      a.object.matrixWorldNeedsUpdate = true;
    }
  }
  limb(A, B, C, target, pole, l0, l1, rest, restPole) {
    const { j, r } = this, a = j[A];
    _d.subVectors(target, a);
    let len = _d.length();
    const max = (l0 + l1) * 0.9985;
    if (len < 1e-4) _d.set(0, -1, 0), (len = 1e-4);
    _d.multiplyScalar(1 / len);
    len = clamp(len, Math.abs(l0 - l1) + 0.03, max);
    // Elbow or knee from the law of cosines, bent toward the pole
    const cos = clamp((l0 * l0 + len * len - l1 * l1) / (2 * l0 * len), -1, 1), sin = Math.sqrt(1 - cos * cos);
    _n.copy(pole).addScaledVector(_d, -pole.dot(_d));
    if (_n.lengthSq() < 1e-6) _n.set(0.3, 0.1, 1).addScaledVector(_d, -(_d.x * 0.3 + _d.y * 0.1 + _d.z));
    _n.normalize();
    j[B].copy(a).addScaledVector(_d, cos * l0).addScaledVector(_n, sin * l0);
    j[C].copy(a).addScaledVector(_d, len);
    basis(r[A], rest, restPole, _u.subVectors(j[B], a).normalize(), _n);
    basis(r[B], rest, restPole, _u.subVectors(j[C], j[B]).normalize(), _n);
  }
  /** World position of a joint, plus an offset in that bone's frame. */
  joint(name, out = new V3(), ox = 0, oy = 0, oz = 0) {
    return out.set(ox, oy, oz).applyQuaternion(this.r[name]).add(this.j[name]).applyQuaternion(this.quat).add(this.pos);
  }
  /** Body space point from a world point. */
  local(p, out = new V3()) {
    return out.copy(p).sub(this.pos).applyQuaternion(_q.copy(this.quat).invert());
  }
}
/** Rotation taking the rest limb (direction, bend side) to the posed one. */
function basis(out, d0, p0, d1, p1) {
  const m0 = frame(_m0, d0, p0), m1 = frame(_m1, d1, p1);
  out.setFromRotationMatrix(m1.multiply(m0.transpose()));
}
function frame(m, d, p) {
  _fx.copy(d);
  _fz.crossVectors(d, p).normalize();
  _fy.crossVectors(_fz, _fx);
  return m.makeBasis(_fx, _fy, _fz);
}
const _e = new THREE.Euler(), _q = new Q4(), _q2 = new Q4(), _a = new V3(), _t = new V3(), _pole = new V3(), _rest = new V3(), _side = new V3(), _d = new V3(), _n = new V3(), _u = new V3(), _one = new V3(1, 1, 1);
const _X = new V3(1, 0, 0), _Y = new V3(0, 1, 0), _m0 = new THREE.Matrix4(), _m1 = new THREE.Matrix4(), _fx = new V3(), _fy = new V3(), _fz = new V3();
