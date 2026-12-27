// Players made of a few rules. They press the same buttons a person would.
import { V3, DEG, clamp } from '../js/core/math.js';
import { lookAt, aimAt, eye } from './pad.mjs';
import { STRIPS, bearing } from '../js/world/layout.js';

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Swings, runs and climbs toward a point. */
export class SwingBot {
  constructor(game) {
    this.g = game;
    this.wait = 0;
  }
  step(dt, pad, goal) {
    const p = this.g.player, h = p.hook, dist = flat(p.pos, goal);
    this.wait -= dt;
    pad.held.reel = false;
    lookAt(p, goal);
    const dx = goal.x - p.pos.x, dz = goal.z - p.pos.z, yaw = Math.atan2(-dx, -dz);
    pad.move.y = 1;
    pad.move.x = 0;
    if (p.state === 'line') {
      const onto = h.solid && dist < 40 && h.at.y > goal.y - 6;
      if (onto) pad.held.reel = true;
      p.camPitch = 0;
      const past = (p.pos.x - h.at.x) * dx + (p.pos.z - h.at.z) * dz > 0;
      if (!onto && h.t > 0.9 && ((past && p.vel.y > 1.5 && p.vel.y > 0.55 * Math.hypot(p.vel.x, p.vel.z)) || h.t > 9)) {
        pad.tap('jump');
        this.wait = 0.25;
      }
      if (h.t > 4 && Math.hypot(p.vel.x, p.vel.z) < 4) pad.held.reel = true; // stuck: climb
      return;
    }
    if (p.state === 'glide') pad.tap('act');
    if (dist < 5 && p.state === 'ground') return (pad.move.y = 0);
    if (h.state !== 'idle' || this.wait > 0 || p.state === 'climb') return;
    if (p.state === 'ground' && dist < 24 && Math.abs(p.pos.y - goal.y) < 3) return; // walk the rest
    // Look for the best thing to hook
    let best = null, score = -1e9;
    const e = new V3(), d = new V3();
    for (let i = 0; i < 46; i++) {
      p.camYaw = yaw + (Math.random() - 0.5) * 1.3;
      p.camPitch = 0.02 + Math.random() * 0.85;
      e.copy(eye(p));
      const a = p.seek(e, p.camDir(d));
      if (!a || a.kind === 'craft' || a.kind === 'guard') continue;
      const up = a.point.y - p.pos.y, gain = dist - flat(a.point, goal), len = a.point.distanceTo(p.pos);
      if (up < 5 && !(gain > 20 && a.point.y > goal.y - 2)) continue;
      const s = gain * 1.1 + Math.min(up, 30) - Math.abs(len - 48) * 0.25 - (flat(a.point, goal) > dist ? 40 : 0);
      if (s > score) (score = s), (best = [p.camYaw, p.camPitch]);
    }
    if (best) {
      [p.camYaw, p.camPitch] = best;
      e.copy(eye(p));
      p.seek(e, p.camDir(d));
      pad.tap('hook');
      this.wait = 0.6;
    } else {
      p.camYaw = yaw;
      p.camPitch = 0;
      if (p.state === 'ground' && Math.random() < 0.03) pad.tap('jump');
    }
  }
}

/** Hooks a passing aircraft and reels in. */
export class CatchBot {
  constructor(game) {
    this.g = game;
    this.n = 0;
  }
  step(dt, pad, craft, range = 80) {
    const p = this.g.player, h = p.hook;
    pad.held.reel = false;
    pad.move.x = pad.move.y = 0;
    if (p.state === 'line' && h.craft === craft) {
      pad.held.reel = h.t > 0.8;
      lookAt(p, craft.pos);
      return;
    }
    // Still hanging from something else: climb it, and let go once the aircraft is close
    if (p.state === 'line' && p.pos.distanceTo(craft.pos) > range) return void (pad.held.reel = true);
    if (p.state === 'line' && h.state === 'set') return pad.tap('hook');
    lookAt(p, craft.pos);
    if (h.state === 'idle' && p.pos.distanceTo(craft.pos) < range) {
      for (const k of craft.model.hooks) if (aimAt(p, craft.toWorld(k.p, new V3()))?.craft === craft) {
        pad.tap('hook');
        this.n++;
        return;
      }
    }
  }
}

