// Does the picture stay as sharp as each kind of device can manage? Run: node tests/pace.test.mjs
import { Pace } from '../js/gfx/pace.js';

let failed = 0;
const check = (n, ok, i) => {
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + n + '  ' + i);
};
/** A made-up device: `cpu` ms of work whatever the size, `gpu` ms at full sharpness, frames shown every `beat` ms at best. */
function run({ best = 2, ease = 1.2, least = 0.8, cpu = 4, gpu = 6, beat = 16.67, secs = 60, change = () => ({}), hitch = 0 }) {
  const p = new Pace(best, ease, least), log = { moves: 0, low: best, lowFor: 0, slow: 0, at: [] };
  for (let t = 0, n = 0; t < secs * 1000; n++) {
    const d = { cpu, gpu, beat, ...change(t / 1000) }, e = p.now, work = Math.max(d.cpu, d.gpu * (e / best) ** 2) + Math.min(d.cpu, 2);
    // A frame waits for the next beat; a few per cent of jitter, as in life
    const beats = Math.max(1, Math.ceil((work * (1 + 0.04 * Math.sin(n * 1.7))) / d.beat - 0.02));
    const ms = hitch && n % 90 === 0 ? hitch : beats * d.beat;
    t += ms;
    if (p.add(ms)) log.moves++;
    if (p.now < best * 0.99) log.lowFor += ms / 1000;
    log.low = Math.min(log.low, p.now);
    if (t > (secs - 15) * 1000) (log.sum = (log.sum || 0) + ms), (log.n = (log.n || 0) + 1);
    if (!log.at[Math.floor(t / 1000)]) log.at[Math.floor(t / 1000)] = +p.now.toFixed(2);
  }
  log.end = p.now;
  log.ms = log.sum / log.n;
  log.stuck = p.stuck;
  return log;
}
const say = (r) => `sharpness ${r.end.toFixed(2)}, ${r.ms.toFixed(0)} ms a frame, ${r.moves} changes, below best for ${r.lowFor.toFixed(1)} s`;
{
  const r = run({});
  check('a quick phone keeps the best picture', r.end === 2 && r.moves === 0, say(r));
}
{
  const r = run({ beat: 33.33 });
  check('a phone held to 30 frames a second keeps the best picture', r.end === 2 && r.lowFor < 3 && r.moves <= 2, say(r));
}
{
  const r = run({ beat: 33.33, secs: 600 });
  check('and does not try again and again', r.moves <= 2 && r.lowFor < 3, say(r));
}
{
  const r = run({ cpu: 26, gpu: 8 });
  check('a busy processor does not cost any sharpness', r.end === 2 && r.lowFor < 4, say(r));
}
{
  const r = run({ gpu: 24 });
  check('a slower graphics chip gives up some, to reach 60', r.end >= 1.2 && r.end < 1.75 && r.ms < 18, say(r));
}
{
  const r = run({ gpu: 24, secs: 180 });
  check('and then settles', r.moves < 22, say(r));
}
{
  const r = run({ gpu: 90 });
  check('a slow one goes lower, for 30 a second', r.end >= 0.8 && r.end <= 1.25 && r.ms < 36, say(r));
}
{
  const r = run({ gpu: 400, secs: 40 });
  check('one that cannot keep up says so', Math.abs(r.end - 0.8) < 0.01 && r.stuck > 2, `${say(r)}, stuck ${r.stuck}`);
}
{
  const r = run({ cpu: 60, gpu: 8, secs: 40 });
  check('one whose processor cannot is not made to look worse for it', r.end === 2 && r.stuck === 0, `${say(r)}, stuck ${r.stuck}`);
}
{
  const r = run({ hitch: 140 });
  check('hiccups are not slowness', r.end === 2 && r.moves === 0, say(r));
}
{
  // Warm after a minute, cool again after two
  const r = run({ gpu: 9, secs: 240, change: (t) => (t > 60 && t < 120 ? { gpu: 30 } : {}) });
  check('a phone that heats up gets relief within seconds', r.at[66] < 1.7, `sharpness at 59 s ${r.at[59]}, at 66 s ${r.at[66]}, at 110 s ${r.at[110]}`);
  check('and has its picture back once it cools', r.at[200] > 1.8, `at 125 s ${r.at[125]}, at 160 s ${r.at[160]}, at 200 s ${r.at[200]}`);
}
{
  // Low Power Mode switched off after 40 s
  const r = run({ gpu: 9, secs: 80, change: (t) => (t < 40 ? { beat: 33.33 } : {}) });
  check('switching Low Power Mode off changes nothing but the smoothness', r.end === 2 && r.ms < 18, say(r));
}
{
  const r = run({ beat: 8.33, cpu: 3, gpu: 7 });
  check('a 120 Hz screen is left alone', r.end === 2 && r.moves === 0, say(r));
}
{
  const p = new Pace(1, 0.75, 0.5);
  let n = 0;
  for (; n < 60 && p.now === 1; n++) p.add(900);
  check('a crawl is not mistaken for a hiccup', n < 12, `acts after ${n} frames of 900 ms`);
}
process.exit(failed ? 1 : 0);
