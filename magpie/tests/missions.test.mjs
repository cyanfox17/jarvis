// Plays the missions from start to finish with bots. Run: node tests/missions.test.mjs [harbour|storr|lanterns|roam] [phase]
import { makeWorld, V3, check, finish, Pad } from './harness.mjs';
import { Auto } from './auto.mjs';
import { Lamps } from '../js/gfx/lamps.js';
import { buildHarbour } from '../js/world/harbour.js';
import { buildSites } from '../js/world/sites.js';
import { STRIPS } from '../js/world/layout.js';
import { Game } from '../js/game/game.js';
import * as M from '../js/game/missions.js';

const [, , only, from] = process.argv, f = (n) => n.toFixed(1), dt = 1 / 60;
const world = await makeWorld();
world.lamps = new Lamps(null, 1500);
buildHarbour(world);
buildSites(world, null);
const game = new Game(world), p = game.player, pad = new Pad();
const verbose = process.argv.includes('-v');

function play(mission, at, limit = 900) {
  const auto = new Auto(game, { drops: process.argv.includes('-d') });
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
    const c = mission.plane;
    auto.step(dt, pad);
    if (process.argv.includes('-t') && p.state === 'seat' && (t * 60 | 0) % 180 === 0) { const r = game.relative(game.strip || STRIPS.hallam, c.pos), fl = c.flight; console.log('      ', f(t), 'back', f(-r.along), 'side', f(r.side), 'h', f(r.height), 'v', f(fl.speed), 'vy', f(fl.vel.y), 'gear', fl.gearTarget, 'flap', fl.flapTarget, 'gnd', fl.onGround, 'pitch', f(fl.pitch * 57.3), 'bank', f(fl.bank * 57.3)); }
    if (process.argv.includes('-w') && p.state !== 'seat' && (t * 60 | 0) % 120 === 0) console.log('      ', f(t), phase, p.state, p.pos.toArray().map(f).join(','), 'v', f(p.vel.length()), 'hp', f(p.health), 'hook', p.hook.state, f(p.hook.len), 'foes', world.guards.filter((g) => g.alive && g.state !== 'gone').map((g) => g.state + ':' + f(g.pos.distanceTo(p.pos))).join(' '));
    game.step(dt, pad);
    pad.clear();
  }
  return { t, tries, log, over: game.over };
}

// Nobody gets into a cockpit before the crew has been dealt with, however quick they are
if (!only) {
  const early = [];
  for (const [name, at] of [['harbour', 'line'], ['harbour', 'roof'], ['storr', 'bay'], ['lanterns', 'roof'], ['lanterns', 'dray']]) {
    game.play(M[name], at);
    const c = M[name].plane;
    for (let t = 0; t < 2; t += dt) {
      if (t < 1.2) p.place(c.model.hatch.clone().add(new V3(0, 0.2, 0)), 0, c);
      pad.tap('act');
      game.step(dt, pad);
      pad.clear();
      if (p.state === 'seat') break;
    }
    if (p.state === 'seat') early.push(`${name} ${at}`);
  }
  check('the hatch stays shut until the crew is dealt with', !early.length, early.join(', '));
}

for (const name of ['harbour', 'storr', 'lanterns']) {
  if (only && !only.startsWith('-') && only !== name) continue;
  const t0 = performance.now(), r = play(M[name], from?.startsWith('-') ? null : from);
  const o = r.over;
  check(`${name} can be finished`, o?.type === 'win', `${f(r.t)} s game time, ${r.tries} retries, ${((performance.now() - t0) / 1000).toFixed(1)} s real\n       ${r.log.join('  ')}\n       ${o?.type === 'win' ? JSON.stringify({ title: o.title, landing: o.landing, drops: o.drops, tally: o.tally }) : JSON.stringify({ state: p.state, p: p.pos.toArray().map((n) => Math.round(n)), goal: game.goalText })}`);
}
finish();
