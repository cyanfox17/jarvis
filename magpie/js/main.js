// Puts it together: loads the world, runs the clock, and moves between the board and the game.
import { THREE, V3, clamp, smooth } from './core/math.js';
import { Input } from './core/input.js';
import { Stage } from './gfx/stage.js';
import { Air } from './gfx/air.js';
import { Clouds } from './gfx/clouds.js';
import { Lamps } from './gfx/lamps.js';
import { makeTextures } from './gfx/textures.js';
import { Terrain } from './world/terrain.js';
import { World } from './sim/world.js';
import { buildHarbour } from './world/harbour.js';
import { buildSites } from './world/sites.js';
import { buildLife } from './world/life.js';
import { Game } from './game/game.js';
import { MISSIONS, roam, title } from './game/missions.js';
import { Fx } from './fx/particles.js';
import { HeroView, CrewView } from './view/people.js';
import { Rig } from './view/camera.js';
import { Show, introShot, outroShot, titleShot } from './view/show.js';
import { Sound } from './audio/sound.js';
import { Hud } from './ui/hud.js';
import { Touch } from './ui/touch.js';
import { Menu, clock } from './ui/menu.js';

const $ = (id) => document.getElementById(id), KEY = 'magpie.1';
const calmly = matchMedia('(prefers-reduced-motion: reduce)');

// ------------------------------------------------------------------ what we remember
const state = {
  settings: { picture: 'auto', volume: 0.8, music: 0.7, sens: 1, invert: false, invertFly: false, calm: calmly.matches },
  progress: {},
  free: { craft: 'pelican', place: 'merrow', start: 'runway', mood: 'day' },
};
try {
  const old = JSON.parse(localStorage.getItem(KEY) || 'null');
  for (const k of ['settings', 'progress', 'free']) Object.assign(state[k], old?.[k]);
} catch {
  // Private window or blocked storage: play on, forget later
}
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // as above
  }
};

// ------------------------------------------------------------------ loading
const load = { bar: $('loadBar'), note: $('loadNote') };
const step = (k, note) => {
  if (load.bar) load.bar.style.width = `${Math.round(k * 100)}%`;
  load.bar?.parentElement.setAttribute('aria-valuenow', Math.round(k * 100));
  if (note && load.note) load.note.textContent = note;
  return new Promise((r) => setTimeout(r, 0)); // let it paint
};
/** A sensible starting point for this machine; the renderer trades resolution from there. */
function pickTier() {
  const want = state.settings.picture;
  if (want !== 'auto') return want;
  if (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900) return 'low';
  let name = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2'), x = gl.getExtension('WEBGL_debug_renderer_info');
    name = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    return 'medium';
  }
  if (/swiftshader|llvmpipe|software|basic render/i.test(name)) return 'low';
  if (/nvidia|geforce|rtx|radeon (rx|pro)|apple m\d|apple gpu|arc/i.test(name)) return 'high';
  return 'medium';
}

