// Sculpts the archipelago, erodes it, flattens the built-up ground and writes:
//   assets/height.png  16-bit heights, 2048 x 2048, 10 m per pixel
//   assets/ground.png  8-bit RGB, 1024 x 1024: sky visibility, water flow, loose sediment
// Run: node tools/bake-terrain.mjs [previewDir] [--quick]
import { writeFileSync } from 'node:fs';
import { makeNoise, mulberry } from '../js/core/noise.js';
import { WORLD, HEIGHT_MAP, PADS, GORGE, FLOODED, KNOLLS, NOTCH, STACKS, CUTS, STRIPS, bearing } from '../js/world/layout.js';
import { encodePNG } from './png-write.mjs';

// --quick skips most of the erosion: enough to check a layout change in a few seconds.
const QUICK = process.argv.includes('--quick'), preview = process.argv.slice(2).find((a) => !a.startsWith('--'));
const N = HEIGHT_MAP.n, S = WORLD.size, cell = S / N, half = S / 2;
const { fbm, ridged, n2 } = makeNoise(4127);
const warp = makeNoise(991);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Islands: overlapping ellipses [x, z, rx, rz, rotation].
 * `peak` is the summit height. `cut` is how far the sea has eaten into the north and west
 * coasts: land is raised and carved by rivers first, then cut back, which leaves real sea cliffs.
 */
const ISLANDS = [
  { peak: 640, cut: 430, blobs: [[-5850, 4100, 2700, 1700, 0.55], [-6400, 5550, 2100, 1400, 0.5], [-4500, 4450, 1400, 1650, 0.1], [-7100, 3200, 1600, 950, 0.7]] },
  { peak: 905, cut: 480, blobs: [[-6300, -7000, 3200, 1700, 0.35], [-5000, -5700, 2500, 1450, 0.25], [-8000, -5500, 1650, 1700, 0.6], [-4300, -4900, 1500, 1000, 0.2], [-7200, -8000, 1800, 1050, 0.5]] },
  { peak: 800, cut: 420, blobs: [[300, -500, 2100, 3500, 0.3], [2000, -1700, 1700, 2500, 0.55], [-1300, 900, 1700, 2500, 0.35], [-900, -2300, 1700, 1700, 0.3], [1700, 1500, 1500, 1800, 0.4]] },
  { peak: 210, cut: 360, plateau: 118, blobs: [[6250, -5200, 2300, 1500, -0.5], [7600, -4300, 1400, 1050, 0.3], [5300, -4300, 1200, 850, 0.4]] },
  { peak: 700, cut: 400, blobs: [[5400, 4000, 2700, 1900, 0.5], [4300, 5500, 1500, 1700, 0.3], [6900, 5500, 1700, 1800, 0.5], [6700, 2900, 1700, 1050, 0.5]] },
  { peak: 330, cut: 330, blobs: [[-8000, 1300, 800, 1150, 0.5]] },
  { peak: 190, cut: 200, blobs: [[1500, 6950, 620, 420, 0.5]] },
  { peak: 300, cut: 300, blobs: [[8050, -1500, 900, 620, 0.6]] },
  { peak: 150, cut: 160, blobs: [[-1700, 6900, 560, 380, 0.7]] },
  { peak: 260, cut: 260, blobs: [[2600, -7800, 1050, 620, 0.6]] },
];

