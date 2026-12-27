// The music. A small band (felt piano, plucked strings, bowed strings, bass, drums) reading
// patterns a bar at a time, so it can change its mind when the game does.
import { clamp, damp, smooth } from '../core/math.js';

const N = null;
// Chords as MIDI notes, low to high. The first is the root.
const CH = {
  Dm: [50, 57, 62, 65, 69], Dm9: [50, 57, 60, 64, 65], Bb: [46, 53, 58, 62, 65], BbM: [46, 53, 57, 62, 65], F: [41, 53, 57, 60, 67], C: [48, 55, 60, 64, 67], Cs: [48, 55, 60, 62, 67],
  Gm: [43, 50, 58, 62, 65], As: [45, 52, 57, 62, 64], A: [45, 52, 57, 61, 64], D: [50, 57, 62, 66, 69], G: [43, 50, 59, 62, 67], Bm: [47, 54, 59, 62, 66], Gadd: [43, 50, 57, 59, 66],
};
// One tune, told twice: in the minor while things are missing, in the major when they are home.
// [beat, note, length]
const MINOR = [
  [[0, 69, 1.5], [1.5, 74, 0.5], [2, 72, 1], [3, 69, 1]], [[0, 65, 2], [2, 67, 1], [3, 69, 1]], [[0, 72, 1.5], [1.5, 69, 0.5], [2, 67, 1], [3, 65, 1]], [[0, 64, 3], [3, 62, 1]],
  [[0, 69, 1.5], [1.5, 74, 0.5], [2, 77, 1], [3, 74, 1]], [[0, 72, 2], [2, 70, 1], [3, 69, 1]], [[0, 67, 1.5], [1.5, 65, 0.5], [2, 64, 1], [3, 60, 1]], [[0, 62, 4]],
];
const MAJOR = [
  [[0, 69, 1.5], [1.5, 74, 0.5], [2, 73, 1], [3, 69, 1]], [[0, 66, 2], [2, 67, 1], [3, 69, 1]], [[0, 71, 1.5], [1.5, 69, 0.5], [2, 67, 1], [3, 66, 1]], [[0, 64, 3], [3, 69, 1]],
  [[0, 74, 1.5], [1.5, 76, 0.5], [2, 78, 2]], [[0, 76, 1], [1, 74, 1], [2, 71, 2]], [[0, 71, 1], [1, 74, 1], [2, 69, 2]], [[0, 66, 1], [1, 64, 1], [2, 62, 2]],
];
// Sixteen steps to the bar. Numbers pick a chord note or set a strength.
const OST = [1, N, 3, N, 2, N, 4, N, 1, N, 3, N, 2, 4, N, 3], WAVE = [1, 2, 3, 4, 3, 2, 1, 2, 3, 4, 3, 2, 1, 2, 3, 2], CALM = [1, N, N, 3, N, N, 2, N, N, 4, N, N, 3, N, N, N];
const CUES = {
  none: { bpm: 80, prog: ['Dm'] },
  title: { bpm: 72, prog: ['Dm9', 'BbM', 'F', 'Cs'], strings: 0.32, tune: MINOR, tuneGain: 0.5, bass: [1, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N], bassGain: 0.35, pluck: CALM, pluckGain: 0.1 },
  prowl: { bpm: 108, prog: ['Dm', 'Dm', 'BbM', 'Cs'], strings: 0.16, pluck: OST, pluckGain: 0.3, bass: [1, N, N, N, N, N, 0.6, N, 1, N, N, N, N, N, N, N], bassGain: 0.4, bassFrom: 0.25, shake: [0.3, N, 0.6, N, 0.3, N, 0.7, N, 0.3, N, 0.6, N, 0.3, N, 0.8, 0.3], shakeFrom: 0.45, drum: [1, N, N, N, N, N, N, 0.5, N, N, 0.8, N, N, N, N, N], drumFrom: 0.62, drumGain: 0.5 },
  chase: { bpm: 116, prog: ['Dm', 'BbM', 'F', 'C'], strings: 0.3, pluck: WAVE, pluckGain: 0.26, bass: [1, N, 0.7, N, 1, N, 0.7, N, 1, N, 0.7, N, 1, N, 0.7, 0.6], bassGain: 0.5, shake: [0.5, 0.2, 0.8, 0.2, 0.5, 0.2, 0.8, 0.2, 0.5, 0.2, 0.8, 0.2, 0.5, 0.2, 0.9, 0.5], drum: [1, N, N, 0.4, N, N, 0.8, N, 1, N, N, 0.5, N, 0.6, 0.8, N], drumGain: 0.7 },
  fight: { bpm: 122, prog: ['Dm', 'Dm', 'Gm', 'A'], strings: 0.24, stab: [1, N, N, 0.6, N, N, 1, N, N, N, 0.7, N, 1, N, N, N], pluck: OST, pluckGain: 0.2, bass: [1, 0.5, N, 0.8, 1, 0.5, N, 0.8, 1, 0.5, N, 0.8, 1, 0.5, 0.8, 0.8], bassGain: 0.5, drum: [1, N, 0.5, N, 0.9, N, 0.4, 0.6, 1, N, 0.5, N, 0.9, 0.5, 0.7, 0.9], drumGain: 0.8, rim: [N, N, N, N, 1, N, N, N, N, N, N, N, 1, N, N, 0.5], shake: [0.5, 0.3, 0.8, 0.3, 0.5, 0.3, 0.8, 0.3, 0.5, 0.3, 0.8, 0.3, 0.5, 0.3, 0.8, 0.3] },
  fly: { bpm: 88, prog: ['Dm9', 'F', 'BbM', 'Cs', 'Dm9', 'F', 'Gm', 'As'], strings: 0.26, pluck: WAVE, pluckGain: 0.13, tune: MINOR, tuneGain: 0.3, rest: 2, bass: [1, N, N, N, N, N, N, N, 0.6, N, N, N, N, N, N, N], bassGain: 0.34, shake: [0.2, N, 0.4, N, 0.2, N, 0.5, N, 0.2, N, 0.4, N, 0.2, N, 0.5, N], shakeFrom: 0.4, drum: [1, N, N, N, N, N, N, N, N, N, 0.6, N, N, N, N, N], drumFrom: 0.6, drumGain: 0.4 },
  glide: { bpm: 60, prog: ['Dm9', 'BbM', 'Gm', 'As'], strings: 0.2, tune: MINOR, tuneGain: 0.34, rest: 1 },
  lanterns: { bpm: 72, prog: ['D', 'Bm', 'G', 'A', 'D', 'Bm', 'Gadd', 'A'], strings: 0.36, stringsFrom: 0.12, tune: MAJOR, tuneGain: 0.55, pluck: WAVE, pluckGain: 0.2, pluckFrom: 0.42, bass: [1, N, N, N, N, N, N, N, 0.7, N, N, N, 0.5, N, N, N], bassGain: 0.4, bassFrom: 0.5, drum: [1, N, N, N, N, N, N, 0.4, 0.7, N, N, N, N, N, 0.5, N], drumFrom: 0.72, drumGain: 0.5 },
  home: { bpm: 76, prog: ['D', 'Bm', 'G', 'A', 'D', 'Bm', 'Gadd', 'D'], strings: 0.3, tune: MAJOR, tuneGain: 0.5, pluck: CALM, pluckGain: 0.16, bass: [1, N, N, N, N, N, N, N, N, N, N, N, N, N, N, N], bassGain: 0.32 },
};