async function start(hot = {}) {
  const canvas = $('view');
  if (!document.createElement('canvas').getContext('webgl2')) return fail('This browser has no WebGL 2, which Magpie needs to draw. A current Chrome, Edge, Firefox or Safari will do.');
  let tier = pickTier();
  await step(0.02, 'Fetching the islands');
  // Names are painted on the aircraft and dials with these faces, so have them ready
  const faces = Promise.all(['700 92px "Barlow Condensed"', '700 14px "B612 Mono"', '700 14px "B612"'].map((f) => document.fonts?.load?.(f))).catch(() => {});
  const terrain = await Terrain.load('assets/', (k) => {
    load.bar.style.width = `${2 + k * 48}%`;
    load.note.textContent = `Fetching the islands, ${(k * 2.3).toFixed(1)} of 2.3 MB`;
  });
  const puffs = await new THREE.TextureLoader().loadAsync('assets/puffs.png');
  await Promise.race([faces, new Promise((r) => setTimeout(r, 1500))]);
  await step(0.54, 'Raising the land');
  const stage = new Stage(canvas, tier), { scene, camera, renderer } = stage;
  const tex = makeTextures(renderer);
  scene.add(terrain.build(renderer, tex, stage.tier));
  const air = new Air(renderer, scene, terrain.heightTex, { shadowSize: stage.tier.shadow });
  const clouds = new Clouds(scene, puffs, terrain.heightTex, stage.tier);
  await step(0.62, 'Building the harbour');
  const world = new World(terrain, scene);
  world.lamps = new Lamps(scene, 1500);
  buildHarbour(world);
  await step(0.68, 'Building the bridge and the villages');
  buildSites(world, tex);
  buildLife(world, stage.tier);
  await step(0.75, 'Waking the crews');
  const game = new Game(world), player = game.player;
  const fx = new Fx(scene, puffs, terrain.heightTex, stage.tier);
  fx.ground = (x, z) => world.ground(x, z);
  const rig = new Rig(camera, world), hero = new HeroView(scene, player), crew = new CrewView(scene, world);
  hero.stepSrc = rig;
  await step(0.8);
  crew.warm('guard', 5);
  await step(0.84);
  crew.warm('dray', 1);
  await step(0.86, 'Rolling out the aircraft');
  for (const kind of ['pelican', 'heron', 'gannet']) {
    game.spawn(kind);
    await step(0.86 + 0.02);
  }
  game.clear();
  const show = new Show({ stage, air, clouds, terrain, world, game, rig, fx, hero, crew });

  const input = new Input(canvas), sound = new Sound(), hud = new Hud($('hud'), input);
  game.input = input;
  let mode = 'board', mission = null, cineEnd = 0, retryAt = 0, lit = 0, still = 0;

  // ---------------------------------------------------------------- moving between screens
  const cine = (on) => document.body.classList.toggle('cine', on);
  const take = () => {
    input.active = true;
    input.clear();
    input.wantLock();
    canvas.focus({ preventScroll: true });
  };
  const drop = () => {
    input.active = false;
    input.unlock();
  };
  function board(screen = 'board', ...args) {
    mode = 'board';
    drop();
    cine(false);
    mission = title;
    show.fade.v = 1;
    game.play(title);
    player.locked = true;
    rig.cockpit = false;
    rig.play(titleShot(game, () => camera.aspect));
    show.fadeTo(0, 1.6);
    sound.hush(false);
    menu.show(screen, ...args);
  }
  function fly(m, at) {
    mission = m;
    menu.hide();
    take();
    show.fade.v = 1;
    rig.stop();
    rig.cockpit = false;
    hud.quiet = 0;
    game.play(m, at);
    const shot = !at && m !== roam ? introShot(m.id, game) : null;
    if (shot) {
      mode = 'intro';
      cine(true);
      player.locked = true;
      rig.play(shot[1]);
      cineEnd = shot[0];
      hud.card(m.name, `${m.time}. ${m.cargo}`);
    } else begin();
    show.fadeTo(0, shot ? 1.4 : 0.8);
    sound.hush(false);
  }
  function begin() {
    if (rig.cine) rig.stop(1.1);
    mode = 'play';
    cine(false);
    hud.uncard();
    if (!game.over) player.locked = false;
  }
  function again() {
    hud.quiet = 0;
    game.alerts.OFF = false;
    rig.stop();
    game.retry();
    show.fadeTo(0, 0.5);
    mode = 'play';
    retryAt = 0;
  }
  function pause() {
    if (mode !== 'play' && mode !== 'intro') return;
    menu.was = mode;
    mode = 'pause';
    still = 0;
    drop();
    sound.hush(true);
    menu.show('pause', mission);
  }
  function resume() {
    if (mode !== 'pause') return;
    menu.hide();
    mode = menu.was;
    sound.hush(false);
    take();
  }

  // ---------------------------------------------------------------- settings
  const apply = () => {
    const s = state.settings;
    input.sens = s.sens;
    input.invert = s.invert;
    input.invertFly = s.invertFly;
    rig.reduced = s.calm;
    sound.setVolume(s.volume);
    sound.setMusic(s.music);
  };
  const retier = (name) => {
    if (name === tier) return;
    tier = name;
    stage.setTier(name);
    for (const l of [air.near, air.wide]) {
      l.shadow.mapSize.set(stage.tier.shadow, stage.tier.shadow);
      l.shadow.map?.dispose();
      l.shadow.map = null;
    }
  };
  const menu = new Menu($('menu'), {
    missions: MISSIONS, state, input,
    on: {
      press: () => {
        sound.start();
        sound.play('press', { gain: 0.25, desk: true });
      },
      fly: (id, at) => fly(MISSIONS.find((m) => m.id === id), at),
      free: (o) => {
        Object.assign(roam.options, o);
        save();
        fly(roam, null);
      },
      resume,
      restart: () => {
        menu.hide();
        sound.hush(false);
        cine(false);
        hud.uncard();
        take();
        show.fade.v = 1;
        again();
      },
      board: () => board(),
      full: () => {
        const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        p?.catch?.(() => {});
      },
      set: (k, v) => {
        state.settings[k] = v;
        if (k === 'picture') retier(pickTier());
        apply();
        save();
      },
    },
  });
  const touch = new Touch($('touch'), input, pause);
  input.onDevice = (d) => document.body.classList.toggle('on-touch', d === 'touch');
  input.onDevice(input.device);
  input.onUnlock = () => setTimeout(pause, 0);
  apply();
  calmly.addEventListener?.('change', (e) => {
    state.settings.calm = e.matches;
    apply();
  });

  // ---------------------------------------------------------------- what the game tells us
  sound.listen(world);
  const lanterns = world.lanterns;
  world.lanterns = (on, n = 0) => {
    lit = on ? n / 128 : 0;
    lanterns(on, n);
  };
  const remember = (id, at) => {
    const p = (state.progress[id] ||= {});
    p.at = at;
    save();
  };
  world.on('saved', (name) => {
    hud.notice('Checkpoint');
    if (mission !== roam) remember(mission.id, name);
  });
  world.on('blink', ({ secs }) => {
    hud.quiet = secs;
    game.alerts.OFF = true;
  });
  world.on('fished', () => hud.notice('Somebody fished you out'));
  world.on('landed', (g) => hud.notice(`${g.strip}. ${g.word}: ${g.sink.toFixed(1)} m/s`, 6));
  world.on('delivered', (q) => mission === roam && hud.notice(q.wet ? 'In the water' : 'Down safe'));
  world.on('fooled', () => hud.notice('It went for the flare', 1.8));
  world.on('win', (o) => {
    const r = game.over, tries = r.tally.retries || 0;
    // One star for getting home, one for how you put it down, one for not needing a second try
    r.stars = clamp(1 + (r.landing ? (r.landing.stars > 1 ? 1 : 0) : r.drops === 3 ? 1 : 0) + (tries < 2 && (!r.landing || r.landing.stars === 3) ? 1 : 0), 1, 3);
    const p = (state.progress[mission.id] ||= {});
    Object.assign(p, { done: true, at: null, stars: Math.max(p.stars || 0, r.stars), time: Math.min(p.time || 1e9, r.tally.time) });
    save();
    const m = mission, shot = outroShot(game, m.id, () => camera.aspect);
    mode = 'result';
    drop();
    rig.cockpit = false;
    if (shot) {
      show.fade.v = 1;
      show.fadeTo(0, 0.9);
      rig.play(shot);
    }
    menu.show('result', m, o);
  });

  // ---------------------------------------------------------------- the band
  function conduct() {
    const s = sound.score, ph = game.phase, go = player.vel.length();
    if (!s) return;
    if (mode === 'board') return s.cue('title', 0.5);
    if (mode === 'result') return s.cue('home', 0.6);
    if (game.over) return s.cue('none');
    if (mission === roam) return player.state === 'seat' ? s.cue('fly', 0.3 + 0.4 * smooth(60, 140, player.base.speed)) : s.cue('prowl', 0.2 + 0.6 * smooth(8, 36, go));
    if (mode === 'intro') return s.cue(ph === 'jump' ? 'glide' : 'prowl', 0.35);
    const foes = world.guards.some((g) => g.alive && ['fight', 'shoot', 'swing', 'stagger'].includes(g.state) && g.pos.distanceTo(player.pos) < 60);
    const cue = {
      yard: ['prowl', 0.2 + 0.7 * smooth(6, 30, go)], bridge: foes ? ['fight', 0.6] : ['prowl', 0.45], boom: ['chase', 0.6], pass: ['chase', 0.6], jump: ['chase', 0.45], line: ['chase', 0.95], haul: ['chase', 0.95],
      roof: foes ? ['fight', 0.8] : ['chase', 0.7], bay: foes ? ['fight', 0.8] : ['chase', 0.5], dray: game.boss ? ['fight', 1] : ['glide', 0.4], fly: ['fly', 0.45], land: ['fly', 0.15],
      shrikes: game.drones.length || game.missiles.length ? ['fight', 0.85] : ['fly', 0.7], drop: ['fly', 0.8], glide: ['glide', 0.4], final: lit > 0.33 ? ['lanterns', 0.1 + lit * 0.85] : ['glide', 0.4],
    }[ph];
    if (cue) s.cue(...cue);
  }

  // ---------------------------------------------------------------- the clock
  const IDLE = { move: { x: 0, y: 0 }, held: {}, pressed: {}, look: { x: 0, y: 0 } }, dir = new V3();
  let last = performance.now(), frames = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const ms = now - last;
    last = now;
    tick(ms);
  }
  function tick(ms) {
    const real = clamp(ms / 1000, 0.001, 0.1);
    input.poll(real);
    if (menu.open) menu.poll();
    const k = input.pressed;
    if (k.pause) {
      if (mode === 'play' || mode === 'intro') pause();
      else if (menu.open) menu.back();
    }
    if (mode === 'pause' || (menu.open && mode === 'pause')) {
      // One more frame so the picture settles, then leave the graphics card alone
      input.clear();
      hud.update(real, { game, camera, rig, playing: false, cine: false });
      touch.update(game, false);
      if (still++ < 2 || still % 20 === 0) stage.render(air.exposure, real);
      return;
    }
    const playing = mode === 'play' || mode === 'intro';
    if (mode === 'intro') {
      cineEnd -= real;
      if (cineEnd <= 0 || k.jump || k.hook || k.act || k.ok) {
        begin();
        input.pressed = {}; // the key that skipped the opening should not also jump
      }
    }
    if (mode === 'play') {
      if (k.camera && player.state === 'seat') {
        rig.cockpit = !rig.cockpit;
        sound.play('tick', { gain: 0.2, desk: true });
      }
      if (k.restart && !game.over && mission !== roam) game.lose('Once more', 0.1);
      camera.getWorldDirection(dir);
      if (!game.over) player.seek(camera.position, dir);
    }
    game.cockpit = rig.cockpit && player.state === 'seat';
    game.step(real, mode === 'play' ? input : IDLE);
    if (hud.quiet <= 0) game.alerts.OFF = false;
    // Lost: a breath, a fade, and back to the checkpoint
    const o = game.over;
    if (o?.type === 'lose' && mode !== 'board') {
      if (!retryAt && (o.t > o.delay + 1.5 || (o.t > 0.5 && (k.restart || k.jump || k.act || k.ok)))) {
        retryAt = o.t + 0.55;
        show.fadeTo(1, 0.5);
      }
      if (retryAt && o.t >= retryAt) again();
    }
    rig.dropping = !!game.aimPoint;
    rig.landing = !!(game.pathGuide || (game.strip && player.state === 'seat' && player.base.flight.onGround && player.base.speed > 4));
    rig.update(real, player, mode === 'play' ? input : IDLE);
    show.update(real * game.scale, real);
    hud.mist = show.mist;
    hud.update(real, { game, camera, rig, playing, cine: mode === 'intro' });
    touch.update(game, mode === 'play' && !game.over);
    conduct();
    try {
      sound.update(real, { game, camera, rig, scale: game.scale, playing });
    } catch (e) {
      if (!sound.broken) console.warn('Sound stopped:', (sound.broken = e)); // never let it stop the game
    }
    stage.render(air.exposure, real);
    if (++frames > 90) stage.tune(ms);
    if (stage.slow > 2 && state.settings.picture === 'auto' && tier !== 'low') retier(tier === 'high' ? 'medium' : 'low');
    input.clear();
  }

  addEventListener('resize', () => {
    stage.resize();
    hud.resize();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause();
      sound.ctx?.suspend?.().catch(() => {});
    } else sound.ctx?.resume?.().catch(() => {});
    last = performance.now();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    fail('The graphics card dropped the picture. Reload the page to carry on from your last checkpoint.');
  });
  window.claude?.hot?.snapshot?.(() => ({ mission: mode === 'board' ? null : mission?.id, at: game.saved }));

  // ---------------------------------------------------------------- first picture
  await step(0.92, 'Mixing the paint');
  const back = hot.mission && MISSIONS.find((m) => m.id === hot.mission);
  if (back && hot.at) remember(back.id, hot.at);
  if (back) board('brief', back);
  else board();
  menu.hide();
  await renderer.compileAsync?.(scene, camera).catch(() => {});
  await step(1);
  if (back) menu.show('brief', back);
  else menu.show('board');
  last = performance.now();
  if (!window.magpieManual) requestAnimationFrame(frame);
  sound.prepare();
  // For the tests: they drive the page through this
  window.magpie = { game, world, stage, air, clouds, terrain, rig, show, hud, menu, input, sound, state, fly, board, tick, pause, resume, MISSIONS, roam, THREE, V3, get mode() { return mode; }, begin, retier, clock };
}

function fail(text) {
  const m = $('menu');
  m.classList.add('full');
  m.replaceChildren(Object.assign(document.createElement('p'), { className: 'oops lead', textContent: text }));
}
const boot = (hot) => start(hot ?? {}).catch((e) => {
  console.error(e);
  fail(`Magpie could not start. ${e.message || e}`);
});
if (window.claude?.hot?.ready) window.claude.hot.ready(boot);
else boot(window.claude?.hot?.data);
