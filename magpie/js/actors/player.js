// The hero. Everything here is simulation: no drawing, no page. When standing on an aircraft
// the hero lives in that aircraft's own moving frame (`base`), so the roof is solid ground
// however the plane turns; stepping off converts position and speed back to the world.
import { V3, Q4, clamp, lerp, damp, smooth, move, angleTo, UP } from '../core/math.js';

export const GRAVITY = 12.5; // a little heavier than life: swings feel tight, falls feel serious
export const RANGE = 115;
const MAX_LINE = 160, FEET = 0.92, SHOT = 170;
const BODY = [[-0.58, 0.34], [0, 0.33], [0.52, 0.28]], SLIM = [[-0.64, 0.28], [0, 0.28], [0.52, 0.26]]; // slim: turned sideways between crates

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = new V3(); // world position of the centre of mass
    this.vel = new V3(); // world velocity
    this.p = new V3(); // same, in the frame of `base`
    this.v = new V3();
    this.base = null;
    this.yaw = 0; // facing, radians, 0 = -z, positive to the left (rotation about y), in the frame
    this.camYaw = 0;
    this.camPitch = -0.08;
    this.state = 'air';
    this.t = 0;
    this.phase = 0;
    this.health = 100;
    this.sinceHit = 99;
    this.grounded = false;
    this.airTime = 0;
    this.hook = { state: 'idle', craft: null, lp: new V3(), at: new V3(), n: new V3(0, 1, 0), tip: new V3(), t: 0, len: 0, dist: 0, tension: 0, catch: false, guard: null };
    this.aim = null;
    this.combo = 0;
    this.blow = null;
    this.stamina = 1;
    this.glideV = 0;
    this.path = 0;
    this.heading = 0;
    this.bank = 0;
    this.chuteK = 0;
    this.climbing = null;
    this.up = new V3(0, 1, 0);
    this.swingFwd = new V3(0, 0, -1);
    this.slip = 0;
    this.coyote = 0;
    this.stats = { hooks: 0, swings: 0, best: 0 };
    this.locked = false;
  }

  // ---------------------------------------------------------------- frames
  place(pos, yaw = 0, base = null) {
    this.base = base;
    this.p.copy(pos);
    this.v.set(0, 0, 0);
    this.yaw = this.camYaw = yaw;
    this.camPitch = -0.06;
    if (base) this.camYaw += base.q ? headingYaw(base.q) : 0;
    this.go('ground');
    this.grounded = true;
    this.letGo(true);
    this.climbing = null;
    this.blow = null;
    this.chuteK = 0;
    this.health = 100;
    this.toWorld();
  }
  toWorld() {
    if (this.base) {
      this.base.toWorld(this.p, this.pos);
      this.base.dirToWorld(this.v, this.vel).add(this.base.velAt(this.pos, _a));
    } else {
      this.pos.copy(this.p);
      this.vel.copy(this.v);
    }
  }
  attach(craft) {
    if (this.base === craft) return;
    this.toWorld();
    this.base = craft;
    if (craft) {
      craft.toLocal(this.pos, this.p);
      craft.dirToLocal(_a.copy(this.vel).sub(craft.velAt(this.pos, _b)), this.v);
      this.yaw = angleTo(0, this.yaw - headingYaw(craft.q));
    } else {
      this.p.copy(this.pos);
      this.v.copy(this.vel);
    }
  }
  detach() {
    if (!this.base) return;
    const h = headingYaw(this.base.q);
    this.toWorld();
    this.left = this.base;
    this.leftT = 0;
    this.base = null;
    this.p.copy(this.pos);
    this.v.copy(this.vel);
    this.yaw += h;
  }
  go(state) {
    if (this.state === state) return;
    this.was = this.state;
    this.state = state;
    this.t = 0;
  }
  get solids() {
    return this.base ? this.base.solids : this.world.solids;
  }
  get inside() {
    const m = this.base?.model;
    if (!m?.inside) return false;
    const b = m.bay;
    return Math.abs(this.p.x) < b.x + 0.2 && this.p.y > b.y0 - 0.2 && this.p.y < b.y1 && this.p.z > b.z0 - 0.3 && this.p.z < b.z1 - 1.4;
  }
  get speed() {
    return this.vel.length();
  }
  /** Height above whatever is directly below, ground or sea. */
  get height() {
    return this.pos.y - FEET - this.world.ground(this.pos.x, this.pos.z);
  }
  camDir(out = new V3()) {
    const c = Math.cos(this.camPitch);
    return out.set(-Math.sin(this.camYaw) * c, Math.sin(this.camPitch), -Math.cos(this.camYaw) * c);
  }

  // ---------------------------------------------------------------- main step
  step(dt, input) {
    const w = this.world, h = this.hook;
    this.t += dt;
    this.sinceHit += dt;
    this.leftT = (this.leftT ?? 9) + dt;
    if (this.sinceHit > 3.5 && this.health > 0) this.health = Math.min(100, this.health + 20 * dt);
    if (this.locked || this.health <= 0) input = NONE;

    // Looking turns with the aircraft you stand on.
    if (this.base) {
      const now = headingYaw(this.base.q);
      if (this.baseYaw !== undefined) this.camYaw += angleTo(this.baseYaw, now);
      this.baseYaw = now;
    } else this.baseYaw = undefined;

    // Wanted direction on the ground plane, from the camera
    const mx = input.move.x, my = input.move.y, ml = Math.min(1, Math.hypot(mx, my)), cy = this.camYaw - (this.base ? headingYaw(this.base.q) : 0);
    this.wish = ml;
    this.dir = _dir.set(-Math.sin(cy) * my + Math.cos(cy) * mx, 0, -Math.cos(cy) * my - Math.sin(cy) * mx);
    if (ml > 0.05) this.dir.normalize();

    if (input.pressed.hook && this.state !== 'seat' && this.state !== 'climb') {
      if (h.state === 'idle' && this.aim) this.fire(this.aim);
      else if (h.state === 'set') this.letGo();
    }
    this.stepHook(dt, input);

    switch (this.state) {
      case 'ground': this.stepGround(dt, input); break;
      case 'air': this.stepAir(dt, input); break;
      case 'line': this.stepLine(dt, input); break;
      case 'glide': this.stepGlide(dt, input); break;
      case 'chute': this.stepChute(dt, input); break;
      case 'climb': this.stepClimb(dt); break;
      case 'swim': this.stepSwim(dt, input); break;
      case 'seat': this.p.copy(this.base.model.eye); this.v.set(0, 0, 0); break;
      default: break;
    }
    this.toWorld();
    this.chuteK = damp(this.chuteK, this.state === 'chute' ? 1 : 0, this.state === 'chute' ? 3.2 : 9, dt);
  }

  // ---------------------------------------------------------------- on foot
  stepGround(dt, input) {
    const { v, p } = this, craft = this.base, out = craft && !this.inside, wind = out ? clamp(craft.speed / 62) : 0;
    this.airTime = 0;
    // Which way is down, and how hard, in this frame
    const g = this.gravity(_g);
    let top = craft ? (out ? lerp(6.4, 3.4, wind) : 4.6) : 7.4;
    if (this.fighting) top *= 0.62;
    this.bracing = out && input.held.reel && this.hook.state === 'idle';
    if (this.bracing) top = 0;
    // A hatch in reach comes before another punch, or hammering the key would never open it
    if (input.pressed.act && this.world.usePrompt?.(this)) {
      this.blow = null;
      return;
    }
    if (this.blow) {
      top = 0;
      this.stepBlow(dt, input);
    } else if (input.pressed.act) this.startBlow();
    // Against the wind is slower than with it.
    if (out && this.wish > 0.05) top *= lerp(1, this.dir.z < 0 ? 0.78 : 1.12, wind);
    const tx = this.dir.x * top * this.wish, tz = this.dir.z * top * this.wish, acc = (this.wish > 0.05 && !this.blow ? 44 : 34) * dt;
    const dx = tx - v.x, dz = tz - v.z, d = Math.hypot(dx, dz);
    if (d > 0) {
      const k = Math.min(1, acc / d);
      v.x += dx * k;
      v.z += dz * k;
    }
    // Tilted or thrown about: shoes only grip so much.
    if (craft) {
      const side = Math.hypot(g.x, g.z), grip = this.inside ? 13 : this.bracing ? 60 : 9.6;
      this.slip = damp(this.slip, side > grip ? 1 : 0, 6, dt);
      if (side > grip) {
        const k = (side - grip) / side;
        this.slideV = this.slideV || new V3();
        this.slideV.x += g.x * k * dt;
        this.slideV.z += g.z * k * dt;
      } else if (this.slideV) this.slideV.multiplyScalar(Math.exp(-7 * dt));
      if (this.slideV) p.addScaledVector(this.slideV, dt);
    } else if (this.slideV) this.slideV.set(0, 0, 0);

    if (this.wish > 0.05 && !this.blow) this.turnTo(Math.atan2(-this.dir.x, -this.dir.z), 13, dt);
    v.y += g.y * dt;
    if (input.pressed.jump && !this.blow && !this.bracing) {
      v.y = craft && !this.inside ? 5.2 : 6.1;
      this.grounded = false;
      this.world.emit('jump', this);
      this.leaveGround();
      this.collide(dt);
      return;
    }
    const speed = Math.hypot(v.x, v.z);
    this.runV = speed;
    const hit = this.collide(dt, true);
    this.up.lerp(UP, 1 - Math.exp(-10 * dt));
    if (hit.ground) {
      this.coyote = 0.12;
      if (speed > 1) {
        const before = Math.floor(this.phase / Math.PI);
        this.phase += this.strideRate(speed) * dt;
        if (Math.floor(this.phase / Math.PI) !== before) this.world.emit('step', { player: this, metal: !!(hit.solid || craft), speed });
      }
      if (this.wish > 0.2 && !this.blow && hit.side) this.stepUp();
      if (hit.wall && this.wish > 0.3) this.tryMantle(hit.wall, 1.75);
    } else {
      this.coyote -= dt;
      if (this.coyote < 0) this.leaveGround();
    }
    if (!craft && this.world.deep(p.x, p.z) && p.y - FEET < -0.55) this.splash();
  }
  /** Walk up kerbs, wing roots and low ledges. */
  stepUp() {
    const { p } = this;
    _o.copy(p).addScaledVector(this.dir, 0.4);
    _o.y = p.y - FEET + 0.56;
    const hit = this.solids.raycast(_o, _down, 0.54);
    if (!hit || hit.n.y < 0.75) return;
    const rise = 0.56 - hit.t;
    if (rise < 0.02) return;
    _c.set(p.x + this.dir.x * 0.1, p.y + rise + 0.03, p.z + this.dir.z * 0.1);
    _c0.copy(_c);
    let blocked = false;
    this.solids.resolve(_c, 0.3, (n) => {
      if (n.y < 0.5) blocked = true;
    });
    if (blocked) return;
    p.copy(_c0);
    this.stepped = (this.stepped || 0) + rise; // the picture catches up smoothly
  }
  strideRate(v) {
    const k = clamp((v - 1.4) / 5.6);
    return (v * lerp(0.62, 0.33, k) * Math.PI) / lerp(0.3, 0.5, k);
  }
  leaveGround() {
    this.airTime = 0;
    this.go('air');
    if (this.base && !this.inside) this.detach();
  }
  /** Gravity in the current frame, with the aircraft's own acceleration felt through the floor. */
  gravity(out) {
    out.set(0, -GRAVITY, 0);
    const c = this.base;
    if (!c) return out;
    if (c.mode !== 'parked') out.addScaledVector(c.accel, -0.45);
    c.dirToLocal(out, out);
    if (this.inside) {
      out.x *= 0.55;
      out.z *= 0.55;
    }
    out.y = Math.min(out.y, -7);
    return out;
  }
  turnTo(want, rate, dt) {
    const d = angleTo(this.yaw, want), step = 1 - Math.exp(-rate * dt);
    this.lean = damp(this.lean || 0, clamp(d * 1.6, -1, 1), 7, dt);
    this.yaw += d * step;
  }

  // ---------------------------------------------------------------- airborne
  drag(dt, vt = 56, k = 1) {
    // Quadratic drag against the moving air. Sheltered for a moment after leaving an aircraft.
    const wind = this.world.wind;
    _a.copy(this.v).sub(wind);
    const s = _a.length();
    let f = (GRAVITY / (vt * vt)) * s * k;
    if (this.left && this.leftT < 1.1) f *= lerp(0.28, 1, smooth(0.35, 1.1, this.leftT));
    this.v.addScaledVector(_a, -Math.min(0.9, f * dt));
  }
  stepAir(dt, input) {
    const { v } = this;
    this.airTime += dt;
    if (this.base) {
      // Inside an aircraft's hold: the floor falls with us.
      v.y += this.gravity(_g).y * dt;
      const c = 1 - Math.exp(-3 * dt);
      v.x = lerp(v.x, this.dir.x * 4 * this.wish, c);
      v.z = lerp(v.z, this.dir.z * 4 * this.wish, c);
      if (!this.inside) this.detach();
    } else {
      v.y -= GRAVITY * dt;
      this.drag(dt);
      this.steer(dt, 11, 9);
    }
    if (Math.hypot(v.x, v.z) > 2 && this.wish > 0.1) this.turnTo(Math.atan2(-this.dir.x, -this.dir.z), 6, dt);
    if (input.pressed.jump && !this.base && this.airTime > 0.12 && (this.height > 9 || v.y < -9)) return this.startGlide();
    if (input.pressed.act && !this.base && this.height > 10) return this.openChute();
    const vy = v.y, hit = this.collide(dt);
    if (hit.ground) return this.land(hit, vy);
    if (hit.wall && this.wish > 0.2 && this.tryMantle(hit.wall, 2.3)) return;
    this.checkWater();
  }
  /** Nudges horizontal speed toward the stick, never fighting speed you already have. */
  steer(dt, acc, max) {
    if (this.wish < 0.05) return;
    const { v } = this, along = v.x * this.dir.x + v.z * this.dir.z;
    if (along < max) {
      const k = Math.min(acc * this.wish * dt, max - along);
      v.x += this.dir.x * k;
      v.z += this.dir.z * k;
    } else {
      // Fast already: turn the velocity instead of adding to it.
      const s = Math.hypot(v.x, v.z), k = (acc * 0.75 * dt) / Math.max(1, s);
      v.x += (this.dir.x * s - v.x) * k;
      v.z += (this.dir.z * s - v.z) * k;
    }
  }
  land(hit, vy) {
    const fall = Math.max(0, -vy, hit.impact || 0);
    this.grounded = true;
    this.go('ground');
    this.landed = { t: 0, k: clamp(fall / 16) };
    this.runV = Math.hypot(this.v.x, this.v.z);
    this.world.emit('land', { player: this, speed: fall, metal: !!hit.solid });
    if (fall > 17) this.damage((fall - 17) * 6.5, 'fall');
  }
  checkWater() {
    if (this.base) return;
    if (this.p.y - FEET < 0.05 && this.world.deep(this.p.x, this.p.z)) this.splash();
  }
  splash() {
    const s = this.v.length();
    this.world.emit('splash', { at: this.p.clone(), speed: s, player: this });
    if (this.hook.state !== 'idle' && this.state === 'line') {
      // Skim the surface: the line keeps hold.
      this.p.y = Math.max(this.p.y, FEET);
      this.v.y = Math.max(this.v.y, 0.5);
      this.v.multiplyScalar(0.985);
      return;
    }
    if (s > 30) this.damage((s - 30) * 5, 'water');
    this.v.multiplyScalar(0.2);
    this.go('swim');
  }
  stepSwim(dt, input) {
    const { p, v } = this, bob = -0.32 + Math.sin(this.world.time * 1.3) * 0.12;
    v.x = damp(v.x, this.dir.x * 2.4 * this.wish, 2.5, dt);
    v.z = damp(v.z, this.dir.z * 2.4 * this.wish, 2.5, dt);
    v.y += ((bob - p.y) * 9 - v.y * 4) * dt;
    if (this.wish > 0.1) this.turnTo(Math.atan2(-this.dir.x, -this.dir.z), 4, dt);
    this.phase += dt * 4;
    const hit = this.collide(dt);
    if (this.world.bed(p.x, p.z) > -0.9) this.go('ground');
    else if (hit.wall && this.wish > 0.3) this.tryMantle(hit.wall, 2.6);
    if (this.world.boatNear?.(p)) this.go('ground');
  }

  // ---------------------------------------------------------------- collisions
  collide(dt, walking = false) {
    const { p, v } = this, out = _hit;
    out.ground = false;
    out.wall = null;
    out.solid = null;
    out.impact = 0;
    out.side = false;
    p.addScaledVector(v, dt);
    const solids = this.solids;
    const touch = (n, s, low) => {
      const vn = v.dot(n);
      if (vn < 0) {
        out.impact = Math.max(out.impact, -vn);
        v.addScaledVector(n, -vn);
      }
      if (n.y > 0.6) {
        if (low) {
          out.ground = true;
          out.solid = s;
        }
      } else {
        if (low) out.side = true;
        if (Math.abs(n.y) < 0.45) out.wall = _wall.copy(n);
      }
    };
    const body = this.inside ? SLIM : BODY;
    for (let i = 0; i < 3; i++) {
      const [oy, r] = body[i];
      _c.set(p.x, p.y + oy, p.z);
      _c0.copy(_c);
      solids.resolve(_c, r, (n, depth, s) => touch(n, s, i === 0));
      p.add(_c.sub(_c0));
    }
    if (!this.base) {
      // Terrain
      const g = this.world.bed(p.x, p.z);
      if (p.y - FEET < g) {
        const n = this.world.normal(p.x, p.z, _n);
        p.y = g + FEET;
        const steep = n.y < 0.62;
        const vn = v.dot(n);
        if (vn < 0) {
          out.impact = Math.max(out.impact, -vn);
          v.addScaledVector(n, -vn);
        }
        if (steep) v.addScaledVector(_a.set(n.x, 0, n.z), 14 * dt);
        out.ground = true;
        out.terrain = true;
      }
      for (const c of this.world.crafts) if (!c.gone) this.touchCraft(c, out, dt);
    }
    if (walking && !out.ground && v.y <= 0.6) {
      // Stay stuck to steps and slopes going down.
      _c.set(p.x, p.y - 0.58 - 0.3, p.z);
      const y0 = _c.y;
      let ok = false;
      solids.resolve(_c, 0.34, (n) => {
        if (n.y > 0.6) ok = true;
      });
      if (!this.base && this.world.bed(p.x, p.z) > p.y - FEET - 0.32) {
        p.y = this.world.bed(p.x, p.z) + FEET;
        out.ground = true;
        v.y = Math.min(v.y, 0);
      } else if (ok) {
        p.y += _c.y - y0 - 0.3;
        out.ground = true;
        v.y = Math.min(v.y, 0);
      }
    }
    if (out.ground && walking) v.y = Math.min(v.y, 0);
    return out;
  }
  /** Contact with an aircraft from outside: land on it, bounce off it or get clipped by it. */
  touchCraft(c, out, dt) {
    if (this.pos.distanceToSquared(c.pos) > 45 * 45) return;
    c.toLocal(this.p, _l);
    let best = null;
    for (let i = 0; i < 3; i++) {
      const [oy, r] = BODY[i];
      _c.set(_l.x, _l.y, _l.z).addScaledVector(_a.copy(UP).applyQuaternion(c.inv), oy);
      _c0.copy(_c);
      c.solids.resolve(_c, r, (n, depth, s) => {
        best = best || { n: new V3() };
        if (n.y > best.n.y || !best.s) best.n.copy(n);
        best.s = s;
      });
      _l.add(_c.sub(_c0));
    }
    if (!best) return;
    c.toWorld(_l, this.p);
    this.pos.copy(this.p);
    c.dirToWorld(best.n, _n);
    c.velAt(this.p, _b);
    _a.copy(this.v).sub(_b);
    const vn = _a.dot(_n), rel = _a.length();
    if (vn < 0) this.v.addScaledVector(_n, -vn);
    if (rel > 22) {
      this.v.lerp(_b, 0.6);
      this.damage((rel - 22) * 2.2, 'struck');
      this.world.emit('thump', { at: this.p.clone(), speed: rel });
      return;
    }
    if (best.n.y > 0.45 && this.state !== 'climb') {
      this.vel.copy(this.v);
      const h = this.hook;
      if (h.state === 'set' && h.craft === c) this.letGo(true);
      this.attach(c);
      out.ground = true;
      out.solid = best.s;
      this.world.emit('aboard', { craft: c, player: this });
    } else out.wall = _wall.copy(_n);
  }
  /** Pull up over a ledge in front, if there is a top within reach and room to stand. */
  tryMantle(n, reach) {
    const { p } = this;
    if (this.dir.x * n.x + this.dir.z * n.z > -0.15 && !this.reeling) return false;
    _d.set(-n.x, 0, -n.z).normalize();
    _o.copy(p).addScaledVector(_d, 0.72);
    _o.y = p.y - FEET + reach + 0.45;
    const hit = this.solids.raycast(_o, _down, reach + 0.3);
    if (!hit || hit.n.y < 0.75) return false;
    const y = _o.y - hit.t, rise = y - (p.y - FEET);
    if (rise < 0.35 || rise > reach) return false;
    _c.set(_o.x, y + FEET + 0.06, _o.z);
    let blocked = false;
    this.solids.near(_c, 0.3, () => {});
    _c0.copy(_c);
    this.solids.resolve(_c, 0.3, (m) => {
      if (m.y < 0.6) blocked = true;
    });
    if (blocked) return false;
    if (this.hook.state === 'set') this.letGo(true);
    this.startClimb([p.clone(), new V3(p.x, y + 0.55, p.z), _c0.clone()], 0.3 + rise * 0.14, Math.atan2(n.x, n.z));
    return true;
  }
  startClimb(points, time, yaw, then) {
    this.climbing = { points, time, then };
    this.v.set(0, 0, 0);
    if (yaw !== undefined) this.climbYaw = yaw;
    this.go('climb');
    this.world.emit('climb', this);
  }
  /** Down through a hatch in the roof, to a clear spot below. */
  dropIn(to) {
    const { p } = this;
    this.letGo(true);
    this.blow = null;
    this.startClimb([p.clone(), new V3(to.x, p.y + 0.1, to.z), to.clone()], 0.8, this.yaw);
  }
  stepClimb(dt) {
    const c = this.climbing, k = clamp(this.t / c.time), [a, b, d] = c.points, e = smooth(0, 1, k);
    // Quadratic curve through the middle point
    _a.lerpVectors(a, b, e);
    _b.lerpVectors(b, d, e);
    this.p.lerpVectors(_a, _b, e);
    this.yaw += angleTo(this.yaw, this.climbYaw) * (1 - Math.exp(-10 * dt));
    this.climbK = k;
    this.up.lerp(UP, 1 - Math.exp(-8 * dt));
    if (k >= 1) {
      this.climbing = null;
      this.v.set(0, 0, 0);
      this.grounded = true;
      this.go('ground');
      this.coyote = 0.2;
      c.then?.();
    }
  }

  // ---------------------------------------------------------------- the line
  fire(aim) {
    const h = this.hook;
    h.state = 'flying';
    h.t = 0;
    h.craft = aim.craft || null;
    h.guard = aim.guard || null;
    h.index = aim.index;
    h.solid = aim.solid;
    h.at.copy(aim.point);
    h.n.copy(aim.n || UP);
    if (h.craft) h.lp.copy(aim.lp);
    h.tip.copy(this.pos).y += 0.4;
    h.time = Math.max(0.05, h.tip.distanceTo(h.at) / SHOT);
    this.stats.hooks++;
    this.world.emit('hook', { player: this });
  }
  anchor() {
    const h = this.hook;
    if (h.guard) return h.at.copy(h.guard.pos);
    if (h.craft) h.craft.toWorld(h.lp, h.at);
    else if (h.solid?.moving) h.at.copy(h.solid.c);
    return h.at;
  }
  stepHook(dt, input) {
    const h = this.hook;
    if (h.state === 'idle') return;
    if (h.craft?.gone) return this.letGo(true);
    this.anchor();
    h.t += dt;
    if (h.state === 'flying') {
      const k = clamp(h.t / h.time);
      h.tip.lerpVectors(_a.copy(this.pos).setY(this.pos.y + 0.4), h.at, k);
      if (k >= 1) {
        const d = this.pos.distanceTo(h.at);
        if (h.guard) {
          h.state = 'idle';
          h.guard.yanked?.(this);
          this.world.emit('bite', { at: h.at.clone(), soft: true });
          this.blow = { n: 3, t: 0, hit: true };
          return;
        }
        if (d > RANGE + 25) {
          h.state = 'back';
          h.t = 0;
          return;
        }
        h.state = 'set';
        h.t = 0;
        h.len = d;
        h.dist = d;
        h.catch = false;
        this.reeling = false;
        const va = h.craft ? h.craft.velAt(h.at, _b) : _b.set(0, 0, 0);
        const rel = _c.copy(this.vel).sub(va).length();
        // On an aircraft tearing past, let line run out against the brake.
        if (h.craft && (rel > 12 || !this.base)) h.catch = true;
        h.want = h.craft ? Math.min(d, 60) : this.clearLength(h.at, d);
        this.world.emit('bite', { at: h.at.clone(), craft: h.craft, player: this });
        if (this.state === 'ground') this.v.y = Math.max(this.v.y, 4.2); // hop into it
        this.toLine();
      }
      return;
    }
    if (h.state === 'back') {
      h.tip.lerpVectors(h.at, this.pos, clamp(h.t / 0.25));
      if (h.t > 0.25) h.state = 'idle';
      return;
    }
    h.tip.copy(h.at);
    if (['air', 'glide', 'chute', 'swim', 'ground'].includes(this.state)) this.toLine();
  }
  /** Line length that lets the swing clear whatever is under the anchor. */
  clearLength(at, d) {
    const w = this.world, y0 = at.y - 5;
    let high = -1e9;
    _a.subVectors(at, this.pos).setY(0);
    const flat = Math.max(0.1, _a.length()), step = Math.min(9, flat / 3);
    _a.multiplyScalar(1 / flat);
    // Look down along the arc, before and after the lowest point.
    for (let i = -3; i <= 3; i++) {
      _o.copy(at).addScaledVector(_a, i * step);
      _o.y = y0;
      const g = w.ground(_o.x, _o.z), hit = w.solids.raycast(_o, _down, Math.max(1, y0 - g));
      high = Math.max(high, (hit && hit.n.y > 0.5 ? y0 - hit.t : g) - Math.abs(i) * 1.6);
    }
    return Math.min(d * 0.97, Math.max(9, at.y - high - 5));
  }
  /** Puts the hero straight onto a line below an aircraft (checkpoints, title scene). */
  hang(craft, index, len, below = 0.8) {
    const h = this.hook;
    this.base = null;
    this.climbing = this.blow = null;
    h.craft = craft;
    h.index = index;
    h.guard = h.solid = null;
    h.lp.copy(craft.model.hooks[index].p);
    h.state = 'set';
    h.t = 1;
    h.len = h.dist = h.want = len;
    h.catch = false;
    this.anchor();
    h.tip.copy(h.at);
    craft.dirToWorld(_a.set(0, -below, 1).normalize(), _a);
    this.p.copy(h.at).addScaledVector(_a, len);
    this.v.copy(craft.vel);
    this.yaw = this.camYaw = headingYaw(craft.q);
    this.toWorld();
    this.go('line');
  }
  toLine() {
    if (this.base && this.base !== this.hook.craft) this.detach();
    if (this.base && this.hook.craft === this.base) {
      // Hooked to the aircraft we are standing on: just reel along it.
      this.detach();
    }
    if (this.state !== 'line') {
      this.stats.swings++;
      this.swingT = 0;
    }
    this.go('line');
  }
  letGo(quiet = false) {
    const h = this.hook;
    if (h.state === 'idle') return;
    h.state = h.state === 'set' ? 'back' : 'idle';
    h.t = 0;
    h.craft = null;
    h.guard = null;
    h.tension = 0;
    if (this.state === 'line') {
      this.airTime = 0.2;
      this.go('air');
    }
    if (!quiet) this.world.emit('unhook', this);
  }
  stepLine(dt, input) {
    const { v, p } = this, h = this.hook, at = h.at;
    this.airTime += dt;
    const va = h.craft ? h.craft.velAt(at, _va) : _va.set(0, 0, 0);
    // While the winch hauls the line in it carries some of the weight, so arcs stay high and clean.
    const hauling = !h.craft && h.len > h.want + 1 && this.dragT === 0;
    v.y -= GRAVITY * (hauling ? 0.4 : 1) * dt;
    this.drag(dt, 60);
    if (!h.craft) {
      const s = v.length();
      if (s > 33) v.multiplyScalar(1 - Math.min(0.5, (s - 33) * 0.09 * dt * 10));
    }

    // Pumping: push along the arc
    if (this.wish > 0.05) {
      _n.subVectors(at, p).normalize();
      _a.copy(this.dir).addScaledVector(_n, -this.dir.dot(_n));
      const along = v.dot(this.dir);
      v.addScaledVector(_a, dt * (h.craft ? 9 : along < 34 ? 8.5 : 1.5) * this.wish);
    }
    // Winch
    _n.subVectors(at, p);
    let r = _n.length();
    _n.multiplyScalar(1 / Math.max(0.01, r));
    this.reeling = !!input.held.reel;
    let rate = 0;
    if (input.held.reel) rate = h.craft ? 15 : 13;
    else if (input.held.pay) rate = -10;
    else if (h.len > h.want && !h.craft) rate = clamp((h.len - h.want) * 1.5, 6, 30); // hard at first, easing into the arc
    if (rate > 0 && input.held.reel) h.want = Math.min(h.want, h.len);
    if (rate < 0) h.want = h.len + 1;
    h.rate = damp(h.rate || 0, rate, 7, dt);
    h.len = clamp(h.len - h.rate * dt, 1.4, MAX_LINE);
    if (h.craft && !h.catch) {
      // Streaming in the slipstream damps the wobble, more so as the line gets short.
      _a.copy(v).sub(va);
      const along = _a.dot(_n), k = 1 - Math.exp(-(this.reeling ? lerp(2.8, 0.7, smooth(6, 45, r)) : 0.35) * dt);
      _a.addScaledVector(_n, -along);
      v.addScaledVector(_a, -k);
    }
    // Taut: the line can only pull. A passing aircraft pulls through a slipping brake.
    const over = r - h.len;
    h.tension = 0;
    if (over > 0) {
      const vr = _a.copy(v).sub(va).dot(_n), want = clamp(h.rate, 0, 20);
      let dv = Math.max(0, want - vr);
      const cap = (h.catch ? 44 : 150) * dt;
      if (dv > cap) {
        dv = cap;
        if (h.catch) h.len = Math.min(MAX_LINE, r);
      } else if (h.catch && vr > -2 && h.t > 0.25) h.catch = false;
      v.addScaledVector(_n, dv);
      if (!h.catch) p.addScaledVector(_n, Math.min(over, 0.4) * 0.8);
      h.tension = clamp(dv / dt / 45);
    }
    h.dist = r;
    if (r > MAX_LINE - 2) {
      this.world.emit('snap', this);
      return this.letGo();
    }
    this.stats.best = Math.max(this.stats.best, this.vel.length());

    // Facing: along the swing
    _a.copy(v).sub(va);
    _a.y = 0;
    if (h.craft) this.yaw += angleTo(this.yaw, headingYaw(h.craft.q)) * (1 - Math.exp(-4 * dt));
    else if (_a.lengthSq() > 9) this.yaw += angleTo(this.yaw, Math.atan2(-_a.x, -_a.z)) * (1 - Math.exp(-5 * dt));
    // Body hangs along the line
    this.up.lerp(_a.copy(_n).lerp(UP, 0.25).normalize(), 1 - Math.exp(-7 * dt)).normalize();

    if (input.pressed.jump) {
      // Let go at the top of the arc for height, at the bottom for speed.
      const s = v.length();
      this.letGo();
      if (!h.craft) {
        v.y += 3.4;
        if (s > 4) v.addScaledVector(_a.copy(v).setY(0).normalize(), 1.6);
      }
      this.world.emit('release', { player: this, speed: s });
      return;
    }
    // Arrived at an aircraft: haul in and climb aboard.
    if (h.craft && r < 3.4) return this.boardCraft();
    const hit = this.collide(dt);
    if (this.state !== 'line') return;
    if (hit.ground && this.base) return this.land(hit, -hit.impact * 0.5);
    if (hit.ground) {
      // Feet down: skid along until the line lifts us or goes slack.
      this.dragT = (this.dragT || 0) + dt;
      v.x *= 1 - 1.2 * dt;
      v.z *= 1 - 1.2 * dt;
      if (hit.impact > 24) this.damage((hit.impact - 24) * 4, 'fall');
      if (this.dragT > 0.3 && !this.reeling && !h.catch && h.tension < 0.2 && h.len <= h.want + 0.1) {
        this.letGo(true);
        return this.land(hit, -hit.impact * 0.6);
      }
    } else this.dragT = 0;
    if (hit.wall) {
      if (hit.impact > 20) this.damage((hit.impact - 20) * 3, 'wall');
      if ((this.reeling || this.wish > 0.3) && this.tryMantle(hit.wall, 2.7)) return;
    }
    if (!h.craft && this.reeling && r < 3.4 && this.topOut()) return;
    this.checkWater();
  }
  /** At the end of the line: is there a top to climb onto? */
  topOut() {
    const h = this.hook, { p } = this;
    for (const k of [0.6, 1.1, 0]) {
      _o.copy(h.at).addScaledVector(_a.copy(h.n).setY(0), -k);
      _o.y = Math.max(h.at.y, p.y) + 2.6;
      const hit = this.world.solids.raycast(_o, _down, 4.6);
      if (!hit || hit.n.y < 0.75) continue;
      const y = _o.y - hit.t;
      if (y - p.y > 3.3 || y < p.y - 1.2) continue;
      _c.set(_o.x, y + FEET + 0.06, _o.z);
      _c0.copy(_c);
      let blocked = false;
      this.world.solids.resolve(_c, 0.3, (m) => {
        if (m.y < 0.6) blocked = true;
      });
      if (blocked) continue;
      this.letGo(true);
      this.startClimb([p.clone(), new V3(lerp(p.x, _c0.x, 0.2), y + 0.7, lerp(p.z, _c0.z, 0.2)), _c0.clone()], 0.55, Math.atan2(p.x - _c0.x, p.z - _c0.z));
      return true;
    }
    return false;
  }
  boardCraft() {
    const c = this.hook.craft, hk = c.model.hooks[this.hook.index] || c.model.hooks[0];
    this.letGo(true);
    this.attach(c);
    const from = this.p.clone(), to = hk.perch.clone();
    to.y += FEET;
    this.startClimb([from, hk.via.clone(), to], 0.95, 0, () => this.world.emit('aboard', { craft: c, player: this }));
  }

  // ---------------------------------------------------------------- wingsuit
  startGlide() {
    const { v } = this;
    this.glideV = Math.max(9, v.length());
    this.path = Math.asin(clamp(v.y / this.glideV, -1, 1));
    this.heading = Math.hypot(v.x, v.z) > 3 ? Math.atan2(-v.x, -v.z) : this.camYaw;
    this.bank = 0;
    this.pull = 0;
    this.go('glide');
    this.world.emit('glide', this);
  }
  stepGlide(dt, input) {
    const { v } = this, mx = input.move.x, my = input.move.y;
    this.airTime += dt;
    // Stick forward dives, back flares. The suit trades height for speed and speed for height.
    this.pull = damp(this.pull, -my, 4, dt);
    // Camera steering: look where you want to go
    const look = angleTo(this.heading, this.camYaw), auto = clamp(-look * 1.1, -0.8, 0.8);
    this.bank = damp(this.bank, clamp(mx * 1.05 + (Math.abs(mx) < 0.1 ? auto : 0), -1.1, 1.1), 3.6, dt);
    const u = this.pull, CL = u < 0 ? lerp(0.74, 0.16, -u) : lerp(0.74, 1.22, u), CD = 0.108 + 0.205 * CL * CL + 0.05 * Math.max(0, u);
    const V = Math.max(6, this.glideV), k = 0.0168, stall = smooth(9, 19, V);
    const L = k * CL * V * V * stall;
    this.glideV = Math.max(4, V + (-GRAVITY * Math.sin(this.path) - k * CD * V * V) * dt);
    this.path = clamp(this.path + ((L * Math.cos(this.bank) - GRAVITY * Math.cos(this.path)) / V) * dt, -1.5, 0.9);
    this.heading -= ((L * Math.sin(this.bank)) / (V * Math.max(0.3, Math.cos(this.path)))) * dt;
    const c = Math.cos(this.path);
    v.set(-Math.sin(this.heading) * c, Math.sin(this.path), -Math.cos(this.heading) * c).multiplyScalar(this.glideV).addScaledVector(this.world.wind, 0.5);
    this.yaw = this.heading;
    this.stats.best = Math.max(this.stats.best, this.glideV);
    if (input.pressed.act && this.height > 8) return this.openChute();
    if (input.pressed.jump) {
      this.airTime = 0.3;
      return this.go('air');
    }
    const vy = v.y, hit = this.collide(dt);
    if (this.state !== 'glide') return;
    if (hit.ground) {
      this.land(hit, Math.min(vy, -hit.impact));
      return;
    }
    if (hit.wall) {
      if (hit.impact > 16) this.damage((hit.impact - 16) * 5, 'wall');
      return this.go('air');
    }
    this.checkWater();
  }

  // ---------------------------------------------------------------- parachute
  openChute() {
    this.go('chute');
    this.heading = Math.hypot(this.v.x, this.v.z) > 3 ? Math.atan2(-this.v.x, -this.v.z) : this.camYaw;
    this.turn = 0;
    this.world.emit('chute', this);
  }
  stepChute(dt, input) {
    const { v } = this, open = smooth(0.15, 1.1, this.t);
    this.turn = damp(this.turn || 0, input.move.x, 2.6, dt);
    this.flare = damp(this.flare || 0, Math.max(0, -input.move.y), 5, dt);
    this.heading -= this.turn * 1.15 * dt;
    const f = this.flare, fwd = lerp(9.5, 4.5, f) + Math.max(0, input.move.y) * 3, sink = lerp(4.6, 2.1, f) + Math.abs(this.turn) * 1.6 + Math.max(0, input.move.y) * 1.8;
    _a.set(-Math.sin(this.heading) * fwd, -sink, -Math.cos(this.heading) * fwd).addScaledVector(this.world.wind, 0.6);
    v.y -= GRAVITY * dt * (1 - open);
    const k = 1 - Math.exp(-lerp(0.6, 3.4, open) * dt);
    v.lerp(_a, k);
    this.yaw = this.heading;
    if (input.pressed.jump || (input.pressed.act && this.t > 0.6)) {
      this.airTime = 0.2;
      this.world.emit('cut', this);
      return this.go('air');
    }
    const vy = v.y, hit = this.collide(dt);
    if (hit.ground) {
      this.world.emit('cut', this);
      return this.land(hit, vy);
    }
    this.checkWater();
  }

  // ---------------------------------------------------------------- fighting
  startBlow() {
    const foe = this.nearestFoe(3.4);
    this.combo = this.t - (this.lastBlow ?? -9) < 1.1 ? (this.combo + 1) % 3 : 0;
    this.lastBlow = this.t;
    this.blow = { n: this.combo, t: 0, hit: false, foe };
    this.world.emit('swipe', this);
  }
  nearestFoe(range) {
    let best = null, bs = range;
    for (const g of this.world.guards || []) {
      if (!g.alive || g.base !== this.base) continue;
      const d = g.p.distanceTo(this.p);
      if (d > range) continue;
      const face = angleTo(this.yaw, Math.atan2(-(g.p.x - this.p.x), -(g.p.z - this.p.z))), s = d + Math.abs(face) * 0.6;
      if (s < bs + 1.6 && (!best || s < best.s)) best = { g, s };
    }
    return best?.g || null;
  }
  stepBlow(dt, input) {
    const b = this.blow, len = [0.36, 0.42, 0.56, 0.6][b.n];
    b.t += dt;
    b.k = clamp(b.t / len);
    const foe = b.foe?.alive ? b.foe : null;
    if (foe) {
      // Step in and face them
      _a.subVectors(foe.p, this.p).setY(0);
      const d = _a.length();
      this.turnTo(Math.atan2(-_a.x, -_a.z), 20, dt);
      const reach = b.n === 2 ? 1.25 : 0.95;
      if (b.k < 0.45 && d > reach) this.p.addScaledVector(_a.multiplyScalar(1 / d), Math.min(d - reach, 9 * dt));
      if (!b.hit && b.k > 0.3 && d < 1.95) {
        b.hit = true;
        foe.struck?.(b.n, this);
      }
    }
    if (input.pressed.act && b.k > 0.35 && b.n < 3) b.queue = true;
    if (b.k >= 1) {
      this.blow = null;
      this.lastBlow = this.t;
      if (b.queue) this.startBlow();
    }
  }
  damage(n, why) {
    if (this.health <= 0 || this.god) return;
    this.health -= n;
    this.sinceHit = 0;
    this.world.emit('hurt', { player: this, amount: n, why });
    if (this.health <= 0) {
      this.health = 0;
      if (this.state === 'line') this.letGo(true);
      this.world.emit('down', { player: this, why });
    }
  }

  // ---------------------------------------------------------------- aiming the hook
  /** Finds what the line would catch: `eye` and `dir` are the camera ray. */
  seek(eye, dir) {
    this.aim = null;
    if (this.state === 'seat' || this.state === 'climb' || this.hook.state !== 'idle') return null;
    const from = _from.copy(this.pos).setY(this.pos.y + 0.4), w = this.world;
    let best = null, score = 1e9;
    const consider = (o, s) => {
      if (s < score) {
        score = s;
        best = o;
      }
    };
    // Guards close by, for the yank
    for (const g of w.guards || []) {
      if (!g.alive || g.base !== this.base) continue;
      const d = from.distanceTo(g.pos);
      if (d < 3 || d > 26) continue;
      const a = angleOff(eye, dir, g.pos);
      if (a < 0.1) consider({ guard: g, point: g.pos.clone(), n: UP.clone(), dist: d, kind: 'guard' }, a * 0.7);
    }
    // Aircraft: generous, they are moving
    for (const c of w.crafts) {
      if (c.gone || c === this.base || c.noHook) continue;
      if (c.pos.distanceTo(from) > RANGE + 40) continue;
      c.model.hooks.forEach((hk, index) => {
        c.toWorld(hk.p, _h);
        const d = _h.distanceTo(from);
        if (d > RANGE + 8 || d < 3) return;
        const a = angleOff(eye, dir, _h);
        if (a > 0.24 + 1.6 / d) return;
        consider({ craft: c, index, lp: hk.p.clone(), point: _h.clone(), n: UP.clone(), dist: d, kind: 'craft' }, a * 0.45 + d * 0.0004);
      });
    }
    if (best) return (this.aim = best);
    // Structures and rock along the crosshair, then a widening ring around it
    const back = eye.distanceTo(from);
    const test = (d, off) => {
      const max = RANGE + back, s = w.solids.raycast(eye, d, max, off ? 0.35 : 0.12);
      let t = s ? s.t : max, n = s?.n, solid = s?.solid;
      const g = w.terrain ? w.terrain.raycast(eye, d, t) : null;
      if (g !== null && g !== undefined && g < t) {
        t = g;
        solid = null;
        _h.copy(eye).addScaledVector(d, t);
        n = w.normal(_h.x, _h.z, new V3());
        if (n.y > 0.8) return; // flat ground is no use to a line
      }
      if (t >= max - 0.5) return;
      const point = eye.clone().addScaledVector(d, t), dist = point.distanceTo(from);
      if (dist < 4.5 || dist > RANGE || t < back * 0.8) return;
      if (solid?.noHook) return;
      const lift = (point.y - from.y) / dist;
      consider({ solid, point, n: n.clone(), dist, kind: solid ? 'solid' : 'rock' }, off * 1.1 + (lift < -0.1 ? 0.2 + -lift * 0.3 : 0) + dist * 0.0004);
    };
    test(dir, 0);
    if (score > 0.12) {
      _r.crossVectors(dir, UP).normalize();
      _u.crossVectors(_r, dir);
      const turn = (this.seekTick = ((this.seekTick || 0) + 1) % 2) * 0.39;
      for (const ring of [0.045, 0.095, 0.15]) for (let i = 0; i < 8; i++) {
        const a = turn + (i / 8) * Math.PI * 2;
        _d.copy(dir).addScaledVector(_r, Math.cos(a) * ring).addScaledVector(_u, Math.sin(a) * ring * 0.9).normalize();
        test(_d, ring);
      }
      // Hold on to the last pick while it is still good, so the marker does not flicker.
      const o = this.lastAim;
      if (o && o.kind !== 'craft' && o.kind !== 'guard') {
        const a = angleOff(eye, dir, o.point), d = o.point.distanceTo(from);
        if (a < 0.17 && d < RANGE && d > 4.5 && a * 1.1 < score + 0.05) best = { ...o, dist: d };
      }
    }
    return (this.aim = this.lastAim = best);
  }
}

export function headingYaw(q) {
  // Yaw of a rotation about y such that 0 faces -z
  _hy.set(0, 0, -1).applyQuaternion(q);
  return Math.atan2(-_hy.x, -_hy.z);
}
function angleOff(eye, dir, p) {
  _ao.subVectors(p, eye).normalize();
  return Math.acos(clamp(_ao.dot(dir), -1, 1));
}
export const NONE = { move: { x: 0, y: 0 }, held: {}, pressed: {} };
const _hy = new V3(), _ao = new V3(), _dir = new V3(), _a = new V3(), _b = new V3(), _c = new V3(), _c0 = new V3(), _d = new V3(), _g = new V3(), _h = new V3(), _l = new V3(), _n = new V3(), _o = new V3(), _r = new V3(), _u = new V3(), _va = new V3(), _from = new V3(), _wall = new V3();
const _down = new V3(0, -1, 0), _hit = { ground: false, wall: null, solid: null, impact: 0 };
export { move, Q4 };
