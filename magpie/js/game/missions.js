// The story, as scripts. Each mission lists its phases in order; `setup` can drop the player in
// at any saved phase. A phase is a generator: it yields seconds to wait or a test to pass.
import { V3, clamp, lerp, DEG } from '../core/math.js';
import { CRANES, LOADER, Y } from '../world/harbour.js';
import { STRIPS, GORGE, BRIDGE, KNOLLS, bearing } from '../world/layout.js';

const FEET = 0.92;
const near = (a, b, r) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 < r * r;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
/** A point on the approach: metres before the threshold, metres above the strip. */
export const fix = (s, back, up, side = 0) => {
  const d = bearing(s.heading), k = -s.length / 2 - back;
  return new V3(s.x + d.x * k - d.z * side, s.y + up, s.z + d.z * k + d.x * side);
};
const aimPoint = (s) => fix(s, -Math.min(300, s.length * 0.2), 1);

/** Puts a craft in the air under AI control. */
function airborne(c, pos, heading, speed, path, opts) {
  c.mode = 'ai';
  c.pilot.set(pos, heading, speed).follow(path, opts);
  c.step(1 / 60, {}, c.envRef);
  return c;
}
/** Seats the player in a craft already flying. */
function flying(G, c, pos, heading, speed, power = 0.6) {
  airborne(c, pos, heading, speed, []);
  G.board(c);
  c.flight.setPower(power);
  G.player.camYaw = 0;
}
const run = (c, secs, env) => {
  for (let t = 0; t < secs; t += 1 / 60) c.step(1 / 60, {}, env);
};
/** Follow a path, then circle until told otherwise. */
function* pathThenLoop(c, loop, opts) {
  yield () => c.pilot.done || c.mode !== 'ai';
  if (c.mode === 'ai') c.pilot.follow(loop, { loop: true, ...opts });
}
/** Help with timing: the world slows once as the target aircraft comes into reach. */
function* slowPass(G, c, range = 96) {
  const p = G.player;
  yield () => p.pos.distanceTo(c.pos) < range || p.hook.craft === c;
  if (p.hook.craft === c) return;
  G.slow(0.3, 3.6);
  G.world.emit('inreach', { craft: c });
  yield () => p.hook.craft === c || p.pos.distanceTo(c.pos) > 150;
  G.slowT = Math.min(G.slowT, 0.25);
}
const holding = (G, c) => (G.player.hook.craft === c && G.player.hook.state === 'set') || G.player.base === c;
/** Waits for the player to get aboard, or loses the mission if they fall behind. */
function* climbAboard(G, c, reach, why) {
  const p = G.player;
  yield () => {
    if (p.base === c) return true;
    if (p.hook.craft !== c && p.pos.distanceTo(c.pos) > reach) G.lose(why);
    return !!G.over;
  };
}
/** The pilot throws the aircraft about now and then; whoever is on the roof had better hold on. */
function* rough(G, c, every, hard, warnText) {
  let first = true;
  while (!G.over && c.mode === 'ai') {
    yield every * (0.8 + Math.random() * 0.5);
    if (c.mode !== 'ai' || G.player.base !== c) continue;
    G.world.emit('brace', { craft: c });
    G.warning = { text: warnText, t: 1.4 };
    if (first) G.teach('reel', 'Hold on tight', () => G.player.bracing, 1.2);
    first = false;
    yield 1.15;
    c.pilot.shake = hard;
    yield 3.2;
    c.pilot.shake = 0.12;
  }
}
function* takeCockpit(G, c, text) {
  G.lockHatch = null;
  G.goal(text || 'Take the cockpit', () => c.toWorld(_h.copy(c.model.hatch), _h), 'Hatch');
  G.teach('act', 'Open the hatch', () => G.player.state === 'seat');
  yield () => G.player.state === 'seat';
}
const _h = new V3(), _p = new V3();
/** Someone leaves by the door, under a parachute. */
function bailOut(G, c, kind = 'guard') {
  const side = -1, p = new V3(side * (c.model.size > 12 ? 2.8 : 1.6), 0.4, c.model.eye.z + 2.5);
  const g = G.guard({ base: c, p, yaw: 0, kind, armed: false });
  g.thrown(new V3(side, 0.1, 0));
  return g;
}

// ================================================================== 1. Merrow Harbour
const STACK_RUN = [[-3500, 3600, 58, 50], [-3425, 2760, 62, 52], [-3548, 2330, 58], [-3448, 1880, 62], [-3612, 1420, 58], [-3508, 960, 64], [-3620, 250, 120, 58], [-4300, -900, 230, 64]].map(([x, z, y, v]) => [x, y, z, v]);
const OFFSHORE = [[-5600, 300, -1500], [-6900, 320, -300], [-6000, 310, 900], [-4700, 300, 700], [-4200, 300, -500]];

