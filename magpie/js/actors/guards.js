// Dray's crew. They ride in the frame of whatever they stand on, take turns to shoot, need a
// clear line to do it, and wind up visibly before they swing. Everyone wears a parachute.
import { V3, clamp, lerp, damp, smooth, angleTo, rand } from '../core/math.js';
import { GRAVITY, headingYaw } from './player.js';

const FEET = 0.92;

export class Guard {
  constructor(world, { base = null, p, yaw = 0, kind = 'guard', hp = 3, armed = true, patrol = null, name = '', brave = 0.5, asleep = false }) {
    Object.assign(this, { world, base, kind, hp, armed, patrol, name, brave, asleep });
    this.max = hp;
    this.p = p.clone();
    this.v = new V3();
    this.pos = new V3();
    this.vel = new V3();
    this.yaw = yaw;
    this.home = p.clone();
    this.state = asleep ? 'wait' : 'patrol';
    this.t = rand(0, 2);
    this.alive = true;
    this.phase = rand(0, 6);
    this.runV = 0;
    this.leg = 0;
    this.seen = 0;
    this.kick = 0;
    this.cool = rand(0.6, 1.6);
    this.stun = 0;
    this.sight = 0;
    this.up = new V3(0, 1, 0);
    this.sync();
  }
  sync() {
    if (this.base) {
      this.base.toWorld(this.p, this.pos);
      this.base.velAt(this.pos, this.vel).add(this.base.dirToWorld(this.v, _a));
    } else {
      this.pos.copy(this.p);
      this.vel.copy(this.v);
    }
  }
  go(s) {
    if (this.state === s) return;
    this.state = s;
    this.t = 0;
  }
  get wildness() {
    const c = this.base;
    return c ? clamp(Math.hypot(c.accel.x, c.accel.z) / 9) : 0;
  }

