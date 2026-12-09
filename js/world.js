// The battlefield: foes drifting in from the dark, their hexes, your spells,
// waves, score, and the practice ground used by the spellbook.
//
// Foes live at a screen position (x, y) and a depth z: 1 is far away,
// 0 is right in your face. Spells are aimed on screen, like pointing at
// something you can see.

import { TAU, clamp, lerp, rand, dist, easeOutCubic } from './util.js';
import { glow, sigil, drawSigil, boltPath, strokePath, rgba } from './fx.js';
import { SPELL } from './spells.js';

export const depthScale = (z) => 1.6 / (1 + 2.3 * z);

const TYPES = {
  wisp: { r: 32, hp: 24, speed: 0.095, dmg: 9, score: 50, color: '#9b5cff' },
  wraith: { r: 50, hp: 70, speed: 0.065, dmg: 16, score: 120, color: '#d04cff' },
  hexer: { r: 42, hp: 48, speed: 0.11, dmg: 12, score: 150, color: '#ff3d7f', hold: [0.42, 0.62] },
  colossus: { r: 115, hp: 520, speed: 0.06, dmg: 14, score: 1500, color: '#ff3355', hold: [0.55, 0.62], boss: true },
  rune: { r: 40, hp: 40, speed: 0, dmg: 0, score: 0, color: '#8fe3ff', dummy: true },
};

export const DIFFICULTY = {
  apprentice: { label: 'Apprentice', speed: 0.78, dmg: 0.6, regen: 18, fire: 0.75 },
  adept: { label: 'Adept', speed: 1, dmg: 1, regen: 14, fire: 1 },
  archmage: { label: 'Archmage', speed: 1.25, dmg: 1.4, regen: 11, fire: 1.3 },
};

const WAVE_NOTES = {
  1: 'Void wisps drift out of the dark',
  2: 'Wraiths follow the wisps',
  3: 'Hexers hurl curses: raise a shield to throw them back',
  4: 'They are learning your signs',
  5: 'A Colossus wakes',
};

let nextId = 1;

