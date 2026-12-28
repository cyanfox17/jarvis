// Decides how sharp the picture is drawn. Sharpness is only ever given up when that really buys
// speed: many phones hold a page to 30 frames a second whatever it draws, and a game that goes on
// giving up pixels to get past that ends in a blur, for nothing.
import { clamp } from '../core/math.js';

const SIXTY = 19.5, THIRTY = 35.5; // milliseconds a frame may take and still count as keeping pace

export class Pace {
  constructor(best = 1, ease = 0.75, least = 0.5) {
    this.range(best, ease, least);
  }
  /** `best`: the sharpest picture. `ease`: as low as it goes for 60 frames a second. `least`: for 30. */
  range(best, ease, least) {
    this.best = best;
    this.ease = Math.min(ease, best);
    this.least = Math.min(least, best);
    this.now = best;
    this.wall = 0; // a frame time that fewer pixels do not improve
    this.bad = 0; // the lowest sharpness known to be too slow
    this.wait = 2; // how long a calm spell has to be before it tries for more
    this.keen = true; // still finding its feet: big steps
    this.stuck = 0; // spells in a row that were slow with nothing left to give up here
    this.trial = null;
    this.rest();
  }
  /** Forget the last few frames: after a pause, or while something loads. */
  rest() {
    this.times = [];
    this.sum = this.calm = this.long = 0;
    this.skip = 8;
  }
  /** One frame took `ms`. True when `now` has changed. */
  add(ms) {
    if (ms > 250 && ++this.long < 4) return false; // a hiccup, or somebody looked away
    if (ms <= 250) this.long = 0;
    if (this.skip > 0 && ms <= 250) return this.skip--, false;
    this.times.push(ms);
    this.sum += ms;
    if (this.times.length < 40 && this.sum < 2400) return false;
    const a = this.times.sort((x, y) => x - y), n = Math.max(1, Math.floor(a.length * 0.9)), was = this.now;
    let t = 0;
    for (let i = 0; i < n; i++) t += a[i] / n; // leave out the odd stumble
    this.times = [];
    this.sum = 0;
    this.judge(t);
    if (this.now === was) return false;
    this.skip = 6;
    return true;
  }
  judge(t) {
    const goal = this.now > this.ease * 1.01 ? SIXTY : THIRTY, tried = this.trial;
    this.trial = null;
    if (tried?.up) {
      if (t > Math.max(goal, this.wall * 1.08) && t > tried.t * 1.08) {
        // Too much: back to what worked, and longer before the next try
        this.bad = this.now;
        this.now = tried.from;
        this.keen = false;
        this.calm = 0;
        this.wait = Math.min(60, this.wait * 2 + 2);
        return;
      }
    } else if (tried) {
      if (t > tried.t * 0.9) {
        // Fewer pixels and no faster. Something else sets the pace, so have the picture back.
        this.now = tried.from;
        this.wall = Math.min(t, tried.t);
        this.bad = 0;
        return;
      }
      this.proven = true;
    }
    if (this.wall && t < this.wall * 0.92) this.wall = t > SIXTY ? t : 0; // it has let up
    const low = t > THIRTY ? this.least : this.ease;
    this.stuck = t > 40 && !this.wall && this.now <= this.least * 1.01 ? this.stuck + 1 : 0;
    if (t > Math.max(goal, this.wall * 1.25)) {
      this.calm = 0;
      if (this.now <= low * 1.01) return;
      this.trial = { from: this.now, t };
      this.bad = this.now;
      // The first cut is a big one, to find out for certain whether cutting helps at all
      this.now = Math.max(low, this.now * (this.proven ? clamp(Math.sqrt(goal / t) * 0.97, 0.7, 0.93) : 0.62));
      return;
    }
    // Room to spare: feel upwards
    const roomy = t < 17.6 || (this.now < this.ease && t < 28) || (this.wall && t < this.wall * 1.08);
    if (this.now >= this.best || !roomy) return;
    if (++this.calm < (this.keen ? 1 : this.wait)) return;
    if (this.bad && this.bad - this.now < this.bad * 0.07) {
      if (this.calm < 45) return; // right under what was too slow: leave it a good while
      this.bad = 0;
    }
    this.trial = { from: this.now, t, up: true };
    this.calm = 0;
    this.now = Math.min(this.best, this.bad ? (this.now + this.bad) / 2 : this.now * 1.2);
  }
}
