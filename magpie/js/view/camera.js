// The camera operator. Close on foot, wide on the line, far behind an aircraft, inside the
// cockpit, or on rails for title and landing shots. It never goes through a wall.
import { THREE, V3, Q4, DEG, clamp, lerp, damp, smooth, angleTo, UP } from '../core/math.js';
import { headingYaw } from '../actors/player.js';

export class Rig {
  constructor(camera, world) {
    this.cam = camera;
    this.world = world;
    this.pos = new V3();
    this.look = new V3();
    this.up = new V3(0, 1, 0);
    this.dist = 4;
    this.side = 0.5;
    this.fov = 62;
    this.trauma = 0;
    this.rumble = 0;
    this.t = 0;
    this.orbit = { yaw: 0, pitch: 0, idle: 9 };
    this.q = new Q4();
    this.cockpit = false;
    this.landing = false; // set when there is a runway to look at
    this.lift = 0;
    this.dropping = null; // where cargo let go now would land, while there is some to drop
    this.tilt = 0;
    this.cine = null;
    this.step = 0;
    this.reduced = false;
    this.blend = 1;
    this.head = new V3();
    this.quat = new Q4();
  }
  shake(k) {
    this.trauma = Math.min(1, this.trauma + k);
  }
  /** Cut to a scripted shot: fn(t, out) fills out.pos, out.look, out.fov. */
  play(fn) {
    this.cine = fn;
    this.cineT = 0;
  }
  stop(blend = 0) {
    if (!this.cine) return;
    this.cine = null;
    this.blend = blend ? 0 : 1;
    this.blendRate = blend ? 1 / blend : 1;
    this.from = { pos: this.pos.clone(), quat: this.cam.quaternion.clone(), fov: this.cam.fov };
  }

