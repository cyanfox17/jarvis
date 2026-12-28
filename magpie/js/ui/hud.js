// What the player reads while playing. Anything pinned to the world is drawn on a canvas;
// words are real text.
import { V3, DEG, clamp, damp, lerp, smooth, angleTo } from '../core/math.js';
import { bearing, KNOLLS } from '../world/layout.js';
import { fix } from '../game/missions.js';
import { label } from './keys.js';

const INK = 'rgba(8,16,20,', WHITE = 'rgba(255,255,255,', HOT = '#ff5a36';
const FONT = '"B612", "Segoe UI", system-ui, sans-serif';
const $ = (id) => document.getElementById(id);
// Places for an arrow that cannot sit where it should: pixels along the edge, pixels in from it, the nearest first
const NUDGE = [];
for (let i = 0; i <= 240; i += 20) for (let j = 0; j <= 160; j += 16) NUDGE.push([j, i], [-j, i]);
NUDGE.sort((a, b) => Math.abs(a[0]) + a[1] * 1.3 - Math.abs(b[0]) - b[1] * 1.3);
const _p = new V3(), _q = new V3(), _v = new V3(), _f = new V3(), _r = new V3(), _u = new V3();
const put = (el, text) => {
  if (el.t !== text) el.textContent = el.t = text;
};
const show = (el, on) => {
  if (el.on !== on) el.classList.toggle('on', (el.on = on));
};

