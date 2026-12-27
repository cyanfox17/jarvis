// The left-hand seat: window posts, glareshield, a moving yoke and throttles, and a panel of
// working instruments painted on a canvas about twenty times a second.
import { THREE, V3, DEG, clamp, lerp, headingOf } from '../core/math.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';

const CW = 1024, CH = 288; // the panel texture; all dials are metric
const HALF = { pelican: 0.8, heron: 1.16, gannet: 1.22 };

export class Cockpit {
  constructor(craft) {
    this.craft = craft;
    const { eye } = craft.model, W = (this.W = HALF[craft.kind]), ex = eye.x, n = craft.flight.spec.engines.length;
    const g = (this.group = new THREE.Group());
    g.position.set(0, eye.y, eye.z);
    const mat = surfaceMaterial({ side: THREE.DoubleSide }), b = new Build();
    const trim = 0x2b2f30, shell = 0x59625f, soft = 0x141516;

    // Glareshield: padded lip over the panel
    const lip = (z, y) => Array.from({ length: 13 }, (_, i) => {
      const x = lerp(-W, W, i / 12);
      return [x, y - Math.pow(Math.abs(x) / W, 4) * 0.04, z];
    });
    const strip = (A, B, ny, nz) => {
      for (let i = 0; i < A.length - 1; i++) b.quad(A[i], A[i + 1], B[i + 1], B[i], [0, ny, nz]);
    };
    b.use(soft, S.cloth);
    strip(lip(-0.72, -0.262), lip(-0.8, -0.235), 0.95, 0.3);
    strip(lip(-0.8, -0.235), lip(-1.16, -0.25), 1, 0.05);
    strip(lip(-0.735, -0.3), lip(-0.72, -0.262), 0, 1);
    strip(lip(-0.86, -0.3), lip(-0.735, -0.3), -1, 0);
    // Panel backing, knee panel, side consoles, walls, floor
    b.use(trim, S.plain);
    b.push(0, -0.525, -0.79, 0, -0.3).box(0, 0, -0.02, W * 2, 0.52, 0.03).pop();
    b.box(0, -0.93, -0.66, W * 2, 0.34, 0.04);
    b.use(shell, S.plain);
    for (const s of [-1, 1]) {
      b.box(s * (W + 0.02), -0.66, -0.2, 0.05, 0.94, 2.4);
      b.use(trim, S.plain).box(s * (W - 0.09), -0.5, -0.1, 0.18, 0.05, 1.1);
      b.use(0xb8b4a6, S.plain);
      for (let i = 0; i < 6; i++) b.box(s * (W - 0.1), -0.465, -0.5 + i * 0.13, 0.05, 0.025, 0.03);
      b.use(shell, S.plain);
    }
    b.use(0x24282a, S.rubber).box(0, -1.15, -0.1, W * 2, 0.05, 2.4);
    b.use(shell, S.plain).box(0, -0.3, 1.02, W * 2.1, 1.8, 0.05);
    b.use(0x1a1c1d, S.plain).box(0, -0.42, 0.985, 0.72, 1.45, 0.03);
    // Window posts
    b.use(shell, S.plain);
    const post = (a, c, w = 0.032, h = 0.05) => b.beam(a, c, w, h);
    const top = 0.4, sill = -0.215, fx = W * 0.68;
    post([0, sill - 0.05, -1.12], [0, top, -0.68], 0.034);
    for (const s of [-1, 1]) {
      post([s * fx, sill - 0.05, -1.06], [s * W * 0.6, top, -0.64]);
      post([s * W, sill, -0.42], [s * W * 0.86, top, -0.4]);
      post([s * W, sill, 0.34], [s * W * 0.86, top, 0.34], 0.06, 0.1);
      post([s * fx, sill - 0.05, -1.06], [s * W, sill, -0.42], 0.05, 0.06);
      post([s * W, sill, -0.42], [s * W, sill, 1.0], 0.05, 0.07);
      post([s * W * 0.6, top, -0.64], [s * W * 0.86, top, -0.4], 0.06);
      post([s * W * 0.86, top, -0.4], [s * W * 0.86, top, 1.0], 0.06);
      b.box(s * (W * 0.95), 0.1, 0.68, 0.05, 0.62, 0.62);
    }
    post([-W * 0.6, top, -0.64], [W * 0.6, top, -0.64], 0.06, 0.09);
    // Roof and overhead panel
    b.use(shell, S.cloth).box(0, 0.46, 0.2, W * 1.74, 0.05, 1.68);
    b.use(trim, S.plain);
    b.push(0, 0.405, -0.16, 0, 0.18).box(0, 0, 0, 0.62, 0.06, 0.66);
    for (let r = 0; r < 5; r++) for (let i = 0; i < 8; i++) {
      b.use((r * 5 + i * 3) % 7 === 0 ? 0xc9502a : 0xb8b4a6, S.plain).box(-0.24 + i * 0.068, -0.045, -0.24 + r * 0.115, 0.016, 0.035, 0.028);
    }
    b.use(0x8fb7a0, S.plain);
    for (let i = 0; i < 6; i++) b.box(-0.2 + i * 0.08, -0.033, 0.29, 0.05, 0.01, 0.02);
    b.pop();
    // Standby compass on the centre post, seats, pedestal
    b.use(soft, S.plain).box(0.0, 0.3, -0.72, 0.12, 0.1, 0.09).use(0xcfd6cf, S.plain).box(0, 0.3, -0.673, 0.08, 0.045, 0.004);
    b.use(trim, S.plain).box(0, -0.86, -0.36, 0.34, 0.56, 0.7);
    b.push(0, -0.57, -0.42, 0, -0.16).use(0x1c1f20, S.plain).box(0, 0, 0, 0.36, 0.05, 0.62);
    for (let i = 0; i < 4; i++) b.use(0x6f7a72, S.plain).box(-0.11 + i * 0.075, 0.035, 0.2, 0.045, 0.02, 0.05);
    b.pop();
    b.use(0x33413b, S.cloth).box(-ex, -0.72, 0.12, 0.5, 0.12, 0.5).box(-ex, -0.2, 0.42, 0.48, 0.95, 0.12).box(-ex, 0.12, 0.44, 0.26, 0.2, 0.09);
    const m = b.mesh(mat, false);
    g.add(m);

    // Yoke
    const y = new Build();
    y.use(0x17191a, S.plain).tube([0, 0, 0.02], [0, -0.05, -0.26], 0.03, 0.04, 10);
    y.beam([-0.17, -0.055, 0.02], [0.17, -0.055, 0.02], 0.035, 0.05).box(0, -0.035, 0.03, 0.12, 0.09, 0.05);
    for (const s of [-1, 1]) y.tube([s * 0.17, -0.07, 0.02], [s * 0.185, 0.085, 0.0], 0.021, 0.024, 10).use(0xb03a22, S.plain).ball(s * 0.187, 0.095, 0.004, 0.014, 6).use(0x17191a, S.plain);
    y.use(0xc7c2b2, S.plain).box(0, -0.032, 0.0575, 0.05, 0.03, 0.002);
    this.yoke = new THREE.Group();
    this.yoke.add(y.mesh(mat, false));
    this.yokeAt = new V3(ex, -0.4, -0.52);
    g.add(this.yoke);
    // The hands on it
    const hb = new Build();
    for (const s of [-1, 1]) {
      hb.use(0x26282a, S.cloth).ball(s * 0.178, 0.005, 0.03, 0.047, 10, 1.15);
      for (let i = 0; i < 4; i++) hb.tube([s * 0.146, 0.036 - i * 0.022, 0.028], [s * 0.196, 0.034 - i * 0.022, -0.022], 0.0125, 0.011, 7);
      hb.tube([s * 0.15, 0.03, 0.052], [s * 0.164, 0.066, 0.012], 0.013, 0.011, 7);
      hb.tube([s * 0.182, -0.012, 0.055], [s * 0.21, -0.075, 0.17], 0.036, 0.04, 10, { caps: false });
      hb.use(0xc8452a, S.cloth).tube([s * 0.206, -0.066, 0.155], [s * 0.27, -0.3, 0.44], 0.047, 0.062, 12, { caps: false });
    }
    const hands = hb.mesh(mat, false);
    this.yoke.add(hands);

    // Throttle levers
    this.levers = [];
    for (let i = 0; i < n; i++) {
      const l = new Build();
      l.use(0x8b9092, S.steel).box(0, 0.07, 0, 0.012, 0.15, 0.022).use(n === 2 ? 0x1b1b1b : 0xd8d2c0, S.plain).box(0, 0.155, 0, 0.05, 0.034, 0.036);
      const lm = l.mesh(mat, false);
      lm.position.set((i - (n - 1) / 2) * 0.062, -0.56, -0.48);
      g.add(lm);
      this.levers.push(lm);
    }

    // Instrument panel
    this.canvas = document.createElement('canvas');
    this.canvas.width = CW;
    this.canvas.height = CH;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.pmat = new THREE.MeshStandardMaterial({ map: this.tex, emissiveMap: this.tex, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.55 });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.94, 0.46), this.pmat);
    p.position.set(0, -0.525, -0.775);
    p.rotation.x = -0.3;
    g.add(p);
    this.px = (ex / (W * 1.94) + 0.5) * CW; // where the pilot's own dials are centred
    this.back = this.paintDials();
    this.clock = 0;
    this.bearing = null;
    craft.model.group.add(g);
    this.update(1, {});
  }

  gauge(c, x, y, r) {
    c.fillStyle = '#050607';
    c.beginPath();
    c.arc(x, y, r + 4, 0, 7);
    c.fill();
    c.strokeStyle = '#4b5150';
    c.lineWidth = 2.5;
    c.stroke();
  }
  ticks(c, x, y, r, a0, a1, n, label, every = 1) {
    c.strokeStyle = c.fillStyle = '#e9ecE4';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `600 ${Math.round(r * 0.25)}px "B612", sans-serif`;
    for (let i = 0; i <= n; i++) {
      const a = lerp(a0, a1, i / n), s = Math.sin(a), k = -Math.cos(a), big = i % every === 0;
      c.lineWidth = big ? 2 : 1;
      c.beginPath();
      c.moveTo(x + s * r, y + k * r);
      c.lineTo(x + s * r * (big ? 0.84 : 0.9), y + k * r * (big ? 0.84 : 0.9));
      c.stroke();
      if (big && label) c.fillText(label(i), x + s * r * 0.64, y + k * r * 0.64);
    }
  }
  paintDials() {
    const cv = document.createElement('canvas');
    cv.width = CW;
    cv.height = CH;
    const c = cv.getContext('2d'), spec = this.craft.flight.spec, n = spec.engines.length;
    c.fillStyle = '#2a2f30';
    c.fillRect(0, 0, CW, CH);
    c.fillStyle = '#33393a';
    for (const [x, w] of [[this.px - 178, 356], [CW / 2 - 118 + (this.W < 1 ? 0 : 0), 236], [CW - this.px - 178, 356]]) c.fillRect(x, 8, w, CH - 16);
    c.fillStyle = '#7e8583';
    for (let i = 0; i < 30; i++) for (const y of [14, CH - 14]) {
      c.beginPath();
      c.arc(16 + i * 34.2, y, 2.2, 0, 7);
      c.fill();
    }
    this.dial = (i) => [this.px + ((i % 3) - 1) * 112, 74 + Math.floor(i / 3) * 128];
    this.R = 48;
    this.max = Math.ceil((spec.vne * 1.08) / 40) * 40;
    for (const o of [this.px, CW - this.px]) {
      const D = (i) => [o + ((i % 3) - 1) * 112, 74 + Math.floor(i / 3) * 128];
      for (let i = 0; i < 6; i++) this.gauge(c, ...D(i), this.R);
      const [ax, ay] = D(0), step = 20, sweep = (v) => (-150 + (v / this.max) * 300) * DEG;
      const arc = (v0, v1, col, w, r) => {
        c.strokeStyle = col;
        c.lineWidth = w;
        c.beginPath();
        c.arc(ax, ay, r, sweep(v0) - Math.PI / 2, sweep(v1) - Math.PI / 2);
        c.stroke();
      };
      arc(spec.vr * 0.92, spec.vne * 0.86, '#3fae5a', 4, this.R - 2);
      arc(spec.vne * 0.86, spec.vne, '#e0b23a', 4, this.R - 2);
      arc(spec.vr * 0.76, spec.vapp * 1.35, '#e9ece4', 2.5, this.R - 6);
      arc(spec.vne, spec.vne + 2, '#e2402a', 10, this.R - 4);
      this.ticks(c, ax, ay, this.R - 1, -150 * DEG, 150 * DEG, this.max / step, (i) => String((i * step) / 10), 2);
      const [tx, ty] = D(2);
      this.ticks(c, tx, ty, this.R - 1, 0, Math.PI * 2 * 0.9, 9, (i) => String(i));
      const [vx, vy] = D(5);
      this.ticks(c, vx, vy, this.R - 1, -240 * DEG, 60 * DEG, 8, (i) => String(Math.abs(i - 4) * 5), 2);
      c.font = '600 9px "B612", sans-serif';
      c.fillStyle = '#9aa39f';
      c.fillText('M/S ×10', ax, ay + 17);
      c.fillText('METRES', tx, ty - 16);
      c.fillText('CLIMB M/S', vx, vy + 20);
    }
    this.eng = [];
    const ew = 220 / Math.max(n, 3);
    for (let i = 0; i < n; i++) {
      const x = CW / 2 - ((n - 1) / 2) * ew + i * ew;
      const er = Math.min(25, ew / 2 - 5);
      for (const y of [50, 112]) {
        this.gauge(c, x, y, er);
        this.ticks(c, x, y, er, -130 * DEG, 130 * DEG, 10, null, 5);
      }
      this.eng.push([x, er]);
    }
    c.fillStyle = '#9aa39f';
    c.font = '600 10px "B612", sans-serif';
    c.textAlign = 'center';
    c.fillText(spec.jet ? 'N1 %' : 'TORQUE %', CW / 2, 20);
    return cv;
  }
  needle(x, y, a, r, w = 3, col = '#f6f7f2', tail = 0.2) {
    const c = this.ctx, s = Math.sin(a), k = -Math.cos(a);
    c.strokeStyle = col;
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(x - s * r * tail, y - k * r * tail);
    c.lineTo(x + s * r, y + k * r);
    c.stroke();
    c.fillStyle = '#191b1c';
    c.beginPath();
    c.arc(x, y, 4, 0, 7);
    c.fill();
  }

  paint(alerts) {
    const c = this.ctx, f = this.craft.flight, spec = f.spec, R = this.R, hdg = headingOf(f.forward(_f));
    c.drawImage(this.back, 0, 0);
    if (alerts?.OFF) {
      // No current: dark glass, needles gone
      c.fillStyle = 'rgba(4,6,7,.86)';
      c.fillRect(0, 0, CW, CH);
      this.tex.needsUpdate = true;
      return;
    }
    const alt = Math.max(0, f.pos.y), bank = f.bank, pitch = f.pitch;
    // Attitude: a painted ball behind a fixed aircraft symbol
    let [x, y] = this.dial(1);
    c.save();
    c.beginPath();
    c.arc(x, y, R, 0, 7);
    c.clip();
    c.translate(x, y);
    c.rotate(-bank);
    const px = (pitch / DEG) * 1.7;
    c.fillStyle = '#3d86b8';
    c.fillRect(-90, -200 + px, 180, 200);
    c.fillStyle = '#6d4a2b';
    c.fillRect(-90, px, 180, 200);
    c.fillStyle = '#f1f3ee';
    c.fillRect(-90, px - 1, 180, 2);
    for (const d of [-20, -10, 10, 20]) c.fillRect(-12, px - d * 1.7 - 0.75, 24, 1.5);
    c.restore();
    c.strokeStyle = '#f3a43a';
    c.lineWidth = 3.5;
    c.beginPath();
    c.moveTo(x - 26, y);
    c.lineTo(x - 9, y);
    c.lineTo(x - 9, y + 5);
    c.moveTo(x + 26, y);
    c.lineTo(x + 9, y);
    c.lineTo(x + 9, y + 5);
    c.stroke();
    c.fillStyle = '#f3a43a';
    c.fillRect(x - 2, y - 2, 4, 4);
    // Compass card with a pointer to the objective
    [x, y] = this.dial(4);
    c.save();
    c.translate(x, y);
    c.rotate(-hdg * DEG);
    c.fillStyle = c.strokeStyle = '#e9ece4';
    c.font = '600 11px "B612", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < 36; i++) {
      c.lineWidth = i % 3 ? 1 : 2;
      c.beginPath();
      c.moveTo(0, -R + 1);
      c.lineTo(0, -R + (i % 3 ? 6 : 9));
      c.stroke();
      if (i % 3 === 0) c.fillText({ 0: 'N', 9: 'E', 18: 'S', 27: 'W' }[i] ?? String(i), 0, -R + 17);
      c.rotate(10 * DEG);
    }
    if (this.bearing !== null) {
      c.rotate(this.bearing);
      c.strokeStyle = '#ff6a3d';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(0, 22);
      c.lineTo(0, -24);
      c.moveTo(-6, -16);
      c.lineTo(0, -25);
      c.lineTo(6, -16);
      c.stroke();
    }
    c.restore();
    c.fillStyle = '#f3a43a';
    c.beginPath();
    c.moveTo(x, y - R + 8);
    c.lineTo(x - 5, y - R - 3);
    c.lineTo(x + 5, y - R - 3);
    c.fill();
    // Turn and slip
    [x, y] = this.dial(3);
    c.save();
    c.translate(x, y);
    c.rotate(clamp(-f.w.y * 6, -0.7, 0.7));
    c.fillStyle = '#f1f3ee';
    c.fillRect(-32, -2, 64, 4);
    c.fillRect(-4, -7, 8, 12);
    c.restore();
    c.strokeStyle = '#e9ece4';
    c.lineWidth = 2;
    c.strokeRect(x - 24, y + 20, 48, 11);
    c.beginPath();
    c.arc(x + clamp(f.beta * 90, -18, 18), y + 25.5, 4.5, 0, 7);
    c.fill();
    // Needles
    [x, y] = this.dial(0);
    this.needle(x, y, (-150 + (Math.min(this.max, f.speed) / this.max) * 300) * DEG, R - 7);
    [x, y] = this.dial(2);
    c.fillStyle = '#0d0f10';
    c.fillRect(x - 24, y + 10, 48, 16);
    c.fillStyle = '#f1f3ee';
    c.font = '700 13px "B612 Mono", monospace';
    c.textAlign = 'center';
    c.fillText(String(Math.round(alt / 10) * 10).padStart(5, '0'), x, y + 18.5);
    this.needle(x, y, ((alt % 10000) / 10000) * Math.PI * 2, R * 0.52, 5);
    this.needle(x, y, ((alt % 1000) / 1000) * Math.PI * 2, R - 6, 2.5);
    [x, y] = this.dial(5);
    this.needle(x, y, (-90 + clamp(f.vel.y / 5, -4.2, 4.2) * 37.5) * DEG, R - 7);
    this.eng.forEach(([ex, er], i) => {
      const ok = f.engineOk[i], v = f.spool[i];
      this.needle(ex, 50, (-130 + v * 236) * DEG, er - 3, 2.2, ok ? '#f6f7f2' : '#e2402a');
      this.needle(ex, 112, (-130 + clamp(0.2 + v * 0.62 + (ok ? 0 : 0.5)) * 236) * DEG, er - 3, 2.2);
    });
    // Copilot's side mirrors the pilot's
    c.drawImage(this.canvas, this.px - 170, 20, 340, 248, CW - this.px - 170, 20, 340, 248);
    // Gear, flaps, warnings
    const box = (bx, by, w, h, text, on, col) => {
      c.fillStyle = on ? col : '#15191a';
      c.fillRect(bx, by, w, h);
      c.fillStyle = on ? '#0b0c0c' : '#4a5250';
      c.font = '700 11px "B612", sans-serif';
      c.textAlign = 'center';
      c.fillText(text, bx + w / 2, by + h / 2 + 1);
    };
    const gx = CW / 2 - 108;
    for (let i = 0; i < 3; i++) box(gx + i * 25, 150, 22, 17, ['N', 'L', 'R'][i], f.gear > 0.98 || (f.gear > 0.02 && this.clock * 4 % 1 > 0.5), f.gear > 0.98 ? '#4fd06c' : '#e8a13a');
    box(gx + 84, 150, 62, 17, 'FLAP ' + Math.round(f.flaps * 30), f.flaps > 0.02, '#cfd8d2');
    box(gx + 152, 150, 64, 17, 'STALL', f.stalled > 0.1 || (f.alpha > spec.stall * 0.85 && !f.onGround), '#ff5a36');
    const w = alerts || {};
    ['FIRE', 'HYD', 'FUEL', 'DOOR', 'GEN', 'MISSILE'].forEach((t, i) => box(gx + (i % 3) * 73, 176 + Math.floor(i / 3) * 22, 69, 18, t, !!w[t], t === 'FIRE' || t === 'MISSILE' ? '#ff4d2e' : '#f0b03c'));
    c.fillStyle = '#0a0f0d';
    c.fillRect(gx, 224, 216, 40);
    c.fillStyle = '#8fe0a6';
    c.font = '700 14px "B612 Mono", monospace';
    c.textAlign = 'left';
    c.fillText(`HDG ${String(Math.round(((hdg % 360) + 360) % 360)).padStart(3, '0')}  ${String(Math.round(f.speed)).padStart(3, ' ')} M/S`, gx + 8, 237);
    c.fillText(w.line || 'RADIO 121.90', gx + 8, 254);
    this.tex.needsUpdate = true;
  }

  update(dt, alerts, night = 0) {
    const f = this.craft.flight;
    this.yoke.position.set(this.yokeAt.x, this.yokeAt.y, this.yokeAt.z + f.surf.elev * -0.07);
    this.yoke.rotation.z = f.surf.ail * -1.15;
    this.levers.forEach((l) => (l.rotation.x = lerp(0.5, -0.62, f.throttle)));
    this.pmat.emissiveIntensity = lerp(0.42, 0.24, night);
    this.clock += dt;
    if ((this.tick = (this.tick || 0) + dt) > 0.05) {
      this.tick = 0;
      this.paint(alerts);
    }
  }
  dispose() {
    this.group.removeFromParent();
    this.tex.dispose();
  }
}
const _f = new V3();
