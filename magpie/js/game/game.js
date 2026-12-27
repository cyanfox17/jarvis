// The director. Owns the world's moving parts, steps them in order, runs mission scripts, and
// decides what counts as a crash, a landing, a failure or a win. It knows nothing about the
// screen: the page listens to the events it sends.
import { V3, Q4, clamp, damp, lerp, DEG } from '../core/math.js';
import { Craft } from '../craft/craft.js';
import { Player } from '../actors/player.js';
import { Guard } from '../actors/guards.js';
import { STRIPS, bearing } from '../world/layout.js';
import { Drone, Missile, Flare, Pallet, predictDrop } from './threats.js';

const STEP = 1 / 110;
const EXIT = { pelican: new V3(0, 2.35, -1.6), heron: new V3(0.2, -0.55, -5.45), gannet: new V3(0, 3.95, -12.4) };
const EMPTY = { move: { x: 0, y: 0 }, held: {}, pressed: {}, look: { x: 0, y: 0 } };

export class Game {
  constructor(world) {
    this.world = world;
    this.player = world.player = new Player(world);
    this.pool = {};
    this.drones = [];
    this.missiles = [];
    this.flares = [];
    this.pallets = [];
    this.scale = 1;
    this.radio = null;
    this.queue = [];
    this.predict = new V3();
    world.usePrompt = () => this.use();
    world.on('splash', (e) => e.player && this.wet(e));
    world.on('down', (e) => this.lose(e.why === 'fall' ? 'That was too far to fall' : 'They got the better of you', 1.5));
    world.on('launch', ({ from, target }) => this.missiles.push(new Missile(world, from, target)));
    world.on('hook', () => this.count('hooks'));
    world.on('beaten', ({ guard }) => guard && this.count('beaten'));
    this.clear();
  }

  // ---------------------------------------------------------------- setting the scene
  clear() {
    const w = this.world;
    w.brief = {};
    this.player.go('air');
    this.player.letGo(true);
    this.player.base = null;
    this.player.locked = this.player.dead = this.player.god = false;
    this.player.health = 100;
    for (const c of w.crafts) this.shelve(c);
    w.crafts.length = 0;
    w.guards.length = 0;
    this.drones.length = this.missiles.length = this.flares.length = this.pallets.length = 0;
    this.tasks = [];
    this.radio = null;
    this.queue.length = 0;
    this.goalText = '';
    this.goalMark = null;
    this.marks = [];
    this.tips = [];
    this.tip = null;
    this.over = null;
    this.strip = null;
    this.scale = this.scaleWant = 1;
    this.slowT = 0;
    this.water = 'swim';
    this.safe = null;
    this.touch = null;
    this.alerts = {};
    this.flareStock = 0;
    this.flareWait = 0;
    this.dropping = false;
    this.timer = null;
    this.boss = null;
    this.free = false;
    // The way into a cockpit stays shut until the story opens it
    this.lockHatch = this.mission?.crewed ? 'Deal with the crew first' : null;
    this.canLeave = false;
    this.tally = this.tally || {};
    this.pathGuide = null;
    this.warn = 0;
    w.flyZoom = 0;
  }
  shelve(c) {
    c.gone = true;
    c.mode = 'parked';
    c.model.group.visible = false;
    (this.pool[c.poolKey] ||= []).push(c);
  }
  /** An aircraft, fresh from the hangar or reused. */
  spawn(kind, { stolen = true } = {}) {
    const key = kind + (stolen ? '*' : ''), list = (this.pool[key] ||= []);
    let c = list.pop();
    if (!c) {
      c = new Craft(kind, this.world.scene, { stolen });
      c.poolKey = key;
    }
    c.gone = false;
    c.damage = 0;
    c.idle = false;
    c.noHook = false;
    c.crew = [];
    c.ramp = c.rampTarget = 0;
    c.envRef = this.world.env;
    c.returned = false;
    c.model.group.visible = true;
    c.flight.reset();
    c.flight.engineOk.fill(1);
    c.flight.hyd = 1;
    c.flight.flaps = c.flight.flapTarget = 0;
    c.flight.gear = c.flight.gearTarget = c.flight.spec.fixedGear ? 1 : 0;
    c.pilot.shake = 0;
    c.pilot.floor = 26;
    for (const it of c.model.cargo || []) {
      it.solid.off = false;
      it.g.visible = true;
      it.sent = false;
    }
    this.world.crafts.push(c);
    return c;
  }
  guard(opts) {
    const g = new Guard(this.world, opts);
    this.world.guards.push(g);
    opts.base?.crew.push(g);
    return g;
  }
  drone(pos, vel, rounds) {
    const d = new Drone(this.world, pos, vel, rounds);
    this.drones.push(d);
    return d;
  }
  count(k, n = 1) {
    this.tally[k] = (this.tally[k] || 0) + n;
  }

