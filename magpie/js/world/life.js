// Things that move because the place is alive: gulls round the stacks, fishing boats, sheep,
// islanders waiting on the grass. Birds are animated entirely on the graphics card.
import { THREE, V3, Q4, clamp } from '../core/math.js';
import { mulberry } from '../core/noise.js';
import { Build, S, surfaceMaterial } from '../gfx/build.js';
import { AIR_GLSL, U } from '../gfx/air.js';
import { STACKS, GORGE } from './layout.js';

function birds(world, count) {
  const g = new THREE.InstancedBufferGeometry();
  // Body, then two wings of two panels. x sideways, -z forward. w: how far out along the wing.
  const P = [], I = [];
  const v = (x, y, z) => P.push(x, y, z) / 3 - 1;
  const tri = (a, b, c) => I.push(a, b, c);
  const n = v(0, 0, -0.32), t = v(0, 0.01, 0.34), l = v(-0.06, 0.03, -0.04), r = v(0.06, 0.03, -0.04), u = v(0, -0.07, -0.02);
  tri(n, l, u), tri(n, u, r), tri(n, r, l), tri(l, t, u), tri(u, t, r), tri(l, r, t);
  for (const s of [-1, 1]) {
    const a = v(s * 0.04, 0.02, -0.12), b = v(s * 0.05, 0.02, 0.1), c = v(s * 0.36, 0.02, -0.17), d = v(s * 0.34, 0.02, 0.05), e = v(s * 0.74, 0.02, 0.06);
    tri(a, c, b), tri(b, c, d), tri(d, c, e);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  const c = new Float32Array(count * 4), o = new Float32Array(count * 4), rnd = mulberry(9);
  const roosts = [...STACKS.map((s) => [s.x, s.z, s.h * 0.8, s.r + 34]), [GORGE.x(-300), -300, 70, 90], [GORGE.x(900), 900, 60, 90], [-3270, 4300, 30, 90], [-3270, 3500, 26, 60]];
  for (let i = 0; i < count; i++) {
    const h = roosts[i % roosts.length];
    c.set([h[0] + (rnd() - 0.5) * 50, h[2] * (0.35 + rnd() * 0.95) + 6, h[1] + (rnd() - 0.5) * 50, h[3] * (0.7 + rnd() * 0.9)], i * 4);
    o.set([rnd() * 6.283, (0.09 + rnd() * 0.09) * (rnd() < 0.5 ? -1 : 1), rnd() * 6.283, 0.8 + rnd() * 0.5], i * 4);
  }
  g.setAttribute('aC', new THREE.InstancedBufferAttribute(c, 4));
  g.setAttribute('aO', new THREE.InstancedBufferAttribute(o, 4));
  const m = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, fog: false, toneMapped: false, uniforms: { ...U, uSunCol: { value: new V3(1, 1, 1) } },
    vertexShader: /* glsl */ `
      attribute vec4 aC, aO; varying vec3 vP; varying float vTip; uniform float uTime;
      void main() {
        float a = aO.x + uTime * aO.y, r = aC.w * (1. + .22 * sin(uTime * .21 + aO.z));
        vec3 c = aC.xyz + vec3(cos(a) * r, sin(uTime * .33 + aO.z * 3.) * 7., sin(a) * r);
        float dir = sign(aO.y);
        vec3 f = vec3(-sin(a), 0., cos(a)) * dir, s = vec3(-f.z, 0., f.x);
        vec3 up = normalize(vec3(0., 1., 0.) - vec3(cos(a), 0., sin(a)) * .45);
        s = normalize(cross(f, up));
        // Mostly gliding, with short bursts of flapping
        float busy = smoothstep(.1, .5, sin(uTime * .37 + aO.z * 5.)), x = abs(position.x);
        float w = sin(uTime * 9. * aO.w + aO.z) * busy * .75 + .16;
        vec3 q = position;
        q.y += w * x * .9 - busy * max(0., x - .36) * .3 * cos(uTime * 9. * aO.w + aO.z);
        vP = c + (s * q.x + up * q.y - f * q.z) * 1.15 * aO.w;
        vTip = smoothstep(.58, .66, x);
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vP; varying float vTip; uniform vec3 uSunCol;
      ${AIR_GLSL}
      void main() {
        vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));
        vec3 alb = mix(vec3(.72, .74, .76), vec3(.06), vTip);
        vec3 L = uSunCol * (.25 + .75 * abs(dot(n, uSunDir))) * sunReach(vP) * .32 + skyAt(vec3(0., 1., 0.)) * .9;
        gl_FragColor = vec4(airOver(alb * L, vP), 1.);
      }`,
  });
  m.onBeforeCompile = () => {};
  g.instanceCount = count;
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  world.scene.add(mesh);
  return { mesh, mat: m };
}

