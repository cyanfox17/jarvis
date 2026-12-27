// Flight model checks. Run: node tests/flight.test.mjs
import { Flight, SPECS } from '../js/craft/flight.js';
import { V3, DEG, clamp } from '../js/core/math.js';

const flat = { ground: () => 0 }, dt = 1 / 120;
let failed = 0;
const check = (name, ok, info) => {
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + '  ' + info);
};
const run = (f, secs, input, env = flat, each) => {
  for (let i = 0; i < secs / dt; i++) {
    f.step(dt, typeof input === 'function' ? input(f, i * dt) : input, env);
    if (each && each(f, i * dt)) return i * dt;
  }
  return secs;
};

for (const kind of Object.keys(SPECS)) {
  const s = SPECS[kind];
  console.log('\n' + s.name);
  // Level at cruise, hands off
  let f = new Flight(kind);
  f.gearTarget = f.gear = s.fixedGear ? 1 : 0;
  f.place(new V3(0, 500, 0), 0, s.cruise);
  f.setPower(0.55);
  run(f, 40, {});
  check('holds level flight hands-off', Math.abs(f.vel.y) < 2.5 && Math.abs(f.bank) < 0.03, `vy ${f.vel.y.toFixed(2)} speed ${f.speed.toFixed(1)} alt ${f.pos.y.toFixed(0)} alpha ${(f.alpha / DEG).toFixed(1)}`);
  // Top speed
  f.setPower(1);
  run(f, 90, {});
  check('top speed sensible', f.speed > s.cruise * 1.05 && f.speed < s.vne * 1.1, f.speed.toFixed(1) + ' m/s');
  // Banked turn: holds altitude roughly
  f = new Flight(kind);
  f.gearTarget = f.gear = s.fixedGear ? 1 : 0;
  f.place(new V3(0, 800, 0), 0, s.cruise);
  f.setPower(0.8);
  run(f, 1.2 / s.rate[0] + 0.4, { roll: 1 });
  const b0 = f.bank, h0 = f.heading, y0 = f.pos.y;
  run(f, 8, (g) => ({ roll: clamp((b0 - g.bank) * 4 || 0.001, -1, 1) || 0.001 }));
  check('turns when banked', Math.abs(f.heading - h0) > 15 && Math.abs(f.pos.y - y0) < 90, `bank ${(b0 / DEG).toFixed(0)} turned ${(f.heading - h0).toFixed(0)} deg in 8 s, dAlt ${(f.pos.y - y0).toFixed(0)}`);
  run(f, 8, {});
  check('levels itself when released', Math.abs(f.bank) < 0.06, `bank ${(f.bank / DEG).toFixed(1)}`);
  // Takeoff roll
  f = new Flight(kind);
  f.place(new V3(0, -s.gear[1][1] - 0.1, 0), 0, 0);
  f.flapTarget = f.flaps = 0.4;
  run(f, 3, { brake: 1 });
  check('sits still on its wheels', f.speed < 0.6 && Math.abs(f.pitch) < 0.06, `speed ${f.speed.toFixed(2)} pitch ${(f.pitch / DEG).toFixed(1)} y ${f.pos.y.toFixed(2)}`);
  f.setPower(1);
  let off = null;
  run(f, 60, (g) => ({ pitch: g.speed > s.vr ? 0.55 : 0 }), flat, (g) => {
    if (g.events.some((e) => e.type === 'liftoff') && off === null) off = [-g.pos.z, g.speed];
    return g.pos.y > 40;
  });
  check('takes off', off && off[0] < 1500 && f.pos.y > 39, `lifts off after ${off && off[0].toFixed(0)} m at ${off && off[1].toFixed(0)} m/s`);
  check('no strike on takeoff', !f.events.some((e) => e.type === 'strike'), JSON.stringify(f.events.filter((e) => e.type === 'strike').slice(0, 1)));
  // Stall
  f = new Flight(kind);
  f.gearTarget = f.gear = s.fixedGear ? 1 : 0;
  f.place(new V3(0, 1500, 0), 0, s.cruise);
  f.setPower(0);
  let minV = 1e9;
  run(f, 40, { pitch: 0.7 }, flat, (g) => {
    minV = Math.min(minV, g.speed);
  });
  check('slows to near stall and stays flyable', minV > f.vs * 0.7 && minV < f.vs * 1.35, `min ${minV.toFixed(1)} vs ${f.vs.toFixed(1)}, bank ${(f.bank / DEG).toFixed(0)}`);
  // Glide, engines out, holding a sensible speed
  f = new Flight(kind);
  f.gearTarget = f.gear = s.fixedGear ? 1 : 0;
  f.engineOk.fill(0);
  f.place(new V3(0, 2400, 0), 0, f.vs * 1.4, -0.03);
  f.spool.fill(0);
  const vg = f.vs * 1.4;
  const glide = (g) => ({ pitch: clamp((clamp((g.speed - vg) * 0.012, -0.12, 0.12) - 0.065 - Math.asin(g.vel.y / g.speed)) * 3, -0.5, 0.5) || 0.001 });
  run(f, 25, glide);
  const z0 = f.pos.z, y1 = f.pos.y;
  run(f, 60, glide);
  const ratio = -(f.pos.z - z0) / (y1 - f.pos.y);
  check('glides', ratio > (kind === 'gannet' ? 13 : 8) && ratio < 24, `ratio ${ratio.toFixed(1)} at ${f.speed.toFixed(0)} m/s`);
  // Hands off with dead engines: must not fall out of the sky
  run(f, 20, {});
  check('hands-off glide stays above the stall', f.speed > f.vs * 0.98 && Math.abs(f.bank) < 0.1, `speed ${f.speed.toFixed(0)} vs ${f.vs.toFixed(0)} vy ${f.vel.y.toFixed(1)}`);
  // Landing on a 3 degree slope with a simple pilot
  f = new Flight(kind);
  const start = 2200, vapp = s.vapp;
  f.place(new V3(0, start * Math.tan(3 * DEG) - s.gear[1][1], start), 0, vapp + 4, -0.02);
  f.flapTarget = f.flaps = 1;
  f.setPower(0.45);
  let touch = null;
  const t = run(f, 90, (g) => {
    const h = g.pos.y + s.gear[1][1], dist = g.pos.z, flare = h < 11 * (s.b / 30) + 4;
    const wantV = flare ? -0.9 : -vapp * Math.sin(3 * DEG) + clamp((dist * Math.tan(3 * DEG) - h) * 0.25, -2.5, 2.5);
    const thr = flare ? -0.6 : clamp((vapp - g.speed) * 0.12 - (g.accel?.z || 0) * 0, -0.4, 0.4);
    return g.onGround ? { brake: 1, throttle: -2 } : { pitch: clamp((wantV - g.vel.y) * 0.16, -0.6, 0.7) || 0.001, throttle: thr };
  }, flat, (g) => {
    touch = touch || g.events.find((e) => e.type === 'touch');
    return touch && g.speed < 1;
  });
  check('lands and stops', touch && touch.sink < 3 && f.speed < 1 && !f.events.some((e) => e.type === 'strike'), `sink ${touch?.sink.toFixed(2)} m/s, stops ${(-f.pos.z).toFixed(0)} m past the threshold, ${t.toFixed(0)} s`);
}
process.exit(failed ? 1 : 0);