  // ---------------------------------------------------------------- scripts
  /** Starts a mission at a checkpoint (or its beginning). */
  play(mission, at = null) {
    const order = mission.order, from = at && order.includes(at) ? at : order[0];
    if (this.mission !== mission || !at) this.tally = { time: 0, retries: 0 };
    this.clear();
    this.mission = mission;
    this.saved = from;
    this.world.wind.set(0, 0, 0);
    mission.setup(this, from);
    const self = this;
    this.run((function* () {
      for (const name of order.slice(order.indexOf(from))) {
        if (mission.saves.includes(name) && self.saved !== name) {
          self.saved = name;
          self.world.emit('saved', name);
        }
        self.phase = name;
        yield* mission[name](self);
      }
    })());
    this.world.emit('begin', { mission, at: from });
  }
  retry() {
    const t = this.tally;
    const m = this.mission, at = this.saved;
    this.play(m, at);
    this.tally = { ...t, retries: (t.retries || 0) + 1 };
  }
  /** Runs a script alongside the others. A script yields seconds to wait, or a test to pass. */
  run(gen) {
    this.tasks.push({ gen, wait: 0 });
  }
  runTasks(dt) {
    if (this.over) return;
    for (const k of this.tasks) {
      if (this.over) return;
      let left = dt;
      for (let i = 0; i < 30; i++) {
        if (typeof k.wait === 'function') {
          if (!k.wait()) break;
        } else if (k.wait > 0) {
          k.wait -= left;
          left = 0;
          if (k.wait > 0) break;
        }
        const r = k.gen.next();
        if (r.done) {
          k.done = true;
          break;
        }
        k.wait = r.value ?? 0;
        if (this.over) return;
      }
    }
    this.tasks = this.tasks.filter((k) => !k.done);
  }

  // ---------------------------------------------------------------- words
  say(who, text, hold = 0) {
    this.queue.push({ who, text, dur: Math.max(1.8, 1.1 + text.length * 0.052) + hold });
    return () => !this.queue.length && !this.radio;
  }
  /** Cuts in over whatever is being said. */
  cut(who, text) {
    this.queue.length = 0;
    this.radio = null;
    return this.say(who, text);
  }
  get quiet() {
    return !this.queue.length && !this.radio;
  }
  goal(text, at = null, label = '') {
    this.goalText = text;
    this.goalMark = at ? { at, label, kind: 'goal' } : null;
    this.world.emit('goal', { text });
  }
  mark(id, at, label = '', kind = 'goal') {
    this.unmark(id);
    this.marks.push({ id, at, label, kind });
  }
  unmark(id) {
    this.marks = this.marks.filter((m) => m.id !== id);
  }
  /** A control hint: shows until `until` passes. action is a name the page turns into a key. */
  teach(action, text, until, hold = 0) {
    this.tips.push({ action, text, until, hold, t: 0 });
  }
  slow(k, secs) {
    this.scaleWant = k;
    this.slowT = secs;
  }

  // ---------------------------------------------------------------- outcomes
  lose(why, delay = 0.6) {
    if (this.over) return;
    this.over = { type: 'lose', why, t: 0, delay };
    this.player.locked = true;
    this.world.emit('lose', this.over);
  }
  win(result) {
    if (this.over) return;
    this.over = { type: 'win', t: 0, delay: 0, ...result, tally: { ...this.tally } };
    this.world.emit('win', this.over);
  }
  wet({ speed }) {
    if (this.over) return;
    if (speed > 42) this.lose('From that height, water is a floor', 1.4);
    else if (this.water === 'fail') this.lose(this.waterText || 'Into the sea', 1.4);
    else this.swimT = 0;
  }
  crash(c, at, why) {
    if (c.mode === 'wreck') return;
    c.mode = 'wreck';
    c.gone = true;
    c.model.group.visible = false;
    this.world.emit('explode', { at: (at || c.pos).clone(), size: c.model.size / 7, vel: _v.set(0, 3, 0).clone(), big: true, wreck: c });
    const p = this.player;
    if (p.base === c || p.hook.craft === c) {
      p.locked = true;
      p.god = false;
      if (p.state === 'seat') p.dead = true;
      else p.detach?.();
      this.lose(why || 'You lost the aircraft', 1.8);
    } else if (this.key === c) this.lose('The aircraft is gone', 1.5);
  }
  /** Battle damage to a flown aircraft: engines and hydraulics go before the airframe does. */
  hurtCraft(c, amount, at) {
    c.damage += amount;
    const f = c.flight;
    f.hyd = clamp(f.hyd - amount * 0.35, 0.45, 1);
    const live = f.engineOk.map((ok, i) => (ok ? i : -1)).filter((i) => i >= 0);
    if (c.damage > 0.4 && live.length > 2) {
      const i = live[(Math.random() * live.length) | 0];
      f.engineOk[i] = 0;
      this.alerts.FIRE = true;
    }
    this.alerts.HYD = f.hyd < 0.8;
    this.world.emit('shaken', { craft: c, amount, at });
    if (c.damage >= 1) this.crash(c, at, 'One missile too many');
  }

