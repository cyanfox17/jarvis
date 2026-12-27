// Flight. Six degrees of freedom from aerodynamic coefficients: lift that stalls, drag that
// grows with lift, engines that take time to spool, springs in the undercarriage.
// A fly-by-wire layer turns stick input into rates, limited by what the tail can really do.
import { V3, Q4, clamp, lerp, damp, move, smooth, DEG } from '../core/math.js';

const G = 9.81;

export const SPECS = {
  pelican: {
    name: 'Pelican', mass: 5000, S: 39, b: 20, c: 2, I: [21000, 38000, 24000], // roll, yaw, pitch
    CL0: 0.34, CLa: 5.0, stall: 15.5 * DEG, flapCL: 0.95, CD0: 0.034, k: 0.046, flapCD: 0.06, gearCD: 0,
    power: 2 * 640e3, static: 24500, spool: 1.1, engines: [-2.75, 2.75], jet: false,
    rate: [1.25, 0.62, 0.5], ctl: [0.055, 0.032, 1.25], // roll, yaw, pitch authority
    gear: [[0, -1.98, -5.0], [1.86, -1.98, 0.55], [-1.86, -1.98, 0.55]], fixedGear: true, sink: 4.6,
    probes: [[0, -0.4, -6.6], [0, 0.7, 8.6], [10, 1.5, -0.4], [-10, 1.5, -0.4], [0, -0.9, 1], [0, 4.1, 8.2]],
    vr: 36, vapp: 38, vne: 118, cruise: 72, roll: 0.03,
  },
  heron: {
    name: 'Heron', mass: 52000, S: 162, b: 39.2, c: 4.3, I: [1.35e6, 3.1e6, 1.95e6],
    CL0: 0.32, CLa: 5.1, stall: 15 * DEG, flapCL: 1.15, CD0: 0.028, k: 0.044, flapCD: 0.07, gearCD: 0.02,
    power: 4 * 3900e3, static: 262000, spool: 1.5, engines: [-10.1, -5.2, 5.2, 10.1], jet: false,
    rate: [0.8, 0.42, 0.34], ctl: [0.05, 0.034, 1.3],
    gear: [[0, -3.42, -10.9], [2.1, -3.55, 0.75], [-2.1, -3.55, 0.75]], sink: 4.2,
    probes: [[0, -1.2, -14.4], [0, 2.4, 16.2], [19.6, 2.9, -0.2], [-19.6, 2.9, -0.2], [0, -2.1, 2], [0, 9.3, 15]],
    vr: 52, vapp: 57, vne: 185, cruise: 110, roll: 0.022,
  },
  gannet: {
    name: 'Gannet', mass: 118000, S: 290, b: 44, c: 6.9, I: [6.4e6, 14e6, 9e6],
    CL0: 0.3, CLa: 5.0, stall: 15.5 * DEG, flapCL: 1.25, CD0: 0.019, k: 0.046, flapCD: 0.055, gearCD: 0.016,
    thrust: 4 * 172e3, spool: 2.6, engines: [-12.8, -7, 7, 12.8], jet: true,
    rate: [0.62, 0.36, 0.28], ctl: [0.046, 0.036, 1.3],
    gear: [[0, -4.28, -16.4], [2.7, -4.3, 1.2], [-2.7, -4.3, 1.2]], sink: 4.0,
    probes: [[0, -0.7, -21.3], [0, 2.5, 23], [22, 1.5, 5.5], [-22, 1.5, 5.5], [0, -2.7, 0], [0, 10.8, 22]],
    vr: 62, vapp: 66, vne: 230, cruise: 135, roll: 0.02,
  },
};

export class Flight {
  constructor(kind) {
    this.spec = SPECS[kind];
    this.kind = kind;
    this.pos = new V3();
    this.q = new Q4();
    this.vel = new V3();
    this.w = new V3(); // body rates about x (pitch up +), y (yaw left +), z (roll left +)
    this.throttle = 0;
    this.spool = this.spec.engines.map(() => 0);
    this.engineOk = this.spec.engines.map(() => 1);
    this.flapTarget = 0;
    this.flaps = 0;
    this.gearTarget = 1;
    this.gear = 1;
    this.surf = { ail: 0, elev: 0, rud: 0 };
    this.pathHold = null;
    this.hyd = 1; // hydraulic health: lower means heavier, slower controls
    this.reset();
  }
  reset() {
    this.alpha = this.beta = 0;
    this.load = 1;
    this.onGround = false;
    this.wheels = 0;
    this.airTime = 0;
    this.stalled = 0;
    this.events = [];
    this.w.set(0, 0, 0);
    this.pathHold = null;
  }