export const harbour = {
  id: 'harbour', name: 'Merrow Harbour', mood: 'dawn', craft: 'Pelican', from: 'Merrow', to: 'Kittiwake', cargo: 'Insulin, antibiotics', time: '06:40',
  brief: 'Our Pelican was taken on Tuesday with eleven crates of insulin aboard. It leaves Merrow at first light. Kittiwake clinic has enough for one more day.',
  thanks: 'Kittiwake clinic is stocked until spring.',
  crewed: true,
  order: ['yard', 'boom', 'line', 'roof', 'fly', 'land'],
  saves: ['yard', 'boom', 'roof', 'fly', 'land'],
  clouds: { kind: 'fair', amount: 0.8, seed: 3 },

  setup(G, at) {
    const p = G.player, c = (this.plane = G.spawn('pelican')), w = G.world;
    w.wind.set(-3, 0, 1.5);
    G.key = c;
    const pads = [[-3300, 4760], [-3352, 4680], [-3304, 4520], [-3420, 4330]];
    if (at === 'yard' || at === 'boom') {
      c.park(STRIPS.merrow.x, STRIPS.merrow.y, 5000, 0);
      c.idle = true;
      pads.forEach(([x, z], i) => G.guard({ p: new V3(x, Y + FEET, z), yaw: i, patrol: [new V3(x, Y + FEET, z), new V3(x, Y + FEET, z - 26), new V3(x + (i % 2 ? 6 : -4), Y + FEET, z - 26)], armed: i !== 1 }));
    }
    if (at === 'yard') p.place(new V3(CRANES[0].x + 6, Y + 38.45, CRANES[0].z + 4.3), 0);
    else if (at === 'boom') {
      p.place(new V3(LOADER.x - 22, 41, LOADER.z), Math.PI);
      G.safe = { pos: new V3(LOADER.x - 22, 41, LOADER.z), yaw: Math.PI };
    } else if (at === 'roof') {
      airborne(c, new V3(-5600, 300, -1500), 275, 62, OFFSHORE, { loop: true });
      p.place(new V3(0, 2.3, 3.4), 0, c);
    } else if (at === 'fly') flying(G, c, new V3(-4400, 300, -1700), 38, 70);
    else flying(G, c, new V3(1300, 336, -4500), 108, 64, 0.45);
  },

  *yard(G) {
    const p = G.player, tip = new V3(LOADER.x - 26, Y + 36, LOADER.z);
    let let1 = 0;
    G.world.on1('release', () => let1++);
    G.goal('Swing north to the ore loader', tip, 'Ore loader');
    yield 1.2;
    G.say('Odile', 'Magpie, this is Lantern. Our Pelican is still on the strip at Merrow, engines warm.');
    G.say('Odile', 'It has to take off past the old ore loader. Get out on that boom and you can reach it.');
    G.teach('move', 'Run along the crane', () => p.pos.z < CRANES[0].z - 1 || p.state !== 'ground');
    G.teach('jump', 'Jump off the end', () => p.state !== 'ground');
    G.teach('hook', 'Look at the next crane and fire the hook', () => p.hook.state === 'set');
    G.teach('move', 'Push into the swing', () => p.hook.state === 'set' && p.hook.t > 2.2);
    G.teach('jump', 'Let go near the top of the arc, then hook again', () => let1 > 0);
    G.teach('reel', 'Hold to reel in and climb', () => p.reeling && p.hook.t > 1);
    const start = G.world.time;
    let warned = 0;
    yield () => {
      const t = G.world.time - start;
      if (t > 150 && !warned) (warned = 1), G.say('Odile', 'They are closing the doors. You have less than a minute.');
      if (t > 215) {
        if (flat(p.pos, tip) < 130) return true;
        G.lose('The Pelican left without you');
      }
      return near(p.pos, tip, 15) || (near(p.pos, tip, 34) && p.pos.y > 24 && p.state === 'ground');
    };
  },

  *boom(G) {
    const p = G.player, c = this.plane;
    c.idle = false;
    c.mode = 'ai';
    c.pilot.takeoff({ accel: 3.4, lift: 41, then: STACK_RUN });
    c.pilot.want = 50;
    run(c, 7, G.world.env);
    G.goal('Hook the Pelican as it passes', () => c.pos, 'Pelican');
    G.cut('Odile', 'It is rolling. It will come past the end of the boom, level with you. One chance.');
    G.run(slowPass(G, c));
    G.teach('hook', 'Aim at the aircraft and fire', () => holding(G, c));
    yield () => {
      if (holding(G, c)) return true;
      if (c.pos.z < p.pos.z - 230 && c.pos.distanceTo(p.pos) > 190 && p.hook.state !== 'flying') G.lose('The Pelican got away');
      return !!G.over;
    };
    G.run(pathThenLoop(c, OFFSHORE));
  },

  *line(G) {
    const p = G.player, c = this.plane;
    G.world.guards.forEach((g) => !g.base && (g.state = 'gone'));
    G.water = 'fail';
    G.waterText = 'You lost your grip';
    G.goal('Reel in and climb aboard', () => c.toWorld(_h.set(0, 1.5, 3), _h), 'Pelican');
    G.teach('reel', 'Hold to reel yourself in', () => p.base === c);
    G.say('Pilot', 'Something just hit the tail.');
    G.say('Crewman', 'What sort of something?');
    G.say('Pilot', 'It has boots on. Hold tight, I will shake it off round the stacks.');
    G.run((function* () {
      yield 4;
      while (p.base !== c && !G.over) {
        c.pilot.shake = 0.4;
        yield 3;
        c.pilot.shake = 0.08;
        yield 3.5;
      }
      c.pilot.shake = 0.05;
    })());
    yield* climbAboard(G, c, 230, 'The Pelican got away');
  },

  *roof(G) {
    const p = G.player, c = this.plane;
    G.water = 'fail';
    G.waterText = 'You fell off the Pelican';
    c.pilot.shake = 0.05;
    yield 1.3;
    const g = G.guard({ base: c, p: new V3(0, 2.25, -2.9), yaw: Math.PI, armed: false, hp: 3 });
    g.go('emerge');
    G.say('Crewman', 'You are standing on my aeroplane!');
    G.say('Magpie', 'Funny. I was about to say that.');
    G.goal('Throw him off', () => g.pos, 'Crewman');
    G.teach('act', 'Punch. The third blow lands hardest', () => g.hp < 2 || !g.alive);
    G.run(rough(G, c, 9, 0.75, 'He is banking: hold on'));
    yield () => {
      if (p.base !== c && p.hook.craft !== c && p.pos.distanceTo(c.pos) > 260) G.lose('You fell off the Pelican');
      return !g.alive || G.over;
    };
    G.say('Odile', 'I see a parachute.');
    G.say('Magpie', 'That one is not mine.');
    yield* takeCockpit(G, c);
    bailOut(G, c);
    G.say('Pilot', 'All right, all right. I will see myself out.');
  },

  *fly(G) {
    const p = G.player, c = this.plane, k = STRIPS.kittiwake, f = c.flight;
    if (p.base !== c) return;
    G.water = 'fail';
    const wps = [new V3(-2500, 330, -4200), new V3(500, 330, -4900), fix(k, 2500, 210)];
    let i = 0;
    G.goal('Fly to Kittiwake, round the north of Storr', () => wps[i], 'Course');
    G.teach('pitch', 'Nose up and down', () => Math.abs(f.surf.elev) > 0.25, 1);
    G.teach('roll', 'Bank left and right', () => Math.abs(f.bank) > 0.35, 1);
    G.teach('throttle', 'Throttle', () => f.speed > 80 || f.throttle > 0.85, 1);
    G.teach('camera', 'Look from the cockpit', () => G.cockpit, 0.5);
    yield 3;
    G.say('Odile', 'Lantern to Pelican. Tell me that is you up there.');
    G.say('Magpie', 'It is me. She pulls to the left a bit.');
    G.say('Odile', 'She always did. Kittiwake is on the far side of Storr. Follow your course marker.');
    yield () => flat(c.pos, wps[0]) < 900 || c.pos.x > -2400;
    i = 1;
    G.say('Dray', 'Whoever is flying my Pelican, you should know I paid good money to have it stolen.');
    G.say('Magpie', 'You painted over the name. You missed a letter.');
    G.say('Dray', 'I will remember your voice.');
    yield () => flat(c.pos, wps[1]) < 900 || c.pos.x > 600;
    i = 2;
    G.say('Odile', 'That was Dray. He has the Heron and the Gannet too. One thing at a time.');
    yield () => flat(c.pos, wps[2]) < 1300 || flat(c.pos, k) < 3300;
  },

  *land(G) {
    const c = this.plane, k = STRIPS.kittiwake, f = c.flight;
    if (G.player.base !== c) return;
    G.water = 'fail';
    G.strip = k;
    G.pathGuide = { strip: k, slope: 3.8 };
    G.goal('Land at Kittiwake', aimPoint(k), 'Kittiwake');
    G.say('Odile', 'You should see the strip on top of the cliffs. It is short, and it is gravel. Come in slow.');
    G.teach('flaps', 'Flaps down for landing', () => f.flapTarget > 0.4, 0.5);
    G.teach('throttleDown', 'Ease the throttle back. Aim for 40 metres a second', () => f.speed < 48);
    yield () => {
      if (f.onGround && f.speed < 2.6 && !G.onStrip(k, c.pos)) G.lose('You are down, but not at Kittiwake');
      if (f.onGround) G.pathGuide = null;
      if (f.onGround && !G.braked) {
        G.braked = true;
        G.teach('brake', 'Brake', () => f.speed < 4);
      }
      return G.stopped(k) || G.over;
    };
    if (G.over) return;
    G.braked = false;
    f.setPower(0);
    G.cut('Odile', 'She is down. They are unloading her already.');
    yield 2.4;
    G.win({ title: 'Kittiwake has its insulin', lines: ['Eleven crates delivered', 'Enough for the clinic until spring'], landing: G.grade(k) });
  },
};