export class World {
  constructor(fx, sound) {
    this.fx = fx;
    this.sound = sound;
    this.W = 1280;
    this.H = 720;
    this.listeners = {};
    this.diff = DIFFICULTY.adept;
    this.reset('menu');
  }

  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); }
  emit(evt, data) { for (const fn of this.listeners[evt] || []) fn(data); }

  resize(W, H) { this.W = W; this.H = H; }
  unitScale() { return Math.min(this.W, this.H) / 720; }

  reset(mode) {
    this.mode = mode;
    this.enemies = [];
    this.hexes = [];
    this.shots = [];
    this.rifts = [];
    this.arcs = [];
    this.shields = [];
    this.respawns = [];
    this.time = 0;
    this.maxHp = 100;
    this.hp = 100;
    this.maxMana = 100;
    this.mana = 100;
    this.score = 0;
    this.combo = 0;
    this.comboT = 0;
    this.wave = 0;
    this.kills = 0;
    this.stasisT = 0;
    this.slow = 1;
    this.hurtT = 0;
    this.phase = 'idle';
    this.phaseT = 0;
    this.queue = [];
    this.spawnT = 0;
    this.boss = null;
    this.casts = {};
    this.blocks = 0;
  }

  startGame(difficulty = 'adept') {
    this.diff = DIFFICULTY[difficulty] || DIFFICULTY.adept;
    this.reset('game');
    this.nextWave();
  }

  startPractice(spellId) {
    this.diff = DIFFICULTY.adept;
    this.reset('practice');
    this.practiceSpell = spellId;
    // Kept right of the practice guide on wide screens, above it on phones.
    const spots = this.W > 760
      ? [[0.46, 0.3], [0.66, 0.22], [0.84, 0.34], [0.56, 0.5], [0.76, 0.52]]
      : [[0.25, 0.22], [0.5, 0.16], [0.75, 0.22], [0.36, 0.36], [0.64, 0.36]];
    for (const [x, y] of spots) this.spawnRune(x, y);
    if (spellId === 'shield') this.spawn('hexer', { x: 0.62 * this.W, y: 0.2 * this.H, practice: true });
  }

  // ---------------------------------------------------------- economy ---

  spend(cost) {
    if (this.mode === 'practice') return true;
    if (this.mana < cost) return false;
    this.mana -= cost;
    return true;
  }
  drain(amount) {
    if (this.mode === 'practice') return true;
    if (this.mana <= 0) return false;
    this.mana = Math.max(0, this.mana - amount);
    return true;
  }
  get multiplier() { return 1 + Math.min(this.combo, 20) * 0.1; }

  announce(id) {
    this.casts[id] = (this.casts[id] || 0) + 1;
    this.emit('cast', id);
  }

  // ------------------------------------------------------------ waves ---

  nextWave() {
    this.wave++;
    const n = this.wave;
    const boss = n % 5 === 0;
    const count = Math.min(5 + n * 2, 32) - (boss ? 4 : 0);
    const q = [];
    for (let i = 0; i < count; i++) {
      const roll = Math.random();
      if (n >= 3 && roll < 0.18 + n * 0.015) q.push('hexer');
      else if (n >= 2 && roll < 0.5) q.push('wraith');
      else q.push('wisp');
    }
    if (boss) q.splice(2, 0, 'colossus');
    this.queue = q;
    this.spawnT = 0.6;
    this.phase = 'intro';
    this.phaseT = 2.6;
    this.sound.play('wave');
    this.emit('wave', { n, note: WAVE_NOTES[n] || (boss ? 'A Colossus wakes' : 'More of them pour through') });
  }

  runWaves(dt) {
    if (this.phase === 'intro') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) this.phase = 'fight';
    } else if (this.phase === 'fight') {
      this.spawnT -= dt * this.slow;
      if (this.queue.length && this.spawnT <= 0) {
        this.spawn(this.queue.shift());
        this.spawnT = Math.max(0.45, 1.7 - this.wave * 0.09) * rand(0.6, 1.3);
      }
      if (!this.queue.length && !this.enemies.length) {
        this.phase = 'cleared';
        this.phaseT = 2.4;
        const heal = Math.min(15, this.maxHp - this.hp);
        this.hp += heal;
        this.score += 250 * this.wave;
        this.sound.play('clear');
        this.emit('cleared', { n: this.wave, bonus: 250 * this.wave, heal });
      }
    } else if (this.phase === 'cleared') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) this.nextWave();
    }
  }

  spawn(type, opt = {}) {
    const t = TYPES[type];
    const hpScale = t.boss ? 1 + (this.wave / 5 - 1) * 0.35 : 1 + Math.max(0, this.wave - 3) * 0.06;
    const e = {
      id: nextId++, type, ...t,
      hp: t.hp * hpScale, max: t.hp * hpScale,
      x: opt.x ?? rand(0.14, 0.86) * this.W,
      y: opt.y ?? rand(0.16, 0.5) * this.H,
      z: opt.z ?? (t.dummy ? 0.45 : 1),
      kz: 0, phase: rand(TAU), hurt: 0, life: 0,
      state: 'approach', alive: true,
      holdZ: t.hold ? rand(...t.hold) : 0,
      speed: t.speed * this.diff.speed * (1 + this.wave * 0.025),
      shootT: rand(1.6, 2.8), summonT: 6, charging: false,
      practice: !!opt.practice,
      home: opt.home,
      sx: 0, sy: 0, sr: 0,
    };
    e.tx = e.x; e.ty = e.y; e.retarget = rand(1, 3);
    if (t.dummy) e.retarget = Infinity;
    this.enemies.push(e);
    if (t.boss) { this.boss = e; this.emit('boss', e); }
    return e;
  }

  spawnRune(fx, fy) {
    this.spawn('rune', { x: fx * this.W, y: fy * this.H, home: [fx, fy] });
  }

  // ----------------------------------------------------------- spells ---

  // The foe nearest the cursor, if it is close enough to be under the hand.
  pickTarget(x, y, reach = 170) {
    const u = this.unitScale();
    let best = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (e.state !== 'approach' || e.life < 0.25) continue;
      const d = dist(e.sx, e.sy, x, y) - e.sr * 0.6;
      if (d < reach * u && d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  // Bolts seek the foe under the cursor; with none, they fly on along the aim line.
  fireBolt(x, y, aim, target) {
    const u = this.unitScale();
    const d = aim || { x: 0, y: -1 };
    this.shots.push({
      kind: 'bolt', x, y, x0: x, y0: y, target, t: 0, dur: 0.3, dmg: 13, color: SPELL.bolt.color,
      tx: x + d.x * this.W * 0.7, ty: y + d.y * this.W * 0.7, tz: 0.9, bend: rand(-60, 60) * u,
    });
    this.sound.play('bolt');
    this.fx.burst(x, y, SPELL.bolt.color, { count: 4, speed: 120, size: 8, life: 0.2 });
  }

  // power 0..1 comes from how long the fist was held. Lands on the foe under the cursor,
  // or flies on along the aim line.
  fireBurst(x, y, power, aim) {
    const u = this.unitScale();
    const target = this.pickTarget(x, y);
    const d = aim || { x: 0, y: -1 };
    this.shots.push({
      kind: 'fire', x, y, x0: x, y0: y, target, t: 0, dur: 0.42, power, color: SPELL.burst.color,
      tx: x + d.x * 240 * u, ty: y + d.y * 240 * u, tz: 0.35, bend: rand(-40, 40) * u,
    });
    this.sound.play('burst', { power });
    this.fx.burst(x, y, SPELL.burst.color, { count: 18 + power * 20, speed: 320, size: 14, life: 0.4 });
    this.fx.ring(x, y, '#ffd08a', 90 * u, 0.35, 6);
  }

  explode(x, y, z, power) {
    const u = this.unitScale();
    const R = (110 + 150 * power) * u * clamp(depthScale(z) / depthScale(0.5), 0.6, 1.6);
    for (const e of this.enemies) {
      if (e.state !== 'approach') continue;
      if (dist(e.sx, e.sy, x, y) < R + e.sr * 0.5 && Math.abs(e.z - z) < 0.45) {
        this.damage(e, 30 + 75 * power, 'burst');
        if (!e.boss) e.kz += 0.35 * power;
      }
    }
    this.fx.ring(x, y, '#ffd08a', R, 0.5, 10);
    this.fx.ring(x, y, SPELL.burst.color, R * 0.7, 0.35, 16);
    this.fx.burst(x, y, SPELL.burst.color, { count: 40 + power * 40, speed: 520 * u + power * 200, size: 22, life: 0.7 });
    this.fx.burst(x, y, '#ffe9a6', { count: 16, speed: 260, size: 18, life: 0.4 });
    this.fx.sparks(x, y, '#ffb36b', 24, 700);
    this.fx.smoke(x, y, 10, 40 * u);
    this.fx.shake(6 + power * 10);
    this.sound.play('boom', { power: 0.6 + power * 0.4 });
  }

  // Lightning leaps from the cursor through up to four foes; with none, it strikes along the aim line.
  castStorm(x, y, target, aim) {
    const u = this.unitScale();
    const hits = [];
    let cur = target || this.pickTarget(x, y);
    const reach = Math.min(this.W, this.H) * 0.5;
    while (cur && hits.length < 4) {
      hits.push(cur);
      let next = null, nd = reach;
      for (const e of this.enemies) {
        if (e.state !== 'approach' || hits.includes(e)) continue;
        const d = dist(e.sx, e.sy, cur.sx, cur.sy);
        if (d < nd) { nd = d; next = e; }
      }
      cur = next;
    }
    const pts = [[x, y]];
    if (hits.length) hits.forEach((e) => pts.push([e.sx, e.sy]));
    else {
      const d = aim || { x: 0, y: -1 };
      pts.push([x + d.x * 260 * u, y + d.y * 260 * u]);
    }
    this.arcs.push({ pts, life: 0.35, max: 0.35, color: SPELL.storm.color });
    const dmg = [40, 32, 26, 20];
    hits.forEach((e, i) => {
      this.damage(e, dmg[i], 'storm');
      this.fx.sparks(e.sx, e.sy, '#e2d6ff', 12, 500);
      this.fx.burst(e.sx, e.sy, SPELL.storm.color, { count: 10, speed: 200, size: 16, life: 0.35 });
    });
    this.fx.flash(SPELL.storm.color, 0.12, 0.15);
    this.fx.shake(4);
    this.sound.play('storm');
  }

  openRift(x, y, r) {
    const u = this.unitScale();
    this.rifts.push({ x, y, r: Math.max(r * 1.15, 70 * u), t: 0, life: 4.5 });
    this.sound.play('rift');
    this.fx.ring(x, y, SPELL.rift.color, r * 1.6, 0.6, 8);
    this.fx.burst(x, y, SPELL.rift.color, { count: 40, speed: 380, size: 14, life: 0.6 });
  }

  castStasis() {
    this.stasisT = 6;
    this.sound.play('stasis');
    this.fx.flash(SPELL.stasis.color, 0.25, 0.5);
    this.fx.ring(this.W / 2, this.H / 2, SPELL.stasis.color, Math.max(this.W, this.H) * 0.6, 0.9, 10);
  }

  setShields(list) {
    for (const s of list) {
      if (!this.shields.find((o) => o.id === s.id)) this.fx.ring(s.x, s.y, SPELL.shield.color, s.r * 1.2, 0.4, 6);
    }
    this.shields = list;
  }

  shieldAt(x, y, pad = 0) {
    return this.shields.find((s) => dist(s.x, s.y, x, y) < s.r + pad) || null;
  }

  // ----------------------------------------------------------- combat ---

  damage(e, amount, src) {
    if (!e.alive || e.state !== 'approach') return;
    e.hp -= amount;
    e.hurt = 0.14;
    if (amount >= 5) {
      this.fx.text(e.sx + rand(-12, 12), e.sy - e.sr - 8, String(Math.round(amount)), src === 'storm' ? '#e2d6ff' : '#fff1c9', 16 + Math.min(amount, 90) * 0.12);
      this.sound.play('hit');
    }
    if (e.hp <= 0) this.kill(e, src);
  }

  kill(e, src) {
    if (!e.alive) return;
    e.alive = false;
    this.enemies = this.enemies.filter((o) => o !== e);
    const u = this.unitScale();
    this.fx.burst(e.sx, e.sy, e.color, { count: e.boss ? 90 : 26, speed: 340 * u, size: 16, life: 0.7 });
    this.fx.burst(e.sx, e.sy, '#ffffff', { count: 6, speed: 120, size: 12, life: 0.3 });
    if (src !== 'rift') this.fx.smoke(e.sx, e.sy, e.boss ? 24 : 8, e.sr * 0.6);
    this.sound.play('kill');
    if (e === this.boss) { this.boss = null; this.emit('boss', null); this.fx.shake(20); this.fx.flash('#ffffff', 0.4, 0.4); }
    if (e.dummy) {
      this.respawns.push({ t: 1.2, kind: 'rune', home: e.home });
    } else if (e.practice) {
      this.respawns.push({ t: 1.5, kind: 'hexer' });
    } else if (this.mode === 'game') {
      this.combo++;
      this.comboT = 2.6;
      this.kills++;
      const pts = Math.round(e.score * this.multiplier);
      this.score += pts;
      this.mana = Math.min(this.maxMana, this.mana + 3);
      this.fx.text(e.sx, e.sy, `+${pts}`, '#ffe08a', 20 + (e.boss ? 16 : 0));
    }
    this.emit('kill', { e, src });
  }

  hurtPlayer(amount, x, y) {
    if (this.mode !== 'game') {
      this.fx.burst(x, y, '#ff5577', { count: 10, speed: 160, size: 10, life: 0.4 });
      return;
    }
    const dmg = Math.round(amount * this.diff.dmg);
    this.hp = Math.max(0, this.hp - dmg);
    this.hurtT = 1;
    this.combo = 0;
    this.fx.shake(14);
    this.fx.flash('#ff1f4b', 0.28, 0.3);
    this.fx.text(x, y, `-${dmg}`, '#ff7a8f', 26);
    this.sound.play('hurt');
    this.emit('hurt', dmg);
    if (this.hp <= 0) this.gameOver();
  }

  gameOver() {
    this.mode = 'over';
    this.sound.play('over');
    this.emit('over', { score: this.score, wave: this.wave, kills: this.kills });
  }

  // ----------------------------------------------------------- update ---

  update(dt) {
    if (this.mode === 'menu' || this.mode === 'over') return;
    this.time += dt;
    const u = this.unitScale();
    this.stasisT = Math.max(0, this.stasisT - dt);
    this.slow += ((this.stasisT > 0 ? 0.16 : 1) - this.slow) * Math.min(1, dt * 5);
    const edt = dt * this.slow;
    if (this.mode === 'game') {
      this.mana = Math.min(this.maxMana, this.mana + this.diff.regen * dt);
      this.comboT -= dt;
      if (this.comboT <= 0) this.combo = 0;
      this.runWaves(dt);
    }
    this.hurtT = Math.max(0, this.hurtT - dt * 1.6);

    for (const r of this.respawns) r.t -= dt;
    for (const r of this.respawns.filter((o) => o.t <= 0)) {
      if (r.kind === 'rune') this.spawnRune(...r.home);
      else this.spawn('hexer', { x: 0.62 * this.W, y: 0.2 * this.H, practice: true });
    }
    this.respawns = this.respawns.filter((o) => o.t > 0);

    for (const e of [...this.enemies]) this.updateEnemy(e, dt, edt, u);
    this.updateHexes(edt, u);
    this.updateShots(dt, u);
    this.updateRifts(dt, u);
    for (const a of this.arcs) a.life -= dt;
    this.arcs = this.arcs.filter((a) => a.life > 0);
  }

  updateEnemy(e, dt, edt, u) {
    e.life += edt;
    e.hurt = Math.max(0, e.hurt - dt);
    if (e.state === 'sucked') {
      e.suckT += dt;
      const f = clamp(e.suckT / 0.7, 0, 1);
      e.ang += dt * (6 + f * 14);
      e.sx = e.rift.x + Math.cos(e.ang) * e.d0 * (1 - f);
      e.sy = e.rift.y + Math.sin(e.ang) * e.d0 * (1 - f);
      e.sr = e.sr0 * (1 - f * 0.9);
      if (f >= 1) {
        e.state = 'approach';
        this.kill(e, 'rift');
      }
      return;
    }
    // Drift toward the viewer, with knock-back from blasts.
    if (e.z > e.holdZ) e.z = Math.max(e.holdZ, e.z - e.speed * edt);
    if (e.kz) {
      e.z = Math.min(1.05, e.z + e.kz * edt);
      e.kz *= Math.max(0, 1 - 3 * edt);
      if (Math.abs(e.kz) < 0.01) e.kz = 0;
    }
    e.retarget -= edt;
    if (e.retarget <= 0) {
      e.retarget = rand(1.5, 3.5);
      e.tx = clamp(e.x + rand(-0.25, 0.25) * this.W, 0.1 * this.W, 0.9 * this.W);
      e.ty = clamp(e.y + rand(-0.15, 0.15) * this.H, 0.14 * this.H, 0.52 * this.H);
    }
    const k = Math.min(1, edt * 0.7);
    e.x += (e.tx - e.x) * k;
    e.y += (e.ty - e.y) * k;
    const wob = e.type === 'wisp' ? 22 : e.type === 'rune' ? 0 : 10;
    e.sx = e.x + Math.sin(this.time * 2.2 + e.phase) * wob * u;
    e.sy = e.y + (1 - e.z) * 0.1 * this.H + Math.cos(this.time * 1.7 + e.phase) * (e.type === 'rune' ? 8 : wob * 0.6) * u;
    e.sr = e.r * depthScale(e.z) * u;

    if (!e.holdZ && !e.dummy && e.z <= 0.02) return this.strike(e, u);

    // Casters stop at a distance and lob hexes.
    if (e.holdZ && e.z <= e.holdZ + 0.01 && (this.mode === 'game' || e.practice)) {
      e.shootT -= edt * (e.practice ? 0.8 : this.diff.fire);
      e.charging = e.shootT < 0.8;
      if (e.shootT <= 0) {
        e.shootT = e.boss ? rand(2.6, 3.4) : rand(2.6, 3.6);
        const shots = e.boss ? 3 : 1;
        for (let i = 0; i < shots; i++) this.shootHex(e, i, shots);
      }
      if (e.boss) {
        e.summonT -= edt;
        if (e.summonT <= 0 && this.enemies.length < 14) {
          e.summonT = 7;
          for (let i = 0; i < 2; i++) this.spawn('wisp', { x: e.x + rand(-120, 120) * u, y: e.y + rand(-40, 60) * u, z: e.z + 0.05 });
        }
      }
    }
  }

  strike(e, u) {
    const sh = this.shieldAt(e.sx, e.sy, e.sr * 0.5);
    if (sh) {
      e.z = 0.4;
      e.kz = 0.25;
      this.fx.sparks(e.sx, e.sy, SPELL.shield.color, 22, 600 * u);
      this.fx.ring(sh.x, sh.y, SPELL.shield.color, sh.r * 1.15, 0.3, 8);
      this.sound.play('block');
      this.blocks++;
      this.emit('block');
      this.damage(e, 30, 'shield');
      return;
    }
    this.fx.burst(e.sx, e.sy, e.color, { count: 30, speed: 400, size: 18, life: 0.5 });
    this.fx.smoke(e.sx, e.sy, 10, e.sr * 0.5);
    e.alive = false;
    this.enemies = this.enemies.filter((o) => o !== e);
    this.hurtPlayer(e.dmg, e.sx, e.sy);
  }

  shootHex(e, i, n) {
    const spread = n > 1 ? (i - (n - 1) / 2) * 0.22 : 0;
    this.hexes.push({
      from: e, x0: e.sx, y0: e.sy, z0: e.z, x: e.sx, y: e.sy, z: e.z,
      tx: this.W * clamp(0.5 + spread + rand(-0.22, 0.22), 0.12, 0.88),
      ty: this.H * (0.42 + rand(-0.12, 0.2)),
      t: 0, dur: e.practice ? 3.2 : 2.3, harmless: e.practice,
    });
    this.sound.play('shoot');
  }

  updateHexes(edt, u) {
    for (const h of this.hexes) {
      h.t += edt / h.dur;
      const f = h.t * h.t;
      h.x = lerp(h.x0, h.tx, f);
      h.y = lerp(h.y0, h.ty, f) - Math.sin(Math.PI * h.t) * 40 * u;
      h.z = lerp(h.z0, 0, f);
      if (h.t >= 1) {
        h.done = true;
        const sh = this.shieldAt(h.tx, h.ty, 24 * u);
        if (sh) {
          this.blocks++;
          this.emit('block');
          this.sound.play('block');
          this.fx.sparks(h.tx, h.ty, SPELL.shield.color, 18, 600 * u);
          this.fx.ring(h.tx, h.ty, '#fff0b8', 60 * u, 0.3, 5);
          if (h.from.alive) {
            this.shots.push({ kind: 'reflect', x: h.tx, y: h.ty, x0: h.tx, y0: h.ty, target: h.from, t: 0, dur: 0.45, dmg: 45, color: SPELL.shield.color, tx: h.from.sx, ty: h.from.sy, tz: h.from.z, bend: rand(-60, 60) * u });
          }
        } else if (h.harmless) {
          this.fx.burst(h.tx, h.ty, '#ff3d7f', { count: 10, speed: 150, size: 10, life: 0.4 });
          this.fx.text(h.tx, h.ty - 30, 'Missed: raise your palm under the mark', '#ffb0c8', 16);
        } else {
          this.fx.burst(h.tx, h.ty, '#ff3d7f', { count: 20, speed: 300, size: 16, life: 0.5 });
          this.hurtPlayer(h.from.dmg || 12, h.tx, h.ty);
        }
      }
    }
    this.hexes = this.hexes.filter((h) => !h.done);
  }

  updateShots(dt, u) {
    for (const s of this.shots) {
      if (s.target && s.target.alive && s.target.state === 'approach') {
        s.tx = s.target.sx; s.ty = s.target.sy; s.tz = s.target.z;
      } else if (s.target) {
        s.target = null;
      }
      s.t += dt / s.dur;
      const f = easeOutCubic(clamp(s.t, 0, 1));
      const px = s.x, py = s.y;
      const nx = -(s.ty - s.y0), ny = s.tx - s.x0;
      const nl = Math.hypot(nx, ny) || 1;
      const arc = Math.sin(Math.PI * f) * s.bend;
      s.x = lerp(s.x0, s.tx, f) + (nx / nl) * arc;
      s.y = lerp(s.y0, s.ty, f) + (ny / nl) * arc;
      s.z = lerp(0, s.tz, f);
      s.vx = (s.x - px) / dt; s.vy = (s.y - py) / dt;
      if (s.kind === 'fire' && Math.random() < 0.9) {
        this.fx.add({ x: s.x, y: s.y, vx: rand(-40, 40), vy: rand(-40, 40), size: rand(10, 20) * depthScale(s.z) * u, life: 0.35, color: Math.random() < 0.5 ? '#ff7a2e' : '#ffc46b' });
      } else if (Math.random() < 0.6) {
        this.fx.add({ x: s.x, y: s.y, size: rand(4, 8) * depthScale(s.z) * u, life: 0.25, color: s.color });
      }
      if (s.t >= 1) {
        s.done = true;
        if (s.kind === 'fire') this.explode(s.tx, s.ty, s.tz, s.power);
        else if (s.target) {
          this.damage(s.target, s.dmg, s.kind);
          this.fx.sparks(s.tx, s.ty, s.color, 8, 380 * u);
        }
      }
    }
    this.shots = this.shots.filter((s) => !s.done);
  }

  updateRifts(dt, u) {
    for (const r of this.rifts) {
      r.t += dt;
      const open = r.t > 0.2 && r.t < r.life - 0.3;
      if (open) {
        for (const e of this.enemies) {
          if (e.state !== 'approach') continue;
          const d = dist(e.sx, e.sy, r.x, r.y);
          if (d > r.r) continue;
          if (e.boss) { this.damage(e, 75 * dt, 'rift'); e.hurt = 0.05; continue; }
          e.state = 'sucked';
          e.suckT = 0;
          e.rift = r;
          e.d0 = d;
          e.sr0 = e.sr;
          e.ang = Math.atan2(e.sy - r.y, e.sx - r.x);
          this.sound.play('swallow');
        }
        for (const h of this.hexes) {
          if (!h.done && dist(h.x, h.y, r.x, r.y) < r.r) {
            h.done = true;
            this.fx.sparks(h.x, h.y, SPELL.rift.color, 10, 300);
          }
        }
      }
      if (Math.random() < 0.8) {
        const a = rand(TAU), rr = r.r * rand(1, 1.5);
        this.fx.add({ x: r.x + Math.cos(a) * rr, y: r.y + Math.sin(a) * rr, vx: -Math.cos(a) * rr * 1.8 - Math.sin(a) * 120, vy: -Math.sin(a) * rr * 1.8 + Math.cos(a) * 120, drag: 0.5, size: rand(5, 10), life: 0.45, color: Math.random() < 0.5 ? SPELL.rift.color : '#ffc2f2' });
      }
    }
    this.hexes = this.hexes.filter((h) => !h.done);
    this.rifts = this.rifts.filter((r) => r.t < r.life);
  }

  // ------------------------------------------------------------- draw ---

  draw(ctx, now) {
    const u = this.unitScale();
    const W = this.W, H = this.H;

    if (this.slow < 0.98) {
      const k = (1 - this.slow) / 0.84;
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
        ctx.beginPath(); ctx.moveTo(W / 2, H * 0.48); ctx.lineTo(W / 2 + Math.cos(a) * R * len, H * 0.48 + Math.sin(a) * R * len); ctx.stroke();
      }
      ctx.restore();
    }

    for (const r of this.rifts) this.drawRift(ctx, r, now);
    this.fx.drawUnder(ctx);

    const sorted = [...this.enemies].sort((a, b) => b.z - a.z);
    for (const e of sorted) this.drawEnemy(ctx, e, now, u);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const h of this.hexes) {
      const tr = 34 * u * (1 + (1 - h.t) * 1.4);
      ctx.strokeStyle = rgba('#ff3d7f', 0.25 + h.t * 0.65);
      ctx.lineWidth = 2 + h.t * 3;
      ctx.setLineDash([8, 8]);
      ctx.lineDashOffset = -now * 40;
      ctx.beginPath(); ctx.arc(h.tx, h.ty, tr, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      const r = 16 * u * depthScale(h.z);
      glow(ctx, h.x, h.y, r * 3.2, '#ff2e6e', 0.8);
      glow(ctx, h.x, h.y, r * 1.2, '#ffd0e0', 0.9);
    }
    for (const s of this.shots) {
      const sc = depthScale(s.z) * u;
      if (s.kind === 'fire') {
        const r = (26 + s.power * 26) * sc;
        glow(ctx, s.x, s.y, r * 2.4, SPELL.burst.color, 0.9);
        glow(ctx, s.x, s.y, r, '#fff0c0', 1);
      } else {
        const r = (s.kind === 'reflect' ? 22 : 15) * sc;
        ctx.strokeStyle = rgba(s.color, 0.7);
        ctx.lineWidth = r * 0.7;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - (s.vx || 0) * 0.03, s.y - (s.vy || 0) * 0.03); ctx.stroke();
        glow(ctx, s.x, s.y, r * 2.4, s.color, 0.9);
        glow(ctx, s.x, s.y, r * 0.9, '#ffffff', 0.9);
      }
    }
    for (const a of this.arcs) {
      const alpha = a.life / a.max;
      for (let i = 0; i < a.pts.length - 1; i++) {
        const [x1, y1] = a.pts[i], [x2, y2] = a.pts[i + 1];
        strokePath(ctx, boltPath(x1, y1, x2, y2, 0.18, 6), a.color, 3.2 * u, alpha);
        if (Math.random() < 0.5) strokePath(ctx, boltPath(x1, y1, x2, y2, 0.3, 4), a.color, 1.4 * u, alpha * 0.7);
      }
    }
    for (const s of this.shields) {
      const age = clamp((s.age || 0) * 4, 0, 1);
      glow(ctx, s.x, s.y, s.r * 1.25, SPELL.shield.color, 0.22);
      drawSigil(ctx, sigil(SPELL.shield.color, 'ward', 384, 11), s.x, s.y, s.r * (0.8 + 0.2 * age), now * 1.2, 0.95);
    }
    ctx.restore();

    // Damage and low-health vignettes (not behind the game-over card)
    const low = this.mode === 'game' && this.hp < this.maxHp * 0.3 ? 0.35 + Math.sin(now * 5) * 0.15 : 0;
    const v = this.mode === 'over' ? 0 : Math.max(this.hurtT * 0.8, low);
    if (v > 0.01) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(255,0,40,0)');
      g.addColorStop(1, `rgba(200,0,40,${v})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  drawRift(ctx, r, now) {
    const open = clamp(r.t / 0.35, 0, 1);
    const close = clamp((r.life - r.t) / 0.35, 0, 1);
    const k = easeOutCubic(Math.min(open, close));
    const R = r.r * k;
    if (R < 2) return;
    const g = ctx.createRadialGradient(r.x, r.y, 0, r.x, r.y, R);
    g.addColorStop(0, 'rgba(0,0,0,0.95)');
    g.addColorStop(0.6, 'rgba(20,0,30,0.85)');
    g.addColorStop(0.92, 'rgba(120,10,110,0.5)');
    g.addColorStop(1, 'rgba(255,79,216,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(r.x, r.y, R, 0, TAU); ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawSigil(ctx, sigil(SPELL.rift.color, 'rift', 384, 5), r.x, r.y, R * 1.08, now * 2.6, 0.95);
    ctx.strokeStyle = rgba('#ffd6f6', 0.7);
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(r.x, r.y, R * (0.35 + i * 0.2), now * (3 + i) + i, now * (3 + i) + i + 1.6);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawEnemy(ctx, e, now, u) {
    const x = e.sx, y = e.sy, r = e.sr;
    if (r < 1) return;
    const fade = clamp(e.life * 2.5, 0, 1) * (e.dummy ? 1 : 0.72 + 0.28 * (1 - e.z));
    ctx.save();
    ctx.globalAlpha = fade;
    const t = now + e.phase;
    switch (e.type) {
      case 'wisp': drawWisp(ctx, x, y, r, t, fade); break;
      case 'wraith': drawWraith(ctx, x, y, r, t, fade); break;
      case 'hexer': drawHexer(ctx, x, y, r, t, fade, e.charging); break;
      case 'colossus': drawColossus(ctx, x, y, r, t, fade, e.charging); break;
      case 'rune': drawRune(ctx, x, y, r, t, fade); break;
      default: break;
    }
    ctx.restore();
    if (e.hurt > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      glow(ctx, x, y, r * 1.5, '#ffffff', e.hurt * 5);
      ctx.restore();
    }
    // Close and closing in: a warning ring.
    if (!e.holdZ && !e.dummy && e.z < 0.3 && e.state === 'approach') {
      const k = 1 - e.z / 0.3;
      ctx.strokeStyle = rgba('#ff3355', 0.3 + k * 0.6 * (0.6 + Math.sin(now * 18) * 0.4));
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, y, r * 1.35, 0, TAU); ctx.stroke();
    }
    if (!e.boss && e.hp < e.max && e.state === 'approach') {
      const w = Math.max(30, r * 1.5), h = Math.max(3, 4 * u);
      ctx.fillStyle = 'rgba(8,4,20,0.7)';
      ctx.fillRect(x - w / 2, y - r - 14 * u, w, h);
      ctx.fillStyle = e.dummy ? '#8fe3ff' : '#ff5a8a';
      ctx.fillRect(x - w / 2, y - r - 14 * u, w * clamp(e.hp / e.max, 0, 1), h);
    }
  }
}

// ------------------------------------------------------ foe portraits ---

function eyes(ctx, x, y, r, color, gap = 0.32, size = 0.3) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, x - r * gap, y, r * size * 1.4, color, 0.95);
  glow(ctx, x + r * gap, y, r * size * 1.4, color, 0.95);
  glow(ctx, x - r * gap, y, r * size * 0.45, '#ffffff', 1);
  glow(ctx, x + r * gap, y, r * size * 0.45, '#ffffff', 1);
  ctx.restore();
}

function drawWisp(ctx, x, y, r, t, a) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, x, y, r * 2.8, '#6a22ff', 0.5 * a);
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const ox = (i - 1.5) * r * 0.38;
    ctx.beginPath();
    ctx.moveTo(x + ox, y + r * 0.3);
    for (let k = 1; k <= 6; k++) {
      ctx.lineTo(x + ox + Math.sin(t * 4 + k * 0.9 + i) * r * 0.25 * (k / 6) * 2, y + r * 0.3 + k * r * 0.28);
    }
    ctx.strokeStyle = rgba('#b07cff', 0.45 * a);
    ctx.lineWidth = r * 0.2;
    ctx.stroke();
  }
  ctx.restore();
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#4b1d8c');
  g.addColorStop(0.55, '#170632');
  g.addColorStop(1, '#05010d');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = rgba('#c49bff', 0.8);
  ctx.lineWidth = Math.max(1.5, r * 0.06);
  ctx.stroke();
  eyes(ctx, x, y - r * 0.05, r, '#ff8af0');
}

function drawWraith(ctx, x, y, r, t, a) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, x, y, r * 2.6, '#9a1cff', 0.45 * a);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.05);
  ctx.bezierCurveTo(x + r * 0.7, y - r * 1.05, x + r * 0.8, y - r * 0.3, x + r * 0.78, y + r * 0.1);
  ctx.quadraticCurveTo(x + r * 1.05, y + r * 0.7, x + r * 0.95, y + r * 1.15);
  const teeth = 6;
  for (let i = teeth; i >= 0; i--) {
    const px = x - r * 0.95 + (i / teeth) * r * 1.9;
    const py = y + r * (i % 2 ? 1.0 : 1.25) + Math.sin(t * 5 + i) * r * 0.1;
    ctx.lineTo(px, py);
  }
  ctx.quadraticCurveTo(x - r * 1.05, y + r * 0.7, x - r * 0.78, y + r * 0.1);
  ctx.bezierCurveTo(x - r * 0.8, y - r * 0.3, x - r * 0.7, y - r * 1.05, x, y - r * 1.05);
  const g = ctx.createLinearGradient(x, y - r, x, y + r * 1.2);
  g.addColorStop(0, '#2a0c52');
  g.addColorStop(1, '#06020e');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba('#d98cff', 0.75);
  ctx.lineWidth = Math.max(1.5, r * 0.05);
  ctx.stroke();
  ctx.fillStyle = '#000000';
  ctx.beginPath(); ctx.ellipse(x, y - r * 0.42, r * 0.44, r * 0.5, 0, 0, TAU); ctx.fill();
  eyes(ctx, x, y - r * 0.42, r, '#ff4fa8', 0.2, 0.2);
}

function drawHexer(ctx, x, y, r, t, a, charging) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, x, y, r * (charging ? 3.4 : 2.4), '#ff1f5a', (charging ? 0.7 : 0.4) * a);
  for (let i = 0; i < 3; i++) {
    const ang = t * 1.8 + (i / 3) * TAU;
    const px = x + Math.cos(ang) * r * 1.35, py = y + Math.sin(ang) * r * 0.55;
    glow(ctx, px, py, r * 0.35, '#ff5a8a', 0.8);
  }
  ctx.restore();
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(t * 1.3) * 0.15);
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.1); ctx.lineTo(r * 0.75, 0); ctx.lineTo(0, r * 1.1); ctx.lineTo(-r * 0.75, 0); ctx.closePath();
  const g = ctx.createLinearGradient(0, -r, 0, r);
  g.addColorStop(0, '#3d0a22');
  g.addColorStop(1, '#0a0208');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba('#ff6f9a', 0.85);
  ctx.lineWidth = Math.max(1.5, r * 0.06);
  ctx.stroke();
  ctx.fillStyle = '#000';
  ctx.beginPath(); ctx.ellipse(0, 0, r * 0.42, r * 0.22, 0, 0, TAU); ctx.fill();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, 0, 0, r * (charging ? 0.7 : 0.4), '#ff2e6e', 1);
  glow(ctx, 0, 0, r * 0.15, '#ffffff', 1);
  ctx.restore();
}

function drawColossus(ctx, x, y, r, t, a, charging) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, x, y, r * 2.6, '#ff1a3c', 0.45 * a);
  drawSigil(ctx, sigil('#ff3355', 'seal', 384, 19), x, y, r * 1.6, -t * 0.3, 0.5 * a);
  ctx.restore();
  ctx.lineCap = 'round';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x + s * r * 0.45, y - r * 0.7);
    ctx.bezierCurveTo(x + s * r * 0.9, y - r * 1.25, x + s * r * 1.25, y - r * 1.0, x + s * r * 1.15, y - r * 1.55);
    ctx.strokeStyle = '#1a0408';
    ctx.lineWidth = r * 0.22;
    ctx.stroke();
    ctx.strokeStyle = rgba('#ff5a6e', 0.7);
    ctx.lineWidth = Math.max(1.5, r * 0.03);
    ctx.stroke();
  }
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, '#4a0c1c');
  g.addColorStop(0.6, '#1a0309');
  g.addColorStop(1, '#070103');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = rgba('#ff6f7f', 0.8);
  ctx.lineWidth = Math.max(2, r * 0.03);
  ctx.stroke();
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, x, y - r * 0.05, r * (charging ? 1.0 : 0.75), '#ff6a2a', 0.9);
  ctx.restore();
  ctx.fillStyle = '#ffcf9a';
  ctx.beginPath(); ctx.ellipse(x, y - r * 0.05, r * 0.42, r * 0.24, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#120205';
  const look = Math.sin(t * 0.8) * r * 0.12;
  ctx.beginPath(); ctx.ellipse(x + look, y - r * 0.05, r * 0.07, r * 0.21, 0, 0, TAU); ctx.fill();
}

function drawRune(ctx, x, y, r, t, a) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, x, y, r * 2.3, '#3aa8ff', 0.45 * a);
  ctx.restore();
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(t * 0.9) * 0.12);
  const pts = [[0, -1.15], [0.58, -0.45], [0.58, 0.45], [0, 1.15], [-0.58, 0.45], [-0.58, -0.45]];
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(px * r, py * r) : ctx.moveTo(px * r, py * r)));
  ctx.closePath();
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, 'rgba(190,240,255,0.95)');
  g.addColorStop(0.5, 'rgba(60,140,220,0.85)');
  g.addColorStop(1, 'rgba(14,30,80,0.95)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(220,248,255,0.9)';
  ctx.lineWidth = Math.max(1.2, r * 0.05);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.6); ctx.lineTo(0, r * 0.6);
  ctx.moveTo(-r * 0.3, -r * 0.2); ctx.lineTo(r * 0.3, r * 0.15);
  ctx.moveTo(-r * 0.3, r * 0.3); ctx.lineTo(0, r * 0.05);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();
  ctx.restore();
}

