// Smoke, spray, dust and fire as lit sprites; sparks, tracers and flashes as streaks of light.
import { THREE, V3, clamp, lerp, rand } from '../core/math.js';
import { AIR_GLSL, U } from '../gfx/air.js';
import { WORLD } from '../world/layout.js';

const SMOKE_V = /* glsl */ `
attribute vec3 aPos; attribute vec4 aData, aCol;
varying vec2 vUv; varying vec3 vP, vS; varying vec4 vD, vC; varying float vNear;
uniform vec3 uSunDir;
void main() {
  vec3 F = normalize(aPos - cameraPosition);
  vec3 R = normalize(cross(F, vec3(0., 1., 0.)) + vec3(1e-4, 0., 0.)), Up = cross(R, F);
  float c = cos(aData.y), s = sin(aData.y);
  vec3 r2 = R * c + Up * s, u2 = Up * c - R * s;
  vUv = position.xy * .5 + .5;
  vP = aPos + (r2 * position.x + u2 * position.y) * aData.x;
  vS = vec3(dot(uSunDir, r2), dot(uSunDir, u2), dot(uSunDir, F));
  vD = aData; vC = aCol;
  vNear = smoothstep(aData.x * .15 + .15, aData.x * .9 + .5, distance(aPos, cameraPosition));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
}`;
const SMOKE_F = /* glsl */ `
varying vec2 vUv; varying vec3 vP, vS; varying vec4 vD, vC; varying float vNear;
uniform sampler2D uPuffs; uniform highp sampler2D uHeight; uniform vec3 uSunCol;
${AIR_GLSL}
void main() {
  float id = floor(vD.z + .5);
  vec2 cell = vec2(mod(id, 4.), floor(id / 4.));
  vec4 n = texture2D(uNoise, vUv * .5 + vec2(id * .31, vD.y * .7));
  vec2 q = clamp(vUv + (n.gb - .5) * .16, .004, .996);
  vec2 uv = vec2((cell.x + q.x) / 4., (cell.y + 1. - q.y) / 6.);
  float a = texture2D(uPuffs, uv + vec2(0., 2. / 3.)).r;
  a = clamp(a - (1. - a) * n.b * .8, 0., 1.);
  // Mist has no outline
  if (vD.z - id > .2) a = smoothstep(1., .05, length(vUv * 2. - 1.)) * smoothstep(.15, .85, n.b * .6 + n.g * .4);
  a *= vD.w * vNear;
  if (a < .004) discard;
  float bed = texelFetch(uHeight, ivec2(clamp((vP.xz * ${(1 / WORLD.size).toExponential(8)} + .5) * 2048., 0., 2047.)), 0).r;
  a *= smoothstep(-.2, vD.x * .35 + .2, vP.y - max(bed, 0.));
  vec3 A = texture2D(uPuffs, uv).rgb, B = texture2D(uPuffs, uv + vec2(0., 1. / 3.)).rgb;
  vec3 w = vS * vS;
  float own = w.x * (vS.x > 0. ? A.r : A.g) + w.y * (vS.y > 0. ? A.b : B.r) + w.z * (vS.z > 0. ? B.b : B.g);
  vec3 sun = uSunCol * sunReach(vP) * (.25 + .75 * own) * (.7 + 1.1 * pow(max(vS.z, 0.), 5.));
  vec3 amb = skyAt(vec3(0., 1., 0.)) * (.8 + .6 * A.b) + skyAt(vec3(1., .1, 0.)) * .5;
  vec3 col = (sun * .75 + amb) * vC.rgb;
  float heat = vC.a * smoothstep(.15, .9, a + n.g * .35);
  col += vec3(9., 2.6, .5) * heat + vec3(6., 5., 3.) * heat * heat * .8;
  gl_FragColor = vec4(airOver(col, vP), a);
}`;
const GLOW_V = /* glsl */ `
attribute vec3 aA, aB, aCol; attribute vec2 aW;
varying vec2 vUv; varying vec3 vC; varying float vR;
void main() {
  vec3 T = aB - aA; float L = length(T);
  vec3 p = mix(aA, aB, position.y * .5 + .5), F = p - cameraPosition; float d = length(F);
  float w = max(aW.x, d * .0009);
  vec3 S, Y;
  if (L < .001) { S = normalize(cross(F, vec3(0., 1., 0.))); Y = normalize(cross(S, F)); }
  else { Y = T / L; S = normalize(cross(F, Y) + vec3(1e-5)); }
  vUv = position.xy; vC = aCol * min(1., aW.x / (d * .0009) + .25); vR = w / (L * .5 + w);
  gl_Position = projectionMatrix * viewMatrix * vec4(p + S * position.x * w + Y * position.y * w, 1.);
}`;
const GLOW_F = /* glsl */ `
varying vec2 vUv; varying vec3 vC; varying float vR;
void main() {
  float y = max(0., abs(vUv.y) - (1. - vR)) / vR, r = length(vec2(vUv.x, y));
  float g = pow(max(0., 1. - r), 2.2);
  gl_FragColor = vec4(vC * g, 1.);
}`;

