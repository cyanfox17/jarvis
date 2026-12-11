// Mudra: screen flow, keyboard finger input and mouse aim, and the frame loop.
// Your fingers are keys (one per finger), the mouse is where the hand is.

import { load, save } from './util.js';
import { FingerInput, DEFAULT_KEYS, fingerLabels } from './controls.js';
import { makeHand } from './hand.js';
import { FINGER_ORDER } from './gestures.js';
import { Caster, SPELLS, SPELL } from './spells.js';
import { World } from './world.js';
import { Effects } from './fx.js';
import { Sound } from './audio.js';
import { UI } from './ui.js';
import { Scene3D } from './scene.js';
import { Overlay } from './overlay.js';

const canvas = document.querySelector('#stage');
const scene3d = new Scene3D(canvas);
const overlay = new Overlay(document.querySelector('#overlay'));

const settings = load('mudra.settings', {
  volume: 80, music: true, difficulty: 'adept', mode: 'hold', keys: DEFAULT_KEYS,
});
const records = load('mudra.records', { best: 0 });
const mastery = load('mudra.mastery', {});

const fx = new Effects();
const sound = new Sound();
const world = new World(fx, sound);
const caster = new Caster(world, sound, fx);
const input = new FingerInput({ keys: settings.keys, mode: settings.mode });
const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2, down: false };

let screen = 'title';
let practice = null; // { id, count, goal }
let capturing = null; // finger index waiting for a new key, or null
let W = 0, H = 0, dpr = 1;
let last = performance.now();

const PRACTICE_GOAL = 3;
const GAME_SCREENS = new Set(['play', 'practice']);

// ------------------------------------------------------------------ screens ---

const ui = new UI({
  go,
  pause,
  resume,
  practice: startPractice,
  nextPractice() {
    const i = SPELLS.findIndex((s) => s.id === practice?.id);
    startPractice(SPELLS[(i + 1) % SPELLS.length].id);
  },
  bindKey(i) {
    capturing = i;
    ui.renderKeys(input.keys, i);
  },
  resetKeys() {
    settings.keys = input.resetKeys();
    save('mudra.settings', settings);
    capturing = null;
    ui.renderKeys(input.keys, null);
  },
});

function setScreen(name) {
  screen = name;
  document.body.classList.toggle('playing', GAME_SCREENS.has(name) || name === 'pause'); // no browser panning or zoom mid-game
  ui.show(name); // play and practice have no menu of their own, so every menu hides
  ui.showHud(name === 'play' || name === 'pause' ? 'game' : name === 'practice' ? 'practice' : null);
  caster.enabled = GAME_SCREENS.has(name);
  sound.setMode(name === 'play' ? 'battle' : 'menu');
  if (name === 'title') {
    ui.titleInfo({ keys: input.keys, best: records.best, mastered: Object.values(mastery).filter(Boolean).length });
  }
}

function blurFocus() {
  if (document.activeElement?.blur) document.activeElement.blur();
}

function go(target) {
  sound.unlock();
  applyAudio();
  sound.play('click');
  if (target === 'play') return startGame();
  if (target === 'title') { world.reset('menu'); fx.clear(); }
  if (target === 'book') { world.reset('menu'); fx.clear(); ui.buildBook(mastery, input.keys); }
  if (target === 'settings') { capturing = null; ui.renderKeys(input.keys, null); }
  setScreen(target);
}

function startGame() {
  blurFocus();
  fx.clear();
  caster.reset();
  caster.cdScale = {};
  world.startGame(settings.difficulty);
  practice = null;
  input.releaseHeld();
  setScreen('play');
}

function startPractice(id) {
  sound.unlock();
  sound.play('click');
  blurFocus();
  fx.clear();
  caster.reset();
  caster.cdScale = { rift: 0.25, stasis: 0.12 };
  world.startPractice(id);
  practice = { id, count: 0, goal: PRACTICE_GOAL };
  ui.practice(SPELL[id], 0, PRACTICE_GOAL, !!mastery[id]);
  input.releaseHeld();
  setScreen('practice');
}

function pause() {
  if (screen !== 'play') return;
  sound.play('click');
  setScreen('pause');
}

function resume() {
  if (screen !== 'pause') return;
  sound.play('click');
  setScreen('play');
}

// ------------------------------------------------------------- world events ---

world.on('cast', (id) => {
  ui.castName(id);
  if (practice && screen === 'practice' && id === practice.id && id !== 'shield') practiceStep();
});
world.on('block', () => {
  if (practice && screen === 'practice' && practice.id === 'shield') practiceStep();
});
world.on('wave', ({ n, note }) => ui.banner(`Wave ${n}`, note));
world.on('cleared', ({ n, bonus, heal }) => ui.banner(`Wave ${n} cleared`, `+${bonus.toLocaleString()} points${heal ? ` · +${heal} life` : ''}`));
world.on('over', (stats) => {
  const first = !records.best;
  const isNew = stats.score > records.best;
  if (isNew) { records.best = stats.score; save('mudra.records', records); }
  ui.gameOver(stats, records.best, isNew && !first, world.casts);
  setTimeout(() => { if (screen === 'play') setScreen('over'); }, 1400);
});

