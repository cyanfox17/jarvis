// Clouds you can fly through: soft sprites baked with light from six directions, piled into
// cumulus, caps on the peaks, or a solid deck.
import { THREE, V3, lerp, smooth } from '../core/math.js';
import { mulberry } from '../core/noise.js';
import { AIR_GLSL, U } from './air.js';
import { WORLD } from '../world/layout.js';

const VERT = /* glsl */ `
attribute vec3 aPos; attribute vec4 aData, aBall; attribute vec2 aLit;
varying vec2 vUv; varying vec3 vP, vS; varying vec4 vD; varying vec3 vL; varying float vNear;
uniform vec3 uSunDir;
void main() {
  vec3 F = normalize(aPos - cameraPosition);
  vec3 R = normalize(cross(F, vec3(0., 1., 0.)) + vec3(1e-4, 0., 0.)), Up = cross(R, F);
  float c = cos(aData.y), s = sin(aData.y);
  vec3 r2 = R * c + Up * s, u2 = Up * c - R * s;
  vUv = position.xy * .5 + .5;
  vP = aPos + (r2 * position.x + u2 * position.y) * aData.x;
  vS = vec3(dot(uSunDir, r2), dot(uSunDir, u2), dot(uSunDir, F));
  vD = aData;
  // The whole cloud is an ellipsoid. How far must sunlight travel through it to get here?
  vec3 inv = 1. / vec3(aBall.w, aBall.w * aLit.x, aBall.w);
  vec3 q = aPos + (r2 * position.x + u2 * position.y) * aData.x * .55 - F * aData.x * .3;
  vec3 o = (q - aBall.xyz) * inv, d = uSunDir * inv;
  float A = dot(d, d), B = dot(o, d), C = dot(o, o) - 1., h = B * B - A * C, path = 0.;
  if (h > 0.) { h = sqrt(h); path = max(0., (-B + h) / A - max(0., (-B - h) / A)); }
  vL = vec3(.66 * exp(-path * .0085) + .34 * exp(-path * .0019), aLit.y, clamp(o.y * .5 + .5, 0., 1.));
  vNear = smoothstep(aData.x * .1, aData.x * .85, distance(aPos, cameraPosition));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
}`;
const FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vP, vS; varying vec4 vD; varying vec3 vL; varying float vNear;
uniform sampler2D uPuffs; uniform highp sampler2D uHeight; uniform vec3 uSunCol;
${AIR_GLSL}
void main() {
  float id = floor(vD.z + .5);
  vec2 cell = vec2(mod(id, 4.), floor(id / 4.));
  // Bend the lookup with noise so a small sprite carries fine, torn detail.
  vec2 nu = vUv * .62 + vec2(id * .31, vD.y * 1.7);
  vec4 n = texture2D(uNoise, nu), n2 = texture2D(uNoise, nu * 2.7 + .41);
  vec2 q = clamp(vUv + (vec2(n.g, n2.g) - .5) * .17 + (vec2(n.b, n2.b) - .5) * .075, .004, .996);
  vec2 uv = vec2((cell.x + q.x) / 4., (cell.y + 1. - q.y) / 6.); // image rows run downwards
  float a = texture2D(uPuffs, uv + vec2(0., 2. / 3.)).r;
  a = clamp(a - (1. - a) * (n2.g * .5 + n2.b * .5) * .7, 0., 1.);
  a *= vD.w * vNear;
  if (a < .006) discard;
  float bed = texelFetch(uHeight, ivec2(clamp((vP.xz * ${(1 / WORLD.size).toExponential(8)} + .5) * 2048., 0., 2047.)), 0).r;
  a *= smoothstep(-10., 90., vP.y - bed);
  vec3 A = texture2D(uPuffs, uv).rgb, B = texture2D(uPuffs, uv + vec2(0., 1. / 3.)).rgb;
  vec3 w = vS * vS;
  float own = w.x * (vS.x > 0. ? A.r : A.g) + w.y * (vS.y > 0. ? A.b : B.r) + w.z * (vS.z > 0. ? B.b : B.g);
  float mu = max(vS.z, 0.);
  float glow = pow(mu, 6.) * vL.x * 1.5;
  vec3 sun = uSunCol * vL.x * (mix(.5, own, .62) * .74 + glow * mix(.35, own, .6));
  vec3 up = skyAt(vec3(0., 1., 0.)), side = skyAt(normalize(vec3(vP.x - cameraPosition.x, 900., vP.z - cameraPosition.z)));
  vec3 amb = (up * (.75 + .9 * vL.z) + side * .75) * vL.y * mix(.72, 1.12, A.b) * (.55 + .5 * vL.z);
  gl_FragColor = vec4(airOver(sun + amb, vP), a);
}`;

export class Clouds {
  constructor(scene, puffs, heightTex, quality) {
    this.max = Math.round(1500 * quality.clouds);
    this.quality = quality;
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (n, k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.max * k), k);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, a);
      return a;
    };
    this.aPos = attr('aPos', 3);
    this.aData = attr('aData', 4);
    this.aLit = attr('aLit', 2);
    this.aBall = attr('aBall', 4);
    puffs.colorSpace = THREE.NoColorSpace;
    puffs.flipY = false;
    puffs.generateMipmaps = false;
    puffs.minFilter = THREE.LinearFilter;
    puffs.needsUpdate = true;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: false, toneMapped: false,
      uniforms: { ...U, uPuffs: { value: puffs }, uHeight: { value: heightTex }, uSunCol: { value: new V3(1, 1, 1) } },
    });
    this.mat.onBeforeCompile = () => {};
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.puffs = [];
    this.balls = [];
    this.frame = 0;
  }

  /** kinds: 'fair' scattered cumulus, 'deck' an unbroken layer below `top` metres. */
  generate(terrain, { kind = 'fair', amount = 1, seed = 3, top = 1500 } = {}) {
    const rnd = mulberry(seed), puffs = (this.puffs = []), balls = (this.balls = []);
    const cap = this.max;
    const add = (x, y, z, size, alpha, ball, ao) => {
      if (puffs.length < cap) puffs.push({ x, y, z, size, rot: (rnd() - 0.5) * 0.9, id: (rnd() * 8) | 0, alpha, ball, ao, d: 0 });
    };
    const pile = (cx, cy, cz, r, h, count, alpha = 1) => {
      balls.push({ x: cx, y: cy + h * 0.4, z: cz, r: r * 0.85, h: h * 0.75 });
      const ball = [cx, cy + h * 0.28, cz, r * 1.12, (h * 0.86) / r];
      for (let i = 0; i < count; i++) {
        // Flat base, domed top, bigger puffs in the middle.
        const a = rnd() * 6.283, q = Math.sqrt(rnd()), ring = q * r * 0.85;
        const lift = Math.pow(rnd(), 1.2) * h * (1 - q * q * 0.8);
        const size = r * lerp(0.6, 0.3, q) * lerp(0.75, 1.25, rnd());
        add(cx + Math.cos(a) * ring, cy + lift, cz + Math.sin(a) * ring * 0.8, size, alpha * lerp(0.92, 0.66, q), ball, lerp(0.8, 1.05, lift / h));
      }
    };
    if (kind === 'fair') {
      const n = Math.round(46 * amount * this.quality.clouds);
      for (let i = 0; i < n; i++) {
        const a = rnd() * 6.283, d = 2200 + Math.sqrt(rnd()) * 13500, r = 230 + rnd() * rnd() * 620;
        pile(Math.cos(a) * d, 900 + rnd() * 380, Math.sin(a) * d, r, r * (0.45 + rnd() * 0.5), Math.round(16 + r / 26));
      }
      // Caps and rags caught on the high ground.
      for (let i = 0, made = 0; i < 900 && made < 26 * amount; i++) {
        const x = (rnd() - 0.5) * WORLD.size * 0.94, z = (rnd() - 0.5) * WORLD.size * 0.94, y = terrain.bed(x, z);
        if (y < 430) continue;
        made++;
        const r = 170 + rnd() * 260;
        pile(x - 60, y + 20 + rnd() * 80, z, r, r * 0.42, 10, 0.7);
      }
    } else {
      const n = Math.round(cap * 0.8), R = 11500;
      for (let i = 0; i < n; i++) {
        const a = rnd() * 6.283, d = Math.sqrt(rnd()) * R, x = Math.cos(a) * d + 1200, z = Math.sin(a) * d - 2200;
        const lump = Math.sin(x / 830) * Math.cos(z / 710 + 1) * 0.5 + 0.5;
        const y = top - 190 + lump * 150 + (rnd() - 0.5) * 60;
        add(x, y, z, 260 + rnd() * 330, lerp(0.6, 0.9, rnd()), [x, top - 330, z, 5200, 0.075], lerp(0.72, 1.05, lump));
      }
      this.deck = { y: top - 120, h: 170 };
      for (let i = 0; i < 9; i++) {
        const a = rnd() * 6.283, d = 4200 + rnd() * 8000, r = 420 + rnd() * 500;
        pile(Math.cos(a) * d, top - 160, Math.sin(a) * d, r, r * (0.8 + rnd() * 0.8), 26);
      }
    }
    if (kind === 'fair') this.deck = null;
    this.frame = 0;
  }

  /** 0 in clear air, up to 1 in the middle of a cloud. */
  inside(p) {
    let m = 0;
    for (const b of this.balls) {
      const dy = (p.y - b.y) / b.h;
      if (dy > 1 || dy < -1) continue;
      const q = ((p.x - b.x) ** 2 + (p.z - b.z) ** 2) / (b.r * b.r) + dy * dy;
      if (q < 1) m = Math.max(m, smooth(1, 0.35, q));
    }
    if (this.deck) m = Math.max(m, smooth(1, 0.25, Math.abs(p.y - this.deck.y) / this.deck.h));
    return m;
  }

  update(cam, sunCol) {
    this.mat.uniforms.uSunCol.value.copy(sunCol);
    if (this.frame++ % 5) return;
    const P = this.puffs, c = cam.position;
    for (const p of P) p.d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2 + (p.z - c.z) ** 2;
    P.sort((a, b) => b.d - a.d);
    const A = this.aPos.array, D = this.aData.array, L = this.aLit.array, B = this.aBall.array;
    P.forEach((p, i) => {
      A[i * 3] = p.x;
      A[i * 3 + 1] = p.y;
      A[i * 3 + 2] = p.z;
      D[i * 4] = p.size;
      D[i * 4 + 1] = p.rot;
      D[i * 4 + 2] = p.id;
      D[i * 4 + 3] = p.alpha;
      L[i * 2] = p.ball[4];
      L[i * 2 + 1] = p.ao;
      for (let k = 0; k < 4; k++) B[i * 4 + k] = p.ball[k];
    });
    this.aPos.needsUpdate = this.aData.needsUpdate = this.aLit.needsUpdate = this.aBall.needsUpdate = true;
    this.geo.instanceCount = P.length;
  }
}
