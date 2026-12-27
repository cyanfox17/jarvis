// The aircraft. All are invented, sized and proportioned like working freight planes.
// Local axes: nose is -z, up is +y, right wing is +x. Origin is the centre of gravity.
import { THREE, V3, clamp, lerp, DEG } from '../core/math.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';
import { Solids } from '../world/solids.js';
import { Hull, panel, between, hinged, propeller, paint, decal, glass, wheel, circle, hullSolids, taperSolids, wingSolid } from './airframe.js';

const WHITE = 0xd9d8d0, YELLOW = 0xd99a16, SLATE = 0x2a3136, GREY = 0x767f82, DARK = 0x1d2124;

// ---- Lettering ----
/** The relief agency's name, rolled over with Dray's paint but not well enough to hide it. */
const sideArt = (over) => paint(1024, 192, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.font = '700 92px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.fillStyle = '#1f4a43';
  g.fillText('LANTERN RELIEF', 150, h / 2 + 4);
  g.fillStyle = '#d99a16';
  g.beginPath();
  g.arc(78, h / 2, 50, 0, 7);
  g.fill();
  g.fillStyle = '#f7efdc';
  g.fillRect(62, 62, 32, 62);
  g.fillStyle = '#1f4a43';
  g.fillRect(56, 54, 44, 9);
  g.fillRect(56, 122, 44, 9);
  g.fillRect(74, 42, 8, 14);
  if (!over) return;
  for (let i = 0; i < 46; i++) {
    g.globalAlpha = 0.42;
    g.fillStyle = i % 3 ? '#262c30' : '#2e353a';
    const y = 14 + ((i * 53) % 150);
    g.fillRect(8 + Math.random() * 50, y, w - 40 - Math.random() * 130, 26);
  }
  g.globalAlpha = 0.95;
  g.fillStyle = '#c9c6ba';
  g.font = '800 128px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.fillText('DRAY', 372, h / 2 + 6);
  g.globalAlpha = 1;
  // Stencil bridges
  g.fillStyle = '#282f33';
  for (const x of [402, 470, 540, 601]) g.fillRect(x, 28, 6, 138);
});
const tailArt = (code) => paint(256, 128, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#c9c6ba';
  g.font = '700 84px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(code, w / 2, h / 2 + 4);
});

function windows(hull, group, zs, a, w, h) {
  const geos = [];
  for (const z of zs) for (const s of [1, -1]) {
    const c = s > 0 ? a : Math.PI - a;
    geos.push(hull.patch(z - w / 2, z + w / 2, c - h, c + h, 3, 3, 0.014));
  }
  for (const g of geos) pane(group, g);
}
/** Collects glazing so each aircraft draws all of it in one go. */
function pane(group, geometry) {
  (group.userData.panes ||= []).push(geometry);
}

function nacelle(b, x, y, z0, z1, r, color, soot = true) {
  const L = z1 - z0, ring = (z, k, dy = 0) => circle(r * k, z, 18, y + dy, x);
  b.use(color, S.skin).loft([ring(z0, 0.62), ring(z0 + L * 0.03, 0.8), ring(z0 + L * 0.14, 1), ring(z0 + L * 0.45, 1.04, 0.02), ring(z0 + L * 0.75, 0.86, 0.06), ring(z1, 0.42, 0.14)]);
  b.use(0x0b0c0d, S.dark).loft([ring(z0 + 0.02, 0.62), ring(z0 + 0.12, 0.3), ring(z0 + 0.13, 0.02)]);
  // Intake chin and exhaust stubs
  b.use(0x0b0c0d, S.dark).box(x, y - r * 0.78, z0 + L * 0.05, r * 0.7, r * 0.3, L * 0.04);
  if (soot) {
    b.use(0x3a2a20, S.steel);
    for (const s of [-1, 1]) b.tube([x + s * r * 0.8, y - r * 0.25, z0 + L * 0.2], [x + s * r * 1.12, y - r * 0.3, z0 + L * 0.3], r * 0.2, r * 0.17, 10, { caps: false });
  }
}

function mergeGeo(list) {
  const pos = [], nor = [], idx = [];
  for (const g of list) {
    const base = pos.length / 3;
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (const i of g.index.array) idx.push(i + base);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function lamp(group, x, y, z, color, size = 0.09) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(6) }));
  m.position.set(x, y, z);
  group.add(m);
  return m;
}

/** Windscreen frames are a mesh of their own, because the pilot's seat has its own set inside. */
function frameKit(b) {
  const f = new Build();
  f.color = b.color;
  f.surf = b.surf;
  return f;
}
/** Wires up the moving parts every aircraft shares. */
function finish(model) {
  const { parts } = model;
  model.pose = (s) => {
    parts.ailL.set(s.ail * 0.36);
    parts.ailR.set(-s.ail * 0.36);
    parts.flapL.set(s.flaps * 0.62);
    parts.flapR.set(s.flaps * 0.62);
    parts.elevL.set(-s.elev * 0.42);
    parts.elevR.set(-s.elev * 0.42);
    parts.rud.set(-s.rud * 0.42);
    parts.props?.forEach((p, i) => p.set(s.spin * (i % 2 ? 1 : 1) + i, s.rpm[i] ?? s.rpm[0]));
    parts.gear?.(s.gear);
    parts.ramp?.(s.ramp);
    const blink = (s.time * 1.1) % 1 < 0.08;
    parts.beacon.forEach((l) => (l.visible = blink));
    parts.strobe.forEach((l) => (l.visible = (s.time * 0.9) % 1 < 0.05));
  };
  if (model.group.userData.panes) model.group.add((model.glazing = glass(mergeGeo(model.group.userData.panes))));
  delete model.group.userData.panes;
  model.group.traverse((o) => {
    if (o.isMesh && !o.material.transparent && o.geometry.attributes.aSurf) o.castShadow = o.receiveShadow = true;
  });
  return model;
}