// ---- 1. Raise the land and let rivers carve it (stream power, 40 m cells) ----
console.time('rivers');
const n0 = 512, c0 = S / n0;
const inside0 = new Float32Array(n0 * n0).fill(-9e3), owner = new Int8Array(n0 * n0).fill(-1);
const cutAt = new Float32Array(n0 * n0), plain = new Float32Array(n0 * n0);
/** Low ground kept open round the strips and the big valleys: distance to a line, minus a width. */
const nearLine = (ax, az, bx, bz, w) => (x, z) => {
  const lx = bx - ax, lz = bz - az, t = clamp(((x - ax) * lx + (z - az) * lz) / (lx * lx + lz * lz));
  return Math.hypot(x - ax - lx * t, z - az - lz * t) - w;
};
const LOWLANDS = [
  nearLine(-3520, 3150, -3520, 5350, 430),
  nearLine(-5750, -5640, -2300, -4710, 470),
  nearLine(-4250, -4800, -3900, -4300, 420),
  nearLine(FLOODED.ax + 900, FLOODED.az - 700, FLOODED.bx, FLOODED.bz, 640),
  nearLine(3750, 6500, 4500, 4600, 330),
  nearLine(1150, 260, 1650, 260, 260),
  nearLine(5200, -4650, 7000, -5600, 300),
];
let base = new Float32Array(n0 * n0);
{
  const up = new Float32Array(n0 * n0), soft = new Float32Array(n0 * n0), fixed = new Uint8Array(n0 * n0);
  for (let j = 0; j < n0; j++) for (let i = 0; i < n0; i++) {
    const x0 = -half + (i + 0.5) * c0, z0 = -half + (j + 0.5) * c0, k = j * n0 + i;
    const x = x0 + 900 * warp.fbm(x0 / 2900, z0 / 2900, 5, 2, 0.55), z = z0 + 900 * warp.fbm(x0 / 2900 + 71, z0 / 2900 + 13, 5, 2, 0.55);
    ISLANDS.forEach((isl, n) => {
      let d = -9e3;
      for (const [bx, bz, rx, rz, rot] of isl.blobs) {
        const dx = x - bx, dz = z - bz, c = Math.cos(rot), s = Math.sin(rot);
        d = Math.max(d, (1 - Math.hypot((dx * c + dz * s) / rx, (-dx * s + dz * c) / rz)) * Math.min(rx, rz));
      }
      // Long inlets where a slow noise field crosses zero.
      const inlet = 1 - smooth(0.0, 0.1, Math.abs(fbm(x0 / 4300 + 3.1, z0 / 4300 + 8.7, 3)));
      d -= inlet * 420 * (isl.plateau ? 0.2 : 1) * (1 - smooth(500, 1300, d));
      if (d > inside0[k]) {
        inside0[k] = d;
        owner[k] = n;
      }
    });
    const isl = ISLANDS[owner[k]];
    plain[k] = Math.min(...LOWLANDS.map((l) => l(x0, z0) + 130 * n2(x0 / 420, z0 / 420) + 60 * n2(x0 / 170, z0 / 170)));
    fixed[k] = inside0[k] <= 0 || plain[k] < 0 ? 1 : 0;
    if (!fixed[k]) {
      up[k] = 0.35 + 0.9 * clamp(ridged(x / 4200 + 5, z / 4200 - 3, 4)) + 0.25 * fbm(x / 1500, z / 1500, 3);
      soft[k] = 0.7 + 0.6 * clamp(0.5 + fbm(x / 1100 + 50, z / 1100, 3));
      base[k] = 6 + 6 * fbm(x / 300, z / 300, 4);
      // The open Atlantic is north and west. Those coasts lose the most ground.
      const e = 160, a = warp.fbm((x0 - e) / 5000, z0 / 5000, 2);
      cutAt[k] = isl.cut * clamp(0.55 + 1.1 * a);
    }
  }
  // Exposed side: step north-west and see how soon we meet the sea.
  const reach = new Float32Array(n0 * n0);
  for (let j = 0; j < n0; j++) for (let i = 0; i < n0; i++) {
    const k = j * n0 + i;
    if (fixed[k]) continue;
    let r = 0;
    while (r < 60 && i - r > 0 && j - (r >> 1) > 0 && !fixed[(j - (r >> 1)) * n0 + i - r]) r++;
    reach[k] = 1 - smooth(8, 46, r);
  }
  for (let k = 0; k < reach.length; k++) cutAt[k] *= 0.25 + 0.95 * reach[k];

  const T = n0 * n0, rec = new Int32Array(T), dist = new Float32Array(T), count = new Int32Array(T + 1), donor = new Int32Array(T);
  const order = new Int32Array(T), area = new Float32Array(T), stack = new Int32Array(T), fill = new Int32Array(T);
  const nb = [[1, 1], [-1, 1], [n0, 1], [-n0, 1], [n0 + 1, 1.4142], [n0 - 1, 1.4142], [-n0 + 1, 1.4142], [-n0 - 1, 1.4142]];
  for (let it = 0; it < (QUICK ? 50 : 130); it++) {
    for (let k = 0; k < T; k++) if (!fixed[k]) base[k] += up[k] * 4;
    count.fill(0);
    for (let k = 0; k < T; k++) {
      rec[k] = k;
      if (fixed[k]) continue;
      let best = 0;
      for (const [o, d] of nb) {
        const s = (base[k] - base[k + o]) / d;
        if (s > best) {
          best = s;
          rec[k] = k + o;
          dist[k] = d * c0;
        }
      }
      if (rec[k] !== k) count[rec[k] + 1]++;
    }
    for (let k = 0; k < T; k++) count[k + 1] += count[k];
    fill.set(count.subarray(0, T));
    for (let k = 0; k < T; k++) if (rec[k] !== k) donor[fill[rec[k]]++] = k;
    let m = 0, sp = 0;
    for (let k = 0; k < T; k++) if (rec[k] === k) {
      stack[sp++] = k;
      while (sp) {
        const q = stack[--sp];
        order[m++] = q;
        for (let d = count[q]; d < count[q + 1]; d++) stack[sp++] = donor[d];
      }
    }
    area.fill(c0 * c0);
    for (let q = T - 1; q >= 0; q--) {
      const k = order[q];
      if (rec[k] !== k) area[rec[k]] += area[k];
    }
    for (let q = 0; q < T; q++) {
      const k = order[q], r = rec[k];
      if (r === k) continue;
      const f = (0.0125 * soft[k] * Math.sqrt(area[k]) * 4) / dist[k];
      base[k] = (base[k] + f * base[r]) / (1 + f);
    }
    // Hillslope creep keeps the ridges from turning into knives.
    if (it % 2 === 0) {
      const src = base.slice();
      for (let k = n0; k < T - n0; k++) if (!fixed[k]) base[k] += 0.06 * (src[k + 1] + src[k - 1] + src[k + n0] + src[k - n0] - 4 * src[k]);
    }
  }
  const peak = ISLANDS.map(() => 1);
  for (let k = 0; k < T; k++) if (owner[k] >= 0 && !fixed[k]) peak[owner[k]] = Math.max(peak[owner[k]], base[k]);
  for (let k = 0; k < T; k++) {
    if (fixed[k]) {
      const isl = ISLANDS[Math.max(0, owner[k])];
      base[k] = inside0[k] > 0 ? 9 + (isl.plateau || 0) * smooth(0, 200, inside0[k]) : 0;
      continue;
    }
    const isl = ISLANDS[owner[k]];
    base[k] *= isl.peak / peak[owner[k]];
    if (isl.plateau) base[k] = isl.plateau * smooth(0, 200, inside0[k]) + base[k] * 0.45;
  }
}
// Carry the cut distance out over the water, or the old coast would leave a ghost ring.
{
  const known = Uint8Array.from(inside0, (d) => (d > 0 ? 1 : 0));
  for (let pass = 0; pass < 46; pass++) {
    const was = known.slice(), src = cutAt.slice();
    for (let k = n0; k < known.length - n0; k++) {
      if (was[k]) continue;
      let sum = 0, c = 0;
      for (const o of [1, -1, n0, -n0]) if (was[k + o]) {
        sum += src[k + o];
        c++;
      }
      if (c) {
        cutAt[k] = sum / c;
        known[k] = 1;
      }
    }
  }
  for (let pass = 0; pass < 8; pass++) {
    const src = cutAt.slice();
    for (let k = n0; k < src.length - n0; k++) cutAt[k] = (src[k] * 2 + src[k + 1] + src[k - 1] + src[k + n0] + src[k - n0]) / 6;
  }
}
console.timeEnd('rivers');

