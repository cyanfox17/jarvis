// Merrow: a container quay with an airstrip behind it. Dray's people run it now.
import { LAMP } from '../gfx/lamps.js';
import { THREE, V3, Q4, DEG, lerp } from '../core/math.js';
import { mulberry } from '../core/noise.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';

export const Y = 4; // quay level
export const QUAY_X = -3292;
export const CRANES = [4880, 4775, 4670, 4565, 4460].map((z, i) => ({ x: -3316, z, i }));
export const LOADER = { x: -3436, z: 4100 };
const PAINT = [0x2f5d78, 0xa8462a, 0x2f5d78, 0xb9b4a6, 0xa8462a];
const BOX = [0x8c2f22, 0x24506b, 0xb7892f, 0x3d6b4a, 0x9a9c98, 0x6e2a2a, 0x2b3f57, 0xb35a2a, 0x57656b, 0xc9c4b4];

/** Ship-to-shore gantry crane. Boom reaches out over the water (+x). */
function crane(b, x, z, hue, trolley) {
  b.push(x, Y, z);
  const hw = 9, gauge = 15, H = 34;
  b.use(hue, S.paint);
  for (const sz of [-hw, hw]) {
    for (const sx of [-gauge, gauge]) {
      b.use(0x2b2c2d, S.dark).box(sx, 1.1, sz, 2.2, 1.6, 6.4, { solid: true });
      for (const o of [-2.2, -0.8, 0.8, 2.2]) b.tube([sx - 0.5, 0.45, sz + o], [sx + 0.5, 0.45, sz + o], 0.45, 0.45, 10);
      b.use(hue, S.paint).beam([sx, 1.9, sz], [sx, H, sz], 1.5, 1.7, { solid: true });
      b.use(0xd0a526, S.paint).box(sx, 3.2, sz, 1.62, 0.5, 1.82);
    }
    b.use(hue, S.paint);
    b.beam([-gauge, 13, sz], [gauge, 13, sz], 1.2, 1.5, { solid: true });
    b.beam([-gauge, 14, sz], [gauge, H - 1, sz], 0.7);
    b.beam([gauge, H, sz], [gauge - 5, H + 24, sz * 0.42], 1.1, 1.1, { solid: true });
    b.beam([-gauge, H, sz], [gauge - 5, H + 23, sz * 0.42], 0.7, 0.7, { solid: true });
  }
  for (const sx of [-gauge, gauge]) {
    b.beam([sx, 4.4, -hw], [sx, 4.4, hw], 1.0, 1.2, { solid: true });
    b.beam([sx, H, -hw], [sx, H, hw], 1.4, 1.8, { solid: true });
  }
  b.beam([gauge - 5, H + 24, -4], [gauge - 5, H + 24, 4], 1.3, 1.3, { solid: true });
  // Twin box girder: back reach over the yard, boom out over the ship.
  for (const sz of [-3.1, 3.1]) b.box(12, H + 2.2, sz, 92, 2.3, 1.1, { solid: true });
  for (let i = 0; i <= 11; i++) b.box(-33 + i * 8.2, H + 1.4, 0, 0.5, 0.5, 6.2);
  for (const sz of [-3.1, 3.1]) {
    b.tube([gauge - 5, H + 23.6, sz * 1.2], [30, H + 3.4, sz], 0.16, 0.16, 6);
    b.tube([gauge - 5, H + 23.6, sz * 1.2], [53, H + 3.4, sz], 0.16, 0.16, 6);
    b.tube([gauge - 5, H + 23.6, sz * 1.2], [-30, H + 3.4, sz], 0.16, 0.16, 6);
  }
  // Walkway and rail
  b.use(0x4a4f52, S.steel).box(12, H + 3.45, 4.3, 92, 0.12, 1.3, { solid: true });
  for (let i = 0; i <= 23; i++) b.box(-34 + i * 4, H + 4, 4.9, 0.07, 1.1, 0.07);
  for (const y of [4.05, 4.5]) b.box(12, H + y, 4.9, 92, 0.06, 0.06);
  // Machinery house and driver's cab
  b.use(0xb9bcb8, S.sheet).box(-24, H + 6.6, 0, 13, 6, 7.4, { solid: true });
  b.use(0x2b2c2d, S.dark).box(-24, H + 9.8, 0, 13.4, 0.4, 7.8);
  const tx = trolley;
  b.use(0x2b2c2d, S.steel).box(tx, H + 0.6, 0, 6, 0.9, 7.2, { solid: true });
  b.use(0xc7c9c4, S.paint).box(tx + 4.2, H - 1.4, 0, 2.6, 2.7, 2.6, { solid: true });
  b.use(0x0d1418, S.glass).box(tx + 5.55, H - 1.5, 0, 0.08, 1.7, 2.3);
  // Ladder run up one leg
  b.use(0xd0a526, S.paint);
  for (let i = 0; i < 9; i++) b.box(-gauge - 1.1, 4 + i * 3.6, hw - 1.6 + (i % 2) * 1.2, 0.8, 0.12, 1.6);
  b.beam([-gauge - 1.1, 1, hw - 1.8], [-gauge - 1.1, H, hw - 1.8], 0.09);
  // Red obstruction lights
  b.use(0xff2a14, S.lamp).ball(gauge - 5, H + 25, 0, 0.35, 8).ball(57.8, H + 3.7, 0, 0.3, 8);
  b.glow(gauge - 5, H + 25, 0, [5, 0.5, 0.2], 1.1).glow(57.8, H + 3.7, 0, [5, 0.5, 0.2], 1.0);
  b.use(0xffe2b0, S.street);
  for (const lx of [-8, 8, 26, 44]) b.box(lx, H + 0.9, -3.8, 0.8, 0.18, 0.5).glow(lx, H + 0.6, -3.8, [4, 2.9, 1.7], 1.3, { kind: LAMP.street });
  b.pop();
}