function wingSet(group, b, R, T, solids, { flapTo = 0.52, ailTo = 0.95, color, camber = 0.024, cut = 0.73, flapCut = 0.72, twoTone = null }) {
  const parts = {};
  for (const s of [1, -1]) {
    const m = (o) => ({ ...o, x: o.x * s });
    const A = m(R), B = m(T), F = between(A, B, flapTo), L = between(A, B, ailTo);
    b.use(color, S.skin);
    panel(b, A, F, 0, flapCut, { camber, steps: 2 });
    panel(b, F, L, 0, cut, { camber, steps: 2 });
    b.use(twoTone || color, S.skin);
    panel(b, L, { ...B, c: B.c * 0.92, z: B.z + B.c * 0.05 }, 0, 1, { camber });
    const f = hinged(between(A, B, 0.02), between(A, B, flapTo - 0.005), flapCut + 0.01, 1, color, S.skin, { camber });
    const a = hinged(between(A, B, flapTo + 0.005), between(A, B, ailTo - 0.005), cut + 0.01, 1, twoTone || color, S.skin, { camber });
    group.add(f.group, a.group);
    parts[s > 0 ? 'flapR' : 'flapL'] = f;
    parts[s > 0 ? 'ailR' : 'ailL'] = a;
    wingSolid(solids, A, between(A, B, 0.5), { wing: s });
    wingSolid(solids, between(A, B, 0.5), B, { wing: s });
  }
  return parts;
}
function tailSet(group, b, fin, stab, solids, color, finColor) {
  b.use(finColor, S.skin);
  panel(b, fin[0], fin[1], 0, 0.68, { camber: 0, axis: 'y', steps: 2 });
  panel(b, fin[1], { ...fin[1], y: fin[1].y + 0.18, c: fin[1].c * 0.8, z: fin[1].z + fin[1].c * 0.14, t: fin[1].t * 0.7 }, 0, 1, { camber: 0, axis: 'y' });
  const rud = hinged(between(fin[0], fin[1], 0.03), between(fin[0], fin[1], 0.98), 0.69, 1, finColor, S.skin, { camber: 0, axis: 'y' });
  group.add(rud.group);
  const parts = { rud };
  for (const s of [1, -1]) {
    const m = (o) => ({ ...o, x: o.x * s }), A = m(stab[0]), B = m(stab[1]);
    b.use(color, S.skin);
    panel(b, A, B, 0, 0.66, { camber: 0, steps: 1 });
    const e = hinged(between(A, B, 0.02), between(A, B, 0.97), 0.67, 1, color, S.skin, { camber: 0 });
    group.add(e.group);
    parts[s > 0 ? 'elevR' : 'elevL'] = e;
    wingSolid(solids, A, B, { tail: 1 });
  }
  const f0 = fin[0], f1 = fin[1];
  solids.box(new V3(0, (f0.y + f1.y) / 2, (f0.z + f1.z) / 2 + (f0.c + f1.c) / 4), new V3(0.16, (f1.y - f0.y) / 2, (f0.c + f1.c) / 4.6), null, { tail: 1 });
  return parts;
}

