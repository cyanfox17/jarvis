// What the hero wears and uses: winch launcher, line, claw, wingsuit, parachute. And the guards' guns.
import { THREE, V3, Q4, clamp, lerp, smooth } from '../core/math.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';
import { paint, circle } from '../craft/airframe.js';
import { JOINTS } from './body.js';

/** Winch launcher: rides on the left forearm. Built in the rest pose. */
export function makeLauncher() {
  const b = new Build(), E = JOINTS.foreL, W = JOINTS.handL, ang = Math.atan2(W[1] - E[1], W[0] - E[0]);
  b.push(lerp(E[0], W[0], 0.55), lerp(E[1], W[1], 0.55), E[2], 0, 0, ang);
  b.use(0x2a2e31, S.fresh).box(0, -0.056, 0, 0.2, 0.02, 0.066).box(-0.01, -0.075, 0, 0.13, 0.03, 0.05);
  b.use(0xff4d2e, S.fresh).box(-0.045, -0.088, 0, 0.045, 0.012, 0.052);
  b.use(0x8b9092, S.bare).tube([0.02, -0.082, 0], [0.13, -0.082, 0], 0.0145, 0.0145, 10).tube([-0.03, -0.075, -0.036], [-0.03, -0.075, 0.036], 0.024, 0.024, 14);
  b.use(0x141516, S.rubber);
  for (const x of [-0.07, 0.06]) b.tube([x, 0, 0], [x + 0.022, 0, 0], 0.052, 0.052, 16, { caps: false });
  b.pop();
  return b.mesh();
}

/** The claw at the end of the line. Points along -z. */
export function makeClaw() {
  const b = new Build();
  b.use(0xb9bec0, S.bare).tube([0, 0, 0.12], [0, 0, -0.05], 0.018, 0.024, 8);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * 6.2832, c = Math.cos(a), s = Math.sin(a);
    b.beam([c * 0.02, s * 0.02, -0.03], [c * 0.085, s * 0.085, -0.02], 0.018).beam([c * 0.085, s * 0.085, -0.02], [c * 0.07, s * 0.07, -0.13], 0.016).beam([c * 0.07, s * 0.07, -0.13], [c * 0.035, s * 0.035, -0.17], 0.013);
  }
  b.use(0xff4d2e, S.fresh).tube([0, 0, 0.12], [0, 0, 0.085], 0.024, 0.024, 8);
  const m = b.mesh();
  m.frustumCulled = false;
  return m;
}

