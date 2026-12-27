// Plays the missions from start to finish with bots. Run: node tests/missions.test.mjs [harbour|storr|lanterns|roam] [phase]
import { makeWorld, V3, check, finish, Pad } from './harness.mjs';
import { SwingBot, CatchBot, FightBot, FlyBot } from './bots.mjs';
import { Lamps } from '../js/gfx/lamps.js';
import { buildHarbour, LOADER, Y } from '../js/world/harbour.js';
import { buildSites } from '../js/world/sites.js';
import { STRIPS, KNOLLS } from '../js/world/layout.js';
import { Game } from '../js/game/game.js';
import { predictDrop } from '../js/game/threats.js';
import * as M from '../js/game/missions.js';

const [, , only, from] = process.argv, f = (n) => n.toFixed(1), dt = 1 / 60;
const world = await makeWorld();
world.lamps = new Lamps(null, 1500);
buildHarbour(world);
buildSites(world, null);
const game = new Game(world), p = game.player, pad = new Pad();
const verbose = process.argv.includes('-v');

function play(mission, at, limit = 900) {
  const swing = new SwingBot(game), grab = new CatchBot(game), fight = new FightBot(game), fly = new FlyBot(game);
  let phase = '', t = 0, tries = 0;
  const log = [];
  game.play(mission, at);
  for (; t < limit; t += dt) {
    if (game.phase !== phase) {
      phase = game.phase;
      log.push(`${phase}@${f(t)}`);
      if (verbose) console.log('   ', phase, f(t), 'health', f(p.health));
    }
    if (game.over?.type === 'win') break;
    if (game.over?.type === 'lose' && game.over.t > 1) {
      log.push(`LOST ${game.over.why} (${phase} ${f(t)} s, p ${p.pos.toArray().map((n) => n.toFixed(0))}, ${p.state})`);
      if (verbose) console.log('   ', log.at(-1));
      if (++tries > 3) break;
      game.retry();
      phase = '';
    }
    pad.throttle = 0;
    pad.held = {};
    pad.move.x = pad.move.y = 0;
    const c = mission.plane;
    if (phase === 'yard') swing.step(dt, pad, new V3(LOADER.x - 26, Y + 36.5, LOADER.z));
    else if (phase === 'bridge') bridge(swing, fight);
    else if (['boom', 'pass', 'line', 'haul', 'jump'].includes(phase)) grab.step(dt, pad, c, phase === 'pass' ? 60 : 84);
    else if (['roof', 'bay', 'dray'].includes(phase)) p.base ? fight.step(dt, pad, p.base.model.hatch.clone().setY(p.p.y)) : grab.step(dt, pad, c, 110);
    else if (p.state === 'seat') pilot(fly, phase, c);
    if (process.argv.includes('-t') && p.state === 'seat' && (t * 60 | 0) % 180 === 0) { const r = game.relative(game.strip || STRIPS.hallam, c.pos), fl = c.flight; console.log('      ', f(t), 'back', f(-r.along), 'side', f(r.side), 'h', f(r.height), 'v', f(fl.speed), 'vy', f(fl.vel.y), 'gear', fl.gearTarget, 'flap', fl.flapTarget, 'gnd', fl.onGround, 'pitch', f(fl.pitch * 57.3), 'bank', f(fl.bank * 57.3)); }
    if (process.argv.includes('-w') && p.state !== 'seat' && (t * 60 | 0) % 120 === 0) console.log('      ', f(t), phase, p.state, p.pos.toArray().map(f).join(','), 'v', f(p.vel.length()), 'hp', f(p.health), 'hook', p.hook.state, f(p.hook.len), 'foes', world.guards.filter((g) => g.alive && g.state !== 'gone').map((g) => g.state + ':' + f(g.pos.distanceTo(p.pos))).join(' '));
    game.step(dt, pad);
    pad.clear();
  }
  return { t, tries, log, over: game.over };
}
function bridge(swing, fight) {
  const B = world.bridge, foe = world.guards.some((g) => g.alive && g.state !== 'gone' && g.pos.distanceTo(p.pos) < 14);
  if (foe && p.state === 'ground' && p.pos.y > B.deck) return fight.step(dt, pad);
  // Along the deck, over the side at the scaffold, down to the gantry
  const at = p.pos.y > B.deck - 2 ? new V3(B.x - 19, B.deck + 1, p.pos.x > B.x - 22 ? 9 : 2) : p.pos.y > B.deck - 6 ? new V3(B.x - 19, B.deck - 9, 3) : new V3(B.x, B.gantry + 1, 0);
  const d = at.clone().sub(p.pos);
  p.camYaw = Math.atan2(-d.x, -d.z);
  p.camPitch = 0;
  pad.move.y = 1;
  if (p.pos.y > B.deck && Math.abs(p.pos.x - B.x + 19) < 3 && Math.abs(p.pos.z) > 3 && p.state === 'ground') pad.tap('jump');
}
function pilot(fly, phase, c) {
  const m = game.goalMark, at = m && (typeof m.at === 'function' ? m.at() : m.at);
  if (phase === 'fly') fly.cruise(pad, at, { alt: 330, speed: 88 });
  else if (phase === 'land') fly.land(pad, STRIPS.kittiwake, 3.8);
  else if (phase === 'shrikes') {
    fly.cruise(pad, at, { alt: 260, speed: 120 });
    if (game.missiles.some((x) => !x.fooled && x.dist < 620)) pad.tap('flare');
  } else if (phase === 'drop') {
    // Up the valley over all three, round over the sea, and again
    const left = KNOLLS.filter((k) => game.marks.some((x) => x.id === k.name)), out = new V3(), sent = c.model.cargo.filter((x) => x.sent).length;
    const LAP = [[2800, 5008, 200], [3900, 4694, 150], ...KNOLLS.map((k) => [k.x, k.z, 105, k]), [7900, 2850, 190], [8700, 1300, 260], [5600, 900, 260], [2700, 2600, 260], [1300, 4900, 250]];
    lap.i ??= 0;
    // Steer the landing mark, not the nose: it runs a couple of hundred metres ahead
    const seen = predictDrop(world, c, out), w = LAP[lap.i % LAP.length], lead = w[3] && seen ? out : c.pos;
    const d = new V3(w[0] - lead.x, 0, w[1] - lead.z), dist = d.length();
    if (dist < (w[3] ? 12 : 500) || (w[3] && dist < 500 && d.dot(c.vel) < 0)) lap.i = (lap.i + 1) % LAP.length;
    const nx = LAP[(lap.i + 1) % LAP.length];
    // Line up early on the next one
    const at = w[3] || dist > 700 ? new V3(w[0], w[2], w[1]) : new V3((w[0] + nx[0]) / 2, w[2], (w[1] + nx[1]) / 2);
    if (w[3] && seen) {
      const v = c.vel.clone().setY(0).normalize(), off = out.clone().sub(c.pos).setY(0);
      at.sub(off.addScaledVector(v, -off.dot(v)));
    }
    fly.cruise(pad, at, { alt: w[2], speed: 80, clear: w[3] ? 45 : 90 });
    if (process.argv.includes('-d')) { predictDrop(world, c, out); const m = Math.min(...left.map((k) => Math.hypot(out.x - k.x, out.z - k.z))); if (m < 300 && (lap.t = (lap.t || 0) + 1) % 20 === 0) console.log(sent, '      ', lap.i, c.pos.toArray().map(f).join(','), 'v', f(c.speed), 'pred', out.toArray().map(f).join(','), 'miss', f(m), 'hdg', f(c.flight.heading), 'g', f(world.ground(c.pos.x, c.pos.z))); }
    if (sent < 3 && seen && left.some((k) => Math.hypot(out.x - k.x, out.z - k.z) < 40) && !game.pallets.some((q) => !q.down && Math.hypot(q.pos.x - out.x, q.pos.z - out.z) < 200)) pad.tap('drop');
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
const lap = {};

for (const name of ['harbour', 'storr', 'lanterns']) {
  if (only && !only.startsWith('-') && only !== name) continue;
  const t0 = performance.now(), r = play(M[name], from?.startsWith('-') ? null : from);
  const o = r.over;
  check(`${name} can be finished`, o?.type === 'win', `${f(r.t)} s game time, ${r.tries} retries, ${((performance.now() - t0) / 1000).toFixed(1)} s real\n       ${r.log.join('  ')}\n       ${o?.type === 'win' ? JSON.stringify({ title: o.title, landing: o.landing, drops: o.drops, tally: o.tally }) : JSON.stringify({ state: p.state, p: p.pos.toArray().map((n) => Math.round(n)), goal: game.goalText })}`);
}
finish();