/** The old ore loader: a lattice boom hanging out toward the strip. */
function loader(b) {
  const { x, z } = LOADER;
  b.push(x, Y, z);
  b.use(0x7a5a3c, S.paint);
  for (const [px, pz] of [[-5, -5], [5, -5], [5, 5], [-5, 5]]) b.beam([px, 0, pz], [px * 0.6, 27, pz * 0.6], 0.9, 0.9, { solid: true });
  for (const y of [7, 14, 21]) {
    const k = lerp(5, 3, y / 27);
    for (const s of [-1, 1]) {
      b.beam([-k, y, s * k], [k, y, s * k], 0.4);
      b.beam([s * k, y, -k], [s * k, y, k], 0.4);
      b.beam([-k, y - 6.5, s * k], [k, y, s * k * 0.94], 0.28);
      b.beam([s * k, y - 6.5, k], [s * k * 0.94, y, -k], 0.28);
    }
  }
  b.box(0, 27.4, 0, 8.4, 0.8, 8.4, { solid: true });
  b.truss([18, 29.6, 0], [-34, 33.4, 0], 3, 3, 13, 0.32);
  b.use(0x3a3d3f, S.steel).beam([18, 31.3, 0], [-34, 35.1, 0], 2.6, 0.16, { solid: true });
  b.use(0x7a5a3c, S.paint);
  b.beam([0, 27, 0], [-3, 44, 0], 0.9, 0.9, { solid: true });
  for (const s of [-1.3, 1.3]) {
    b.tube([-3, 44, 0], [-31, 34.9, s], 0.11, 0.11, 6);
    b.tube([-3, 44, 0], [16, 31.6, s], 0.11, 0.11, 6);
  }
  b.use(0x8a8d88, S.sheet).box(12, 32.8, 0, 9, 3.6, 5, { solid: true });
  b.use(0x8f3a24, S.sheet).box(-34.6, 33.4, 0, 1.6, 4.4, 3.6, { solid: true });
  b.use(0xff2a14, S.lamp).ball(-3, 44.6, 0, 0.35, 8);
  b.pop();
}

export function mast(b, x, z, h = 32) {
  b.push(x, Y, z);
  b.use(0x8b9092, S.steel).tube([0, 0, 0], [0, h, 0], 0.42, 0.2, 10, { solid: true });
  b.use(0x3a3d3f, S.steel).box(0, h, 0, 3.4, 0.3, 3.4, { solid: true });
  b.use(0xffd9a0, S.street);
  for (const [a, c] of [[1.8, 0], [-1.8, 0], [0, 1.8], [0, -1.8]]) b.box(a, h - 0.35, c, c ? 2.6 : 0.3, 0.5, c ? 0.3 : 2.6);
  b.glow(0, h - 0.5, 0, [5, 3.4, 1.9], 2.2, { kind: LAMP.street });
  b.pop();
}

