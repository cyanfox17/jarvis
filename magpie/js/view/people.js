// Turns the simulated hero and guards into bodies: picks the movement, places the figure,
// keeps hands on the line, opens wings and canopies.
import { THREE, V3, Q4, clamp, lerp, damp, smooth, angleTo, UP } from '../core/math.js';
import { Figure } from '../actors/body.js';
import * as A from '../actors/anim.js';
import { makeLauncher, makeClaw, makeCanopy, makeGun, Line, Wingsuit } from '../actors/gear.js';
import { headingYaw } from '../actors/player.js';

const FEET = 0.92;

export class HeroView {
  constructor(scene, player) {
    this.p = player;
    this.fig = new Figure(scene, 'hero');
    this.fig.attach(makeLauncher(), 'foreL');
    this.wings = new Wingsuit(this.fig);
    this.canopy = makeCanopy();
    scene.add(this.canopy);
    this.line = new Line(scene);
    this.claw = makeClaw();
    scene.add(this.claw);
    this.q = new Q4();
    this.open = 0;
    this.t = 0;
    this.sit = 0;
  }
  get hidden() {
    return !this.fig.root.visible;
  }
  update(dt, camera, show = true) {
    const { p, fig } = this, h = p.hook, s = p.state, base = p.base;
    this.t += dt;
    const t = this.t;
    let rate = 14, up = _up.copy(UP), look = 0;
    const seat = s === 'seat';
    fig.visible = show && !seat;
    if (p.landed) p.landed.t += dt;
    const camRel = angleTo(p.yaw + (base ? headingYaw(base.q) : 0), p.camYaw);
    look = clamp(camRel, -1.1, 1.1);
    const wind = base && !p.inside ? clamp(base.speed / 62) : 0;

    // ---- which movement
    let mode = 'yaw';
    fig.pin.l = damp(fig.pin.l, 0, 12, dt);
    fig.pin.r = damp(fig.pin.r, 0, 12, dt);
    if (s === 'ground') {
      if (p.blow) {
        rate = 26;
        if (p.blow.n === 3) A.yank(fig, p.blow.k || 0);
        else A.strike(fig, p.blow.n, p.blow.k || 0);
      } else if (p.fighting) {
        if (p.runV > 0.6) {
          A.run(fig, p.phase, p.runV, 0);
          fig.set({ lx: 0.05, ly: -0.14, lz: -0.27, rx: -0.03, ry: -0.16, rz: -0.22 });
        } else A.guardUp(fig, t);
      } else if (base && !p.inside && wind > 0.25) A.brace(fig, p.phase, p.runV || 0, t, wind);
      else if (p.runV > 0.35) A.run(fig, p.phase, p.runV, p.lean || 0);
      else A.idle(fig, t, look);
      if (p.bracing) fig.set({ hy: -0.42, hp: -0.7, lx: -0.12, ly: -0.5, lz: -0.32, rx: 0.12, ry: -0.5, rz: -0.32 });
      if (p.landed && p.landed.t < 0.5) {
        const k = (1 - p.landed.t / 0.5) * p.landed.k;
        fig.add({ hy: -0.4 * k, hp: -0.35 * k, fz: -0.1 * k, gz: 0.14 * k, ly: 0.1 * k, ry: -0.06 * k });
      }
      fig.add({ np: clamp(p.camPitch * 0.4, -0.35, 0.4) });
    } else if (s === 'air') {
      const v = p.vel.y;
      if (p.was === 'ground' && p.t < 0.75 && v > -3) A.leap(fig, p.t, v);
      else A.fall(fig, t, smooth(8, 34, -v));
      if (h.state === 'flying') fig.set({ lx: 0.05, ly: 0.18, lz: -0.5 });
      rate = 9;
    } else if (s === 'line') {
      const va = h.craft ? _v.copy(p.vel).sub(h.craft.vel) : _v.copy(p.vel);
      const drive = -(va.x * Math.sin(p.yaw) + va.z * Math.cos(p.yaw));
      A.swing(fig, t, h.craft ? 9 - p.hook.dist * 0.05 : drive, p.reeling, look);
      up = p.up;
      rate = 8;
    } else if (s === 'glide') {
      A.glide(fig, t, p.bank, -p.pull * 0.6);
      mode = 'glide';
      rate = 9;
    } else if (s === 'chute') {
      A.chute(fig, t, p.turn || 0, p.flare || 0);
      const lean = (p.turn || 0) * -0.42;
      up = _up.set(Math.cos(p.yaw) * lean * -1, 1, Math.sin(p.yaw) * lean).normalize();
      rate = 6;
    } else if (s === 'climb') {
      A.climb(fig, p.climbK || 0);
      rate = 18;
    } else if (s === 'swim') {
      A.fall(fig, t * 0.6, 0.2);
      fig.add({ ly: Math.sin(t * 4) * 0.16, ry: Math.cos(t * 4) * 0.16, fz: Math.sin(t * 5) * 0.16, gz: -Math.sin(t * 5) * 0.16 });
    }
    if (p.sinceHit < 0.35) A.hurt(fig, t, 1 - p.sinceHit / 0.35);
    if (p.health <= 0 && s !== 'seat') A.dazed(fig, t, 1.2);

    // ---- where the body is
    if (mode === 'glide') {
      const c = Math.cos(p.path), aoa = 0.2 + (p.pull || 0) * 0.16;
      _y.set(-Math.sin(p.heading) * c, Math.sin(p.path), -Math.cos(p.heading) * c);
      _x.set(Math.cos(p.heading), 0, -Math.sin(p.heading));
      _z.crossVectors(_x, _y).normalize();
      // roll about the flight path, then lift the chest into the wind
      _q.setFromAxisAngle(_y, p.bank * 0.95);
      _x.applyQuaternion(_q);
      _z.applyQuaternion(_q);
      _q.setFromAxisAngle(_x, aoa);
      _y.applyQuaternion(_q);
      _z.applyQuaternion(_q);
      _m.makeBasis(_x, _y, _z);
      _q.setFromRotationMatrix(_m);
    } else {
      _q.setFromAxisAngle(UP, p.yaw);
      if (base) _q.premultiply(base.q);
      if (up !== UP && (up.x || up.z)) _q.premultiply(_q2.setFromUnitVectors(UP, up));
    }
    if (!this.ready || !base !== !this.wasBase) {
      if (!this.ready) this.q.copy(_q);
      this.ready = true;
    }
    this.wasBase = !!base;
    this.q.slerp(_q, 1 - Math.exp(-(base ? 40 : 15) * dt));
    fig.quat.copy(this.q);
    this.sit = damp(this.sit, 0, 9, dt);
    _y.set(0, 1, 0).applyQuaternion(this.q);
    const hang = s === 'line' ? 1.02 : FEET;
    fig.pos.copy(p.pos).addScaledVector(_y, -hang);
    if (this.stepSrc) fig.pos.y += this.stepSrc.step;

    // Hands on the line
    if (s === 'line') {
      _n.subVectors(h.at, p.pos).normalize();
      const grip = _g.copy(p.pos).addScaledVector(_n, 0.93);
      fig.local(grip, fig.pin.L);
      fig.local(_g.copy(p.pos).addScaledVector(_n, 0.72), fig.pin.R);
      fig.pin.l = Math.min(1, p.t * 5);
      fig.pin.r = Math.min(1, p.t * 4);
    }
    fig.update(dt, rate);

    // ---- wings, canopy, line
    this.open = damp(this.open, s === 'glide' ? 1 : 0, s === 'glide' ? 9 : 14, dt);
    this.wings.show(show && !seat ? this.open : 0);
    this.wings.update(t, clamp(p.vel.length() / 40));
    this.canopy.userData.open(show ? p.chuteK : 0);
    if (p.chuteK > 0.01) {
      this.canopy.position.copy(p.pos).addScaledVector(_y, 0.45);
      this.canopy.quaternion.copy(this.q);
    }
    if (h.state === 'idle' || !show) {
      this.line.hide();
      this.claw.visible = false;
    } else {
      const a = s === 'line' ? _g.copy(p.pos).addScaledVector(_n.subVectors(h.at, p.pos).normalize(), 1.0) : fig.joint('foreL', _g, -0.1, -0.12, 0);
      const len = a.distanceTo(h.tip), slack = h.state === 'set' ? clamp((h.len - h.dist) / Math.max(4, h.len)) : h.state === 'back' ? 0.25 : 0.05;
      this.line.wave = h.state === 'flying' ? 0.5 : damp(this.line.wave, h.t < 0.4 ? 0.25 : 0, 6, dt);
      this.line.draw(a, h.tip, slack, camera, 0.014, t);
      this.claw.visible = len > 0.6;
      this.claw.position.copy(h.tip);
      this.claw.lookAt(_x.copy(h.tip).add(_z.subVectors(h.tip, a).negate())); // claw forward is away from the hand
    }
  }
}

