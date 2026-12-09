// Mudra: boot, screen flow, input, and the frame loop that ties tracking,
// casting, the world and the drawing together.

import { load, save, TAU } from './util.js';
import { POSE } from './gestures.js';
import { Tracker, HandSet, HAND_LINKS } from './tracker.js';
import { Caster, SPELLS, SPELL, POSE_INFO } from './spells.js';
import { World } from './world.js';
import { Effects, Astral, glow, sigil, drawSigil, rgba } from './fx.js';
import { Sound } from './audio.js';
import { UI } from './ui.js';

const $ = (s) => document.querySelector(s);
const video = $('#cam');
const canvas = $('#stage');
const ctx = canvas.getContext('2d');

const settings = load('mudra.settings', {
  showCamera: true, handLines: true, mirror: true, volume: 80, music: true, difficulty: 'adept',
});
const records = load('mudra.records', { best: 0 });
const mastery = load('mudra.mastery', {});

const fx = new Effects();
const sound = new Sound();
const astral = new Astral();
const world = new World(fx, sound);
const caster = new Caster(world, sound, fx);
const tracker = new Tracker(video);
const handset = new HandSet();

let input = 'none'; // 'camera' | 'mouse'
let screen = 'boot';
let practice = null; // { id, count, goal }
let W = 0, H = 0, dpr = 1;
let last = performance.now();
let lastHandSeen = 0;

const MENU_SCREENS = new Set(['title', 'book', 'settings', 'pause', 'over']);
const PRACTICE_GOAL = 3;

// ---------------------------------------------------------------- screens

const ui = new UI({
  go,
  wake,
  mouse: useMouse,
  pause,
  resume,
  practice: startPractice,
  nextPractice() {
    const i = SPELLS.findIndex((s) => s.id === practice?.id);
    startPractice(SPELLS[(i + 1) % SPELLS.length].id);
  },
  hover: () => sound.play('hover'),
});

function setScreen(name) {
  screen = name;
  ui.show(name); // play and practice have no screen of their own: all menus hide
  ui.showHud(name === 'play' || name === 'pause' ? 'game' : name === 'practice' ? 'practice' : null);
  caster.enabled = name === 'play' || name === 'practice';
  sound.setMode(name === 'play' ? 'battle' : 'menu');
  if (name === 'title') {
    ui.titleInfo({ input, best: records.best, mastered: Object.values(mastery).filter(Boolean).length });
    $('#title-hint').hidden = false;
  }
}

function go(target) {
  sound.unlock();
  sound.play('click');
  if (target === 'play') return startGame();
  if (target === 'title') { world.reset('menu'); fx.clear(); }
  if (target === 'book') { world.reset('menu'); fx.clear(); ui.buildBook(mastery); }
  setScreen(target);
}

function startGame() {
  fx.clear();
  caster.reset();
  caster.cdScale = {};
  world.startGame(settings.difficulty);
  practice = null;
  setScreen('play');
}