const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
const attr = (g, n, k, max) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(max * k), k);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(n, a);
  return a;
};

export class Fx {
  constructor(scene, puffs, heightTex, tier) {
    const max = (this.maxS = tier.low ? 170 : 460), gmax = (this.maxG = 260);
    this.smokes = [];
    this.glows = [];
    const g = (this.sg = quad());
    this.sPos = attr(g, 'aPos', 3, max);
    this.sData = attr(g, 'aData', 4, max);
    this.sCol = attr(g, 'aCol', 4, max);
    this.sm = new THREE.ShaderMaterial({ vertexShader: SMOKE_V, fragmentShader: SMOKE_F, transparent: true, depthWrite: false, fog: false, toneMapped: false, uniforms: { ...U, uPuffs: { value: puffs }, uHeight: { value: heightTex }, uSunCol: { value: new V3() } } });
    this.sm.onBeforeCompile = () => {};
    const sm = new THREE.Mesh(g, this.sm);
    const e = (this.gg = quad());
    this.gA = attr(e, 'aA', 3, gmax);
    this.gB = attr(e, 'aB', 3, gmax);
    this.gCol = attr(e, 'aCol', 3, gmax);
    this.gW = attr(e, 'aW', 2, gmax);
    const gm = new THREE.ShaderMaterial({ vertexShader: GLOW_V, fragmentShader: GLOW_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
    gm.onBeforeCompile = () => {};
    const gl = new THREE.Mesh(e, gm);
    for (const m of [sm, gl]) {
      m.frustumCulled = false;
      m.renderOrder = 7;
      scene.add(m);
    }
    gl.renderOrder = 8;
    this.ground = () => 0;
  }

  smoke(p, v, { size = 1, grow = 3, life = 2, alpha = 0.5, color = [0.8, 0.8, 0.8], heat = 0, rise = 0, drag = 1.2, spin = 0.4, soft = false } = {}) {
    if (this.smokes.length >= this.maxS) this.smokes.shift();
    this.smokes.push({ p: p.clone(), v: v ? v.clone() : new V3(), size, grow, life, t: 0, alpha, color, heat, rise, drag, rot: rand(0, 6.28), spin: rand(-spin, spin), id: ((Math.random() * 8) | 0) + (soft ? 0.3 : 0), d: 0 });
  }
  glow(a, b, { width = 0.05, color = [3, 2, 1], life = 0.1, v = null, gravity = 0, fade = true, trail = 0 } = {}) {
    if (this.glows.length >= this.maxG) this.glows.shift();
    this.glows.push({ a: a.clone(), b: (b || a).clone(), width, color, life, t: 0, v: v ? v.clone() : null, gravity, fade, trail });
  }

  // ---- Recipes ----
  sparks(p, n = 10, dir = null, speed = 7, base = null, color = [9, 4.5, 1.2]) {
    for (let i = 0; i < n; i++) {
      const v = _a.set(rand(-1, 1), rand(-0.3, 1.2), rand(-1, 1)).normalize().multiplyScalar(rand(0.3, 1) * speed);
      if (dir) v.addScaledVector(dir, speed * 0.6);
      if (base) v.add(base);
      this.glow(p, p, { width: 0.018, color, life: rand(0.2, 0.55), v, gravity: 9, trail: 0.022 });
    }
  }
  tracer(a, b) {
    const d = _a.subVectors(b, a), len = d.length();
    d.multiplyScalar(1 / len);
    this.glow(a, _b.copy(a).addScaledVector(d, Math.min(len, 5)), { width: 0.022, color: [7, 4.2, 1.6], life: len / 260, v: d.clone().multiplyScalar(260), fade: false });
  }
  flash(p, size = 0.6, color = [14, 8, 3], life = 0.05) {
    this.glow(p, p, { width: size, color, life });
  }
  dust(p, power = 1, color = [0.5, 0.45, 0.38]) {
    for (let i = 0; i < 5 * power; i++) this.smoke(p, _a.set(rand(-1, 1), rand(0.1, 0.6), rand(-1, 1)).multiplyScalar(1.6 * power), { size: 0.25 * power, grow: 1.5, life: rand(0.5, 1.2), alpha: 0.28, color });
  }
  spray(p, power = 1) {
    const n = Math.round(6 + power * 9);
    for (let i = 0; i < n; i++) {
      const a = rand(0, 6.28), r = rand(0.2, 1);
      this.smoke(p, _a.set(Math.cos(a) * r * 2.6, rand(3, 7.5) * (1.2 - r * 0.6), Math.sin(a) * r * 2.6).multiplyScalar(0.55 + power * 0.5), { size: 0.25 + power * 0.22, grow: 2.2, life: rand(0.7, 1.5), alpha: 0.6, color: [0.95, 0.98, 1], rise: -9, drag: 0.5 });
    }
  }
  explosion(p, k = 1, base = null) {
    this.flash(p, 9 * k, [30, 18, 8], 0.12);
    for (let i = 0; i < 16; i++) {
      const v = _a.set(rand(-1, 1), rand(-0.5, 1.2), rand(-1, 1)).normalize().multiplyScalar(rand(3, 11) * k);
      if (base) v.addScaledVector(base, 0.75);
      this.smoke(p, v, { size: rand(1, 2) * k, grow: 5 * k, life: rand(0.6, 1.3), alpha: 0.9, color: [0.12, 0.11, 0.1], heat: 1, rise: 2 });
    }
    for (let i = 0; i < 18; i++) {
      const v = _a.set(rand(-1, 1), rand(-0.2, 1.4), rand(-1, 1)).multiplyScalar(rand(2, 7) * k);
      if (base) v.addScaledVector(base, 0.5);
      this.smoke(p, v, { size: rand(1.5, 2.6) * k, grow: 5.5 * k, life: rand(2, 4.5), alpha: 0.75, color: [0.09, 0.085, 0.08], rise: 2.6, drag: 0.9 });
    }
    this.sparks(p, 26, null, 26 * k, base);
  }

  update(dt, sunCol, wind) {
    this.sm.uniforms.uSunCol.value.copy(sunCol);
    const cam = this.cam;
    let n = 0;
    for (const s of this.smokes) {
      s.t += dt;
      if (s.t >= s.life) continue;
      const k = Math.exp(-s.drag * dt);
      s.v.x = lerp(wind.x, s.v.x, k);
      s.v.z = lerp(wind.z, s.v.z, k);
      s.v.y = s.v.y * k + s.rise * dt;
      s.p.addScaledVector(s.v, dt);
      s.rot += s.spin * dt;
      s.d = cam ? s.p.distanceToSquared(cam) : 0;
      this.smokes[n++] = s;
    }
    this.smokes.length = n;
    const list = this.smokes.slice().sort((a, b) => b.d - a.d), P = this.sPos.array, D = this.sData.array, C = this.sCol.array;
    list.forEach((s, i) => {
      const k = s.t / s.life;
      s.p.toArray(P, i * 3);
      D[i * 4] = s.size + s.grow * (1 - (1 - k) * (1 - k));
      D[i * 4 + 1] = s.rot;
      D[i * 4 + 2] = s.id;
      D[i * 4 + 3] = s.alpha * Math.min(1, k * 14) * (1 - k) ** 1.3;
      C[i * 4] = s.color[0];
      C[i * 4 + 1] = s.color[1];
      C[i * 4 + 2] = s.color[2];
      C[i * 4 + 3] = s.heat * clamp(1 - k * 2.6);
    });
    this.sg.instanceCount = list.length;
    this.sPos.needsUpdate = this.sData.needsUpdate = this.sCol.needsUpdate = true;

    n = 0;
    const A = this.gA.array, B = this.gB.array, G = this.gCol.array, W = this.gW.array;
    for (const s of this.glows) {
      s.t += dt;
      if (s.t >= s.life) continue;
      if (s.v) {
        s.v.y -= s.gravity * dt;
        s.a.addScaledVector(s.v, dt);
        if (s.trail) s.b.copy(s.a).addScaledVector(s.v, -s.trail);
        else s.b.addScaledVector(s.v, dt);
      }
      const f = s.fade ? 1 - s.t / s.life : 1;
      s.a.toArray(A, n * 3);
      s.b.toArray(B, n * 3);
      G[n * 3] = s.color[0] * f;
      G[n * 3 + 1] = s.color[1] * f;
      G[n * 3 + 2] = s.color[2] * f;
      W[n * 2] = s.width;
      this.glows[n++] = s;
    }
    this.glows.length = n;
    this.gg.instanceCount = n;
    this.gA.needsUpdate = this.gB.needsUpdate = this.gCol.needsUpdate = this.gW.needsUpdate = true;
  }
  clear() {
    this.smokes.length = this.glows.length = 0;
  }
}
const _a = new V3(), _b = new V3();