  /** Places the aircraft: heading in degrees, speed in m/s along the nose. */
  place(pos, heading, speed = 0, pitch = 0) {
    this.reset();
    this.pos.copy(pos);
    this.q.setFromAxisAngle(_up, -heading * DEG).multiply(_q.setFromAxisAngle(_x, pitch));
    this.vel.set(0, 0, -speed).applyQuaternion(this.q);
  }
  setPower(t) {
    this.throttle = t;
    this.spool.fill(t);
  }

  /** Throttle and spool that hold the present speed on a climb angle. Used when control changes hands. */
  trim(climb = 0) {
    const s = this.spec, V = Math.max(20, this.speed), qd = 0.6 * V * V, W = s.mass * G, CL = W / (qd * s.S);
    const CD = s.CD0 + s.k * CL * CL + s.flapCD * this.flaps + s.gearCD * this.gear;
    const max = s.jet ? s.thrust * (1 - 0.0011 * V) : Math.min(s.static, (0.82 * s.power) / V);
    const live = Math.max(0.25, this.engineOk.reduce((a, b) => a + b, 0) / this.engineOk.length);
    this.setPower(clamp(((CD * qd * s.S + W * Math.sin(climb)) / max / live - 0.06) / 0.94, 0.05, 1));
  }

  get speed() {
    return this.vel.length();
  }
  forward(o = new V3()) {
    return o.set(0, 0, -1).applyQuaternion(this.q);
  }
  get bank() {
    // Right wing down is positive.
    _a.set(1, 0, 0).applyQuaternion(this.q);
    _b.set(0, 1, 0).applyQuaternion(this.q);
    return Math.atan2(-_a.y, _b.y);
  }
  get pitch() {
    return Math.asin(clamp(this.forward(_a).y, -1, 1));
  }
  get heading() {
    this.forward(_a);
    return ((Math.atan2(_a.x, -_a.z) / DEG) + 360) % 360;
  }
  /** Stall speed now, in m/s, for the current flap setting. */
  get vs() {
    const s = this.spec, cl = s.CL0 + s.CLa * s.stall + s.flapCL * this.flaps;
    return Math.sqrt((2 * s.mass * G) / (1.2 * s.S * cl));
  }

