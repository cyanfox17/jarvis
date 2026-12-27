// Movement, swinging, boarding, gliding. Run: node tests/player.test.mjs
import { makeWorld, V3, check, finish, Pad, aimAt, lookAt, eye, clamp } from './harness.mjs';
import { buildHarbour, CRANES, LOADER } from '../js/world/harbour.js';
import { Craft } from '../js/craft/craft.js';
import { makePelican, makeHeron, makeGannet } from '../js/craft/models.js';
import { Player } from '../js/actors/player.js';

const dt = 1 / 120, w = await makeWorld();
buildHarbour(w);
const pad = new Pad(), p = new Player(w);
const log = [];
for (const k of ['land', 'hurt', 'down', 'splash', 'bite', 'aboard', 'snap', 'thump']) w.on(k, (d) => log.push(k));
const run = (secs, each) => {
  for (let t = 0; t < secs; t += dt) {
    if (each && each(t)) return t;
    w.step(dt);
    for (const c of w.crafts) c.step(dt, {}, w.env);
    p.step(dt, pad);
    pad.clear();
  }
  return secs;
};
const f = (n) => n.toFixed(1);

// 1. Standing and running on the quay
p.place(new V3(-3300, 6, 4300), 0);
run(1);
check('stands on the quay', p.state === 'ground' && Math.abs(p.pos.y - 4.96) < 0.15, `y ${f(p.pos.y)}`);
pad.move.y = 1;
const z0 = p.pos.z;
run(2);
check('runs north', z0 - p.pos.z > 12 && z0 - p.pos.z < 16, `${f(z0 - p.pos.z)} m in 2 s`);
pad.tap('jump');
let top = 0;
run(1.2, () => void (top = Math.max(top, p.pos.y)));
check('jumps and lands', top > 6 && top < 7.2 && p.state === 'ground', `top ${f(top - 4.96)} m`);
pad.move.y = 0;

// 2. On the crane, then swinging north crane by crane
const crane = CRANES[0];
p.place(new V3(crane.x + 10, 60, crane.z + 4.3), 0);
run(2.5);
check('stands on the crane walkway', p.state === 'ground' && p.pos.y > 38, `y ${f(p.pos.y)}`);
let far = p.pos.z, t = 0, falls = 0;
{
  let i = 1, phase = 'aim', wait = 0;
  pad.move.y = 1;
  t = run(60, () => {
    const c = CRANES[i];
    if (!c) return p.pos.z < CRANES[4].z - 5 || (i > 4 && p.pos.z < CRANES[4].z + 12);
    lookAt(p, new V3(c.x, 44, c.z));
    if (p.hook.state === 'idle' && wait <= 0) {
      if (p.state === 'ground' && p.pos.y > 20 && p.pos.z > c.z + 60) {
        // run to the edge and leap
        pad.move.y = 1;
        if (aimAt(p, new V3(c.x + 12, 44, c.z)) && p.pos.z < CRANES[i - 1].z - 1) pad.tap('hook');
      } else if (p.vel.y < 9 && aimAt(p, new V3(c.x + 12, 44, c.z))) pad.tap('hook');
      if (pad.pressed.hook) wait = 0.5;
    }
    wait -= dt;
    if (p.state === 'line' && p.vel.y > 0.7 * Math.hypot(p.vel.x, p.vel.z) && p.hook.t > 0.8) {
      pad.tap('jump');
      i++;
      wait = 0.3;
    }
    if (p.pos.y < 6 && p.state === 'ground') falls++;
    far = Math.min(far, p.pos.z);
    return false;
  });
  pad.move.y = 0;
}
check('swings the length of the harbour', far < CRANES[4].z + 14 && p.health > 0, `reached z ${f(far)} in ${f(t)} s, best speed ${f(p.stats.best)} m/s, ground frames ${falls}, health ${f(p.health)}`);