// ================================================================ Pelican
/** Twin-engine bush freighter. High wing, fixed gear, happy on 300 m of gravel. */
export function makePelican({ stolen = true } = {}) {
  const group = new THREE.Group(), solids = new Solids(false), b = new Build(), top = stolen ? 0xa9a9a2 : WHITE;
  const hull = new Hull([
    [-6.75, -0.34, 0.02, 0.02, 0.02, 2], [-6.6, -0.33, 0.24, 0.22, 0.22, 2], [-6.1, -0.28, 0.5, 0.44, 0.46, 2.1], [-5.35, -0.18, 0.74, 0.66, 0.66, 2.3],
    [-4.45, -0.02, 0.89, 1.0, 0.84, 2.6], [-3.6, 0.1, 0.95, 1.14, 0.96, 2.9], [-2.2, 0.12, 0.97, 1.16, 0.98, 3.1], [2.6, 0.14, 0.97, 1.14, 0.98, 3.1],
    [4.4, 0.26, 0.84, 0.98, 0.78, 2.8], [6.3, 0.52, 0.52, 0.66, 0.5, 2.5], [8.0, 0.8, 0.22, 0.34, 0.28, 2.2], [8.7, 0.9, 0.05, 0.08, 0.08, 2],
  ]);
  const N = 32;
  // Two-tone: Dray's slate below the waterline, the old white above it.
  const rings = hull.rings(46, N);
  b.use(top, S.skin).loft(rings, { hole: (i, j) => j >= 17 && j < 31 });
  b.use(stolen ? SLATE : YELLOW, S.skin).loft(rings, { hole: (i, j) => !(j >= 17 && j < 31) });
  const R = { x: 0, y: 1.24, z: -1.35, c: 2.05, t: 0.165, i: 2.5 * DEG }, T = { x: 10, y: 1.52, z: -1.25, c: 1.75, t: 0.135, i: 1 * DEG };
  const parts = wingSet(group, b, R, T, solids, { color: top, twoTone: YELLOW });
  Object.assign(parts, tailSet(group, b, [{ x: 0, y: 1.05, z: 5.3, c: 3.1, t: 0.11 }, { x: 0, y: 4.15, z: 7.2, c: 1.75, t: 0.1 }], [{ x: 0, y: 2.35, z: 6.55, c: 1.65, t: 0.11 }, { x: 3.7, y: 2.4, z: 6.95, c: 1.15, t: 0.1 }], solids, top, stolen ? SLATE : YELLOW));
  // Dorsal fillet
  b.use(stolen ? SLATE : YELLOW, S.skin);
  panel(b, { x: 0, y: 0.95, z: 3.2, c: 3.6, t: 0.05 }, { x: 0, y: 2.0, z: 5.6, c: 1.6, t: 0.09 }, 0, 1, { camber: 0, axis: 'y' });
  // Wing struts, engines
  for (const s of [1, -1]) {
    b.use(top, S.skin).beam([s * 0.9, -0.62, -0.35], [s * 4.7, 1.24, -0.35], 0.09, 0.3);
    solids.capsule(new V3(s * 0.9, -0.62, -0.35), new V3(s * 4.7, 1.24, -0.35), 0.16, { strut: 1 });
    nacelle(b, s * 2.75, 1.02, -3.65, 0.35, 0.43, stolen ? SLATE : YELLOW);
    solids.capsule(new V3(s * 2.75, 1.0, -3.2), new V3(s * 2.75, 1.06, -0.4), 0.42, { engine: 1 });
  }
  parts.props = [-2.75, 2.75].map((x) => {
    const p = propeller(1.32, 3);
    p.group.position.set(x, 1.02, -3.7);
    group.add(p.group);
    return p;
  });
  // Fixed gear with fat tyres
  for (const s of [1, -1]) {
    b.use(0x5a6063, S.steel).beam([s * 0.72, -0.7, 0.4], [s * 1.72, -1.5, 0.55], 0.14, 0.24).tube([s * 1.5, -1.5, 0.55], [s * 1.98, -1.5, 0.55], 0.07, 0.07, 8);
    wheel(b, s * 1.86, -1.5, 0.55, 0.46, 0.34);
  }
  b.use(0x9ea3a5, S.steel).tube([0, -0.7, -4.9], [0, -1.35, -5.0], 0.07, 0.07, 10);
  b.box(-0.17, -1.42, -5.0, 0.05, 0.4, 0.1).box(0.17, -1.42, -5.0, 0.05, 0.4, 0.1);
  wheel(b, 0, -1.6, -5.0, 0.36, 0.24);
  // Roof hatch, aerials, door outline
  b.use(0x5a6063, S.steel).box(0, 1.27, -3.35, 0.86, 0.05, 0.82).use(0xd0a526, S.fresh).box(0, 1.3, -3.02, 0.36, 0.05, 0.07);
  b.use(0x24282a, S.steel).tube([0, 1.2, 1.7], [0, 1.72, 1.95], 0.035, 0.012, 6).box(0, -0.88, 2.2, 0.05, 0.24, 0.4);
  // Glazing
  const ws = hull.patch(-5.12, -4.02, 0.42, Math.PI - 0.42, 8, 18, 0.016);
  pane(group, ws);
  windows(hull, group, [-3.95], 0.3, 0.72, 0.24);
  windows(hull, group, [-2.4, -1.5, 0.6, 1.5, 2.4], 0.26, 0.42, 0.2);
  b.use(top, S.paint);
  const fr = frameKit(b);
  for (const a of [0.42, 1.12, Math.PI / 2, Math.PI - 1.12, Math.PI - 0.42]) for (let i = 0; i < 6; i++) fr.beam(hull.point(lerp(-5.14, -4.0, i / 6), a, 0.02), hull.point(lerp(-5.14, -4.0, (i + 1) / 6), a, 0.02), 0.06);
  for (let i = 0; i < 12; i++) for (const z of [-5.13, -4.0]) fr.beam(hull.point(z, lerp(0.42, Math.PI - 0.42, i / 12), 0.02), hull.point(z, lerp(0.42, Math.PI - 0.42, (i + 1) / 12), 0.02), 0.06);
  const art = sideArt(stolen);
  group.add(decal(hull.patch(4.2, -1.2, -0.52, 0.02, 14, 6), art), decal(hull.patch(-1.2, 4.2, Math.PI + 0.52, Math.PI - 0.02, 14, 6), art));
  const frames = fr.mesh();
  group.add(b.mesh(), frames);
  solids.capsule(new V3(0, 0.1, -3), new V3(0, 0.2, 2.6), 1.06, { hull: 1 });
  taperSolids(solids, hull, -5.5, -3, 5);
  taperSolids(solids, hull, 2.6, 8, 5);
  solids.box(new V3(0, 0.9, -1), new V3(0.62, 0.36, 3.2), null, { hull: 1 });
  parts.beacon = [lamp(group, 0, 4.4, 8.3, 0xff2010), lamp(group, 0, -0.9, 0.5, 0xff2010)];
  parts.strobe = [lamp(group, 10.02, 1.55, -0.6, 0xffffff), lamp(group, -10.02, 1.55, -0.6, 0xffffff)];
  lamp(group, 10.0, 1.5, -1.0, 0x18ff50);
  lamp(group, -10.0, 1.5, -1.0, 0xff2010);
  return finish({
    kind: 'pelican', name: 'Pelican', group, solids, parts, hull, frames,
    hooks: [
      { p: new V3(0, 0.3, 8.1), perch: new V3(0, 1.45, 3.4), via: new V3(0, 1.8, 6) },
      { p: new V3(1.86, -1.2, 0.55), perch: new V3(1.2, 1.62, -0.4), via: new V3(3.6, 0.2, 0.9) },
      { p: new V3(-1.86, -1.2, 0.55), perch: new V3(-1.2, 1.62, -0.4), via: new V3(-3.6, 0.2, 0.9) },
      { p: new V3(8.6, 1.3, -0.4), perch: new V3(7.6, 1.66, -0.4), via: new V3(8.8, 0.8, 1.6) },
      { p: new V3(-8.6, 1.3, -0.4), perch: new V3(-7.6, 1.66, -0.4), via: new V3(-8.8, 0.8, 1.6) },
    ],
    hatch: new V3(0, 1.3, -3.2), door: new V3(1.1, -0.2, 2.8), eye: new V3(-0.36, 0.62, -4.05), size: 9, tailTop: new V3(0, 4.2, 8),
  });
}

