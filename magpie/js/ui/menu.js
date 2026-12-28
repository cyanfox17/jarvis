// The board: flight strips for each job, the briefing, free flight, settings, pause, results.
import { PLACES } from '../game/missions.js';
import { GUIDE, label } from './keys.js';

/** Tiny element builder: el('p', { class: 'x', onclick }, 'text', child, ...) */
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
};
export const PHASE = {
  yard: 'the cranes', boom: 'the ore loader', roof: 'the roof', fly: 'the flight', land: 'the landing', bridge: 'the bridge', pass: 'the Heron’s pass', bay: 'the hold', shrikes: 'the drones', drop: 'the airdrop', jump: 'the jump', dray: 'Dray', glide: 'the glide', final: 'the lanterns',
};
const CRAFT = [['pelican', 'Pelican'], ['heron', 'Heron'], ['gannet', 'Gannet']];
const TIMES = [['dawn', 'Dawn'], ['day', 'Midday'], ['dusk', 'Dusk'], ['night', 'Night']];
const STARTS = [['runway', 'On the runway'], ['air', 'In the air'], ['foot', 'On foot']];
export const clock = (s) => `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, '0')} s`;
const stars = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);

export class Menu {
  /** on: { fly(id, at), free(options), resume(), restart(), board(), set(key, value), press() } */
  constructor(root, { missions, state, input, on }) {
    Object.assign(this, { root, missions, state, input, on });
    this.name = 'boot';
    root.addEventListener('click', (e) => e.target.closest('button, label') && on.press());
    root.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (d && !e.target.matches('input')) {
        e.preventDefault();
        this.step(d);
      }
    });
    this.padWas = {};
    addEventListener('resize', () => this.fit());
    document.fonts?.ready?.then?.(() => this.fit());
  }
  /** Is the page longer than the window? Then its buttons stay at the bottom edge. */
  fit() {
    this.root.classList.toggle('long', this.root.scrollHeight > this.root.clientHeight + 1);
  }
  get open() {
    return this.name !== '';
  }
  show(name, ...args) {
    this.args = args;
    this.name = name;
    const s = this[name](...args);
    this.root.classList.toggle('full', ['settings', 'controls'].includes(name));
    this.root.replaceChildren(s);
    this.root.classList.remove('long');
    this.fit();
    this.root.scrollTop = 0;
    const first = s.querySelector('[data-first]') || s.querySelector('button');
    if (this.input.device !== 'touch') first?.focus({ preventScroll: true, focusVisible: this.input.device === 'pad' });
  }
  hide() {
    this.name = '';
    this.root.replaceChildren();
  }
  back() {
    ({ brief: () => this.show('board'), free: () => this.show('board'), settings: () => this.show(...this.from), controls: () => this.show(...this.from), pause: () => this.on.resume() })[this.name]?.();
  }
  step(d) {
    const all = [...this.root.querySelectorAll('button, input')].filter((e) => !e.hidden && !e.disabled), i = all.indexOf(document.activeElement);
    all[(i + d + all.length) % all.length]?.focus();
  }
  /** Menus by gamepad: up, down, A, B. */
  poll() {
    let g = null;
    try {
      g = [...(navigator.getGamepads?.() || [])].find((p) => p?.connected);
    } catch {
      return;
    }
    if (!g) return;
    const b = (i) => !!g.buttons[i]?.pressed, now = { up: b(12) || g.axes[1] < -0.6, down: b(13) || g.axes[1] > 0.6, ok: b(0), no: b(1) }, was = this.padWas;
    this.padWas = now;
    if (Object.values(now).some(Boolean)) this.input.setDevice('pad');
    if (now.up && !was.up) this.step(-1);
    if (now.down && !was.down) this.step(1);
    if (now.ok && !was.ok) document.activeElement?.click?.();
    if (now.no && !was.no) this.back();
  }

  // ---------------------------------------------------------------- pieces
  strip(m, { button = true, pen = '' } = {}) {
    const kids = [
      el('span', {}, el('b', {}, m.craft), m.stamp || 'Relief flight'),
      el('span', {}, el('b', {}, m.name), m.from === 'Unknown' ? `To ${m.to}` : `${m.from} to ${m.to}`),
      el('span', { class: 'when' }, m.time.replace(':', '')),
      el('span', { class: 'cargo' }, m.cargo),
      pen && el('span', { class: 'pen' }, pen),
    ];
    const cls = pen ? 'strip signed' : 'strip';
    return button ? el('button', { class: cls, onclick: () => this.show('brief', m) }, ...kids) : el('div', { class: cls }, ...kids);
  }
  penFor(m) {
    const p = this.state.progress[m.id];
    if (p?.done) return el('span', {}, 'home ', el('span', { class: 'stars', 'aria-label': `${p.stars} of 3 stars` }, '★'.repeat(p.stars)));
    if (p?.at) return `lost at ${PHASE[p.at] || p.at}`;
    return '';
  }

  // ---------------------------------------------------------------- screens
  board() {
    const next = this.missions.find((m) => !this.state.progress[m.id]?.done);
    const list = el('ul', { class: 'bay' }, ...this.missions.map((m) => {
      const s = this.strip(m, { pen: this.penFor(m) });
      if (m === next) s.dataset.first = '';
      return el('li', {}, s);
    }), el('li', {}, el('button', { class: 'strip', onclick: () => this.show('free') }, el('span', {}, el('b', {}, 'Any'), 'Your choice'), el('span', {}, el('b', {}, 'Free flight'), 'Fly, swing or steal'), el('span', { class: 'when' }, 'Open'), el('span', { class: 'cargo' }, 'Nothing on board'))));
    return el('section', { class: 'screen board' }, el('h1', {}, 'Magpie'), el('p', { class: 'lead' }, 'Somebody is stealing the islands’ relief planes. You steal them back.'), list, this.links());
  }
  links() {
    const go = (name) => () => {
      this.from = [this.name, ...(this.args || [])];
      this.show(name);
    };
    return el('div', { class: 'links' }, el('button', { class: 'link', onclick: go('controls') }, 'Controls'), el('button', { class: 'link', onclick: go('settings') }, 'Settings'));
  }
  brief(m) {
    const p = this.state.progress[m.id], at = p?.at && p.at !== m.order[0] ? p.at : null;
    return el('section', { class: 'screen' },
      el('h2', {}, m.name),
      el('p', { class: 'lead' }, m.brief),
      el('div', { class: 'one' }, this.strip(m, { button: false, pen: this.penFor(m) })),
      el('div', { class: 'row' },
        at && el('button', { class: 'btn go', 'data-first': true, onclick: () => this.on.fly(m.id, at) }, `Carry on from ${PHASE[at]}`),
        el('button', { class: at ? 'btn' : 'btn go', 'data-first': !at, onclick: () => this.on.fly(m.id, null) }, at ? 'From the start' : 'Go'),
        el('button', { class: 'btn', onclick: () => this.back() }, 'Back to the board')));
  }
  picker(name, title, list, value, onpick) {
    return el('fieldset', {}, el('legend', {}, title), el('div', { class: 'pick' }, ...list.map(([v, t]) => el('label', {}, el('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => onpick(v) }), el('span', {}, t)))));
  }
  free() {
    const o = this.state.free;
    return el('section', { class: 'screen free' },
      el('h2', {}, 'Free flight'),
      el('p', { class: 'lead' }, 'Three stolen aircraft are out there on their rounds. Take one back, or just fly.'),
      this.picker('craft', 'Aircraft', CRAFT, o.craft, (v) => (o.craft = v)),
      this.picker('place', 'Island', Object.entries(PLACES).map(([k, p]) => [k, p.name]), o.place, (v) => (o.place = v)),
      this.picker('start', 'Start', STARTS, o.start, (v) => (o.start = v)),
      this.picker('mood', 'Time of day', TIMES, o.mood, (v) => (o.mood = v)),
      el('div', { class: 'row' }, el('button', { class: 'btn go', 'data-first': true, onclick: () => this.on.free(o) }, 'Go'), el('button', { class: 'btn', onclick: () => this.back() }, 'Back to the board')));
  }
  settings() {
    const s = this.state.settings, set = (k) => (e) => this.on.set(k, e.target.type === 'checkbox' ? e.target.checked : +e.target.value);
    const row = (id, text, input, flat) => el('div', { class: 'set' + (flat ? ' flat' : '') }, el('label', { for: id }, text), Object.assign(input, { id }));
    const range = (k, min, max, step) => el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(s[k]), oninput: set(k) });
    const tick = (k) => el('input', { type: 'checkbox', checked: !!s[k], onchange: set(k) });
    return el('section', { class: 'screen sets' },
      el('h2', {}, 'Settings'),
      this.picker('picture', 'Picture', [['auto', 'Automatic'], ['low', 'Fast'], ['medium', 'Balanced'], ['high', 'Best']], s.picture, (v) => this.on.set('picture', v)),
      el('div', { class: 'all' },
        row('s-vol', 'Sound', range('volume', 0, 1, 0.05)),
        row('s-mus', 'Music', range('music', 0, 1, 0.05)),
        row('s-look', 'Look speed', range('sens', 0.3, 2.5, 0.1)),
        row('s-inv', 'Invert look', tick('invert'), true),
        row('s-fly', 'Up means nose up', tick('invertFly'), true),
        row('s-calm', 'Steady camera', tick('calm'), true)),
      el('div', { class: 'row' }, el('button', { class: 'btn go', 'data-first': true, onclick: () => this.back() }, 'Done'), document.fullscreenEnabled && el('button', { class: 'btn', onclick: () => this.on.full() }, 'Full screen')));
  }
  controls() {
    const d = this.input.device;
    return el('section', { class: 'screen wide' }, el('h2', {}, 'Controls'),
      el('div', { class: 'guide' }, ...GUIDE.map(([t, rows]) => el('div', {}, el('h3', {}, t), el('dl', {}, ...rows.map(([text, acts, thumbs]) => el('div', {}, el('dt', {}, text), el('dd', {}, ...((d === 'touch' && thumbs) || acts.flatMap((a) => label(d, a))).map((k) => el('kbd', {}, k))))))))),
      el('div', { class: 'row' }, el('button', { class: 'btn go', onclick: () => this.back() }, 'Done')));
  }
  pause(m) {
    return el('section', { class: 'screen' }, el('h2', {}, 'Paused'),
      el('div', { class: 'stack' },
        el('button', { class: 'btn go', 'data-first': true, onclick: () => this.on.resume() }, 'Carry on'),
        el('button', { class: 'btn', onclick: () => this.on.restart() }, m.id === 'roam' ? 'Start again' : 'Restart from the checkpoint'),
        el('button', { class: 'btn', onclick: () => this.on.board() }, 'Back to the board')),
      this.links());
  }
  result(m, r) {
    const next = this.missions[this.missions.indexOf(m) + 1], t = r.tally, L = r.landing, facts = [];
    if (L) facts.push(['Landing', `${L.word}: ${L.sink.toFixed(1)} m/s, ${Math.abs(L.side).toFixed(0)} m off the centre line`]);
    if (r.drops) facts.push(['Airdrop', `${r.drops} of 3 on dry ground`]);
    facts.push(['Time', clock(t.time)]);
    if (t.hooks) facts.push(['Hooks set', String(t.hooks)]);
    if (t.beaten) facts.push(['Crew sent home by parachute', String(t.beaten)]);
    facts.push(['Second tries', t.retries ? String(t.retries) : 'None needed']);
    return el('section', { class: 'screen result' }, el('h2', {}, r.title),
      el('div', { class: 'said' }, ...r.lines.map((l) => el('p', {}, l + '.'))),
      this.strip(m, { button: false, pen: el('span', {}, `home, ${r.stars === 3 ? 'perfect' : r.stars === 2 ? 'nicely done' : 'in one piece'} `, el('span', { class: 'stars', 'aria-label': `${r.stars} of 3 stars` }, stars(r.stars))) }),
      el('dl', { class: 'facts' }, ...facts.flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])),
      r.last && el('p', { class: 'said' }, 'All three aircraft are home. Free flight has them on the ramp, with their own names on.'),
      el('div', { class: 'row' },
        next ? el('button', { class: 'btn go', 'data-first': true, onclick: () => this.show('brief', next) }, `Next: ${next.name}`) : el('button', { class: 'btn go', 'data-first': true, onclick: () => this.show('free') }, 'Free flight'),
        el('button', { class: 'btn', onclick: () => this.on.fly(m.id, null) }, 'Fly it again'),
        el('button', { class: 'btn', onclick: () => this.on.board() }, 'Back to the board')));
  }
}