// ================================================================== 2. Storr Gorge
const gorge = (z0, z1, y, v) => {
  const out = [], n = Math.ceil(Math.abs(z1 - z0) / 260);
  for (let i = 1; i <= n; i++) {
    const z = lerp(z0, z1, i / n);
    out.push([GORGE.x(z), typeof y === 'function' ? y(z) : y, z, v]);
  }
  return out;
};
const SOUTH = [[600, 330, 5200], [-900, 340, 6700], [-2500, 330, 6300], [-2700, 330, 4900], [-1300, 330, 4300]];

export const storr = {
  id: 'storr', name: 'Storr Gorge', mood: 'day', craft: 'Heron', from: 'Storr', to: 'Ansa', cargo: 'Clean-water units', time: '13:15',
  brief: 'Ansa has been under water for six days. Dray’s Heron is carrying three water units that were meant for them, and he wants the village to pay. He flies the gorge so nobody sees him.',
  thanks: 'Ansa has clean water.',
  crewed: true,
  order: ['bridge', 'pass', 'haul', 'bay', 'shrikes', 'drop'],
  saves: ['bridge', 'pass', 'bay', 'shrikes', 'drop'],
  clouds: { kind: 'fair', amount: 1, seed: 11 },

  setup(G, at) {
    const p = G.player, w = G.world, c = (this.plane = G.spawn('heron')), B = w.bridge;
    w.wind.set(2.5, 0, 2);
    G.key = c;
    c.ramp = c.rampTarget = 1;
    c.pilot.floor = 40;
    if (at === 'bridge' || at === 'pass') {
      c.mode = 'parked';
      c.flight.place(new V3(GORGE.x(-3500), 60, -3500), 180, 0);
      c.model.group.visible = false;
      c.noHook = true;
      G.safe = { pos: new V3(B.x0 + 26, B.deck + FEET, 1.5), yaw: -Math.PI / 2 };
    }
    if (at === 'bridge') {
      p.place(G.safe.pos, G.safe.yaw);
      for (const [x, z, armed] of [[B.x - 120, 1.5, false], [B.x - 62, -1.5, true], [B.x + 26, 1.4, true]]) G.guard({ p: new V3(x, B.deck + FEET, z), yaw: Math.PI / 2, armed, patrol: [new V3(x, B.deck + FEET, z), new V3(x + 16, B.deck + FEET, -z)] });
    } else if (at === 'pass') p.place(new V3(B.x, B.gantry + FEET + 0.1, 0), 0);
    else if (at === 'bay') {
      airborne(c, new V3(600, 330, 5200), 190, 78, SOUTH, { loop: true });
      p.place(new V3(0, -0.6, 8), 0, c);
    } else if (at === 'shrikes') flying(G, c, new V3(-2700, 330, 6300), 95, 96, 0.7);
    else {
      flying(G, c, new V3(1950, 230, 5250), 74, 82, 0.5);
      c.ramp = c.rampTarget = 0;
    }
  },

  *bridge(G) {
    const p = G.player, B = G.world.bridge, spot = new V3(B.x + 1, B.gantry + 1, 0);
    G.goal('Get down to the painters’ gantry under the bridge', spot, 'Gantry');
    yield 1;
    G.say('Odile', 'The Heron comes down the gorge at a quarter past. Low, slow, and with the ramp open.');
    G.say('Magpie', 'Why open?');
    G.say('Odile', 'They push crates out to a boat at the south end. Not ours, thank goodness. Not yet.');
    G.teach('move', 'Follow the deck. Dray has people on it', () => p.pos.x > B.x0 + 60);
    G.teach('jump', 'Over the side: scaffolding leads down', () => p.pos.y < B.deck - 3);
    const start = G.world.time;
    let warned = 0, down = false;
    yield () => {
      const t = G.world.time - start;
      if (t > 120 && !warned) (warned = 1), G.say('Odile', 'I have it on the scope. Wherever you are, be under that bridge.');
      if (!down && p.pos.y < B.gantry + 4 && p.state === 'ground') {
        down = true;
        G.goal('Walk out to the middle of the gantry', spot, 'Middle');
      }
      return (Math.abs(p.pos.x - spot.x) < 7 && Math.abs(p.pos.y - spot.y) < 4 && p.state === 'ground') || t > 165;
    };
  },

  *pass(G) {
    const p = G.player, c = this.plane;
    c.model.group.visible = true;
    c.noHook = false;
    airborne(c, new V3(GORGE.x(-1500), 62, -1500), 180, 60, [...gorge(-1500, 3600, (z) => (z < 60 ? 60 : z < 1000 ? lerp(60, 128, (z - 60) / 940) : lerp(128, 185, (z - 1000) / 2600)), 60), [520, 260, 4300, 70]], { maxBank: 38 });
    c.pilot.want = 60;
    G.goal('Hook the Heron as it goes under you', () => c.toWorld(_h.set(0, -1, 11), _h), 'Heron');
    G.cut('Odile', 'There it is, coming from the north. Let it pass beneath you, then go for the ramp.');
    G.teach('hook', 'Aim at the aircraft and fire', () => holding(G, c));
    G.run(slowPass(G, c, 90));
    yield () => {
      if (holding(G, c)) return true;
      if (c.pos.z > p.pos.z + 200 && c.pos.distanceTo(p.pos) > 190 && p.hook.state !== 'flying') G.lose('The Heron got away');
      return !!G.over;
    };
    G.run(pathThenLoop(c, SOUTH));
  },

  *haul(G) {
    const p = G.player, c = this.plane;
    G.world.guards.forEach((g) => !g.base && (g.state = 'gone'));
    G.water = 'fail';
    G.waterText = 'You lost your grip';
    this.crew(G);
    G.goal('Reel in and get up the ramp', () => c.toWorld(_h.set(0, -1.2, 10), _h), 'Ramp');
    G.teach('reel', 'Hold to reel yourself in', () => p.base === c);
    G.say('Loadmaster', 'There is a person on the end of a rope behind us.');
    G.say('Dray', 'Then close the ramp.');
    G.say('Loadmaster', 'It has been stuck open since Tuesday, sir.');
    yield* climbAboard(G, c, 260, 'The Heron got away');
  },
  crew(G) {
    const c = this.plane, y = -0.6;
    if (c.crew.length) return;
    for (const [x, z, armed, hp] of [[0.9, 3.4, false, 2.6], [-1, 0.4, true, 3], [1, -2.4, false, 3], [-0.8, -4.4, true, 3]]) G.guard({ base: c, p: new V3(x, y, z), yaw: Math.PI, armed, hp });
  },

  *bay(G) {
    const p = G.player, c = this.plane;
    G.water = 'fail';
    G.waterText = 'You fell out of the Heron';
    this.crew(G);
    c.pilot.shake = 0.04;
    const left = () => c.crew.filter((g) => g.alive).length;
    G.goal('Clear the hold', () => c.crew.filter((g) => g.alive).sort((a, b) => a.pos.distanceToSquared(p.pos) - b.pos.distanceToSquared(p.pos))[0]?.pos || c.pos, 'Crew');
    G.teach('act', 'Punch, or hook one of the crew to pull them in', () => left() < 3);
    yield () => {
      if (p.base !== c && p.hook.craft !== c && p.pos.distanceTo(c.pos) > 280) G.lose('You fell out of the Heron');
      return !left() || G.over;
    };
    G.say('Magpie', 'Hold is clear. Three water units, still strapped down.');
    // Nobody changes pilots inside the gorge
    const inGorge = () => c.pos.z < 3000 && c.pos.z > -3300 && Math.abs(c.pos.x - GORGE.x(clamp(c.pos.z, GORGE.zMin, GORGE.zMax))) < 260 && c.pos.y < 170;
    if (inGorge()) {
      G.lockHatch = 'The pilot is still in the gorge';
      G.goal('Wait at the flight deck', () => c.toWorld(_h.copy(c.model.hatch), _h), 'Flight deck');
      G.say('Pilot', 'Not in here! Let me get us out of the gorge, and then you can have it.');
      yield () => !inGorge() || G.over;
      G.say('Pilot', 'There. All yours. I never liked this job.');
    }
    yield* takeCockpit(G, c, 'Take the cockpit');
    bailOut(G, c);
  },

  *shrikes(G) {
    const p = G.player, c = this.plane, church = KNOLLS[0];
    if (p.base !== c) return;
    G.water = 'fail';
    c.rampTarget = 0;
    G.flareStock = 9;
    // The long way round, over open water
    const mouth = new V3(2650, 230, 5052), way = [new V3(-1100, 300, 6900), new V3(550, 285, 5700), mouth]; // the last leg lines up with the valley
    let leg = 0;
    G.goal('Fly to Ansa, round by the south', () => {
      if (leg < 2 && (flat(c.pos, way[leg]) < 700 || flat(c.pos, way[leg + 1]) < flat(way[leg], way[leg + 1]) - 250)) leg++;
      return way[leg];
    }, 'Ansa');
    G.say('Dray', 'That is two of my aircraft. Shrikes, put it in the water.');
    let first = true;
    const back = () => _p.copy(c.vel).setY(0).normalize();
    const send = (n, rounds) => {
      for (let i = 0; i < n; i++) {
        const d = back(), at = c.pos.clone().addScaledVector(d, -1500 - i * 260);
        at.x += -d.z * (i ? -500 : 500);
        at.z += d.x * (i ? -500 : 500);
        at.y += 160;
        G.drone(at, d.clone().multiplyScalar(130), rounds);
      }
    };
    yield 2.5;
    send(2, 2);
    G.say('Odile', 'Two drones behind you, with heat seekers. Drop flares when the tone starts, not before.');
    G.say('Odile', 'Go round by the south, over open water. If they miss you I would rather they hit fish.');
    G.run((function* () {
      while (!G.over && p.base === c) {
        yield () => G.missiles.some((m) => !m.fooled && m.dist < 820);
        if (first) {
          first = false;
          const had = G.flareStock;
          G.teach('flare', 'Flares, now', () => G.flareStock < had || !G.missiles.length);
          G.slow(0.4, 1.8);
        }
        yield 1.5;
      }
    })());
    G.run((function* () {
      yield () => G.drones.length < 1 || leg > 1;
      if (G.over || leg > 1) return;
      yield 5;
      send(1, 2);
      G.say('Odile', 'One more behind you.');
    })());
    yield () => (leg > 1 && flat(c.pos, mouth) < 1000) || flat(c.pos, church) < 2500;
    G.drones.forEach((d) => ((d.rounds = 0), d.go('leave')));
    G.say('Odile', 'They are turning back. Dray will not want to be seen over the village.');
  },

  *drop(G) {
    const p = G.player, c = this.plane;
    if (p.base !== c) return;
    G.water = 'fail';
    c.rampTarget = 1;
    G.dropping = true;
    G.flareStock = 0;
    const want = KNOLLS.map((k) => ({ ...k, at: new V3(k.x, k.y, k.z), done: false }));
    for (const k of want) G.mark(k.name, k.at, k.name[4].toUpperCase() + k.name.slice(5), 'drop');
    const label = () => {
      const n = c.model.cargo.filter((x) => !x.sent).length;
      G.goalText = n ? `Drop the water units on the orange rings · ${n} left` : 'Wait for them to land';
    };
    label();
    G.say('Odile', 'Three dry places left in the valley. The church, the school field, the clinic.');
    G.say('Odile', 'Put one down on each. Between sixty and a hundred and fifty metres up, not too fast.');
    G.teach('drop', 'Drop when the landing mark sits on a ring', () => G.pallets.length > 0);
    let good = 0;
    const seen = new Set();
    yield () => {
      label();
      for (const q of G.pallets) if (q.down && !seen.has(q)) {
        seen.add(q);
        const k = want.slice().sort((a, b) => flat(a.at, q.pos) - flat(b.at, q.pos))[0], d = flat(k.at, q.pos);
        if (!q.wet && d < k.r + 12) {
          if (!k.done) good++;
          k.done = true;
          G.unmark(k.name);
          G.world.emit('scored', { good: true });
          G.say('Odile', { 'the church': 'That is the church. They are running for it.', 'the school field': 'The school has it. There are children pointing at you.', 'the clinic': 'The clinic. Oh, well done.' }[k.name]);
        } else {
          G.world.emit('scored', { good: false });
          G.say('Odile', q.wet ? 'That one is in the water.' : 'That one is up the hillside. They may never reach it.');
        }
      }
      return seen.size >= 3 || G.over;
    };
    if (G.over) return;
    if (good < 2) return G.lose(good ? 'One unit is not enough for the valley' : 'Every unit missed');
    G.dropping = false;
    c.rampTarget = 0;
    yield 1;
    G.goal('');
    G.say('Odile', good === 3 ? 'All three. I will try to tell you what that looks like from the ground, one day.' : 'Two out of three. It is enough. It is a great deal better than enough.');
    yield 3.4;
    G.win({ title: 'Ansa has clean water', lines: [good === 3 ? 'All three units on dry ground' : 'Two of three units on dry ground', 'Four hundred people, no more boiling the flood'], drops: good });
  },
};