// ================================================================ Heron
/** Four-engine tactical freighter with a loading ramp. */
export function makeHeron({ stolen = true } = {}) {
  const group = new THREE.Group(), solids = new Solids(false), b = new Build();
  const top = 0x59635f, under = stolen ? SLATE : GREY;
  const hull = new Hull([
    [-14.7, -0.95, 0.02, 0.02, 0.02, 2], [-14.5, -0.94, 0.55, 0.48, 0.5, 2], [-13.6, -0.8, 1.2, 1.05, 1.05, 2.1], [-12.3, -0.5, 1.72, 1.6, 1.52, 2.25],
    [-11.0, -0.12, 1.98, 2.2, 1.9, 2.4], [-9.6, 0.06, 2.1, 2.42, 2.08, 2.45], [-8, 0.1, 2.15, 2.45, 2.12, 2.45], [6.0, 0.1, 2.15, 2.45, 2.12, 2.45],
    [8.6, 0.5, 2.0, 2.15, 1.75, 2.4], [11.4, 1.3, 1.5, 1.5, 1.15, 2.3], [14.2, 2.05, 0.82, 0.86, 0.66, 2.2], [16.0, 2.45, 0.3, 0.34, 0.28, 2], [16.5, 2.5, 0.04, 0.05, 0.05, 2],
  ]);
  const N = 36, rings = hull.rings(64, N);
  const zAt = (i) => rings[i][0][2];
  const bottom = (i, j) => j >= 20 && j < 34;
  const open = (i, j) => zAt(i) > 5.9 && zAt(i) < 11.6 && j >= 21 && j < 33; // the ramp opening
  b.use(top, S.skin).loft(rings, { hole: (i, j) => bottom(i, j) || open(i, j) });
  b.use(under, S.skin).loft(rings, { hole: (i, j) => !bottom(i, j) || open(i, j) });
  // Lining, floor, frames: the bay is a room you fight in.
  const bay = [-6.3, 6.2], lining = hull.rings(18, N, bay[0], 10.4, -0.14);
  b.use(0x4b5350, S.cloth).loft(lining, { flip: true, hole: (i, j) => lining[i][0][2] > 5.9 && j >= 21 && j < 33 });
  b.use(0x363c3e, S.steel).box(0, -1.59, -0.05, 2.92, 0.06, 12.5);
  b.use(0x5d6467, S.steel);
  for (let i = 0; i < 12; i++) {
    const z = -5.8 + i * 1.32, rr = Array.from({ length: 17 }, (_, k) => hull.point(z, lerp(-0.62, Math.PI + 0.62, k / 16), -0.2));
    for (let k = 0; k < 16; k++) b.beam(rr[k], rr[k + 1], 0.09, 0.1);
  }
  for (const x of [-1.0, -0.35, 0.35, 1.0]) b.box(x, -1.54, 0, 0.1, 0.05, 12.2);
  for (let i = 0; i < 30; i++) for (const x of [-0.68, 0.68]) b.tube([x - 0.26, -1.53, -5.9 + i * 0.41], [x + 0.26, -1.53, -5.9 + i * 0.41], 0.035, 0.035, 6, { caps: false });
  // Red webbing seats down both sides, ducts and conduit overhead
  for (const s of [-1, 1]) {
    b.use(0x7a1f18, S.cloth);
    b.box(s * 1.67, -1.12, -1.4, 0.38, 0.06, 8.6).box(s * 1.85, -0.58, -1.4, 0.05, 0.91, 8.6);
    b.use(0x8b9092, S.steel).tube([s * 1.5, -1.12, -5.7], [s * 1.5, -1.12, 2.9], 0.03, 0.03, 6);
    for (let i = 0; i < 8; i++) b.tube([s * 1.5, -1.12, -5.4 + i * 1.18], [s * 1.4, -1.57, -5.4 + i * 1.18], 0.025, 0.025, 6);
    b.use(0x6b7275, S.sheet).tube([s * 1.05, 1.95, -6], [s * 1.05, 1.95, 6], 0.14, 0.14, 10);
    b.use(0xffc98a, S.lamp);
    for (let i = 0; i < 5; i++) b.box(s * 0.62, 2.18, -4.8 + i * 2.5, 0.14, 0.05, 0.6);
  }
  // Roof hatch: the other way in, for anyone who ends up on top
  b.use(0x5a6063, S.steel).box(0, hull.at(-5.6)[0] + hull.at(-5.6)[2] + 0.02, -5.6, 1.0, 0.07, 1.0);
  b.use(0xd0a526, S.fresh).box(0, hull.at(-5.6)[0] + hull.at(-5.6)[2] + 0.07, -5.2, 0.5, 0.05, 0.08);
  // Forward bulkhead with the flight-deck door
  const wall = hull.rings(2, N, -6.4, -6.38, -0.06)[0];
  b.use(0x3d4442, S.sheet).loft([wall, wall.map((q) => [q[0] * 0.02, 0.3 + (q[1] - 0.3) * 0.02, q[2]])]);
  b.use(0x474e4c, S.sheet).box(-1.1, 0.14, -6.3, 1.26, 2.7, 0.1).box(1.1, 0.14, -6.3, 1.26, 2.7, 0.1).box(0, 1.55, -6.3, 0.96, 1.5, 0.1);
  b.use(0x2b3134, S.paint).box(0, -0.42, -6.34, 0.94, 2.3, 0.06).use(0xd0a526, S.fresh).box(0.3, -0.45, -6.28, 0.07, 0.3, 0.05);
  // Sponsons
  for (const s of [1, -1]) {
    const ring = (z, k) => Array.from({ length: 16 }, (_, i) => [s * (2.52 + Math.cos((i / 16) * 6.2832) * 0.8 * k - (1 - k) * 0.55), -1.5 + Math.sin((i / 16) * 6.2832) * 0.86 * k, z]);
    b.use(under, S.skin).loft([ring(-3.4, 0.05), ring(-3.0, 0.5), ring(-1.8, 0.9), ring(0.2, 1), ring(3.0, 0.95), ring(4.6, 0.55), ring(5.4, 0.06)]);
    solids.capsule(new V3(s * 2.62, -1.5, -2.2), new V3(s * 2.62, -1.5, 3.8), 0.7, { hull: 1 });
  }
  const R = { x: 0, y: 2.3, z: -2.3, c: 5.0, t: 0.165, i: 2 * DEG }, T = { x: 19.6, y: 2.95, z: -1.35, c: 2.5, t: 0.12, i: 0 };
  const parts = wingSet(group, b, R, T, solids, { color: top, twoTone: stolen ? top : YELLOW, flapTo: 0.6 });
  Object.assign(parts, tailSet(group, b, [{ x: 0, y: 2.7, z: 9.0, c: 6.4, t: 0.12 }, { x: 0, y: 9.4, z: 13.1, c: 3.2, t: 0.1 }], [{ x: 0, y: 3.0, z: 12.4, c: 3.7, t: 0.12 }, { x: 7.8, y: 3.25, z: 13.5, c: 2.0, t: 0.1 }], solids, top, stolen ? SLATE : YELLOW));
  b.use(stolen ? SLATE : YELLOW, S.skin);
  panel(b, { x: 0, y: 2.3, z: 4.6, c: 6.6, t: 0.04 }, { x: 0, y: 4.6, z: 9.6, c: 3.0, t: 0.08 }, 0, 1, { camber: 0, axis: 'y' });
  const EX = [-10.1, -5.2, 5.2, 10.1];
  for (const x of EX) {
    const y = 1.95 + Math.abs(x) * 0.03;
    nacelle(b, x, y, -5.5, 0.6, 0.72, top);
    solids.capsule(new V3(x, y, -4.8), new V3(x, y + 0.05, -0.6), 0.7, { engine: 1 });
  }
  parts.props = EX.map((x) => {
    const p = propeller(2.02, 6);
    p.group.position.set(x, 1.95 + Math.abs(x) * 0.03, -5.6);
    group.add(p.group);
    return p;
  });
  // Retracting gear
  const legs = [];
  const leg = (x, z, r, w, twin) => {
    const gb = new Build(), g = new THREE.Group();
    gb.use(0x9ea3a5, S.steel).tube([0, 0, 0], [0, -1.35, 0], 0.13, 0.11, 10);
    (twin ? [-0.24, 0.24] : [0]).forEach((o) => wheel(gb, o, -1.45, 0, r, w));
    g.add(gb.mesh());
    g.position.set(x, -1.5, z);
    group.add(g);
    legs.push(g);
  };
  leg(0, -10.9, 0.48, 0.3, true);
  for (const s of [1, -1]) for (const z of [-0.2, 1.7]) leg(s * 2.5, z, 0.62, 0.46, false);
  parts.gear = (k) => legs.forEach((g, i) => {
    g.visible = k > 0.03;
    g.position.y = -1.5 + (1 - k) * 1.15;
    g.scale.y = lerp(0.35, 1, k);
    if (!i) g.rotation.x = -(1 - k) * 1.4;
  });
  // Ramp and the door above it
  const rb = new Build();
  rb.use(0x363c3e, S.steel).box(0, -0.06, 1.95, 3.1, 0.14, 3.9);
  rb.use(under, S.skin).box(0, -0.17, 1.95, 3.14, 0.1, 3.94);
  rb.use(0xd0a526, S.paint);
  for (const x of [-1.5, 1.5]) rb.box(x, 0.02, 1.95, 0.09, 0.03, 3.8);
  for (let i = 0; i < 8; i++) rb.use(0x5d6467, S.steel).box(0, 0.02, 0.4 + i * 0.46, 2.8, 0.025, 0.05);
  const ramp = new THREE.Group();
  ramp.add(rb.mesh());
  ramp.position.set(0, -1.62, 6.1);
  const db = new Build();
  db.use(under, S.skin).box(0, 0, 1.6, 2.8, 0.12, 3.2);
  const lid = new THREE.Group();
  lid.add(db.mesh());
  lid.position.set(0, 1.35, 6.6);
  group.add(ramp, lid);
  const rampSolid = solids.box(new V3(0, -1.75, 8), new V3(1.6, 0.14, 1.95), null, { ramp: 1 });
  parts.ramp = (k) => {
    const a = lerp(-0.62, 0.2, k); // closed up against the tail, open just below level
    ramp.rotation.x = a;
    lid.rotation.x = lerp(-0.12, -0.42, k);
    const c = Math.cos(a), sn = Math.sin(a);
    rampSolid.ay.set(0, c, sn);
    rampSolid.az.set(0, -sn, c);
    rampSolid.c.set(0, -1.62, 6.1).addScaledVector(rampSolid.az, 1.95).addScaledVector(rampSolid.ay, -0.1);
  };
  // Cargo: Lantern's crates, still netted
  const cargo = [], crateArt = paint(256, 256, (g, w, h) => {
    g.fillStyle = '#a98f62';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#6d5a3a';
    g.lineWidth = 3;
    for (let y = 32; y < h; y += 40) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    g.fillStyle = '#d99a16';
    g.beginPath();
    g.arc(w / 2, 104, 58, 0, 7);
    g.fill();
    g.fillStyle = '#f7efdc';
    g.fillRect(108, 72, 40, 66);
    g.fillStyle = '#1f4a43';
    g.fillRect(101, 63, 54, 11);
    g.fillRect(101, 137, 54, 11);
    g.fillRect(122, 47, 11, 18);
    g.font = '700 34px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText('CLEAN WATER', w / 2, 214);
  });
  const crateMat = new THREE.MeshStandardMaterial({ map: crateArt, roughness: 0.9 });
  for (const [i, z] of [-4.2, -1.9, 0.4].entries()) {
    const g = new THREE.Group(), pb = new Build();
    pb.use(0x8d9294, S.steel).box(0, 0.05, 0, 1.5, 0.1, 1.7);
    pb.use(0x9a7a45, S.wood).box(0, 0.62, 0, 1.36, 0.04, 1.56);
    pb.use(0x262a2c, S.cloth);
    for (const x of [-0.4, 0, 0.4]) pb.box(x, 1.32, 0, 0.05, 0.03, 1.62).box(x, 0.7, 0.81, 0.05, 1.24, 0.03).box(x, 0.7, -0.81, 0.05, 1.24, 0.03);
    for (const q of [-0.45, 0, 0.45]) pb.box(0, 1.32, q, 1.42, 0.03, 0.05).box(0.71, 0.7, q, 0.03, 1.24, 0.05).box(-0.71, 0.7, q, 0.03, 1.24, 0.05);
    g.add(pb.mesh());
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.36, 1.2, 1.56), crateMat);
    box.position.y = 0.7;
    box.castShadow = box.receiveShadow = true;
    g.add(box);
    g.position.set(0, -1.52, z);
    group.add(g);
    cargo.push({ g, solid: solids.box(new V3(0, -0.85, z), new V3(0.66, 0.68, 0.8), null, { cargo: i }), z });
  }
  // Glazing
  pane(group, hull.patch(-12.35, -11.0, 0.5, Math.PI - 0.5, 8, 18, 0.02));
  windows(hull, group, [-10.6], 0.5, 0.9, 0.16);
  windows(hull, group, [-12.6], 0.02, 0.7, 0.16);
  windows(hull, group, [-7.4, -3.6, 4.4], 0.42, 0.4, 0.09);
  b.use(top, S.paint);
  const fr = frameKit(b);
  for (const a of [0.5, 0.95, 1.36, Math.PI - 1.36, Math.PI - 0.95, Math.PI - 0.5]) for (let i = 0; i < 5; i++) fr.beam(hull.point(lerp(-12.38, -10.96, i / 5), a, 0.03), hull.point(lerp(-12.38, -10.96, (i + 1) / 5), a, 0.03), 0.1);
  for (let i = 0; i < 14; i++) for (const z of [-12.38, -10.96]) fr.beam(hull.point(z, lerp(0.5, Math.PI - 0.5, i / 14), 0.03), hull.point(z, lerp(0.5, Math.PI - 0.5, (i + 1) / 14), 0.03), 0.1);
  b.use(0x24282a, S.steel).tube([0, 2.5, -8.6], [0, 3.4, -8], 0.05, 0.02, 6).tube([0, 2.5, 3], [0, 3.1, 3.4], 0.04, 0.02, 6);
  const art = sideArt(stolen);
  group.add(decal(hull.patch(4.0, -5.6, -0.24, 0.3, 14, 6), art), decal(hull.patch(-5.6, 4.0, Math.PI + 0.24, Math.PI - 0.3, 14, 6), art));
  const frames = fr.mesh();
  group.add(b.mesh(), frames);
  // Collision: hollow hull, floor, bulkhead, nose
  // Thin where the walls meet the floor, so that there is room to pass beside the crates
  hullSolids(solids, hull, -8.8, 5.9, { slabs: 14, thick: (a) => (Math.sin(a) < -0.4 && Math.sin(a) > -0.8 ? 0.08 : 0.22), tag: { hull: 1 } });
  hullSolids(solids, hull, 5.9, 10.6, { slabs: 14, thick: 0.2, skip: (a) => a > 3.66 && a < 5.76, tag: { hull: 1 } });
  solids.box(new V3(0, -1.78, 0), new V3(1.5, 0.2, 6.3), null, { floor: 1 });
  for (const s of [-1, 1]) solids.box(new V3(s * 1.8, -1.2, -1.4), new V3(0.26, 0.12, 4.3), null, { seat: 1 });
  // Bulkhead: a tall box and a wide one, so that no corner stands out of the round hull
  solids.box(new V3(0, 0.2, -6.5), new V3(1, 2.1, 0.2), null, { door: 1 });
  solids.box(new V3(0, 0.2, -6.5), new V3(1.9, 1.3, 0.2), null, { door: 1 });
  taperSolids(solids, hull, -13.6, -8.5, 5); // ends short of the bay: the last ball reaches the bulkhead
  taperSolids(solids, hull, 10.5, 15.8, 4, { max: 0.95 }); // the boom over the ramp; the way in stays clear
  parts.beacon = [lamp(group, 0, 9.75, 15.4, 0xff2010, 0.14), lamp(group, 0, -2.1, -3, 0xff2010, 0.14)];
  parts.strobe = [lamp(group, 19.65, 2.98, 0, 0xffffff, 0.14), lamp(group, -19.65, 2.98, 0, 0xffffff, 0.14)];
  lamp(group, 19.6, 2.95, -0.8, 0x18ff50, 0.12);
  lamp(group, -19.6, 2.95, -0.8, 0xff2010, 0.12);
  return finish({
    kind: 'heron', name: 'Heron', group, solids, parts, hull, frames, cargo,
    hooks: [
      { p: new V3(0, -1.9, 9.8), perch: new V3(0, -1.6, 7.4), via: new V3(0, -0.6, 10.6) },
      { p: new V3(1.4, -1.4, 7.4), perch: new V3(0.8, -1.5, 6.6), via: new V3(1.2, -0.4, 10.4) },
      { p: new V3(-1.4, -1.4, 7.4), perch: new V3(-0.8, -1.5, 6.6), via: new V3(-1.2, -0.4, 10.4) },
      { p: new V3(0, 2.6, 15.6), perch: new V3(0, 2.75, 7.0), via: new V3(1.4, 4.2, 12) },
      { p: new V3(17.5, 2.7, 0.3), perch: new V3(15.5, 3.15, 0.1), via: new V3(17.6, 2, 3) },
      { p: new V3(-17.5, 2.7, 0.3), perch: new V3(-15.5, 3.15, 0.1), via: new V3(-17.6, 2, 3) },
    ],
    hatch: new V3(0, -0.6, -5.7), roofHatch: new V3(0, 2.55, -5.6), eye: new V3(-0.62, 1.05, -10.3), size: 16, bay: { x: 1.9, y0: -1.6, y1: 2.3, z0: -6.3, z1: 9.9 }, inside: true,
  });
}

