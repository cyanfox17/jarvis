// Everything the simulation does, made visible: aircraft, drones, missiles, flares and pallets
// are drawn here, and every event becomes sparks, smoke, spray or a shove to the camera.
import { THREE, V3, Q4, clamp, lerp, damp, smooth, rand, DEG } from '../core/math.js';
import { U } from '../gfx/air.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';
import { makeShrike } from '../craft/models.js';
import { makeCanopy } from '../actors/gear.js';
import { Cockpit } from '../craft/cockpit.js';
import { CRANES } from '../world/harbour.js';
import { STRIPS } from '../world/layout.js';

const BAY = [new V3(0, 1.7, -3), new V3(0, 1.7, 2.6)];
const SEA = [0.95, 0.98, 1], GREY = [0.62, 0.62, 0.6], SOOT = [0.07, 0.066, 0.062];

export class Show {
  constructor({ stage, air, clouds, terrain, world, game, rig, fx, hero, crew }) {
    Object.assign(this, { stage, air, clouds, terrain, world, game, rig, fx, hero, crew });
    const scene = stage.scene;
    this.fade = { v: 1, want: 0, rate: 1.4 };
    this.mist = 0;
    this.power = 1e6;
    this.powerWant = 1e6;
    this.t = 0;
    this.cockpits = {};
    this.trail = 0;
    // Drones
    this.shrikes = Array.from({ length: 3 }, () => {
      const s = makeShrike();
      s.group.visible = false;
      s.group.traverse((o) => (o.castShadow = false));
      scene.add(s.group);
      return s;
    });
    // Missiles
    const mb = new Build();
    mb.use(0xc9cbc8, S.fresh).tube([0, 0, 0.9], [0, 0, -0.75], 0.075, 0.075, 10).tube([0, 0, -0.75], [0, 0, -1.05], 0.075, 0.01, 10);
    mb.use(0x2a2d2f, S.fresh);
    for (const a of [0, 1.571]) mb.push(0, 0, 0.7, 0, 0, a).box(0, 0, 0, 0.5, 0.01, 0.3).pop();
    const mg = mb.geometry(), mm = surfaceMaterial();
    this.darts = Array.from({ length: 4 }, () => {
      const m = new THREE.Mesh(mg, mm);
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      return m;
    });
    // Parachutes for the pallets
    this.drops = Array.from({ length: 3 }, () => {
      const g = new THREE.Group(), canopy = makeCanopy({ guard: true, main: '#e9e6dc', trim: '#d8522a', stripe: '#d8522a' });
      g.visible = false;
      scene.add(g, canopy);
      return { g, canopy, load: null, q: null };
    });
    // The Heron's hold has its own lights. They exist from the start so nothing recompiles.
    this.bayLights = stage.tier.low ? [] : BAY.map(() => {
      const l = new THREE.PointLight(0xffb36b, 0, 14, 1.6);
      scene.add(l);
      return l;
    });
    this.listen();
  }

  /** Night falls or the sun comes up. */
  mood(name) {
    this.air.setMood(name);
  }

