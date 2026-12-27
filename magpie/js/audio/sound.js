// The mixer. Listens to the simulation and turns it into engines, wind, impacts and radio.
import { V3, clamp, damp, lerp, smooth } from '../core/math.js';
import { RATE, renderAll } from './synth.js';
import { Score } from './score.js';

const REF = { pelican: 13, heron: 24, gannet: 28 }, LOUD = { pelican: 0.55, heron: 0.8, gannet: 0.95 };
const BAND = 0.74; // the band sits a little under the engines and the wind
const _d = new V3(), _r = new V3(), _u = new V3(), _v = new V3();

export class Sound {
  constructor() {
    this.volume = 0.8;
    this.music = 0.7;
    this.loops = {};
    this.last = {};
    this.muted = false;
  }
  /** Draws the waveforms. Needs no permission, so it can run while the page loads. */
  async prepare(onProgress) {
    this.data = await renderAll(onProgress);
    if (this.ctx) this.load();
  }
  /** Must be called from a click or key press. */
  start() {
    if (this.ctx) return void this.ctx.resume?.().catch(() => {});
    try {
      const A = window.AudioContext || window.webkitAudioContext, c = (this.ctx = new A({ latencyHint: 'interactive' }));
      const gain = (v, to) => {
        const g = c.createGain();
        g.gain.value = v;
        g.connect(to);
        return g;
      };
      const lim = c.createDynamicsCompressor();
      Object.assign(lim.threshold, { value: -11 });
      lim.knee.value = 8;
      lim.ratio.value = 14;
      lim.attack.value = 0.002;
      lim.release.value = 0.2;
      lim.connect(c.destination);
      // Nothing below what a speaker can play, and less boom from the band than from the engines
      const eq = (type, hz, db, to) => {
        const f = c.createBiquadFilter();
        f.type = type;
        f.frequency.value = hz;
        f.gain.value = db;
        f.connect(to);
        return f;
      };
      this.master = gain(this.muted ? 0 : this.volume, eq('highpass', 30, 0, lim));
      this.world = gain(1, this.master); // everything that slows down or muffles with the action
      this.bed = gain(0.9, this.world);
      this.shots = gain(1, this.world);
      this.desk = gain(1, this.master); // radio and interface
      this.band = gain(this.music * BAND, eq('lowshelf', 110, -6, this.master));
      // Open-air echo: quick, dark, long
      const n = Math.round(RATE * 2.4), ir = c.createBuffer(2, n, RATE);
      for (let ch = 0; ch < 2; ch++) {
        const x = ir.getChannelData(ch);
        for (let i = 0, y = 0; i < n; i++) {
          const t = i / RATE, a = lerp(0.5, 0.06, Math.min(1, t / 1.4));
          y += ((Math.random() * 2 - 1) * Math.exp(-t * 2.7) - y) * a;
          x[i] = y * Math.min(1, t * 60);
        }
      }
      const conv = c.createConvolver();
      conv.buffer = ir;
      conv.connect(gain(1.5, this.master));
      this.echo = gain(1, conv);
      this.score = new Score(c, this.band, this.echo);
      c.resume?.().catch(() => {});
      if (this.data) this.load();
    } catch {
      this.ctx = null; // no sound on this machine: the game goes on
    }
  }
  load() {
    const c = this.ctx;
    this.buf = {};
    for (const [n, x] of Object.entries(this.data)) {
      const b = c.createBuffer(1, x.length, RATE);
      b.copyToChannel(x, 0);
      this.buf[n] = b;
    }
    this.data = null;
    this.score.load(this.buf);
    this.engines = [0, 1, 2].map(() => this.engine());
  }
  get ready() {
    return !!this.buf && this.ctx.state === 'running';
  }
  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.05);
  }
  setMusic(v) {
    this.music = v;
    if (this.band) this.band.gain.setTargetAtTime(v * BAND, this.ctx.currentTime, 0.1);
  }
  /** The world goes quiet when paused; music stays. */
  hush(on) {
    if (this.world) this.world.gain.setTargetAtTime(on ? 0 : 1, this.ctx.currentTime, 0.12);
  }

  // ---------------------------------------------------------------- one-shots
  /** at: a world position to place it in the scene. every: least seconds between repeats. */
  play(name, { gain = 1, rate = 1, at = null, wet = 0, reach = 40, every = 0, spread = 0.06, delay = 0, desk = false, cut = 0 } = {}) {
    if (!this.ready || !this.buf[name]) return;
    const c = this.ctx, now = c.currentTime;
    if (every && now - (this.last[name] ?? -9) < every) return;
    this.last[name] = now;
    let pan = 0, lp = cut;
    if (at) {
      const d = this.place(at);
      gain /= 1 + (d.dist / reach) ** 1.5;
      if (gain < 0.004) return;
      pan = d.pan;
      delay += Math.min(1.6, d.dist / 340);
      if (d.dist > 40) lp = Math.min(lp || 2e4, 12000 * Math.exp(-d.dist / 420) + 500);
    }
    const s = c.createBufferSource(), g = c.createGain(), p = c.createStereoPanner?.() || c.createGain();
    s.buffer = this.buf[name];
    s.playbackRate.value = rate * (1 + (Math.random() - 0.5) * 2 * spread);
    g.gain.value = gain;
    if (p.pan) p.pan.value = pan;
    let node = s;
    if (lp) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lp;
      node = node.connect(f);
    }
    node.connect(g).connect(p).connect(desk ? this.desk : this.shots);
    if (wet) {
      const w = c.createGain();
      w.gain.value = wet;
      p.connect(w).connect(this.echo);
    }
    s.start(now + delay);
    s.onended = () => p.disconnect();
  }
  place(p) {
    const cam = this.cam;
    if (!cam) return { dist: 0, pan: 0 };
    _d.subVectors(p, cam.position);
    const dist = _d.length();
    _r.set(1, 0, 0).applyQuaternion(cam.quaternion);
    return { dist, pan: clamp((_d.dot(_r) / Math.max(4, dist)) * 0.8, -0.85, 0.85) };
  }

  // ---------------------------------------------------------------- things that go on
  /** A loop whose level, pitch and colour follow the game. */
  hold(name, gain, rate = 1, cut = 0, desk = false, type = 'lowpass') {
    let l = this.loops[name];
    const c = this.ctx, now = c.currentTime;
    if (!l) {
      if (gain < 0.002) return;
      l = this.loops[name] = { src: c.createBufferSource(), g: c.createGain(), f: c.createBiquadFilter() };
      l.src.buffer = this.buf[name.split(':')[0]];
      l.src.loop = true;
      l.f.type = type;
      l.f.frequency.value = cut || 2e4;
      l.g.gain.value = 0;
      l.src.connect(l.f).connect(l.g).connect(desk ? this.desk : this.bed);
      l.src.start(now, Math.random());
    }
    l.g.gain.setTargetAtTime(gain, now, 0.06);
    l.src.playbackRate.setTargetAtTime(rate, now, 0.06);
    if (cut) l.f.frequency.setTargetAtTime(cut, now, 0.08);
  }
  engine() {
    const c = this.ctx, e = { g: c.createGain(), f: c.createBiquadFilter(), p: c.createStereoPanner?.() || c.createGain(), craft: null, kind: null, src: null };
    e.g.gain.value = 0;
    e.f.type = 'lowpass';
    e.f.connect(e.g).connect(e.p).connect(this.bed);
    return e;
  }
  runEngines(crafts, own, inside, cockpit) {
    const c = this.ctx, now = c.currentTime, cam = this.cam;
    const near = crafts.filter((k) => !k.gone && k.model.group.visible).map((k) => ({ k, d: k === own ? 0 : k.pos.distanceTo(cam.position) })).filter((x) => x.d < 2600).sort((a, b) => a.d - b.d).slice(0, 3);
    const want = new Set(near.map((x) => x.k));
    for (const e of this.engines) if (e.craft && !want.has(e.craft)) {
      e.craft = null;
      e.g.gain.setTargetAtTime(0, now, 0.12);
    }
    for (const { k, d } of near) {
      let e = this.engines.find((x) => x.craft === k);
      if (!e) {
        e = this.engines.find((x) => !x.craft);
        if (!e) continue;
        e.craft = k;
        const jet = k.kind === 'gannet';
        if (e.kind !== jet) {
          e.src?.stop();
          e.src = c.createBufferSource();
          e.src.buffer = this.buf[jet ? 'jet' : 'prop'];
          e.src.loop = true;
          e.src.connect(e.f);
          e.src.start(now, Math.random() * 2);
          e.kind = jet;
        }
      }
      const f = k.flight, n = f.spec.engines.length;
      let sp = 0;
      for (let i = 0; i < n; i++) sp += f.spool[i] / n;
      const jet = e.kind, dist = Math.max(0, d - k.model.size * 0.5);
      // Sound bends as it goes by
      _d.subVectors(k.pos, cam.position).normalize();
      _v.copy(k.vel).sub(this.earVel);
      const dop = k === own ? 1 : clamp(1 / (1 + _v.dot(_d) / 340), 0.72, 1.4);
      const rate = (jet ? 0.42 + 0.72 * sp : k.kind === 'heron' ? 0.34 + 0.5 * sp : 0.42 + 0.66 * sp) * dop;
      let gain = (LOUD[k.kind] * (0.05 + 0.95 * sp ** 0.8) * smooth(0, 0.06, sp)) / (1 + (dist / (REF[k.kind] * 2.2)) ** 1.35);
      let cut = 7500 * Math.exp(-dist / 480) + 420;
      if (k === own) {
        if (cockpit) (cut = 780), (gain *= 0.62);
        else if (inside) (cut = 1100), (gain *= 0.75);
        else gain *= 0.72;
      }
      e.g.gain.setTargetAtTime(gain, now, 0.09);
      e.f.frequency.setTargetAtTime(cut, now, 0.1);
      e.src.playbackRate.setTargetAtTime(rate, now, 0.05);
      e.p.pan?.setTargetAtTime(k === own ? 0 : this.place(k.pos).pan, now, 0.06);
    }
  }

  /** Once a frame. scale: how slow time is running, 1 normal. */
  update(dt, { game: G, camera, rig, scale = 1, playing = true }) {
    if (!this.ready) return;
    this.cam = camera;
    const p = G.player, w = G.world, base = p.base, h = p.hook, cockpit = p.state === 'seat' && rig.cockpit, inside = p.inside;
    (this.earVel ||= new V3()).copy(rig.cine ? _u.set(0, 0, 0) : p.state === 'seat' && base ? base.vel : p.vel);
    const slow = lerp(0.62, 1, scale);
    this.runEngines(w.crafts, base, inside, cockpit);
    // Air
    const own = p.state === 'seat' || base ? base.speed : p.vel.length(), v = own / 60;
    const open = cockpit ? 0.16 : inside ? 0.3 : p.state === 'seat' ? 0.34 : base ? 0.62 : 1;
    this.air = damp(this.air || 0, clamp(v * v * open, 0, 1.5), 5, dt);
    this.hold('wind', this.air * 0.62, (0.62 + v * 0.5) * slow, cockpit ? 700 : inside ? 900 : 620 + own * 62);
    this.hold('rumble', clamp(v * v * (base ? 0.32 : 0.14), 0, 0.5), slow);
    const y = camera.position.y;
    this.hold('sea', smooth(150, 3, y) * (w.bed(camera.position.x, camera.position.z) < 6 ? 0.34 : 0.14), 1, 1800);
    // Line
    const busy = h.state === 'set' && p.state === 'line' && (p.reeling || (G.input?.held.pay ?? false));
    this.hold('winch', busy ? 0.17 : 0, (p.reeling ? 1.25 : 0.8) * slow, 1700);
    this.hold('creak', h.state === 'set' && p.state === 'line' ? 0.12 * clamp(p.vel.length() / 30) : 0, 1);
    // Warnings
    const seat = p.state === 'seat', f = seat ? base.flight : null;
    const danger = playing && seat && !G.over;
    this.hold('missile', danger && G.alerts.MISSILE ? 0.17 : 0, 1, 0, true);
    this.hold('lockTone', danger && !G.alerts.MISSILE && G.warn > 0 ? 0.2 : 0, 1, 0, true);
    this.hold('stall', danger && f && !f.onGround && (f.stalled > 0.12 || f.alpha > f.spec.stall * 0.9) ? 0.1 : 0, 1, 0, true);
    let flare = 0;
    for (const x of G.flares) flare = Math.max(flare, smooth(4, 2.6, x.t) / (1 + x.pos.distanceTo(camera.position) / 50));
    this.hold('fizz', flare * 0.4, 0.9);
    if (y < 130 && G.world.guards.length + 1 && Math.random() < dt * 0.05) this.play('gull', { gain: 0.05 + Math.random() * 0.06, rate: 0.85 + Math.random() * 0.3, wet: 0.5, every: 5 });
    this.score.duck = G.radio ? 0.62 : 1;
    this.score.update(dt);
  }

  /** Wires every event to a sound. */
  listen(w) {
    const on = (t, f) => w.on(t, f), play = (n, o) => this.play(n, o);
    on('step', ({ metal, speed }) => play(metal ? 'stepM' : 'stepG', { gain: metal ? 0.2 : 0.17 + speed * 0.008, spread: 0.14, wet: metal ? 0.05 : 0 }));
    on('jump', () => play('cloth', { gain: 0.16, rate: 1.4 }));
    on('land', ({ speed, metal }) => {
      play('land', { gain: clamp(speed / 16, 0.12, 0.9) });
      if (metal) play('stepM', { gain: clamp(speed / 14, 0.2, 0.9), rate: 0.7, wet: 0.12 });
    });
    on('splash', ({ at, speed = 8 }) => play('splash', { at, gain: clamp(speed / 18, 0.3, 1.1), rate: speed > 20 ? 0.8 : 1.1, wet: 0.15, reach: 60 }));
    on('hook', () => play('fire', { gain: 0.5, wet: 0.1 }));
    on('bite', ({ at, soft, craft }) => play(soft ? 'punch' : craft ? 'clank' : 'stone', { at, gain: 0.85, wet: 0.35, rate: craft ? 0.85 : 1, reach: 70 }));
    on('unhook', () => play('zip', { gain: 0.16, every: 0.1 }));
    on('snap', () => play('snap', { gain: 0.6, wet: 0.3 }));
    on('release', ({ speed }) => play('whoosh', { gain: clamp(speed / 60, 0.1, 0.5), rate: 0.7 }));
    on('climb', () => play('cloth', { gain: 0.2 }));
    on('glide', () => play('chute', { gain: 0.35, rate: 1.5 }));
    on('chute', () => play('chute', { gain: 0.95, wet: 0.2 }));
    on('cut', () => play('cloth', { gain: 0.5, rate: 0.8 }));
    on('aboard', () => play('land', { gain: 0.6, every: 1.2 }));
    on('thump', ({ speed }) => play('heavy', { gain: clamp(speed / 20, 0.2, 0.8), every: 0.15 }));
    on('swipe', () => play('whoosh', { gain: 0.3, rate: 1.25 }));
    on('hit', ({ at, n }) => play(n === 2 ? 'heavy' : 'punch', { at, gain: 0.95, reach: 30 }));
    on('block', ({ at }) => play('block', { at, gain: 0.8, reach: 30 }));
    on('beaten', () => play('heavy', { gain: 0.8, rate: 0.8 }));
    on('hitplayer', () => play('punch', { gain: 0.9, rate: 0.85 }));
    on('hurt', () => play('block', { gain: 0.4, rate: 0.7, every: 0.1 }));
    on('raise', (g) => play('lock', { at: g.pos, gain: 0.3 }));
    on('shot', ({ from, to, hit }) => {
      play('shot', { at: from, gain: 0.75, wet: 0.5, reach: 60 });
      if (hit !== 'player' && Math.random() < 0.7) play('ping', { at: to, gain: 0.3, spread: 0.2, reach: 30 });
    });
    on('explode', ({ at, size = 1, big }) => play('boom', { at, gain: clamp(size, 0.5, 1.6), rate: big ? 0.8 : 1.2 - size * 0.2, wet: 0.5, reach: 260 }));
    on('shaken', () => {
      play('heavy', { gain: 1, rate: 0.6 });
      play('rattle', { gain: 0.6 });
    });
    on('touch', ({ sink }) => {
      play('screech', { gain: 0.45 });
      play('heavy', { gain: clamp(sink / 4, 0.2, 1), rate: 0.6 });
      play('rattle', { gain: clamp(sink / 6, 0.12, 0.8) });
    });
    on('brace', () => play('rattle', { gain: 0.4, rate: 0.7 }));
    on('launch', ({ from }) => play('rocket', { at: from.pos, gain: 1.1, wet: 0.3, reach: 420 }));
    on('fooled', () => play('good', { gain: 0.14, desk: true, rate: 1.2 }));
    on('flares', () => play('flares', { gain: 0.7 }));
    on('drop', () => {
      play('rattle', { gain: 0.6, rate: 0.7 });
      play('heavy', { gain: 0.6, rate: 0.7, delay: 0.2 });
      play('chute', { gain: 0.5, delay: 1 });
    });
    on('gear', ({ down }) => {
      play('motor', { gain: 0.24, rate: down ? 1 : 1.12 });
      play('lock', { gain: 0.7, delay: 1.7 });
    });
    on('flaps', () => play('motor', { gain: 0.16, rate: 1.5 }));
    on('board', () => play('hatch', { gain: 0.8, wet: 0.1 }));
    on('leave', () => play('hatch', { gain: 0.8, wet: 0.1 }));
    on('radio', (r) => play('open', { gain: 0.16, desk: true, rate: r.who === 'Magpie' ? 1.12 : 1 }));
    on('hush', () => play('shut', { gain: 0.08, desk: true }));
    on('saved', () => play('tick', { gain: 0.3, desk: true }));
    on('scored', ({ good }) => play(good ? 'good' : 'bad', { gain: good ? 0.4 : 0.2, desk: true }));
    on('enginesout', () => play('spin', { gain: 0.7 }));
    on('blink', () => {
      play('lock', { gain: 0.9 });
      play('spin', { gain: 0.4, rate: 1.7 });
    });
    on('power', () => {
      play('lock', { gain: 0.8, wet: 0.5, rate: 0.7 });
      play('cheer', { gain: 0.75, wet: 0.5, delay: 0.5 });
    });
    on('lose', () => this.score?.cue('none'));
  }
}
