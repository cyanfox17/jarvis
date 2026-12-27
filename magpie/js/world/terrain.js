// The islands and the sea, drawn as one surface. The height map drives both the picture and
// the collision queries, so what you see is what you hit.
import { THREE, V3, clamp, DEG } from '../core/math.js';
import { decodePNG } from '../core/png.js';
import { patch } from '../gfx/air.js';
import { WORLD, HEIGHT_MAP, STRIPS, FLOODED } from './layout.js';

const N = HEIGHT_MAP.n, SIZE = WORLD.size, HALF = WORLD.half, CELL = SIZE / N;
const GRID = 32, LEAF = 320, TOP = 6, FINEST = -2;

export class Terrain {
  static async load(base, onProgress = () => {}) {
    const res = await fetch(base + 'height.png');
    if (!res.ok) throw new Error('The island map did not load (' + res.status + ').');
    const total = 1.62e6, parts = [];
    let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      onProgress(Math.min(1, got / total));
    }
    const buf = new Uint8Array(got);
    let o = 0;
    for (const p of parts) {
      buf.set(p, o);
      o += p.length;
    }
    const t = await Terrain.parse(buf.buffer);
    t.ground = await new THREE.TextureLoader().loadAsync(base + 'ground.png');
    return t;
  }
  /** Heights only: all the simulation needs. */
  static async parse(buffer) {
    const png = await decodePNG(buffer), t = new Terrain();
    const { min, max } = HEIGHT_MAP, k = (max - min) / 65535;
    const h = (t.h = new Float32Array(N * N));
    for (let i = 0; i < h.length; i++) h[i] = png.data[i] * k + min;
    return t;
  }

  /** Height of the land (or sea bed) in metres. */
  bed(x, z) {
    const u = clamp((x + HALF) / CELL - 0.5, 0, N - 1.001), v = clamp((z + HALF) / CELL - 0.5, 0, N - 1.001);
    const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * N + i, h = this.h;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + N] * (1 - a) + h[k + N + 1] * a) * b;
  }
  /** Height of whatever you would touch first: land or water. */
  surface(x, z) {
    return Math.max(0, this.bed(x, z));
  }
  normal(x, z, out = new V3()) {
    const e = 6;
    return out.set(this.bed(x - e, z) - this.bed(x + e, z), 2 * e, this.bed(x, z - e) - this.bed(x, z + e)).normalize();
  }
  /** Distance along a ray to the ground or sea, or Infinity. */
  raycast(o, d, max) {
    let t = 0, prev = 0;
    for (let i = 0; i < 220 && t < max; i++) {
      const y = o.y + d.y * t, gap = y - this.surface(o.x + d.x * t, o.z + d.z * t);
      if (gap < 0) {
        let a = prev, b = t;
        for (let k = 0; k < 12; k++) {
          const m = (a + b) / 2;
          if (o.y + d.y * m < this.surface(o.x + d.x * m, o.z + d.z * m)) b = m;
          else a = m;
        }
        return b;
      }
      if (gap > 950 && d.y >= 0) return Infinity;
      prev = t;
      t += Math.max(0.6, gap * 0.45);
    }
    return Infinity;
  }

  build(renderer, tex, quality) {
    const h = this.h;
    // Exact heights for the vertex shader.
    this.heightTex = new THREE.DataTexture(h, N, N, THREE.RedFormat, THREE.FloatType);
    this.heightTex.needsUpdate = true;
    // Smooth normals and a fine-grained shore height for the pixel shader.
    const px = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) {
      const up = j ? -N : 0, dn = j < N - 1 ? N : 0;
      for (let i = 0; i < N; i++) {
        const k = j * N + i, l = i ? -1 : 0, r = i < N - 1 ? 1 : 0;
        const gx = (h[k + l] - h[k + r]) / ((r - l) * CELL), gz = (h[k + up] - h[k + dn]) / (((dn - up) / N) * CELL);
        const s = 127.5 / Math.sqrt(gx * gx + gz * gz + 1), q = k * 4;
        px[q] = gx * s + 127.5;
        px[q + 1] = gz * s + 127.5;
        px[q + 2] = clamp((h[k] + 16) / 32) * 255;
        px[q + 3] = 255;
      }
    }
    const nrm = new THREE.DataTexture(px, N, N);
    nrm.minFilter = THREE.LinearMipmapLinearFilter;
    nrm.magFilter = THREE.LinearFilter;
    nrm.generateMipmaps = true;
    nrm.anisotropy = 4;
    nrm.needsUpdate = true;
    this.ground.flipY = false;
    this.ground.generateMipmaps = true;
    this.ground.minFilter = THREE.LinearMipmapLinearFilter;
    this.ground.needsUpdate = true;

    this.pyramid();
    this.mesh = new THREE.Mesh(this.gridGeometry(1400), this.material(tex, nrm, quality));
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.reach = quality.low ? 1.5 : 2.1;
    return this.mesh;
  }

  /** Lowest and highest point of every quadtree node, for culling and level choice. */
  pyramid() {
    this.levels = [];
    const n = SIZE / LEAF, s = N / n, lo = new Float32Array(n * n), hi = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let a = 1e9, b = 0;
      for (let y = 0; y <= s; y++) for (let x = 0; x <= s; x++) {
        const v = Math.max(0, this.h[Math.min(N - 1, j * s + y) * N + Math.min(N - 1, i * s + x)]);
        if (v < a) a = v;
        if (v > b) b = v;
      }
      lo[j * n + i] = a;
      hi[j * n + i] = b;
    }
    this.levels.push({ n, lo, hi });
    for (let l = 1; l <= TOP; l++) {
      const p = this.levels[l - 1], m = p.n >> 1, a = new Float32Array(m * m), b = new Float32Array(m * m);
      for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
        const k = j * 2 * p.n + i * 2;
        a[j * m + i] = Math.min(p.lo[k], p.lo[k + 1], p.lo[k + p.n], p.lo[k + p.n + 1]);
        b[j * m + i] = Math.max(p.hi[k], p.hi[k + 1], p.hi[k + p.n], p.hi[k + p.n + 1]);
      }
      this.levels.push({ n: m, lo: a, hi: b });
    }
  }

  gridGeometry(max) {
    const g = new THREE.InstancedBufferGeometry(), pos = [], idx = [], w = GRID + 3;
    for (let j = -1; j <= GRID + 1; j++) for (let i = -1; i <= GRID + 1; i++) {
      const skirt = i < 0 || j < 0 || i > GRID || j > GRID ? 1 : 0;
      pos.push(clamp(i, 0, GRID), skirt, clamp(j, 0, GRID));
    }
    for (let j = 0; j < w - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i;
      if ((i + j) & 1) idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      else idx.push(a, a + w, a + w + 1, a, a + w + 1, a + 1);
    }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    this.nodes = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.nodes.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aNode', this.nodes);
    g.instanceCount = 0;
    return g;
  }

  /** Picks which pieces to draw, and how fine, for this camera. */
  update(camera) {
    const cam = camera.position, reach = this.reach, out = this.nodes.array, max = out.length / 4;
    _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _fr.setFromProjectionMatrix(_pm);
    let count = 0;
    const emit = (x, z, s) => {
      if (count >= max) return;
      const o = count++ * 4;
      out[o] = x;
      out[o + 1] = z;
      out[o + 2] = s;
      out[o + 3] = s * reach;
    };
    const visit = (l, i, j, lo, hi) => {
      const s = LEAF * 2 ** l, x = -HALF + i * s, z = -HALF + j * s;
      if (l >= 0) {
        const p = this.levels[l], k = j * p.n + i;
        lo = p.lo[k];
        hi = p.hi[k];
      }
      _bx.min.set(x, lo - 2, z);
      _bx.max.set(x + s, hi + 1, z + s);
      if (!_fr.intersectsBox(_bx)) return;
      if (l > FINEST && _bx.distanceToPoint(cam) < s * reach) {
        for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) visit(l - 1, i * 2 + a, j * 2 + b, lo, hi);
      } else emit(x, z, s);
    };
    visit(TOP, 0, 0, 0, 0);
    // Open ocean out to the horizon.
    for (const s of [SIZE, SIZE * 3]) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      if (!i && !j) continue;
      const x = i * s - s / 2, z = j * s - s / 2;
      _bx.min.set(x, -2, z);
      _bx.max.set(x + s, 2, z + s);
      if (_fr.intersectsBox(_bx)) emit(x, z, s);
    }
    this.nodes.clearUpdateRanges();
    this.nodes.addUpdateRange(0, count * 4);
    this.nodes.needsUpdate = true;
    this.mesh.geometry.instanceCount = count;
  }

  material(tex, nrm, quality) {
    const strips = Object.values(STRIPS);
    const numbers = numberSheet(strips);
    const own = {
      uHeight: { value: this.heightTex }, uNrm: { value: nrm }, uGround: { value: this.ground },
      uRock: { value: tex.rock }, uGrass: { value: tex.grass }, uGravel: { value: tex.gravel }, uWaves: { value: tex.waves }, uNumbers: { value: numbers },
      uStripA: { value: strips.map((s) => new THREE.Vector4(s.x, s.z, Math.cos(s.heading * DEG), Math.sin(s.heading * DEG))) },
      uStripB: { value: strips.map((s) => new THREE.Vector4(s.length / 2, s.width / 2, s.paved ? 1 : 0, 0)) },
      uWaveAmp: (this.waveAmp = { value: 1 }),
    };
    const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
    if (quality.low) m.defines = { ...m.defines, LOWQ: 1 };
    m.shadowSide = THREE.FrontSide;
    return patch(m, 'terrain' + (quality.low ? 'L' : 'H'), (sh) => {
      Object.assign(sh.uniforms, own);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aNode;
          uniform highp sampler2D uHeight;
          float bed(vec2 p) {
            vec2 t = clamp((p * ${(1 / SIZE).toExponential(8)} + .5) * ${N}. - .5, 0., ${N - 1.001});
            ivec2 i = ivec2(t); vec2 f = fract(t);
            float a = texelFetch(uHeight, i, 0).r, b = texelFetch(uHeight, i + ivec2(1, 0), 0).r;
            float c = texelFetch(uHeight, i + ivec2(0, 1), 0).r, d = texelFetch(uHeight, i + ivec2(1, 1), 0).r;
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }`)
        .replace('#include <begin_vertex>', `
          float cellS = aNode.z / ${GRID}.;
          vec2 g = position.xz, wp0 = aNode.xy + g * cellS;
          float dd = distance(cameraPosition, vec3(wp0.x, max(0., bed(wp0)), wp0.y));
          float mk = clamp((dd / aNode.w - 1.5) / .42, 0., 1.);
          g -= fract(g * .5) * 2. * mk;
          vec2 wp1 = aNode.xy + g * cellS;
          vec3 transformed = vec3(wp1.x, max(0., bed(wp1)) - position.y * cellS * .35, wp1.y);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uNrm, uGround, uRock, uGrass, uGravel, uWaves, uNumbers;
          uniform vec4 uStripA[${strips.length}], uStripB[${strips.length}];
          uniform float uWaveAmp;
          float gAO, gWater;
          vec3 gN;
          vec3 bend(vec3 n, vec2 d, float k) { return normalize(n + vec3(d.x, 0., d.y) * k); }
          float box(vec2 p, vec2 b, float e) { vec2 q = smoothstep(b + e, b - e, abs(p)); return q.x * q.y; }`)
        .replace('#include <map_fragment>', LAND)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gN, 0.)).xyz);')
        .replace('#include <aomap_fragment>', `
          reflectedLight.indirectDiffuse *= gAO;
          reflectedLight.indirectSpecular *= mix(gAO * .6, 1., gWater);`);
    });
  }
}

const LAND = /* glsl */ `
  vec3 wp = vAirPos;
  float dist = distance(wp, cameraPosition), gRough = .95;
  vec2 tuv = wp.xz * ${(1 / SIZE).toExponential(8)} + .5;
  vec4 tn = texture2D(uNrm, tuv);
  vec3 N0 = vec3(tn.r * 2. - 1., 0., tn.g * 2. - 1.);
  N0.y = sqrt(max(.02, 1. - dot(N0.xz, N0.xz)));
  N0 = normalize(N0);
  float shore = tn.b * 32. - 16.;
  vec3 col;
  gN = N0; gAO = 1.; gWater = 0.;
  vec4 m1 = texture2D(uNoise, wp.xz * .00083), m2 = texture2D(uNoise, wp.xz * .0094);
  float swash = .22 * sin(uTime * .55 + m2.r * 14. + wp.x * .02) + (m2.g - .5) * .8;
  if (shore < swash && wp.y < .3) {
    // ---- Sea ----
    gWater = 1.;
    float dep = max(0., swash - shore), far = smoothstep(60., 2600., dist);
    vec2 w = wp.xz, dr = vec2(uTime * .9, uTime * .62);
    vec2 n1 = texture2D(uWaves, (w + dr * 1.4) * .0051).rg - .5;
    vec2 n2 = texture2D(uWaves, (w.yx - dr * .9) * .0193 + .3).rg - .5;
    vec2 n3 = texture2D(uWaves, (w + dr.yx * .5) * .083).rg - .5;
    vec4 swell = texture2D(uWaves, (w * vec2(.8, 1.) + dr * 2.6) * .00093);
    vec2 slope = (swell.rg - .5) * .34 + n1 * .62 * mix(1., .55, far) + n2.yx * .55 * mix(1., .16, far) + n3 * .5 * (1. - smoothstep(10., 260., dist));
    // Ansa's flood: still, brown, no surf.
    vec2 fa = vec2(${FLOODED.ax}., ${FLOODED.az}.), fl = vec2(${FLOODED.bx}., ${FLOODED.bz}.) - fa, fp = w - fa;
    float flood = smoothstep(${FLOODED.half + 330}., ${FLOODED.half + 120}., length(fp - fl * clamp(dot(fp, fl) / dot(fl, fl), 0., 1.)));
    slope *= uWaveAmp * mix(.35, 1., smoothstep(0., 5., dep)) * (1. - .82 * flood);
    gN = normalize(vec3(slope.x, 1., slope.y));
    vec3 deep = mix(vec3(.0035, .017, .026), vec3(.006, .026, .034), m1.g), shal = vec3(.035, .13, .12);
    col = mix(deep, shal, exp(-dep * .34)) + vec3(.05, .055, .045) * exp(-dep * 1.6);
    col = mix(col, mix(vec3(.075, .064, .04), vec3(.045, .046, .034), smoothstep(.2, 1.8, dep)) * (.8 + .5 * m2.g), flood);
    // Crests, then surf along the shore.
    float crest = texture2D(uWaves, (w + dr * 1.4) * .0051).b * .6 + texture2D(uWaves, (w.yx - dr * .9) * .0193 + .3).b * .4;
    vec4 wind = texture2D(uNoise, (w - dr * .6) * vec2(.0021, .0047));
    float cap = smoothstep(.76 - .05 * uWaveAmp, .86, crest + (texture2D(uNoise, w * .031).b - .5) * .3) * smoothstep(.52, .7, wind.g * .7 + m1.b * .3) * uWaveAmp;
    float lace = texture2D(uNoise, w * .06 + n2 * .06 + uTime * .006).a;
    float line = smoothstep(.5, 1., sin(dep * 1.25 - uTime * .75 + m2.r * 9.)) * exp(-dep * .42);
    float surf = smoothstep(.62, .1, lace + dep * .11 - line * .55) * smoothstep(7.5, 0., dep) + exp(-dep * 3.2) * .7;
    float foam = clamp(max(cap * .75, surf), 0., 1.) * mix(1., .7, far) * (1. - flood);
    col = mix(col, vec3(.62, .66, .67), foam);
    gRough = mix(mix(.07, .2, far), .85, foam);
  } else {
    // ---- Land ----
    vec3 gd = texture2D(uGround, tuv).rgb;
    float steep = 1. - N0.y, alt = wp.y;
    gAO = mix(.32, 1., gd.r);
    float bedY = alt + (m1.r - .5) * 70. + wp.x * .012 - wp.z * .007 + (m2.r - .5) * 9.;
    vec4 bands = texture2D(uNoise, vec2(bedY * .0061, .37)), fine = texture2D(uNoise, vec2(bedY * .041, .71));
    float ledge = smoothstep(.42, .62, bands.g * .65 + fine.g * .35);
    vec4 g2 = texture2D(uGrass, wp.xz * .021);
    float riser = smoothstep(.5, .3, bands.g * .4 + fine.g * .6);
    float rocky = smoothstep(.2, .36, steep + (m2.g - .5) * .24 + (riser - .4) * .2 * smoothstep(.05, .16, steep) + (gd.g - .55) * .08);
    // Rock: stacked lava flows, projected from three sides so cliffs do not smear.
    vec3 bw = pow(abs(N0), vec3(5.));
    bw /= bw.x + bw.y + bw.z;
    vec3 rN = N0; float rH = .5;
    if (rocky > .01) {
      vec3 q = wp * vec3(.021, .034, .021);
      vec3 a = texture2D(uRock, q.zy).rgb, b = texture2D(uRock, q.xz).rgb, c = texture2D(uRock, q.xy).rgb;
      vec3 d = vec3(0., a.g - .5, a.r - .5) * bw.x + vec3(b.r - .5, 0., b.g - .5) * bw.y + vec3(c.r - .5, c.g - .5, 0.) * bw.z;
      rH = a.b * bw.x + b.b * bw.y + c.b * bw.z;
      #ifndef LOWQ
      float nearK = 1. - smoothstep(60., 420., dist);
      if (nearK > 0.) {
        q = wp * vec3(.13, .19, .13);
        a = texture2D(uRock, q.zy).rgb; b = texture2D(uRock, q.xz).rgb; c = texture2D(uRock, q.xy).rgb;
        d += (vec3(0., a.g - .5, a.r - .5) * bw.x + vec3(b.r - .5, 0., b.g - .5) * bw.y + vec3(c.r - .5, c.g - .5, 0.) * bw.z) * .9 * nearK;
        rH = mix(rH, a.b * bw.x + b.b * bw.y + c.b * bw.z, .45 * nearK);
      }
      #endif
      d.y += (fine.r - .5) * .9;
      rN = normalize(N0 + d * 1.5);
    }
    vec3 rock = mix(vec3(.052, .047, .043), vec3(.15, .132, .115), clamp(rH * .8 + (bands.r - .5) * 1.1 + (fine.g - .5) * .5, 0., 1.));
    rock = mix(rock, vec3(.17, .115, .062), smoothstep(.52, .72, m2.b * .6 + bands.b * .4) * .4);
    rock *= mix(.55, 1.12, ledge) * mix(.6, 1., smoothstep(0., .5, rH));
    // Turf: lush in the wet ground, straw-coloured on the dry shoulders.
    float wet = clamp(gd.g * 1.25 - .28 + (m1.g - .5) * .9 - alt * .0005, 0., 1.);
    vec3 turf = mix(vec3(.165, .15, .052), vec3(.05, .088, .02), wet);
    turf = mix(turf, vec3(.105, .118, .032), smoothstep(.35, .65, m2.r));
    turf = mix(turf, vec3(.12, .092, .046), smoothstep(320., 760., alt + (m2.g - .5) * 260.) * .75);
    turf *= (.62 + .74 * g2.b) * (.8 + .42 * texture2D(uNoise, wp.xz * .0031 + .2).b);
    float n3k = 1. - smoothstep(14., 130., dist);
    vec3 g3 = texture2D(uGrass, wp.xz * .19).rgb;
    turf *= mix(1., .55 + .95 * g3.b, n3k);
    vec3 tN = bend(N0, (g2.rg - .5) * .5 + (g3.rg - .5) * 1.1 * n3k + (m2.rg - .5) * .25, 1.);
    // Scree under the cliffs, black sand by the water.
    float scree = smoothstep(.56, .74, gd.b + (m2.b - .5) * .25) * smoothstep(.06, .2, steep) * (1. - rocky);
    vec3 gv = texture2D(uGravel, wp.xz * .07).rgb;
    turf = mix(turf, mix(vec3(.07, .064, .057), vec3(.15, .138, .12), gv.b), scree * .85);
    float sand = smoothstep(4.2, 1.1, shore + (m2.r - .5) * 3.4) * (1. - smoothstep(.16, .34, steep));
    vec3 beach = mix(vec3(.03, .029, .028), vec3(.105, .1, .092), gv.b * .7 + m2.g * .3) * mix(.5, 1., smoothstep(.1, 1.6, shore - swash));
    turf = mix(turf, beach, sand);
    tN = bend(tN, gv.rg - .5, max(sand, scree) * .8 * (1. - smoothstep(20., 200., dist)));
    col = mix(turf, rock, rocky);
    gN = normalize(mix(tN, rN, rocky));
    gRough = mix(mix(.96, .55, sand * smoothstep(1.6, .1, shore - swash)), mix(.9, .62, gd.g), rocky);
    // Becks, and falls where they go over an edge.
    float beck = smoothstep(.83, .93, gd.g + (m2.b - .5) * .1) * smoothstep(3., 9., alt);
    col = mix(col, mix(vec3(.02, .026, .026), vec3(.4, .43, .44), smoothstep(.16, .4, steep) * (.55 + .45 * texture2D(uNoise, vec2(wp.x * .05, wp.y * .02 + uTime * .5)).g)), beck * .8);
    gRough = mix(gRough, .3, beck * .7);
    // ---- Airstrips ----
    for (int i = 0; i < ${Object.keys(STRIPS).length}; i++) {
      vec4 A = uStripA[i], B = uStripB[i];
      vec2 p = wp.xz - A.xy;
      vec2 s = vec2(p.x * A.z + p.y * A.w, p.x * A.w - p.y * A.z); // x across, y along the landing direction
      if (abs(s.x) > B.y + 26. || abs(s.y) > B.x + 70.) continue;
      float px = fwidth(s.x) + fwidth(s.y);
      float frayed = B.z > .5 ? .25 : 3.2;
      float on = box(s + (m2.gb - .5) * frayed * 2., B.yx + (B.z > .5 ? vec2(2., 6.) : vec2(0.)), frayed + px);
      if (on <= 0.) continue;
      vec3 gr = texture2D(uGravel, wp.xz * .23).rgb, big = texture2D(uNoise, s * vec2(.02, .004)).rgb;
      vec3 srf = B.z > .5
        ? mix(vec3(.035, .036, .038), vec3(.085, .085, .086), big.r * .7 + gr.b * .4)
        : mix(vec3(.10, .092, .078), vec3(.215, .195, .163), gr.b * .55 + big.g * .55) * mix(.8, 1.06, smoothstep(0., B.y * .6, abs(abs(s.x) - B.y * .28)));
      float rub = exp(-pow(abs(abs(s.x) - 2.6) * .34, 2.)) * smoothstep(B.x - 60., B.x - 190., abs(s.y)) * smoothstep(B.x - 640., B.x - 300., abs(s.y));
      srf *= 1. - .55 * rub;
      if (B.z > .5) {
        float e = max(px, .04), paint = 0.;
        float al = abs(s.y), end = B.x - al;
        paint = max(paint, smoothstep(.45 + e, .45 - e, abs(s.x)) * smoothstep(.5, .5 - e * .02, abs(fract(s.y / 60.) - .5) * 1.66) * step(130., end));
        paint = max(paint, smoothstep(.45 + e, .45 - e, abs(abs(s.x) - B.y + 1.4)) * step(4., end));
        float bar = smoothstep(.9 + e, .9 - e, abs(mod(abs(s.x), 3.6) - 1.8)) * step(abs(s.x), B.y - 3.4);
        paint = max(paint, bar * step(8., end) * step(end, 38.));
        paint = max(paint, smoothstep(4.5 + e, 4.5 - e, abs(abs(s.x) - 9.)) * step(300., end) * step(end, 345.));
        vec2 nq = vec2(s.x * -sign(s.y), end - 50.); // digits face the pilot on approach
        nq.x = s.y < 0. ? s.x : -s.x;
        if (abs(nq.x) < 9. && nq.y > 0. && nq.y < 20.) {
          float cell = float(i) * 2. + (s.y < 0. ? 0. : 1.);
          paint = max(paint, texture2D(uNumbers, vec2((cell + (nq.x + 9.) / 18.) / ${Object.keys(STRIPS).length * 2}., nq.y / 20.)).r);
        }
        paint *= .5 + .5 * smoothstep(.34, .6, big.g * .5 + gr.b * .5 + .12);
        srf = mix(srf, vec3(.62), paint * (1. - .5 * rub));
      }
      col = mix(col, srf, on);
      gN = normalize(mix(gN, normalize(vec3((gr.r - .5) * .5, 1., (gr.g - .5) * .5)), on));
      gRough = mix(gRough, B.z > .5 ? .82 : .95, on);
      gAO = mix(gAO, 1., on);
    }
  }
  diffuseColor.rgb = col;
`;

/** Runway numbers, two per strip, drawn once. */
function numberSheet(strips) {
  const c = document.createElement('canvas');
  c.width = strips.length * 2 * 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.font = '700 118px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  strips.forEach((s, i) => {
    if (!s.paved) return;
    [s.number, s.other].forEach((t, k) => g.fillText(t, (i * 2 + k) * 128 + 64, 68, 116));
  });
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}

const _pm = new THREE.Matrix4(), _fr = new THREE.Frustum(), _bx = new THREE.Box3();