function sheep(world, count) {
  const b = new Build();
  b.use(0xd8d4c6, S.cloth).ball(0, 0.62, 0, 0.36, 9, 0.85).ball(0, 0.62, 0.26, 0.33, 9, 0.85).ball(0, 0.62, -0.24, 0.32, 9, 0.85);
  b.use(0x1b1917, S.cloth).ball(0, 0.78, -0.62, 0.14, 7, 1.1);
  for (const x of [-0.14, 0.14]) for (const z of [-0.26, 0.3]) b.tube([x, 0.42, z], [x, 0, z], 0.045, 0.035, 5);
  const im = new THREE.InstancedMesh(b.geometry(), surfaceMaterial(), count), rnd = mulberry(31), n = new V3(), m = new THREE.Matrix4(), q = new Q4(), up = new V3(0, 1, 0);
  let k = 0;
  const flocks = [[-3300, -5000], [-5400, -4200], [5600, -5500], [6900, -4600], [5700, -4300], [4600, 6100], [-4300, 5300], [1500, 700], [6700, 4300], [-4700, 3500]];
  for (let i = 0; i < 6000 && k < count; i++) {
    const f = flocks[i % flocks.length], x = f[0] + (rnd() + rnd() - 1) * 230, z = f[1] + (rnd() + rnd() - 1) * 230, y = world.bed(x, z);
    if (y < 3 || world.normal(x, z, n).y < 0.86) continue;
    im.setMatrixAt(k++, m.compose(new V3(x, y - 0.03, z), q.setFromUnitVectors(up, n).multiply(new Q4().setFromAxisAngle(up, rnd() * 6.28)), n.set(1, 1, 1).multiplyScalar(1 + rnd() * 0.3)));
  }
  im.count = k;
  im.castShadow = true;
  im.receiveShadow = true;
  im.frustumCulled = false;
  world.scene.add(im);
}