export class Score {
  constructor(ctx, out, echo) {
    this.ctx = ctx;
    const g = (this.out = ctx.createGain());
    g.connect(out);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.34;
    g.connect(this.wet).connect(echo);
    this.now = this.next = 'none';
    this.level = this.want = 0.5;
    this.duck = this.dip = 1;
    this.bar = 0;
    this.step = 0;
    this.at = 0;
    this.live = [];
  }
  load(buf) {
    this.buf = buf;
  }
  /** Changes piece at the next bar. intensity 0..1 brings in more of the band. */
  cue(name, intensity = 0.5) {
    this.want = intensity;
    if (this.next !== name && this.now !== name) {
      this.next = name;
      // From silence, or going quiet, there is nothing to wait for.
      if (this.now === 'none' || name === 'none') this.switch();
    } else if (this.now === name) this.next = name;
  }
  switch() {
    const t = this.ctx.currentTime;
    for (const v of this.live) if (v.end > t) {
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setTargetAtTime(0, t, this.next === 'none' ? 0.5 : 0.35);
      v.s.stop(t + 2.4);
    }
    this.live = [];
    this.now = this.next;
    this.bar = this.step = 0;
    this.at = Math.max(t + 0.06, this.next === 'none' ? 0 : this.at);
  }
  note(name, midi, at, gain, { len = 0, attack = 0.004, root = 57, tail = 0.15, pan = 0, cut = 0 } = {}) {
    if (gain < 0.004 || !this.buf) return;
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain();
    s.buffer = this.buf[name];
    s.playbackRate.value = midi === N ? 1 : 2 ** ((midi - root) / 12);
    s.loop = name === 'strings';
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + attack);
    let end = at + 5;
    if (len) {
      g.gain.setTargetAtTime(0, at + len, tail);
      end = at + len + tail * 6;
    }
    let n = s;
    if (cut) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cut;
      n = n.connect(f);
    }
    n = n.connect(g);
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = pan;
      n = n.connect(p);
    }
    n.connect(this.out);
    s.start(at, s.loop ? Math.random() * 3 : 0);
    if (len) s.stop(end);
    s.onended = () => n.disconnect();
    this.live.push({ s, g, end });
  }
  update(dt) {
    if (!this.buf) return;
    this.level = damp(this.level, this.want, 1.2, dt);
    this.dip = damp(this.dip, this.duck, 4, dt);
    this.out.gain.setTargetAtTime(this.dip, this.ctx.currentTime, 0.08);
    const t = this.ctx.currentTime;
    if (this.live.length > 90) this.live = this.live.filter((v) => v.end > t);
    if (this.at < t) this.at = t + 0.05; // after a pause
    while (this.at < t + 0.24) {
      if (this.step === 0 && this.next !== this.now) this.switch();
      this.play(CUES[this.now], this.at);
      this.at += 60 / CUES[this.now].bpm / 4;
      if (++this.step === 16) {
        this.step = 0;
        this.bar++;
      }
    }
  }
  play(q, at) {
    if (this.now === 'none') return;
    const s = this.step, k = this.level, chord = CH[q.prog[this.bar % q.prog.length]], beat = 60 / q.bpm, swing = (Math.random() - 0.5) * 0.008;
    const on = (from) => (from === undefined ? 1 : smooth(from - 0.08, from + 0.08, k));
    if (s === 0 && q.strings) {
      const g = q.strings * on(q.stringsFrom) * (0.7 + 0.5 * k);
      chord.slice(1).forEach((n, i) => this.note('strings', n, at, g * [0.5, 0.42, 0.36, 0.3][i], { len: beat * 4 - 0.1, attack: 0.55, tail: 0.5, pan: [-0.5, 0.35, -0.2, 0.55][i], cut: 900 + k * 1500 }));
      this.note('strings', chord[0] - (chord[0] > 47 ? 12 : 0), at, g * 0.55, { len: beat * 4 - 0.1, attack: 0.3, tail: 0.5, cut: 420 });
    }
    if (q.stab?.[s]) for (const n of [chord[2], chord[3]]) this.note('strings', n - 12, at, q.stab[s] * 0.3 * (0.6 + 0.6 * k), { len: 0.09, attack: 0.012, tail: 0.05, cut: 2200 });
    if (q.pluck?.[s]) this.note('pluck', chord[q.pluck[s]] + (this.bar % 4 === 3 && s > 11 ? 12 : 0), at + swing, q.pluckGain * on(q.pluckFrom) * (s % 4 ? 0.72 : 1) * (0.65 + 0.6 * k), { pan: s % 8 < 4 ? -0.35 : 0.35, cut: 1500 + 3000 * k });
    if (q.bass?.[s]) this.note('bass', chord[0] - (chord[0] > 45 ? 12 : 0), at, q.bassGain * q.bass[s] * on(q.bassFrom), { root: 33, len: 0.24, tail: 0.18 });
    if (q.drum?.[s]) this.note('drum', N, at, q.drumGain * q.drum[s] * on(q.drumFrom) * (0.8 + 0.3 * k), { pan: s % 8 ? 0.18 : 0 });
    if (q.rim?.[s]) this.note('rim', N, at, 0.22 * q.rim[s] * smooth(0.4, 0.7, k), { pan: -0.2 });
    if (q.shake?.[s]) this.note('shake', N, at + swing, 0.11 * q.shake[s] * on(q.shakeFrom), { pan: 0.4 });
    if (q.tune) {
      const n = q.tune.length, pass = Math.floor(this.bar / n), b = q.tune[this.bar % n];
      if (q.rest && pass % (q.rest + 1) !== 0) {
        // Between verses, just the odd held note
        if (s === 0 && this.bar % 2 === 0) this.note('piano', chord[4] + 12, at, q.tuneGain * 0.35, { pan: 0.2 });
        return;
      }
      for (const [bt, note, len] of b) if (Math.round(bt * 4) === s) {
        this.note('piano', note, at + swing, q.tuneGain * (bt ? 0.8 : 1), { len: len * beat + 0.5, tail: 0.5, pan: 0.12 });
        if (!bt) this.note('piano', chord[0], at, q.tuneGain * 0.5, { pan: -0.2 });
      }
      if (s === 8) this.note('piano', chord[1], at, q.tuneGain * 0.26, { pan: -0.15 });
    }
  }
}
export { clamp, CUES };