  // ---------------------------------------------------------------- hatches and seats
  /** The thing the action key would do right now, if it is not a punch. */
  prompt() {
    const p = this.player, c = p.base;
    if (this.over) return null;
    if (p.state === 'seat') return this.canLeave ? { action: 'act', text: c.flight.onGround ? 'Leave the cockpit' : 'Set the autopilot and climb out', leave: true } : null;
    if (!c || p.state !== 'ground' || c.mode === 'fly') return null;
    const roof = c.model.roofHatch;
    if (roof && !p.inside) return Math.hypot(p.p.x - roof.x, p.p.z - roof.z) < 1.5 && Math.abs(p.p.y - roof.y - 0.9) < 1 ? { action: 'act', text: 'Drop in through the roof', roof: c } : null;
    const d = _v.copy(p.p).sub(c.model.hatch);
    if (Math.hypot(d.x, d.z) > 2.1 || Math.abs(d.y) > 2.4) return null;
    const foe = c.crew.some((g) => g.alive && g.state !== 'gone' && g.base === c);
    if (foe) return { action: null, text: 'Deal with the crew first' };
    if (this.lockHatch) return { action: null, text: this.lockHatch };
    return { action: 'act', text: 'Take the cockpit', craft: c };
  }
  use() {
    const q = this.prompt();
    if (!q || !q.action) return false;
    if (q.craft) this.board(q.craft);
    if (q.roof) this.player.dropIn(EXIT[q.roof.kind]);
    return true;
  }
  board(c) {
    const p = this.player;
    p.letGo(true);
    p.base = c;
    p.go('seat');
    c.takeControls();
    this.touch = null;
    this.count('taken');
    this.world.emit('board', { craft: c });
  }
  leaveSeat() {
    const p = this.player, c = p.base, f = c.flight;
    if (!f.onGround && f.speed > 25) {
      const heading = f.heading, climb = clamp(Math.asin(clamp(f.vel.y / f.speed, -1, 1)), -0.05, 0.08);
      c.pilot.set(f.pos.clone(), heading, f.speed, climb).follow([]);
      c.pilot.want = clamp(f.speed, f.spec.vapp * 1.15, f.spec.cruise);
      c.mode = 'ai';
    } else {
      c.mode = 'parked';
      f.setPower(0);
    }
    if (c.kind === 'heron') c.rampTarget = 1;
    p.place(EXIT[c.kind], 0, c);
    p.camYaw = p.yaw + yawOf(c.q);
    this.world.emit('leave', { craft: c });
  }

  // ---------------------------------------------------------------- runways
  /** Position relative to a strip: metres past the threshold, metres right of the centre line. */
  relative(strip, p, out = {}) {
    const d = bearing(strip.heading), dx = p.x - strip.x, dz = p.z - strip.z;
    out.along = dx * d.x + dz * d.z + strip.length / 2;
    out.side = -dx * d.z + dz * d.x;
    out.height = p.y - strip.y;
    return out;
  }
  onStrip(strip, p, slack = 50) {
    const r = this.relative(strip, p);
    return Math.abs(r.side) < strip.width / 2 + slack && r.along > -60 && r.along < strip.length + 80 + slack;
  }
  /** Has the flown aircraft stopped on this strip? */
  stopped(strip, slack) {
    const c = this.player.base;
    return !!c && c.flight.onGround && c.speed < 2.6 && this.onStrip(strip, c.pos, slack);
  }
  grade(strip) {
    const t = this.touch;
    if (!t) return { stars: 1, word: 'Down', sink: 0, side: 0 };
    const side = Math.abs(t.side), sink = t.sink;
    const pts = (sink < 1.1 ? 3 : sink < 2.2 ? 2.2 : sink < 3.4 ? 1.2 : 0.3) + (side < 4 ? 1 : side < 10 ? 0.5 : 0) - (t.bounces > 1 ? 0.5 : 0);
    return { stars: pts >= 3.3 ? 3 : pts >= 1.9 ? 2 : 1, word: sink < 1.1 ? 'Barely felt it' : sink < 2.2 ? 'Smooth' : sink < 3.4 ? 'Firm' : 'Hard', sink, side, past: t.along, strip: strip.name };
  }