export function hangar(b, x, z, w, d, h, hue, open, y = Y, ry = 0) {
  b.push(x, y, z, ry);
  const n = 14, arc = (r, y0) => Array.from({ length: n + 1 }, (_, i) => {
    const t = Math.PI * (i / n);
    return [Math.cos(t) * r, y0 + Math.sin(t) * (h - y0)];
  });
  const prof = [[w / 2, 0], ...arc(w / 2, h * 0.42), [-w / 2, 0]];
  b.use(hue, S.ribbed);
  for (let i = 0; i < prof.length - 1; i++) {
    const [x0, y0] = prof[i], [x1, y1] = prof[i + 1], nx = y1 - y0, ny = -(x1 - x0), l = Math.hypot(nx, ny);
    b.quad([x0, y0, d / 2], [x0, y0, -d / 2], [x1, y1, -d / 2], [x1, y1, d / 2], [nx / l, ny / l, 0]);
    b.quad([x0 * 0.985, y0 * 0.985, -d / 2], [x0 * 0.985, y0 * 0.985, d / 2], [x1 * 0.985, y1 * 0.985, d / 2], [x1 * 0.985, y1 * 0.985, -d / 2], [-nx / l, -ny / l, 0]);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, len = Math.hypot(x1 - x0, y1 - y0);
    if (b.solids) {
      const c = new V3(cx, cy, 0).applyMatrix4(b.mat);
      const q = new Q4().setFromRotationMatrix(b.mat).multiply(new Q4().setFromAxisAngle(new V3(0, 0, 1), Math.atan2(y1 - y0, x1 - x0)));
      b.solids.box(c, new V3(len / 2 + 0.1, 0.25, d / 2), q);
    }
  }
  // End walls: closed at the back, doors part-open at the front.
  const gable = (gz, dir) => {
    for (let i = 0; i < prof.length - 1; i++) {
      const [x0, y0] = prof[i], [x1, y1] = prof[i + 1];
      b.quad([x0, 0, gz], [x0, y0, gz], [x1, y1, gz], [x1, 0, gz], [0, 0, dir]);
      if (dir > 0) b.idx.splice(-6, 6, ...b.idx.slice(-6).reverse());
    }
  };
  gable(-d / 2, -1);
  b.solid(0, h / 2, -d / 2, w, h, 0.4);
  b.use(0x5b6266, S.ribbed);
  for (const s of [-1, 1]) {
    const dw = w * (open ? 0.24 : 0.5);
    b.box(s * (w / 2 - dw / 2 - 0.4), h * 0.31, d / 2, dw, h * 0.62, 0.3, { solid: true });
  }
  b.use(hue, S.ribbed).box(0, h * 0.78, d / 2 - 0.1, w * 0.8, h * 0.32, 0.25, { solid: true });
  b.use(0x24282a, S.concrete).box(0, 0.03, 0, w - 1, 0.08, d - 0.5);
  b.use(0xffd9a0, S.lamp).box(0, h * 0.63, d / 2 + 0.4, 5, 0.16, 0.3);
  b.pop();
}

export function tower(b, x, z, y = Y, ry = 0) {
  b.push(x, y, z, ry);
  b.use(0xb9b5aa, S.concrete).box(0, 3, 0, 22, 6, 13, { solid: true });
  b.use(0x10181c, S.glass).box(0, 3.6, 6.55, 18, 1.5, 0.1).box(0, 3.6, -6.55, 18, 1.5, 0.1);
  b.use(0x3a3d3f, S.plain).box(0, 6.15, 0, 22.6, 0.4, 13.6);
  b.use(0xc4c0b4, S.concrete).box(4, 14, 0, 6.4, 16, 6.4, { solid: true });
  b.use(0x8f3a24, S.paint).box(4, 21.4, 0, 6.8, 0.8, 6.8);
  const ring = (y, r) => Array.from({ length: 8 }, (_, i) => {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    return [4 + Math.cos(a) * r, y, -Math.sin(a) * r];
  });
  b.use(0xb9b5aa, S.concrete).loft([ring(21.8, 4.2), ring(23, 5.2), ring(24, 5.2)]);
  b.use(0x0d1a20, S.glass).loft([ring(24, 5.1), ring(26.8, 5.9)]);
  b.use(0x2f3336, S.plain).loft([ring(26.8, 6.4), ring(27.3, 6.4), ring(27.4, 0.1)]);
  b.solid(4, 24.6, 0, 11, 5.4, 11);
  for (let i = 0; i < 8; i++) {
    const p = ring(24, 5.12)[i], q = ring(26.8, 5.92)[i];
    b.beam(p, q, 0.18);
  }
  b.use(0x8b9092, S.steel).tube([4, 27.3, 0], [4, 37, 0], 0.14, 0.05, 6, { solid: true });
  b.tube([1.5, 27.3, 2], [1.5, 31, 2], 0.06, 0.03, 6);
  b.use(0xff2a14, S.lamp).ball(4, 37.1, 0, 0.3, 8).glow(4, 37.1, 0, [5, 0.5, 0.2], 1);
  b.pop();
}