// ================================================================== 3. Lanterns
const EAST = [[2200, 1230, -6300], [5000, 1230, -6400], [6400, 1230, -9000], [3400, 1240, -9700], [1000, 1230, -8500]];
// The two aircraft run side by side along this line: metres ahead, right and up from the start.
const LEG = { x: 7600, z: -6200, y: 1135, dx: -0.966, dz: -0.259 };
const leg = (ahead, right, up = 0) => [LEG.x + LEG.dx * ahead - LEG.dz * right, LEG.y + up, LEG.z + LEG.dz * ahead + LEG.dx * right];

export const lanterns = {
  id: 'lanterns', name: 'Lanterns', mood: 'dusk', craft: 'Gannet', from: 'Unknown', to: 'Hallam', cargo: 'Generator, winter medicine', time: '20:50',
  brief: 'Hallam has been dark for nine days. The Gannet has the hospital’s generator in its hold, and Dray is aboard, leaving for good. Teo will put you above the cloud. You will have to jump.',
  thanks: 'The lights are on in Hallam.',
  crewed: true,
  order: ['jump', 'line', 'roof', 'dray', 'glide', 'final'],
  saves: ['jump', 'roof', 'dray', 'glide', 'final'],
  clouds: { kind: 'deck', amount: 1, seed: 5, top: 950 },

  setup(G, at) {
    const p = G.player, w = G.world, c = (this.plane = G.spawn('gannet'));
    w.wind.set(1, 0, -1);
    G.key = c;
    c.pilot.floor = 60;
    G.dark = false;
    w.lanterns?.(false);
    if (at === 'jump') {
      const t = (this.taxi = G.spawn('pelican', { stolen: false }));
      t.noHook = true;
      airborne(t, new V3(...leg(0, 0)), 285, 66, [leg(5200, 0)]);
      t.pilot.want = 66;
      airborne(c, new V3(...leg(-400, 62, -215)), 285, 80, [leg(1150, 45, -15), leg(6000, 45, -15)]);
      G.run(pathThenLoop(c, EAST));
      p.place(new V3(0, 2.3, 1.2), 0, t);
    } else if (at === 'roof' || at === 'dray') {
      airborne(c, new V3(6400, 1230, -9000), 275, 92, EAST, { loop: true });
      p.place(new V3(0, 4, at === 'roof' ? 13 : 1), 0, c);
    } else if (at === 'glide') {
      this.dead(G, c);
      flying(G, c, new V3(3800, 1230, -7200), 285, 92, 0);
    } else {
      this.dead(G, c);
      const s = fix(STRIPS.hallam, 4600, 380);
      flying(G, c, s, 285, 84, 0);
      G.dark = true;
      w.lanterns?.(true, 40);
    }
  },
  dead(G, c) {
    c.flight.engineOk.fill(0);
    c.flight.spool.fill(0);
    c.flight.hyd = 0.78;
  },

  *jump(G) {
    const p = G.player, c = this.plane, t = this.taxi;
    G.water = 'fail';
    G.goal('Wait for the Gannet', () => c.pos, 'Gannet');
    G.say('Teo', 'Cloud tops at nine hundred and fifty. Lovely evening for it.');
    G.say('Teo', 'There. Coming up on our right.');
    c.pilot.want = 80;
    yield 2;
    G.goal('Hook the Gannet as it overtakes', () => c.pos, 'Gannet');
    G.teach('hook', 'Aim at the aircraft and fire', () => holding(G, c));
    G.run(slowPass(G, c, 84));
    yield () => {
      if (holding(G, c)) return true;
      const gap = c.pos.distanceTo(p.pos), ahead = _p.subVectors(c.pos, t.pos).dot(t.vel) > 0;
      if ((ahead && gap > 210) || gap > 520 || p.pos.y < 940) G.lose('The Gannet got away');
      return !!G.over;
    };
    G.say('Teo', 'You are mad. Good luck.');
    G.run((function* () {
      yield 6;
      t.pilot.follow([[t.pos.x - 1500, 1500, t.pos.z + 4000]], {});
    })());
    c.pilot.want = 92;
  },
  *line(G) {
    const p = G.player, c = this.plane;
    G.water = 'fail';
    G.goal('Reel in and climb aboard', () => c.toWorld(_h.set(0, 3, 10), _h), 'Gannet');
    G.teach('reel', 'Hold to reel yourself in', () => p.base === c);
    yield* climbAboard(G, c, 280, 'The Gannet got away');
  },

  *roof(G) {
    const p = G.player, c = this.plane;
    G.water = 'fail';
    if (this.taxi) this.taxi.noHook = true;
    G.goal('Fight your way forward', () => c.toWorld(_h.copy(c.model.hatch), _h), 'Flight deck');
    G.say('Dray', 'Is that you on my roof again?');
    G.say('Magpie', 'You keep taking things.');
    G.say('Dray', 'Go and meet the others.');
    const wave = [[0, 4.5, false], [0, -2, true]];
    for (const [x, z, armed] of wave) {
      const g = G.guard({ base: c, p: new V3(x, 3.9, z), yaw: Math.PI, armed, hp: 3 });
      g.go('emerge');
    }
    G.run(rough(G, c, 11, 0.95, 'She is rolling: hold on'));
    const fell = () => {
      if (p.base !== c && p.hook.craft !== c && p.pos.distanceTo(c.pos) > 300) G.lose('You fell from the Gannet');
      return !!G.over;
    };
    yield () => fell() || c.crew.filter((g) => g.alive).length < 1;
    if (G.over) return;
    for (const [x, z] of [[-0.6, -6.5], [0.6, -8]]) G.guard({ base: c, p: new V3(x, 3.9, z), yaw: Math.PI, armed: z > -7, hp: 3 }).go('emerge');
    yield () => fell() || !c.crew.some((g) => g.alive);
  },

  *dray(G) {
    const p = G.player, c = this.plane;
    G.water = 'fail';
    yield 0.6;
    const d = (G.boss = G.guard({ base: c, p: new V3(0, 3.95, -12.6), yaw: Math.PI, kind: 'dray', hp: 8, armed: false, brave: 1, name: 'Dray' }));
    d.go('emerge');
    G.lockHatch = 'Dray is in the way';
    p.health = Math.min(100, p.health + 45);
    G.goal('Get past Dray', () => d.pos, 'Dray');
    G.say('Dray', 'Do you know what a generator is worth, on an island with no lights?');
    G.say('Magpie', 'About one hospital.');
    G.teach('act', 'He blocks. Hit him after he swings, or pull him with the hook', () => d.hp < 6);
    if (!this.shaking) G.run(rough(G, c, 12, 0.9, 'She is rolling: hold on'));
    yield () => {
      if (p.base !== c && p.hook.craft !== c && p.pos.distanceTo(c.pos) > 300) G.lose('You fell from the Gannet');
      return !d.alive || G.over;
    };
    if (G.over) return;
    G.boss = null;
    c.pilot.shake = 0;
    G.goal('');
    G.cut('Dray', 'All right. You want it so much? Fly it with no engines.');
    yield 2.6;
    this.dead(G, c);
    G.world.emit('enginesout', { craft: c });
    c.pilot.want = 82;
    c.pilot.follow([[-3000, 700, -6200]], {});
    yield 1.6;
    if (d.base === c) d.thrown(new V3(1, 0.4, 0));
    bailOut(G, c);
    yield* takeCockpit(G, c, 'Get to the cockpit');
  },

  *glide(G) {
    const p = G.player, c = this.plane, f = c.flight, s = STRIPS.hallam;
    if (p.base !== c) return;
    G.water = 'fail';
    this.dead(G, c);
    G.alerts.FUEL = G.alerts.GEN = true;
    G.strip = s;
    G.pathGuide = { strip: s, slope: 4.6, glide: true };
    G.goal('Glide to Hallam', aimPoint(s), 'Hallam');
    G.goalMark.blind = true; // no power at Hallam, so nothing there to measure the distance by
    G.say('Teo', 'Gannet, I see no exhaust. Are your engines running?');
    G.say('Magpie', 'No. All four are out. He dumped the fuel.');
    G.teach('pitch', 'No engines: trade height for speed. Keep near 80 metres a second', () => f.airTime > 9, 5);
    yield 7;
    G.say('Odile', 'Magpie, listen. Hallam has no power. The runway lights are dead. I have nothing to guide you with.');
    G.say('Magpie', 'I will find it.');
    yield () => c.pos.y < 905;
    // Inside the cloud the generator goes, the instruments blink, and night falls. While nothing
    // can be seen, the aircraft is put where a good glide will just reach the runway.
    G.world.emit('blink', { secs: 2.6 });
    G.say('Magpie', 'Instruments are out. I am in cloud. Give me a moment.');
    yield 0.7;
    const off = clamp(((f.heading - s.heading + 540) % 360) - 180, -22, 22), d = bearing(s.heading + off), aim = fix(s, 0, 0);
    c.pos.y = Math.min(c.pos.y, 775); // half a minute of grey would be plenty in real life, too
    const back = (c.pos.y - s.y) / Math.tan(5 * DEG);
    c.pos.x = aim.x - d.x * back;
    c.pos.z = aim.z - d.z * back;
    G.say('Teo', 'I have lost you, Magpie. The cloud ends at seven hundred. Hold your speed and wait for it.');
    G.dark = true;
    G.world.emit('dark');
    yield () => c.pos.y < 690 || flat(c.pos, s) < 6600;
  },

  *final(G) {
    const p = G.player, c = this.plane, f = c.flight, s = STRIPS.hallam, w = G.world, N = 128;
    if (p.base !== c) return;
    G.water = 'fail';
    G.dark = true;
    this.dead(G, c);
    G.strip = s;
    G.pathGuide = { strip: s, slope: 4.6, glide: true };
    G.goal('Land at Hallam', aimPoint(s), 'Hallam');
    let lit = Math.min(40, N);
    w.emit('lanterns');
    G.run((function* () {
      yield 1;
      G.say('Odile', 'Wait. There is somebody on the runway with a lamp.');
      G.say('Odile', 'There are more of them. Magpie, the whole town is out there.');
      while (lit < N && !G.over) {
        lit += 2;
        w.lanterns?.(true, lit);
        yield 0.28;
      }
      G.say('Odile', 'They have made you a runway.');
    })());
    w.lanterns?.(true, lit);
    // Teo watches the approach and says so when it is going wrong
    G.run((function* () {
      const told = {};
      const tell = (k, text) => !told[k] && (told[k] = 1) && G.say('Teo', text);
      yield 9;
      while (!G.over && !f.onGround) {
        const r = G.relative(s, c.pos), want = Math.max(60, -r.along * Math.tan(4.6 * DEG)), k = r.height / want;
        if (-r.along > 700) {
          if (k > 1.3) tell('high', 'You are high. Wheels down, flaps down, let her sink.');
          else if (k < 0.72) tell('low', 'You are low. Nose level, hold ninety, and leave the flaps alone.');
          else if (f.speed > 108) tell('fast', 'You are quick. Wheels down early, they make good brakes.');
          else if (-r.along < 3200 && f.gearTarget < 0.5) tell('gear', 'Wheels, Magpie. Wheels!');
        }
        yield 2;
      }
    })());
    G.teach('gear', 'Wheels down', () => f.gearTarget > 0.5, 0.5);
    G.teach('flaps', 'Flaps, when you are sure of reaching it', () => f.flapTarget > 0.4 || f.onGround, 0.5);
    yield () => {
      if (f.onGround) G.pathGuide = null;
      if (f.onGround && f.speed < 2.6 && !G.onStrip(s, c.pos, 170)) G.lose('So close to the lights');
      return G.stopped(s, 170) || G.over;
    };
    if (G.over) return;
    G.pathGuide = null;
    G.goal('');
    w.lanterns?.(true, N);
    G.cut('Odile', 'She is down. She is down!');
    yield 4.5;
    w.emit('power');
    G.say('Odile', 'Look up, Magpie. Look at the hospital.');
    yield 5.5;
    G.win({ title: 'The lights are on in Hallam', lines: ['One generator, nine tonnes of medicine', 'Dray was picked up by the lifeboat. He asked for a blanket, and got one'], landing: G.grade(s), last: true });
  },
};

