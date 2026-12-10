// The battlefield: foes drifting in from the dark, their hexes, your spells,
// waves, score, and the practice ground used by the spellbook.
//
// Foes live at a screen position (x, y) and a depth z: 1 is far away,
// 0 is right in your face. Spells are aimed on screen, like pointing at
// something you can see.

import { TAU, clamp, lerp, rand, dist, easeOutCubic } from './util.js';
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
}