/** Freighter alongside: something to land on, and more to swing from. */
function ship(b, x, z) {
  b.push(x, 0, z);
  const L = 168, B = 25, rings = [];
  for (let i = 0; i <= 22; i++) {
    const t = i / 22, zz = lerp(L / 2, -L / 2, t);
    const bow = Math.pow(Math.max(0, (t - 0.76) / 0.24), 1.7), stern = Math.pow(Math.max(0, (0.1 - t) / 0.1), 2);
    const w = (B / 2) * (1 - bow * 0.985) * (1 - stern * 0.24), fl = bow * 2.6, k = (B / 2) * (1 - Math.pow(bow, 0.6)) * (1 - stern * 0.55);
    rings.push([[w + fl * 0.5, 9.4 + fl, zz], [Math.max(0.05, k), 0.5, zz], [Math.max(0.05, k * 0.92), -4, zz], [-Math.max(0.05, k * 0.92), -4, zz], [-Math.max(0.05, k), 0.5, zz], [-w - fl * 0.5, 9.4 + fl, zz]]);
  }
  b.use(0x1d2c38, S.paint).loft(rings, { flip: true });
  b.use(0x7a2a20, S.paint).box(0, 0.6, 3, B + 0.1, 0.7, L * 0.74);
  b.use(0x53493f, S.steel).box(0, 9.1, 4, B - 0.6, 0.5, L * 0.86, { solid: true });
  b.solid(0, 3, 4, B, 12, L * 0.86);
  b.solid(0, 5, -L * 0.45, B * 0.5, 12, L * 0.09);
  // Bridge castle
  b.use(0xd2d1c8, S.paint).box(0, 17, L * 0.36, B - 5, 15.6, 15, { solid: true });
  b.box(0, 26.4, L * 0.35, B + 1, 3.2, 9, { solid: true });
  b.use(0x0d1a20, S.glass).box(0, 26.7, L * 0.35 - 4.56, B - 1, 1.5, 0.1);
  for (let i = 0; i < 4; i++) b.box(0, 12.6 + i * 3.4, L * 0.36 - 7.55, B - 8, 1, 0.1);
  b.use(0xa8462a, S.paint).box(-2, 30.4, L * 0.41, 6, 6, 6, { solid: true });
  b.use(0x8b9092, S.steel).tube([0, 28, L * 0.33], [0, 41, L * 0.33], 0.3, 0.12, 8, { solid: true });
  b.beam([-4, 36, L * 0.33], [4, 36, L * 0.33], 0.2);
  b.tube([0, 11, -L * 0.42], [0, 25, -L * 0.42], 0.35, 0.18, 8, { solid: true });
  b.use(0xffd9a0, S.lamp).box(0, 24.4, L * 0.35 - 4.7, 0.5, 0.3, 0.2).box(-6, 24.4, L * 0.35 - 4.7, 0.5, 0.3, 0.2).box(6, 24.4, L * 0.35 - 4.7, 0.5, 0.3, 0.2);
  b.pop();
}