  listen() {
    const w = this.world, fx = this.fx, rig = this.rig, on = (t, f) => w.on(t, f);
    const near = (p, r) => clamp(1 - p.distanceTo(this.stage.camera.position) / r);
    on('land', ({ player: p, speed, metal }) => {
      if (speed > 6 && !p.base) fx.dust(_a.copy(p.pos).setY(p.pos.y - 0.85), clamp(speed / 12, 0.4, 1.4), metal ? GREY : [0.5, 0.45, 0.38]);
      rig.shake(clamp((speed - 6) * 0.03, 0, 0.6));
    });
    on('splash', ({ at, speed = 8 }) => {
      fx.spray(_a.copy(at).setY(0.1), clamp(speed / 16, 0.4, 2.6));
      rig.shake(near(at, 30) * 0.3);
    });
    on('bite', ({ at, soft, craft }) => {
      if (!soft) fx.sparks(at, 12, null, 5, craft ? craft.vel : null);
      if (craft) rig.shake(0.35);
    });
    on('snap', (p) => fx.sparks(p.pos, 8, null, 6));
    on('thump', ({ speed }) => rig.shake(clamp(speed * 0.03, 0.1, 0.5)));
    on('hit', ({ at, n }) => {
      fx.flash(at, 0.28, [2.4, 2, 1.6], 0.06);
      rig.shake(n === 3 || n === 2 ? 0.34 : 0.2);
      this.game.slowT <= 0 && this.game.slow(0.25, n >= 2 ? 0.12 : 0.05);
    });
    on('block', ({ at }) => {
      fx.sparks(at, 4, null, 2.4, this.game.player.base?.vel);
      rig.shake(0.14);
    });
    on('hurt', ({ amount }) => {
      this.hurt = clamp((this.hurt || 0) + 0.25 + amount * 0.012, 0, 1);
      rig.shake(clamp(amount * 0.02, 0.15, 0.7));
    });
    on('shot', ({ from, to, hit, guard }) => {
      fx.flash(from, 0.42, [16, 9, 3.4], 0.045);
      fx.tracer(from, to);
      if (hit !== 'player') fx.sparks(to, 6, null, 5, guard.base ? guard.base.vel : null);
      fx.smoke(from, guard.base ? guard.base.vel : null, { size: 0.08, grow: 0.5, life: 0.5, alpha: 0.2 });
    });
    on('explode', ({ at, size = 1, vel, big }) => {
      fx.explosion(at, big ? clamp(size, 1.4, 3) : size, vel);
      rig.shake(near(at, 420) * 0.9);
      const g = w.ground(at.x, at.z);
      if (g < 0.3 && at.y < 14) fx.spray(_a.copy(at).setY(0.2), big ? 5 : 1.6);
    });
    on('shaken', () => rig.shake(0.95));
    on('touch', ({ craft, sink, speed }) => {
      const g = craft.flight.spec.gear;
      for (const i of [1, 2]) {
        craft.toWorld(_a.fromArray(g[i]), _a);
        for (let k = 0; k < 4; k++) fx.smoke(_a, _b.copy(craft.vel).multiplyScalar(0.25).add(_c.set(rand(-1, 1), rand(0.5, 1.6), rand(-1, 1))), { size: 0.5, grow: 2.6, life: rand(0.8, 1.5), alpha: clamp(speed / 90, 0.15, 0.5), color: [0.75, 0.75, 0.74] });
      }
      rig.shake(clamp(0.12 + sink * 0.13, 0, 0.8));
    });
    on('dust', ({ at }) => fx.dust(at, 1.8));
    on('launch', ({ from }) => fx.flash(from.pos, 2.4, [16, 9, 4], 0.12));
    on('flares', ({ craft }) => fx.flash(craft.toWorld(_a.set(0, -2, 6), _a), 3, [18, 8, 2.4], 0.12));
    on('beaten', () => {
      rig.shake(0.3);
      this.game.slow(0.28, 0.55);
    });
    on('dark', () => this.mood('night'));
    on('power', () => (this.powerWant = 3400));
    on('board', ({ craft }) => this.board(craft));
    on('leave', () => this.unboard());
    on('begin', (e) => this.begin(e));
  }

  /** A mission starts or restarts: set sky, clouds and lights to match. */
  begin({ mission }) {
    const mood = this.game.dark ? 'night' : mission.options?.mood || mission.mood;
    if (this.air.moodName !== mood) this.mood(mood);
    const key = JSON.stringify(mission.clouds);
    if (key !== this.cloudKey) {
      this.cloudKey = key;
      this.clouds.generate(this.terrain, mission.clouds);
    }
    const h = this.world.hospital;
    U.uPower.value.set(h.x, h.z, 0, mission.id === 'lanterns' ? 2700 : 0);
    this.power = this.powerWant = mission.id === 'lanterns' ? 0 : 1e6;
    this.fx.clear();
    this.hurt = 0;
    this.trail = 0;
    this.unboard();
    if (this.game.player.state === 'seat') this.board(this.game.player.base);
    for (const d of this.drops) d.load = null;
    this.clouds.frame = 0;
  }
  board(craft) {
    this.unboard();
    const c = (this.cockpits[craft.kind] ||= new Cockpit(craft));
    if (c.craft !== craft) {
      c.craft = craft;
      craft.model.group.add(c.group);
    }
    this.cockpit = c;
  }
  unboard() {
    if (this.cockpit) {
      this.cockpit.group.visible = false;
      this.cockpit.craft.model.frames.visible = true;
    }
    this.cockpit = null;
  }

  /** Fades: to 1 is black. */
  fadeTo(v, secs = 0.7) {
    this.fade.want = v;
    this.fade.rate = 1 / Math.max(0.01, secs);
  }