export class Hud {
  constructor(canvas, input) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.input = input;
    this.aim = { x: 0, y: 0, k: 0, s: 18 };
    this.k = 0;
    this.quiet = 0; // seconds left with the instruments dead
    this.touch = null; // the thumb controls, where there are any
    this.said = []; // boxes of the words on the page
    this.sat = 0; // seconds at the controls
    this.taken = []; // boxes already filled, this frame: x0, y0, x1, y1, is it the flight marker, whose mark is it
    this.spots = new WeakMap(); // where each mark's name was put last
    this.nudged = new WeakMap(); // and its arrow
    this.el = Object.fromEntries(['goal', 'goalText', 'prompt', 'promptKeys', 'promptText', 'radio', 'radioWho', 'radioText', 'boss', 'bossName', 'bossBar', 'notice', 'verdict', 'verdictText', 'verdictHint', 'card', 'cardName', 'cardNote', 'low'].map((k) => [k, $(k)]));
    this.note = 0;
    this.resize();
  }
  resize() {
    const d = Math.min(2, devicePixelRatio || 1);
    this.w = this.canvas.clientWidth || innerWidth;
    this.h = this.canvas.clientHeight || innerHeight;
    this.canvas.width = Math.round(this.w * d);
    this.canvas.height = Math.round(this.h * d);
    this.d = d;
    this.small = this.w < 720 || this.h < 480;
    this.eye = this.h > this.w ? Math.max(this.h * 0.37, 238) : this.h * 0.3; // height of the readings on a little screen: upright, the words come first
  }
  /** A short line at the top right: saved, delivered. */
  notice(text, secs = 2.6) {
    put(this.el.notice, text);
    this.note = secs;
  }
  card(name, note) {
    put(this.el.cardName, name);
    put(this.el.cardNote, note);
    show(this.el.card, true);
  }
  uncard() {
    show(this.el.card, false);
  }

  // ---------------------------------------------------------------- drawing helpers
  /** World point to screen. Returns false when it is behind the eye. */
  at(p, o) {
    const cam = this.cam;
    _p.copy(p).applyMatrix4(cam.matrixWorldInverse);
    const back = _p.z > -0.1;
    o.depth = -_p.z;
    if (back) _p.z = -Math.max(0.1, Math.abs(_p.z));
    _p.applyMatrix4(cam.projectionMatrix);
    o.x = (_p.x * 0.5 + 0.5) * this.w;
    o.y = (0.5 - _p.y * 0.5) * this.h;
    return !back;
  }
  /** A line with a dark edge, so it reads against snow, sea and sky. */
  stroke(a = 1, w = 1.6, col = null) {
    const c = this.c;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = INK + 0.42 * a + ')';
    c.lineWidth = w + 2.2;
    c.stroke();
    c.globalAlpha = a;
    c.strokeStyle = col || '#fff';
    c.lineWidth = w;
    c.stroke();
    c.globalAlpha = 1;
  }
  text(s, x, y, { size = 14, a = 1, align = 'center', col = null, bold = false } = {}) {
    const c = this.c;
    c.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.lineWidth = 3.4;
    c.strokeStyle = INK + 0.55 * a + ')';
    c.strokeText(s, x, y);
    c.globalAlpha = a;
    c.fillStyle = col || '#fff';
    c.fillText(s, x, y);
    c.globalAlpha = 1;
  }
  width(s, size = 14, bold = false) {
    this.c.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
    return this.c.measureText(s).width;
  }
  /** Writes a line that other words must keep off. */
  line(s, x, y, o) {
    this.text(s, x, y, o);
    const w = this.width(s, o.size, o.bold), x0 = o.align === 'right' ? x - w : x;
    this.taken.push([x0, y - 8, x0 + w, y + 8]);
  }
  /** The first of these spots for a mark's name that covers nothing. `shy`: of the flight marker, too. */
  place(mark, spots, half, dt, shy) {
    const was = this.spots.get(mark) || { i: 0, age: 9 };
    const free = (s, pad, all) => s && s[1] > 12 && s[1] < this.h - 12 && !this.taken.some(([x0, y0, x1, y1, soft, own]) => (all || !soft) && own !== mark && s[0] + half + pad > x0 && s[0] - half - pad < x1 && s[1] + 8 + pad > y0 && s[1] - 8 - pad < y1);
    // Names do not hop about: one that has just moved stays, even if the flight marker brushes it,
    // and goes back to a better spot only when that is well clear
    const settled = (was.age += dt) > 2.5, stuck = !free(spots[was.i], 0, false);
    let i = spots.findIndex((s, i) => (i === was.i ? free(s, 0, shy && settled) : (settled || stuck) && free(s, i < was.i ? 16 : 4, shy)));
    if (i < 0) i = spots[was.i] ? was.i : 0;
    this.spots.set(mark, i === was.i ? was : { i, age: 0 });
    const [x, y] = spots[i];
    this.taken.push([x - half, y - 8, x + half, y + 8, false, mark]);
    return spots[i];
  }

  // ---------------------------------------------------------------- each frame
  update(dt, { game: G, camera, rig, playing, cine }) {
    const c = this.c, p = G.player, seat = p.state === 'seat' && !p.dead;
    this.cam = camera;
    this.quiet = Math.max(0, this.quiet - dt);
    const live = playing && !cine && !G.over && !(seat && this.quiet > 0);
    this.k = damp(this.k, live ? 1 : 0, live ? 5 : 14, dt);
    c.setTransform(this.d, 0, 0, this.d, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    this.taken = [...this.said, ...(this.touch?.boxes || [])];
    if (!seat) this.sat = 0;
    if (this.k > 0.02 && playing) {
      if (seat) this.flying(dt, G, p.base, rig.cockpit);
      else this.onFoot(dt, G, p);
      this.markers(dt, G, p, seat);
    }
    this.words(dt, G, p, seat, playing, cine, rig.cockpit);
  }

  words(dt, G, p, seat, playing, cine, cockpit) {
    const e = this.el, dev = this.input.device, live = playing && !G.over;
    show(e.goal, live && !cine && !!G.goalText);
    if (G.goalText) put(e.goalText, G.goalText);
    // Radio
    const r = playing || cine ? G.radio : null;
    show(e.radio, !!r);
    // Out of the way: above the instruments, or beside the landing mark during the drop
    this.el.low.classList.toggle('up', seat && !!cockpit && !cine);
    this.el.low.classList.toggle('aside', seat && !cockpit && !!G.aimPoint && !cine && dev !== 'touch');
    this.el.low.classList.toggle('fly', seat && !cine);
    if (r) {
      put(e.radioWho, r.who);
      put(e.radioText, r.text);
    }
    // One instruction at a time: danger, then what is in reach, then the lesson
    let line = null;
    const w = G.warning, tip = G.tips[0], pr = G.promptNow;
    if (w) {
      w.t -= dt;
      if (w.t <= 0) G.warning = null;
    }
    if (live && !cine && this.quiet <= 0) {
      if (w && !(tip?.action === 'reel')) line = { action: 'reel', text: w.text, hot: true };
      else if (G.alerts.MISSILE && G.flareStock > 0 && G.warn > 0.3) line = { action: 'flare', text: `Flares, ${G.flareStock} left`, hot: true };
      else if (pr && !(pr.leave && tip)) line = pr;
      else if (tip && tip.t > 0.25) line = tip;
    }
    // The way out of the seat: said once on sitting down, and again whenever the aircraft is standing still
    this.seated = seat ? (this.seated || 0) + dt : 0;
    if (line?.leave && (p.base.flight.onGround ? p.base.speed > 3 : this.seated > 7)) line = null;
    show(e.prompt, !!line);
    if (line) {
      const keys = line.action ? (dev === 'touch' && this.touch?.name(line.action)) || label(dev, line.action) : [], id = dev + (line.action || '') + keys.join();
      if (e.promptKeys.t !== id) {
        e.promptKeys.t = id;
        e.promptKeys.replaceChildren(...keys.map((k) => Object.assign(document.createElement('kbd'), { textContent: k })));
      }
      put(e.promptText, line.text);
      e.prompt.classList.toggle('hot', !!line.hot);
    }
    // Boss
    const b = live && !cine ? G.boss : null;
    show(e.boss, !!b);
    if (b) {
      put(e.bossName, b.name || 'Dray');
      e.bossBar.style.transform = `scaleX(${clamp(b.hp / (b.max || 8))})`;
    }
    this.note -= dt;
    show(e.notice, this.note > 0);
    // Failure, in one plain sentence
    const o = G.over;
    show(e.verdict, playing && o?.type === 'lose' && o.t > Math.min(0.5, o.delay * 0.5));
    if (o?.type === 'lose') {
      put(e.verdictText, o.why);
      put(e.verdictHint, 'Back to the last checkpoint');
    }
    this.measure();
  }
  /** Where the words on the page are, looked up again whenever they change. */
  measure() {
    const e = this.el, on = [e.goal, e.prompt, e.radio, e.boss, e.notice].filter((el) => el.on);
    const key = [this.w, this.h, e.low.className, document.body.className, ...on.map((el) => el.textContent)].join('|');
    if (key === this.key) return;
    this.key = key;
    const range = document.createRange();
    this.said = [];
    for (const el of on) {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        range.selectNodeContents(walk.currentNode);
        for (const r of range.getClientRects()) if (r.width > 4) this.said.push([r.left - 3, r.top, r.right + 3, r.bottom]);
      }
      if (el === e.boss) this.said.push(((r) => [r.left, r.top, r.right, r.bottom])(e.bossBar.parentElement.getBoundingClientRect()));
    }
  }

  // ---------------------------------------------------------------- on foot, on the line, in the air
  onFoot(dt, G, p) {
    const c = this.c, k = this.k, cx = this.w / 2, cy = this.h / 2, h = p.hook, free = !['climb', 'swim'].includes(p.state);
    // Where the hook would go
    const t = p.aim && h.state === 'idle' && free && !G.over ? p.aim : null, a = this.aim;
    let on = false;
    if (t) {
      const at = t.craft ? t.craft.toWorld(t.lp, _q) : t.guard ? _q.copy(t.guard.pos) : _q.copy(t.point);
      on = this.at(at, _o);
      if (on) {
        const same = this.lastKind === t.kind && Math.hypot(a.x - _o.x, a.y - _o.y) < 120, q = same ? 1 - Math.exp(-26 * dt) : 1;
        a.x = lerp(a.x, _o.x, q);
        a.y = lerp(a.y, _o.y, q);
        a.s = damp(a.s, t.kind === 'craft' ? 19 : 11, 12, dt);
        a.d = t.dist;
        this.lastKind = t.kind;
      }
    }
    a.k = damp(a.k, on ? 1 : 0, on ? 16 : 10, dt);
    if (a.k > 0.03) {
      const s = a.s + (1 - a.k) * 16, craft = this.lastKind === 'craft', arm = s * 0.46;
      c.beginPath();
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        c.moveTo(a.x + x * s, a.y + y * (s - arm));
        c.lineTo(a.x + x * s, a.y + y * s);
        c.lineTo(a.x + x * (s - arm), a.y + y * s);
      }
      this.stroke(a.k * k, craft ? 2.6 : 1.8, craft ? HOT : null);
      if (craft || a.d > 30) this.text(`${Math.round(a.d)} m`, a.x + s + 9, a.y, { size: 13, a: a.k * k * 0.9, align: 'left' });
    }
    // Centre
    c.beginPath();
    c.arc(cx, cy, 2.1, 0, 7);
    c.fillStyle = INK + 0.45 * k + ')';
    c.lineWidth = 2.6;
    c.strokeStyle = c.fillStyle;
    c.stroke();
    c.fillStyle = WHITE + (h.state === 'idle' ? 0.95 : 0.45) * k + ')';
    c.fill();
    // Health, only when it matters
    const hp = p.health / 100;
    this.hurt = damp(this.hurt ?? 0, hp < 0.995 ? 1 : 0, hp < 0.995 ? 12 : 2, dt);
    if (this.hurt > 0.02) {
      c.beginPath();
      c.arc(cx, cy, 30, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5);
      this.stroke(this.hurt * k * 0.28, 2);
      c.beginPath();
      c.arc(cx, cy, 30, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0.01, hp));
      this.stroke(this.hurt * k, 3, hp < 0.36 ? HOT : null);
    }
    // Who is aiming at you, when you cannot see them
    for (const g of G.world.guards) {
      if (!g.alive || !g.armed || !['fight', 'shoot'].includes(g.state) || g.base !== p.base) continue;
      const d = g.pos.distanceTo(p.pos);
      if (d > 70) continue;
      if (this.at(g.pos, _o) && _o.x > 30 && _o.x < this.w - 30 && _o.y > 0 && _o.y < this.h) continue;
      const rel = angleTo(p.camYaw, Math.atan2(-(g.pos.x - p.pos.x), -(g.pos.z - p.pos.z))), mid = -Math.PI / 2 - rel;
      c.beginPath();
      c.arc(cx, cy, 58, mid - 0.24, mid + 0.24);
      this.stroke(k * (g.state === 'shoot' ? 1 : 0.6), 4, HOT);
    }
    // Speed and height, when falling is the business at hand
    const fly = p.state === 'glide' || p.state === 'chute' || (p.state === 'air' && p.height > 25);
    this.fall = damp(this.fall ?? 0, fly ? 1 : 0, 6, dt);
    const low = p.height < 60 && p.vel.y < -14 ? HOT : null;
    if (this.fall > 0.03 && this.small) {
      this.tape({ x: 14, y: this.eye, h: 0, side: 1, v: p.vel.length(), unit: 'm/s', k: this.fall * k });
      this.tape({ x: this.w - 14, y: this.eye, h: 0, side: -1, v: p.height, unit: 'm up', k: this.fall * k, col: low });
    } else if (this.fall > 0.03) {
      const y = cy + Math.min(120, this.h * 0.2);
      this.text(`${Math.round(p.vel.length())} m/s`, cx - 14, y, { a: this.fall * k, align: 'right', size: 15 });
      this.text(`${Math.round(p.height)} m up`, cx + 14, y, { a: this.fall * k, align: 'left', size: 15, col: low });
    }
  }

  // ---------------------------------------------------------------- flying
  flying(dt, G, craft, cockpit) {
    const c = this.c, k = this.k, f = craft.flight, sp = f.spec, cx = this.w / 2, cy = this.h / 2, small = this.small;
    // Where the aircraft is really going
    _f.copy(f.vel);
    const v = _f.length();
    if (v > 14 && !f.onGround) {
      _q.copy(craft.pos).addScaledVector(_f, 1500 / v);
      if (this.at(_q, _o)) {
        const s = small ? 7 : 8;
        this.taken.push([_o.x - s * 2.4, _o.y - s * 1.7, _o.x + s * 2.4, _o.y + s, true]);
        c.beginPath();
        c.arc(_o.x, _o.y, s, 0, 7);
        c.moveTo(_o.x - s, _o.y);
        c.lineTo(_o.x - s * 2.4, _o.y);
        c.moveTo(_o.x + s, _o.y);
        c.lineTo(_o.x + s * 2.4, _o.y);
        c.moveTo(_o.x, _o.y - s);
        c.lineTo(_o.x, _o.y - s * 1.7);
        this.stroke(k * 0.95, 1.8);
      }
      this.horizon(k, cockpit);
    }
    this.gate = 0;
    if (G.pathGuide && !f.onGround) this.gates(G, craft, k);
    if (G.aimPoint) this.dropMark(G, craft, k);
    if (G.missiles.length) this.missiles(G, craft, k, cx, cy);
    if (cockpit) return;

    // Tapes
    const edge = small ? 14 : Math.max(28, this.w * 0.5 - Math.min(430, this.w * 0.33)), H = small ? 0 : Math.min(230, this.h * 0.32), y0 = small ? this.eye : cy;
    const vref = G.pathGuide ? (G.pathGuide.glide ? 80 : sp.vapp) : 0;
    const vs = f.vel.y, gnd = Math.max(0, craft.pos.y - G.world.ground(craft.pos.x, craft.pos.z) + sp.gear[1][1]);
    this.tape({ x: edge, y: y0, h: H, side: 1, v: f.speed, unit: 'm/s', per: 3.4, step: 10, bug: vref, low: f.vs, k });
    const below = y0 + (small ? 26 : H / 2 + 20);
    // The height goes to the right, but beside the power slider rather than under it
    const wall = Math.min(this.w, ...(this.touch?.boxes || []).filter(([x0, y0b, , y1b]) => x0 > this.w * 0.6 && y1b > y0 - 18 && y0b < below + 30).map(([x0]) => x0 + 2));
    this.right = (this.sat += dt) < 0.3 ? wall : damp(this.right, wall, 7, dt);
    const rx = this.right - edge;
    this.tape({ x: rx, y: y0, h: H, side: -1, v: craft.pos.y + sp.gear[1][1], unit: 'm', per: 0.62, step: 50, floor: craft.pos.y - gnd + sp.gear[1][1], k });
    // Climb, height above ground
    this.line(`${vs >= 0.05 ? '+' : vs <= -0.05 ? '−' : ''}${Math.abs(vs).toFixed(1)} m/s`, rx, below, { align: 'right', a: k * 0.9, size: 13, col: f.airTime > 3 && gnd < 60 && vs < -5 ? HOT : null });
    if (gnd < 400 && !f.onGround) this.line(`${Math.round(gnd)} m to ${small ? '' : 'the '}ground`, rx, below + 19, { align: 'right', a: k * 0.8, size: 13 });
    // Power, flaps, wheels
    const tx = edge, dead = !f.engineOk.some(Boolean), bits = [];
    if (dead) bits.push('No engines');
    else if (!this.touch?.on) bits.push(`Power ${Math.round(f.throttle * 100)}%`);
    if (f.flapTarget > 0.02) bits.push(f.flapTarget > 0.9 ? 'Flaps full' : 'Flaps half');
    if (!sp.fixedGear) bits.push(f.gear > 0.98 ? 'Wheels down' : f.gear > 0.02 ? 'Wheels moving' : 'Wheels up');
    if (G.flareStock > 0) bits.push(`${G.flareStock} flares`);
    bits.forEach((b, i) => this.line(b, tx, below + i * 19, { align: 'left', a: k * (i ? 0.8 : 0.95), size: 13, col: b === 'No engines' ? HOT : null }));
    if (f.stalled > 0.2 && !f.onGround) this.text('Stall. Nose down', cx, cy + (this.h < 480 ? 46 : 74), { size: 17, bold: true, a: k, col: HOT });
    else if (G.astray) this.text('Turn back. This is the edge of the chart', cx, cy + (this.h < 480 ? 46 : 74), { size: 16, bold: true, a: k, col: HOT });
  }
  tape({ x, y, h, side, v, unit, per, step, bug = 0, low = 0, floor = null, k, col = null }) {
    const c = this.c, txt = Math.round(v).toString();
    if (h) {
      c.save();
      c.beginPath();
      c.rect(side > 0 ? x - 6 : x - 74, y - h / 2, 80, h);
      c.clip();
      const from = Math.floor((v - h / 2 / per) / step) * step, to = v + h / 2 / per;
      for (let n = Math.max(0, from); n <= to; n += step / 2) {
        const yy = y - (n - v) * per, big = n % step === 0, fade = smooth(h / 2, h / 2 - 34, Math.abs(yy - y)) * smooth(15, 26, Math.abs(yy - y)), d = big ? 11 : 6;
        if (fade < 0.02) continue;
        c.beginPath();
        c.moveTo(x, yy);
        c.lineTo(x + side * d, yy);
        this.stroke(k * fade * 0.85, 1.4);
        if (big) this.text(String(n), x + side * 18, yy, { align: side > 0 ? 'left' : 'right', size: 13, a: k * fade * 0.85 });
      }
      if (low) {
        const yy = y - (low - v) * per;
        if (yy < y + h / 2) {
          c.beginPath();
          c.moveTo(x - side * 3, Math.max(yy, y - h / 2));
          c.lineTo(x - side * 3, y + h / 2);
          this.stroke(k * 0.95, 4, HOT);
        }
      }
      if (floor !== null) {
        const yy = y - (floor - v) * per;
        if (yy < y + h / 2) {
          c.beginPath();
          c.moveTo(x - side * 3, yy);
          c.lineTo(x - side * 3, y + h / 2);
          this.stroke(k * 0.8, 4, '#d8c9a3');
        }
      }
      if (bug) {
        const yy = clamp(y - (bug - v) * per, y - h / 2 + 7, y + h / 2 - 7);
        c.beginPath();
        c.moveTo(x - side * 1, yy);
        c.lineTo(x - side * 5 + side * 14, yy - 6);
        c.lineTo(x - side * 5 + side * 14, yy + 6);
        c.closePath();
        c.fillStyle = HOT;
        c.globalAlpha = k;
        c.fill();
        c.globalAlpha = 1;
      }
      c.restore();
    }
    const low1 = low && v < low + 2 && v > 6;
    const size = h ? 25 : 23, pad = h ? 14 : 0;
    c.font = `700 ${size}px ${FONT}`;
    const w = c.measureText(txt).width;
    c.font = `400 13px ${FONT}`;
    const u = c.measureText(unit).width + 6, x1 = side > 0 ? x + pad : x - pad - u - w;
    this.text(txt, x1, y, { size, bold: true, a: k, align: 'left', col: low1 ? HOT : col });
    this.text(unit, x1 + w + 6, y + 4, { size: 13, a: k * 0.85, align: 'left' });
    this.taken.push([x1 - 2, y - 13, x1 + w + u, y + 13]);
    if (h) this.taken.push(side > 0 ? [x - 6, y - h / 2, x + 46, y + h / 2] : [x - 46, y - h / 2, x + 6, y + h / 2]);
  }
  /** A line on the real horizon, either side of centre, with two rungs above and below. */
  horizon(k, cockpit) {
    const c = this.c, cam = this.cam;
    cam.getWorldDirection(_f);
    const yaw = Math.atan2(_f.x, -_f.z), dir = (az, el) => _q.set(Math.sin(yaw + az) * Math.cos(el), Math.sin(el), -Math.cos(yaw + az) * Math.cos(el)).multiplyScalar(1000).add(cam.position);
    const bar = (el, a0, a1, a) => {
      for (const s of [-1, 1]) {
        if (!this.at(dir(s * a0, el), _o)) continue;
        const x = _o.x, y = _o.y;
        if (!this.at(dir(s * a1, el), _o)) continue;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(_o.x, _o.y);
        this.stroke(a, 1.3);
      }
    };
    bar(0, 0.1, 0.24, k * (this.mist > 0.3 ? 0.9 : 0.5));
    if (!cockpit && this.mist > 0.3) for (const e of [-10, 10]) bar(e * DEG, 0.06, 0.12, k * 0.5);
  }
  /** Corner marks hanging along the approach: fly through them. */
  gates(G, craft, k) {
    const c = this.c, pg = G.pathGuide, s = pg.strip, d = bearing(s.heading), aim = Math.min(300, s.length * 0.2), t = Math.tan(pg.slope * DEG);
    const r = G.relative(s, craft.pos, _rel), mine = aim - r.along; // metres still to run to the aim point
    _r.set(-d.z, 0, d.x);
    let shown = 0;
    for (let n = Math.floor((mine - 130) / 450) * 450; n >= 300 && shown < 6; n -= 450) {
      const mid = fix(s, n - aim, n * t + 3), hw = 30, hh = 17, near = shown === 0;
      const pts = [];
      let ok = true;
      for (const [x, y] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
        ok = this.at(_q.copy(mid).addScaledVector(_r, x * hw).setY(mid.y + y * hh), _o) && ok;
        pts.push([_o.x, _o.y]);
      }
      // Too far away or seen edge-on, a gate is only a squiggle: leave it out
      const seen = smooth(5, 13, Math.min(Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]), Math.hypot(pts[0][0] - pts[3][0], pts[0][1] - pts[3][1])));
      const a = k * seen * (near ? 1 : 0.62 - shown * 0.08);
      if (near && ok && pts.every(([x, y]) => x > 0 && x < this.w && y > 0 && y < this.h)) this.gate = seen;
      shown++;
      if (!ok || a < 0.02) continue;
      c.beginPath();
      for (let i = 0; i < 4; i++) {
        const [x, y] = pts[i], [ax, ay] = pts[(i + 1) % 4], [bx, by] = pts[(i + 3) % 4], q = 0.24;
        c.moveTo(lerp(x, ax, q), lerp(y, ay, q));
        c.lineTo(x, y);
        c.lineTo(lerp(x, bx, q), lerp(y, by, q));
      }
      this.stroke(a, near ? 2.4 : 1.5, near ? HOT : null);
    }
  }
  /** Where a pallet let go now would come down. */
  dropMark(G, craft, k) {
    const c = this.c, a = G.aimPoint, w = G.world;
    const on = KNOLLS.find((n) => G.marks.some((m) => m.id === n.name) && Math.hypot(n.x - a.x, n.z - a.z) < n.r - 6);
    this.good = !!on;
    c.beginPath();
    let first = true;
    for (let i = 0; i <= 28; i++) {
      const g = (i / 28) * 6.2832, x = a.x + Math.cos(g) * 15, z = a.z + Math.sin(g) * 15;
      if (!this.at(_q.set(x, Math.max(0.4, w.ground(x, z) + 0.6), z), _o)) return;
      first ? c.moveTo(_o.x, _o.y) : c.lineTo(_o.x, _o.y);
      first = false;
    }
    c.closePath();
    if (on) {
      c.fillStyle = HOT;
      c.globalAlpha = 0.42 * k;
      c.fill();
      c.globalAlpha = 1;
    }
    this.stroke(k, on ? 3 : 2, on ? HOT : null);
    this.at(_q.copy(a).setY(Math.max(0.5, a.y)), _o);
    const x = _o.x, y = _o.y;
    c.beginPath();
    c.moveTo(x - 6, y);
    c.lineTo(x + 6, y);
    c.moveTo(x, y - 4);
    c.lineTo(x, y + 4);
    this.stroke(k, 1.6);
    if (!on) return;
    const ty = Math.min(y - 26, this.h * 0.78), half = this.width('Drop now', 17, true) / 2;
    this.text('Drop now', x, ty, { size: 17, bold: true, a: k, col: HOT });
    this.taken.push([x - half, ty - 9, x + half, ty + 9]);
  }
  missiles(G, craft, k, cx, cy) {
    const c = this.c;
    for (const m of G.missiles) {
      if (m.fooled) continue;
      _v.subVectors(m.pos, craft.pos);
      const d = _v.length(), pulse = 0.65 + 0.35 * Math.sin(performance.now() / (d < 500 ? 45 : 90));
      if (this.at(m.pos, _o) && _o.x > 20 && _o.x < this.w - 20 && _o.y > 20 && _o.y < this.h - 20) {
        c.beginPath();
        c.arc(_o.x, _o.y, 13, 0, 7);
        this.stroke(k * pulse, 2.4, HOT);
        this.text(`${Math.round(d)} m`, _o.x, _o.y + 26, { size: 13, a: k, col: HOT });
      } else {
        const rel = angleTo(craft.flight.heading * -DEG, Math.atan2(-_v.x, -_v.z)), a = -Math.PI / 2 - rel, R = Math.min(this.w, this.h) * 0.27;
        c.beginPath();
        c.arc(cx, cy, R, a - 0.17, a + 0.17);
        this.stroke(k * pulse, 5, HOT);
        this.text(`Missile ${Math.round(d)} m`, clamp(cx + Math.cos(a) * (R + 30), 70, this.w - 70), clamp(cy + Math.sin(a) * (R + 26), 40, this.h - (this.h < 480 ? 154 : 130)), { size: 14, bold: true, a: k, col: HOT });
      }
    }
    for (const d of G.drones) if (d.alive && this.at(d.pos, _o)) {
      c.beginPath();
      c.moveTo(_o.x, _o.y - 9);
      c.lineTo(_o.x + 9, _o.y);
      c.lineTo(_o.x, _o.y + 9);
      c.lineTo(_o.x - 9, _o.y);
      c.closePath();
      this.stroke(k * 0.9, 1.8, HOT);
    }
  }

  // ---------------------------------------------------------------- objective markers
  markers(dt, G, p, seat) {
    const names = [], little = this.h < 480 || this.w < 480, spot = (m) => (typeof m.at === 'function' ? m.at() : m.at);
    this.clear = seat ? damp(this.clear || 0, this.gate || 0, 3, dt) : 0;
    // A little screen has room for one name: the next one ahead. The others are just diamonds.
    if (little && G.marks.length > 1) {
      const far = (m) => {
        const at = spot(m);
        if (!at) return Infinity;
        _v.subVectors(at, p.pos);
        return _v.length() * (_v.dot(p.vel) < 0 ? 4 : 1) * (m === this.next ? 0.85 : 1);
      };
      this.next = G.marks.reduce((a, b) => (far(b) < far(a) ? b : a));
    } else this.next = null;
    for (const m of G.goalMark ? [...G.marks, G.goalMark] : G.marks) {
      const at = spot(m), plain = this.next && m !== this.next && m !== G.goalMark;
      if (!at) continue;
      const d = at.distanceTo(p.pos);
      let k = this.k * (m.kind === 'drop' ? 1 : smooth(3, 9, d));
      // Close in, the runway itself is the mark
      if (seat && G.strip && m === G.goalMark) k *= p.base.flight.onGround ? 0 : smooth(500, 1300, d);
      if (k < 0.03) continue;
      const lift = m.kind === 'drop' ? 14 : seat ? 0 : d > 40 ? 0 : 0.6;
      const front = this.at(_q.copy(at).setY(at.y + lift), _o), c = this.c;
      const mx = 46, top = this.h < 480 ? 26 : Math.min(92, this.h * 0.16), bot = Math.min(this.small ? 190 : 120, this.h * 0.24);
      const inside = front && _o.x > mx && _o.x < this.w - mx && _o.y > top && _o.y < this.h - bot;
      const far = m.blind ? '' : d > 1500 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`;
      if (inside) {
        // On the approach the gates point the way: no diamond on top of the runway lights
        const s = 6.5, clear = m === G.goalMark ? this.clear : 0, kd = k * (1 - clear);
        if (kd > 0.03) {
          c.beginPath();
          c.moveTo(_o.x, _o.y - s);
          c.lineTo(_o.x + s, _o.y);
          c.lineTo(_o.x, _o.y + s);
          c.lineTo(_o.x - s, _o.y);
          c.closePath();
          this.stroke(kd, 1.5);
          c.globalAlpha = kd;
          c.fillStyle = m.kind === 'drop' ? '#fff' : HOT;
          c.fill();
          c.globalAlpha = 1;
          this.taken.push([_o.x - s, _o.y - s, _o.x + s, _o.y + s, false, m]);
        }
        if (!plain) names.push({ m, d, k, far, clear, mx: _o.x, my: _o.y });
      } else if (!plain) {
        // Off the picture: an arrow at the edge
        const cx = this.w / 2, cy = this.h / 2;
        let dx = _o.x - cx, dy = _o.y - cy;
        if (!front) dy = Math.abs(dy) + 40;
        const q = Math.min((this.w / 2 - mx) / Math.max(1, Math.abs(dx)), (dy < 0 ? cy - top : cy - bot) / Math.max(1, Math.abs(dy))), a = Math.atan2(dy, dx), u = Math.cos(a), v = Math.sin(a);
        const words = far || m.label || '', wide = this.width(words), away = u < -0.5 ? wide / 2 : u > 0.5 ? -wide / 2 : 0;
        const box = (x, y) => [Math.min(x - 14, x - u * 20 + away - wide / 2), Math.min(y - 14, y - v * 22 - 8), Math.max(x + 14, x - u * 20 + away + wide / 2), Math.max(y + 14, y - v * 22 + 8)];
        // It covers no reading, no words and no button: it moves along the edge, or a little further in
        const x0 = cx + dx * q, y0 = cy + dy * q, side = this.w / 2 - Math.abs(dx * q) < mx + 1;
        const to = ([along, inside]) => (side ? [x0 - Math.sign(dx) * inside, y0 + along] : [x0 + along, y0 - Math.sign(dy) * inside]);
        const clear = (n) => {
          const b = box(...to(NUDGE[n]));
          return b[0] > 3 && b[1] > 3 && b[2] < this.w - 3 && b[3] < this.h - 3 && !this.taken.some((t) => t[2] > b[0] - 5 && t[0] < b[2] + 5 && t[3] > b[1] - 4 && t[1] < b[3] + 4);
        };
        let n = this.nudged.get(m) || 0;
        if (n && clear(0)) n = 0;
        if (!clear(n)) n = Math.max(0, NUDGE.findIndex((_, i) => clear(i)));
        this.nudged.set(m, n);
        const [x, y] = to(NUDGE[n]), b = box(x, y);
        this.taken.push(b);
        c.save();
        c.translate(x, y);
        c.rotate(a);
        c.beginPath();
        c.moveTo(13, 0);
        c.lineTo(-3, -8);
        c.lineTo(1, 0);
        c.lineTo(-3, 8);
        c.closePath();
        c.fillStyle = m.kind === 'drop' ? '#fff' : HOT;
        c.globalAlpha = k;
        this.stroke(k, 1.4);
        c.globalAlpha = k;
        c.fill();
        c.globalAlpha = 1;
        c.restore();
        this.text(words, x - u * 20, y - v * 22, { size: 13, a: k * 0.9, align: u < -0.5 ? 'left' : u > 0.5 ? 'right' : 'center' });
      }
    }
    // A name goes above its mark, or in the air under it, the nearest first. Only an instrument in
    // the way sends it to one side. Marks in a line share a direction, so names can stack up, too.
    names.sort((a, b) => a.d - b.d);
    for (const { m, k, far, clear, mx, my } of names) {
      const name = m.label || '', words = name && far ? `${name}  ${far}` : name || far, half = this.width(words, 13, !!name) / 2 + 3;
      const x = clamp(mx, half + 6, this.w - half - 6), y = my - lerp(seat ? 28 : 19, 46, clear), spots = [[x, y]], shy = seat && clear < 0.3;
      if (seat) {
        let a = Infinity, b = -Infinity;
        for (const t of this.taken) if (!t[4] && !t[5] && t[2] > x - half - 24 && t[0] < x + half + 24 && t[3] > y - 32 && t[1] < y + 32) (a = Math.min(a, t[0])), (b = Math.max(b, t[2]));
        spots.push([x, my + lerp(22, 40, clear)]);
        for (const at of [mx - half + 8, mx + half - 8, a - half - 12, b + half + 12]) spots.push(a < b && at > half + 5 && at < this.w - half - 5 && [at, y]);
      }
      for (let n = 1; n < 5; n++) spots.push([x, y - n * 17]);
      for (let n = 1; n < 4; n++) spots.push([x, my + 22 + n * 17]);
      for (const at of [mx + half + 16, mx - half - 16]) if (at > half + 5 && at < this.w - half - 5) spots.push([at, my]);
      const [tx, ty] = this.place(m, spots, half, dt, shy);
      this.text(words, tx, ty, { size: 13, a: k * 0.95, bold: !!name });
    }
  }
}
const _o = { x: 0, y: 0, depth: 0 }, _rel = {};
void _u;