function boat(hue) {
  const b = new Build(), rings = [], L = 13, B = 4;
  for (let i = 0; i <= 10; i++) {
    const t = i / 10, z = (0.5 - t) * L, bow = Math.pow(clamp((t - 0.55) / 0.45), 1.8), w = (B / 2) * (1 - bow * 0.97), up = 1.15 + bow * 1.1 + Math.pow(1 - t, 3) * 0.25;
    rings.push([[w, up, z], [w * 0.92, 0.3, z], [w * 0.5, -0.6, z], [-w * 0.5, -0.6, z], [-w * 0.92, 0.3, z], [-w, up, z]]);
  }
  b.use(hue, S.fresh).loft(rings, { flip: true });
  b.use(0xe6e3d8, S.fresh);
  for (let i = 0; i < 10; i++) for (const s of [0, 5]) b.beam(rings[i][s], rings[i + 1][s], 0.14, 0.16);
  b.use(0x6b5a45, S.wood).box(0, 0.72, 0.7, B * 0.88, 0.1, L * 0.72);
  b.use(0xe6e3d8, S.fresh).box(0, 1.9, 1.6, 2.3, 2.3, 2.6).box(0, 3.1, 1.6, 2.7, 0.14, 3);
  b.use(0x10181c, S.pane).box(0, 2.35, 0.28, 1.9, 0.75, 0.06).box(1.17, 2.35, 1.5, 0.06, 0.75, 1.7).box(-1.17, 2.35, 1.5, 0.06, 0.75, 1.7);
  b.use(0x8b9092, S.steel).tube([0, 3.1, 1.8], [0, 6.2, 1.8], 0.06, 0.04, 6).tube([0, 0.8, -2.2], [0, 5, -2.2], 0.08, 0.05, 6).beam([0, 1.8, -2.2], [0, 4.4, 0.4], 0.07);
  b.use(0xd9722a, S.cloth).ball(-0.9, 1.1, 4.6, 0.4, 8).ball(0.7, 1.05, 4.9, 0.34, 8);
  b.use(0x4a7a4a, S.cloth).ball(0, 1.05, 3.9, 0.7, 8, 0.6);
  b.use(0xffe9c8, S.lamp).box(0, 6.2, 1.8, 0.16, 0.16, 0.16);
  return b.mesh();
}
function boats(world) {
  const hues = [0x2f5d78, 0x8c2f22, 0x1f2a33, 0x3d6b4a, 0xb7892f], rnd = mulberry(4);
  // centre x, z, radius of the slow loop
  const at = [[-2900, 3500, 160], [-3900, 1900, 220], [-2700, 200, 260], [480, -1900, 40], [430, 1500, 40], [900, 3700, 200], [3300, 4700, 180], [-3000, -5600, 240], [-6300, -6300, 160], [5000, -6900, 260], [2900, 300, 260], [-1200, -3900, 260]];
  const list = at.map(([x, z, r], i) => {
    const mesh = boat(hues[i % hues.length]), lamp = world.lamps.add(x, 6, z, [3.6, 3, 2.2], 0.6);
    world.scene.add(mesh);
    return { mesh, x, z, r, a: rnd() * 6.28, w: (2.4 + rnd() * 1.6) / r, k: rnd() * 9, lamp };
  });
  const p = new V3();
  return (t, wave) => {
    for (const b of list) {
      const a = b.a + t * b.w;
      b.mesh.position.set(b.x + Math.cos(a) * b.r, Math.sin(t * 0.9 + b.k) * 0.28 * wave - 0.05, b.z + Math.sin(a) * b.r);
      b.mesh.rotation.set(Math.sin(t * 0.8 + b.k) * 0.05 * wave, -a + Math.PI, Math.sin(t * 1.1 + b.k * 2) * 0.08 * wave, 'YXZ');
      world.lamps.move(b.lamp, p.copy(b.mesh.position).setY(b.mesh.position.y + 6.3));
    }
  };
}

