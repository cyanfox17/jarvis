// The AI pilot. Aircraft it flies follow a smooth guided path (heading, climb angle, bank),
// so they turn like aeroplanes and never crash by accident. When the player takes the
// controls the same position, speed and attitude carry straight over to the full flight model.
import { V3, Q4, clamp, lerp, damp, move, smooth, angleTo, DEG } from '../core/math.js';

const G = 9.81;

export class Pilot {
  constructor(craft) {
    this.craft = craft;
    this.path = [];
    this.i = 0;
    this.heading = 0; // radians, clockwise from north
    this.climb = 0;
    this.bank = 0;
    this.speed = 0;
    this.want = 0;
    this.shake = 0; // how hard the pilot is trying to throw someone off
    this.shakeT = 0;
    this.maxBank = 32 * DEG;
    this.loop = false;
    this.roll = null; // take-off run in progress
    this.done = false;
    this.rotated = 0;
  }

  /** Places the aircraft in the air on a heading (degrees). */
  set(pos, headingDeg, speed, climb = 0) {
    const f = this.craft.flight;
    f.reset();
    f.pos.copy(pos);
    this.heading = headingDeg * DEG;
    this.climb = climb;
    this.bank = 0;
    this.speed = this.want = speed;
    this.roll = null;
    this.attitude(0);
    f.vel.set(Math.sin(this.heading) * Math.cos(climb), Math.sin(climb), -Math.cos(this.heading) * Math.cos(climb)).multiplyScalar(speed);
    f.setPower(speed > 1 ? 0.6 : 0.1);
    return this;
  }
  /** Points are [x, y, z] or [x, y, z, speed]. */
  follow(points, { loop = false, speed, maxBank = 32 } = {}) {
    this.path = points.map((p) => ({ p: new V3(p[0], p[1], p[2]), v: p[3] }));
    this.i = 0;
    this.loop = loop;
    this.done = false;
    this.maxBank = maxBank * DEG;
    if (speed) this.want = speed;
    this.from = this.craft.flight.pos.clone();
    return this;
  }
  /** Start of a take-off run from standstill along the present heading. */
  takeoff({ accel = 3.2, lift = 44, then = [] } = {}) {
    this.follow(then);
    this.roll = { accel, lift, y: this.craft.flight.pos.y };
    this.speed = Math.max(0.1, this.speed);
    return this;
  }
  get dir() {
    return _d.set(Math.sin(this.heading), 0, -Math.cos(this.heading));
  }

  step(dt, env) {
    const f = this.craft.flight, s = f.spec;
    f.engineOk.forEach((ok, i) => (f.spool[i] = damp(f.spool[i], ok ? lerp(0.06, 1, f.throttle) : 0, 1 / s.spool, dt)));
    f.flaps = move(f.flaps, f.flapTarget, dt * 0.35);
    f.gear = s.fixedGear ? 1 : move(f.gear, f.gearTarget, dt * 0.45);
    const bank0 = this.bank, climb0 = this.climb, v0 = _v0.copy(f.vel);

    if (this.roll) {
      // Rolling: straight down the runway until fast enough, then rotate.
      f.throttle = damp(f.throttle, 1, 1.4, dt);
      this.speed += this.roll.accel * smooth(0.25, 0.9, f.spool[0]) * dt;
      if (this.speed > this.roll.lift) {
        this.rotated += dt;
        this.climb = damp(this.climb, 5.2 * DEG, 0.9, dt);
        if (this.rotated > 1.2) {
          this.roll = null;
          this.want = Math.max(this.want, this.speed);
          this.from = f.pos.clone();
          f.gearTarget = 0;
        }
      }
      f.onGround = this.climb < 0.01;
    } else {
      f.onGround = false;
      this.guide(dt, env);
    }
    const c = Math.cos(this.climb);
    f.vel.set(Math.sin(this.heading) * c, Math.sin(this.climb), -Math.cos(this.heading) * c).multiplyScalar(this.speed);
    f.pos.addScaledVector(f.vel, dt);
    this.attitude(dt);
    f.accel = f.accel || new V3();
    f.accel.lerp(_a.copy(f.vel).sub(v0).multiplyScalar(1 / dt), 0.15);
    // Control surfaces move the way the manoeuvre needs.
    f.surf.ail = damp(f.surf.ail, clamp((this.bank - bank0) / dt * -1.6, -1, 1), 8, dt);
    f.surf.elev = damp(f.surf.elev, clamp((this.climb - climb0) / dt * 5 + Math.abs(this.bank) * 0.4 + (this.roll && this.rotated ? 0.6 : 0), -1, 1), 6, dt);
    f.surf.rud = damp(f.surf.rud, clamp(-this.bank * 0.5, -1, 1), 5, dt);
    f.load = Math.cos(this.climb) / Math.max(0.4, Math.cos(this.bank));
  }

