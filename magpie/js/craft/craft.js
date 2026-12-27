// An aircraft in the world: its model, its flight model, its AI pilot, and the maths for
// standing on it while it moves.
import { THREE, V3, Q4, clamp, damp, lerp } from '../core/math.js';
import { MAKERS } from './models.js';
import { Flight } from './flight.js';
import { Pilot } from './pilot.js';

export class Craft {
  constructor(kind, scene, opts = {}) {
    this.kind = kind;
    this.model = MAKERS[kind](opts);
    this.solids = this.model.solids;
    this.flight = new Flight(kind);
    this.pilot = new Pilot(this);
    this.mode = 'parked'; // parked | ai | fly | wreck
    this.pos = this.flight.pos;
    this.q = this.flight.q;
    this.vel = this.flight.vel;
    this.inv = new Q4();
    this.omega = new V3(); // world-space angular velocity
    this.accel = new V3();
    this.spin = 0;
    this.time = Math.random() * 9;
    this.ramp = 0;
    this.rampTarget = 0;
    this.damage = 0;
    this.state = { ail: 0, elev: 0, rud: 0, flaps: 0, gear: 1, ramp: 0, spin: 0, rpm: [0, 0, 0, 0], time: 0 };
    this.scene = scene;
    this.model.group.matrixAutoUpdate = false;
    scene?.add(this.model.group);
    this.sync();
  }
  get name() {
    return this.model.name;
  }
  get speed() {
    return this.flight.speed;
  }
  dispose() {
    this.gone = true;
    this.scene?.remove(this.model.group);
    this.model.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
    });
  }

  /** Sits it on the ground, engines off. */
  park(x, y, z, heading) {
    const f = this.flight;
    f.place(_p.set(x, y - f.spec.gear[1][1] - 0.12, z), heading, 0);
    f.setPower(0);
    f.spool.fill(0);
    f.gear = f.gearTarget = 1;
    this.mode = 'parked';
    this.pilot.heading = (heading * Math.PI) / 180;
    this.pilot.speed = 0;
    this.sync();
    return this;
  }

  step(dt, input, env) {
    const f = this.flight;
    this.time += dt;
    this.ramp = damp(this.ramp, this.rampTarget, 1.6, dt);
    if (this.mode === 'ai') this.pilot.step(dt, env);
    else if (this.mode === 'fly') f.step(dt, input, env);
    else if (this.mode === 'parked') {
      f.vel.set(0, 0, 0);
      f.w.set(0, 0, 0);
      f.spool.forEach((s, i) => (f.spool[i] = damp(s, this.idle ? 0.1 : 0, 0.8, dt)));
    }
    this.accel.copy(f.accel || _zero);
    if (this.mode === 'parked') this.accel.set(0, 0, 0);
    this.spin += f.spool[0] * dt * 62;
    this.sync();
  }
  sync() {
    this.inv.copy(this.q).invert();
    this.omega.copy(this.flight.w).applyQuaternion(this.q);
  }

  /** Copies the state to what is drawn. */
  draw() {
    const g = this.model.group, f = this.flight, s = this.state;
    g.matrix.compose(this.pos, this.q, _one);
    g.matrixWorldNeedsUpdate = true;
    s.ail = f.surf.ail * -1;
    s.elev = f.surf.elev;
    s.rud = f.surf.rud * -1;
    s.flaps = f.flaps;
    s.gear = f.gear;
    s.ramp = this.ramp;
    s.spin = this.spin;
    s.time = this.time;
    for (let i = 0; i < 4; i++) s.rpm[i] = f.spool[i] ?? f.spool[0];
    this.model.pose(s);
  }

  toLocal(p, out = new V3()) {
    return out.copy(p).sub(this.pos).applyQuaternion(this.inv);
  }
  toWorld(p, out = new V3()) {
    return out.copy(p).applyQuaternion(this.q).add(this.pos);
  }
  dirToLocal(v, out = new V3()) {
    return out.copy(v).applyQuaternion(this.inv);
  }
  dirToWorld(v, out = new V3()) {
    return out.copy(v).applyQuaternion(this.q);
  }
  /** Velocity of the airframe at a world-space point. */
  velAt(p, out = new V3()) {
    _r.copy(p).sub(this.pos);
    return out.crossVectors(this.omega, _r).add(this.vel);
  }

  /** The player takes the seat: hand the present motion to the flight model. */
  takeControls() {
    const f = this.flight;
    if (this.mode === 'ai') {
      f.trim(Math.asin(clamp(f.vel.y / Math.max(1, f.speed), -1, 1)));
      f.pathHold = clamp(this.pilot.climb, -0.1, 0.12);
      f.airTime = 5;
      f.onGround = false;
      f.gearTarget = f.spec.fixedGear ? 1 : 0;
    }
    f.events.length = 0;
    this.mode = 'fly';
  }

  /** Wings, nose and tail against towers, cranes, stacks and bridges. Returns the solid struck. */
  collide(solids) {
    const pr = this.flight.spec.probes;
    for (const [i, j] of [[2, 3], [0, 1], [4, 5]]) {
      this.toWorld(_p.fromArray(pr[i]), _r);
      this.toWorld(_p.fromArray(pr[j]), _d).sub(_r);
      const len = _d.length();
      const hit = solids.raycast(_r, _d.multiplyScalar(1 / len), len);
      if (hit) return { solid: hit.solid, at: _r.clone().addScaledVector(_d, hit.t) };
    }
    return null;
  }
}
const _p = new V3(), _r = new V3(), _d = new V3(), _zero = new V3(), _one = new V3(1, 1, 1);
export { THREE, lerp };