const COATS = [0xb5482a, 0x2f5d78, 0xc9973a, 0x4c5a3a, 0x6b2f3a, 0x35404a];
function person(coat, wave) {
  const b = new Build(), ring = (y, w, d, n = 9) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 6.2832;
    return [Math.cos(a) * w, y, -Math.sin(a) * d];
  });
  b.use(0x24262a, S.cloth);
  for (const s of [-1, 1]) b.tube([s * 0.1, 0.84, 0], [s * 0.12, 0.06, 0.02], 0.1, 0.065, 7).box(s * 0.12, 0.05, -0.05, 0.11, 0.1, 0.27);
  b.use(coat, S.cloth).loft([ring(0.72, 0.21, 0.16), ring(0.95, 0.19, 0.14), ring(1.25, 0.215, 0.145), ring(1.42, 0.19, 0.12), ring(1.5, 0.07, 0.07)]);
  b.tube([0.22, 1.4, 0], [0.3, 1.12, -0.08], 0.066, 0.055, 7).tube([0.3, 1.12, -0.08], [0.2, 1.16, -0.32], 0.052, 0.045, 7);
  if (wave) b.tube([-0.22, 1.4, 0], [-0.36, 1.66, 0], 0.066, 0.052, 7).tube([-0.36, 1.66, 0], [-0.3, 1.94, -0.05], 0.05, 0.042, 7);
  else b.tube([-0.22, 1.4, 0], [-0.29, 1.12, 0.02], 0.066, 0.052, 7).tube([-0.29, 1.12, 0.02], [-0.26, 0.86, -0.06], 0.05, 0.042, 7);
  b.use(0xb98a6c, S.cloth).ball(0, 1.63, -0.01, 0.105, 10, 1.18).ball(0.2, 1.16, -0.35, 0.045, 6);
  b.use([0x3a2a1c, 0xd9722a, 0x24323a, 0x8a8a86][coat % 4], S.cloth).ball(0, 1.68, 0.015, 0.115, 10, 0.95);
  return b.geometry();
}
/** Instanced islanders. Returns the lantern lamp indices for the rows. */
function crowd(world) {
  const all = [...world.crowd.map((p) => ({ ...p, lantern: false })), ...world.lanternRows.map((p) => ({ ...p, lantern: true }))];
  const m = new THREE.Matrix4(), q = new Q4(), up = new V3(0, 1, 0), one = new V3();
  const kinds = COATS.length * 2, sets = Array.from({ length: kinds }, () => []);
  all.forEach((p, i) => sets[(p.k * 5 + i) % kinds].push(p));
  const rowMeshes = [], campMeshes = [];
  sets.forEach((list, k) => {
    for (const lantern of [false, true]) {
      const some = list.filter((p) => p.lantern === lantern);
      if (!some.length) continue;
      const im = new THREE.InstancedMesh(person(COATS[k % COATS.length], k >= COATS.length && !lantern), surfaceMaterial(), some.length);
      some.forEach((p, i) => im.setMatrixAt(i, m.compose(new V3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.face), one.setScalar(0.92 + ((p.k * 7 + i) % 9) * 0.018))));
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      world.scene.add(im);
      (lantern ? rowMeshes : campMeshes).push(im);
    }
  });
  const lb = new Build();
  lb.use(0x2a2a28, S.steel).box(0, 0.12, 0, 0.13, 0.03, 0.13).box(0, -0.12, 0, 0.15, 0.04, 0.15).tube([0, 0.12, 0], [0, 0.2, 0], 0.015, 0.015, 5);
  lb.use(0xffb35a, S.lamp).box(0, 0, 0, 0.1, 0.2, 0.1);
  const cans = new THREE.InstancedMesh(lb.geometry(), surfaceMaterial(), world.lanternRows.length);
  world.lanternRows.forEach((p, i) => cans.setMatrixAt(i, m.makeTranslation(p.x - Math.sin(p.face) * 0.36 + Math.cos(p.face) * 0.2, p.y + 1.0, p.z - Math.cos(p.face) * 0.36 - Math.sin(p.face) * 0.2)));
  cans.frustumCulled = false;
  world.scene.add(cans);
  rowMeshes.push(cans);
  const lamps = world.lanternRows.map((p) => world.lamps.add(p.x - Math.sin(p.face) * 0.36, p.y + 1.02, p.z - Math.cos(p.face) * 0.36, [0, 0, 0], 1.05, { kind: 4, phase: p.k * 1.7 }));
  // Warm light each lantern throws on the grass
  const pg = new THREE.PlaneGeometry(11, 11).rotateX(-Math.PI / 2);
  const pools = new THREE.InstancedMesh(pg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: U,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying vec2 vUv; uniform float uDark; void main() { float r = dot(vUv, vUv); gl_FragColor = vec4(vec3(.16, .078, .022) * uDark * pow(max(0., 1. - r), 2.2), 1.); }',
  }), world.lanternRows.length);
  pools.material.onBeforeCompile = () => {};
  world.lanternRows.forEach((p, i) => pools.setMatrixAt(i, m.makeTranslation(p.x - Math.sin(p.face) * 0.5, p.y + 0.06, p.z - Math.cos(p.face) * 0.5)));
  pools.frustumCulled = false;
  pools.renderOrder = 4;
  world.scene.add(pools);
  const at = new V3();
  /** lit: how many lanterns are burning, from the far end of the runway toward the threshold. */
  world.lanterns = (show, lit = 0) => {
    for (const r of rowMeshes) r.visible = show;
    pools.visible = show && lit > 0;
    pools.count = Math.max(1, Math.min(lit, world.lanternRows.length));
    world.lanternRows.forEach((p, i) => {
      const on = show && i < lit ? 1 : 0;
      world.lamps.move(lamps[i], at.set(p.x - Math.sin(p.face) * 0.36, p.y + 1.02, p.z - Math.cos(p.face) * 0.36), [5.2 * on, 2.7 * on, 0.9 * on]);
    });
  };
  world.lanterns(false);
  return { campMeshes };
}

export function buildLife(world, tier) {
  const flock = birds(world, tier.low ? 110 : 260), move = boats(world);
  sheep(world, tier.low ? 60 : 150);
  const c = crowd(world);
  world.updateLife = (t, cam, sunCol, wave) => {
    flock.mat.uniforms.uSunCol.value.copy(sunCol);
    move(t, wave);
    for (const m of c.campMeshes) m.visible = cam.y < 1200;
  };
}