function startPractice(id) {
  sound.unlock();
  sound.play('click');
  fx.clear();
  caster.reset();
  caster.cdScale = { rift: 0.25, stasis: 0.12 };
  world.startPractice(id);
  practice = { id, count: 0, goal: PRACTICE_GOAL };
  ui.practice(SPELL[id], 0, PRACTICE_GOAL, !!mastery[id]);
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

// ------------------------------------------------------------ world events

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

// -------------------------------------------------------------- startup

const ERRORS = {
  insecure: 'The camera only opens on a secure page. Run "npm start" in the game folder and open http://localhost:5173 (or host it on any https site).',
  unsupported: "This browser can't open a camera. Try a recent Chrome, Edge, Firefox or Safari.",
  denied: 'Camera access was blocked. Allow it from the camera icon in the address bar, then press the button again.',
  nocamera: 'No camera was found. Plug one in and try again, or play with mouse and keys.',
  busy: 'The camera is busy in another app, such as a video call. Close it and try again.',
  camera: 'The camera could not be opened. Try again, or play with mouse and keys.',
  offline: "The hand-tracking library couldn't be downloaded. Check your internet connection and try again.",
  model: 'Hand tracking could not start on this device. You can still play with mouse and keys.',
};

async function wake() {
  sound.unlock();
  applyAudio();
  ui.setWakeLabel('Opening…', true);
  try {
    if (!tracker.stream) {
      ui.bootStatus('Waiting for camera permission');
      await tracker.startCamera();
    }
    applyPicture();
    if (!tracker.landmarker) {
      ui.bootStatus('Loading hand sight (about 10 MB the first time)');
      await tracker.loadModel((step) => ui.bootStatus(step === 'model' ? 'Waking the hand-sight model' : 'Loading hand sight (about 10 MB the first time)'));
    }
  } catch (err) {
    ui.bootStatus(ERRORS[err.code] || `${ERRORS.camera} (${err.message})`, 'error');
    ui.setWakeLabel('Try again');
    return;
  }
  input = 'camera';
  ui.bootStatus('');
  go('title');
}

function useMouse() {
  sound.unlock();
  applyAudio();
  input = 'mouse';
  applyPicture();
  go('title');
}

function applyAudio() {
  sound.setVolume((settings.volume / 100) * 0.9);
  sound.setMusic(settings.music);
}

function applyPicture() {
  video.classList.toggle('on', input !== 'mouse' && !!tracker.stream && settings.showCamera);
  video.classList.toggle('mirror', settings.mirror);
}

ui.bindSettings(settings, (key, value) => {
  settings[key] = value;
  save('mudra.settings', settings);
  if (key === 'volume' || key === 'music') { sound.unlock(); applyAudio(); sound.play('click'); }
  if (key === 'showCamera' || key === 'mirror') applyPicture();
});

// ------------------------------------------------------------- mouse/keys

const mouse = { x: 0, y: 0, down: false, keys: new Set(), openUntil: 0 };
const KEY_POSE = { 1: POSE.POINT, 2: POSE.FIST, 3: POSE.OPEN, 4: POSE.HORNS, 5: POSE.VICTORY, 6: POSE.THUMB };

window.addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.parentElement.addEventListener('pointerdown', (e) => {
  if (input === 'mouse' && (screen === 'play' || screen === 'practice') && !e.target.closest('button, aside, #hud .btn')) mouse.down = true;
});
window.addEventListener('pointerup', () => { mouse.down = false; });

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
    if (screen === 'play') pause();
    else if (screen === 'pause') resume();
    else if (screen === 'practice') go('book');
    else if (screen === 'book' || screen === 'settings') go('title');
    return;
  }
  if (KEY_POSE[e.key] && !e.repeat) mouse.keys.add(e.key);
});
window.addEventListener('keyup', (e) => {
  if (e.key === '2' && mouse.keys.has('2')) mouse.openUntil = performance.now() + 150;
  mouse.keys.delete(e.key);
});
window.addEventListener('blur', () => { mouse.keys.clear(); mouse.down = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

function mouseHands(nowMs) {
  let pose = POSE.NONE;
  for (const k of ['1', '2', '3', '4', '5', '6']) if (mouse.keys.has(k)) { pose = KEY_POSE[k]; break; }
  if (pose === POSE.NONE && mouse.down) pose = POSE.POINT;
  if (pose === POSE.NONE && nowMs < mouse.openUntil) pose = POSE.OPEN;
  const p = { x: mouse.x, y: mouse.y };
  return [{
    id: 'mouse', virtual: true, pose, palm: p, tip: p, size: 90, aim: null, aimOk: false, pts: null,
    tips: { index: { x: p.x - 16, y: p.y - 26 }, middle: p, ring: p, pinky: { x: p.x + 18, y: p.y - 20 }, thumb: p },
  }];
}

// ------------------------------------------------------------------ frame

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  world.resize(W, H);
}
window.addEventListener('resize', resize);
resize();

/** Camera pixel (normalised) → screen point, matching the video's object-fit: cover. */
function mapPoint(nx, ny) {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
  const s = Math.max(W / vw, H / vh);
  const dw = vw * s, dh = vh * s;
  return { x: (W - dw) / 2 + (settings.mirror ? 1 - nx : nx) * dw, y: (H - dh) / 2 + ny * dh };
}

function frame(tMs) {
  const realDt = Math.min(0.25, Math.max(0, (tMs - last) / 1000));
  const dt = Math.min(0.05, realDt); // game physics steps stay small even on slow frames
  last = tMs;
  const now = tMs / 1000;

  let hands = [];
  if (input === 'camera') {
    const res = tracker.detect(tMs);
    handset.ingest(res, tMs, mapPoint, (video.videoWidth || 16) / (video.videoHeight || 9));
    hands = handset.visible(tMs);
  } else if (input === 'mouse' && (screen === 'play' || screen === 'practice')) {
    hands = mouseHands(tMs);
  }
  if (hands.length) lastHandSeen = now;

  caster.update(hands, now, dt);
  if (screen === 'play' || screen === 'practice') world.update(dt);
  fx.update(dt);
  render(now, hands);

  if (screen === 'play' || screen === 'practice' || screen === 'pause') {
    ui.updateHud(world, caster, hands, now, { input, noHandsFor: now - lastHandSeen });
  }
  if (screen === 'practice' && practice) ui.practiceLive(SPELL[practice.id], hands, input);

  // Point-and-hold to press buttons with a hand. While casting (play, practice)
  // the ring only appears over a button, such as pause.
  if (input === 'camera' && (MENU_SCREENS.has(screen) || screen === 'practice' || screen === 'play')) {
    const pointer = hands.find((h) => h.pose === POSE.POINT);
    ui.dwell(pointer ? pointer.tip : null, realDt, screen === 'practice' || screen === 'play');
  } else {
    ui.dwell(null, realDt);
  }
  if (input === 'camera') {
    const n = hands.length;
    ui.camStatus(`<b>●</b> Camera on · ${n ? `${n} hand${n > 1 ? 's' : ''} seen` : 'no hands in view'} · ${tracker.fps} fps`);
  } else if (input === 'mouse') {
    ui.camStatus('Mouse and keyboard');
  }
  requestAnimationFrame(frame);
}

function render(now, hands) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const cameraShown = input === 'camera' && settings.showCamera;
  if (!cameraShown) astral.draw(ctx, W, H, now);
  else {
    const g = ctx.createRadialGradient(W / 2, H * 0.48, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.72);
    g.addColorStop(0, 'rgba(6,4,20,0)');
    g.addColorStop(1, 'rgba(6,4,20,0.78)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  ctx.save();
  ctx.translate(fx.shakeX, fx.shakeY);
  if (screen === 'boot' || screen === 'title') {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const r = Math.min(W, H) * 0.42;
    glow(ctx, W / 2, H * 0.42, r * 1.3, '#8a5a12', 0.35);
    drawSigil(ctx, sigil('#e9c46a', 'seal', 640, 2), W / 2, H * 0.42, r, now * 0.08, 0.42);
    ctx.restore();
  }
  if (world.mode !== 'menu') world.draw(ctx, now);
  caster.draw(ctx, hands, now);
  drawHands(hands, now, cameraShown);
  fx.drawOver(ctx);
  ctx.restore();
  fx.drawFlashes(ctx, W, H);
}

function drawHands(hands, now, cameraShown) {
  for (const h of hands) {
    const color = (POSE_INFO[h.pose] || POSE_INFO[POSE.NONE]).color;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (h.virtual) {
      glow(ctx, h.palm.x, h.palm.y, 34, color, 0.85);
      ctx.strokeStyle = rgba(color, 0.8);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(h.palm.x, h.palm.y, 20 + Math.sin(now * 4) * 2, 0, TAU); ctx.stroke();
    } else if (h.pts) {
      const p = h.pts;
      if (settings.handLines || !cameraShown) {
        const strong = !cameraShown;
        ctx.strokeStyle = rgba(color, strong ? 0.9 : 0.55);
        ctx.lineWidth = strong ? 5 : 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (const [a, b] of HAND_LINKS) { ctx.moveTo(p[a].x, p[a].y); ctx.lineTo(p[b].x, p[b].y); }
        ctx.stroke();
        if (strong) {
          ctx.strokeStyle = rgba('#ffffff', 0.5);
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        for (const i of [0, 1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19]) glow(ctx, p[i].x, p[i].y, strong ? 9 : 6, color, 0.7);
      }
      for (const i of [4, 8, 12, 16, 20]) glow(ctx, p[i].x, p[i].y, 13 + Math.sin(now * 6 + i) * 2, color, 0.9);
    }
    ctx.restore();
  }
}

// Debug and test hook (read-only use): lets automated checks see game state.
window.__mudra = { world, caster, handset, tracker, get screen() { return screen; }, get input() { return input; } };

setScreen('boot');
requestAnimationFrame(frame);