/** Doubles a grid with a smooth (Catmull-Rom) filter. */
function upsample(src, n) {
  const m = n * 2, tmp = new Float32Array(m * n), out = new Float32Array(m * m);
  const w0 = [-0.0703125, 0.8671875, 0.2265625, -0.0234375], w1 = [-0.0234375, 0.2265625, 0.8671875, -0.0703125];
  const at = (v) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) {
    const c = (i >> 1) - (i & 1 ? 0 : 1), w = i & 1 ? w0 : w1;
    tmp[j * m + i] = src[j * n + at(c - 1)] * w[0] + src[j * n + at(c)] * w[1] + src[j * n + at(c + 1)] * w[2] + src[j * n + at(c + 2)] * w[3];
  }
  for (let j = 0; j < m; j++) {
    const c = (j >> 1) - (j & 1 ? 0 : 1), w = j & 1 ? w0 : w1;
    const a = at(c - 1) * m, b = at(c) * m, d = at(c + 1) * m, e = at(c + 2) * m;
    for (let i = 0; i < m; i++) out[j * m + i] = tmp[a + i] * w[0] + tmp[b + i] * w[1] + tmp[d + i] * w[2] + tmp[e + i] * w[3];
  }
  return out;
}

/** Rain: droplets that pick up soil on steep ground and drop it where they slow down. */
function rain(h, n, drops, seed, strength, flowMap, siltMap) {
  const c = S / n, rnd = mulberry(seed), R = 3, brush = [];
  let wsum = 0;
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
    const d = Math.hypot(x, y);
    if (d < R) {
      brush.push([y * n + x, R - d]);
      wsum += R - d;
    }
  }
  for (const b of brush) b[1] /= wsum;
  for (let d = 0; d < drops; d++) {
    let px = 4 + rnd() * (n - 9), py = 4 + rnd() * (n - 9);
    while (h[(py | 0) * n + (px | 0)] < 3) {
      px = 4 + rnd() * (n - 9);
      py = 4 + rnd() * (n - 9);
    }
    let dx = 0, dy = 0, speed = 1, water = 1, load = 0;
    for (let step = 0; step < 64; step++) {
      const xi = px | 0, yi = py | 0, u = px - xi, v = py - yi, k = yi * n + xi;
      const a = h[k], b = h[k + 1], e = h[k + n], f = h[k + n + 1];
      dx = dx * 0.1 - (((b - a) * (1 - v) + (f - e) * v) / c) * 0.9;
      dy = dy * 0.1 - (((e - a) * (1 - u) + (f - b) * u) / c) * 0.9;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) break;
      dx /= len;
      dy /= len;
      const h0 = a * (1 - u) * (1 - v) + b * u * (1 - v) + e * (1 - u) * v + f * u * v;
      px += dx;
      py += dy;
      if (px < 4 || py < 4 || px > n - 5 || py > n - 5) break;
      const xj = px | 0, yj = py | 0, s = px - xj, t = py - yj, m = yj * n + xj;
      const h1 = h[m] * (1 - s) * (1 - t) + h[m + 1] * s * (1 - t) + h[m + n] * (1 - s) * t + h[m + n + 1] * s * t;
      const dh = h1 - h0;
      if (flowMap) flowMap[k] += water;
      if (h1 < -2) break;
      const slope = -dh / c, cap = Math.max(slope, 0.01) * speed * water * strength;
      if (load > cap || dh > 0) {
        const put = dh > 0 ? Math.min(dh, load) : (load - cap) * 0.2;
        load -= put;
        h[k] += put * (1 - u) * (1 - v);
        h[k + 1] += put * u * (1 - v);
        h[k + n] += put * (1 - u) * v;
        h[k + n + 1] += put * u * v;
        if (siltMap) siltMap[k] += put;
      } else {
        const take = Math.min((cap - load) * 0.3, -dh);
        for (const [o, w] of brush) h[k + o] -= take * w;
        if (siltMap) siltMap[k] -= take * 0.4;
        load += take;
      }
      speed = Math.sqrt(Math.max(0.02, speed * speed * 0.9 + slope * 8));
      water *= 0.985;
    }
  }
}

