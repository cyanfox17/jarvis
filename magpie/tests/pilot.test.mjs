// AI pilot and handover checks. Run: node tests/pilot.test.mjs
import { V3, DEG } from '../js/core/math.js';
import { Flight } from '../js/craft/flight.js';
import { Pilot } from '../js/craft/pilot.js';
import { GORGE } from '../js/world/layout.js';

let failed = 0;
const check = (n, ok, i) => {
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + n + '  ' + i);
};
const env = { ground: () => 0 }, dt = 1 / 120;
{
  // Take-off run from the south end of Merrow, past the ore loader
  const c = { flight: new Flight('pelican') };
  const p = new Pilot(c);
  p.set(new V3(-3500, 5.9, 5000), 0, 0);
  p.takeoff({ accel: 3.4, lift: 41, then: [[-3500, 60, 3700, 48], [-3300, 90, 2900, 52]] });
  let t = 0, atLoader = null, lift = null;
  while (t < 60 && c.flight.pos.z > 3000) {
    p.step(dt, env);
    t += dt;
    if (!lift && c.flight.pos.y > 7) lift = [c.flight.pos.z, p.speed];
    if (!atLoader && c.flight.pos.z < 4100) atLoader = [t, c.flight.pos.y, p.speed];
  }
  check('take-off passes the loader at hooking height', atLoader && atLoader[1] > 25 && atLoader[1] < 60, `t ${atLoader?.[0].toFixed(1)} s, y ${atLoader?.[1].toFixed(0)}, ${atLoader?.[2].toFixed(0)} m/s; lifted at z ${lift?.[0].toFixed(0)}`);
}
{
  // Heron through the gorge: stays near the centre line
  const c = { flight: new Flight('heron') }, p = new Pilot(c), pts = [];
  for (let z = 3000; z >= -3400; z -= 200) pts.push([GORGE.x(z), z > -400 && z < 400 ? 58 : 70, z, 62]);
  p.set(new V3(GORGE.x(3200), 80, 3200), 0, 62).follow(pts);
  let worst = 0, under = null, bank = 0;
  for (let t = 0; t < 130 && c.flight.pos.z > -3300; t += dt) {
    p.step(dt, env);
    worst = Math.max(worst, Math.abs(c.flight.pos.x - GORGE.x(c.flight.pos.z)));
    bank = Math.max(bank, Math.abs(p.bank));
    if (!under && c.flight.pos.z < 0) under = c.flight.pos.clone();
  }
  check('gorge run keeps to the middle', worst < 60, `worst offset ${worst.toFixed(0)} m, bank ${(bank / DEG).toFixed(0)} deg, under the bridge at y ${under?.y.toFixed(0)} x offset ${(under.x - GORGE.x(0)).toFixed(0)}`);
}
{
  // Handover: no jump in speed or attitude
  for (const kind of ['pelican', 'heron', 'gannet']) {
    const f = new Flight(kind), c = { flight: f }, p = new Pilot(c), v = { pelican: 50, heron: 64, gannet: 88 }[kind];
    f.gear = f.gearTarget = f.spec.fixedGear ? 1 : 0;
    p.set(new V3(0, 400, 0), 40, v).follow([[9000, 420, -9000]]);
    for (let t = 0; t < 6; t += dt) p.step(dt, env);
    f.trim(p.climb);
    f.pathHold = p.climb;
    const y = f.pos.y;
    let worstG = 0;
    for (let t = 0; t < 8; t += dt) {
      f.step(dt, {}, env);
      worstG = Math.max(worstG, Math.abs(f.load - 1));
    }
    check(kind + ' handover is smooth', Math.abs(f.speed - v) < 9 && Math.abs(f.pos.y - y) < 25 && worstG < 0.7, `speed ${v} -> ${f.speed.toFixed(1)}, dy ${(f.pos.y - y).toFixed(1)}, g error ${worstG.toFixed(2)}, stall ${f.vs.toFixed(0)}`);
  }
}
process.exit(failed ? 1 : 0);