  update(dt, player, input) {
    this.t += dt;
    const c = this.cam;
    if (this.cine) {
      this.cineT += dt;
      const o = _o;
      o.up.copy(UP);
      o.fov = 50;
      this.cine(this.cineT, o);
      this.pos.copy(o.pos);
      c.position.copy(o.pos);
      c.up.copy(o.up);
      c.lookAt(o.look);
      this.setFov(o.fov);
      this.finish(dt, 0.25);
      return;
    }
    if (player.state === 'seat') this.fly(dt, player, input);
    else this.follow(dt, player, input);
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt * this.blendRate);
      const k = smooth(0, 1, this.blend);
      c.position.lerpVectors(this.from.pos, this.pos, k);
      _q.copy(this.from.quat).slerp(c.quaternion, k);
      c.quaternion.copy(_q);
      this.setFov(lerp(this.from.fov, c.fov, k));
    }
    this.finish(dt, 1);
  }

  /** Third person on foot, on the line, gliding, under a canopy. */
  follow(dt, p, input) {
    const s = p.state, base = p.base, inside = p.inside, speed = p.vel.length(), craft = base || p.hook.craft;
    // Mouse and stick
    const inv = input.invert ? -1 : 1;
    p.camYaw -= input.look.x;
    p.camPitch = clamp(p.camPitch - input.look.y * inv, -1.35, 1.2);
    this.orbit.idle = 9;
    this.orbit.yaw = this.orbit.pitch = 0;
    this.quatReady = false;

    let dist = 3.7, side = 0.52, rise = 0.62, fov = 62;
    if (s === 'air') (dist = 4.6), (fov = lerp(64, 78, smooth(12, 50, speed)));
    if (s === 'line') (dist = lerp(5.4, 7.4, smooth(8, 40, p.hook.craft ? 30 : speed))), (side = 0.35), (fov = lerp(66, 82, smooth(8, 40, p.hook.craft ? speed * 0.5 : speed)));
    if (s === 'glide') (dist = 5.4), (side = 0), (rise = 0.9), (fov = lerp(68, 88, smooth(20, 62, speed)));
    if (s === 'chute') (dist = 9.5), (side = 0), (rise = 1.6), (fov = 66);
    if (s === 'swim') (dist = 4.4), (rise = 0.9);
    if (s === 'climb') dist = 4.4;
    if (base) (dist = inside ? 2.5 : 4.5), (fov = inside ? 70 : 66), (side = inside ? 0.34 : 0.5);
    if (p.health <= 0) (dist = 6), (side = 0);
    this.dist = damp(this.dist, dist, 3.2, dt);
    this.side = damp(this.side, side, 4, dt);
    this.rise = damp(this.rise ?? rise, rise, 4, dt);
    this.step = damp(this.step, 0, 9, dt);
    if (p.stepped) {
      this.step -= p.stepped;
      p.stepped = 0;
    }

    // Lean with whatever we are standing on, but keep the horizon readable
    _u.copy(UP);
    if (base) _u.lerp(_a.set(0, 1, 0).applyQuaternion(base.q), 0.45).normalize();
    else if (s === 'glide' && !this.reduced) _u.addScaledVector(_a.set(Math.cos(p.heading), 0, -Math.sin(p.heading)), p.bank * 0.22).normalize();
    else if (s === 'line' && !p.hook.craft && !this.reduced) {
      _a.set(Math.cos(p.camYaw), 0, -Math.sin(p.camYaw));
      _u.addScaledVector(_a, clamp(p.vel.dot(_a) * 0.006, -0.16, 0.16)).normalize();
    }
    this.up.lerp(_u, 1 - Math.exp(-6 * dt)).normalize();

    const dir = p.camDir(_d), right = _r.crossVectors(dir, this.up).normalize();
    const pivot = _p.copy(p.pos).addScaledVector(this.up, this.rise + this.step);
    // Near the ground, looking up from below: come in closer rather than under the floor
    const want = _w.copy(pivot).addScaledVector(right, this.side).addScaledVector(dir, -this.dist).addScaledVector(this.up, 0.12);
    const k = this.clear(pivot, want, craft, base);
    this.pull = k < (this.pull ?? 1) ? k : damp(this.pull ?? 1, k, 4, dt);
    this.pos.lerpVectors(pivot, want, this.pull);
    const g = this.world.ground(this.pos.x, this.pos.z) + 0.35;
    if (this.pos.y < g) this.pos.y = g;
    const c = this.cam;
    c.position.copy(this.pos);
    c.up.copy(this.up);
    c.lookAt(_a.copy(this.pos).addScaledVector(dir, 10));
    this.setFov(damp(c.fov, this.widen(fov), 4, dt));
    this.rumble = base && !inside ? clamp(base.speed / 80) * 0.5 : s === 'glide' ? smooth(30, 60, speed) * 0.6 : s === 'air' ? smooth(25, 55, speed) * 0.5 : 0;
  }

  /** How far from the pivot toward `to` the camera can go: 0..1 */
  clear(from, to, craft, base) {
    _c.subVectors(to, from);
    const len = _c.length();
    _c.multiplyScalar(1 / len);
    let t = len;
    if (!base || !this.insideOf(base)) {
      const h = this.world.solids.raycast(from, _c, len + 0.3, 0.12);
      if (h) t = Math.min(t, h.t - 0.25);
    }
    if (craft && !craft.gone) {
      craft.toLocal(from, _e);
      craft.dirToLocal(_c, _f);
      const h = craft.solids.raycast(_e, _f, len + 0.3, 0.1, (s) => s.strut || (base && s.wing && !base.model.inside));
      if (h) t = Math.min(t, h.t - 0.22);
    }
    const g = this.world.terrain?.raycast(from, _c, len + 0.4);
    if (g < t + 0.4) t = Math.min(t, g - 0.4);
    return clamp(t / len, 0.12, 1);
  }
  insideOf(c) {
    return c.model?.inside;
  }

  /** Behind an aircraft, or in its left-hand seat. */
  fly(dt, p, input) {
    const c = this.cam, craft = p.base, f = craft.flight, o = this.orbit, inv = input.invert ? -1 : 1, size = craft.model.size;
    if (Math.abs(input.look.x) + Math.abs(input.look.y) > 0.0005) o.idle = 0;
    else o.idle += dt;
    o.yaw = o.yaw - input.look.x;
    o.pitch = clamp(o.pitch - input.look.y * inv, -1.2, 1.2);
    if (o.idle > 1.6) {
      o.yaw = damp(angleTo(0, o.yaw), 0, 2.2, dt);
      o.pitch = damp(o.pitch, 0, 2.2, dt);
    }
    if (this.cockpit) {
      o.yaw = clamp(o.yaw, -2.2, 2.2);
      // The pilot's head sways against the turn and the bumps.
      craft.dirToLocal(_a.copy(craft.accel), _a);
      this.head.lerp(_b.set(clamp(-_a.x * 0.006, -0.05, 0.05), clamp(-_a.y * 0.005, -0.05, 0.05), clamp(-_a.z * 0.008, -0.07, 0.07)), 1 - Math.exp(-5 * dt));
      craft.toWorld(_a.copy(craft.model.eye).add(this.head), this.pos);
      c.position.copy(this.pos);
      _e2.set(o.pitch - 0.1, o.yaw, 0, 'YXZ');
      c.quaternion.copy(craft.q).multiply(_q.setFromEuler(_e2));
      this.setFov(damp(c.fov, this.widen(68), 5, dt));
      this.rumble = 0.25 + clamp(f.speed / f.spec.vne) * 0.3 + f.stalled;
      return;
    }
    // Chase: follows heading and pitch closely, bank loosely
    const yaw = headingYaw(craft.q), pitch = f.pitch, ground = f.onGround;
    _e2.set(ground ? 0 : clamp(pitch * 0.75, -0.9, 0.6), yaw, -f.bank * (this.reduced ? 0 : 0.3), 'YXZ');
    _q.setFromEuler(_e2);
    if (!this.quatReady) {
      this.quat.copy(_q);
      this.quatReady = true;
    }
    this.quat.slerp(_q, 1 - Math.exp(-3.4 * dt));
    // Coming in to land, look over the tail so the runway stays in sight
    const down = this.landing || f.flapTarget > 0.3 ? 1 : 0;
    this.lift = damp(this.lift, down, 1.1, dt);
    _e2.set(o.pitch - 0.075 - 0.135 * this.lift, o.yaw, 0, 'YXZ');
    _q2.copy(this.quat).multiply(_q.setFromEuler(_e2));
    const dist = size * 1.72 + 5 + clamp((f.thrust || 0) / (f.spec.mass * 9.8)) * size * 0.3 + (this.world.flyZoom || 0);
    this.dist = damp(this.dist, dist, 2.4, dt);
    _d.set(0, 0, 1).applyQuaternion(_q2);
    _u.set(0, 1, 0).applyQuaternion(_q2);
    const pivot = _p.copy(craft.pos).addScaledVector(_u, size * (0.24 + 0.1 * this.lift));
    this.pos.copy(pivot).addScaledVector(_d, this.dist);
    const g = this.world.ground(this.pos.x, this.pos.z) + 1.4;
    if (this.pos.y < g) this.pos.y = g;
    c.position.copy(this.pos);
    c.up.copy(_u);
    c.lookAt(_a.copy(pivot).addScaledVector(_d, -size));
    // An airdrop is aimed at the ground: tip the picture down without moving the aircraft in front of it
    // in it, as far as it takes to see where the cargo would land
    let tip = 0;
    if (this.dropping) {
      _c.subVectors(this.dropping, this.pos).applyQuaternion(_q.copy(c.quaternion).invert());
      tip = clamp(Math.atan2(-_c.y, -_c.z) - Math.atan(Math.tan((c.fov / 2) * DEG) * (c.aspect < 1 ? 0.5 : 0.74)), 0.1, 0.34);
    }
    this.tilt = damp(this.tilt, tip, 1.4, dt);
    if (this.tilt > 0.002) c.quaternion.multiply(_q.setFromAxisAngle(_a.set(1, 0, 0), -this.tilt));
    this.setFov(damp(c.fov, this.widen(lerp(56, 70, smooth(f.spec.vr, f.spec.vne, f.speed))), 3, dt));
    this.rumble = clamp(f.speed / f.spec.vne) * 0.12 + f.stalled * 0.8 + (ground ? clamp(f.speed / 40) * 0.3 : 0);
  }
  /** Tall screens need a wider lens to see the same width. */
  widen(fov) {
    const a = this.cam.aspect;
    if (a >= 1.2) return fov;
    const h = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * 1.2);
    return Math.min(98, ((2 * Math.atan(Math.tan(h / 2) / Math.max(0.42, a))) * 180) / Math.PI);
  }
  setFov(f) {
    if (Math.abs(this.cam.fov - f) < 0.01) return;
    this.cam.fov = f;
    this.cam.updateProjectionMatrix();
  }
  finish(dt, k) {
    this.trauma = Math.max(0, this.trauma - dt * 1.3);
    const s = this.reduced ? 0 : (this.trauma * this.trauma * 0.075 + this.rumble * 0.0022) * k, t = this.t;
    if (s > 1e-5) {
      _e2.set((Math.sin(t * 37) + Math.sin(t * 61 + 1)) * s, (Math.sin(t * 43 + 2) + Math.sin(t * 71)) * s, (Math.sin(t * 29) + Math.sin(t * 53 + 3)) * s * 0.7);
      this.cam.quaternion.multiply(_q.setFromEuler(_e2));
    }
    this.cam.updateMatrixWorld(true);
  }
}
const _o = { pos: new V3(), look: new V3(), up: new V3(0, 1, 0), fov: 50 };
const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _e = new V3(), _f = new V3(), _p = new V3(), _r = new V3(), _u = new V3(), _w = new V3();
const _q = new Q4(), _q2 = new Q4(), _e2 = new THREE.Euler();
