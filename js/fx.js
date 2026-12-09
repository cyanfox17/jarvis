// Visual effects: glow sprites, particles, procedural sigils, lightning,
// floating text, screen shake and flashes. Everything is drawn on one 2D canvas.

import { TAU, rand, seeded, clamp } from './util.js';

export function rgba(hex, a = 1) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// A soft round glow, pre-rendered once per colour and stamped with drawImage
// (far cheaper than shadowBlur on every particle).
const glowCache = new Map();
export function glowSprite(color) {
  let c = glowCache.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, rgba(color, 0.95));
  grad.addColorStop(0.45, rgba(color, 0.3));
  grad.addColorStop(1, rgba(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowCache.set(color, c);
  return c;
}

export function glow(ctx, x, y, r, color, alpha = 1) {
  if (r <= 0.5 || alpha <= 0.01) return;
  ctx.globalAlpha = alpha;
  ctx.drawImage(glowSprite(color), x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- runes ---

// A rune: 2–4 strokes between points of a 3×3 grid, plus the odd dot or ring.
function drawRune(g, rng, s) {
  const p = (i) => [((i % 3) - 1) * s * 0.5, (Math.floor(i / 3) - 1) * s * 0.5];
  const strokes = 2 + Math.floor(rng() * 3);
  g.beginPath();
  let a = Math.floor(rng() * 9);
  for (let i = 0; i < strokes; i++) {
    let b = Math.floor(rng() * 9);
    if (b === a) b = (b + 4) % 9;
    const [x1, y1] = p(a), [x2, y2] = p(b);
    g.moveTo(x1, y1); g.lineTo(x2, y2);
    a = rng() < 0.6 ? b : Math.floor(rng() * 9);
  }
  g.stroke();
  if (rng() < 0.35) {
    const [x, y] = p(Math.floor(rng() * 9));
    g.beginPath(); g.arc(x, y, s * 0.12, 0, TAU); g.stroke();
  }
}

function polygonStar(g, n, step, r, rot = -Math.PI / 2) {
  g.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = rot + ((i * step) % n) / n * TAU;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
}

function layer(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.translate(size / 2, size / 2);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g, size / 2 - 6);
  return c;
}

// Each pass is stroked once with a blur halo and once crisp.
function glowStroke(g, color, width, drawFn) {
  g.save();
  g.strokeStyle = rgba(color, 0.55);
  g.lineWidth = width * 2.2;
  g.shadowColor = color;
  g.shadowBlur = width * 6;
  drawFn();
  g.restore();
  g.strokeStyle = '#fff8e8';
  g.lineWidth = width * 0.7;
  g.globalAlpha = 0.85;
  drawFn();
  g.globalAlpha = 1;
}

const sigilCache = new Map();
/**
 * A two-layer magic circle: an outer ring of runes and an inner star, drawn
 * separately so they can turn against each other.
 * style: 'ward' (shield), 'rift' (portal), 'clock' (stasis), 'seal' (title / casting)
 */
export function sigil(color, style = 'seal', size = 320, seed = 7) {
  const key = `${color}|${style}|${size}|${seed}`;
  if (sigilCache.has(key)) return sigilCache.get(key);
  const w = Math.max(1.4, size / 160);
  const rng = seeded(seed);

  const outer = layer(size, (g, R) => {
    glowStroke(g, color, w, () => {
      g.beginPath(); g.arc(0, 0, R, 0, TAU); g.stroke();
      g.beginPath(); g.arc(0, 0, R * 0.86, 0, TAU); g.stroke();
    });
    const count = style === 'clock' ? 12 : 16;
    for (let i = 0; i < count; i++) {
      g.save();
      g.rotate((i / count) * TAU);
      g.translate(0, -R * 0.93);
      if (style === 'clock') {
        glowStroke(g, color, w, () => { g.beginPath(); g.moveTo(0, -R * 0.06); g.lineTo(0, R * 0.08); g.stroke(); });
      } else {
        glowStroke(g, color, w * 0.8, () => drawRune(g, rng, R * 0.085));
        rng(); rng();
      }
      g.restore();
    }
    // Tick ring
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU;
      const r0 = R * 0.8, r1 = R * (i % 6 === 0 ? 0.75 : 0.78);
      glowStroke(g, color, w * 0.5, () => { g.beginPath(); g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); g.stroke(); });
    }
  });

  const inner = layer(size, (g, R) => {
    const r = R * 0.7;
    glowStroke(g, color, w, () => {
      if (style === 'ward') { polygonStar(g, 8, 3, r); g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke(); }
      else if (style === 'rift') { polygonStar(g, 5, 2, r); polygonStar(g, 10, 3, r * 0.62); }
      else if (style === 'clock') { polygonStar(g, 12, 5, r); g.beginPath(); g.arc(0, 0, r * 0.32, 0, TAU); g.stroke(); }
      else { polygonStar(g, 6, 2, r); polygonStar(g, 6, 2, r, Math.PI / 2); }
      g.beginPath(); g.arc(0, 0, r * 0.45, 0, TAU); g.stroke();
    });
    // Dots on the star points
    const n = style === 'rift' ? 5 : style === 'ward' ? 8 : style === 'clock' ? 12 : 6;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i / n) * TAU;
      g.save();
      g.translate(Math.cos(a) * r, Math.sin(a) * r);
      glowStroke(g, color, w, () => { g.beginPath(); g.arc(0, 0, w * 2.2, 0, TAU); g.stroke(); });
      g.restore();
    }
  });

  const s = { outer, inner, size };
  sigilCache.set(key, s);
  return s;
}