  guide(dt, env) {
    const f = this.craft.flight, wp = this.path[this.i], V = Math.max(20, this.speed);
    let bankWant = 0, climbWant = this.climb * 0.5;
    if (wp) {
      const look = Math.max(60, V * 2.4);
      const leg = _a.copy(wp.p).sub(this.from), flat = Math.hypot(leg.x, leg.z) || 1;
      const t = clamp(((f.pos.x - this.from.x) * leg.x + (f.pos.z - this.from.z) * leg.z) / (flat * flat), 0, 1);
      const ahead = Math.min(1, t + look / flat);
      let ax = this.from.x + leg.x * ahead, az = this.from.z + leg.z * ahead;
      const next = this.path[this.i + 1] || (this.loop ? this.path[0] : null);
      const over = t * flat + look - flat;
      if (over > 0 && next) {
        // Start the next turn before the corner.
        const n = _b.copy(next.p).sub(wp.p), nl = Math.hypot(n.x, n.z) || 1, k = Math.min(1, over / nl);
        ax = wp.p.x + n.x * k;
        az = wp.p.z + n.z * k;
      }
      const err = angleTo(this.heading, Math.atan2(ax - f.pos.x, -(az - f.pos.z)));
      const rate = clamp(err * 0.9, -1, 1);
      bankWant = clamp(Math.atan((rate * V) / G), -this.maxBank, this.maxBank);
      const left = Math.max(40, flat * (1 - t)), y = lerp(this.from.y, wp.p.y, smooth(0, 1, t + (look * 0.5) / flat));
      climbWant = clamp(Math.atan2(lerp(y, wp.p.y, 0.4) - f.pos.y, Math.max(look, left * 0.5)), -9 * DEG, 8.5 * DEG);
      if (wp.v) this.want = wp.v;
      if (flat * (1 - t) < V * 0.7 || (t >= 1)) {
        this.from = wp.p.clone();
        this.i++;
        if (this.i >= this.path.length) {
          if (this.loop) this.i = 0;
          else {
            this.done = true;
            this.path = [];
            this.i = 0;
          }
        }
      }
    }
    // Never fly into a hill
    const g1 = env.ground(f.pos.x + Math.sin(this.heading) * V * 4, f.pos.z - Math.cos(this.heading) * V * 4), g0 = env.ground(f.pos.x, f.pos.z);
    const floor = Math.max(g0, g1) + (this.floor ?? 26);
    if (f.pos.y + Math.sin(this.climb) * V * 4 < floor) climbWant = Math.max(climbWant, clamp((floor - f.pos.y) / (V * 4), 0, 12 * DEG));
    // Someone is hanging off the aircraft: roll and pitch to lose them
    if (this.shake > 0) {
      this.shakeT += dt;
      const e = this.shake;
      bankWant += (Math.sin(this.shakeT * 0.9) * 0.34 + Math.sin(this.shakeT * 2.3 + 1) * 0.12) * e;
      climbWant += Math.sin(this.shakeT * 1.25 + 0.7) * 0.05 * e;
    }
    const roll = f.spec.rate[0] * 0.62;
    this.bankRate = damp(this.bankRate || 0, clamp((bankWant - this.bank) * 1.9, -roll, roll), 5, dt);
    this.bank += this.bankRate * dt;
    this.heading += ((G * Math.tan(clamp(this.bank, -1.2, 1.2))) / V) * dt;
    this.climb = damp(this.climb, climbWant, 0.85, dt);
    this.speed = move(this.speed, this.want, dt * 2.6);
    f.throttle = damp(f.throttle, clamp(0.55 + (this.want - this.speed) * 0.06 + this.climb * 3), 1.2, dt);
  }

  /** Nose attitude: path angle plus the angle of attack the wing needs at this speed. */
  attitude(dt) {
    const f = this.craft.flight, s = f.spec, V = Math.max(1, this.speed);
    let aoa = 0;
    if (V > 12 && !this.roll) {
      const CL = (s.mass * G * Math.min(2, 1 / Math.cos(this.bank))) / (0.6 * V * V * s.S);
      aoa = clamp((CL - s.CL0 - f.flaps * s.flapCL) / s.CLa, -0.04, s.stall);
    }
    if (this.roll) aoa = this.rotated ? smooth(0, 1.2, this.rotated) * 0.12 : 0;
    this.aoa = dt ? damp(this.aoa || 0, aoa, 2.2, dt) : aoa;
    f.alpha = this.aoa;
    _q0.copy(f.q);
    _y.set(0, 1, 0);
    f.q.setFromAxisAngle(_y, -this.heading).multiply(_q.setFromAxisAngle(_x, this.climb + this.aoa)).multiply(_q.setFromAxisAngle(_z, -this.bank));
    if (dt) {
      // Body rates, so passengers feel the motion and the handover is seamless
      _q.copy(_q0).invert().multiply(f.q);
      const k = (_q.w < 0 ? -2 : 2) / dt;
      f.w.set(_q.x * k, _q.y * k, _q.z * k);
    }
  }
}
const _d = new V3(), _a = new V3(), _b = new V3(), _v0 = new V3(), _x = new V3(1, 0, 0), _y = new V3(0, 1, 0), _z = new V3(0, 0, 1);
const _q = new Q4(), _q0 = new Q4();