  /** dt is simulated time, real is wall-clock time. */
  update(dt, real) {
    const { game: G, world: w, fx, stage, air, rig } = this, p = G.player, cam = stage.camera, camP = cam.position;
    this.t += dt;
    const sunCol = air.sunColor;

    for (const c of w.crafts) c.draw();
    this.exhaust(dt);
    this.drawThreats(dt);
    this.drawDrops(dt);
    this.hero.update(dt, cam, p.state !== 'seat' && !p.dead && camP.distanceTo(p.pos) > 1.05);
    this.crew.update(dt);

    // Cockpit
    const seat = p.state === 'seat' && !p.dead ? p.base : null;
    if (this.cockpit) {
      const inside = !!seat && rig.cockpit && !rig.cine, m0 = this.cockpit.craft.model;
      this.cockpit.group.visible = inside;
      if (m0.frames) m0.frames.visible = !inside;
      if (inside) {
        const m = G.goalMark, at = m && (typeof m.at === 'function' ? m.at() : m.at);
        this.cockpit.bearing = at ? Math.atan2(at.x - seat.pos.x, -(at.z - seat.pos.z)) : null;
        this.cockpit.update(dt, G.alerts, U.uDark.value);
      }
    }

    // Hold lights follow the nearest Heron
    if (this.bayLights.length) {
      let h = null, best = 160;
      for (const c of w.crafts) if (c.kind === 'heron' && !c.gone && c.model.group.visible) {
        const d = c.pos.distanceTo(camP);
        if (d < best) (best = d), (h = c);
      }
      this.bayLights.forEach((l, i) => {
        l.intensity = h ? 26 * smooth(160, 70, best) : 0;
        if (h) h.toWorld(BAY[i], l.position);
      });
    }

    fx.cam = camP;
    fx.update(dt, sunCol, w.wind);

    // Cloud: the view closes in
    const inCloud = this.clouds.inside(camP);
    this.mist = damp(this.mist, inCloud, 2.6, real);
    // It thickens and thins as you go through, and tatters of it rush past
    const s = camP.x * 0.011 + camP.z * 0.0127 + camP.y * 0.02, lumps = Math.sin(s) * 0.5 + Math.sin(s * 2.7 + 1.3) * 0.3 + Math.sin(s * 5.9) * 0.2;
    U.uMist.value = this.mist < 0.01 ? 0 : 0.028 * this.mist * this.mist * (1 + lumps * (rig.reduced ? 0.15 : 0.62));
    const going = seat ? seat.vel : p.vel;
    if (this.mist > 0.3 && !rig.reduced && going.lengthSq() > 400 && (this.wisp = (this.wisp || 0) + dt) > (stage.tier.low ? 0.13 : 0.07)) {
      this.wisp = 0;
      _b.set(-going.z, 0, going.x).normalize();
      const wide = seat ? seat.model.size : 8, shade = rand(0.9, 1.35) * (1 + U.uDark.value * 1.4);
      _a.copy(camP).addScaledVector(going, rand(0.7, 1.2)).addScaledVector(_b, rand(-wide, wide) * 1.2);
      _a.y += rand(-0.5, 0.4) * wide;
      fx.smoke(_a, null, { size: wide * rand(0.2, 0.42), grow: wide * 0.14, life: 2, alpha: 0.95 * this.mist, color: [shade, shade, shade], spin: 0.2, soft: true });
    }
    // Electricity spreading through the town
    if (this.power !== this.powerWant) {
      this.power = this.powerWant > this.power ? Math.min(this.powerWant, this.power + real * 520) : this.powerWant;
    }
    U.uPower.value.z = this.power;

    // Film
    const f = stage.fx, speed = p.state === 'seat' ? p.base.speed * 0.45 : p.base ? 0 : p.vel.length();
    f.speed = rig.reduced || rig.cine ? 0 : damp(f.speed, smooth(24, 62, speed) * (p.state === 'seat' ? 0.3 : 0.7), 4, real);
    this.hurt = Math.max(0, (this.hurt || 0) - real * 0.9);
    f.hurt = clamp(this.hurt + (p.health < 35 && p.health > 0 ? (0.35 - p.health / 100) * 1.4 : 0));
    f.grey = damp(f.grey, p.health <= 0 ? 0.8 : 0, 2, real);
    const d = this.fade;
    d.v = d.want > d.v ? Math.min(d.want, d.v + real * d.rate) : Math.max(d.want, d.v - real * d.rate);
    f.fade = d.v * d.v * (3 - 2 * d.v);

    // Light and shadow follow the subject
    const size = seat ? seat.model.size : 0;
    cam.getWorldDirection(_a);
    if (seat) air.follow(_b.copy(seat.pos), size * 1.15, 210);
    else air.follow(_b.copy(p.pos).addScaledVector(_a, 13), 26, 210);
    air.update(dt);
    this.clouds.update(cam, sunCol);
    this.terrain.update(cam);
    w.updateSites?.(camP);
    w.updateLife?.(this.t, camP, sunCol, this.terrain.waveAmp?.value ?? 1);
  }

