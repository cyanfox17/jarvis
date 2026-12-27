// Everything built outside the harbour: the Storr bridge, sea stacks, lighthouses, runway
// lighting, the relief camps, and the villages.
import { THREE, V3, Q4, DEG, clamp, lerp } from '../core/math.js';
import { mulberry, makeNoise } from '../core/noise.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';
import { patch } from '../gfx/air.js';
import { LAMP } from '../gfx/lamps.js';
import { hangar, tower, mast } from './harbour.js';
import { BRIDGE, GORGE, STACKS, STRIPS, TOWNS, LIGHTHOUSES, KNOLLS, bearing } from './layout.js';

const WARM = [4.2, 2.6, 1.3], RED = [5, 0.45, 0.2], WHITE = [4, 3.7, 3.2], GREEN = [0.5, 4.2, 1.6], STREET = { kind: LAMP.street };

/** Same lava flows as the cliffs, with bird lime on the ledges, weed at the tide line, turf on top. */
export function rockMaterial(rock) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  patch(m, 'rock', (sh) => {
    sh.uniforms.uRock = { value: rock };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp, vWn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.)).xyz; vWn = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp, vWn; uniform sampler2D uRock; float rkR;')
      .replace('#include <color_fragment>', /* glsl */ `
      vec3 gN0 = normalize(vWn), bw = pow(abs(gN0), vec3(5.));
      bw /= bw.x + bw.y + bw.z;
      vec4 m2 = texture2D(uNoise, vWp.xz * .013 + vWp.y * .004), m3 = texture2D(uNoise, vec2((vWp.x + vWp.z) * .031, vWp.y * .009));
      float by = vWp.y + (m2.r - .5) * 22.;
      vec4 bands = texture2D(uNoise, vec2(by * .0061, .37)), fine = texture2D(uNoise, vec2(by * .041, .71));
      vec3 dd = vec3(0.); float rH = 0.;
      for (int i = 0; i < 2; i++) {
        vec3 q = vWp * (i == 0 ? vec3(.025, .038, .025) : vec3(.13, .19, .13));
        vec3 a = texture2D(uRock, q.zy).rgb, b = texture2D(uRock, q.xz).rgb, c = texture2D(uRock, q.xy).rgb;
        dd += vec3(0., a.g - .5, a.r - .5) * bw.x + vec3(b.r - .5, 0., b.g - .5) * bw.y + vec3(c.r - .5, c.g - .5, 0.) * bw.z;
        rH += (a.b * bw.x + b.b * bw.y + c.b * bw.z) * .5;
      }
      dd.y += (fine.r - .5) * .9;
      vec3 rkN = normalize(gN0 + dd * 1.4);
      vec3 rk = mix(vec3(.052, .047, .043), vec3(.16, .14, .122), clamp(rH * .85 + (bands.r - .5) * 1.1 + (fine.g - .5) * .6, 0., 1.));
      rk = mix(rk, vec3(.17, .115, .062), smoothstep(.52, .72, m2.b * .6 + bands.b * .4) * .35);
      rk *= mix(.55, 1.12, smoothstep(.42, .62, bands.g * .65 + fine.g * .35)) * mix(.55, 1., smoothstep(0., .5, rH));
      float lime = smoothstep(.5, .72, m3.b * .7 + fine.b * .45) * smoothstep(10., 34., vWp.y) * (.35 + .65 * smoothstep(.35, .6, rH));
      rk = mix(rk, vec3(.4, .39, .36), lime * .34);
      float tide = 1. - smoothstep(1., 7., vWp.y + (m2.g - .5) * 5.);
      rk *= mix(1., .34, tide);
      float top = smoothstep(.62, .8, gN0.y + (m2.g - .5) * .3) * smoothstep(14., 26., vWp.y);
      rk = mix(rk, mix(vec3(.12, .12, .04), vec3(.055, .09, .022), m2.r) * (.6 + .8 * rH), top);
      rkN = normalize(mix(rkN, gN0, top * .7));
      rkR = mix(mix(.92, .38, tide), 1., top);
      diffuseColor.rgb = rk;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rkR;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * rkN);');
  });
  return m;
}

/** Sea stacks: blocky basalt columns. The collision boxes follow the same outline as the mesh. */
function stacks(world, mat) {
  const { n3 } = makeNoise(77), rnd = mulberry(55), K = 0.80;
  world.stacks = [];
  for (const s of STACKS) {
    const seg = 60, rows = 40, pos = [], idx = [], turn = rnd() * 1.5, lean = [(rnd() - 0.5) * 0.16, (rnd() - 0.5) * 0.16];
    const waist = 0.05 + rnd() * 0.42, slim = 0.42 + rnd() * 0.3, tip = [(rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.7], steps = 5, off = Array.from({ length: steps + 1 }, () => [(rnd() - 0.5) * 0.26, (rnd() - 0.5) * 0.26, 0.86 + rnd() * 0.26]);
    const level = (h) => {
      // Radius and centre at height h (0 bottom, 1 top): a wide foot, a waist, a blunt head.
      const k = clamp(h) * steps, i = Math.min(steps - 1, Math.floor(k)), f = k - i, a = off[i], b = off[i + 1];
      const body = lerp(0.98, slim, Math.pow(clamp(h), 1.3)) - waist * Math.sin(clamp(h) * Math.PI) * 0.35 + 0.13 * Math.exp(-h * 14);
      return [s.x + lean[0] * s.h * h + lerp(a[0], b[0], f) * s.r, s.z + lean[1] * s.h * h + lerp(a[1], b[1], f) * s.r, s.r * body * lerp(a[2], b[2], f)];
    };
    const outline = (t) => {
      const sq = (a) => K / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      return Math.max(sq(t), sq(t + Math.PI / 4)); // two squares, an eighth of a turn apart
    };
    for (let j = 0; j <= rows; j++) {
      const h = j <= rows - 6 ? j / (rows - 6) : 1, inner = j <= rows - 6 ? 1 : 1 - (j - rows + 6) / 6, y = lerp(-14, s.h, h);
      const [cx, cz, r] = level(Math.max(0, y / s.h));
      for (let i = 0; i <= seg; i++) {
        const t = ((i % seg) / seg) * Math.PI * 2, c = Math.cos(t), si = Math.sin(t);
        const flute = n3(c * 5.5 + s.x, y * 0.012, si * 5.5) * 0.1, chunk = n3(c * 2.2 + s.z, y * 0.045, si * 2.2) * 0.16, ledge = Math.sin(y * 0.42 + n3(c, y * 0.03, si) * 4) * 0.014;
        const q = r * outline(t + turn) * (0.98 + flute + chunk + ledge) * inner;
        const dome = inner < 1 ? (1 - inner * inner) * s.r * 0.16 + n3(c * q * 0.05, s.x, si * q * 0.05) * 2.2 : 0;
        const slant = clamp(h * 1.6 - 0.6) * q * (c * tip[0] + si * tip[1]); // a broken, sloping head
        pos.push(cx + c * q - s.x, y + dome + slant, cz + si * q - s.z);
        if (i < seg && j < rows) {
          const a = j * (seg + 1) + i, b = a + seg + 1;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Close the seam in the normals
    const N = g.attributes.normal;
    for (let j = 0; j <= rows; j++) {
      const a = j * (seg + 1), b = a + seg, v = new V3(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize();
      N.setXYZ(a, v.x, v.y, v.z);
      N.setXYZ(b, v.x, v.y, v.z);
    }
    const m = new THREE.Mesh(g, mat);
    m.position.set(s.x, 0, s.z);
    m.castShadow = m.receiveShadow = true;
    world.scene?.add(m);
    const levels = 5;
    for (let i = 0; i < levels; i++) {
      const y0 = (i / levels) * s.h - (i ? 0 : 14), y1 = ((i + 1) / levels) * s.h, [cx, cz, r] = level((i + 0.5) / levels);
      for (const e of [0, Math.PI / 4]) world.solids.box(new V3(cx, (y0 + y1) / 2, cz), new V3(r * K, (y1 - y0) / 2, r * K), new Q4().setFromAxisAngle(new V3(0, 1, 0), turn + e), { rock: true });
    }
    world.stacks.push({ ...s });
  }
}

/** Storr bridge: a road slung between two tunnels, 92 m over the gorge. */
function bridge(world, b) {
  const cx = GORGE.x(BRIDGE.z), D = BRIDGE.deck, T = BRIDGE.tower, half = BRIDGE.spanHalf, W = 4.6;
  const cliff = (dir, y) => {
    let x = cx + dir * half;
    while (Math.min(world.bed(x, -7), world.bed(x, 7)) < y && Math.abs(x - cx) < 420) x += dir;
    return x;
  };
  const ends = [cliff(-1, D), cliff(1, D)], x0 = ends[0] - 6, x1 = ends[1] + 6, len = x1 - x0;
  world.bridge = { x: cx, x0, x1, deck: D, gantry: D - 10.4 };
  const cuts = Math.ceil(len / 40);
  for (let i = 0; i < cuts; i++) {
    const a = x0 + (i / cuts) * len, c = a + len / cuts / 2, l = len / cuts;
    b.use(0x3f4243, S.concrete).box(c, D - 0.25, 0, l, 0.5, W * 2 - 0.4, { solid: true });
    b.use(0xa8a49a, S.concrete);
    for (const s of [-1, 1]) {
      b.box(c, D + 0.12, s * (W - 1), l, 0.24, 1);
      b.use(0x7c3a2a, S.paint);
      for (const y of [1.35, -2.5]) b.box(c, D + y, s * W, l, 0.42, 0.42, { solid: true });
      b.box(c, D + 0.62, s * (W - 0.1), l, 0.08, 0.08);
      b.box(c, D + 0.98, s * (W - 0.1), l, 0.08, 0.08);
      b.solid(c, D + 0.3, s * W, l, 2.2, 0.3);
      b.use(0xa8a49a, S.concrete);
    }
    b.use(0x7c3a2a, S.paint).box(c, D - 2.5, 0, l, 0.3, 0.3, { solid: true });
  }
  b.use(0xc9c6ba, S.plain);
  for (let x = x0 + 4; x < x1; x += 7) b.box(x, D + 0.015, 0, 3, 0.02, 0.14);
  // Stiffening trusses and floor beams
  b.use(0x7c3a2a, S.paint);
  const bays = Math.round(len / 8);
  for (let i = 0; i <= bays; i++) {
    const x = x0 + (i / bays) * len, n = x + len / bays, up = i & 1;
    for (const s of [-1, 1]) {
      b.box(x, D - 0.6, s * W, 0.28, 3.7, 0.28);
      if (i < bays) b.beam([x, D + (up ? 1.3 : -2.5), s * W], [n, D + (up ? -2.5 : 1.3), s * W], 0.2);
    }
    b.box(x, D - 2.45, 0, 0.3, 0.36, W * 2);
    if (i < bays && i % 2 === 0) b.beam([x, D - 2.5, -W], [n, D - 2.5, W], 0.16);
  }
  // Towers on piers
  for (const s of [-1, 1]) {
    const x = cx + s * half;
    b.use(0x8b877d, S.concrete).box(x, -12, 0, 17, 40, 27, { solid: true });
    b.box(x, 8.6, 0, 18.5, 1.4, 28.5, { solid: true });
    for (const e of [-1, 1]) {
      b.use(0x7c3a2a, S.paint).beam([x, 8, e * 8.2], [x, T, e * 6.1], 3.0, 2.2, { solid: true });
      b.use(0x55281d, S.paint).box(x, T + 0.5, e * 6.1, 4.2, 1, 3.2, { solid: true });
      b.use(0xff2a14, S.lamp).ball(x, T + 1.6, e * 6.1, 0.4, 8);
      b.glow(x, T + 1.6, e * 6.1, RED, 1.4);
    }
    b.use(0x7c3a2a, S.paint);
    const legZ = (y) => lerp(8.2, 6.1, (y - 8) / (T - 8));
    for (const y of [38, 65, D - 4.2, 122, 146, T - 2]) b.box(x, y, 0, 1.9, 2.4, legZ(y) * 2, { solid: true });
    const xs = [10, 38, 65, D - 4.2];
    for (let i = 0; i < 3; i++) for (const e of [-1, 1]) b.beam([x, xs[i] + 1, -e * legZ(xs[i])], [x, xs[i + 1] - 1, e * legZ(xs[i + 1])], 0.7);
    for (const [a, c] of [[122, 146], [146, T - 2]]) for (const e of [-1, 1]) b.beam([x, a + 1, -e * legZ(a)], [x, c - 1, e * legZ(c)], 0.6);
  }
  // Main cables and hangers
  const cable = (x) => {
    const d = Math.abs(x - cx);
    if (d <= half) return D + 6 + (T - D - 6) * (d / half) ** 2;
    const e = x < cx ? x0 + 4 : x1 - 4, k = (d - half) / (Math.abs(e - cx) - half);
    return lerp(T, D + 1.5, k) - Math.sin(clamp(k) * Math.PI) * 3;
  };
  for (const s of [-1, 1]) {
    b.use(0x55281d, S.paint);
    let px = x0 + 4;
    while (px < x1 - 5) {
      const n = Math.min(x1 - 4, px + 11);
      b.tube([px, cable(px), s * 5.6], [n, cable(n), s * 5.6], 0.3, 0.3, 8, { caps: false, solid: true });
      px = n;
    }
    b.use(0x3a3d3f, S.steel);
    for (let x = cx - Math.floor((cx - x0) / 8) * 8; x < x1; x += 8) {
      const y = cable(x);
      if (y > D + 3 && Math.abs(Math.abs(x - cx) - half) > 4) b.beam([x, D + 1.3, s * 5.1], [x, y, s * 5.55], 0.09);
    }
  }
  // Lamps on the parapet, alternate sides
  for (let i = 0, x = x0 + 22; x < x1 - 10; x += 34, i++) {
    const s = i & 1 ? 1 : -1;
    b.use(0x3a3d3f, S.steel).tube([x, D, s * 4.1], [x, D + 6.4, s * 4.1], 0.09, 0.06, 6).beam([x, D + 6.4, s * 4.1], [x, D + 6.6, s * 2.7], 0.08);
    b.use(0xffd9a0, S.street).box(x, D + 6.5, s * 2.7, 0.3, 0.12, 0.7);
    b.glow(x, D + 6.4, s * 2.7, WARM, 1.3, STREET);
  }
  // The painters' gantry: a cradle slung under the deck, right over the middle of the channel.
  const gy = world.bridge.gantry;
  b.use(0x9a9d98, S.steel).box(cx, gy, 0, 44, 0.16, 3.2, { solid: true });
  b.use(0xd0a526, S.paint);
  for (const s of [-1, 1]) {
    b.box(cx, gy - 0.3, s * 1.6, 44, 0.4, 0.16);
    b.box(cx, gy + 1.05, s * 1.6, 44, 0.07, 0.07);
    b.box(cx, gy + 0.55, s * 1.6, 44, 0.05, 0.05);
    for (let i = 0; i <= 22; i++) b.box(cx - 22 + i * 2, gy + 0.5, s * 1.6, 0.06, 1.1, 0.06);
  }
  b.use(0x3a3d3f, S.steel);
  for (const x of [-21, -7, 7, 21]) for (const s of [-1, 1]) b.tube([cx + x, gy, s * 1.5], [cx + x, D - 2.4, s * 4.4], 0.06, 0.06, 5);
  // Scaffold from the parapet down to it, either side of the west end: wide enough to jump onto
  for (const s of [-1, 1]) {
    const x0 = cx - 19, z1 = s * 11.2;
    b.use(0x9a9d98, S.steel).box(x0, D - 5.2, s * 8.1, 7, 0.16, 6.2, { solid: true }).box(x0, gy, s * 6.6, 7, 0.16, 9.2, { solid: true });
    b.use(0xc7662a, S.cloth).box(x0, D - 1, z1, 7, 8.4, 0.08, { solid: true }).box(x0, gy + 0.62, z1, 7, 1.1, 0.06, { solid: true });
    b.use(0xd0a526, S.paint);
    for (const y of [D + 3.2, D + 0.9, D - 1.6, D - 4.1, gy + 1.25]) b.box(x0, y, z1 + s * 0.08, 7.1, 0.07, 0.07);
    for (const x of [-22.4, -15.6]) b.tube([cx + x, gy, z1 + s * 0.08], [cx + x, D + 3.6, z1 + s * 0.08], 0.06, 0.06, 5).tube([cx + x, gy, s * 5.1], [cx + x, D - 2.4, s * 5.1], 0.06, 0.06, 5).beam([cx + x, D - 2.5, s * 4.6], [cx + x, D - 2.5, z1], 0.16);
  }
  b.use(0xc9822a, S.paint).box(cx + 15, gy + 0.55, 0.7, 1.4, 0.9, 0.9, { solid: true }).box(cx - 16, gy + 0.4, -0.8, 0.8, 0.6, 0.6, { solid: true });
  b.use(0xffd9a0, S.street).box(cx - 21.6, gy + 1.5, 0, 0.3, 0.3, 0.3).box(cx + 21.6, gy + 1.5, 0, 0.3, 0.3, 0.3);
  b.glow(cx - 21.6, gy + 1.5, 0, WARM, 1, STREET).glow(cx + 21.6, gy + 1.5, 0, WARM, 1, STREET);
  // Tunnel mouths
  for (const s of [-1, 1]) {
    const face = s < 0 ? ends[0] + 9 : ends[1] - 9, back = cliff(s, D + 14) + s * 5, c = (face + back) / 2, l = Math.abs(back - face);
    b.use(0x938f84, S.concrete);
    for (const e of [-1, 1]) b.box(c, D + 2, e * 7.6, l, 17, 4.6, { solid: true });
    b.box(c, D + 9.2, 0, l, 3.4, 19.8, { solid: true });
    b.box(face + s * 0.4, D + 11.6, 0, 1.2, 1.6, 21, { solid: true });
    b.box(c, D - 4, 0, l, 6.6, 19.8, { solid: true });
    b.use(0x0b0b0b, S.plain).box(face + s * 7, D + 3.6, 0, 0.2, 8, 10.8, { solid: true });
    b.use(0xffc27a, S.lamp).box(face + s * 3, D + 7.2, 0, 1.6, 0.14, 0.5);
    b.glow(face + s * 2, D + 7, 0, WARM, 1.8);
    b.use(0x7b7871, S.concrete).box(c, D + 0.02, 0, l, 0.1, 9);
  }
  // A parked works van, so the deck has some scale
  van(b, cx - 104, D + 0.02, 1.6, Math.PI / 2, 0xc9c6ba);
}

/** Small van or pickup; front faces -z. */
export function van(b, x, y, z, ry, hue, open = false) {
  b.push(x, y, z, ry);
  b.use(hue, S.fresh).box(0, 0.86, 0.1, 1.86, 0.7, 4.6, { solid: true });
  if (open) {
    b.box(0, 1.5, -0.7, 1.74, 0.75, 1.5, { solid: true });
    b.use(0x4a3c2c, S.wood).box(0, 1.24, 1.35, 1.7, 0.08, 2);
    b.use(0xb7892f, S.cloth).box(-0.3, 1.55, 1.2, 0.9, 0.6, 1.0).box(0.45, 1.5, 1.7, 0.6, 0.5, 0.7);
  } else b.box(0, 1.65, 0.55, 1.8, 1.0, 3.5, { solid: true });
  b.use(0x0d1418, S.glass).box(0, 1.58, open ? -1.46 : -1.24, 1.6, 0.6, 0.06);
  for (const s of [-1, 1]) b.box(s * (open ? 0.88 : 0.91), 1.62, open ? -0.7 : -0.62, 0.04, 0.5, 1.0);
  b.use(0x1a1a1a, S.rubber);
  for (const s of [-1, 1]) for (const wz of [-1.45, 1.55]) b.tube([s * 0.72, 0.36, wz], [s * 0.98, 0.36, wz], 0.37, 0.37, 14);
  b.use(0xffe9c8, S.lamp).box(-0.66, 0.95, -2.21, 0.26, 0.16, 0.05).box(0.66, 0.95, -2.21, 0.26, 0.16, 0.05);
  b.use(0x8a1208, S.paint).box(-0.7, 0.98, 2.41, 0.2, 0.2, 0.05).box(0.7, 0.98, 2.41, 0.2, 0.2, 0.05);
  b.pop();
}

function lighthouse(world, b, { x, z }, i) {
  const y = world.bed(x, z);
  b.push(x, y - 1.5, z);
  b.use(0xd9d6cb, S.concrete).tube([0, 0, 0], [0, 21, 0], 3.5, 2.3, 24, { solid: true });
  b.use(0x9c2f22, S.paint).tube([0, 8, 0], [0, 13, 0], 3.1, 2.8, 24, { caps: false });
  b.use(0x2f3336, S.steel).tube([0, 21, 0], [0, 21.5, 0], 3.4, 3.4, 20);
  b.use(0x0d1a20, S.glass).tube([0, 21.5, 0], [0, 24.4, 0], 1.8, 1.8, 14, { caps: false });
  b.use(0x9c2f22, S.paint).tube([0, 24.4, 0], [0, 26, 0], 2.2, 0.2, 16);
  b.use(0xfff0c8, S.lamp).ball(0, 23, 0, 0.7, 10);
  b.use(0xd9d6cb, S.concrete).box(8, 3, 0, 9, 5, 6, { solid: true });
  gable(b, 8, 5.5, 0, 9.6, 2.4, 6.8, 0x3b3d3e, S.sheet, 0xd9d6cb);
  b.glow(0, 23, 0, [5, 4.4, 3.2], 1.6, { kind: LAMP.beam, phase: i * 2.1, rate: 0.72 });
  b.pop();
}

/** Pitched roof with its end walls; ridge runs along z. */
function gable(b, x, y, z, w, h, d, roof, surf, wall) {
  const hw = w / 2, hd = d / 2, l = Math.hypot(h, hw), nx = h / l, ny = hw / l, t = 0.22;
  b.use(roof, surf);
  for (const s of [-1, 1]) {
    const A = [x + s * (hw + 0.35), y - 0.35 * (h / hw), z + hd + 0.3], B = [x + s * (hw + 0.35), y - 0.35 * (h / hw), z - hd - 0.3], C = [x, y + h, z - hd - 0.3], E = [x, y + h, z + hd + 0.3];
    const up = (p) => [p[0] + s * nx * t, p[1] + ny * t, p[2]], n = [s * nx, ny, 0];
    if (s > 0) b.quad(up(A), up(B), up(C), up(E), n);
    else b.quad(up(E), up(C), up(B), up(A), n);
    if (s > 0) b.quad(B, A, E, C, [-n[0], -n[1], 0]);
    else b.quad(C, E, A, B, [-n[0], -n[1], 0]);
    b.quad(...(s > 0 ? [A, up(A), up(E), E] : [E, up(E), up(A), A]), [0, 0, 1]);
    b.quad(...(s > 0 ? [C, up(C), up(B), B] : [B, up(B), up(C), C]), [0, 0, -1]);
    b.quad(...(s > 0 ? [B, up(B), up(A), A] : [A, up(A), up(B), B]), [s, 0, 0]);
  }
  b.use(wall, S.wood);
  for (const s of [-1, 1]) {
    const v = [[x + hw, y, z + s * hd], [x, y + h, z + s * hd], [x - hw, y, z + s * hd]].map((p) => b.vert(...p, 0, 0, s));
    b.idx.push(...(s > 0 ? v : v.reverse()));
  }
}

const WALLS = [0x1f2224, 0x8c2f22, 0xd9d4c6, 0xb98a35, 0x2f5166], KINDS = WALLS.length;
/** Timber house: stone footing, planked walls, white window frames, turf or sheet roof. */
function house(b, k, far) {
  const wall = WALLS[k], turf = k !== 4 && k !== 2, w = 6.6, d = [9.6, 8.4, 10.8, 8.8, 9.4][k], h = 3.1, rh = 2.7;
  if (far) {
    b.use(wall, S.wood).box(0, h / 2 - 0.6, 0, w, h + 1.2, d, { skip: 'y-y+' });
    gable(b, 0, h, 0, w, rh, d, turf ? 0x4d5a22 : 0x4a4d4f, turf ? S.turf : S.sheet, wall);
    return;
  }
  b.use(0x6e6a62, S.concrete).box(0, -0.6, 0, w + 0.2, 2, d + 0.2, { skip: 'y-' });
  b.use(wall, S.wood).box(0, h / 2 + 0.2, 0, w, h - 0.4, d, { skip: 'y-y+' });
  gable(b, 0, h, 0, w, rh, d, turf ? 0x4d5a22 : 0x4a4d4f, turf ? S.turf : S.sheet, wall);
  b.use(0x5a554c, S.concrete).box(0.6, h + rh + 0.2, -d * 0.2, 0.7, 1.5, 0.7);
  const win = (x, y, z, side, W = 1.1, H = 1.1) => {
    const f = side === 'x' ? [0.09, H + 0.24, W + 0.24] : [W + 0.24, H + 0.24, 0.09], g = side === 'x' ? [0.13, H, W * 0.46] : [W * 0.46, H, 0.13];
    b.use(0xe6e3d8, S.fresh).box(x, y, z, ...f);
    b.use(0x10181c, S.pane);
    for (const o of [-0.26, 0.26]) b.box(x + (side === 'x' ? 0 : o * W), y, z + (side === 'x' ? o * W : 0), ...g);
  };
  for (const s of [-1, 1]) {
    for (const z of [-0.3, 0.02, 0.32]) if (!(s > 0 && z === 0.02)) win(s * w * 0.5, 1.9, z * d, 'x');
    win(-1.3, 1.9, s * d * 0.5, 'z');
    win(1.3, 1.9, s * d * 0.5, 'z');
    win(0, 4.1, s * d * 0.5, 'z', 0.9, 0.8);
    b.use(0xe6e3d8, S.fresh).box(s * w * 0.5, 1.7, d * 0.5, 0.16, h - 0.4, 0.16).box(s * w * 0.5, 1.7, -d * 0.5, 0.16, h - 0.4, 0.16);
  }
  b.use(0xe6e3d8, S.fresh).box(w * 0.5, 1.45, 0.02 * d, 0.1, 2.3, 1.2);
  b.use(k === 0 ? 0x8c2f22 : 0x24323a, S.wood).box(w * 0.5, 1.4, 0.02 * d, 0.15, 2.1, 0.95);
  b.use(0x6e6a62, S.concrete).box(w * 0.5 + 0.7, 0.15, 0.02 * d, 1.3, 0.35, 1.6);
}

function church(b, x, y, z, ry) {
  b.push(x, y, z, ry);
  b.use(0x6e6a62, S.concrete).box(0, -0.8, 0, 8.6, 2.6, 17, { skip: 'y-' });
  b.use(0xe2dfd4, S.wood).box(0, 2.9, 0, 8.2, 4.8, 16.6, { solid: true });
  gable(b, 0, 5.3, 0, 8.2, 4, 16.6, 0x4d5a22, S.turf, 0xe2dfd4);
  b.solid(0, 6.6, 0, 4.4, 3, 16.6);
  b.use(0xe2dfd4, S.wood).box(0, 10.2, -6.4, 3.2, 4.6, 3.2, { solid: true });
  b.use(0x24282a, S.sheet).tube([0, 12.5, -6.4], [0, 18.5, -6.4], 2.4, 0.08, 4, { solid: false });
  b.use(0x8b9092, S.steel).tube([0, 18.4, -6.4], [0, 20, -6.4], 0.05, 0.04, 5);
  b.use(0x10181c, S.pane);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) b.box(s * 4.13, 3.4, -5 + i * 3.4, 0.08, 2.2, 0.9);
  b.use(0x3a2a1c, S.wood).box(0, 1.9, -8.34, 1.9, 2.9, 0.12);
  b.pop();
}

/** Scatter houses on buildable ground. Nearby they are detailed and instanced, far off one plain mesh. */
function towns(world, b) {
  const { scene, solids } = world, rnd = mulberry(1907), up = new V3(), n = new V3();
  const strips = Object.values(STRIPS).map((s) => ({ s, d: bearing(s.heading) }));
  const clearOf = (x, z, pad) => strips.every(({ s, d }) => {
    const dx = x - s.x, dz = z - s.z;
    return Math.abs(dx * d.x + dz * d.z) > s.length / 2 + 160 || Math.abs(-dx * d.z + dz * d.x) > s.width / 2 + pad;
  });
  const proto = WALLS.map((_, k) => {
    const h = new Build();
    house(h, k, false);
    return h.geometry();
  });
  world.towns = [];
  for (const t of TOWNS) {
    const spots = [], far = new Build();
    for (let tries = 0; tries < 6000 && spots.length < t.houses; tries++) {
      const a = rnd() * 6.283, r = Math.pow(rnd(), 0.7) * t.r, x = t.x + Math.cos(a) * r, z = t.z + Math.sin(a) * r, y = world.bed(x, z);
      if (y < (t.name === 'Ansa' ? -1.9 : 1.6)) continue;
      world.normal(x, z, n);
      if (n.y < 0.945 || !clearOf(x, z, 60)) continue;
      if (t.name === 'Merrow' && x > -3860) continue;
      if (t.name === 'Hallam') {
        const { s: h, d } = strips[1], dx = x - h.x, dz = z - h.z, along = dx * d.x + dz * d.z, side = -dx * d.z + dz * d.x;
        if (along > -560 && along < -110 && side > -420 && side < 0) continue;
      }
      if (KNOLLS.some((k) => Math.hypot(k.x - x, k.z - z) < k.r * 0.8)) continue;
      if (spots.some((s) => (s.x - x) ** 2 + (s.z - z) ** 2 < 330)) continue;
      const face = Math.atan2(n.x, n.z) + Math.PI / 2 + (rnd() - 0.5) * 0.7;
      spots.push({ x, y, z, ry: n.y > 0.9995 ? rnd() * 6.28 : face, k: Math.floor(rnd() * KINDS), s: 0.9 + rnd() * 0.25 });
    }
    const group = { name: t.name, x: t.x, z: t.z, r: t.r, near: [], far: null, count: spots.length };
    const m = new THREE.Matrix4(), q = new Q4(), Y = new V3(0, 1, 0);
    for (let k = 0; k < KINDS; k++) {
      const list = spots.filter((s) => s.k === k);
      const im = new THREE.InstancedMesh(proto[k], surfaceMaterial(), list.length);
      list.forEach((s, i) => im.setMatrixAt(i, m.compose(new V3(s.x, s.y, s.z), q.setFromAxisAngle(Y, s.ry), new V3(s.s, s.s, s.s))));
      im.castShadow = im.receiveShadow = true;
      im.computeBoundingSphere();
      im.visible = false;
      scene?.add(im);
      group.near.push(im);
    }
    for (const s of spots) {
      far.push(s.x, s.y, s.z, s.ry);
      house(far, s.k, true);
      far.pop();
      q.setFromAxisAngle(Y, s.ry);
      solids.box(new V3(s.x, s.y + 1.4, s.z), new V3(3.4, 1.9, 5), q);
      solids.box(new V3(s.x, s.y + 4.2, s.z), new V3(1.7, 1.3, 5), q);
    }
    if (t.church) {
      let best = null;
      for (let i = 0; i < 400; i++) {
        const x = t.x + (rnd() - 0.5) * t.r, z = t.z + (rnd() - 0.5) * t.r, y = world.bed(x, z);
        world.normal(x, z, up);
        if (y > 3 && clearOf(x, z, 90) && spots.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > 500) && up.y > (best?.u ?? 0.95)) best = { x, y, z, u: up.y };
      }
      if (t.name === 'Ansa') best = { x: KNOLLS[0].x + 26, y: KNOLLS[0].y, z: KNOLLS[0].z - 30 };
      if (best) church(b, best.x, best.y, best.z, rnd() * 6.28);
    }
    group.far = far.mesh(surfaceMaterial(), false);
    group.far.receiveShadow = true;
    group.far.geometry.computeBoundingSphere();
    scene?.add(group.far);
    world.towns.push(group);
  }
}

/** Edge lights, thresholds and the red-and-white slope lights beside the touchdown point. */
function runwayLights(world, b, s) {
  const d = bearing(s.heading), rx = -d.z, rz = d.x, L = s.length / 2, W = s.width / 2 + 1.5, lamps = world.lamps;
  const at = (along, side) => {
    const x = s.x + d.x * along + rx * side, z = s.z + d.z * along + rz * side;
    return [x, Math.max(s.y - 0.2, world.ground(x, z)) + 0.4, z];
  };
  const step = s.paved ? 60 : 75;
  for (let a = -L; a <= L + 1; a += step) for (const e of [-1, 1]) {
    const p = at(a, e * W);
    lamps.add(...p, s.paved ? WHITE : [3.6, 2.6, 1.5], 0.42);
    b.use(0xd8d4c8, S.lamp).box(p[0], p[1] - 0.12, p[2], 0.16, 0.24, 0.16);
  }
  for (let i = -5; i <= 5; i++) {
    lamps.add(...at(-L - 3, (i * W) / 5), GREEN, 0.45, { kind: LAMP.aimed, dir: { x: -d.x, z: -d.z } });
    lamps.add(...at(L + 3, (i * W) / 5), RED, 0.45, { kind: LAMP.aimed, dir: { x: -d.x, z: -d.z } });
    lamps.add(...at(L + 3, (i * W) / 5), GREEN, 0.45, { kind: LAMP.aimed, dir: { x: d.x, z: d.z } });
  }
  const slope = s.paved ? [2.5, 2.83, 3.17, 3.5] : [3.2, 3.6, 4.0, 4.4];
  slope.forEach((el, i) => {
    const p = at(-L + (s.paved ? 300 : 170), -W - 10 - i * 7);
    lamps.add(p[0], p[1] + 0.2, p[2], [4.5, 4.2, 3.6], 0.75, { kind: LAMP.papi, phase: el, dir: { x: -d.x, z: -d.z } });
    b.push(p[0], p[1] - 0.4, p[2], -s.heading * DEG).use(0xb9b4a6, S.paint).box(0, 0.45, 0, 1.2, 0.36, 1.4).use(0x333, S.steel).box(-0.4, 0.15, 0, 0.1, 0.3, 0.1).box(0.4, 0.15, 0, 0.1, 0.3, 0.1).pop();
  });
  // Approach bars, where there is ground or shallow water to stand them on
  if (s.paved) for (let i = 1; i <= 7; i++) {
    const c = at(-L - i * 45, 0), y = Math.max(0, world.bed(c[0], c[2]));
    if (world.bed(c[0], c[2]) < -12) break;
    for (const e of i % 3 === 0 ? [-6, -3, 0, 3, 6] : [-1.5, 0, 1.5]) {
      const p = at(-L - i * 45, e);
      lamps.add(p[0], Math.max(s.y + 0.4, y + 1), p[2], WHITE, 0.45, { kind: LAMP.aimed, dir: { x: -d.x, z: -d.z } });
    }
  }
}

function windsock(world, b, x, y, z) {
  b.use(0xd9d6cb, S.paint).tube([x, y - 0.4, z], [x, y + 6.6, z], 0.09, 0.06, 7);
  const s = new Build();
  for (let i = 0; i < 5; i++) s.use(i & 1 ? 0xf1eee4 : 0xd9502a, S.cloth).tube([0, 0, i * 0.62], [0, 0, (i + 1) * 0.62], 0.42 - i * 0.045, 0.42 - (i + 1) * 0.045, 12, { caps: false });
  const m = s.mesh(surfaceMaterial({ side: THREE.DoubleSide }));
  m.position.set(x, y + 6.4, z);
  m.rotation.order = 'YXZ';
  world.scene?.add(m);
  world.tick.push((t) => {
    const w = world.wind, k = Math.hypot(w.x, w.z);
    m.rotation.set(lerp(1.2, 0.12, clamp(k / 9)) + Math.sin(t * 2.3 + x) * 0.07, Math.atan2(w.x, w.z) + Math.sin(t * 1.1 + z) * 0.16, 0);
  });
}

function tent(b, u, v, len, hue, ry = 0) {
  b.push(u, 0, v, ry);
  const n = 12, r = 3.1, rings = [];
  for (let i = 0; i <= 6; i++) rings.push(Array.from({ length: n + 1 }, (_, j) => {
    const a = (j / n) * Math.PI, rib = 1 + (i % 2) * 0.022;
    return [Math.cos(a) * r * rib, Math.sin(a) * r * 0.92 * rib - 0.1, (i / 6 - 0.5) * len];
  }).concat([[-r, -0.4, (i / 6 - 0.5) * len], [r, -0.4, (i / 6 - 0.5) * len]]));
  b.use(hue, S.cloth).loft(rings, { flip: true });
  for (const s of [-1, 1]) {
    const c = b.vert(0, 1.1, (s * len) / 2, 0, 0, s), rim = rings[s > 0 ? 6 : 0].slice(0, n + 1).map((p) => b.vert(p[0], p[1], p[2], 0, 0, s));
    for (let i = 0; i < n; i++) b.idx.push(...(s > 0 ? [c, rim[i], rim[i + 1]] : [c, rim[i + 1], rim[i]]));
  }
  b.use(0x3a3a34, S.cloth).box(0, 1.05, len / 2 + 0.03, 1.5, 2.1, 0.04);
  b.use(0xffd9a0, S.street).box(0, 2.35, len / 2 + 0.1, 0.24, 0.12, 0.12);
  b.glow(0, 2.3, len / 2 + 0.2, WARM, 0.8, STREET);
  b.solid(0, 1.2, 0, 5, 2.6, len);
  b.pop();
}
function drums(b, u, v, n, hue) {
  for (let i = 0; i < n; i++) b.use(i % 3 ? hue : 0x9c3a22, S.paint).tube([u + (i % 4) * 0.66, 0, v + Math.floor(i / 4) * 0.66], [u + (i % 4) * 0.66, 0.9, v + Math.floor(i / 4) * 0.66], 0.3, 0.3, 14);
  b.solid(u + 1, 0.45, v + 0.33, 2.6, 0.9, Math.ceil(n / 4) * 0.66);
}
export function crates(b, u, v, n, hue = 0xb9a37a) {
  for (let i = 0; i < n; i++) b.use(hue, S.wood).box(u + (i % 3) * 1.25, 0.5 + Math.floor(i / 6) * 1.02, v + (Math.floor(i / 3) % 2) * 1.25, 1.15, 1, 1.15);
  b.solid(u + 1.25, 0.8, v + 0.6, 3.7, 1.8, 2.5);
}

/** Relief camp beside a strip. Local frame: x to the right of the landing direction, -z along it. */
function camp(world, b, s, side, along, big) {
  const d = bearing(s.heading), rx = -d.z, rz = d.x, x = s.x + d.x * along + rx * side, z = s.z + d.z * along + rz * side;
  const place = (u, v) => [x + rx * u - d.x * v, z + rz * u - d.z * v];
  b.push(x, s.y + 0.02, z, -s.heading * DEG);
  const f = Math.sign(side);
  for (let i = 0; i < (big ? 4 : 2); i++) tent(b, f * 8, -18 + i * 11, 9, i & 1 ? 0xd8d5c9 : 0xc9c7bd, f > 0 ? -Math.PI / 2 : Math.PI / 2);
  drums(b, -f * 6, -26, 12, 0x34566b);
  crates(b, -f * 4, 19, 9);
  van(b, -f * 5, 0, 6, 0.4, 0x5d6d4f, true);
  if (big) van(b, f * 1, 0, 29, -1.1, 0xd9d6cb);
  mast2(b, -f * 2, -10);
  b.push(f * 6, 0, 30, f * 0.3);
  house(b, 0, false);
  b.solid(0, 1.6, 0, 6.8, 3.4, 9.8);
  b.pop();
  b.pop();
  const [wx, wz] = place(-f * 9, -44);
  windsock(world, b, wx, s.y, wz);
  world.camps[s.name] = { x, z, y: s.y, side: f, place };
  for (let i = 0; i < (big ? 14 : 8); i++) {
    const [px, pz] = place(-f * (7 + ((i * 53) % 17) / 2.2), -20 + ((i * 29) % 47) + Math.floor(i / 5) * 1.3);
    world.crowd.push({ x: px, y: s.y, z: pz, face: Math.atan2(-(s.x - px + d.x * along), -(s.z - pz + d.z * along)), k: i });
  }
}
function mast2(b, x, z) {
  b.use(0x8b9092, S.steel).tube([x, 0, z], [x, 7, z], 0.08, 0.05, 6);
  b.use(0xffe2b0, S.street).box(x, 7, z, 0.9, 0.16, 0.24);
  b.glow(x, 6.9, z, WARM, 1.4, STREET);
}

function hallam(world, b) {
  const s = STRIPS.hallam, d = bearing(s.heading), rx = -d.z, rz = d.x, y = 9;
  const at = (along, side) => [s.x + d.x * along + rx * side, s.z + d.z * along + rz * side], ry = -s.heading * DEG;
  // Apron, hangars and tower face the runway from the town side.
  const face = Math.atan2(rx, rz);
  const [ax, az] = at(-330, -262);
  b.push(ax, y, az, ry).use(0x6f6d68, S.concrete).box(0, -0.12, 0, 130, 0.3, 330).pop();
  const l0 = at(-330, -s.width / 2), l1 = at(-330, -200);
  b.use(0x6f6d68, S.concrete).beam([l0[0], s.y - 0.08, l0[1]], [l1[0], y, l1[1]], 26, 0.24);
  const h1 = at(-430, -352), h2 = at(-355, -352), tw = at(-276, -336);
  hangar(b, h1[0], h1[1], 52, 44, 19, 0x9aa49c, true, y, face);
  hangar(b, h2[0], h2[1], 52, 44, 19, 0x8a9690, false, y, face);
  tower(b, tw[0], tw[1], y, face);
  // Cottage hospital: the reason for all this
  const [hx, hz] = at(-206, -345);
  world.hospital = { x: hx, y, z: hz };
  b.push(hx, y, hz, face);
  b.use(0x7a766d, S.concrete).box(0, -0.4, 0, 47, 1.4, 17);
  b.use(0xe4e1d6, S.concrete).box(0, 5.4, 0, 46, 10.4, 16, { solid: true });
  b.use(0x2c6a78, S.paint).box(0, 10.9, 0, 46.8, 0.9, 16.8).box(0, 3.9, 8.03, 46, 0.24, 0.1);
  b.use(0x10181c, S.pane);
  for (let f = 0; f < 3; f++) for (let i = 0; i < 12; i++) if (!(f === 0 && (i === 5 || i === 6))) b.box(-20.5 + i * 3.7, 2.2 + f * 3.3, 8.02, 2.2, 1.6, 0.1).box(-20.5 + i * 3.7, 2.2 + f * 3.3, -8.02, 2.2, 1.6, 0.1);
  b.use(0x2c6a78, S.paint).box(0, 3.4, 10.4, 9, 0.4, 5).box(-4.2, 1.6, 12.6, 0.24, 3.4, 0.24).box(4.2, 1.6, 12.6, 0.24, 3.4, 0.24);
  b.use(0xffe9c8, S.street).box(0, 2, 8.1, 5.6, 2.8, 0.1);
  b.glow(0, 2.4, 9, WARM, 2.6, STREET);
  b.pop();
  const v1 = at(-240, -300), v2 = at(-180, -296);
  van(b, v1[0], y, v1[1], ry + 0.4, 0xd9d6cb);
  van(b, v2[0], y, v2[1], ry - 1.1, 0x9c3a22, true);
  for (const a of [-480, -330, -180]) {
    const m = at(a, -196);
    b.push(m[0], y - 4, m[1]);
    mast(b, 0, 0, 24);
    b.pop();
  }
  const [wx, wz] = at(-600, -60);
  windsock(world, b, wx, s.y, wz);
  // Two lines of islanders with lanterns, either side of the touchdown zone, for the last flight.
  world.lanternRows = [];
  for (let i = 0; i < 64; i++) for (const e of [-1, 1]) {
    const a = -s.length / 2 + 12 + i * 14.5 + (e > 0 ? 5 : 0), [px, pz] = at(a, e * (s.width / 2 + 9 + Math.sin(i * 2.4) * 1.4));
    world.lanternRows.push({ x: px, y: s.y, z: pz, face: Math.atan2(e * rx, e * rz), k: i * 2 + (e > 0) });
  }
}

/** Drop zones at Ansa: canvas rings anyone can see from a kilometre up. */
function ansa(world, b) {
  world.drops = KNOLLS.map((k) => ({ ...k }));
  for (const k of KNOLLS) {
    b.push(k.x, k.y + 0.05, k.z);
    b.use(0xd9502a, S.cloth);
    const n = 40;
    for (let i = 0; i < n; i++) if (i % 5 !== 4) {
      const a = (i / n) * 6.283, c = ((i + 1) / n) * 6.283, r0 = 13, r1 = 15.4;
      b.quad([Math.cos(a) * r1, 0.12, -Math.sin(a) * r1], [Math.cos(c) * r1, 0.12, -Math.sin(c) * r1], [Math.cos(c) * r0, 0.12, -Math.sin(c) * r0], [Math.cos(a) * r0, 0.12, -Math.sin(a) * r0], [0, 1, 0]);
    }
    b.box(0, 0.12, 0, 9, 0.03, 1.6).box(0, 0.13, 0, 1.6, 0.03, 9);
    b.pop();
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7 + 1, r = 24 + (i % 3) * 5;
      world.crowd.push({ x: k.x + Math.cos(a) * r, y: world.bed(k.x + Math.cos(a) * r, k.z + Math.sin(a) * r), z: k.z + Math.sin(a) * r, face: Math.atan2(Math.cos(a), Math.sin(a)), k: i + 3 });
    }
  }
  b.push(KNOLLS[1].x - 32, KNOLLS[1].y, KNOLLS[1].z - 26, 0.6);
  b.use(0x8c2f22, S.wood).box(0, 2.6, 0, 9, 5.2, 26, { solid: true });
  gable(b, 0, 5.2, 0, 9, 3, 26, 0x4a4d4f, S.sheet, 0x8c2f22);
  b.use(0x10181c, S.pane);
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) b.box(s * 4.53, 2.8, -10 + i * 4, 0.08, 1.7, 1.7);
  b.pop();
  b.push(KNOLLS[2].x + 30, KNOLLS[2].y, KNOLLS[2].z + 24, 2.2);
  b.use(0xe4e1d6, S.wood).box(0, 2, 0, 8, 4, 15, { solid: true });
  gable(b, 0, 4, 0, 8, 2.6, 15, 0x4a4d4f, S.sheet, 0xe4e1d6);
  b.pop();
}

export function buildSites(world, tex) {
  const rock = rockMaterial(tex?.rock);
  world.crowd = [];
  world.camps = {};
  stacks(world, rock);
  const add = (fn) => {
    const b = new Build(world.solids);
    b.lamps = world.lamps;
    fn(b);
    const m = b.mesh();
    m.geometry.computeBoundingSphere();
    world.scene?.add(m);
    return m;
  };
  const meshes = [
    add((b) => bridge(world, b)),
    add((b) => hallam(world, b)),
    add((b) => ansa(world, b)),
    add((b) => camp(world, b, STRIPS.kittiwake, 58, -160, true)),
    add((b) => camp(world, b, STRIPS.ansa, -46, -60, false)),
    add((b) => towns(world, b)),
    ...LIGHTHOUSES.map((l, i) => add((b) => lighthouse(world, b, l, i))),
  ];
  for (const s of Object.values(STRIPS)) add((b) => runwayLights(world, b, s));
  add((b) => windsock(world, b, STRIPS.merrow.x + 48, STRIPS.merrow.y, STRIPS.merrow.z + 420));
  world.updateSites = (cam) => {
    for (const t of world.towns) {
      const d = Math.max(0, Math.hypot(cam.x - t.x, cam.z - t.z) - t.r), near = d < 900 && cam.y < 900;
      for (const m of t.near) m.visible = near;
      t.far.visible = !near && d < 9000;
    }
  };
  return meshes;
}