const SEG = 28;
/** The line: a camera-facing ribbon that sags when slack and never drops below a pixel wide. */
export class Line {
  constructor(scene, color = 0x15181a) {
    const g = new THREE.BufferGeometry(), idx = [];
    this.pos = new Float32Array((SEG + 1) * 6);
    this.nor = new Float32Array((SEG + 1) * 6);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < SEG; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.4, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.wave = 0;
  }
  /** a to b in world space. slack 0 taut .. 1 loose. */
  draw(a, b, slack, camera, width = 0.013, time = 0) {
    const o = camera.position, len = a.distanceTo(b), px = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(400, innerHeight);
    this.mesh.position.copy(o);
    this.mesh.visible = true;
    const sag = Math.min(len * 0.32, slack * len * 0.5), T = _b.subVectors(b, a).normalize();
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG, bow = 4 * t * (1 - t);
      _p.lerpVectors(a, b, t);
      _p.y -= bow * sag;
      if (this.wave > 0.01) {
        const w = this.wave * bow * 0.5;
        _p.y += Math.sin(t * 24 - time * 42) * w;
        _p.x += Math.cos(t * 19 - time * 37) * w;
      }
      _p.sub(o);
      const d = _p.length(), w = Math.max(width, d * px * 1.15) * 0.5;
      _s.crossVectors(T, _p).normalize().multiplyScalar(w);
      const k = i * 6;
      this.pos[k] = _p.x + _s.x;
      this.pos[k + 1] = _p.y + _s.y;
      this.pos[k + 2] = _p.z + _s.z;
      this.pos[k + 3] = _p.x - _s.x;
      this.pos[k + 4] = _p.y - _s.y;
      this.pos[k + 5] = _p.z - _s.z;
      _p.multiplyScalar(-1 / d);
      for (const q of [0, 3]) {
        this.nor[k + q] = _p.x;
        this.nor[k + q + 1] = _p.y + 0.35;
        this.nor[k + q + 2] = _p.z;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.normal.needsUpdate = true;
  }
  hide() {
    this.mesh.visible = false;
  }
}

const wingArt = () => paint(512, 512, (g, w, h) => {
  // u across the span (0 body .. 1 wrist), v along the body (0 leading edge .. 1 trailing edge)
  g.fillStyle = '#e8e6de';
  g.fillRect(0, 0, w, h);
  const sheen = g.createLinearGradient(0, 0, w, h);
  sheen.addColorStop(0, '#0d3f49');
  sheen.addColorStop(0.5, '#10294a');
  sheen.addColorStop(1, '#17153a');
  g.fillStyle = sheen;
  g.fillRect(0, 0, w, h * 0.3);
  // Long feathers, black-edged, with white centres toward the tip
  const n = 9;
  for (let i = 0; i < n; i++) {
    const x0 = (i / n) * w, x1 = ((i + 1) / n) * w;
    g.fillStyle = sheen;
    g.beginPath();
    g.moveTo(x0, h * 0.24);
    g.lineTo(x1, h * 0.24);
    g.lineTo(x1, h);
    g.lineTo(x0, h);
    g.fill();
    if (i > 2) {
      g.fillStyle = '#dedcd3';
      g.beginPath();
      g.moveTo(lerp(x0, x1, 0.22), h * 0.34);
      g.lineTo(lerp(x0, x1, 0.84), h * 0.34);
      g.lineTo(lerp(x0, x1, 0.8), h * 0.9);
      g.quadraticCurveTo(lerp(x0, x1, 0.5), h * 0.97, lerp(x0, x1, 0.24), h * 0.9);
      g.fill();
    }
    g.strokeStyle = '#06080a';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(x1, h * 0.22);
    g.lineTo(x1, h);
    g.stroke();
  }
  g.fillStyle = '#e8451f';
  g.fillRect(0, 0, w, 10);
  g.globalAlpha = 0.1;
  g.fillStyle = '#000';
  for (let i = 0; i < 40; i++) g.fillRect(0, i * 13, w, 1.5);
});

/** Wingsuit fabric: two arm wings and a tail wing, re-stretched between the joints every frame. */
export class Wingsuit {
  constructor(figure) {
    this.fig = figure;
    const N = 8, M = 6;
    this.N = N;
    this.M = M;
    const map = wingArt(), mat = new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 0.62, metalness: 0.05 });
    this.parts = [0, 1, 2].map(() => {
      const g = new THREE.BufferGeometry(), n = (N + 1) * (M + 1), uv = new Float32Array(n * 2), idx = [];
      for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) {
        const k = i * (M + 1) + j;
        uv[k * 2] = i / N;
        uv[k * 2 + 1] = 1 - j / M;
        if (i < N && j < M) idx.push(k, k + M + 1, k + 1, k + 1, k + M + 1, k + M + 2);
      }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, mat);
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      figure.root.add(m);
      return m;
    });
    this.open = 0;
    this.show(0);
  }
  show(open) {
    this.open = open;
    this.parts.forEach((p) => (p.visible = open > 0.04));
  }
  /** t is time, flutter 0..1 */
  update(t, flutter = 0.3) {
    if (this.open <= 0.04) return;
    const { j } = this.fig, { N, M } = this, o = this.open;
    [['L', -1], ['R', 1]].forEach(([s, sg], w) => {
      // Leading edge runs shoulder-elbow-wrist, trailing edge from the shin.
      const A = j['arm' + s], E = j['fore' + s], W = j['hand' + s], H = _h.copy(j['thigh' + s]), K = _k.lerpVectors(j['shin' + s], j['foot' + s], 0.55);
      H.x += sg * 0.06;
      K.x += sg * 0.05;
      this.fill(this.parts[w], (u, v, out) => {
        // Leading edge: shoulder to elbow to wrist. Root: down the ribs and thigh to the shin.
        if (u < 0.5) out.lerpVectors(A, E, u * 2);
        else out.lerpVectors(E, W, u * 2 - 1);
        if (v < 0.45) _r.lerpVectors(A, H, v / 0.45);
        else _r.lerpVectors(H, K, (v - 0.45) / 0.55);
        // Trailing edge sweeps from the shin out to a squared-off tip well behind the hand.
        _u.copy(W).addScaledVector(_w.subVectors(H, A), 0.95).lerp(K, 0.12);
        _u.x += sg * 0.05;
        _t.lerpVectors(K, _u, Math.pow(u, 0.72));
        const e = v * v * (3 - 2 * v) * 0.35 + v * 0.65;
        out.lerp(_t, e).lerp(_r, Math.pow(1 - u, 3));
        const puff = Math.sin(Math.PI * Math.min(1, u * 1.05)) * Math.sin(Math.PI * Math.min(1, v * 0.9 + 0.05)) * 0.085 * o;
        out.z += puff + 0.02 * v + Math.sin(t * 31 + u * 9 + v * 14) * 0.009 * flutter * v;
      }, sg);
    });
    const a = j.thighL, b = j.thighR, c = _h.lerpVectors(j.shinL, j.footL, 0.82), d = _k.lerpVectors(j.shinR, j.footR, 0.82);
    this.fill(this.parts[2], (u, v, out) => {
      _u.lerpVectors(a, c, v);
      _v.lerpVectors(b, d, v);
      out.lerpVectors(_u, _v, u);
      out.z += 0.03 + Math.sin(Math.PI * u) * v * 0.07 * o + Math.sin(t * 27 + u * 8 + v * 11) * 0.007 * flutter;
    }, 1);
  }
  fill(mesh, fn, flip) {
    const { N, M } = this, p = mesh.geometry.attributes.position.array, n = mesh.geometry.attributes.normal.array;
    for (let i = 0; i <= N; i++) for (let k = 0; k <= M; k++) {
      fn(i / N, k / M, _p);
      const q = (i * (M + 1) + k) * 3;
      p[q] = _p.x;
      p[q + 1] = _p.y;
      p[q + 2] = _p.z;
    }
    const at = (i, k, o) => o.fromArray(p, (clamp(i, 0, N) * (M + 1) + clamp(k, 0, M)) * 3);
    for (let i = 0; i <= N; i++) for (let k = 0; k <= M; k++) {
      at(i + 1, k, _s).sub(at(i - 1, k, _b));
      at(i, k + 1, _p).sub(at(i, k - 1, _b));
      _s.cross(_p).normalize().multiplyScalar(-flip);
      const q = (i * (M + 1) + k) * 3;
      n[q] = _s.x;
      n[q + 1] = _s.y;
      n[q + 2] = _s.z;
    }
    mesh.geometry.attributes.position.needsUpdate = mesh.geometry.attributes.normal.needsUpdate = true;
  }
}