  // ---------------------------------------------------------------- the clock
  /** One frame. dt is real time; the simulation may run slower than that. */
  step(dt, input) {
    if (this.slowT > 0) {
      this.slowT -= dt;
      if (this.slowT <= 0) this.scaleWant = 1;
    }
    this.scale = damp(this.scale, this.over?.type === 'lose' ? 0.35 : this.scaleWant, 7, dt);
    const T = dt * this.scale, n = Math.max(1, Math.ceil(T / STEP)), h = T / n;
    const p = this.player;
    if (!this.over) this.tally.time = (this.tally.time || 0) + T;
    this.leaving = false;
    if (p.state === 'seat' && !this.over) this.pilotKeys(input);
    const ctl = p.state === 'seat' && !this.over ? this.stick(input) : EMPTY_STICK;
    for (let i = 0; i < n; i++) {
      this.tick(h, i ? { ...input, pressed: NONE } : input, ctl);
    }
    this.speak(T);
    this.runTasks(T);
    this.watch(T);
    if (this.over) this.over.t += dt;
    for (const t of this.tips) t.t += dt;
    // Once in the seat, lessons about the line are over
    if (this.player.state === 'seat' && ['reel', 'hook'].includes(this.tips[0]?.action)) this.tips.shift();
    if (this.tips[0] && ((this.tips[0].until() && this.tips[0].t > 0.4 + this.tips[0].hold) || this.tips[0].t > 26)) this.tips.shift();
  }
  tick(h, input, ctl) {
    const w = this.world, p = this.player;
    w.step(h);
    for (const c of w.crafts) if (c.mode !== 'wreck') {
      c.step(h, ctl, w.env);
      if (c.mode === 'fly') this.flown(c);
    }
    if (!p.dead) p.step(h, this.over ? EMPTY : input);
    for (const g of w.guards) g.step(h, p);
    if (this.drones.length || this.missiles.length) {
      const target = this.prey || p.base;
      if (target) for (const d of this.drones) d.step(h, target);
      for (const m of this.missiles) m.step(h, this.flares, (x) => this.hurtCraft(x.target, x.power ?? 0.3, x.pos));
      if (this.missiles.some((m) => !m.alive)) this.missiles = this.missiles.filter((m) => m.alive);
      if (this.drones.some((d) => d.gone)) this.drones = this.drones.filter((d) => !d.gone);
    }
    if (this.flares.length) {
      for (const f of this.flares) f.step(h);
      if (this.flares[0].t > 4.2) this.flares.shift();
    }
    for (const q of this.pallets) q.step(h);
  }
  /** Consequences for the aircraft the player is flying. */
  flown(c) {
    const f = c.flight;
    if (f.events.length) {
      for (const e of f.events) {
        if (e.type === 'touch') {
          const s = this.nearStrip(c.pos), r = s ? this.relative(s, c.pos) : { side: 0, along: 0 };
          if (this.touch && this.world.time - this.touch.at < 6) this.touch.bounces++;
          else this.touch = { sink: e.sink, side: r.side, along: r.along, at: this.world.time, speed: e.speed, bounces: 0 };
          this.world.emit('touch', { craft: c, ...e });
          if (e.sink > f.spec.sink * 1.75) return this.crash(c, c.pos, 'The undercarriage gave way');
        } else if (e.type === 'strike') {
          const soft = !e.water && f.onGround && e.speed < 22 && f.gear > 0.5;
          if (!soft) {
            const flat = e.at.y - this.world.ground(e.at.x, e.at.z) < 3 && this.world.normal(e.at.x, e.at.z, _n).y > 0.97 && Math.abs(c.vel.y) < 9;
            return this.crash(c, e.at, e.water ? 'You put it in the sea' : flat && f.gear < 0.5 ? 'The wheels were still up' : flat ? 'Into the ground' : 'Into the hillside');
          }
        } else this.world.emit(e.type, { craft: c, ...e });
      }
      f.events.length = 0;
    }
    if (f.speed > 6) {
      const hit = c.collide(this.world.solids);
      if (hit) this.crash(c, hit.at, hit.solid.rock ? 'Into the rock' : 'You hit something solid');
    }
  }
  nearStrip(p) {
    return Object.values(STRIPS).find((s) => this.onStrip(s, p, 80)) || null;
  }