// ================================================================== Free flight
const LOOPS = {
  coast: { kind: 'pelican', v: 66, pts: [[-3500, 120, 2500], [-3480, 130, 700], [-4300, 190, -1200], [-6000, 210, -900], [-6200, 190, 900], [-4600, 140, 2100]] },
  gorge: { kind: 'heron', v: 84, pts: [...gorge(-3500, 3500, 74), [1800, 200, 4400], [3300, 240, 3300], [4600, 260, 1600], [4700, 260, -1500], [3300, 250, -4300], [1300, 170, -4800], [430, 100, -3900]] },
  high: { kind: 'gannet', v: 105, pts: [[2500, 620, -6800], [-1200, 640, -7600], [-2600, 620, -4600], [-1400, 610, -1900], [-3300, 640, -9000], [900, 650, -9300]] },
};
export const PLACES = {
  merrow: { name: 'Merrow', strip: 'merrow' }, kittiwake: { name: 'Kittiwake', strip: 'kittiwake' }, hallam: { name: 'Hallam', strip: 'hallam' }, ansa: { name: 'Ansa', strip: 'ansa' },
};

export const roam = {
  id: 'roam', name: 'Free flight', mood: 'day', order: ['go'], saves: ['go'],
  options: { craft: 'pelican', place: 'merrow', start: 'runway', mood: 'day' },
  clouds: { kind: 'fair', amount: 1, seed: 21 },
  setup(G) {
    const o = this.options, p = G.player, w = G.world, s = STRIPS[PLACES[o.place].strip], d = bearing(s.heading);
    w.wind.set(-2, 0, 1);
    G.free = true;
    G.canLeave = true;
    G.key = null;
    for (const [k, l] of Object.entries(LOOPS)) {
      const c = G.spawn(l.kind), i = 0;
      c.tag = k;
      const a = l.pts[i], b = l.pts[i + 1];
      if (l.kind === 'heron') c.ramp = c.rampTarget = 1;
      airborne(c, new V3(...a), (Math.atan2(b[0] - a[0], -(b[2] - a[2])) / DEG + 360) % 360, l.v, [...l.pts.slice(1), l.pts[0]], { loop: true, maxBank: 40 });
      c.pilot.want = l.v;
      const y = { pelican: 2.3, heron: -0.6, gannet: 3.95 }[l.kind];
      for (const z of { pelican: [-2], heron: [2, -3], gannet: [3, -7] }[l.kind]) G.guard({ base: c, p: new V3(0, y, z), yaw: Math.PI, armed: z < 0 && l.kind !== 'pelican' });
    }
    const mine = G.spawn(o.craft, { stolen: false }), size = mine.model.size;
    if (o.start === 'foot') {
      if (o.place === 'merrow') p.place(new V3(CRANES[0].x + 6, Y + 38.45, CRANES[0].z + 4.3), 0);
      else p.place(new V3(s.x - d.z * (size + 14) - d.x * s.length * 0.4, s.y + 1.2, s.z + d.x * (size + 14) - d.z * s.length * 0.4), -s.heading * DEG);
      mine.park(s.x - d.x * s.length * 0.44, s.y, s.z - d.z * s.length * 0.44, s.heading);
    } else if (o.start === 'air') flying(G, mine, new V3(s.x - d.x * 1800, s.y + 420, s.z - d.z * 1800), s.heading, mine.flight.spec.cruise);
    else {
      mine.park(s.x - d.x * (s.length / 2 - 40), s.y, s.z - d.z * (s.length / 2 - 40), s.heading);
      G.board(mine);
    }
  },
  *go(G) {
    const p = G.player;
    G.goal('');
    G.say('Odile', ['Quiet day. The sky is yours.', 'Nothing on the board. Go and enjoy yourself.', 'If you happen to see any of our aircraft out there, I would like them back.'][(Math.random() * 3) | 0]);
    let down = true;
    while (true) {
      yield () => p.state === 'seat' && p.base.flight.onGround !== down;
      const c = p.base;
      if (!c) continue;
      down = c.flight.onGround;
      if (!down) {
        yield 6;
        continue;
      }
      yield () => p.base !== c || !c.flight.onGround || c.speed < 2.6;
      if (p.base !== c || !c.flight.onGround) continue;
      const s = G.nearStrip(c.pos);
      if (s && G.touch) {
        const g = G.grade(s);
        G.world.emit('landed', { ...g, craft: c });
        if (c.poolKey.endsWith('*') && !c.returned) {
          c.returned = true;
          G.count('recovered');
          G.world.emit('recovered', { craft: c });
          G.say('Odile', `That is our ${c.name}. Thank you, Magpie.`);
        }
      }
      yield 1;
    }
  },
};

/** The scene behind the title: the hero on a line under the Pelican, among the stacks at dawn. */
export const title = {
  id: 'title', name: '', mood: 'dawn', order: ['go'], saves: ['go'], clouds: { kind: 'fair', amount: 0.8, seed: 3 },
  setup(G) {
    const c = (this.plane = G.spawn('pelican')), l = LOOPS.coast;
    G.world.wind.set(-2, 0, 1);
    airborne(c, new V3(-3500, 96, 3300), 2, 54, [[-3470, 92, 2500], [-3490, 90, 1600], [-3490, 110, 700], ...l.pts.slice(2), l.pts[0]], { loop: true });
    c.pilot.want = 54;
    c.pilot.shake = 0.12;
    G.player.hang(c, 1, 22, 1.1);
    G.player.god = true;
    G.key = null;
  },
  *go(G) {
    const p = G.player;
    yield () => {
      if (p.hook.craft !== this.plane || p.base) p.hang(this.plane, 1, 22, 1.1);
      return false;
    };
  },
};
export const MISSIONS = [harbour, storr, lanterns];
export { BRIDGE };
