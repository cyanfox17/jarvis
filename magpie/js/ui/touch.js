// Thumbs. Left thumb anywhere on the left steers, dragging elsewhere looks around, and the
// buttons under the right thumb change with what you are doing.
import { clamp } from '../core/math.js';

const SETS = {
  foot: [['hook', 'Hook', 'big'], ['jump', 'Jump'], ['reel', 'Reel'], ['act', 'Hit']],
  air: [['hook', 'Hook', 'big'], ['jump', 'Wings'], ['act', 'Chute']],
  line: [['hook', 'Let go', 'big'], ['jump', 'Leap'], ['reel', 'Reel'], ['pay', 'Let out']],
  fly: [['camera', 'View'], ['flaps', 'Flaps'], ['gear', 'Wheels'], ['brake', 'Brake'], ['flare', 'Flare'], ['drop', 'Drop'], ['act', 'Leave']],
};

export class Touch {
  constructor(root, input, onPause) {
    this.root = root;
    this.input = input;
    this.t = input.touch;
    this.set = '';
    const el = (cls, parent = root) => parent.appendChild(Object.assign(document.createElement('div'), { className: cls }));
    this.zone = el('t-zone');
    this.base = el('t-base');
    this.knob = el('t-knob', this.base);
    this.pad = el('t-pad');
    this.lever = el('t-lever');
    this.handle = el('t-handle', this.lever);
    this.lever.setAttribute('aria-label', 'Power');
    const pause = root.appendChild(Object.assign(document.createElement('button'), { className: 't-pause', textContent: 'Pause' }));
    pause.addEventListener('click', onPause);
    this.steer();
    this.power();
  }
  steer() {
    const z = this.zone, t = this.t, R = 58;
    let id = null, ox = 0, oy = 0, look = null, lx = 0, ly = 0;
    const set = (x, y) => {
      const d = Math.hypot(x, y), k = d > R ? R / d : 1;
      this.knob.style.transform = `translate(${x * k}px, ${y * k}px)`;
      const n = (v) => (Math.abs(v) < 0.1 ? 0 : clamp(v, -1, 1));
      t.x = n((x * k) / R);
      t.y = n((-y * k) / R);
    };
    z.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      this.input.setDevice('touch');
      t.on = true;
      z.setPointerCapture(e.pointerId);
      if (e.clientX < innerWidth * 0.46 && id === null) {
        id = e.pointerId;
        ox = clamp(e.clientX, 78, innerWidth);
        oy = clamp(e.clientY, 60, innerHeight - 78);
        this.base.style.left = ox + 'px';
        this.base.style.top = oy + 'px';
        this.base.classList.add('on');
        set(e.clientX - ox, e.clientY - oy);
      } else if (look === null) {
        look = e.pointerId;
        lx = e.clientX;
        ly = e.clientY;
      }
      e.preventDefault();
    });
    z.addEventListener('pointermove', (e) => {
      if (e.pointerId === id) set(e.clientX - ox, e.clientY - oy);
      else if (e.pointerId === look) {
        this.look(e.clientX - lx, e.clientY - ly);
        lx = e.clientX;
        ly = e.clientY;
      }
    });
    const up = (e) => {
      if (e.pointerId === id) {
        id = null;
        t.x = t.y = 0;
        this.base.classList.remove('on');
      }
      if (e.pointerId === look) look = null;
    };
    z.addEventListener('pointerup', up);
    z.addEventListener('pointercancel', up);
  }
  look(dx, dy) {
    const k = (2.6 / Math.min(innerWidth, innerHeight * 1.4)) * this.input.sens;
    this.input.look.x += dx * k;
    this.input.look.y += dy * k;
  }
  power() {
    const l = this.lever;
    const set = (e) => {
      const r = l.getBoundingClientRect();
      this.want = clamp(1 - (e.clientY - r.top - 22) / (r.height - 44));
    };
    l.addEventListener('pointerdown', (e) => {
      this.input.setDevice('touch');
      this.t.on = true;
      l.setPointerCapture(e.pointerId);
      this.drag = true;
      set(e);
      e.preventDefault();
    });
    l.addEventListener('pointermove', (e) => this.drag && set(e));
    const up = () => (this.drag = false);
    l.addEventListener('pointerup', up);
    l.addEventListener('pointercancel', up);
  }
  button([name, text, big]) {
    const b = document.createElement('button'), t = this.t;
    b.className = 't-btn' + (big ? ' big' : '');
    b.textContent = text;
    b.dataset.name = name;
    let x = 0, y = 0;
    b.addEventListener('pointerdown', (e) => {
      this.input.setDevice('touch');
      t.on = true;
      b.setPointerCapture(e.pointerId);
      t.held[name] = this.input.pressed[name] = true;
      if (name === 'brake') this.input.pressed.jump = true;
      b.classList.add('down');
      x = e.clientX;
      y = e.clientY;
      e.preventDefault();
    });
    // Aim while holding the button down
    b.addEventListener('pointermove', (e) => {
      if (!t.held[name]) return;
      this.look(e.clientX - x, e.clientY - y);
      x = e.clientX;
      y = e.clientY;
    });
    const up = () => {
      t.held[name] = false;
      b.classList.remove('down');
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  }
  update(G, on) {
    const live = on && this.input.device === 'touch';
    if (this.on !== live) this.root.classList.toggle('on', (this.on = live));
    if (!live) return;
    const p = G.player, s = p.state, set = s === 'seat' ? 'fly' : s === 'line' ? 'line' : (s === 'air' && !p.base && p.height > 9) || s === 'glide' || s === 'chute' ? 'air' : 'foot';
    if (set !== this.set) {
      this.set = set;
      this.t.held = {};
      this.root.dataset.set = set;
      this.pad.replaceChildren(...SETS[set].map((d) => this.button(d)));
    }
    if (set === 'fly') {
      const f = p.base.flight, need = { gear: !f.spec.fixedGear && !f.onGround, brake: f.onGround, flare: G.flareStock > 0, drop: G.dropping, act: G.canLeave && !(f.onGround && f.speed > 3), flaps: true, camera: true };
      for (const b of this.pad.children) b.hidden = !need[b.dataset.name];
      // The lever leads, the engines follow
      if (this.want === undefined || !this.drag) this.want = f.throttle;
      const d = this.want - f.throttle;
      this.t.held.thrUp = this.drag && d > 0.03;
      this.t.held.thrDn = this.drag && d < -0.03;
      this.handle.style.bottom = `calc(22px + (100% - 44px) * ${clamp(this.drag ? this.want : f.throttle).toFixed(3)})`;
      this.lever.hidden = !f.engineOk.some(Boolean);
    } else {
      this.lever.hidden = true;
      this.want = undefined;
      const act = this.pad.querySelector('[data-name=act]'), pr = G.promptNow;
      if (act && set === 'foot') act.textContent = pr?.action === 'act' ? 'Open' : 'Hit';
      if (act && set === 'air') act.textContent = s === 'chute' ? 'Cut' : 'Chute';
      const j = this.pad.querySelector('[data-name=jump]');
      if (j && set === 'air') j.textContent = s === 'glide' ? 'Fold' : s === 'chute' ? 'Cut' : 'Wings';
    }
  }
}