export function buildHarbour(world) {
  const { scene, solids } = world, rnd = mulberry(812), b = new Build(solids);
  b.lamps = world.lamps;
  // Quay wall and deck
  b.use(0x8b8880, S.concrete);
  b.box(QUAY_X - 32, Y - 9.96, 4250, 64, 20, 2330, { solid: true });
  b.use(0x5d5b56, S.concrete).box(QUAY_X - 0.6, Y + 0.18, 4250, 1.2, 0.4, 2330);
  b.use(0x2b2c2d, S.steel);
  for (const rx of [-15, 15]) b.box(-3316 + rx, Y + 0.09, 4560, 0.16, 0.12, 900);
  for (let i = 0; i < 48; i++) {
    const z = 3130 + i * 47;
    b.use(0x141414, S.rubber).box(QUAY_X + 0.7, Y - 2.6, z, 1.3, 4.2, 1.6);
    b.use(0xd0a526, S.paint).tube([QUAY_X - 1.6, Y, z + 12], [QUAY_X - 1.6, Y + 0.7, z + 12], 0.32, 0.4, 10);
  }
  // Apron and taxiway
  b.use(0x6f6d68, S.concrete).box(-3620, Y + 0.02, 4560, 150, 0.08, 420);
  b.box(-3560, Y + 0.03, 4990, 80, 0.08, 34);
  // Container yard, haul road and the apron under the ore loader
  b.use(0x7b7871, S.concrete).box(-3378, Y + 0.012, 4720, 110, 0.06, 660);
  b.box(-3420, Y + 0.02, 4100, 90, 0.06, 130);
  b.use(0xc9c6ba, S.plain);
  for (let i = 0; i < 40; i++) b.box(-3397, Y + 0.05, 4410 + i * 16, 0.2, 0.03, 7);

  for (const c of CRANES) crane(b, c.x, c.z, PAINT[c.i], [30, -4, 38, 14, 24][c.i]);
  loader(b);
  for (const [x, z, h] of [[-3352, 4828, 34], [-3352, 4722, 34], [-3352, 4617, 34], [-3352, 4512, 34], [-3362, 4390, 36], [-3372, 4310, 36], [-3388, 4230, 38], [-3408, 4160, 36], [-3352, 4960, 34], [-3700, 4770, 26], [-3700, 4560, 26], [-3700, 4380, 26]]) mast(b, x, z, h);
  hangar(b, -3705, 4690, 46, 40, 17, 0x7d8a86, true);
  hangar(b, -3705, 4610, 46, 40, 17, 0x7d8a86, false);
  hangar(b, -3702, 4500, 60, 48, 21, 0x8f9a93, true);
  tower(b, -3650, 4400);
  // Sheds along the yard
  for (let i = 0; i < 4; i++) {
    const z = 4930 - i * 118;
    b.push(-3412, Y, z);
    b.use([0x7e7468, 0x5e6f75, 0x84796a, 0x6d7f78][i], S.ribbed).box(0, 4.4, 0, 26, 8.8, 62, { solid: true, skip: 'y-' });
    b.use(0x5a5f61, S.sheet);
    b.quad([13.6, 8.7, 31.5], [13.6, 8.7, -31.5], [0, 12.4, -31.5], [0, 12.4, 31.5], [0.26, 0.96, 0]);
    b.quad([0, 12.4, 31.5], [0, 12.4, -31.5], [-13.6, 8.7, -31.5], [-13.6, 8.7, 31.5], [-0.26, 0.96, 0]);
    b.solid(0, 10, 0, 18, 3.4, 62);
    b.use(0x84796a, S.ribbed);
    for (const s of [-1, 1]) {
      const v = [[13, 8.8, s * 31], [0, 12.3, s * 31], [-13, 8.8, s * 31]].map((p) => b.vert(...p, 0, 0, s));
      b.idx.push(...(s > 0 ? v : v.reverse()));
    }
    b.use(0x3c4346, S.ribbed);
    for (let k = 0; k < 4; k++) b.box(13.05, 2.6, -22 + k * 15, 0.12, 5, 5.6);
    b.use(0xffd9a0, S.lamp);
    for (let k = 0; k < 4; k++) b.box(13.4, 5.7, -22 + k * 15, 0.5, 0.14, 0.5);
    b.pop();
  }
  // Fuel farm
  for (let i = 0; i < 5; i++) {
    const x = -3760 + (i % 2) * 24, z = 4300 - Math.floor(i / 2) * 26;
    b.use(0xc4c5be, S.paint).tube([x, Y, z], [x, Y + 11, z], 9, 9, 28, { caps: true });
    solids.box(new V3(x, Y + 5.5, z), new V3(7.6, 5.5, 7.6));
    b.use(0x8f3a24, S.paint).tube([x, Y + 10.2, z], [x, Y + 10.8, z], 9.06, 9.06, 28, { caps: false });
  }
  // Perimeter fence on the landward side
  b.use(0x8b9092, S.steel);
  for (let i = 0; i < 60; i++) b.box(-3800, Y + 1.3, 3330 + i * 30, 0.1, 2.6, 0.1);
  for (const y of [0.6, 1.4, 2.2]) b.box(-3800, Y + y, 4215, 0.05, 0.05, 1770);
  ship(b, QUAY_X + 15.5, 4650);
  const mesh = b.mesh();
  scene.add(mesh);

  // Containers: one instanced mesh, one collision box per stack.
  const cb = new Build();
  cb.use(0xffffff, S.ribbed).box(0, 0, 0, 2.44, 2.59, 12.19);
  cb.use(0xb8b8b8, S.paint);
  for (const x of [-1.2, 1.2]) for (const z of [-6.07, 6.07]) cb.box(x, 0, z, 0.16, 2.64, 0.16);
  for (const y of [-1.25, 1.25]) for (const x of [-1.2, 1.2]) cb.box(x, y, 0, 0.14, 0.14, 12.2);
  const list = [];
  const stack = (x, y, z, n, turn = 0) => {
    for (let i = 0; i < n; i++) list.push([x + (rnd() - 0.5) * 0.06, y + 1.32 + i * 2.62, z + (rnd() - 0.5) * 0.1, turn]);
    const q = new Q4().setFromAxisAngle(new V3(0, 1, 0), turn);
    solids.box(new V3(x, y + n * 1.31, z), new V3(1.24, n * 1.31, 6.1), q);
  };
  for (let r = 0; r < 34; r++) {
    const z = 4990 - r * 13.6;
    if (r % 8 === 7) continue;
    for (let c = 0; c < 7; c++) {
      const n = Math.max(0, Math.round(1.2 + 3 * Math.sin(r * 0.7 + c * 0.9) + rnd() * 2.2));
      if (n > 0) stack(-3345 - c * 2.62 - (c > 3 ? 4 : 0), Y, z, Math.min(5, n));
    }
  }
  for (let r = 0; r < 7; r++) for (let c = 0; c < 9; c++) {
    const n = 2 + ((rnd() * 4) | 0);
    stack(QUAY_X + 15.5 - 10.5 + c * 2.62, 9.35, 4650 - 58 + r * 13.4, n);
  }
  const boxes = new THREE.InstancedMesh(cb.geometry(), surfaceMaterial(), list.length), m = new THREE.Matrix4(), col = new THREE.Color();
  list.forEach(([x, y, z, t], i) => {
    m.makeRotationY(t).setPosition(x, y, z);
    boxes.setMatrixAt(i, m);
    boxes.setColorAt(i, col.set(BOX[(rnd() * BOX.length) | 0]).multiplyScalar(0.75 + rnd() * 0.4));
  });
  boxes.castShadow = boxes.receiveShadow = true;
  boxes.computeBoundingSphere();
  scene.add(boxes);

  // Hanging loads that sway on the crane wires.
  const loads = [];
  CRANES.forEach((c, i) => {
    if (i === 1 || i === 4) return;
    const lb = new Build();
    lb.use(0xd0a526, S.paint).box(0, 0, 0, 2.5, 0.6, 9);
    lb.use(BOX[i * 2], S.ribbed).box(0, -1.7, 0, 2.44, 2.59, 12.19);
    lb.use(0x1a1a1a, S.steel);
    for (const x of [-1, 1]) for (const z of [-3, 3]) lb.tube([x, 0.2, z], [x * 1.6, 17, z * 0.6], 0.045, 0.045, 5, { caps: false });
    const mesh2 = lb.mesh();
    const g = new THREE.Group();
    mesh2.position.y = -17;
    g.add(mesh2);
    g.position.set(c.x + [30, -4, 38, 14, 24][i], Y + 34.4, c.z);
    scene.add(g);
    const solid = solids.box(new V3(g.position.x, Y + 34.4 - 18.4, c.z), new V3(1.3, 1.8, 6.1));
    loads.push({ g, solid, k: i * 1.7 });
  });
  world.tick.push((t) => {
    for (const l of loads) {
      const a = Math.sin(t * 0.62 + l.k) * 0.025, c = Math.cos(t * 0.51 + l.k) * 0.02;
      l.g.rotation.set(c, 0, a);
      l.solid.c.set(l.g.position.x + Math.sin(a) * 18.4, l.g.position.y - 18.4, l.g.position.z - Math.sin(c) * 18.4);
    }
  });
  return { mesh, boxes };
}
export { DEG };