/** Draw a sigil centred at x,y with radius r. spin in radians; alpha 0..1. */
export function drawSigil(ctx, s, x, y, r, spin = 0, alpha = 1, tilt = 1) {
  if (r < 2 || alpha <= 0.01) return;
  const k = (r * 2) / s.size;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k * tilt);
  ctx.globalAlpha = alpha;
  ctx.rotate(spin);
  ctx.drawImage(s.outer, -s.size / 2, -s.size / 2);
  ctx.rotate(-spin * 2.3);
  ctx.drawImage(s.inner, -s.size / 2, -s.size / 2);
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ------------------------------------------------------------ lightning ---

export function boltPath(x1, y1, x2, y2, jag = 0.22, depth = 5) {
  let pts = [[x1, y1], [x2, y2]];
  let off = Math.hypot(x2 - x1, y2 - y1) * jag;
  for (let d = 0; d < depth; d++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      const nx = -(by - ay), ny = bx - ax;
      const l = Math.hypot(nx, ny) || 1;
      const o = rand(-off, off);
      next.push([(ax + bx) / 2 + (nx / l) * o, (ay + by) / 2 + (ny / l) * o], pts[i + 1]);
    }
    pts = next;
    off *= 0.55;
  }
  return pts;
}

export function strokePath(ctx, pts, color, width, alpha = 1) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.globalAlpha = alpha * 0.18; ctx.strokeStyle = color; ctx.lineWidth = width * 5; ctx.stroke();
  ctx.globalAlpha = alpha * 0.5; ctx.lineWidth = width * 2; ctx.stroke();
  ctx.globalAlpha = alpha; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1, width * 0.7); ctx.stroke();
  ctx.globalAlpha = 1;
}

// -------------------------------------------------------------- effects ---