  /**
   * One physics step. input: { pitch, roll, yaw } in -1..1 (pitch + is nose up, roll + is right),
   * { throttle } change per second, { brake } 0..1. env: { ground(x,z), wind?, wet?(x,z) }.
   */
  step(dt, input, env) {
    const s = this.spec, m = s.mass;
    this.throttle = clamp(this.throttle + (input.throttle || 0) * dt);
    this.flaps = move(this.flaps, this.flapTarget, dt * 0.35);
    this.gear = s.fixedGear ? 1 : move(this.gear, this.gearTarget, dt * 0.45);
    for (let i = 0; i < this.spool.length; i++) this.spool[i] = damp(this.spool[i], this.engineOk[i] ? lerp(0.06, 1, this.throttle) : 0, 1 / s.spool, dt);

    // Air relative to the aircraft, in body axes
    _wind.copy(env.wind || _zero);
    _inv.copy(this.q).invert();
    _vb.copy(this.vel).sub(_wind).applyQuaternion(_inv);
    const V = Math.max(0.5, _vb.length()), u = -_vb.z, rho = 1.225 * Math.exp(-this.pos.y / 9500), qd = 0.5 * rho * V * V;
    const alpha = Math.atan2(-_vb.y, Math.max(0.1, u)), beta = Math.asin(clamp(_vb.x / V, -1, 1));
    const live = smooth(2, 14, V); // coefficients mean nothing when barely moving
    this.alpha = alpha;
    this.beta = beta;

    // Lift with a stall, drag with a price for lift
    const over = smooth(s.stall, s.stall + 7 * DEG, Math.abs(alpha));
    this.stalled = over * smooth(8, 20, V) * (this.onGround ? 0 : 1);
    const flapK = this.flaps * s.flapCL;
    let CL = (s.CL0 + s.CLa * alpha + flapK) * (1 - over) + over * (0.95 * Math.sin(2 * alpha) + flapK * 0.3);
    const agl = Math.max(0.5, this.pos.y - env.ground(this.pos.x, this.pos.z)), ge = agl / s.b;
    const cushion = 1 - Math.exp(-3.2 * ge - 0.28); // ground effect trims induced drag near the runway
    let CD = s.CD0 + s.k * CL * CL * cushion + s.flapCD * this.flaps + s.gearCD * this.gear + over * 0.95 * Math.sin(alpha) ** 2 + 0.6 * beta * beta;
    if (V > s.vne) CD += ((V - s.vne) / s.vne) * 0.5;
    // Lift dumpers: braking puts the weight on the wheels
    this.dump = move(this.dump || 0, this.onGround && input.brake ? 1 : 0, dt * 1.6);
    CL *= live * (1 - 0.7 * this.dump);
    CD += 0.06 * this.dump;
    const CY = -0.75 * beta * live;
    _drag.copy(_vb).multiplyScalar(-1 / V);
    _lift.set(0, -_vb.z, _vb.y); // perpendicular to the airflow in the aircraft's plane of symmetry
    _lift.multiplyScalar(1 / Math.max(0.1, _lift.length()));
    _F.copy(_lift).multiplyScalar(CL * qd * s.S).addScaledVector(_drag, CD * qd * s.S);
    _F.x += CY * qd * s.S;

    // Engines
    let thrust = 0, yawT = 0;
    for (let i = 0; i < this.spool.length; i++) {
      const p = this.spool[i], share = 1 / this.spool.length;
      const t = s.jet ? s.thrust * share * p * (1 - 0.0011 * Math.min(V, 250)) * (rho / 1.225) ** 0.7
        : Math.min(s.static, (0.82 * s.power) / Math.max(20, V)) * share * p * (0.35 + 0.65 * (rho / 1.225));
      if (!this.engineOk[i]) thrust -= (s.jet ? 0.0085 : 0.0185) * qd * s.S * share; // a dead engine is only drag
      thrust += t;
      yawT += t * s.engines[i];
    }
    _F.z -= thrust;
    this.thrust = thrust;

    // Natural moments: weathervane, damping, dihedral
    const cp = s.c * qd * s.S, cb = s.b * qd * s.S, iv = 1 / (2 * V);
    let Mx = cp * (-0.9 * (alpha - 0.02 - this.flaps * 0.03) * (1 + over) - 15 * this.w.x * s.c * iv) * live;
    let My = cb * (-0.09 * beta - 0.16 * this.w.y * s.b * iv) * live + yawT;
    let Mz = cb * (0.045 * beta - 0.46 * this.w.z * s.b * iv) * live;

    // Pilot assist: hold what was asked for, within the limits of the surfaces
    const bank = this.bank, pit = this.pitch, stick = input.pitch || 0, ail = input.roll || 0, k = this.hyd;
    const vf = clamp(V / (this.vs * 1.45), 0.25, 1);
    let rollRate = ail * s.rate[0] * vf;
    if (!ail && !input.raw && !this.onGround) rollRate = clamp(-bank * 0.75, -0.35, 0.35) * (Math.abs(bank) < 1.35 ? 1 : 1.4);
    // On its wheels, left and right steer; the wings are kept level.
    if (this.onGround && !input.raw) rollRate = clamp(-bank * 3, -0.6, 0.6);
    else if (ail && !input.raw) {
      // Ease off near a steep bank so nobody rolls over by accident.
      const lim = 68 * DEG;
      if (bank * ail > 0) rollRate *= smooth(lim, lim * 0.72, Math.abs(bank));
    }
    // Pulling round a turn needs the nose lifted in body axes
    const turn = Math.abs(bank) < 1.4 ? (G / Math.max(25, V)) * Math.tan(clamp(bank, -1.25, 1.25)) : 0;
    let pitchRate = stick * s.rate[2] * vf + (this.onGround ? 0 : turn * Math.sin(bank) * 0.98);
    if (!stick && !this.onGround && !input.raw) {
      // Hands off: keep the climb or descent angle you left it at.
      const path = Math.asin(clamp(this.vel.y / V, -1, 1));
      if (this.pathHold === null) this.pathHold = clamp(path, -0.35, 0.3);
      const want = this.pathHold + clamp(alpha, -0.05, s.stall * 0.8) * Math.cos(bank);
      pitchRate += clamp((want - pit) * 1.5, -0.2, 0.2) * Math.cos(bank);
      if (V < this.vs * 1.18) this.pathHold = Math.min(this.pathHold, damp(this.pathHold, -0.06, 1.2, dt));
    } else this.pathHold = null;
    // Alpha limit: the stick gets heavy before the wing quits
    const room = (s.stall * 1.02 - alpha) / (4 * DEG);
    if (!input.raw && pitchRate > 0) pitchRate = Math.min(pitchRate, Math.max(-0.1, room * 0.22));
    // Attitude limit: no hauling the nose to the sky until the speed is gone
    if (!input.raw && !this.onGround) {
      const top = lerp(s.stall * 0.95, 0.62, smooth(this.vs * 1.05, this.vs * 1.9, V));
      pitchRate = Math.min(pitchRate, clamp((top - pit) * 1.6, -0.35, 9));
      pitchRate = Math.max(pitchRate, clamp((-0.85 - pit) * 1.6, -9, 0.35));
    }
    const yawRate = (input.yaw || 0) * -0.22 * vf + (this.onGround ? 0 : -turn * Math.cos(bank));
    const cmd = (want, rate, I, natural, power, lag, cur) => {
      const need = ((want - rate) * 5.5 * I - natural) / Math.max(1, power);
      return damp(cur, clamp(need, -1, 1), lag, dt);
    };
    const pE = cp * s.ctl[2], pA = cb * s.ctl[0], pR = cb * s.ctl[1] + 1;
    this.surf.elev = cmd(pitchRate, this.w.x, s.I[2], Mx, pE, 9 * k, this.surf.elev);
    this.surf.ail = cmd(-rollRate, this.w.z, s.I[0], Mz, pA, 9 * k, this.surf.ail);
    const rudWant = this.onGround ? (input.yaw || 0) * -1 : clamp(cmd(yawRate, this.w.y, s.I[1], My, pR, 60, this.surf.rud) , -1, 1);
    this.surf.rud = damp(this.surf.rud, rudWant, 7 * k, dt);
    Mx += this.surf.elev * pE * (0.35 + 0.65 * k);
    Mz += this.surf.ail * pA * (0.35 + 0.65 * k);
    My += this.surf.rud * pR * (0.35 + 0.65 * k);

    // Buffet and wing drop in the stall
    if (this.stalled > 0.05) {
      Mz += Math.sin(this.airTime * 2.3) * this.stalled * cb * 0.012;
      Mx += Math.sin(this.airTime * 31) * this.stalled * cp * 0.05;
    }

    _acc.copy(_F).applyQuaternion(this.q).multiplyScalar(1 / m);
    this.load = _F.y / (m * G);
    _acc.y -= G;

    // Undercarriage
    this.wheels = 0;
    _T.set(0, 0, 0);
    // Steering: a turn the tyres can hold, or the heading kept when nobody is steering
    const span = s.gear[1][2] - s.gear[0][2], hand = input.yaw || input.roll || 0;
    let turnWant = 0;
    if (this.onGround && !input.raw) {
      if (hand) (turnWant = -hand * Math.min((V * 0.9) / span, 2.7 / V)), (this.track = null);
      else {
        this.track ??= this.heading;
        turnWant = clamp((((this.heading - this.track + 540) % 360) - 180) * DEG * 0.9, -0.1, 0.1);
      }
      My += (turnWant - this.w.y) * s.I[1] * 4 * smooth(0.5, 4, V);
    } else this.track = null;
    if (this.gear > 0.9) {
      const kS = (m * G) / 0.55, cS = 2 * 0.55 * Math.sqrt(kS * m / 3) * 0.75;
      for (let i = 0; i < 3; i++) {
        const g = s.gear[i];
        _r.set(g[0], g[1], g[2]).applyQuaternion(this.q);
        _p.copy(this.pos).add(_r);
        const depth = env.ground(_p.x, _p.z) - _p.y;
        if (depth <= 0) continue;
        this.wheels++;
        _wv.crossVectors(_ww.copy(this.w).applyQuaternion(this.q), _r).add(this.vel);
        const N = Math.max(0, kS * Math.min(depth, 0.7) * (i ? 1 : 0.6) - cS * _wv.y);
        // Wheel directions on the ground; the nose wheel steers.
        this.forward(_fd);
        _fd.y = 0;
        _fd.normalize();
        if (!i) _fd.applyAxisAngle(_up, input.raw ? -hand * 0.05 : clamp(Math.atan((turnWant * span) / Math.max(1, V)), -0.75, 0.75));
        _sd.set(-_fd.z, 0, _fd.x);
        const vL = _wv.dot(_fd), vS = _wv.dot(_sd);
        const soft = env.soft ? env.soft(_p.x, _p.z) : 0;
        const fr = N * (s.roll + soft + (i ? (input.brake || 0) * 0.42 : 0));
        _f.set(0, N, 0).addScaledVector(_fd, -fr * clamp(vL * 1.2, -1, 1)).addScaledVector(_sd, -clamp(vS * 0.9, -1, 1) * N * 0.42); // skids before it tips
        _acc.addScaledVector(_f, 1 / m);
        _T.add(_wv.crossVectors(_r, _f));
      }
    }
    const was = this.onGround;
    this.onGround = this.wheels > 0;
    if (this.onGround) {
      if (!was && this.airTime > 1.5) this.events.push({ type: 'touch', sink: -this.vel.y, speed: V, bank, airTime: this.airTime });
      if (was || this.wheels > 1) this.airTime = Math.min(this.airTime, 1);
      if (this.wheels > 1) this.airTime = 0;
    } else {
      if (was && V > 20) this.events.push({ type: 'liftoff' });
      this.airTime += dt;
    }
    _T.applyQuaternion(_inv);

    // Integrate
    this.vel.addScaledVector(_acc, dt);
    this.pos.addScaledVector(this.vel, dt);
    this.accel = this.accel || new V3();
    this.accel.copy(_acc);
    this.w.x += ((Mx + _T.x) / s.I[2]) * dt;
    this.w.y += ((My + _T.y) / s.I[1]) * dt;
    this.w.z += ((Mz + _T.z) / s.I[0]) * dt;
    if (this.onGround && V < 3) this.w.multiplyScalar(1 - 3 * dt);
    this.w.clampLength(0, 3);
    _dq.set(this.w.x * dt * 0.5, this.w.y * dt * 0.5, this.w.z * dt * 0.5, 0);
    _q.copy(this.q).multiply(_dq);
    this.q.set(this.q.x + _q.x, this.q.y + _q.y, this.q.z + _q.z, this.q.w + _q.w).normalize();

    // Anything but a wheel touching the ground is a crash
    for (const pr of s.probes) {
      _p.set(pr[0], pr[1], pr[2]).applyQuaternion(this.q).add(this.pos);
      const gy = env.ground(_p.x, _p.z);
      if (_p.y < gy - 0.12) {
        this.events.push({ type: 'strike', at: _p.clone(), speed: V, water: gy < 0.2 });
        break;
      }
    }
    const bellyLow = this.pos.y + s.gear[1][1] * 0.6 < env.ground(this.pos.x, this.pos.z);
    if (this.gear < 0.9 && bellyLow) this.events.push({ type: 'strike', at: this.pos.clone(), speed: V, water: env.ground(this.pos.x, this.pos.z) < 0.2 });
  }
}

const _up = new V3(0, 1, 0), _x = new V3(1, 0, 0), _zero = new V3();
const _q = new Q4(), _dq = new Q4(), _inv = new Q4();
const _a = new V3(), _b = new V3(), _vb = new V3(), _F = new V3(), _T = new V3(), _acc = new V3(), _drag = new V3(), _lift = new V3(), _wind = new V3();
const _r = new V3(), _p = new V3(), _wv = new V3(), _ww = new V3(), _fd = new V3(), _sd = new V3(), _f = new V3();