// ================================================================ Gannet
/** Four-jet heavy. Dray's flagship. */
export function makeGannet({ stolen = true } = {}) {
  const group = new THREE.Group(), solids = new Solids(false), b = new Build(), skin = 0x3a4247, belly = 0x23292d;
  const hull = new Hull([
    [-21.6, -0.6, 0.02, 0.02, 0.02, 2], [-21.3, -0.58, 0.7, 0.62, 0.62, 2], [-20.2, -0.45, 1.5, 1.35, 1.3, 2.05], [-18.4, -0.2, 2.2, 2.05, 1.95, 2.1],
    [-16.2, 0, 2.62, 2.6, 2.45, 2.1], [-13.5, 0.05, 2.78, 2.78, 2.65, 2.1], [9, 0.05, 2.78, 2.78, 2.65, 2.1], [13.4, 0.55, 2.45, 2.4, 2.0, 2.1],
    [17.4, 1.35, 1.65, 1.65, 1.2, 2.1], [20.8, 2.05, 0.8, 0.9, 0.6, 2.1], [23.0, 2.45, 0.2, 0.26, 0.2, 2], [23.4, 2.5, 0.03, 0.04, 0.04, 2],
  ]);
  const N = 40, rings = hull.rings(60, N), low = (j) => j >= 23 && j < 37;
  b.use(skin, S.skin).loft(rings, { hole: (i, j) => low(j) });
  b.use(belly, S.skin).loft(rings, { hole: (i, j) => !low(j) });
  const R = { x: 0, y: 2.55, z: -6.6, c: 9.6, t: 0.14, i: 1.5 * DEG }, T = { x: 22, y: 1.5, z: 4.4, c: 3.2, t: 0.11, i: -1 * DEG };
  const parts = wingSet(group, b, R, T, solids, { color: skin, flapTo: 0.6, camber: 0.018 });
  Object.assign(parts, tailSet(group, b, [{ x: 0, y: 2.6, z: 13.2, c: 8.2, t: 0.12 }, { x: 0, y: 10.6, z: 18.6, c: 5.2, t: 0.11 }], [{ x: 0, y: 10.75, z: 18.6, c: 4.4, t: 0.1 }, { x: 8.8, y: 10.45, z: 21.6, c: 2.1, t: 0.09 }], solids, skin, belly));
  const jets = [[-12.8, 0.9, 1.4], [-7.0, 1.25, -1.6], [7.0, 1.25, -1.6], [12.8, 0.9, 1.4]];
  for (const [x, y, z] of jets) {
    const ring = (dz, k) => circle(1.28 * k, z + dz, 22, y - 1.35, x);
    b.use(skin, S.skin).loft([ring(-4.9, 0.94), ring(-4.75, 1), ring(-3.6, 1.06), ring(-1.6, 1), ring(-0.4, 0.8)]);
    b.use(0x9ea3a5, S.bare).loft([ring(-4.7, 0.86), ring(-4.94, 0.92), ring(-4.88, 0.98), ring(-4.7, 1.012)], { flip: false });
    b.use(0x0c0d0e, S.dark).loft([ring(-4.7, 0.87), ring(-3.9, 0.84), ring(-3.88, 0.02)], { flip: true });
    b.use(0x0c0d0e, S.dark).loft([ring(-0.5, 0.79), ring(-0.62, 0.66), ring(-0.62, 0.5)]);
    b.use(0x55595b, S.steel).loft([ring(-0.75, 0.6), ring(-0.4, 0.62), ring(0.7, 0.4), ring(1.5, 0.06)]);
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * 6.2832;
      b.beam([x + Math.cos(a) * 0.3, y - 1.35 + Math.sin(a) * 0.3, z - 3.92], [x + Math.cos(a + 0.12) * 1.06, y - 1.35 + Math.sin(a + 0.12) * 1.06, z - 3.92], 0.2, 0.03);
    }
    b.use(skin, S.skin).loft([[z - 3.4, 0.05], [z - 2.2, 0.2], [z + 0.6, 0.2], [z + 2.4, 0.04]].map(([pz, w]) => [[x + w, y - 0.4, pz], [x + w, y + 0.9, pz + 0.9], [x - w, y + 0.9, pz + 0.9], [x - w, y - 0.4, pz]]));
    solids.capsule(new V3(x, y - 1.35, z - 3.8), new V3(x, y - 1.35, z - 0.8), 1.3, { engine: 1 });
  }
  const legs = [], leg = (x, y, z, r, w, n) => {
    const gb = new Build(), g = new THREE.Group();
    gb.use(0x9ea3a5, S.steel).tube([0, 0, 0], [0, -1.5, 0], 0.2, 0.17, 10);
    for (let i = 0; i < n; i++) for (const o of [-0.42, 0.42]) wheel(gb, o, -1.6, (i - (n - 1) / 2) * 1.5, r, w);
    if (n > 1) gb.use(0x5b5f62, S.steel).box(0, -1.6, 0, 0.26, 0.26, n * 1.4);
    g.add(gb.mesh());
    g.position.set(x, y, z);
    group.add(g);
    legs.push([g, y]);
  };
  leg(0, -2.1, -16.4, 0.55, 0.36, 1);
  for (const s of [1, -1]) {
    const ring = (z, k) => Array.from({ length: 16 }, (_, i) => [s * 2.7 + Math.cos((i / 16) * 6.2832) * 0.95 * k, -1.9 + Math.sin((i / 16) * 6.2832) * 0.95 * k, z]);
    b.use(belly, S.skin).loft([ring(-4.6, 0.05), ring(-3.8, 0.6), ring(-2, 0.95), ring(3, 1), ring(5.4, 0.6), ring(6.6, 0.05)]);
    leg(s * 2.7, -2.0, 1.2, 0.68, 0.5, 3);
  }
  parts.gear = (k) => legs.forEach(([g, y]) => {
    g.visible = k > 0.03;
    g.position.y = y + (1 - k) * 1.5;
    g.scale.y = lerp(0.35, 1, k);
  });
  pane(group, hull.patch(-19.0, -17.35, 0.42, Math.PI - 0.42, 8, 20, 0.02));
  windows(hull, group, [-16.7], 0.5, 0.8, 0.12);
  b.use(skin, S.paint);
  const fr = frameKit(b);
  for (const a of [0.42, 0.95, 1.36, Math.PI - 1.36, Math.PI - 0.95, Math.PI - 0.42]) for (let i = 0; i < 5; i++) fr.beam(hull.point(lerp(-19.05, -17.3, i / 5), a, 0.03), hull.point(lerp(-19.05, -17.3, (i + 1) / 5), a, 0.03), 0.11);
  for (let i = 0; i < 14; i++) for (const z of [-19.05, -17.3]) fr.beam(hull.point(z, lerp(0.42, Math.PI - 0.42, i / 14), 0.03), hull.point(z, lerp(0.42, Math.PI - 0.42, (i + 1) / 14), 0.03), 0.11);
  // Roof hatches with handrails, aerials: things to duck behind
  b.use(0x5a6063, S.steel);
  const roof = (z) => hull.at(z)[0] + hull.at(z)[2];
  for (const z of [-14.6, 4, 11]) b.box(0, roof(z) + 0.02, z, 1.1, 0.08, 1.1);
  b.use(0xd0a526, S.fresh).box(0, roof(-14.6) + 0.07, -14.15, 0.5, 0.05, 0.08);
  for (const z of [-11, -2, 7.5]) {
    // Satellite domes and air scoops: streamlined, waist high, good cover
    const top = roof(z), hump = [[-1.75, 0.04, 0.04], [-1.5, 0.3, 0.34], [-1.0, 0.52, 0.74], [-0.4, 0.62, 0.92], [0.4, 0.62, 0.92], [1.1, 0.5, 0.72], [1.9, 0.26, 0.34], [2.5, 0.04, 0.05]];
    b.use(z === -2 ? 0xb9b8ae : 0x2c3338, S.skin).loft(hump.map(([dz, w, h]) => Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * 6.2832, c = Math.cos(a), sn = Math.sin(a);
      return [Math.sign(c) * Math.abs(c) ** 0.7 * w, top - 0.06 + (sn > 0 ? sn ** 0.7 * h : sn * 0.1), z + dz];
    })));
    solids.box(new V3(0, roof(z) + 0.4, z), new V3(0.56, 0.46, 1.2), null, { cover: 1 });
  }
  const art = sideArt(true);
  group.add(decal(hull.patch(6, -10, -0.1, 0.42, 16, 6), art), decal(hull.patch(-10, 6, Math.PI + 0.1, Math.PI - 0.42, 16, 6), art));
  const frames = fr.mesh();
  group.add(b.mesh(), frames);
  solids.capsule(new V3(0, 0, -13.6), new V3(0, 0.05, 9.4), 2.82, { hull: 1 });
  taperSolids(solids, hull, 9.4, 20.6, 6);
  taperSolids(solids, hull, -20.8, -13.6, 7);
  parts.beacon = [lamp(group, 0, 3.0, 1, 0xff2010, 0.18), lamp(group, 0, -2.9, -3, 0xff2010, 0.18)];
  parts.strobe = [lamp(group, 22.1, 1.55, 6, 0xffffff, 0.18), lamp(group, -22.1, 1.55, 6, 0xffffff, 0.18)];
  lamp(group, 22, 1.5, 4.8, 0x18ff50, 0.16);
  lamp(group, -22, 1.5, 4.8, 0xff2010, 0.16);
  return finish({
    kind: 'gannet', name: 'Gannet', group, solids, parts, hull, frames, jets,
    hooks: [
      { p: new V3(0, 3.2, 14.6), perch: new V3(0, 3.0, 9.4), via: new V3(1.5, 4.4, 12.5) },
      { p: new V3(0, -1.4, 14), perch: new V3(0, 3.0, 9.4), via: new V3(3.6, 1.4, 12.5) },
      { p: new V3(13, 2.0, 5.4), perch: new V3(11, 2.8, 3.0), via: new V3(13, 1.6, 8) },
      { p: new V3(-13, 2.0, 5.4), perch: new V3(-11, 2.8, 3.0), via: new V3(-13, 1.6, 8) },
      { p: new V3(20.4, 1.4, 6.6), perch: new V3(18, 2.0, 5.0), via: new V3(20.4, 1, 9) },
      { p: new V3(-20.4, 1.4, 6.6), perch: new V3(-18, 2.0, 5.0), via: new V3(-20.4, 1, 9) },
    ],
    hatch: new V3(0, 2.9, -14.4), eye: new V3(-0.7, 1.15, -16.6), size: 22,
  });
}