/** Bodies for guards, reused from a pool because sculpting one takes a moment. */
export class CrewView {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.pool = [];
    this.live = new Map();
  }
  make(kind) {
    const i = this.pool.findIndex((b) => b.kind === kind);
    if (i >= 0) return this.pool.splice(i, 1)[0];
    const fig = new Figure(this.scene, kind), gun = makeGun(), canopy = makeCanopy({ guard: true, main: '#5a5440', trim: '#4b4636', stripe: '#8a6a1c' });
    fig.root.add(gun);
    gun.matrixAutoUpdate = false;
    this.scene.add(canopy);
    return { kind, fig, gun, canopy, open: 0, q: new Q4(), t: Math.random() * 9 };
  }
  /** Builds bodies ahead of time so nobody hitches the frame by arriving. */
  warm(kind, n) {
    const list = Array.from({ length: n }, () => this.make(kind));
    for (const b of list) this.free(b);
  }
  free(b) {
    b.fig.visible = false;
    b.canopy.userData.open(0);
    b.open = 0;
    b.fresh = true;
    this.pool.push(b);
  }
  update(dt) {
    const seen = new Set(this.world.guards);
    for (const [g, b] of this.live) if (!seen.has(g) || g.state === 'gone') {
      this.free(b);
      this.live.delete(g);
    }
    for (const g of this.world.guards) {
      if (g.state === 'gone') continue;
      let b = this.live.get(g);
      if (!b) {
        b = this.make(g.kind);
        b.fresh = true;
        this.live.set(g, b);
      }
      this.pose(g, b, dt);
    }
  }
  pose(g, b, dt) {
    const { fig, gun } = b, s = g.state, t = (b.t += dt);
    let rate = 12, aim = 0;
    if (s === 'emerge') A.climb(fig, clamp(g.t));
    else if (s === 'patrol' || s === 'wait') g.armed ? A.ready(fig, t, g.runV, g.phase) : g.runV > 0.4 ? A.run(fig, g.phase, g.runV) : A.idle(fig, t);
    else if (s === 'fight') {
      if (g.armed) (A.aim(fig, t, 0, g.runV, g.phase), (aim = 1));
      else if (g.runV > 0.6) (A.run(fig, g.phase, g.runV), fig.set({ lx: 0.05, ly: -0.14, lz: -0.27, rx: -0.03, ry: -0.16, rz: -0.22 }));
      else A.guardUp(fig, t);
    } else if (s === 'shoot') {
      A.aim(fig, t, g.kick, 0, 0);
      aim = 1;
      rate = 20;
    } else if (s === 'swing') {
      const wind = g.kind === 'dray' ? 0.62 : 0.48;
      A.strike(fig, 1, g.t < wind ? (g.t / wind) * 0.16 : 0.16 + (g.t - wind) * 1.5);
      fig.add({ hw: g.t < wind ? -0.5 * (g.t / wind) : 0.1, ry: g.t < wind ? 0.24 : 0 });
      rate = 18;
    } else if (s === 'stagger') {
      A.dazed(fig, t, Math.min(1, g.stun * 2 + 0.3));
      fig.add({ hp: 0.5 * Math.exp(-g.t * 7), cp: 0.5 * Math.exp(-g.t * 7) });
      rate = 20;
    } else if (s === 'down') {
      A.sit(fig, t);
      fig.set({ hy: -0.78, hp: 0.35, np: -0.5, lx: -0.2, ly: -0.42, lz: 0.05, rx: 0.2, ry: -0.42, rz: 0.05, fz: -0.62, gz: -0.5, fy: 0.1, gy: 0.14, fk: 0.4, gk: 0.4 });
      rate = 7;
    } else if (s === 'thrown') {
      A.flail(fig, t);
      rate = 16;
    } else if (s === 'chute') {
      A.chute(fig, t, Math.sin(t * 0.4) * 0.3);
      rate = 5;
    } else if (s === 'surrender') A.surrender(fig, t);
    if (g.wildness > 0.4 && s !== 'thrown' && s !== 'chute') fig.add({ hy: -0.12 * g.wildness });

    _q.setFromAxisAngle(UP, g.yaw);
    if (g.base) _q.premultiply(g.base.q);
    if (s === 'thrown') _q.multiply(_q2.setFromAxisAngle(_x.set(0.8, 0.2, 0.56).normalize(), g.t * 4.2));
    if (b.fresh) b.q.copy(_q);
    b.q.slerp(_q, 1 - Math.exp(-(g.base ? 40 : 6) * dt));
    fig.quat.copy(b.q);
    _y.set(0, 1, 0).applyQuaternion(b.q);
    fig.pos.copy(g.pos).addScaledVector(_y, -FEET);
    fig.visible = true;
    fig.update(b.fresh ? 1 : dt, b.fresh ? 99 : rate);
    b.fresh = false;

    // Weapon: in the right hand, laid along the forearm line or at the target
    gun.visible = g.armed && !['thrown', 'chute', 'down', 'surrender'].includes(s);
    if (gun.visible) {
      const j = fig.j, a = _v.copy(j.handR);
      _g.subVectors(j.handL, j.handR);
      if (aim) _g.set(0, 0, -1);
      else if (_g.lengthSq() < 0.01) _g.set(0, -0.3, -1);
      _z.copy(_g).normalize().negate();
      _x.crossVectors(UP, _z).normalize();
      _y.crossVectors(_z, _x);
      _m.makeBasis(_x, _y, _z);
      gun.matrix.copy(_m).setPosition(a.addScaledVector(_z, -0.05).addScaledVector(_y, 0.03));
      gun.matrixWorldNeedsUpdate = true;
    }
    b.open = damp(b.open, s === 'chute' ? 1 : 0, 2.6, dt);
    b.canopy.userData.open(b.open);
    if (b.open > 0.01) {
      b.canopy.position.copy(g.pos).y += 0.45;
      b.canopy.quaternion.copy(b.q);
    }
  }
}
const _up = new V3(), _v = new V3(), _x = new V3(), _y = new V3(), _z = new V3(), _n = new V3(), _g = new V3();
const _q = new Q4(), _q2 = new Q4(), _m = new THREE.Matrix4();
export { lerp };