function practiceStep() {
  practice.count++;
  const spell = SPELL[practice.id];
  if (practice.count === practice.goal && !mastery[practice.id]) {
    mastery[practice.id] = true;
    save('mudra.mastery', mastery);
    sound.play('mastered');
    ui.banner(`${spell.name} mastered`, 'Try the next sign, or take it into the trial.');
    fx.burst(W / 2, H * 0.4, spell.color, { count: 80, speed: 600, size: 18, life: 1 });
  }
  ui.practiceProgress(spell, practice.count, practice.goal, !!mastery[practice.id] && practice.count >= practice.goal);
}

// ------------------------------------------------------------------- audio ---

function applyAudio() {
  sound.setVolume((settings.volume / 100) * 0.9);
  sound.setMusic(settings.music);
}

ui.bindSettings(settings, (key, value) => {
  settings[key] = value;
  save('mudra.settings', settings);
  if (key === 'volume' || key === 'music') { sound.unlock(); applyAudio(); sound.play('click'); }
  if (key === 'mode') input.setMode(value);
});

// ------------------------------------------------------------------- input ---

// Phones have no keyboard for five keys at once, so each finger chip is also a touch key: touching
// one raises its finger while it is held (or toggles it, in toggle mode). Those touches never aim.
const touchKeys = new Map(); // pointer id -> the key code that touch is holding
FINGER_ORDER.forEach((f, i) => {
  ui.fingerEls[f].addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.button !== 0) return;
    e.preventDefault();
    touchKeys.set(e.pointerId, input.keys[i]);
    input.keydown(input.keys[i]);
  });
});

window.addEventListener('pointermove', (e) => {
  if (touchKeys.has(e.pointerId)) return;
  mouse.x = e.clientX; mouse.y = e.clientY;
});
window.addEventListener('pointerdown', (e) => { if (e.button === 0 && !touchKeys.has(e.pointerId)) mouse.down = true; });
const pointerEnd = (e) => {
  if (touchKeys.has(e.pointerId)) { input.keyup(touchKeys.get(e.pointerId)); touchKeys.delete(e.pointerId); return; }
  mouse.down = false;
};
window.addEventListener('pointerup', pointerEnd);
window.addEventListener('pointercancel', pointerEnd);

window.addEventListener('keydown', (e) => {
  if (capturing !== null) {
    e.preventDefault();
    if (e.code !== 'Escape') {
      settings.keys = input.bind(capturing, e.code);
      save('mudra.settings', settings);
    }
    capturing = null;
    ui.renderKeys(input.keys, null);
    return;
  }
  if (input.isFingerKey(e.code)) {
    if (GAME_SCREENS.has(screen)) { e.preventDefault(); blurFocus(); }
    input.keydown(e.code, e.repeat);
    return;
  }
  if (e.repeat) return;
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (screen === 'play') pause();
    else if (screen === 'pause') resume();
    else if (screen === 'practice') go('book');
    else if (screen === 'book' || screen === 'settings') go('title');
  }
});

window.addEventListener('keyup', (e) => {
  if (input.isFingerKey(e.code)) {
    if (GAME_SCREENS.has(screen)) e.preventDefault();
    input.keyup(e.code);
  }
});

window.addEventListener('blur', () => { input.releaseHeld(); mouse.down = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

// ------------------------------------------------------------------ drawing ---

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  scene3d.resize(W, H, dpr);
  overlay.resize(W, H, dpr);
  world.resize(W, H);
}
window.addEventListener('resize', resize);
resize();

function render(now, hand) {
  const live = world.mode !== 'menu' ? world : null;
  scene3d.render({ now, fx, world: live, caster, hand });
  overlay.draw({ now, screen, world: live, fx });
}

// -------------------------------------------------------------------- frame ---

function frame(tMs) {
  const dt = Math.min(0.05, Math.max(0, (tMs - last) / 1000));
  last = tMs;
  const now = tMs / 1000;
  const inGame = GAME_SCREENS.has(screen);
  const hand = makeHand({ mask: input.mask(), x: mouse.x, y: mouse.y, size: 92, originX: W / 2, originY: H * 1.15, grip: mouse.down });

  if (inGame) {
    caster.update([hand], now, dt);
    world.update(dt);
  }
  fx.update(dt);
  render(now, inGame || screen === 'pause' ? hand : null);

  if (screen === 'play' || screen === 'pause' || screen === 'practice') ui.updateHud(world, caster, hand, now);
  if (screen === 'practice' && practice) ui.practiceLive(SPELL[practice.id], hand);
  canvas.style.cursor = inGame ? 'crosshair' : 'default';
  requestAnimationFrame(frame);
}

// Debug hook: lets automated checks read game state.
window.__mudra = { world, caster, input, get screen() { return screen; } };

ui.renderKeys(input.keys, null);
setScreen('title');
requestAnimationFrame(frame);