  // ---------------------------------------------------------------- flying controls
  pilotKeys(input) {
    const p = this.player, c = p.base, f = c.flight, k = input.pressed;
    if (k.gear && !f.spec.fixedGear && !f.onGround) {
      f.gearTarget = f.gearTarget > 0.5 ? 0 : 1;
      this.world.emit('gear', { craft: c, down: f.gearTarget > 0.5 });
    }
    if (k.flaps) {
      f.flapTarget = f.flapTarget < 0.1 ? 0.5 : f.flapTarget < 0.9 ? 1 : 0;
      this.world.emit('flaps', { craft: c });
    }
    if (k.flare && this.flareStock > 0 && this.flareWait <= 0) this.flareOut(c);
    if ((k.drop || k.jump) && this.dropping) this.dropPallet(c);
    if (k.act && this.canLeave) {
      k.act = false; // or the same press would open the hatch again
      this.leaveSeat();
    }
  }
  flareOut(c) {
    this.flareStock--;
    this.flareWait = 1.6;
    const id = ++salvo;
    for (let i = 0; i < 4; i++) {
      const v = c.dirToWorld(_v.set((i - 1.5) * 9, -7 - Math.abs(i - 1.5) * 2, 12), _v).add(c.vel);
      this.flares.push(new Flare(c.toWorld(_w.set((i - 1.5) * 0.8, -2, 6), _w), v, id));
    }
    this.world.emit('flares', { craft: c });
  }
  dropPallet(c) {
    const item = c.model.cargo.find((x) => !x.sent);
    if (!item || c.ramp < 0.7) return;
    item.sent = true;
    item.solid.off = true;
    const q = new Pallet(this.world, c, item);
    this.pallets.push(q);
    this.world.emit('drop', { craft: c, pallet: q });
    return q;
  }
  stick(input) {
    const s = this.ctl ||= { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0 };
    s.pitch = input.move.y * (input.invertFly ? 1 : -1);
    s.roll = input.move.x;
    s.yaw = (input.held.rudR ? 1 : 0) - (input.held.rudL ? 1 : 0);
    s.throttle = input.throttle || 0;
    s.brake = input.held.brake && this.player.base.flight.onGround ? 1 : 0;
    return s;
  }

  // ---------------------------------------------------------------- things to watch each frame
  speak(dt) {
    if (this.radio) {
      this.radio.t += dt;
      if (this.radio.t > this.radio.dur) {
        this.radio = null;
        this.world.emit('hush');
      }
    }
    if (!this.radio && this.queue.length) {
      this.radio = { ...this.queue.shift(), t: 0 };
      this.world.emit('radio', this.radio);
    }
  }
  watch(dt) {
    const p = this.player, w = this.world;
    this.flareWait = Math.max(0, this.flareWait - dt);
    // Missile warning: seconds to impact for the closest
    let near = Infinity;
    for (const m of this.missiles) if (!m.fooled && m.target === p.base) near = Math.min(near, m.dist);
    this.alerts.MISSILE = near < Infinity;
    this.warn = near < Infinity ? clamp(1 - near / 1100, 0.1, 1) : this.drones.some((d) => d.lock > 0.25) ? 0.05 : 0;
    this.aimPoint = this.dropping && p.state === 'seat' && p.base.model.cargo?.some((x) => !x.sent) ? predictDrop(w, p.base, this.predict) : null;
    // Swimming: a short while, then back to the last dry spot
    if (p.state === 'swim' && !this.over) {
      this.swimT = (this.swimT || 0) + dt;
      if (this.swimT > 5 && this.safe) {
        w.emit('fished');
        const h = p.health;
        p.place(this.safe.pos, this.safe.yaw);
        p.health = Math.max(35, h - 15);
        this.swimT = 0;
      }
    } else if (p.state === 'ground' && !p.base && p.grounded) {
      this.swimT = 0;
      if (p.pos.y > 2) {
        (this.safe ||= { pos: new V3(), yaw: 0 }).pos.copy(p.pos);
        this.safe.yaw = p.camYaw;
      }
    }
    // Leaving the map
    if (p.state === 'seat' && !this.over) {
      const far = Math.max(Math.abs(p.pos.x), Math.abs(p.pos.z));
      this.astray = far > 11800;
      if (far > 14500) this.lose('You flew off the chart', 0.5);
    } else this.astray = false;
    this.promptNow = this.prompt();
  }
}
let salvo = 0;
const NONE = {};
const EMPTY_STICK = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0 };
const _v = new V3(), _w = new V3(), _q = new Q4(), _n = new V3();
function yawOf(q) {
  _v.set(0, 0, -1).applyQuaternion(q);
  return Math.atan2(-_v.x, -_v.z);
}
export { lerp, DEG, _q, STEP };