console.time('detail');
const flow = new Float32Array(N * N), silt = new Float32Array(N * N);
let H = upsample(base, n0);
rain(H, 1024, QUICK ? 60000 : 260000, 5, 11, null, null);
H = upsample(H, 1024);
const inside = upsample(upsample(inside0, n0), 1024), eaten = upsample(upsample(cutAt, n0), 1024);
const idx = (i, j) => j * N + i;

// ---- 2. The sea cuts the coast back, and the gorge splits Storr ----
for (let j = 0; j < N; j++) {
  const z = -half + (j + 0.5) * cell;
  const inZ = z > GORGE.zMin - 900 && z < GORGE.zMax + 900;
  const mouth = inZ ? smooth(GORGE.zMin - 700, GORGE.zMin + 500, z) * (1 - smooth(GORGE.zMax - 500, GORGE.zMax + 700, z)) : 0;
  const gx = GORGE.x(z), gw = GORGE.half(z) * lerp(2.2, 1, mouth);
  for (let i = 0; i < N; i++) {
    const k = idx(i, j);
    let d = inside[k] - eaten[k];
    if (d < -700) {
      H[k] = -46;
      continue;
    }
    const x = -half + (i + 0.5) * cell;
    const crag = 26 * n2(x / 150, z / 150) + 13 * n2(x / 52, z / 52);
    d += crag * 1.4;
    if (d <= 0) H[k] = Math.max(-46, d * 0.22);
    else {
      H[k] += 7 * fbm(x / 170, z / 170, 4) * smooth(20, 160, H[k]);
      H[k] = Math.max(H[k], 5) * Math.pow(smooth(-6, 64, d), 0.6);
    }
    if (inZ) {
      const g = Math.abs(x - gx) + crag - gw;
      if (g < 640) {
        const rim = Math.max(H[k], lerp(H[k], 235 + 45 * n2(x / 700, z / 700), 0.85 * mouth * (1 - smooth(120, 640, g))));
        H[k] = lerp(-34, rim, Math.pow(smooth(0, lerp(500, 105, mouth), g), 0.55));
      }
    }
  }
}
clearApproaches();
rain(H, N, QUICK ? 120000 : 620000, 77, 7, flow, silt);
console.timeEnd('detail');

