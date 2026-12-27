// Dray's drones, their missiles, the flares that fool them, and cargo on its way down.
import { THREE, V3, Q4, clamp, damp, rand, smooth } from '../core/math.js';

const G = 9.81;
const _a = new V3(), _b = new V3(), _c = new V3(), _q = new Q4(), _f = new V3(0, 0, -1);

/** A Shrike. Hangs behind its target, lines up, shoots, breaks away, comes round again. */
export class Drone {
  constructor(world, pos, vel, rounds = 2) {
    Object.assign(this, { world, rounds, alive: true, gone: false, kind: 'shrike', state: 'close', t: 0, lock: 0, bank: 0, side: Math.random() < 0.5 ? -1 : 1 });
    this.pos = pos.clone();
    this.vel = vel.clone();
    this.q = new Q4();
    this.spin = 0;
  }
  step(dt, target) {
    if (!this.alive) return this.tumble(dt);
    this.t += dt;
    this.spin += dt * 60;
    const v = this.vel.length(), tv = target.vel.length();
    _a.copy(target.vel).normalize();
    const goal = _b.copy(target.pos);
    let speed = tv + 26;
    const dist = this.pos.distanceTo(target.pos);
    if (this.state === 'close') {
      goal.addScaledVector(_a, -420).y += 30;
      speed = tv + clamp((dist - 420) * 0.12, -10, 75);
      if (dist < 760) this.go('aim');
    } else if (this.state === 'aim') {
      goal.addScaledVector(_a, 20);
      speed = tv + clamp((dist - 400) * 0.1, -8, 30);
      _c.subVectors(target.pos, this.pos).normalize();
      const on = _c.dot(_a.copy(this.vel).normalize()) > 0.975 && dist < 950;
      this.lock = clamp(this.lock + (on ? dt / 2.6 : -dt / 1.5));
      if (this.lock >= 1 && this.rounds > 0) {
        this.rounds--;
        this.lock = 0;
        this.world.emit('launch', { from: this, target });
        this.go('break');
      }
      if (this.t > 16) this.go('close');
    } else if (this.state === 'break') {
      goal.set(-_a.z, 0, _a.x).multiplyScalar(this.side * 900).add(target.pos).addScaledVector(_a, -500).y += 260;
      this.lock = 0;
      if (this.t > (this.rounds ? 5.5 : 3)) {
        this.side *= -1;
        this.go(this.rounds ? 'close' : 'leave');
      }
    } else {
      goal.copy(this.pos).addScaledVector(this.vel, 10).y += 400;
      if (this.t > 9) this.gone = true;
    }
    // Stay out of the hills
    const g = this.world.ground(this.pos.x + this.vel.x * 2.5, this.pos.z + this.vel.z * 2.5);
    if (goal.y < g + 60) goal.y = g + 60;
    _c.subVectors(goal, this.pos).normalize();
    const now = _a.copy(this.vel).normalize(), turn = 0.95 * dt, ang = Math.acos(clamp(now.dot(_c), -1, 1));
    const before = Math.atan2(now.x, -now.z);
    if (ang > 1e-4) now.lerp(_c, Math.min(1, turn / ang)).normalize();
    this.vel.copy(now).multiplyScalar(damp(v, clamp(speed, 55, 210), 0.8, dt));
    this.pos.addScaledVector(this.vel, dt);
    if (this.pos.y < g + 8) this.pos.y = g + 8;
    let yr = Math.atan2(now.x, -now.z) - before;
    yr = Math.atan2(Math.sin(yr), Math.cos(yr)) / dt;
    this.bank = damp(this.bank, clamp(Math.atan((yr * v) / G), -1.2, 1.2), 4, dt);
    this.q.setFromUnitVectors(_f, now);
    // Level the wings, then bank
    level(this.q, now, this.bank);
  }
  go(s) {
    this.state = s;
    this.t = 0;
  }
  hit() {
    if (!this.alive) return;
    this.alive = false;
    this.t = 0;
    this.world.emit('explode', { at: this.pos.clone(), size: 0.7, vel: this.vel.clone() });
  }
  tumble(dt) {
    this.t += dt;
    this.vel.y -= G * dt;
    this.vel.multiplyScalar(1 - 0.12 * dt);
    this.pos.addScaledVector(this.vel, dt);
    this.q.multiply(_q.setFromAxisAngle(_a.set(0.4, 0.1, 0.9).normalize(), dt * 5));
    if (this.pos.y < this.world.ground(this.pos.x, this.pos.z)) {
      this.world.emit('explode', { at: this.pos.clone(), size: 0.8 });
      this.gone = true;
    }
  }
}
const _x = new V3(), _y = new V3(), _z = new V3(), _m = new THREE.Matrix4();
function level(q, fwd, bank) {
  _z.copy(fwd).negate();
  _x.set(0, 1, 0).cross(_z).normalize();
  _y.crossVectors(_z, _x);
  const c = Math.cos(bank), s = Math.sin(bank), xx = _a.copy(_x).multiplyScalar(c).addScaledVector(_y, -s);
  _y.multiplyScalar(c).addScaledVector(_x, s);
  _m.makeBasis(xx, _y, _z);
  q.setFromRotationMatrix(_m);
}

