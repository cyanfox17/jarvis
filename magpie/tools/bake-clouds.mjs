// Bakes eight cloud puffs, each lit from six directions, into assets/puffs.png.
// Layout: 4 x 2 puffs per block, three blocks stacked:
//   block 0 = light from right / left / top, block 1 = bottom / front / back, block 2 = opacity
// Run: node tools/bake-clouds.mjs
import { writeFileSync } from 'node:fs';
import { makeNoise, mulberry } from '../js/core/noise.js';
import { encodePNG } from './png-write.mjs';

const G = 128, COLS = 4, ROWS = 2, W = G * COLS, H = G * ROWS;
const out = new Uint8Array(W * H * 3 * 3);
const clamp = (v) => Math.min(1, Math.max(0, v));

for (let p = 0; p < COLS * ROWS; p++) {
  const { n3 } = makeNoise(300 + p * 17), rnd = mulberry(50 + p);
  // A puff is a handful of overlapping lobes, eaten into by billowy noise.
  const lobes = Array.from({ length: 9 }, () => {
    const a = rnd() * 6.283, r = 0.08 + rnd() * 0.42;
    return [0.5 + Math.cos(a) * r * 0.62, 0.42 + (rnd() - 0.35) * 0.4, 0.5 + Math.sin(a) * r * 0.62, 0.15 + rnd() * 0.15];
  });
  const d = new Float32Array(G * G * G);
  const billow = (x, y, z) => {
    let s = 0, a = 0.5, f = 1;
    for (let o = 0; o < 5; o++) {
      s += a * Math.abs(n3(x * f, y * f, z * f));
      a *= 0.52;
      f *= 2.1;
    }
    return s;
  };
  for (let z = 0; z < G; z++) for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const u = (x + 0.5) / G, v = 1 - (y + 0.5) / G, w = (z + 0.5) / G;
    let s = 0;
    for (const [a, b, c, r] of lobes) {
      const q = ((u - a) ** 2 + (v - b) ** 2 * 1.25 + (w - c) ** 2) / (r * r);
      if (q < 2.4) s += Math.exp(-q * 1.7);
    }
    if (s < 0.12) continue;
    const edge = Math.min(1, Math.min(u, 1 - u, v, 1 - v) * 9);
    const e = s * edge - 0.12 - 1.5 * billow(u * 5.2 + p, v * 5.2, w * 5.2);
    d[(z * G + y) * G + x] = Math.max(0, Math.min(1, e * 1.7));
  }
  // Optical depth from each cell to the outside, along the six axes.
  const K = 22 / G, V = 10 / G, sums = Array.from({ length: 6 }, () => new Float32Array(d.length));
  const walk = (target, stride, a, sa, b, sb, back) => {
    for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) {
      let acc = 0;
      for (let k = 0; k < G; k++) {
        const c = i * sa + j * sb + (back ? G - 1 - k : k) * stride;
        target[c] = acc + d[c] * K * 0.5;
        acc += d[c] * K;
      }
    }
  };
  walk(sums[0], 1, G, G, G, G * G, true); // light from +x
  walk(sums[1], 1, G, G, G, G * G, false); // from -x
  walk(sums[2], G, G, 1, G, G * G, false); // from above (y runs down the image)
  walk(sums[3], G, G, 1, G, G * G, true); // from below
  walk(sums[4], G * G, G, 1, G, G, false); // from the viewer (z = 0 is nearest)
  walk(sums[5], G * G, G, 1, G, G, true); // from behind
  // Light bounces around in cloud, so it fades much more slowly than plain absorption.
  const fade = (od) => 0.55 * Math.exp(-od * 0.85) + 0.3 * Math.exp(-od * 0.26) + 0.15 * Math.exp(-od * 0.07);
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    let T = 1;
    const L = [0, 0, 0, 0, 0, 0];
    for (let z = 0; z < G; z++) {
      const c = (z * G + y) * G + x;
      if (d[c] <= 0) continue;
      const a = 1 - Math.exp(-d[c] * V);
      for (let i = 0; i < 6; i++) L[i] += T * a * fade(sums[i][c]);
      T *= 1 - a;
    }
    const alpha = 1 - T, px = (p % COLS) * G + x, py = ((p / COLS) | 0) * G + y;
    const put = (block, a, b, c) => {
      const o = ((py + block * H) * W + px) * 3;
      out[o] = a;
      out[o + 1] = b;
      out[o + 2] = c;
    };
    const q = (v) => Math.round(clamp(v) * 63) * 4;
    const l = L.map((v) => (alpha > 0.004 ? v / alpha : 0.6));
    put(0, q(l[0]), q(l[1]), q(l[2]));
    put(1, q(l[3]), q(l[4]), q(l[5]));
    put(2, q(alpha), q(alpha), q(alpha));
  }
}
const png = encodePNG(W, H * 3, 3, 8, out);
writeFileSync(new URL('../assets/puffs.png', import.meta.url), png);
console.log('puffs.png', (png.length / 1024).toFixed(0), 'KB');