// Thermal slip: anything steeper than about 62 degrees sheds to its neighbour.
for (let pass = 0; pass < 6; pass++) {
  const limit = cell * 1.9;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = idx(i, j);
    for (const o of [1, -1, N, -N]) {
      const d = H[k] - H[k + o];
      if (d > limit) {
        const m = (d - limit) * 0.22;
        H[k] -= m;
        H[k + o] += m;
      }
    }
  }
}

// Basalt steps: pull slopes into ledges and risers, following slightly tilted beds.
{
  const src = H.slice();
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = idx(i, j), h = src[k];
    if (h < 14) continue;
    const slope = Math.hypot(src[k + 1] - src[k - 1], src[k + N] - src[k - N]) / (2 * cell);
    const x = i * cell, z = j * cell;
    const bed = 37 + 9 * n2(x / 5200, z / 5200);
    const tilt = x * 0.012 - z * 0.007 + 9 * n2(x / 900, z / 900) + 3 * n2(x / 170, z / 170);
    const q = (h + tilt) / bed, f = q - Math.floor(q);
    const stepped = f < 0.55 ? (f / 0.55) * 0.24 : 0.24 + ((f - 0.55) / 0.45) * 0.76;
    const amt = smooth(0.28, 0.8, slope) * smooth(14, 60, h) * 0.8;
    H[k] = h + (stepped - f) * bed * amt;
  }
}

// Sea floor falls away quickly so the shoreline stays crisp from the air.
for (let k = 0; k < H.length; k++) if (H[k] < 0) H[k] = Math.max(-46, H[k] * 1.6);

carveNotch();
carveFlooded();
applyPads();
addStacks();

/** Trims hills that would stand in the way of a landing: a shallow, rough-sided funnel off each end. */
function clearApproaches() {
  for (const st of Object.values(STRIPS)) {
    const d = bearing(st.heading);
    stamp(st.x, st.z, 0, 4600, (h, _f, x, z) => {
      const dx = x - st.x, dz = z - st.z, along = dx * d.x + dz * d.z, side = Math.abs(dx * d.z - dz * d.x);
      const past = Math.max(0, Math.abs(along) - st.length / 2);
      const slope = along < 0 ? 0.03 : 0.06;
      const rough = 1 + 0.4 * n2(x / 640, z / 640) + 0.12 * n2(x / 230, z / 230);
      const limit = st.y - 2 + past * slope + Math.max(0, side - 90 - past * 0.12) * 0.4 * rough;
      const over = h - limit;
      if (over <= 0) return h;
      const ease = along < 0 ? smooth(2400, 4200, past) : smooth(500, 2300, past);
      return lerp(limit + over * 0.06, h, ease);
    });
  }
}