// ================================================================ Shrike
/** Dray's drones. Nobody aboard. */
export function makeShrike() {
  const group = new THREE.Group(), b = new Build();
  const hull = new Hull([[-2.4, 0, 0.02, 0.02, 0.02, 2], [-2.1, 0, 0.22, 0.2, 0.18, 2.2], [-1.2, 0.02, 0.36, 0.34, 0.26, 2.4], [0.6, 0.02, 0.4, 0.34, 0.28, 2.6], [1.7, 0, 0.26, 0.24, 0.22, 2.2], [2.0, 0, 0.12, 0.12, 0.12, 2]]);
  b.use(0x34393c, S.fresh).loft(hull.rings(20, 18));
  for (const s of [1, -1]) {
    panel(b, { x: 0, y: 0, z: -0.7, c: 2.3, t: 0.08 }, { x: s * 3.4, y: 0.05, z: 1.15, c: 0.8, t: 0.07 }, 0, 1, { camber: 0 });
    panel(b, { x: s * 3.35, y: -0.1, z: 1.1, c: 0.9, t: 0.08 }, { x: s * 3.45, y: 0.85, z: 1.5, c: 0.5, t: 0.08 }, 0, 1, { camber: 0, axis: 'y' });
    b.use(0x1a1c1e, S.fresh).tube([s * 1.5, -0.2, -0.9], [s * 1.5, -0.2, 0.7], 0.09, 0.09, 10).tube([s * 1.5, -0.2, -1.25], [s * 1.5, -0.2, -0.9], 0.01, 0.09, 10);
    b.use(0x34393c, S.fresh);
  }
  b.use(0x0a0b0c, S.glass).ball(0, -0.2, -1.75, 0.2, 12);
  group.add(b.mesh());
  const eye = lamp(group, 0, -0.22, -1.95, 0xff2010, 0.05);
  const p = propeller(0.8, 2);
  p.group.position.set(0, 0, 2.15);
  p.group.rotation.y = Math.PI;
  group.add(p.group);
  return { kind: 'shrike', group, prop: p, eye, size: 3.4 };
}

export const MAKERS = { pelican: makePelican, heron: makeHeron, gannet: makeGannet };
export { clamp, surfaceMaterial };
