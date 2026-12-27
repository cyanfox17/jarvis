// Every sound in the game, drawn sample by sample at start-up. No recordings.
export const RATE = 44100;
const TAU = Math.PI * 2, rnd = () => Math.random() * 2 - 1, cl = (x) => Math.min(1, Math.max(-1, x));

/** One-pole filters, run in place. */
function low(x, hz, passes = 1) {
  const a = 1 - Math.exp((-TAU * hz) / RATE);
  for (let p = 0; p < passes; p++) for (let i = 0, y = 0; i < x.length; i++) x[i] = y += (x[i] - y) * a;
  return x;
}
function high(x, hz) {
  const a = 1 - Math.exp((-TAU * hz) / RATE);
  for (let i = 0, y = 0; i < x.length; i++) {
    y += (x[i] - y) * a;
    x[i] -= y;
  }
  return x;
}
/** Two-pole resonance. */
function ring(x, hz, q) {
  const r = Math.exp((-Math.PI * hz) / q / RATE), a = 2 * r * Math.cos((TAU * hz) / RATE), g = (1 - r * r) * 0.9;
  const y = new Float32Array(x.length);
  for (let i = 0, p = 0, o = 0; i < x.length; i++) {
    const v = x[i] * g + a * p - r * r * o;
    o = p;
    p = y[i] = v;
  }
  return y;
}
const make = (secs, fn) => {
  const x = new Float32Array(Math.round(secs * RATE));
  for (let i = 0; i < x.length; i++) x[i] = fn(i / RATE, i / x.length, i);
  return x;
};
const hiss = (secs) => make(secs, rnd);
const add = (x, y, g = 1, at = 0) => {
  const o = Math.round(at * RATE);
  for (let i = 0; i < y.length && i + o < x.length; i++) x[i + o] += y[i] * g;
  return x;
};
const env = (x, fn) => {
  for (let i = 0; i < x.length; i++) x[i] *= fn(i / RATE);
  return x;
};
const level = (x, peak = 0.9) => {
  let m = 1e-6;
  for (const v of x) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] *= peak / m;
  // no click at the end
  const n = Math.min(400, x.length >> 2);
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
  return x;
};
/** Folds the tail over the head so the loop has no seam. */
const loop = (x, fade = 0.3) => {
  const n = Math.round(fade * RATE), out = x.slice(0, x.length - n);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    out[i] = x[i] * Math.sqrt(k) + x[x.length - n + i] * Math.sqrt(1 - k);
  }
  return level(out, 0.8);
};
/** One period of a repeating wave, for reading back at any pitch. */
const table = (fn, n = 2048) => {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = fn((TAU * i) / n);
  return x;
};
const decay = (t60) => (t) => Math.exp((-6.9 * t) / t60);
const pink = (secs) => {
  const x = hiss(secs);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) {
    const w = x[i];
    a = 0.997 * a + 0.0299 * w;
    b = 0.985 * b + 0.075 * w;
    c = 0.95 * c + 0.153 * w;
    x[i] = a + b + c + w * 0.0555;
  }
  return x;
};
/** Struck metal: partials that do not line up, each dying at its own rate. */
const metal = (secs, base, parts, bite = 0.5) => {
  const x = new Float32Array(Math.round(secs * RATE));
  for (const [ratio, amp, t60] of parts) {
    const ph = Math.random() * TAU, f = base * ratio;
    for (let i = 0; i < x.length; i++) x[i] += Math.sin(TAU * f * (i / RATE) + ph) * amp * Math.exp((-6.9 * i) / RATE / t60);
  }
  return add(x, env(high(hiss(0.05), 1800), decay(0.03)), bite);
};
const thump = (secs, f0, f1, t60) => {
  let ph = 0;
  return make(secs, (t) => {
    ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t * 26))) / RATE;
    return Math.sin(ph) * Math.exp((-6.9 * t) / t60);
  });
};