/** Heat seeker. Fast, but it cannot turn as tightly as a slow aircraft, and it likes flares. */
export class Missile {
  constructor(world, from, target) {
    this.world = world;
    this.pos = from.pos.clone().addScaledVector(from.vel, 0.02);
    this.vel = from.vel.clone();
    this.target = target;
    this.owner = from;
    this.t = 0;
    this.q = new Q4();
    this.alive = true;
    this.fooled = null;
    this.seen = new Set();
  }
  get dist() {
    return this.pos.distanceTo(this.target.pos);
  }
  step(dt, flares, onHit) {
    this.t += dt;
    const t = this.fooled || this.target, v = damp(this.vel.length(), 225, 1.6, dt);
    if (!this.fooled) for (const f of flares) {
      if (this.seen.has(f.salvo) || f.t > 3.4) continue;
      const d = this.pos.distanceTo(f.pos);
      if (d > 950) continue;
      _a.subVectors(f.pos, this.pos).normalize();
      if (_a.dot(_b.copy(this.vel).normalize()) < 0.82) continue;
      this.seen.add(f.salvo);
      if (Math.random() < (d > 700 ? 0.4 : d > 130 ? 0.93 : 0.45)) {
        this.fooled = f;
        this.world.emit('fooled', this);
      }
      break;
    }
    // Lead the target a little
    const d = this.pos.distanceTo(t.pos);
    _c.copy(t.pos).addScaledVector(t.vel, Math.min(1.2, d / Math.max(80, v)) * 0.8).sub(this.pos).normalize();
    const now = _a.copy(this.vel).normalize(), ang = Math.acos(clamp(now.dot(_c), -1, 1)), turn = (this.t < 0.5 ? 0.3 : 0.98) * dt;
    if (ang > 1e-4) now.lerp(_c, Math.min(1, turn / ang)).normalize();
    this.vel.copy(now).multiplyScalar(v);
    this.pos.addScaledVector(this.vel, dt);
    this.q.setFromUnitVectors(_f, now);
    if (this.fooled ? d < 8 || this.fooled.t > 4 : false) return this.end(0.35);
    if (!this.fooled && this.t > 0.4) {
      // Close enough to burst
      const near = this.dist;
      if (near < (this.target.model?.size ?? 10) * 0.75) {
        onHit(this);
        return this.end(0.8);
      }
    }
    if (this.t > 11) return this.end(0.3);
    if (this.pos.y < this.world.ground(this.pos.x, this.pos.z)) return this.end(0.6);
  }
  end(size) {
    this.alive = false;
    this.world.emit('explode', { at: this.pos.clone(), size, vel: this.vel.clone().multiplyScalar(0.2) });
  }
}

export class Flare {
  constructor(pos, vel, salvo) {
    this.pos = pos.clone();
    this.vel = vel.clone();
    this.t = 0;
    this.salvo = salvo;
  }
  step(dt) {
    this.t += dt;
    this.vel.multiplyScalar(1 - 0.9 * dt);
    this.vel.y -= 5.5 * dt;
    this.pos.addScaledVector(this.vel, dt);
  }
}

/** A pallet under a parachute. `fly` is shared with the landing predictor so the two agree. */
export class Pallet {
  constructor(world, craft, item) {
    this.world = world;
    this.item = item;
    this.pos = new V3();
    this.vel = new V3();
    release(craft, this.pos, this.vel);
    this.t = 0;
    this.open = 0;
    this.down = false;
    this.q = craft.q.clone();
    this.sway = rand(0, 6);
  }
  step(dt) {
    if (this.down) return;
    this.t += dt;
    fly(this.pos, this.vel, this.t, this.world.wind, dt);
    this.open = smooth(0.7, 1.9, this.t);
    const s = Math.sin(this.t * 1.5 + this.sway) * 0.14 * this.open;
    this.q.slerp(_q.setFromAxisAngle(_a.set(0, 0, 1), s), 1 - Math.exp(-2 * dt));
    const g = this.world.ground(this.pos.x, this.pos.z);
    if (this.pos.y - 0.7 < g) {
      this.pos.y = g + (g < 0.05 ? 0.25 : 0.7);
      this.down = true;
      this.wet = this.world.bed(this.pos.x, this.pos.z) < -0.2;
      this.world.emit(this.wet ? 'splash' : 'dust', { at: this.pos.clone(), speed: 9 });
      this.world.emit('delivered', this);
    }
  }
}
const _r = new V3(0, -0.7, 10.6);
function release(craft, pos, vel) {
  craft.toWorld(_r, pos);
  vel.copy(craft.vel).add(craft.dirToWorld(_c.set(0, -1.4, 5), _c));
}
function fly(pos, vel, t, wind, dt) {
  vel.y -= G * dt;
  const k = smooth(0.7, 1.9, t);
  if (k > 0) {
    const h = 1 - Math.exp(-1.15 * k * dt), v = 1 - Math.exp(-1.6 * k * dt);
    vel.x += (wind.x - vel.x) * h;
    vel.z += (wind.z - vel.z) * h;
    vel.y += (-8.2 - vel.y) * v;
  }
  pos.addScaledVector(vel, dt);
}
const _pp = new V3(), _pv = new V3();
/** Where a pallet let go now would land. */
export function predictDrop(world, craft, out) {
  release(craft, _pp, _pv);
  for (let i = 0, t = 0; i < 900; i++) {
    const dt = t < 3 ? 0.05 : 0.12;
    t += dt;
    fly(_pp, _pv, t, world.wind, dt);
    const g = world.ground(_pp.x, _pp.z);
    if (_pp.y < g + 0.7) {
      out.copy(_pp).y = g;
      out.time = t;
      return out;
    }
  }
  return null;
}