/** The gap in Ansa's western ridge: rough walls, a low saddle. */
function carveNotch() {
  const { ax, az, bx, bz, floor, half: hw, shoulder } = NOTCH, lx = bx - ax, lz = bz - az, L2 = lx * lx + lz * lz;
  for (let j = 0; j < N; j++) {
    const z = -half + (j + 0.5) * cell;
    if (z < Math.min(az, bz) - 900 || z > Math.max(az, bz) + 900) continue;
    for (let i = 0; i < N; i++) {
      const x = -half + (i + 0.5) * cell, k = idx(i, j);
      const t = clamp(((x - ax) * lx + (z - az) * lz) / L2);
      const d = Math.hypot(x - ax - lx * t, z - az - lz * t) + 46 * n2(x / 210, z / 210) + 16 * n2(x / 70, z / 70);
      if (d > hw + shoulder || H[k] < floor) continue;
      const f = smooth(hw * 0.7, hw + shoulder, d), low = floor + 9 * n2(x / 120, z / 120) + 4 * n2(x / 45, z / 45);
      H[k] = Math.min(H[k], lerp(low, Math.max(H[k], low), Math.pow(f, 1.35)));
    }
  }
}

function carveFlooded() {
  const { ax, az, bx, bz, floor, half: hw, shoulder } = FLOODED;
  const lx = bx - ax, lz = bz - az, L2 = lx * lx + lz * lz;
  for (let j = 0; j < N; j++) {
    const z = -half + (j + 0.5) * cell;
    for (let i = 0; i < N; i++) {
      const x = -half + (i + 0.5) * cell;
      const t = clamp(((x - ax) * lx + (z - az) * lz) / L2);
      const wob = 60 * n2(x / 380, z / 380) + 22 * n2(x / 120, z / 120);
      const d = Math.hypot(x - ax - lx * t, z - az - lz * t) + wob;
      if (d > hw + shoulder) continue;
      const k = idx(i, j);
      const f = smooth(hw * 0.72, hw + shoulder, d);
      const bed = floor + 0.9 * n2(x / 90, z / 90) + 0.6 * n2(x / 40, z / 40);
      H[k] = Math.min(H[k], lerp(bed, Math.max(H[k], 3), Math.pow(f, 1.7)));
    }
  }
  for (const p of KNOLLS) stamp(p.x, p.z, p.r, p.r + 70, (h, f) => lerp(Math.max(h, p.y), h, f));
}

function stamp(cx, cz, r0, r1, fn) {
  const i0 = Math.max(0, Math.floor((cx - r1 + half) / cell)), i1 = Math.min(N - 1, Math.ceil((cx + r1 + half) / cell));
  const j0 = Math.max(0, Math.floor((cz - r1 + half) / cell)), j1 = Math.min(N - 1, Math.ceil((cz + r1 + half) / cell));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell;
    const d = Math.hypot(x - cx, z - cz);
    if (d < r1) H[idx(i, j)] = fn(H[idx(i, j)], smooth(r0, r1, d), x, z);
  }
}