/** Closes in, punches, dodges a little, holds on when the aircraft rolls. */
export class FightBot {
  constructor(game) {
    this.g = game;
  }
  step(dt, pad, at = null) {
    const g = this.g, p = g.player, c = p.base, t = g.world.time;
    pad.held.reel = false;
    pad.move.x = pad.move.y = 0;
    if (p.state === 'line') return void (pad.held.reel = true);
    if (g.warning) (g.warning.t -= dt), g.warning.t < -3 && (g.warning = null);
    const rolling = g.warning && g.warning.t < 0.5 && !p.inside;
    if (rolling && p.state === 'ground') return void (pad.held.reel = true);
    // On top of the Heron: in through the roof
    const roof = c?.model.roofHatch;
    if (roof && !p.inside && p.state === 'ground') {
      lookAt(p, c.toWorld(roof, new V3()));
      pad.move.y = 1;
      if (g.prompt()?.roof) pad.tap('act');
      return;
    }
    const foes = g.world.guards.filter((x) => x.alive && x.base === c && x.state !== 'emerge' && x.state !== 'gone');
    const foe = foes.sort((a, b) => a.p.distanceTo(p.p) - b.p.distanceTo(p.p))[0];
    if (foe) {
      const d = foe.p.distanceTo(p.p);
      lookAt(p, foe.pos);
      const wait = foe.kind === 'dray' && !foe.open && foe.stun <= 0 && foe.state !== 'swing';
      pad.move.y = d > 1.5 ? 1 : wait && d < 2.2 ? -0.4 : 0;
      if (wait && p.hook.state === 'idle' && d > 3 && Math.random() < 0.03 && aimAt(p, foe.pos)?.guard) return pad.tap('hook');
      if (d < 2.2 && !wait && Math.random() < 0.13) pad.tap('act');
      return;
    }
    if (at && c) {
      const w = c.toWorld(at, new V3()), d = p.p.distanceTo(at);
      lookAt(p, w);
      pad.move.y = d > 0.9 ? Math.min(1, d) : 0;
      if (Math.hypot(p.p.x - at.x, p.p.z - at.z) < 1.4 && Math.random() < 0.1) pad.tap('act');
    }
  }
}

/** Flies the real flight model with stick and throttle. */
export class FlyBot {
  constructor(game) {
    this.g = game;
    this.roll = 0;
  }
  bankTo(f, want) {
    return clamp((want - f.bank) * 2.2 + f.w.z * 0.6, -1, 1) || 0.001;
  }
  /** Heading and height hold toward a point. */
  cruise(pad, at, { alt = at.y, speed = null, clear = 130, bank = 0.62 } = {}) {
    const f = this.g.player.base.flight, d = at.clone().sub(f.pos), want = Math.atan2(d.x, -d.z) / DEG;
    let e = ((want - f.heading + 540) % 360) - 180;
    pad.move.x = this.bankTo(f, clamp(e * 0.035, -bank, bank));
    const g = Math.max(this.g.world.ground(f.pos.x + f.vel.x * 6, f.pos.z + f.vel.z * 6), this.g.world.ground(f.pos.x + f.vel.x * 12, f.pos.z + f.vel.z * 12));
    const y = Math.max(alt, g + clear), vy = clamp((y - f.pos.y) * 0.12, -7, 8);
    pad.move.y = -(clamp((vy - f.vel.y) * 0.1, -0.5, 0.6) || 0.001);
    pad.throttle = clamp(((speed || f.spec.cruise) - f.speed) * 0.1, -1, 1);
    return e;
  }
  /** Down the slope to a strip, then stop. */
  land(pad, strip, slope = 3, dead = false) {
    const f = this.g.player.base.flight, s = f.spec, r = this.g.relative(strip, f.pos), h = r.height + s.gear[1][1], back = -r.along;
    const k = Math.tan(slope * DEG), err = ((strip.heading - f.heading + 540) % 360) - 180;
    const wide = r.side + ((f.vel.x * -bearing(strip.heading).z + f.vel.z * bearing(strip.heading).x) || 0) * 4.5;
    pad.held.brake = false;
    if (f.onGround) {
      pad.held.brake = f.speed > 1;
      pad.throttle = -1;
      pad.move.y = 0.001;
      pad.move.x = 0;
      // Steer for the middle, gently at speed
      pad.move.x = clamp((err * 0.05 - r.side * 0.02) * 1.2, -0.6, 0.6);
      return;
    }
    pad.move.x = this.bankTo(f, clamp(err * 0.03 - wide * (back > 1500 ? 0.0022 : 0.006), -0.55, 0.55));
    const vapp = dead ? f.vs * 1.34 : s.vapp + (back > 900 ? 8 : 0), flare = h < 11 * (s.b / 30) + (dead ? 7 : 4) && back < 260;
    if (!s.fixedGear && f.gearTarget < 0.5 && (back < 3000 || (dead && (f.speed > vapp * 1.12 || h > back * k * 1.2) && back < 6500)) && Math.random() < 0.1) pad.tap('gear');
    if (f.flapTarget < 0.9 && back < (dead ? 2300 : 2600) && (!dead || f.speed > vapp * 0.97 || h > back * k) && Math.random() < 0.05) pad.tap('flaps');
    // Hold the slope with the stick; without engines, never at the price of too little speed
    let vy = flare ? -0.9 : -f.speed * Math.sin(slope * DEG) + clamp((back * k - h) * 0.25, dead ? -9 : -4, 2.5);
    if (dead && !flare && f.speed < vapp) vy = Math.min(vy, -f.speed * (0.085 + (vapp - f.speed) * 0.02));
    pad.move.y = -(clamp((vy - f.vel.y) * (s.fixedGear ? 0.16 : 0.055 + (flare ? 0.03 : 0)), -0.6, 0.7) || 0.001);
    pad.throttle = flare ? -0.6 : clamp((vapp - f.speed) * 0.12, -0.6, 0.6);
  }
}
export { STRIPS };