export class Effects {
  constructor() {
    this.parts = [];
    this.texts = [];
    this.flashes = [];
    this.shakeAmt = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  clear() { this.parts.length = 0; this.texts.length = 0; this.flashes.length = 0; this.shakeAmt = 0; }

  add(p) {
    if (this.parts.length > 1400) this.parts.shift();
    this.parts.push({ vx: 0, vy: 0, drag: 2, grav: 0, grow: 0, kind: 'glow', ...p, max: p.life });
  }

  burst(x, y, color, { count = 20, speed = 240, size = 10, life = 0.6, kind = 'glow', grav = 0, spread = TAU, dir = 0 } = {}) {
    for (let i = 0; i < count; i++) {
      const a = dir + rand(-spread / 2, spread / 2);
      const v = speed * rand(0.25, 1);
      this.add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: size * rand(0.5, 1.2), life: life * rand(0.6, 1.2), color, kind, grav });
    }
  }

  sparks(x, y, color, count = 14, speed = 520) {
    this.burst(x, y, color, { count, speed, size: 2.2, life: 0.35, kind: 'spark', grav: 300 });
  }

  ring(x, y, color, radius, life = 0.45, width = 4) {
    this.add({ x, y, size: radius, life, color, kind: 'ring', width });
  }

  smoke(x, y, count = 10, size = 26) {
    for (let i = 0; i < count; i++) {
      const a = rand(TAU);
      this.add({ x, y, vx: Math.cos(a) * rand(20, 90), vy: Math.sin(a) * rand(20, 90) - 30, size: size * rand(0.6, 1.3), life: rand(0.6, 1.1), color: '#1a0f2e', kind: 'smoke', grow: 30, drag: 1.2 });
    }
  }

  text(x, y, str, color = '#ffe9b0', size = 22) {
    this.texts.push({ x, y, str, color, size, life: 1, max: 1 });
    if (this.texts.length > 40) this.texts.shift();
  }

  shake(amount) { this.shakeAmt = Math.min(28, this.shakeAmt + amount); }
  flash(color, alpha = 0.35, life = 0.25) { this.flashes.push({ color, alpha, life, max: life }); }

  update(dt) {
    for (const p of this.parts) {
      p.life -= dt;
      p.vx -= p.vx * p.drag * dt;
      p.vy -= p.vy * p.drag * dt;
      p.vy += p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.size += p.grow * dt;
    }
    this.parts = this.parts.filter((p) => p.life > 0);
    for (const t of this.texts) { t.life -= dt * 0.9; t.y -= 40 * dt; }
    this.texts = this.texts.filter((t) => t.life > 0);
    for (const f of this.flashes) f.life -= dt;
    this.flashes = this.flashes.filter((f) => f.life > 0);
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 40);
    this.shakeX = rand(-1, 1) * this.shakeAmt;
    this.shakeY = rand(-1, 1) * this.shakeAmt;
  }

  drawUnder(ctx) {
    for (const p of this.parts) {
      if (p.kind !== 'smoke') continue;
      const a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a * 0.55;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawOver(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.parts) {
      const a = clamp(p.life / p.max, 0, 1);
      if (p.kind === 'glow') glow(ctx, p.x, p.y, p.size * (0.4 + a * 0.6), p.color, a);
      else if (p.kind === 'spark') {
        ctx.globalAlpha = a;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05); ctx.stroke();
      } else if (p.kind === 'ring') {
        const t = 1 - a;
        ctx.globalAlpha = a;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.width * a + 0.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.3 + t * 0.9), 0, TAU); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.texts) {
      const a = clamp(t.life / t.max * 1.6, 0, 1);
      const s = t.size * (1 + (1 - t.life) * 0.15);
      ctx.font = `700 ${s}px Cinzel, Georgia, serif`;
      ctx.globalAlpha = a;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10,4,24,0.8)';
      ctx.strokeText(t.str, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.str, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  drawFlashes(ctx, w, h) {
    for (const f of this.flashes) {
      ctx.globalAlpha = f.alpha * (f.life / f.max);
      ctx.fillStyle = f.color;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
  }
}

// --------------------------------------------------- astral background ---

/** Night-sky backdrop used when the camera picture is switched off. */
export class Astral {
  constructor() {
    this.stars = Array.from({ length: 220 }, () => ({ x: Math.random(), y: Math.random(), z: rand(0.2, 1), tw: rand(TAU) }));
  }
  draw(ctx, w, h, t) {
    const g = ctx.createRadialGradient(w * 0.5, h * 0.55, 0, w * 0.5, h * 0.55, Math.max(w, h) * 0.75);
    g.addColorStop(0, '#1d1240');
    g.addColorStop(0.55, '#0c0820');
    g.addColorStop(1, '#04030b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, w * (0.3 + Math.sin(t * 0.05) * 0.05), h * 0.35, Math.max(w, h) * 0.45, '#3b1d7a', 0.35);
    glow(ctx, w * (0.72 + Math.cos(t * 0.04) * 0.05), h * 0.7, Math.max(w, h) * 0.4, '#0f4a6e', 0.3);
    for (const s of this.stars) {
      const x = ((s.x + t * 0.004 * s.z) % 1) * w;
      const y = s.y * h;
      const a = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.3 + s.tw));
      ctx.globalAlpha = a * s.z;
      ctx.fillStyle = '#dfe6ff';
      ctx.fillRect(x, y, s.z * 1.8, s.z * 1.8);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}

