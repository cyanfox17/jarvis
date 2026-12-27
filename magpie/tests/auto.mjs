// Plays any mission by itself, picking the right bot for each phase. Used by the mission test in
// Node, and in the browser to photograph every scene.
import { V3 } from '../js/core/math.js';
import { SwingBot, CatchBot, FightBot, FlyBot } from './bots.mjs';
import { LOADER, Y } from '../js/world/harbour.js';
import { STRIPS, KNOLLS } from '../js/world/layout.js';
import { predictDrop } from '../js/game/threats.js';
import * as M from '../js/game/missions.js';

export class Auto {
  constructor(game, opts = {}) {
    this.g = game;
    this.opts = opts;
    this.swing = new SwingBot(game);
    this.grab = new CatchBot(game);
    this.fight = new FightBot(game);
    this.fly = new FlyBot(game);
    this.lap = 0;
  }
  /** Presses the pad for this instant. */
  step(dt, pad) {
    const { g } = this, p = g.player, phase = g.phase, c = g.mission.plane;
    pad.throttle = 0;
    pad.held = {};
    pad.move.x = pad.move.y = 0;
    if (g.over) return;
    if (phase === 'yard') this.swing.step(dt, pad, new V3(LOADER.x - 26, Y + 36.5, LOADER.z));
    else if (phase === 'bridge') this.bridge(dt, pad);
    else if (['boom', 'pass', 'line', 'haul', 'jump'].includes(phase)) this.grab.step(dt, pad, c, phase === 'pass' ? 60 : 84);
    else if (['roof', 'bay', 'dray'].includes(phase)) p.base ? this.fight.step(dt, pad, p.base.model.hatch.clone().setY(p.p.y)) : this.grab.step(dt, pad, c, 110);
    else if (p.state === 'seat') this.pilot(pad, phase, c);
  }
  bridge(dt, pad) {
    const { world } = this.g, p = this.g.player;
    const B = world.bridge, foe = world.guards.some((g) => g.alive && g.state !== 'gone' && g.pos.distanceTo(p.pos) < 14);
    if (foe && p.state === 'ground' && p.pos.y > B.deck) return this.fight.step(dt, pad);
    // Along the deck, over the side at the scaffold, down to the gantry
    const at = p.pos.y > B.deck - 2 ? new V3(B.x - 19, B.deck + 1, p.pos.x > B.x - 22 ? 9 : 2) : p.pos.y > B.deck - 6 ? new V3(B.x - 19, B.deck - 9, 3) : new V3(B.x, B.gantry + 1, 0);
    const d = at.clone().sub(p.pos);
    p.camYaw = Math.atan2(-d.x, -d.z);
    p.camPitch = 0;
    pad.move.y = 1;
    if (p.pos.y > B.deck && Math.abs(p.pos.x - B.x + 19) < 3 && Math.abs(p.pos.z) > 3 && p.state === 'ground') pad.tap('jump');
  }
  pilot(pad, phase, c) {
    const { g: game, fly } = this, world = game.world;
    const m = game.goalMark, at = m && (typeof m.at === 'function' ? m.at() : m.at);
    if (!at && (phase === 'fly' || phase === 'shrikes')) return;
    if (phase === 'fly') fly.cruise(pad, at, { alt: 330, speed: 88 });
    else if (phase === 'land') fly.land(pad, STRIPS.kittiwake, 3.8);
    else if (phase === 'shrikes') {
      // Turn like someone in a hurry, and ease off before the valley
      fly.cruise(pad, at, { alt: 260, speed: c.pos.distanceTo(new V3(2650, 260, 5052)) < 2600 ? 88 : 120, bank: 0.95 });
      if (game.missiles.some((x) => !x.fooled && x.dist < 620)) pad.tap('flare');
    } else if (phase === 'drop') {
      // Up the valley over all three, round over the sea, and again
      const left = KNOLLS.filter((k) => game.marks.some((x) => x.id === k.name)), out = new V3(), sent = c.model.cargo.filter((x) => x.sent).length;
      const LAP = [[2800, 5008, 200], [3900, 4694, 150], ...KNOLLS.map((k) => [k.x, k.z, 105, k]), [7900, 2850, 190], [8700, 1300, 260], [5600, 900, 260], [2700, 2600, 260], [1300, 4900, 250]];
      // Steer the landing mark, not the nose: it runs a couple of hundred metres ahead
      const seen = predictDrop(world, c, out), w = LAP[this.lap % LAP.length], lead = w[3] && seen ? out : c.pos;
      const d = new V3(w[0] - lead.x, 0, w[1] - lead.z), dist = d.length();
      if (dist < (w[3] ? 12 : 500) || (w[3] && dist < 500 && d.dot(c.vel) < 0)) this.lap = (this.lap + 1) % LAP.length;
      const nx = LAP[(this.lap + 1) % LAP.length];
      // Line up early on the next one
      const at = w[3] || dist > 700 ? new V3(w[0], w[2], w[1]) : new V3((w[0] + nx[0]) / 2, w[2], (w[1] + nx[1]) / 2);
      if (w[3] && seen) {
        const v = c.vel.clone().setY(0).normalize(), off = out.clone().sub(c.pos).setY(0);
        at.sub(off.addScaledVector(v, -off.dot(v)));
      }
      fly.cruise(pad, at, { alt: w[2], speed: 80, clear: w[3] ? 45 : 90, bank: w[3] ? 0.62 : 0.95 });
      if (this.opts.drops) { predictDrop(world, c, out); const m = Math.min(...left.map((k) => Math.hypot(out.x - k.x, out.z - k.z))); if (m < 300 && (this.n = (this.n || 0) + 1) % 20 === 0) console.log(sent, '      ', this.lap, c.pos.toArray().map(f).join(','), 'v', f(c.speed), 'pred', out.toArray().map(f).join(','), 'miss', f(m), 'hdg', f(c.flight.heading), 'g', f(world.ground(c.pos.x, c.pos.z))); }
      const over = sent < 3 && seen && left.find((k) => Math.hypot(out.x - k.x, out.z - k.z) < 40);
      if (over && !(this.sent?.[over.name] > world.time - 14)) {
        (this.sent ||= {})[over.name] = world.time; // one each: wait to see it land
        pad.tap('drop');
      }
    } else if (phase === 'glide' || phase === 'final') {
      const s = STRIPS.hallam, r = game.relative(s, c.pos), back = -r.along;
      if (back > 1200 && Math.abs(r.side) > back * 0.18) {
        const gate = M.fix(s, Math.min(3200, back * 0.6), 0);
        fly.cruise(pad, gate, { speed: 80 });
        const fl = c.flight, v = fl.vs * 1.45;
        pad.move.y = -(Math.max(-0.5, Math.min(0.5, (Math.max(-0.14, Math.min(0.12, (fl.speed - v) * 0.02)) - 0.06 - Math.asin(fl.vel.y / fl.speed)) * 3)) || 0.001);
      } else fly.land(pad, s, 4.6, true);
    }
  }
}
const f = (n) => n.toFixed(1);
