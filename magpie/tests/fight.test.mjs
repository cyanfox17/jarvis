// Fighting on a moving aircraft. Run: node tests/fight.test.mjs
import { makeWorld, V3, check, finish, Pad, aimAt, lookAt } from './harness.mjs';
import { Craft } from '../js/craft/craft.js';
import { Player } from '../js/actors/player.js';
import { Guard } from '../js/actors/guards.js';

const dt = 1 / 120, f = (n) => n.toFixed(1);
async function fight(kind, spawn, guards, { bot = true, secs = 60 } = {}) {
  const w = await makeWorld(), pad = new Pad(), p = new Player(w), c = new Craft(kind, w.scene), log = {};
  w.crafts.push(c);
  c.mode = 'ai';
  c.ramp = c.rampTarget = 1;
  c.flight.gear = c.flight.gearTarget = kind === 'pelican' ? 1 : 0;
  c.pilot.set(new V3(0, 900, 9000), 0, kind === 'heron' ? 62 : kind === 'gannet' ? 85 : 50).follow([[0, 950, -9000]]);
  c.step(dt, {}, w.env);
  c.draw(); // positions the ramp's collision
  for (const k of ['shot', 'hit', 'thrown', 'beaten', 'hurt', 'down', 'block', 'alarm', 'hitplayer']) w.on(k, () => (log[k] = (log[k] || 0) + 1));
  p.place(spawn, 0, c);
  for (const g of guards) w.guards.push(new Guard(w, { base: c, ...g }));
  let t = 0;
  for (; t < secs && p.health > 0; t += dt) {
    const foes = w.guards.filter((g) => g.alive);
    if (!foes.length) break;
    if (bot) {
      const g = foes.sort((a, b) => a.p.distanceTo(p.p) - b.p.distanceTo(p.p))[0], d = g.p.distanceTo(p.p);
      lookAt(p, g.pos);
      pad.move.y = d > 1.4 ? 1 : 0;
      pad.move.x = d > 4 ? Math.sin(t * 2.2) * 0.5 : 0;
      if (d < 2.2 && (!p.blow || p.blow.k > 0.4) && Math.random() < 0.12) pad.tap('act');
      if (d > 4 && d < 14 && p.hook.state === 'idle' && Math.random() < 0.01) if (aimAt(p, g.pos)?.guard) pad.tap('hook');
    }
    w.step(dt);
    c.step(dt, {}, w.env);
    p.step(dt, pad);
    for (const g of w.guards) g.step(dt, p);
    pad.clear();
  }
  return { t, p, w, c, log, left: w.guards.filter((g) => g.alive).length };
}
{
  const r = await fight('gannet', new V3(0, 4.2, 9), [{ p: new V3(0, 4, 1), yaw: 3.1 }, { p: new V3(0, 4, -8), yaw: 3.1 }]);
  check('wins a fight on the Gannet roof', r.left === 0 && r.p.health > 0 && r.p.base === r.c, `${f(r.t)} s, health ${f(r.p.health)}, state ${r.p.state}, ${JSON.stringify(r.log)}`);
}
{
  const r = await fight('heron', new V3(0, -0.5, 6.5), [{ p: new V3(1.1, -0.5, 1.5), yaw: 3.1 }, { p: new V3(-1.1, -0.5, -1), yaw: 3.1 }, { p: new V3(1.1, -0.5, -4), yaw: 3.1 }]);
  check('wins a fight in the Heron hold', r.left === 0 && r.p.health > 0 && r.p.base === r.c, `${f(r.t)} s, health ${f(r.p.health)}, inside ${r.p.inside}, p ${r.p.p.toArray().map(f)}, ${JSON.stringify(r.log)}`);
}
{
  // Standing in the open doing nothing should lose, but not at once
  const r = await fight('gannet', new V3(0, 4.2, 9), [{ p: new V3(0, 4, 1), yaw: 3.1 }, { p: new V3(0.5, 4, -1), yaw: 3.1 }], { bot: false, secs: 90 });
  check('idle player is worn down, not deleted', r.p.health <= 0 && r.t > 6, `${f(r.t)} s, health ${f(r.p.health)}, ${JSON.stringify(r.log)}`);
}
{
  const wins = [];
  for (let i = 0; i < 6; i++) wins.push((await fight('pelican', new V3(0, 2.3, 3), [{ p: new V3(0, 2.3, -2.4), yaw: 3.1, armed: false }])).left === 0);
  check('one guard on the Pelican is beatable', wins.filter(Boolean).length >= 5, wins.join(','));
}
finish();
