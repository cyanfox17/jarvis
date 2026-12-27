// Deterministic noise and random helpers. Shared by the game and the terrain baker.

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gradient noise with its own permutation table. Returns roughly -1..1. */
export function makeNoise(seed = 1) {
  const rnd = mulberry(seed);
  const p = new Uint8Array(512);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = (rnd() * (i + 1)) | 0;
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const a = (i / 256) * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

  function n2(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const X = xi & 255, Y = yi & 255;
    const u = fade(xf), v = fade(yf);
    const a = p[p[X] + Y], b = p[p[X + 1] + Y];
    const c = p[p[X] + Y + 1], d = p[p[X + 1] + Y + 1];
    const n00 = gx[a] * xf + gy[a] * yf;
    const n10 = gx[b] * (xf - 1) + gy[b] * yf;
    const n01 = gx[c] * xf + gy[c] * (yf - 1);
    const n11 = gx[d] * (xf - 1) + gy[d] * (yf - 1);
    const x1 = n00 + u * (n10 - n00), x2 = n01 + u * (n11 - n01);
    return (x1 + v * (x2 - x1)) * 1.5;
  }

  function n3(x, y, z) {
    // Value-gradient hybrid: cheap, smooth, good enough for shaping meshes.
    const zi = Math.floor(z), zf = fade(z - zi);
    const o1 = p[zi & 255] * 1.37, o2 = p[(zi + 1) & 255] * 1.37;
    return n2(x + o1, y - o1 * 0.7) * (1 - zf) + n2(x + o2, y - o2 * 0.7) * zf;
  }

  function fbm(x, y, oct = 5, lac = 2, gain = 0.5) {
    let s = 0, a = 0.5, f = 1;
    for (let i = 0; i < oct; i++) {
      s += a * n2(x * f + i * 17.3, y * f - i * 9.1);
      a *= gain;
      f *= lac;
    }
    return s;
  }

  function ridged(x, y, oct = 6, lac = 2.03, gain = 0.5) {
    let s = 0, a = 0.5, f = 1, prev = 1;
    for (let i = 0; i < oct; i++) {
      let n = 1 - Math.abs(n2(x * f + i * 31.7, y * f + i * 11.9));
      n *= n;
      s += n * a * prev;
      prev = Math.min(1, n * 1.6);
      a *= gain;
      f *= lac;
    }
    return s;
  }

  return { n2, n3, fbm, ridged };
}
