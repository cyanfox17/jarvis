// The 2D layer over the 3D arena: the title sigil, the stasis tint, health bars and
// warning rings, the damage vignette, floating numbers and screen flashes. The scene
// under it draws the foes, spells and hand.

import { clamp, TAU } from './util.js';
import { glow, drawSigil, sigil, rgba } from './fx.js';
import { SPELL } from './spells.js';

export class Overlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = 1280;
    this.H = 720;
    this.dpr = 1;
  }

  resize(W, H, dpr) {
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
  }

  // world is null on the menus. The shake moves everything here except the full-screen flashes.
  draw({ now, screen, world, fx }) {
    const ctx = this.ctx;
    const { W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    ctx.save();
    ctx.translate(fx.shakeX, fx.shakeY);
    if (screen === 'title') this.title(now);
    if (world) {
      const u = world.unitScale();
      this.stasis(now, world, u);
      for (const e of world.enemies) this.foeMarks(e, now, u);
      this.vignette(now, world);
    }
    this.texts(fx);
    ctx.restore();

    for (const f of fx.flashes) {
      ctx.globalAlpha = f.alpha * (f.life / f.max);
      ctx.fillStyle = f.color;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = 1;
  }

  title(now) {
    const ctx = this.ctx;
    const { W, H } = this;
    const r = Math.min(W, H) * 0.42;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, W / 2, H * 0.42, r * 1.3, '#8a5a12', 0.35);
    drawSigil(ctx, sigil('#e9c46a', 'seal', 640, 2), W / 2, H * 0.42, r, now * 0.08, 0.42);
    ctx.restore();
  }

  // Chrono Stasis: a teal wash and a clock that turns slowly while time is held.
  stasis(now, world, u) {
    if (world.slow >= 0.98) return;
    const ctx = this.ctx;
    const { W, H } = this;
    const k = (1 - world.slow) / 0.84;
    ctx.fillStyle = rgba('#0b3b33', 0.25 * k);
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const R = Math.min(W, H) * 0.44;
    drawSigil(ctx, sigil(SPELL.stasis.color, 'clock', 512, 3), W / 2, H * 0.48, R, now * 0.05, 0.35 * k);
    ctx.strokeStyle = rgba(SPELL.stasis.color, 0.5 * k);
    ctx.lineWidth = 4 * u;
    ctx.lineCap = 'round';
    for (const [len, speed] of [[0.55, 0.4], [0.8, 2.4]]) {
      const a = now * speed - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(W / 2, H * 0.48);
      ctx.lineTo(W / 2 + Math.cos(a) * R * len, H * 0.48 + Math.sin(a) * R * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  // A warning ring while a foe closes in, and its health bar when it is hurt.
  foeMarks(e, now, u) {
    if (e.sr < 1 || e.state !== 'approach') return;
    const ctx = this.ctx;
    const x = e.sx;
    const y = e.sy;
    const r = e.sr;
    if (!e.holdZ && !e.dummy && e.z < 0.3) {
      const k = 1 - e.z / 0.3;
      ctx.strokeStyle = rgba('#ff3355', 0.3 + k * 0.6 * (0.6 + Math.sin(now * 18) * 0.4));
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.35, 0, TAU);
      ctx.stroke();
    }
    if (!e.boss && e.hp < e.max) {
      const w = Math.max(30, r * 1.5);
      const h = Math.max(3, 4 * u);
      const top = y - r - 14 * u;
      ctx.fillStyle = 'rgba(8,4,20,0.7)';
      ctx.fillRect(x - w / 2, top, w, h);
      ctx.fillStyle = e.dummy ? '#8fe3ff' : '#ff5a8a';
      ctx.fillRect(x - w / 2, top, w * clamp(e.hp / e.max, 0, 1), h);
    }
  }

  // Damage and low-health vignettes (none behind the game-over card).
  vignette(now, world) {
    const low = world.mode === 'game' && world.hp < world.maxHp * 0.3 ? 0.35 + Math.sin(now * 5) * 0.15 : 0;
    const v = world.mode === 'over' ? 0 : Math.max(world.hurtT * 0.8, low);
    if (v <= 0.01) return;
    const ctx = this.ctx;
    const { W, H } = this;
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(255,0,40,0)');
    g.addColorStop(1, `rgba(200,0,40,${v})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // Floating numbers and messages.
  texts(fx) {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of fx.texts) {
      const a = clamp((t.life / t.max) * 1.6, 0, 1);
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
}