  exhaust(dt) {
    const { fx, world: w } = this, camP = this.stage.camera.position;
    this.trail += dt;
    const tick = this.trail > 0.05;
    if (tick) this.trail = 0;
    if (!tick) return;
    for (const c of w.crafts) {
      if (c.gone || !c.model.group.visible) continue;
      const f = c.flight, d = c.pos.distanceTo(camP);
      if (d > 700) continue;
      const wing = c.kind === 'pelican' ? [1.15, -0.9] : c.kind === 'heron' ? [1.9, -1.4] : [1.3, -1];
      f.spec.engines.forEach((x, i) => {
        const dead = !f.engineOk[i];
        if (dead && c.damage > 0.05) {
          c.toWorld(_a.set(x, wing[0], wing[1] + 2), _a);
          fx.smoke(_a, _b.copy(c.vel).multiplyScalar(0.8), { size: 0.7, grow: 5, life: 1.6, alpha: 0.6, color: SOOT, heat: Math.random() < 0.3 ? 0.8 : 0, rise: 1 });
        } else if (!dead && c.idle && f.spool[i] > 0.02 && Math.random() < 0.25) {
          c.toWorld(_a.set(x, wing[0], wing[1] + 1.5), _a);
          fx.smoke(_a, _b.set(0, 0.4, 0).addScaledVector(c.dirToWorld(_c.set(0, 0, 1), _c), 5), { size: 0.35, grow: 2.2, life: 1, alpha: 0.12, color: [0.4, 0.4, 0.42], rise: 0.8 });
        }
      });
      // Wheels on gravel and wet tarmac
      const on = c.mode === 'fly' ? f.onGround : c.mode === 'ai' && c.pos.y + f.spec.gear[1][1] < w.ground(c.pos.x, c.pos.z) + 0.3;
      if (on && f.speed > 9) {
        const s = this.game.nearStrip(c.pos), loose = !s || s.gravel || s === STRIPS.kittiwake || s === STRIPS.ansa;
        for (const i of [1, 2]) {
          c.toWorld(_a.fromArray(f.spec.gear[i]), _a);
          fx.smoke(_a, _b.copy(c.vel).multiplyScalar(0.35).add(_c.set(rand(-1, 1), rand(0.6, 2), rand(-1, 1))), { size: 0.4, grow: loose ? 4 : 2, life: rand(0.8, 1.7), alpha: loose ? 0.34 : 0.12, color: loose ? [0.56, 0.5, 0.42] : [0.8, 0.82, 0.85] });
        }
      }
      // Spray torn off the water by anything flying this low
      const g = w.ground(c.pos.x, c.pos.z);
      if (g < 0.2 && c.pos.y < 24 && f.speed > 30) {
        _a.copy(c.pos).setY(0.4).addScaledVector(c.vel, -0.25);
        _a.x += rand(-4, 4);
        _a.z += rand(-4, 4);
        fx.smoke(_a, _b.set(rand(-2, 2), rand(2, 5) * smooth(24, 6, c.pos.y), rand(-2, 2)).addScaledVector(c.vel, 0.15), { size: 1, grow: 4, life: 1.2, alpha: 0.3, color: SEA, rise: -4 });
      }
      // Vapour off the wing tips in a hard turn
      if (c.mode === 'fly' && f.load > 1.7) for (const s of [-1, 1]) {
        c.toWorld(_a.set((s * f.spec.b) / 2, wing[0], wing[1] + 1), _a);
        fx.smoke(_a, _b.copy(c.vel).multiplyScalar(0.15), { size: 0.18, grow: 0.7, life: 0.7, alpha: clamp((f.load - 1.6) * 0.3, 0, 0.35), color: SEA });
      }
    }
    // A swimmer leaves ripples
    const p = this.game.player;
    if (p.state === 'swim') fx.smoke(_a.copy(p.pos).setY(0.15), _b.set(rand(-1, 1), 0.6, rand(-1, 1)), { size: 0.3, grow: 1, life: 0.7, alpha: 0.35, color: SEA, rise: -2 });
  }

