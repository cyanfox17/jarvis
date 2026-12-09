// All sound is synthesised with the Web Audio API: no audio files to load.

import { rand, pick } from './util.js';

export class Sound {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;
    this.musicOn = true;
    this.mode = 'menu';
    this.nextChord = 0;
    this.nextChime = 0;
    this.nextBeat = 0;
    this.beat = 0;
    this.chord = 0;
    this.last = {};
  }

  /** Must run from a click/keypress: browsers only start audio after a user gesture. */
  unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!this.ctx) {
      const ctx = (this.ctx = new AC());
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 5;
      comp.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(comp);
      this.sfx = ctx.createGain();
      this.sfx.connect(this.master);
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = this.musicOn ? 0.5 : 0;
      this.musicBus.connect(this.master);

      // Reverb from a synthetic decaying-noise impulse.
      const len = ctx.sampleRate * 2.8;
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3.2;
      }
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = ir;
      const wet = ctx.createGain();
      wet.gain.value = 0.32;
      this.reverb.connect(wet);
      wet.connect(this.master);

      const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;
      this.timer = setInterval(() => this.tickMusic(), 250);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
  setMusic(on) {
    this.musicOn = on;
    if (this.musicBus) this.musicBus.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.4);
  }
  setMode(mode) { this.mode = mode; }

  // ------------------------------------------------------------ voices ---

  env(g, t, vol, attack, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  tone({ type = 'sine', f0 = 440, f1 = f0, dur = 0.3, vol = 0.3, attack = 0.005, delay = 0, wet = true, bus } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this.env(g, t, vol, attack, dur);
    o.connect(g);
    g.connect(bus || this.sfx);
    if (wet) g.connect(this.reverb);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noise({ dur = 0.3, vol = 0.3, type = 'lowpass', f0 = 2000, f1 = f0, q = 1, attack = 0.005, delay = 0, wet = true } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    this.env(g, t, vol, attack, dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.sfx);
    if (wet) g.connect(this.reverb);
    src.start(t, rand(1.5));
    src.stop(t + dur + 0.05);
  }

  /** Play a named effect. Rapid repeats of the same effect are thinned out. */
  play(name, opt = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const gap = { bolt: 0.05, hit: 0.04, block: 0.06, hover: 0.05, tick: 0.2 }[name] || 0;
    if (gap && now - (this.last[name] || 0) < gap) return;
    this.last[name] = now;
    const p = opt.power ?? 1;
    switch (name) {
      case 'bolt':
        this.tone({ type: 'triangle', f0: rand(1100, 1400), f1: 2600, dur: 0.09, vol: 0.12 });
        this.tone({ type: 'sine', f0: 700, f1: 300, dur: 0.12, vol: 0.08 });
        break;
      case 'hit':
        this.tone({ type: 'square', f0: rand(300, 380), f1: 120, dur: 0.07, vol: 0.05, wet: false });
        break;
      case 'charge':
        this.tone({ type: 'sawtooth', f0: 90, f1: 220, dur: 0.6, vol: 0.06, attack: 0.25 });
        this.noise({ type: 'bandpass', f0: 300, f1: 1400, q: 4, dur: 0.6, vol: 0.12, attack: 0.3 });
        break;
      case 'burst':
        this.noise({ type: 'lowpass', f0: 3000, f1: 300, dur: 0.5 + p * 0.3, vol: 0.4 + p * 0.2 });
        this.tone({ type: 'sine', f0: 160, f1: 50, dur: 0.5, vol: 0.35 });
        break;
      case 'boom':
        this.noise({ type: 'lowpass', f0: 1600, f1: 120, dur: 0.8, vol: 0.45 * p });
        this.tone({ type: 'sine', f0: 110, f1: 35, dur: 0.6, vol: 0.4 * p });
        break;
      case 'shieldUp':
        this.tone({ type: 'sine', f0: 330, dur: 0.7, vol: 0.12, attack: 0.08 });
        this.tone({ type: 'sine', f0: 495, dur: 0.7, vol: 0.08, attack: 0.1 });
        this.tone({ type: 'triangle', f0: 990, f1: 1320, dur: 0.4, vol: 0.05, attack: 0.05 });
        break;
      case 'block':
        this.tone({ type: 'sine', f0: 1480, dur: 0.5, vol: 0.14 });
        this.tone({ type: 'sine', f0: 2220, dur: 0.35, vol: 0.08 });
        this.noise({ type: 'highpass', f0: 3000, dur: 0.12, vol: 0.12 });
        break;
      case 'storm':
        for (let i = 0; i < 6; i++) this.noise({ type: 'bandpass', f0: rand(1500, 5000), q: 2, dur: 0.06, vol: 0.25, delay: i * rand(0.02, 0.05) });
        this.tone({ type: 'sawtooth', f0: 240, f1: 50, dur: 0.35, vol: 0.18 });
        break;
      case 'rift':
        this.noise({ type: 'bandpass', f0: 200, f1: 2400, q: 3, dur: 0.9, vol: 0.3, attack: 0.3 });
        this.tone({ type: 'sine', f0: 55, f1: 82, dur: 1.4, vol: 0.3, attack: 0.3 });
        this.tone({ type: 'triangle', f0: 880, f1: 220, dur: 1.0, vol: 0.06, attack: 0.2 });
        break;
      case 'swallow':
        this.tone({ type: 'sine', f0: 600, f1: 90, dur: 0.45, vol: 0.14 });
        break;
      case 'stasis':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone({ type: 'sine', f0: f, dur: 2.2, vol: 0.1, attack: 0.01, delay: i * 0.06 }));
        this.noise({ type: 'highpass', f0: 6000, f1: 2000, dur: 1.2, vol: 0.08, attack: 0.5 });
        break;
      case 'tick':
        this.tone({ type: 'square', f0: 2400, dur: 0.03, vol: 0.04, wet: false });
        break;
      case 'trace':
        this.tone({ type: 'sine', f0: 400 + p * 800, dur: 0.12, vol: 0.04 });
        break;
      case 'fizzle':
        this.noise({ type: 'bandpass', f0: 900, f1: 200, q: 2, dur: 0.25, vol: 0.12 });
        break;
      case 'kill':
        this.tone({ type: 'sine', f0: rand(380, 460), f1: 70, dur: 0.3, vol: 0.2 });
        this.noise({ type: 'lowpass', f0: 1800, f1: 200, dur: 0.3, vol: 0.15 });
        break;
      case 'hurt':
        this.tone({ type: 'sawtooth', f0: 120, f1: 40, dur: 0.35, vol: 0.3, wet: false });
        this.noise({ type: 'lowpass', f0: 900, f1: 100, dur: 0.3, vol: 0.3 });
        break;
      case 'shoot':
        this.tone({ type: 'sawtooth', f0: 180, f1: 420, dur: 0.25, vol: 0.06 });
        break;
      case 'wave':
        [110, 165, 220.5, 330].forEach((f, i) => this.tone({ type: 'sine', f0: f, dur: 3, vol: 0.16 / (i + 1), attack: 0.01 }));
        break;
      case 'clear':
        [587.33, 739.99, 880, 1174.66].forEach((f, i) => this.tone({ type: 'triangle', f0: f, dur: 0.9, vol: 0.09, delay: i * 0.09 }));
        break;
      case 'over':
        [392, 349.23, 311.13, 261.63].forEach((f, i) => this.tone({ type: 'triangle', f0: f, dur: 1.1, vol: 0.12, delay: i * 0.28 }));
        break;
      case 'mastered':
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this.tone({ type: 'triangle', f0: f, dur: 0.8, vol: 0.08, delay: i * 0.07 }));
        break;
      case 'hover':
        this.tone({ type: 'sine', f0: 1200, dur: 0.06, vol: 0.03, wet: false });
        break;
      case 'click':
        this.tone({ type: 'sine', f0: 880, f1: 1320, dur: 0.12, vol: 0.08 });
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------- music ---

  // A slow D-minor drone with chimes; in battle a soft drum pulse joins in.
  tickMusic() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.musicOn) return;
    const now = ctx.currentTime;
    const chords = [
      [73.42, 110, 174.61], // Dm
      [58.27, 87.31, 146.83], // Bb
      [65.41, 98, 164.81], // C
      [55, 82.41, 138.59], // A
    ];
    if (now >= this.nextChord - 0.5) {
      const t = Math.max(now, this.nextChord);
      for (const f of chords[this.chord % chords.length]) {
        for (const det of [-4, 4]) {
          const o = ctx.createOscillator();
          const flt = ctx.createBiquadFilter();
          const g = ctx.createGain();
          o.type = 'sawtooth';
          o.frequency.value = f;
          o.detune.value = det;
          flt.type = 'lowpass';
          flt.frequency.value = 420;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.035, t + 3);
          g.gain.setValueAtTime(0.035, t + 7);
          g.gain.linearRampToValueAtTime(0.0001, t + 10.5);
          o.connect(flt); flt.connect(g); g.connect(this.musicBus); g.connect(this.reverb);
          o.start(t); o.stop(t + 11);
        }
      }
      this.chord++;
      this.nextChord = t + 8;
    }
    if (now >= this.nextChime) {
      const f = pick([587.33, 698.46, 783.99, 880, 1046.5, 1174.66]);
      this.tone({ type: 'sine', f0: f, dur: 2.5, vol: 0.035, attack: 0.01, bus: this.musicBus });
      this.nextChime = now + rand(1.8, 4.5);
    }
    if (this.mode === 'battle') {
      while (this.nextBeat < now + 0.3) {
        const t = Math.max(now, this.nextBeat);
        const accent = this.beat % 4 === 0;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.setValueAtTime(accent ? 70 : 58, t);
        o.frequency.exponentialRampToValueAtTime(36, t + 0.25);
        this.env(g, t, accent ? 0.22 : 0.12, 0.004, 0.32);
        o.connect(g); g.connect(this.musicBus);
        o.start(t); o.stop(t + 0.35);
        this.beat++;
        this.nextBeat = t + 0.36 + (this.beat % 8 === 7 ? 0.18 : 0);
      }
    } else {
      this.nextBeat = now;
    }
  }
}