  step(dt, player) {
    this.t += dt;
    this.kick = Math.max(0, this.kick - dt * 7);
    if (this.state === 'thrown' || this.state === 'chute') return this.fall(dt);
    if (this.state === 'gone') return;
    const { p, v } = this, same = player.base === this.base, w = this.world;
    if (this.state === 'emerge') {
      // Up through a hatch
      const k = smooth(0, 0.9, this.t);
      p.copy(this.home).y += lerp(-1.7, 0.05, k);
      v.set(0, 0, 0);
      if (this.t > 1) this.alarm(player);
      return this.sync();
    }
    // Physics in the frame
    v.y -= GRAVITY * dt;
    if (this.state === 'down') {
      v.x *= Math.exp(-3 * dt);
      v.z *= Math.exp(-3 * dt);
      this.settle(dt);
      return this.sync();
    }
    let wx = 0, wz = 0, top = 0;
    _d.subVectors(player.p, p);
    const flat = Math.hypot(_d.x, _d.z), away = !same || player.health <= 0 || player.state === 'seat' || _d.y * _d.y + flat * flat > 1800;

    // Can he see you?
    if (!away) {
      _m.copy(p).y += 0.5;
      _a.copy(player.p).setY(player.p.y + 0.35).sub(_m);
      const len = _a.length(), hit = (this.base ? this.base.solids : w.solids).raycast(_m, _a.multiplyScalar(1 / len), len - 0.4, 0, SKIP);
      this.clear = !hit;
      this.sight = damp(this.sight, hit ? 0 : 1, hit ? 1.6 : 0.8, dt);
    } else this.clear = false;

    if (this.stun > 0) {
      this.stun -= dt;
      if (this.stun <= 0) this.go('fight');
      v.x *= Math.exp(-3.2 * dt);
      v.z *= Math.exp(-3.2 * dt);
    } else if (this.state === 'wait') {
      if (!this.asleep) this.go('patrol');
    } else if (this.state === 'patrol') {
      const pts = this.patrol;
      if (pts?.length) {
        const to = pts[this.leg % pts.length], dx = to.x - p.x, dz = to.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.35) {
          this.pause = (this.pause || 0) + dt;
          if (this.pause > 2.2) {
            this.pause = 0;
            this.leg++;
          }
        } else {
          wx = dx / d;
          wz = dz / d;
          top = 1.5;
          this.face(Math.atan2(-wx, -wz), 5, dt);
        }
      }
      if (!away && (this.clear || flat < 4) && flat < 30) {
        this.seen += dt * (flat < 5 ? 4 : 1.6);
        if (this.seen > 0.55) this.alarm(player);
      }
    } else if (this.state === 'fight') {
      if (away) {
        if (this.t > 3 && !same) this.go('patrol');
      } else {
        const want = Math.atan2(-_d.x, -_d.z);
        this.face(want, 9, dt);
        const near = flat < (this.armed ? 2.3 : 2.0);
        this.cool -= dt;
        if (near && Math.abs(_d.y) < 1.4) {
          if (this.cool < 0.9 && w.time > (w.meleeFree || 0)) {
            w.meleeFree = w.time + 0.7;
            this.go('swing');
          }
        } else if (this.armed) {
          // Keep a working distance; edge along the hull rather than off it.
          const best = 7, gap = flat - best;
          if (Math.abs(gap) > 2 && this.brave > 0.3) {
            const s = Math.sign(gap);
            wx = (_d.x / flat) * s * 0.25;
            wz = (_d.z / flat) * s;
            top = 1.7;
          }
          if (this.cool <= 0 && this.clear && this.sight > 0.35 && w.time > (w.shotFree || 0)) {
            w.shotFree = w.time + 1.0;
            this.burst = 2 + ((Math.random() * 3) | 0);
            this.go('shoot');
            w.emit('raise', this);
          }
        } else {
          wx = _d.x / flat;
          wz = _d.z / flat;
          top = flat > 5 ? 4.4 : 2.8;
        }
      }
    } else if (this.state === 'shoot') {
      if (away) this.go('fight');
      this.face(Math.atan2(-_d.x, -_d.z), 11, dt);
      if (flat < 1.9) {
        this.cool = 0.3;
        this.go('fight');
      } else if (this.t > 0.5) {
        // Shots spread; they find you if you stand still in the open.
        this.next = (this.next ?? 0) - dt;
        if (this.next <= 0) {
          this.next = 0.13;
          this.kick = 1;
          this.shoot(player, flat);
          if (--this.burst <= 0) {
            this.next = undefined;
            this.cool = rand(1.5, 2.6);
            this.go('fight');
          }
        }
      }
    } else if (this.state === 'swing') {
      this.face(Math.atan2(-_d.x, -_d.z), this.t < 0.4 ? 10 : 2, dt);
      const wind = this.kind === 'dray' ? 0.62 : 0.48;
      if (this.t > wind && !this.landedBlow) {
        this.landedBlow = true;
        if (flat < 2.25 && Math.abs(_d.y) < 1.4 && player.state !== 'climb') {
          player.damage(this.kind === 'dray' ? 24 : 14, 'fist');
          player.v.x += (_d.x / flat) * 3.4;
          player.v.z += (_d.z / flat) * 3.4;
          w.emit('hitplayer', { guard: this, player });
        }
      }
      if (this.t > wind + 0.55) {
        this.landedBlow = false;
        this.cool = this.kind === 'dray' ? rand(0.7, 1.2) : rand(1.0, 1.8);
        this.open = 0.9;
        this.go('fight');
      }
    }
    this.open = Math.max(0, (this.open || 0) - dt);
    // Up against a crate: go round it by the nearer side
    if (this.snag > 0 && top) {
      this.snag -= dt;
      this.lane ||= Math.sign(p.x || player.p.x || 1) * 1.04;
      const dx = this.lane - p.x;
      if (Math.abs(dx) > 0.1) (wx = Math.sign(dx)), (wz *= 0.25);
      else wx = 0;
    } else this.lane = 0;
    if (this.stun <= 0) {
      const k = Math.min(1, 14 * dt);
      v.x += (wx * top - v.x) * k;
      v.z += (wz * top - v.z) * k;
    }
    this.runV = Math.hypot(v.x, v.z);
    this.phase += this.runV * dt * 3.6;
    this.settle(dt);
    this.sync();
    // Off the edge: gone, under a canopy
    const b = this.base?.model?.inside && this.base.model.bay, sheltered = b && p.y > b.y0 - 1 && p.y < b.y1 && Math.abs(p.x) < b.x + 0.4 && p.z < b.z1 - 1.5;
    if (this.base && !this.grounded && !sheltered && (this.lost = (this.lost || 0) + dt) > 0.55) this.thrown(null);
    if (this.grounded) this.lost = 0;
  }
  face(want, rate, dt) {
    this.yaw += angleTo(this.yaw, want) * (1 - Math.exp(-rate * dt));
  }
  alarm(player) {
    if (this.state === 'fight') return;
    this.go('fight');
    this.cool = rand(0.5, 1.1);
    this.world.emit('alarm', this);
    for (const g of this.world.guards) if (g !== this && g.base === this.base && g.alive && g.state === 'patrol') {
      g.seen = Math.max(g.seen, 0.2);
      if (g.pos.distanceTo(this.pos) < 9) g.alarm(player);
    }
  }
  settle(dt) {
    const { p, v } = this;
    p.addScaledVector(v, dt);
    this.grounded = false;
    const solids = this.base ? this.base.solids : this.world.solids;
    for (const [oy, r] of this.base?.model?.inside ? [[-0.64, 0.28], [0.1, 0.28]] : [[-0.58, 0.34], [0.1, 0.33]]) {
      _c.set(p.x, p.y + oy, p.z);
      _c0.copy(_c);
      solids.resolve(_c, r, (n, depth, s) => {
        const vn = v.dot(n);
        if (vn < 0) v.addScaledVector(n, -vn);
        if (n.y > 0.55) this.grounded = true;
        else if (s.cargo !== undefined && Math.abs(n.z) > 0.5) this.snag = 0.8;
      });
      p.add(_c.sub(_c0));
    }
    if (!this.base) {
      const g = this.world.bed(p.x, p.z);
      if (p.y - FEET < g) {
        p.y = g + FEET;
        v.y = Math.max(0, v.y);
        this.grounded = true;
      }
    }
  }
  shoot(player, dist) {
    const w = this.world, spd = Math.hypot(player.v.x, player.v.z);
    const from = this.muzzle(_m), chance = clamp(0.16 + this.sight * 0.42 - spd * 0.055 - dist * 0.012 + (player.blow ? -0.12 : 0), 0.04, 0.62);
    const hit = this.clear && Math.random() < chance, to = _t.copy(player.pos);
    to.y += 0.2;
    if (!hit) to.add(_a.set(rand(-1, 1), rand(-0.5, 1.1), rand(-1, 1)).multiplyScalar(0.7 + dist * 0.07));
    w.emit('shot', { from: from.clone(), to: to.clone(), hit, guard: this });
    if (hit) player.damage(9, 'shot');
  }
  /** Where the barrel ends, world space. */
  muzzle(out) {
    out.set(this.p.x - Math.sin(this.yaw) * 0.75, this.p.y + 0.42, this.p.z - Math.cos(this.yaw) * 0.75);
    return this.base ? this.base.toWorld(out, out) : out;
  }

  /** Hit by the player: n 0 jab, 1 cross, 2 kick. */
  struck(n, player) {
    if (!this.alive) return;
    const w = this.world;
    _a.subVectors(this.p, player.p).setY(0).normalize();
    if (this.kind === 'dray' && this.stun <= 0 && !this.open && this.state !== 'swing' && n < 2) {
      // He blocks unless you wait for his swing, kick, or yank him off balance.
      w.emit('block', { at: this.pos.clone(), guard: this });
      this.cool = Math.min(this.cool, 0.35);
      this.v.addScaledVector(_a, 1.2);
      return;
    }
    if (this.state === 'patrol') this.alarm(player);
    this.landedBlow = false;
    this.hp -= n === 2 ? 1.6 : 1;
    this.stun = n === 2 ? 0.95 : 0.5;
    this.hitT = 0;
    this.go('stagger');
    this.v.addScaledVector(_a, n === 2 ? 6.4 : 1.8);
    if (n === 2) this.v.y += 2;
    w.emit('hit', { at: this.pos.clone(), n, guard: this });
    if (this.hp <= 0) this.beaten(_a, n);
  }
  yanked(player) {
    if (!this.alive) return;
    _a.subVectors(player.p, this.p).setY(0);
    const d = _a.length();
    _a.multiplyScalar(1 / Math.max(0.1, d));
    this.v.addScaledVector(_a, clamp(d * 1.5, 5, 13));
    this.v.y += 2.6;
    this.stun = this.kind === 'dray' ? 1.1 : 1.6;
    this.hp -= 0.5;
    this.landedBlow = false;
    this.go('stagger');
    if (this.hp <= 0) this.beaten(_a.negate(), 3);
  }
  beaten(dir, n) {
    this.alive = false;
    this.world.emit('beaten', { guard: this, blow: n });
    if (this.kind === 'dray') {
      this.stun = 9;
      return this.go('down');
    }
    // Outside there is a great deal of nothing to fall into.
    const inside = this.base?.model?.inside && this.p.z < this.base.model.bay.z1 - 2;
    if (this.base && !inside) this.thrown(dir);
    else this.go('down');
  }
  thrown(dir) {
    const c = this.base;
    this.alive = false;
    this.sync();
    if (c) {
      _b.copy(dir || _a.set(Math.sign(this.p.x) || 1, 0, 0));
      _b.x = (Math.sign(this.p.x + _b.x * 0.4) || 1) * 0.9;
      _b.y = 0.7;
      c.dirToWorld(_b.normalize(), _b);
      this.v.copy(this.vel).addScaledVector(_b, 7.5);
      this.yaw += headingYaw(c.q);
    }
    this.p.copy(this.pos);
    this.base = null;
    this.go('thrown');
    this.world.emit('thrown', this);
  }
  fall(dt) {
    const { p, v } = this;
    v.y -= GRAVITY * dt;
    if (this.state === 'thrown') {
      const s = v.length();
      v.multiplyScalar(1 - Math.min(0.5, (GRAVITY / 3100) * s * dt));
      if (this.t > 1.3) this.go('chute');
    } else {
      const k = 1 - Math.exp(-lerp(0.8, 3, smooth(0, 1.2, this.t)) * dt);
      v.lerp(_a.set(-Math.sin(this.yaw) * 5 + this.world.wind.x * 0.6, -4.4, -Math.cos(this.yaw) * 5 + this.world.wind.z * 0.6), k);
      this.yaw += Math.sin(this.t * 0.4) * 0.3 * dt;
    }
    p.addScaledVector(v, dt);
    const g = this.world.ground(p.x, p.z);
    if (p.y - FEET < g) {
      if (g < 0.1) this.world.emit('splash', { at: p.clone(), speed: 6 });
      this.go('gone');
    }
    if (this.t > 60) this.go('gone');
    this.sync();
  }
}
const SKIP = (s) => !!(s.seat || s.wing);
const _a = new V3(), _b = new V3(), _c = new V3(), _c0 = new V3(), _d = new V3(), _m = new V3(), _t = new V3();