  drawThreats(dt) {
    const { game: G, fx } = this, camP = this.stage.camera.position;
    this.shrikes.forEach((s, i) => {
      const d = G.drones[i];
      s.group.visible = !!d;
      if (!d) return;
      s.group.position.copy(d.pos);
      s.group.quaternion.copy(d.q);
      s.prop.spin?.(d.spin, 1);
      s.prop.group.rotation.z = d.spin;
      if (!d.alive) fx.smoke(d.pos, _b.copy(d.vel).multiplyScalar(0.3), { size: 0.6, grow: 4, life: 1.4, alpha: 0.6, color: SOOT, heat: 0.7 });
      else if (d.lock > 0.2) fx.glow(d.pos, d.pos, { width: 0.5 + d.lock * 0.5, color: [5 * d.lock, 0.7 * d.lock, 0.3 * d.lock], life: 0.03 });
    });
    this.darts.forEach((m, i) => {
      const x = G.missiles[i];
      m.visible = !!x;
      if (!x) return;
      m.position.copy(x.pos);
      m.quaternion.copy(x.q);
      _c.copy(x.vel).normalize();
      _a.copy(x.pos).addScaledVector(_c, -1.4);
      fx.glow(_a, _b.copy(_a).addScaledVector(_c, -2.2), { width: 0.32, color: [22, 12, 5], life: 0.03 });
      x.puff = (x.puff || 0) + dt;
      while (x.puff > 0.03) {
        x.puff -= 0.03;
        fx.smoke(_a.addScaledVector(_c, -2), _b.copy(x.vel).multiplyScalar(0.03), { size: 0.35, grow: 2.4, life: 1.7, alpha: 0.42, color: [0.86, 0.86, 0.86], drag: 0.4 });
      }
    });
    for (const f of G.flares) {
      const k = smooth(4.1, 2.8, f.t) * (0.85 + Math.random() * 0.3);
      if (k < 0.02) continue;
      const far = f.pos.distanceTo(camP);
      fx.glow(f.pos, f.pos, { width: 1.1 + far * 0.004, color: [26 * k, 12 * k, 4 * k], life: 0.03 });
      if (Math.random() < 0.4) fx.smoke(f.pos, null, { size: 0.4, grow: 2.4, life: 1.6, alpha: 0.35, color: [0.9, 0.88, 0.85] });
    }
  }

  drawDrops() {
    const { game: G } = this;
    // Loads still aboard are part of the aircraft
    for (const c of this.world.crafts) if (c.model.cargo) for (const it of c.model.cargo) it.g.visible = !it.sent;
    this.drops.forEach((d, i) => {
      const q = G.pallets[i];
      if (!q) {
        d.g.visible = false;
        d.canopy.userData.open(0);
        d.q = null;
        return;
      }
      if (d.q !== q) {
        d.q = q;
        d.g.clear();
        const load = q.item.g.clone(true);
        load.position.set(0, 0, 0);
        load.rotation.set(0, 0, 0);
        load.visible = true;
        load.traverse((o) => ((o.visible = true), (o.frustumCulled = false)));
        _box.setFromObject(load);
        load.position.sub(_box.getCenter(_a));
        d.g.add(load);
      }
      d.g.visible = true;
      d.g.position.copy(q.pos);
      d.g.quaternion.copy(q.q);
      if (q.down) (d.fold = damp(d.fold ?? 1, 0, 1.4, 0.016)), (d.g.position.y += q.wet ? Math.sin(this.t * 1.3 + i) * 0.12 - 0.3 : 0);
      else d.fold = q.open;
      d.canopy.userData.open(d.fold > 0.03 ? d.fold : 0);
      if (d.fold > 0.03) {
        d.canopy.position.copy(q.pos).y += 0.6;
        d.canopy.quaternion.copy(q.q);
        d.canopy.scale.setScalar(1.7);
        if (q.down) d.canopy.position.y -= (1 - d.fold) * 3;
      }
    });
  }
}