// 3. Catch the Pelican on its take-off run from the ore loader
const plane = new Craft('pelican', w.scene);
w.crafts.push(plane);
plane.mode = 'ai';
plane.pilot.set(new V3(-3500, 5.9, 5000), 0, 0).takeoff({ accel: 3.4, lift: 41, then: [[-3500, 70, 3500, 50], [-3300, 130, 2500, 54], [-2400, 260, 600, 58]] });
p.place(new V3(LOADER.x - 28, 41, LOADER.z), 0);
log.length = 0;
let nearest = 1e9, hooked = 0, peak = 0;
const got = run(60, (s) => {
  const d = p.pos.distanceTo(plane.pos);
  nearest = Math.min(nearest, d);
  if (p.hook.state === 'idle' && d < 62 && !hooked && plane.pos.z < p.pos.z + 34) {
    if (aimAt(p, plane.toWorld(plane.model.hooks[0].p, new V3()))?.craft) {
      pad.tap('hook');
      hooked = s;
    }
  }
  if (p.state === 'line') {
    pad.held.reel = s > hooked + 1.2;
    peak = Math.max(peak, p.hook.dist);
  }
  return p.base === plane && p.state === 'ground';
});
pad.held.reel = false;
check('catches the Pelican and climbs aboard', p.base === plane, `hooked at ${f(hooked)} s, aboard at ${f(got)} s, longest line ${f(peak)} m, health ${f(p.health)}, plane at ${f(plane.speed)} m/s, log ${[...new Set(log)]}`);

// 4. Walk forward on the roof while it flies
if (p.base) {
  const s = p.p.z;
  lookAt(p, plane.toWorld(new V3(0, 2.2, -30), new V3()));
  run(6, () => {
    lookAt(p, plane.toWorld(new V3(0, 2.4, -30), new V3()));
    pad.move.y = p.p.z > plane.model.hatch.z + 0.6 ? 1 : 0;
    return !p.base;
  });
  pad.move.y = 0;
  check('walks up the roof to the hatch', p.base === plane && p.p.z < plane.model.hatch.z + 1.2, `from z ${f(s)} to ${f(p.p.z)}, y ${f(p.p.y)}, state ${p.state}`);
  plane.pilot.shake = 1;
  run(6);
  check('keeps its footing in a hard shake', p.base === plane, `x ${f(p.p.x)} z ${f(p.p.z)} state ${p.state} bank ${f(plane.pilot.bank * 57.3)}`);
}

// 5. Wingsuit and parachute
p.base = null;
p.place(new V3(-1000, 1500, -7000), 0);
p.go('air');
p.v.set(0, -20, -20);
pad.tap('jump');
p.airTime = 1;
run(0.1);
check('wingsuit opens', p.state === 'glide');
run(6);
const a = p.pos.clone();
run(12);
const ratio = Math.hypot(p.pos.x - a.x, p.pos.z - a.z) / (a.y - p.pos.y);
check('wingsuit glide ratio', ratio > 2 && ratio < 3.6, `${f(ratio)} at ${f(p.glideV)} m/s`);
pad.move.y = 1;
run(6);
const dive = p.glideV;
pad.move.y = -1;
const y0 = p.pos.y;
let climb = -1e9;
run(3, () => void (climb = Math.max(climb, p.vel.y)));
check('dives fast and swoops up', dive > 55 && climb > 4, `dive ${f(dive)} m/s, climbs at ${f(climb)} m/s`);
pad.move.y = 0;
pad.tap('act');
run(5);
check('parachute slows the fall', p.state === 'chute' && p.vel.y > -6.5, `vy ${f(p.vel.y)} speed ${f(p.speed)}`);
void [eye, clamp, falls, y0];
// Feet meet metal: from nose to tail the walkable top follows the skin you can see (hatches and domes may stand proud)
{
  const bad = [];
  for (const [make, z0, z1] of [[makePelican, -4.8, 6.2], [makeHeron, -13, 14], [makeGannet, -20.5, 19.5]]) {
    const m = make();
    for (let z = z0; z <= z1; z += 0.35) {
      const h = m.hull.at(z), top = h[0] + h[2], hit = m.solids.raycast(new V3(0, top + 4, z), new V3(0, -1, 0), 8);
      const d = hit ? 4 - hit.t : -9;
      if (d < -0.1 || (d > 0.12 && hit.solid.opts?.hull)) bad.push(`${m.kind} z ${f(z)}: ${f(d)}`);
    }
  }
  check('the roofs carry you where they are drawn', !bad.length, bad.slice(0, 6).join(', '));
}
finish();