function applyPads() {
  for (const p of PADS) {
    const a = (p.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const R = Math.hypot(p.hx, p.hz) + p.blend;
    stamp(p.x, p.z, 0, R, (h, _f, x, z) => {
      const dx = x - p.x, dz = z - p.z;
      const u = Math.abs(dx * c + dz * s) - p.hx, v = Math.abs(-dx * s + dz * c) - p.hz;
      const d = Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(0, Math.max(u, v));
      return lerp(p.y, h, smooth(8, p.blend, d));
    });
  }
  for (const c of CUTS) {
    for (let j = 0; j < N; j++) {
      const z = -half + (j + 0.5) * cell;
      if (z < c.z0 || z > c.z1) continue;
      for (let i = 0; i < N; i++) {
        const x = -half + (i + 0.5) * cell;
        if (x > c.x0 && x < c.x1) {
          const k = idx(i, j);
          H[k] = Math.min(H[k], lerp(H[k], -16, smooth(c.x0, c.x0 + 24, x) * smooth(c.z0, c.z0 + 120, z) * (1 - smooth(c.z1 - 120, c.z1, z))));
        }
      }
    }
  }
}

// Sea stacks are separate meshes; this only raises a shallow shelf so surf breaks round them.
function addStacks() {
  for (const s of STACKS) stamp(s.x, s.z, s.r * 0.7, s.r + 55, (h, f) => Math.max(h, lerp(-0.6, -30, f)));
}

console.time('sky');
const M = 1024, step = 2, L = new Float32Array(M * M);
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
  const k = idx(i * 2, j * 2);
  L[j * M + i] = Math.max(0, (H[k] + H[k + 1] + H[k + N] + H[k + N + 1]) / 4);
}
const ground = new Uint8Array(M * M * 3);
const DIRS = 12, dist = [1, 2, 3, 5, 8, 12, 18, 27, 40, 60];
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
  const h = L[j * M + i], o = (j * M + i) * 3;
  let vis = 0;
  if (h > 0) {
    for (let a = 0; a < DIRS; a++) {
      const ca = Math.cos((a / DIRS) * 6.2832), sa = Math.sin((a / DIRS) * 6.2832);
      let top = 0;
      for (const r of dist) {
        const x = Math.round(i + ca * r), y = Math.round(j + sa * r);
        if (x < 0 || y < 0 || x >= M || y >= M) break;
        top = Math.max(top, (L[y * M + x] - h) / (r * cell * step));
      }
      vis += 1 - top / Math.sqrt(1 + top * top);
    }
    vis /= DIRS;
  } else vis = 1;
  let f = 0, s = 0;
  for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
    f = Math.max(f, flow[idx(i * 2 + a, j * 2 + b)]);
    s += silt[idx(i * 2 + a, j * 2 + b)] / 4;
  }
  ground[o] = Math.round(clamp(vis) * 63) * 4; // coarse steps compress far better and filter smooth
  ground[o + 1] = h > 0 ? Math.round(clamp(Math.log2(1 + f) / 9.5) * 63) * 4 : 0;
  ground[o + 2] = h > 0 ? Math.round(clamp(0.5 + s * 0.09) * 31) * 8 : 128;
}
console.timeEnd('sky');

const { min, max } = HEIGHT_MAP;
const q = new Uint16Array(N * N);
let top = -1e9, topAt = 0;
for (let k = 0; k < H.length; k++) {
  if (H[k] > top) {
    top = H[k];
    topAt = k;
  }
  // Land keeps about 8 cm steps. Deep water is flattened: nobody sees it.
  const h = H[k] < -30 ? -30 : H[k];
  const stepSize = h < -4 ? 16 : 5;
  q[k] = Math.round((clamp((h - min) / (max - min)) * 65535) / stepSize) * stepSize;
}
console.log('summit', top.toFixed(0), 'm at', -half + (topAt % N) * cell, -half + ((topAt / N) | 0) * cell);
const root = new URL('../assets/', import.meta.url);
const a = encodePNG(N, N, 1, 16, q), b = encodePNG(M, M, 3, 8, ground);
writeFileSync(new URL('height.png', root), a);
writeFileSync(new URL('ground.png', root), b);
console.log('height.png', (a.length / 1024).toFixed(0), 'KB; ground.png', (b.length / 1024).toFixed(0), 'KB');

// Optional hillshade preview.
if (preview) {
  const P = 1024, img = new Uint8Array(P * P * 3);
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const k = idx(Math.min(N - 2, i * 2), Math.min(N - 2, j * 2)), h = H[k], o = (j * P + i) * 3;
    if (h <= 0) {
      const t = clamp(-h / 30);
      img[o] = lerp(90, 24, t); img[o + 1] = lerp(140, 48, t); img[o + 2] = lerp(150, 66, t);
      continue;
    }
    const gx = (H[k + 1] - H[Math.max(0, k - 1)]) / (2 * cell), gy = (H[k + N] - H[Math.max(0, k - N)]) / (2 * cell);
    const inv = 1 / Math.hypot(gx, gy, 1), l = clamp((gx * 0.6 + gy * 0.5 + 0.62) * inv * 1.05) * (ground[(j * M + i) * 3] / 255);
    const rock = smooth(0.55, 1.0, Math.hypot(gx, gy));
    img[o] = 255 * l * lerp(0.44, 0.42, rock); img[o + 1] = 255 * l * lerp(0.56, 0.4, rock); img[o + 2] = 255 * l * lerp(0.27, 0.37, rock);
  }
  writeFileSync(preview + '/relief.png', encodePNG(P, P, 3, 8, img));
}