/** Opening shots: fn(t, out) fills out.pos, out.look, out.fov. Returns [seconds, fn]. */
export function introShot(id, G) {
  const p = G.player;
  if (id === 'harbour') return [6.5, (t, o) => {
    const k = smooth(0, 6.5, t);
    o.pos.set(lerp(-3520, -3306, k), lerp(92, 45.6, smooth(0, 1, k)), lerp(5030, 4889, k));
    o.look.set(lerp(-3400, CRANES[0].x + 6, k), lerp(20, 43, k), lerp(4600, 4860, k));
    o.fov = lerp(52, 60, k);
  }];
  if (id === 'storr') return [6.5, (t, o) => {
    const k = smooth(0, 6.5, t), B = G.world.bridge;
    o.pos.set(lerp(B.x - 190, B.x0 + 21, k), lerp(150, 94.6, k), lerp(430, 1.2, k * k));
    o.look.set(lerp(B.x, B.x0 + 60, k), lerp(70, 94, k), 0);
    o.fov = lerp(48, 62, k);
  }];
  if (id === 'lanterns') return [7, (t, o) => {
    const k = smooth(0, 7, t), c = p.base;
    c.toWorld(_a.set(lerp(26, 3.2, k), lerp(5, 4.6, k), lerp(-34, 9.5, k)), o.pos);
    c.toWorld(_a.set(0, 2.2, lerp(2, -4, k)), o.look);
    o.fov = lerp(40, 62, k);
  }];
  return null;
}
/** Slow turns around the aircraft once the job is done. */
export function outroShot(G, id, aspect) {
  const c = G.player.base, a0 = Math.random() * 6.28;
  if (!c) return null;
  const s = c.model.size;
  if (id === 'lanterns') {
    const h = G.world.hospital;
    return (t, o) => {
      const k = smooth(0, 14, t);
      _a.subVectors(h, c.pos).setY(0).normalize();
      o.pos.copy(c.pos).addScaledVector(_a, lerp(-46, -62, k));
      o.pos.x += _a.z * 26;
      o.pos.z -= _a.x * 26;
      o.pos.y += lerp(9, 24, k);
      o.look.copy(c.pos).lerp(h, 0.3).y += lerp(3, 8, k);
      o.fov = 46;
      beside(o, aspect() > 1, 0.2);
    };
  }
  return (t, o) => {
    const a = a0 + t * 0.05;
    o.pos.set(c.pos.x + Math.cos(a) * s * 2.3, 0, c.pos.z + Math.sin(a) * s * 2.3);
    o.pos.y = Math.max(c.pos.y + s * 0.35, G.world.ground(o.pos.x, o.pos.z) + 2);
    o.look.copy(c.pos).y += s * 0.1;
    o.fov = 44;
    beside(o, aspect() > 1);
  };
}
/** Behind the title: the hero on the line, the harbour stacks sliding by. */
export function titleShot(G, aspect) {
  return (t, o) => {
    const p = G.player, c = G.world.crafts[0], shot = Math.floor(t / 11) % 3, u = (t % 11) / 11;
    if (!c) return;
    const wide = aspect() > 1, f = c.dirToWorld(_a.set(0, 0, -1), _a).setY(0).normalize(), r = _b.set(-f.z, 0, f.x);
    if (shot === 0) {
      o.pos.copy(p.pos).addScaledVector(f, lerp(-9.5, -7.5, u)).addScaledVector(r, lerp(-3.4, -2.2, u)).y += lerp(-1.2, 0.2, u);
      o.look.copy(p.pos).addScaledVector(f, 14).y += 5.4;
      o.fov = 58;
    } else if (shot === 1) {
      o.pos.copy(p.pos).addScaledVector(f, lerp(17, 14, u)).addScaledVector(r, lerp(12, 9, u)).y += lerp(1, 3.4, u);
      o.look.copy(p.pos).lerp(c.pos, 0.42);
      o.fov = 52;
    } else {
      o.pos.copy(c.pos).addScaledVector(r, lerp(34, 30, u)).addScaledVector(f, lerp(-14, 8, u)).y += lerp(8, 1, u);
      o.look.copy(c.pos).lerp(p.pos, 0.5);
      o.fov = 44;
    }
    beside(o, wide);
  };
}
/** Leave room for the words: subject to the right on wide screens, high up on tall ones. */
function beside(o, wide, k = 0.26) {
  _c.subVectors(o.look, o.pos);
  const d = _c.length();
  _c.normalize().cross(_up).normalize();
  if (wide) o.look.addScaledVector(_c, -d * k);
  else {
    o.look.y -= d * 0.3;
    o.fov += 16;
  }
}
const _a = new V3(), _b = new V3(), _c = new V3(), _up = new V3(0, 1, 0), _box = new THREE.Box3();
export { Q4, DEG };