/** Ram-air parachute. Origin at the harness, canopy about 6 m above. */
export function makeCanopy({ main = '#10171c', trim = '#e9e7df', stripe = '#e8451f', guard = false } = {}) {
  const g = new THREE.Group(), cells = 9, span = guard ? 5.6 : 7.4, chord = guard ? 2.5 : 2.9, H = guard ? 5 : 6;
  const art = paint(1024, 256, (c, w, h) => {
    c.fillStyle = main;
    c.fillRect(0, 0, w, h);
    c.fillStyle = trim;
    c.fillRect(w * 0.12, 0, w * 0.22, h);
    c.fillRect(w * 0.66, 0, w * 0.22, h);
    c.fillStyle = stripe;
    c.fillRect(0, 0, w, 20);
    c.fillStyle = 'rgba(0,0,0,.35)';
    for (let i = 0; i <= cells * 2; i++) c.fillRect((i / (cells * 2)) * w - 1.5, 0, 3, h);
  });
  const pos = [], uv = [], idx = [], nu = cells * 4, nv = 8, prof = (v) => 0.42 * Math.sqrt(Math.max(0, v)) * (1 - v) * 2.2;
  const P0 = (u, v, side) => {
    const a = (u - 0.5) * 1.55, cellK = Math.abs(Math.sin(u * cells * Math.PI)), th = prof(v) * (0.78 + 0.22 * cellK) * (side > 0 ? 1 : -0.12);
    const R = span / 1.55, r = R + th, tap = 1 - 0.18 * Math.abs(u - 0.5) * 2;
    return [Math.sin(a) * r, H - R + Math.cos(a) * r, (v - 0.38) * chord * tap];
  };
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= nu; i++) for (let k = 0; k <= nv; k++) {
      pos.push(...P0(i / nu, (k / nv) ** 1.6, side));
      uv.push(i / nu, 1 - k / nv);
      if (i < nu && k < nv) {
        const a = base + i * (nv + 1) + k;
        idx.push(...(side > 0 ? [a, a + 1, a + nv + 1, a + 1, a + nv + 2, a + nv + 1] : [a, a + nv + 1, a + 1, a + 1, a + nv + 1, a + nv + 2]));
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const canopy = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: art, side: THREE.DoubleSide, roughness: 0.75 }));
  canopy.castShadow = true;
  const lines = [], L = new THREE.BufferGeometry();
  for (let i = 0; i <= cells; i += guard ? 3 : 1.5) for (const v of [0.05, 0.4, 0.8]) lines.push(...P0(i / cells, v, -1), i < cells / 2 ? -0.17 : 0.17, 0.12, 0);
  L.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  const cords = new THREE.LineSegments(L, new THREE.LineBasicMaterial({ color: 0x3a3f42, transparent: true, opacity: 0.55 }));
  g.add(canopy, cords);
  g.traverse((o) => (o.frustumCulled = false));
  /** k 0..1 opening */
  g.userData.open = (k) => {
    const e = smooth(0, 1, k);
    canopy.scale.set(lerp(0.06, 1, e * e), 1, lerp(0.25, 1, e));
    cords.scale.copy(canopy.scale);
    g.visible = k > 0.01;
  };
  g.userData.open(0);
  return g;
}

/** Compact carbine. Grip at the origin, barrel along -z. */
export function makeGun() {
  const b = new Build();
  b.use(0x17191b, S.fresh).box(0, 0.045, -0.12, 0.045, 0.07, 0.36).box(0, -0.03, 0.0, 0.034, 0.1, 0.05).box(0, -0.055, -0.15, 0.03, 0.15, 0.055);
  b.box(0, 0.035, 0.17, 0.035, 0.09, 0.2).box(0, 0.095, -0.1, 0.03, 0.03, 0.12);
  b.use(0x3a3e41, S.bare).tube([0, 0.05, -0.3], [0, 0.05, -0.52], 0.014, 0.012, 8).tube([0, 0.05, -0.52], [0, 0.05, -0.6], 0.02, 0.02, 8);
  return b.mesh();
}
export { circle, surfaceMaterial, Q4 };
const _p = new V3(), _s = new V3(), _b = new V3(), _h = new V3(), _k = new V3(), _t = new V3(), _r = new V3(), _u = new V3(), _v = new V3(), _w = new V3(), _n0 = new V3();
