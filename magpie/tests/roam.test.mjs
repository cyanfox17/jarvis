// Free flight and the scene behind the title: every start works, and nothing breaks if left alone.
import { makeWorld, V3, check, finish, Pad } from './harness.mjs';
import { Lamps } from '../js/gfx/lamps.js';
import { buildHarbour } from '../js/world/harbour.js';
import { buildSites } from '../js/world/sites.js';
import { Game } from '../js/game/game.js';
import { FlyBot } from './bots.mjs';
import * as M from '../js/game/missions.js';

const world = await makeWorld();
world.lamps = new Lamps(null, 1500);
buildHarbour(world);
buildSites(world, null);
const game = new Game(world), dt = 1 / 60;
const run = (mission, secs, drive) => {
  const pad = new Pad();
  game.play(mission);
  for (let t = 0; t < secs; t += dt) {
    pad.held = {};
    pad.throttle = 0;
    pad.move.x = pad.move.y = 0;
    drive?.(pad, t);
    game.step(dt, pad);
    pad.clear();
    const p = game.player.pos;
    if (![p.x, p.y, p.z].every(Number.isFinite)) return 'position lost at ' + t.toFixed(1);
    if (game.over) return `${game.over.type}: ${game.over.why || game.over.title} at ${t.toFixed(1)} s`;
  }
  return 'ok';
};
const bad = [];
for (const place of Object.keys(M.PLACES)) for (const craft of ['pelican', 'heron', 'gannet']) for (const start of ['runway', 'air', 'foot']) {
  M.roam.options = { place, craft, start, mood: 'day' };
  const fly = new FlyBot(game);
  // From the runway: full power and pull up; in the air: hold level; on foot: stand about
  const r = run(M.roam, 24, (pad) => {
    const c = game.player.base;
    if (start === 'foot' || game.player.state !== 'seat') return;
    pad.throttle = 1;
    if (c.flight.speed > c.flight.spec.vr) fly.cruise(pad, c.pos.clone().addScaledVector(c.flight.vel, 60).setY(400), { alt: 400, speed: 90 });
  });
  const c = game.player.base, up = c ? c.pos.y - world.ground(c.pos.x, c.pos.z) : 0;
  if (r !== 'ok' || (start !== 'foot' && up < 12)) bad.push(`${place} ${craft} ${start}: ${r}, ${up.toFixed(0)} m up`);
}
check('free flight: every aircraft, island and start gets away', !bad.length, bad.join('; ') || '36 starts');
// Out of the seat in flight, on to the aircraft, back in again; then off it, wings, canopy, ground
const out = [];
for (const craft of ['pelican', 'heron', 'gannet']) {
  M.roam.options = { place: 'kittiwake', craft, start: 'air', mood: 'day' };
  const p = game.player, seen = [], hit = {};
  const once = (k, f) => (hit[k] ??= (f(), true));
  run(M.roam, 6, (pad, t) => {
    if (t > 1) once('leave', () => pad.tap('act'));
    if (t > 3) once('back', () => { seen.push(`${p.state}/${game.prompt()?.text}`); pad.tap('act'); });
    if (t > 4) once('seat', () => seen.push(p.state));
  });
  if (seen.join() !== 'ground/Take the cockpit,seat') out.push(`${craft}: ${seen}`);
}
{
  M.roam.options = { place: 'kittiwake', craft: 'pelican', start: 'air', mood: 'day' };
  const p = game.player, seen = [], hit = {};
  const once = (k, f) => (hit[k] ??= (f(), true));
  run(M.roam, 110, (pad, t) => {
    if (seen.at(-1) !== p.state) seen.push(p.state);
    if (t > 1) once('leave', () => pad.tap('act'));
    if (t > 2 && p.base) {
      // Off the side of the roof
      const s = p.base.dirToWorld(new V3(1, 0, 0), new V3());
      p.camYaw = Math.atan2(-s.x, -s.z);
      pad.move.y = 1;
      if (((t * 60) | 0) % 40 === 0) pad.tap('jump');
    }
    if (p.state === 'air' && !p.base && p.height > 60 && p.vel.y < -12) once('wings', () => pad.tap('jump'));
    if (p.state === 'glide' && p.height < 120) once('canopy', () => pad.tap('act'));
  });
  const story = seen.join(' ');
  if (!/glide chute (ground|swim)/.test(story) || p.health < 60) out.push(`jump: ${story}, health ${p.health}`);
}
check('climb out in flight, back in, and jump to the ground', !out.length, out.join('; '));
check('title scene runs for two minutes', run(M.title, 120) === 'ok', '');
finish();