const MAKE = {
  // ---- loops
  wind: () => loop(pink(4.3)),
  rumble: () => loop(low(hiss(5.3), 90, 3)),
  sea: () => {
    const x = low(pink(8.6), 900), y = env(x, (t) => 0.55 + 0.3 * Math.sin((TAU * t) / 4.15) + 0.15 * Math.sin((TAU * t) / 2.77 + 1));
    return loop(y, 0.3);
  },
  // Two propellers a hair apart, so they beat against each other
  prop: () => {
    const f = 82, g = 83, blade = () => {
      const ph = Array.from({ length: 17 }, () => Math.random() * TAU);
      return table((a) => {
        let s = 0;
        for (let k = 1; k <= 16; k++) s += Math.sin(a * k + ph[k]) / k ** (k < 4 ? 0.55 : 1.05);
        return s;
      });
    };
    const A = blade(), B = blade(), x = make(3.3, (t) => A[((f * t) % 1) * 2048 | 0] + 0.8 * B[((g * t) % 1) * 2048 | 0]);
    const n = pink(3.3);
    for (let i = 0; i < x.length; i++) {
      const b = 0.5 + 0.5 * Math.sin((TAU * f * i) / RATE);
      x[i] = Math.tanh(x[i] * 0.42) + n[i] * (0.35 + b * b * 1.1);
    }
    return loop(low(x, 5200), 0.3);
  },
  jet: () => {
    const x = low(pink(4.3), 3200), roar = low(hiss(4.3), 210, 2);
    add(x, roar, 5);
    const whine = make(4.3, (t) => (Math.sin(TAU * 1870 * t + 2.2 * Math.sin(TAU * 7 * t)) + 0.7 * Math.sin(TAU * 2790 * t + 1.4 * Math.sin(TAU * 5 * t)) + 0.35 * Math.sin(TAU * 4310 * t)) * 0.045);
    return loop(add(x, whine));
  },
  fizz: () => loop(high(hiss(1.3), 2600), 0.2),
  winch: () => loop(env(low(make(1.3, (t) => ((t * 176) % 1) * 2 - 1 + 0.6 * (((t * 352.6) % 1) * 2 - 1)), 1900), (t) => 0.7 + 0.3 * Math.sin(TAU * 24 * t)), 0.3),
  creak: () => loop(ring(make(2.3, (t) => (Math.random() < 0.006 + 0.004 * Math.sin(TAU * t * 1.5) ? rnd() * 9 : 0)), 410, 9), 0.3),

  // ---- line and launcher
  fire: () => add(add(env(high(hiss(0.5), 700), (t) => Math.min(1, t * 500) * Math.exp(-t * 13)), thump(0.3, 210, 60, 0.18), 1.6), metal(0.2, 1500, [[1, 0.3, 0.07], [1.7, 0.2, 0.05]], 0), 0.6),
  clank: () => add(metal(0.9, 640, [[1, 0.8, 0.5], [1.51, 0.6, 0.42], [2.37, 0.5, 0.3], [3.12, 0.4, 0.2], [4.6, 0.25, 0.12], [6.9, 0.2, 0.06]], 1.3), thump(0.25, 190, 80, 0.14), 1.4),
  stone: () => add(add(env(low(hiss(0.4), 1500), decay(0.12)), metal(0.3, 2100, [[1, 0.25, 0.09], [1.6, 0.18, 0.06]], 0.6), 0.6), thump(0.2, 150, 70, 0.12), 1.2),
  zip: () => {
    let ph = 0;
    return env(make(0.45, (t) => {
      ph += (500 + 2600 * t) / RATE;
      return ((ph % 1) * 2 - 1) * 0.35 + rnd() * 0.4;
    }), (t) => Math.min(1, t * 60) * Math.exp(-t * 7));
  },
  snap: () => add(env(high(hiss(0.5), 900), decay(0.12)), make(0.5, (t) => Math.sin(TAU * (900 * Math.exp(-t * 9) + 90) * t) * Math.exp(-t * 9)), 0.8),

  // ---- body
  stepM: () => add(metal(0.22, 330, [[1, 0.5, 0.12], [2.1, 0.35, 0.07], [3.7, 0.2, 0.04]], 0.35), thump(0.14, 130, 65, 0.09), 0.9),
  stepG: () => {
    const x = new Float32Array(RATE * 0.2);
    for (let i = 0; i < 26; i++) add(x, env(high(hiss(0.012), 1200), decay(0.01)), 0.3 + Math.random() * 0.7, Math.random() * 0.09);
    return add(x, thump(0.12, 120, 60, 0.08), 0.8);
  },
  land: () => add(env(low(hiss(0.5), 700), decay(0.16)), thump(0.4, 140, 44, 0.24), 1.8),
  whoosh: () => {
    const x = hiss(0.36);
    let y = 0, z = 0;
    for (let i = 0; i < x.length; i++) {
      const k = i / x.length, f = 500 + 2600 * Math.sin(k * Math.PI) ** 2, a = 1 - Math.exp((-TAU * f) / RATE);
      y += (x[i] - y) * a;
      z += (y - z) * a * 0.3;
      x[i] = (y - z) * Math.sin(k * Math.PI) ** 1.5;
    }
    return x;
  },
  punch: () => add(add(env(low(hiss(0.3), 1300), decay(0.07)), thump(0.3, 190, 52, 0.17), 2), env(high(hiss(0.03), 2500), decay(0.015)), 0.5),
  heavy: () => add(add(env(low(hiss(0.5), 900), decay(0.14)), thump(0.5, 160, 38, 0.32), 2.6), env(high(hiss(0.04), 1800), decay(0.02)), 0.6),
  block: () => add(thump(0.2, 230, 110, 0.1), env(low(hiss(0.2), 2200), decay(0.05)), 0.8),
  cloth: () => env(low(high(hiss(0.8), 300), 2400), (t) => Math.min(1, t * 26) * Math.exp(-t * 5) * (0.7 + 0.3 * Math.sin(TAU * 27 * t))),
  chute: () => add(env(low(hiss(1.3), 1700), (t) => (t < 0.32 ? t * 1.1 : Math.exp(-(t - 0.32) * 6)) * (0.8 + 0.2 * Math.sin(TAU * 31 * t))), thump(0.5, 110, 40, 0.34), 1.7, 0.3),
  splash: () => {
    const x = env(low(hiss(1.7), 3400), (t) => Math.min(1, t * 90) * Math.exp(-t * 3.4));
    for (let i = 0; i < 34; i++) {
      const f = 500 + Math.random() * 1500, d = 0.02 + Math.random() * 0.05;
      add(x, make(d, (t) => Math.sin(TAU * f * (1 + t * 9) * t) * Math.sin((Math.PI * t) / d)), 0.35, 0.12 + Math.random() ** 1.6 * 1.3);
    }
    return add(x, thump(0.5, 120, 40, 0.3), 1.1);
  },

  // ---- trouble
  shot: () => add(add(env(hiss(0.9), (t) => Math.exp(-t * 60)), env(low(hiss(0.9), 1200), (t) => Math.exp(-t * 9)), 0.7), thump(0.3, 240, 70, 0.14), 1.4),
  ping: () => metal(0.5, 2300, [[1, 0.6, 0.3], [1.38, 0.5, 0.22], [2.2, 0.3, 0.14]], 0.8),
  boom: () => {
    const x = env(low(hiss(4.2), 260, 2), (t) => Math.min(1, t * 200) * (Math.exp(-t * 1.5) + 0.5 * Math.exp(-t * 7)));
    level(x, 1);
    add(x, env(low(hiss(1.4), 1900), decay(0.6)), 0.55);
    add(x, thump(1.4, 95, 26, 1), 1.1);
    for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * 1.7);
    return x;
  },
  rocket: () => env(add(low(pink(1.7), 2600), low(hiss(1.7), 260, 2), 3), (t) => Math.min(1, t * 30) * Math.exp(-t * 2.1)),
  flares: () => {
    const x = new Float32Array(RATE * 1.4);
    for (let i = 0; i < 4; i++) add(add(x, thump(0.2, 300, 90, 0.1), 1, i * 0.075), env(high(hiss(1), 1800), (t) => Math.min(1, t * 40) * Math.exp(-t * 4)), 0.5, i * 0.075);
    return x;
  },

  // ---- aircraft
  lockTone: () => make(0.5, (t) => (t < 0.09 ? Math.sin(TAU * 1240 * t) * Math.min(1, t * 400) * Math.min(1, (0.09 - t) * 400) : 0)),
  missile: () => make(0.25, (t) => {
    const hi = t < 0.125, u = hi ? t : t - 0.125;
    return Math.tanh(2 * Math.sin(TAU * (hi ? 1480 : 1120) * u)) * Math.min(1, u * 500) * Math.min(1, (0.125 - u) * 500);
  }),
  stall: () => loop(low(make(1.2, (t) => (((t * 410) % 1) * 2 - 1) * (Math.sin(TAU * 10 * t) > 0 ? 1 : 0.25)), 1800), 0.2),
  screech: () => add(env(ring(hiss(0.6), 1150, 7), (t) => Math.min(1, t * 60) * Math.exp(-t * 6)), thump(0.4, 100, 40, 0.25), 0.8),
  motor: () => env(low(make(1.7, (t) => ((t * 118) % 1) * 2 - 1 + 0.5 * Math.sin(TAU * 474 * t)), 1100), (t) => Math.min(1, t * 9) * Math.min(1, (1.7 - t) * 7)),
  lock: () => add(thump(0.25, 170, 60, 0.14), metal(0.25, 520, [[1, 0.5, 0.1], [2.3, 0.3, 0.06]], 0.5), 0.8),
  hatch: () => add(add(metal(0.8, 210, [[1, 0.8, 0.4], [1.72, 0.5, 0.3], [2.9, 0.3, 0.16]], 0.6), thump(0.4, 130, 50, 0.25), 1.4), env(low(high(hiss(0.5), 400), 1800), decay(0.3)), 0.4, 0.16),
  spin: () => {
    let ph = 0;
    return env(low(make(3.4, (t) => {
      ph += (1500 * Math.exp(-t * 1.1) + 60) / RATE;
      return ((ph % 1) * 2 - 1) * 0.6 + rnd() * 0.35 * Math.exp(-t);
    }), 2600), (t) => Math.exp(-t * 1.0));
  },
  rattle: () => {
    const x = new Float32Array(RATE * 1.5);
    for (let i = 0; i < 30; i++) add(x, metal(0.16, 240 + Math.random() * 500, [[1, 0.6, 0.08], [2.4, 0.4, 0.05]], 0.4), Math.random(), Math.random() ** 1.4 * 1.2);
    return x;
  },

  // ---- radio and interface
  open: () => env(ring(hiss(0.16), 1700, 1.6), (t) => (t < 0.02 ? 1.6 : 0.5) * Math.exp(-t * 14)),
  shut: () => env(ring(hiss(0.24), 1500, 1.4), (t) => (t < 0.16 ? 0.5 : 1.2 * Math.exp(-(t - 0.16) * 60))),
  tick: () => add(thump(0.06, 900, 420, 0.03), env(high(hiss(0.02), 3000), decay(0.01)), 0.3),
  press: () => add(thump(0.12, 260, 120, 0.07), env(low(high(hiss(0.1), 900), 5000), decay(0.03)), 0.5),
  good: () => {
    const x = new Float32Array(RATE * 1.5);
    [[587.3, 0], [880, 0.11]].forEach(([f, at]) => add(x, make(1.3, (t) => (Math.sin(TAU * f * t) + 0.35 * Math.sin(TAU * f * 2.76 * t) * Math.exp(-t * 9)) * Math.exp(-t * 4.2) * Math.min(1, t * 400)), 0.6, at));
    return x;
  },
  bad: () => env(low(make(0.5, (t) => ((t * 131) % 1) * 2 - 1 + ((t * 98) % 1) * 2 - 1), 900), (t) => Math.min(1, t * 80) * Math.exp(-t * 6)),
  gull: () => {
    const x = new Float32Array(RATE * 1.8);
    for (let i = 0; i < 4; i++) {
      let ph = 0;
      const d = 0.24 - i * 0.02, b = 1500 - i * 70;
      add(x, make(d, (t) => {
        const k = t / d;
        ph += (TAU * (b + 620 * Math.sin(k * Math.PI) - 380 * k)) / RATE;
        return (Math.sin(ph) + 0.6 * Math.sin(ph * 2) + 0.3 * Math.sin(ph * 3)) * Math.sin(k * Math.PI) ** 0.7;
      }), 0.7 - i * 0.12, i * 0.36);
    }
    return x;
  },
  cheer: () => {
    // A hillside of people, a long way off
    const x = new Float32Array(RATE * 6), voice = table((a) => Math.sin(a) + 0.7 * Math.sin(2 * a) + 0.6 * Math.sin(3 * a) + 0.35 * Math.sin(4 * a) + 0.2 * Math.sin(5 * a));
    for (let i = 0; i < 90; i++) {
      const f = 190 + Math.random() * 330, d = 0.5 + Math.random() * 1.5, v = 4 + Math.random() * 3, up = 1 + Math.random() * 0.25;
      let ph = 0;
      add(x, make(d, (t) => {
        const k = t / d;
        const e = Math.sin(k * Math.PI);
        ph += (f * (1 + (up - 1) * e) * (1 + 0.012 * Math.sin(TAU * v * t))) / RATE;
        return voice[((ph % 1) * 2048) | 0] * e;
      }), 0.1, Math.random() ** 1.3 * 4.4);
    }
    const n = env(low(high(hiss(6), 900), 4200), (t) => Math.sin(Math.min(1, t / 6) * Math.PI) ** 0.7);
    return add(x, n, 0.12);
  },

  // ---- instruments (all tuned to A3 = 220 Hz unless said)
  piano: () => {
    const x = new Float32Array(RATE * 4.5), f = 220;
    for (let k = 1; k <= 14; k++) {
      const fk = f * k * Math.sqrt(1 + 0.00042 * k * k), a = Math.exp(-k * 0.42) * (k % 7 ? 1 : 0.25), t60 = 5.2 / (1 + k * 0.42), p = Math.random() * TAU;
      for (let i = 0; i < x.length; i++) {
        const t = i / RATE;
        x[i] += (Math.sin(TAU * fk * t + p) + 0.6 * Math.sin(TAU * fk * 1.0009 * t)) * a * (0.72 * Math.exp((-6.9 * t) / t60) + 0.28 * Math.exp((-6.9 * t) / (t60 * 0.3)));
      }
    }
    add(x, env(low(hiss(0.09), 700), decay(0.05)), 0.5);
    return env(x, (t) => Math.min(1, t * 220));
  },
  pluck: () => {
    // A burst of noise going round a delay line one wavelength long
    const n = 200, buf = low(hiss((n + 2) / RATE), 3400), x = new Float32Array(RATE * 1.8);
    for (let i = 0; i < x.length; i++) x[i] = i <= n ? buf[i] : (x[i - n] + x[i - n - 1]) * 0.49725;
    return x;
  },
  strings: () => {
    const x = make(6.6, () => 0);
    for (let v = 0; v < 7; v++) {
      const f = 220 * (1 + (v - 3) * 0.0021), ph = Math.random(), vib = 4.6 + Math.random() * 1.2, off = Math.random() * TAU;
      let p = ph;
      for (let i = 0; i < x.length; i++) {
        p += (f * (1 + 0.0026 * Math.sin((TAU * vib * i) / RATE + off))) / RATE;
        x[i] += (p % 1) * 2 - 1;
      }
    }
    return loop(low(high(x, 120), 1500), 0.6);
  },
  bass: () => {
    const f = 55;
    return env(make(1.6, (t) => Math.tanh((Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * 2 * t) * Math.exp(-t * 5) + 0.24 * Math.sin(TAU * f * 3 * t) * Math.exp(-t * 9)) * 1.4)), (t) => Math.min(1, t * 160) * Math.exp(-t * 2.4));
  },
  drum: () => add(thump(1.5, 118, 46, 0.95), env(low(hiss(0.4), 900), decay(0.1)), 0.7),
  rim: () => add(env(ring(hiss(0.15), 1750, 6), decay(0.06)), thump(0.08, 420, 250, 0.04), 0.4),
  shake: () => env(high(hiss(0.11), 5200), (t) => Math.min(1, t * 120) * Math.exp(-t * 46)),
};
const LOOPS = new Set(['wind', 'rumble', 'sea', 'prop', 'jet', 'fizz', 'winch', 'creak', 'strings', 'lockTone', 'missile', 'stall']);

/** Renders everything, yielding between sounds so the page stays alive. */
export async function renderAll(onProgress = () => {}) {
  const out = {}, names = Object.keys(MAKE);
  let last = performance.now();
  for (let i = 0; i < names.length; i++) {
    const n = names[i], x = MAKE[n]();
    if (!LOOPS.has(n)) level(x);
    for (let k = 0; k < x.length; k++) x[k] = cl(x[k]);
    out[n] = x;
    if (performance.now() - last > 14) {
      onProgress((i + 1) / names.length);
      await new Promise((r) => setTimeout(r));
      last = performance.now();
    }
  }
  return out;
}
export { MAKE };
