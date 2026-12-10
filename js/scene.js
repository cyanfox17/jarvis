// The arena in 3D. Foes, hexes and shots sit at their depth, the floor recedes into the
// void and the hand floats in front of everything. Positions still come from the game's
// screen maths: a point at screen (x, y) with depth z lands on the same pixel as before,
// so aiming and hits are unchanged. Only the drawing is new.

import * as THREE from '../vendor/three/three.module.min.js';
import { depthScale } from './world.js';
import { POSE, FINGER_ORDER } from './gestures.js';
import { SPELL, POSE_INFO, SHIELD_DELAY } from './spells.js';
import { rgba, glowSprite, sigil, boltPath } from './fx.js';
import { TAU, clamp, rand, easeOutCubic } from './util.js';

THREE.ColorManagement.enabled = false; // colours are used exactly as they are written

const FOV = 60;          // vertical field of view, in degrees
const FLOOR_DROP = 0.45; // how far below the middle the floor sits, in screen heights
const IDLE = '#8d86b8';  // folded fingers
const STARS = 260;
const DOTS = 1600;
const UP = new THREE.Vector3(0, 1, 0);

// Draw order, back to front. Everything shares one transparent pass, sorted by these
// numbers, so the layers stack in the order they are listed here.
const ORDER = { stars: 0, floor: 1, rift: 2, smoke: 3, under: 4, seal: 9, foes: 10, parts: 11, halo: 12, core: 13, shots: 14, mid: 15, shields: 16, hand: 20, hurt: 21, over: 24, particles: 25 };

const colours = new Map();
function colour(hex) {
  let c = colours.get(hex);
  if (!c) { c = new THREE.Color(hex); colours.set(hex, c); }
  return c;
}

const textures = new WeakMap();
function textureOf(canvas) {
  let t = textures.get(canvas);
  if (!t) { t = new THREE.CanvasTexture(canvas); textures.set(canvas, t); }
  return t;
}

let shared = null;
function geometry() {
  if (shared) return shared;
  const rune = new THREE.Shape();
  [[0, -1.15], [0.58, -0.45], [0.58, 0.45], [0, 1.15], [-0.58, 0.45], [-0.58, -0.45]]
    .forEach(([x, y], i) => (i ? rune.lineTo(x, y) : rune.moveTo(x, y)));
  const octa = new THREE.OctahedronGeometry(1);
  shared = {
    plane: new THREE.PlaneGeometry(1, 1),
    disc: new THREE.CircleGeometry(1, 48),
    sphere: new THREE.SphereGeometry(1, 16, 12),
    ico: new THREE.IcosahedronGeometry(1, 2),
    icoBig: new THREE.IcosahedronGeometry(1, 3),
    octa,
    octaEdges: new THREE.EdgesGeometry(octa),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 8, 1, true),
    robe: new THREE.LatheGeometry([
      new THREE.Vector2(0, 1.05), new THREE.Vector2(0.62, 0.9), new THREE.Vector2(0.78, 0.1),
      new THREE.Vector2(0.95, -0.7), new THREE.Vector2(1.02, -1.15), new THREE.Vector2(0, -1.15),
    ], 24),
    rune: new THREE.ShapeGeometry(rune),
  };
  return shared;
}

// ------------------------------------------------------------ materials ---

const lit = (color, emissive = '#000000', extra = {}) =>
  new THREE.MeshStandardMaterial({ color, emissive, roughness: 0.55, metalness: 0.05, transparent: true, ...extra });
const unlit = (color, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
const glowMaterial = (hex, opacity = 1) =>
  new THREE.SpriteMaterial({
    map: textureOf(glowSprite(hex)), transparent: true, opacity,
    depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
const sigilMaterial = (opacity = 1) =>
  new THREE.MeshBasicMaterial({
    map: textureOf(glowSprite('#ffffff')), transparent: true, opacity,
    depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });

function sprite(hex, diameter, opacity, name) {
  const s = new THREE.Sprite(glowMaterial(hex, opacity));
  s.scale.setScalar(diameter);
  s.name = name;
  return s;
}
function mesh(geo, material, name) {
  const m = new THREE.Mesh(geo, material);
  m.name = name;
  return m;
}
// A magic circle: two textured planes (outer ring, inner star) that turn against each other.
function sigilGroup() {
  const g = new THREE.Group();
  g.add(mesh(geometry().plane, sigilMaterial(), 'outer'), mesh(geometry().plane, sigilMaterial(), 'inner'));
  return g;
}

let sources = null;
function sigilSources() {
  if (!sources) {
    sources = {
      rift: sigil(SPELL.rift.color, 'rift', 384, 5),
      shield: sigil(SPELL.shield.color, 'ward', 384, 11),
      ward: sigil(SPELL.shield.color, 'ward', 256),
      clock: sigil(SPELL.stasis.color, 'clock', 512, 3),
    };
  }
  return sources;
}

let riftCanvas = null;
function riftDiscTexture() {
  if (!riftCanvas) {
    riftCanvas = document.createElement('canvas');
    riftCanvas.width = riftCanvas.height = 256;
    const g = riftCanvas.getContext('2d');
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(0,0,0,0.95)');
    grad.addColorStop(0.6, 'rgba(20,0,30,0.85)');
    grad.addColorStop(0.92, 'rgba(120,10,110,0.5)');
    grad.addColorStop(1, 'rgba(255,79,216,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
  }
  return textureOf(riftCanvas);
}

// ---------------------------------------------------------------- foes ---

const builders = {
  wisp() {
    const s = geometry(), g = new THREE.Group();
    g.add(mesh(s.ico, lit('#170632', '#3a1470', { roughness: 0.4 }), 'body'));
    for (const x of [-0.42, 0.42]) {
      const eye = mesh(s.sphere, unlit('#ff8af0'), 'eye');
      eye.position.set(x, -0.05, 0.84);
      eye.scale.setScalar(0.17);
      g.add(eye);
    }
    for (let i = 0; i < 4; i++) {
      const tail = mesh(s.cyl, unlit('#b07cff', 0.5), 'tail');
      tail.position.set((i - 1.5) * 0.38, -1.05, 0);
      tail.scale.set(0.1, 0.7, 0.1);
      g.add(tail);
    }
    g.add(sprite('#6a22ff', 5.6, 0.5, 'halo'), sprite('#ffffff', 3, 0, 'hurt'));
    return g;
  },
  wraith() {
    const s = geometry(), g = new THREE.Group();
    g.add(mesh(s.robe, lit('#2a0c52', '#12042a', { side: THREE.DoubleSide, roughness: 0.7 }), 'body'));
    const face = mesh(s.sphere, lit('#000000'), 'face');
    face.position.set(0, 0.42, 0.66);
    face.scale.set(0.44, 0.5, 0.25);
    g.add(face);
    for (const x of [-0.2, 0.2]) {
      const eye = mesh(s.sphere, unlit('#ff4fa8'), 'eye');
      eye.position.set(x, 0.42, 0.9);
      eye.scale.setScalar(0.1);
      g.add(eye);
    }
    g.add(sprite('#9a1cff', 5.2, 0.45, 'halo'), sprite('#ffffff', 3, 0, 'hurt'));
    return g;
  },
  hexer() {
    const s = geometry(), g = new THREE.Group();
    const body = mesh(s.octa, lit('#3d0a22', '#2a0517', { roughness: 0.4 }), 'body');
    body.scale.set(0.75, 1.1, 0.75);
    const edges = new THREE.LineSegments(s.octaEdges, new THREE.LineBasicMaterial({ color: '#ff6f9a', transparent: true, opacity: 0.85 }));
    edges.name = 'edges';
    edges.scale.copy(body.scale);
    g.add(body, edges, sprite('#ff1f5a', 4.8, 0.5, 'halo'), sprite('#ff2e6e', 0.8, 1, 'core'));
    for (let i = 0; i < 3; i++) g.add(sprite('#ff5a8a', 0.7, 0.8, `orb${i}`));
    g.add(sprite('#ffffff', 3, 0, 'hurt'));
    return g;
  },
  colossus() {
    const s = geometry(), g = new THREE.Group();
    g.add(mesh(s.icoBig, lit('#4a0c1c', '#1a0309', { roughness: 0.8 }), 'body'));
    for (const side of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.45, 0.7, 0), new THREE.Vector3(side * 0.9, 1.25, 0),
        new THREE.Vector3(side * 1.25, 1.0, 0), new THREE.Vector3(side * 1.15, 1.55, 0),
      ]);
      g.add(mesh(new THREE.TubeGeometry(curve, 16, 0.11, 8, false), lit('#1a0408', '#2a0006', { roughness: 0.5 }), 'horn'));
    }
    const eye = mesh(s.sphere, lit('#ffcf9a', '#402010'), 'eye');
    eye.position.set(0, -0.05, 0.9);
    eye.scale.set(0.42, 0.24, 0.1);
    const pupil = mesh(s.sphere, lit('#120205'), 'pupil');
    pupil.position.set(0, -0.05, 0.97);
    pupil.scale.set(0.07, 0.21, 0.06);
    const seal = sigilGroup();
    const src = sigil('#ff3355', 'seal', 384, 19);
    seal.children[0].material.map = textureOf(src.outer);
    seal.children[1].material.map = textureOf(src.inner);
    seal.children.forEach((c) => { c.material.opacity = 0.5; });
    seal.position.set(0, 0, -0.6);
    seal.scale.setScalar(3.2);
    seal.name = 'seal';
    g.add(eye, pupil, seal, sprite('#ff1a3c', 5.2, 0.45, 'halo'), sprite('#ff6a2a', 1.5, 0.9, 'core'), sprite('#ffffff', 3, 0, 'hurt'));
    return g;
  },
  rune() {
    const s = geometry(), g = new THREE.Group();
    g.add(mesh(s.rune, lit('#8fe3ff', '#3aa8ff', { opacity: 0.9, side: THREE.DoubleSide }), 'body'));
    g.add(sprite('#3aa8ff', 4.6, 0.45, 'halo'), sprite('#ffffff', 3, 0, 'hurt'));
    return g;
  },
};

const templates = new Map();
function foeTemplate(type) {
  let t = templates.get(type);
  if (!t) { t = builders[type](); templates.set(type, t); }
  return t;
}

// Draw order for each named part of a foe. Halos sit behind the body, so the body hides
// their centre; cores and the hurt flash are drawn over it.
const PART_ORDER = {
  seal: ORDER.seal, outer: ORDER.seal, inner: ORDER.seal, halo: ORDER.halo,
  core: ORDER.core, orb0: ORDER.core, orb1: ORDER.core, orb2: ORDER.core, hurt: ORDER.hurt,
  eye: ORDER.parts, pupil: ORDER.parts, tail: ORDER.parts, face: ORDER.parts, horn: ORDER.parts,
};

// A foe is a clone of its template, with its parts in draw order and its named parts looked up once.
function cloneFoe(type) {
  const g = foeTemplate(type).clone(true);
  g.traverse((o) => {
    if (o === g) return;
    o.renderOrder = PART_ORDER[o.name] ?? ORDER.foes;
    if (o.material && (o.name === 'halo' || o.parent?.name === 'seal')) o.material.depthTest = true;
  });
  const parts = {};
  for (const n of ['body', 'edges', 'halo', 'core', 'pupil', 'seal', 'hurt']) parts[n] = g.getObjectByName(n) || null;
  parts.orbs = [0, 1, 2].map((i) => g.getObjectByName(`orb${i}`)).filter(Boolean);
  parts.hurt.material = parts.hurt.material.clone(); // each foe flashes on its own
  g.userData.parts = parts;
  return g;
}

function animateFoe(g, e, t) {
  const p = g.userData.parts;
  switch (e.type) {
    case 'wisp':
      p.body.scale.setScalar(1 + Math.sin(t * 3) * 0.04);
      break;
    case 'hexer': {
      p.body.rotation.z = Math.sin(t * 1.3) * 0.15;
      p.edges.rotation.z = p.body.rotation.z;
      p.orbs.forEach((o, i) => {
        const a = t * 1.8 + (i / 3) * TAU;
        o.position.set(Math.cos(a) * 1.35, Math.sin(a) * 0.55, 0);
      });
      p.halo.scale.setScalar(e.charging ? 6.8 : 4.8);
      p.core.scale.setScalar(e.charging ? 1.4 : 0.8);
      break;
    }
    case 'colossus':
      p.pupil.position.x = Math.sin(t * 0.8) * 0.12;
      p.seal.rotation.z = 0.3 * t;               // the seal turns slowly, its star the other way
      p.seal.children[1].rotation.z = -0.69 * t;
      p.core.scale.setScalar(e.charging ? 2 : 1.5);
      break;
    case 'rune':
      p.body.rotation.z = Math.sin(t * 0.9) * 0.12;
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------- utilities ---

// Pools reuse objects frame to frame: begin() resets the count, next() hands one out,
// end() hides whatever was not used.
class Pool {
  constructor(parent, make) { this.parent = parent; this.make = make; this.items = []; this.used = 0; }
  begin() { this.used = 0; }
  next() {
    let o = this.items[this.used];
    if (!o) { o = this.make(); this.items.push(o); this.parent.add(o); }
    this.used++;
    o.visible = true;
    return o;
  }
  end() { for (let i = this.used; i < this.items.length; i++) this.items[i].visible = false; }
}

// Flat strips of colour in screen pixels: lines, rings and arcs. Rebuilt every frame into
// one buffer, so all of them cost a single draw call.
class Ribbons {
  constructor(parent, order) {
    this.max = 30000;
    this.pos = new Float32Array(this.max * 3);
    this.col = new Float32Array(this.max * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    parent.add(this.mesh);
    this.n = 0; this.hx = 0; this.hy = 0; this.z = 0;
  }
  setView(W, H, f) { this.hx = W / 2; this.hy = H / 2; this.z = -f; }
  begin() { this.n = 0; }
  vertex(x, y, r, g, b) {
    const i = this.n++ * 3;
    this.pos[i] = x - this.hx; this.pos[i + 1] = this.hy - y; this.pos[i + 2] = this.z;
    this.col[i] = r; this.col[i + 1] = g; this.col[i + 2] = b;
  }
  strip(pts, width, c, alpha = 1) {
    if (alpha <= 0 || width <= 0) return;
    const r = c.r * alpha, g = c.g * alpha, b = c.b * alpha;
    for (let i = 0; i < pts.length - 1; i++) {
      if (this.n + 6 > this.max) return;
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      const L = Math.hypot(x1 - x0, y1 - y0) || 1;
      const nx = (-(y1 - y0) / L) * width / 2, ny = ((x1 - x0) / L) * width / 2;
      this.vertex(x0 + nx, y0 + ny, r, g, b);
      this.vertex(x0 - nx, y0 - ny, r, g, b);
      this.vertex(x1 + nx, y1 + ny, r, g, b);
      this.vertex(x1 + nx, y1 + ny, r, g, b);
      this.vertex(x0 - nx, y0 - ny, r, g, b);
      this.vertex(x1 - nx, y1 - ny, r, g, b);
    }
  }
  arc(cx, cy, radius, a0, a1, width, c, alpha = 1, steps = 48) {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (a1 - a0) * (i / steps);
      pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
    }
    this.strip(pts, width, c, alpha);
  }
  flush() {
    this.geo.setDrawRange(0, this.n);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
}

const DOT_VERT = `
attribute float aSize; attribute vec3 aColor; attribute float aAlpha; uniform float uPixels;
varying vec3 vColor; varying float vAlpha;
void main() {
  vColor = aColor; vAlpha = aAlpha;
  gl_PointSize = aSize * uPixels;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const DOT_FRAG = `
uniform float uCore; varying vec3 vColor; varying float vAlpha;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  float a = smoothstep(1.0, 0.0, d);
  vec3 c = mix(vColor, vec3(1.0), uCore * smoothstep(0.45, 0.0, d));
  gl_FragColor = vec4(c, vAlpha * a);
}`;

// Soft round points for particles. Diameters are in screen pixels.
class Dots {
  constructor(parent, { additive, core, order }) {
    this.n = 0; this.hx = 0; this.hy = 0; this.z = 0;
    this.pos = new Float32Array(DOTS * 3);
    this.col = new Float32Array(DOTS * 3);
    this.size = new Float32Array(DOTS);
    this.alpha = new Float32Array(DOTS);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uPixels: { value: 1 }, uCore: { value: core } },
      vertexShader: DOT_VERT, fragmentShader: DOT_FRAG,
      transparent: true, depthTest: false, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = order;
    parent.add(this.points);
  }
  setView(W, H, f, pixels) {
    this.hx = W / 2; this.hy = H / 2; this.z = -f;
    this.material.uniforms.uPixels.value = pixels;
  }
  begin() { this.n = 0; }
  add(x, y, diameter, c, alpha) {
    if (this.n >= DOTS) return;
    const i = this.n++;
    this.pos[i * 3] = x - this.hx; this.pos[i * 3 + 1] = this.hy - y; this.pos[i * 3 + 2] = this.z;
    this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
    this.size[i] = diameter; this.alpha[i] = alpha;
  }
  flush() {
    this.geo.setDrawRange(0, this.n);
    for (const k of ['position', 'aColor', 'aSize', 'aAlpha']) this.geo.attributes[k].needsUpdate = true;
  }
}

const STAR_VERT = `
attribute float aSize; attribute float aPhase; attribute float aBright;
uniform float uTime; uniform float uPixels; varying float vAlpha;
void main() {
  vAlpha = aBright * (0.35 + 0.65 * abs(sin(uTime * 1.3 + aPhase)));
  gl_PointSize = aSize * uPixels;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const STAR_FRAG = `
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  gl_FragColor = vec4(vec3(0.87, 0.9, 1.0), vAlpha * smoothstep(1.0, 0.2, d));
}`;

const FLOOR_VERT = `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FLOOR_FRAG = `
uniform vec3 uColor; uniform float uSpacing; uniform float uFade; uniform float uTime;
varying vec3 vWorld;
void main() {
  vec2 g = vec2(vWorld.x, vWorld.z - uTime * 30.0) / uSpacing;
  vec2 l = abs(fract(g - 0.5) - 0.5) / fwidth(g);
  float line = 1.0 - min(min(l.x, l.y), 1.0);
  float fade = exp(-length(vWorld - cameraPosition) * uFade);
  gl_FragColor = vec4(uColor, line * fade * 0.6);
}`;

// ------------------------------------------------------------ the scene ---

const LIFT = 0.9; // raised fingertips reach this many hand sizes toward the viewer
const BG_DEEP = 0x06030f;
const WHITE = colour('#ffffff');

// A dashed circle. phase moves the dashes along, in pixels.
function dashedRing(layer, cx, cy, r, width, c, alpha, dash, gap, phase) {
  const period = dash + gap;
  const n = Math.max(8, Math.round((TAU * r) / period));
  const slot = TAU / n;
  const shift = phase / r;
  for (let i = 0; i < n; i++) {
    const a0 = shift + i * slot;
    layer.arc(cx, cy, r, a0, a0 + slot * (dash / period), width, c, alpha, 4);
  }
}

/**
 * The arena in 3D. Positions come in as screen pixels plus a depth scale (see
 * depthScale in world.js) and go out as points in front of a 60 degree camera, so each
 * one lands on the pixel the game's maths put it on: aiming and hits are unchanged.
 * Everything is drawn in one transparent pass, sorted by ORDER.
 */
export class Scene3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(BG_DEEP, 1);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 5, 60000);
    this.W = 1280;
    this.H = 720;
    this.f = 1;
    this.bg = null;
    this.pools = [];
    this.foePools = {};
    this.glowPools = new Map();
    this.sigilPools = new Map();
    this.v0 = new THREE.Vector3();
    this.v1 = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.buildLights();
    this.buildBackdrop();
    this.buildLayers();
    this.resize(this.W, this.H, 1);
  }

  buildLights() {
    this.scene.add(new THREE.HemisphereLight('#9d8cff', '#150a26', 1.5));
    const key = new THREE.DirectionalLight('#ffffff', 1.1);
    key.position.set(-400, 500, 600);
    this.scene.add(key);
  }

  // Stars sit in the far distance. The floor is a grid that recedes toward the middle of the screen.
  buildBackdrop() {
    const seeds = Array.from({ length: STARS }, () => ({
      x: Math.random(), y: Math.random(), z: rand(1.8, 3.2),
      size: rand(1.2, 2.6), phase: rand(TAU), bright: rand(0.4, 1),
    }));
    this.starSeeds = seeds;
    const geo = new THREE.BufferGeometry();
    this.starPos = new THREE.BufferAttribute(new Float32Array(STARS * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.starPos);
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(seeds.map((s) => s.size), 1));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(seeds.map((s) => s.phase), 1));
    geo.setAttribute('aBright', new THREE.Float32BufferAttribute(seeds.map((s) => s.bright), 1));
    this.stars = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPixels: { value: 1 } },
      vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.stars.frustumCulled = false;
    this.stars.renderOrder = ORDER.stars;
    this.scene.add(this.stars);

    const floorGeo = new THREE.PlaneGeometry(60000, 60000);
    floorGeo.rotateX(-Math.PI / 2);
    this.floor = new THREE.Mesh(floorGeo, new THREE.ShaderMaterial({
      uniforms: { uColor: { value: colour('#6f5bd6') }, uSpacing: { value: 90 }, uFade: { value: 1 }, uTime: { value: 0 } },
      vertexShader: FLOOR_VERT, fragmentShader: FLOOR_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.floor.position.z = -20000;
    this.floor.renderOrder = ORDER.floor;
    this.scene.add(this.floor);
  }

  buildLayers() {
    this.under = new Ribbons(this.scene, ORDER.under);
    this.mid = new Ribbons(this.scene, ORDER.mid);
    this.over = new Ribbons(this.scene, ORDER.over);
    this.glowDots = new Dots(this.scene, { additive: true, core: 0.9, order: ORDER.particles });
    this.smokeDots = new Dots(this.scene, { additive: false, core: 0, order: ORDER.smoke });
    for (const type of Object.keys(builders)) this.foePools[type] = this.pool(() => cloneFoe(type));
    this.riftDisc = this.pool(() => {
      const m = new THREE.Mesh(geometry().disc, new THREE.MeshBasicMaterial({
        map: riftDiscTexture(), transparent: true, depthTest: false, depthWrite: false,
      }));
      m.renderOrder = ORDER.rift;
      return m;
    });
    // One cylinder per finger, reused every frame.
    this.fingers = FINGER_ORDER.map(() => {
      const m = new THREE.Mesh(geometry().cyl, new THREE.MeshBasicMaterial({
        color: '#ffffff', transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      m.renderOrder = ORDER.hand;
      m.visible = false;
      this.scene.add(m);
      return m;
    });
  }

  // Pools of reusable objects. Every pool is emptied at the start of a frame and hides what it did not use.
  pool(make) {
    const p = new Pool(this.scene, make);
    this.pools.push(p);
    return p;
  }

  glowPool(hex, order) {
    const key = `${hex}|${order}`;
    let p = this.glowPools.get(key);
    if (!p) {
      p = this.pool(() => {
        const s = sprite(hex, 1, 1, 'glow');
        s.renderOrder = order;
        return s;
      });
      this.glowPools.set(key, p);
    }
    return p;
  }

  // A soft glow centred on screen point (x, y), px across on screen.
  glowAt(hex, order, x, y, ds, px, alpha) {
    const s = this.glowPool(hex, order).next();
    this.at(x, y, ds, s.position);
    s.scale.setScalar(px / ds);
    s.material.opacity = alpha;
    return s;
  }

  // A magic circle: two textured planes, an outer ring and an inner star.
  sigilPool(key, pair, order) {
    let p = this.sigilPools.get(key);
    if (!p) {
      p = this.pool(() => {
        const g = new THREE.Group();
        for (const [name, canvas] of [['outer', pair.outer], ['inner', pair.inner]]) {
          const m = new THREE.Mesh(geometry().plane, new THREE.MeshBasicMaterial({
            map: textureOf(canvas), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
          }));
          m.name = name;
          m.renderOrder = order;
          g.add(m);
        }
        return g;
      });
      this.sigilPools.set(key, p);
    }
    return p;
  }

  // Places a magic circle of screen radius r. As in fx.drawSigil, the star turns against the ring.
  placeSigil(pool, x, y, ds, r, spin, alpha) {
    const g = pool.next();
    this.at(x, y, ds, g.position);
    g.scale.setScalar((2 * r) / ds);
    g.children[0].rotation.z = -spin; // canvas angles run clockwise, world angles do not
    g.children[1].rotation.z = 1.3 * spin;
    for (const m of g.children) m.material.opacity = alpha;
    return g;
  }

  // A lightning-like line with the look of fx.strokePath: a soft halo, a coloured band, a white core.
  polyline(layer, pts, width, c, alpha) {
    layer.strip(pts, width * 5, c, alpha * 0.18);
    layer.strip(pts, width * 2, c, alpha * 0.5);
    layer.strip(pts, Math.max(1, width * 0.7), WHITE, alpha);
  }

  /** Screen point (x, y) at depth scale ds, as a world position in front of the camera. */
  at(x, y, ds = 1, out = new THREE.Vector3()) {
    return out.set((x - this.W / 2) / ds, (this.H / 2 - y) / ds, -this.f / ds);
  }

  // Raised fingertips reach toward the viewer, so they look nearer than the palm.
  liftDs(size) {
    return this.f / (this.f - LIFT * size);
  }

  tipDs(hand, finger) {
    return hand.up[finger] ? this.liftDs(hand.size) : 1;
  }

  // The sky: the old night gradient, drawn once per resize and stretched over the screen.
  buildBackground() {
    const cw = Math.max(64, Math.round(this.W / 3));
    const ch = Math.max(64, Math.round(this.H / 3));
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const g = c.getContext('2d');
    const k = cw / this.W;
    const m = Math.max(this.W, this.H) * k;
    const grad = g.createRadialGradient(cw * 0.5, ch * 0.55, 0, cw * 0.5, ch * 0.55, m * 0.75);
    grad.addColorStop(0, '#1d1240');
    grad.addColorStop(0.55, '#0c0820');
    grad.addColorStop(1, '#04030b');
    g.fillStyle = grad;
    g.fillRect(0, 0, cw, ch);
    // Two soft colour blooms, fading to nothing at their edges.
    const bloom = (x, y, radius, hex, alpha) => {
      const b = g.createRadialGradient(x, y, 0, x, y, radius);
      b.addColorStop(0, rgba(hex, alpha));
      b.addColorStop(1, rgba(hex, 0));
      g.fillStyle = b;
      g.fillRect(0, 0, cw, ch);
    };
    g.save();
    g.globalCompositeOperation = 'lighter';
    bloom(cw * 0.3, ch * 0.35, m * 0.45, '#3b1d7a', 0.35);
    bloom(cw * 0.72, ch * 0.7, m * 0.4, '#0f4a6e', 0.3);
    g.restore();
    const tex = new THREE.CanvasTexture(c);
    if (this.bg) this.bg.dispose();
    this.bg = tex;
    this.scene.background = tex;
  }

  placeStars() {
    const v = this.v0;
    this.starSeeds.forEach((s, i) => {
      this.at(s.x * this.W, s.y * this.H, depthScale(s.z), v);
      this.starPos.setXYZ(i, v.x, v.y, v.z);
    });
    this.starPos.needsUpdate = true;
  }

  resize(W, H, dpr) {
    this.W = W;
    this.H = H;
    // The focal length that makes one world unit equal one pixel on the screen plane.
    this.f = (H / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(W, H, false);
    this.camera.aspect = W / H;
    this.camera.updateProjectionMatrix();
    for (const l of [this.under, this.mid, this.over]) l.setView(W, H, this.f);
    this.glowDots.setView(W, H, this.f, dpr);
    this.smokeDots.setView(W, H, this.f, dpr);
    this.stars.material.uniforms.uPixels.value = dpr;
    this.floor.position.y = -FLOOR_DROP * H;
    this.floor.material.uniforms.uFade.value = 1.2 / this.f;
    this.placeStars();
    this.buildBackground();
  }

  // ------------------------------------------------------------ frame ---

  render({ now, fx, world = null, caster = null, hand = null }) {
    // Camera shake moves the whole picture, as the old canvas translate did.
    this.camera.position.set(-fx.shakeX, fx.shakeY, 0);
    this.stars.material.uniforms.uTime.value = now;
    this.floor.material.uniforms.uTime.value = now;

    for (const p of this.pools) p.begin();
    for (const l of [this.under, this.mid, this.over]) l.begin();
    this.glowDots.begin();
    this.smokeDots.begin();

    if (world) this.drawWorld(world, now);
    this.drawParticles(fx);
    if (hand) {
      this.drawHand(hand);
      if (caster && caster.enabled) this.drawCaster(caster, hand, now);
    }
    for (const m of this.fingers) m.visible = !!hand;

    for (const p of this.pools) p.end();
    for (const l of [this.under, this.mid, this.over]) l.flush();
    this.glowDots.flush();
    this.smokeDots.flush();
    this.renderer.render(this.scene, this.camera);
  }

  drawWorld(world, now) {
    const u = world.unitScale();
    for (const r of world.rifts) this.drawRift(r, now);
    for (const e of world.enemies) this.drawFoe(e, now);
    for (const h of world.hexes) this.drawHex(h, now, u);
    for (const s of world.shots) this.drawShot(s, u);
    for (const a of world.arcs) this.drawArc(a, u);
    for (const s of world.shields) this.drawShield(s, now);
  }

  drawRift(r, now) {
    const open = clamp(r.t / 0.35, 0, 1);
    const close = clamp((r.life - r.t) / 0.35, 0, 1);
    const R = r.r * easeOutCubic(Math.min(open, close));
    if (R < 2) return;
    const disc = this.riftDisc.next();
    this.at(r.x, r.y, 1, disc.position);
    disc.scale.setScalar(R);
    this.placeSigil(this.sigilPool('rift', sigilSources().rift, ORDER.rift), r.x, r.y, 1, R * 1.08, now * 2.6, 0.95);
    for (let i = 0; i < 3; i++) {
      const a0 = now * (3 + i) + i;
      this.under.arc(r.x, r.y, R * (0.35 + i * 0.2), a0, a0 + 1.6, 3, colour('#ffd6f6'), 0.7, 40);
    }
  }

  drawFoe(e, now) {
    const pool = this.foePools[e.type];
    if (!pool) return;
    const ds = depthScale(e.z);
    const g = pool.next();
    this.at(e.sx, e.sy, ds, g.position);
    // The screen radius is r * ds * u, so dividing by ds leaves the world radius r * u.
    g.scale.setScalar((e.sr / ds) * (0.3 + 0.7 * clamp(e.life * 2.5, 0, 1)));
    animateFoe(g, e, now + e.phase);
    g.userData.parts.hurt.material.opacity = clamp(e.hurt * 5, 0, 1);
  }

  drawHex(h, now, u) {
    const tr = 34 * u * (1 + (1 - h.t) * 1.4);
    dashedRing(this.mid, h.tx, h.ty, tr, 2 + h.t * 3, colour('#ff3d7f'), 0.25 + h.t * 0.65, 8, 8, -now * 40);
    const ds = depthScale(h.z);
    const r = 16 * u * ds;
    this.glowAt('#ff2e6e', ORDER.shots, h.x, h.y, ds, r * 3.2 * 2, 0.8);
    this.glowAt('#ffd0e0', ORDER.shots, h.x, h.y, ds, r * 1.2 * 2, 0.9);
  }

  drawShot(s, u) {
    const ds = depthScale(s.z);
    const sc = ds * u;
    if (s.kind === 'fire') {
      const r = (26 + s.power * 26) * sc;
      this.glowAt(SPELL.burst.color, ORDER.shots, s.x, s.y, ds, r * 2.4 * 2, 0.9);
      this.glowAt('#fff0c0', ORDER.shots, s.x, s.y, ds, r * 2, 1);
      return;
    }
    const r = (s.kind === 'reflect' ? 22 : 15) * sc;
    // A short streak trailing behind the bolt.
    this.mid.strip([[s.x - (s.vx || 0) * 0.03, s.y - (s.vy || 0) * 0.03], [s.x, s.y]], r * 0.7, colour(s.color), 0.7);
    this.glowAt(s.color, ORDER.shots, s.x, s.y, ds, r * 2.4 * 2, 0.9);
    this.glowAt('#ffffff', ORDER.shots, s.x, s.y, ds, r * 0.9 * 2, 0.9);
  }

  drawShield(s, now) {
    const age = clamp((s.age || 0) * 4, 0, 1);
    this.glowAt(SPELL.shield.color, ORDER.shots, s.x, s.y, 1, s.r * 1.25 * 2, 0.22);
    this.placeSigil(this.sigilPool('ward384', sigilSources().shield, ORDER.shields), s.x, s.y, 1, s.r * (0.8 + 0.2 * age), now * 1.2, 0.95);
  }

  drawArc(a, u) {
    const alpha = a.life / a.max;
    const c = colour(a.color);
    for (let i = 0; i < a.pts.length - 1; i++) {
      const [x1, y1] = a.pts[i];
      const [x2, y2] = a.pts[i + 1];
      this.polyline(this.mid, boltPath(x1, y1, x2, y2, 0.18, 6), 3.2 * u, c, alpha);
      if (Math.random() < 0.5) this.polyline(this.mid, boltPath(x1, y1, x2, y2, 0.3, 4), 1.4 * u, c, alpha * 0.7);
    }
  }

  // Sparks, rings, glows and smoke from fx. Smoke goes under the foes, the rest over them.
  drawParticles(fx) {
    const smoke = colour('#1a0f2e');
    for (const p of fx.parts) {
      const a = clamp(p.life / p.max, 0, 1);
      if (p.kind === 'glow') {
        this.glowDots.add(p.x, p.y, 2 * p.size * (0.4 + a * 0.6), colour(p.color), a);
      } else if (p.kind === 'smoke') {
        this.smokeDots.add(p.x, p.y, 2 * p.size, smoke, a * 0.55);
      } else if (p.kind === 'spark') {
        this.over.strip([[p.x, p.y], [p.x - p.vx * 0.05, p.y - p.vy * 0.05]], p.size, colour(p.color), a);
      } else if (p.kind === 'ring') {
        const t = 1 - a;
        this.over.arc(p.x, p.y, p.size * (0.3 + t * 0.9), 0, TAU, p.width * a + 0.5, colour(p.color), a, 48);
      }
    }
  }

  // The hand: a palm ring and five fingers from the palm. Raised fingers reach toward the viewer.
  drawHand(hand) {
    const { palm, size } = hand;
    const tint = POSE_INFO[hand.pose].color;
    this.over.arc(palm.x, palm.y, size * 0.3, 0, TAU, 1.5, WHITE, 0.12, 48);
    const P0 = this.at(palm.x, palm.y, 1, this.v0);
    FINGER_ORDER.forEach((f, i) => {
      const t = hand.tips[f];
      const on = hand.up[f];
      const ds = this.tipDs(hand, f);
      const c = on ? tint : IDLE;
      const P1 = this.at(t.x, t.y, ds, this.v1);
      const dir = this.v2.subVectors(P1, P0);
      const len = dir.length();
      const m = this.fingers[i];
      m.position.addVectors(P0, P1).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(UP, dir.divideScalar(len));
      const r = (on ? 3 : 2) / ((1 + ds) / 2); // radius in world units, from screen pixels
      m.scale.set(r, len, r);
      m.material.color.set(c);
      m.material.opacity = on ? 0.9 : 0.35;
      this.glowAt(c, ORDER.hand, t.x, t.y, ds, on ? 32 : 16, on ? 0.95 : 0.4);
    });
    this.glowAt(tint, ORDER.hand, palm.x, palm.y, 1, 44, 0.8);
  }

  // What the caster is doing with the hand: charges, lightning, the rift trail and the reticle.
  drawCaster(caster, hand, now) {
    const st = caster.state.get(hand.id);
    if (!st) return;
    const p = hand.palm;
    switch (hand.pose) {
      case POSE.POINT: {
        const t = hand.tips.index;
        this.glowAt(SPELL.bolt.color, ORDER.hand, t.x, t.y, this.tipDs(hand, 'index'), 2 * (26 + Math.sin(now * 30) * 4), 0.9);
        if (st.target) this.reticle(st.target.sx, st.target.sy, st.target.sr * 1.35, SPELL.bolt.color, now);
        break;
      }
      case POSE.FIST: {
        const r = 18 + st.charge * 46;
        this.glowAt(SPELL.burst.color, ORDER.hand, p.x, p.y, 1, r * 2.2 * 2, 0.55 + st.charge * 0.4);
        this.glowAt('#ffe2a8', ORDER.hand, p.x, p.y, 1, r * 2, 0.9);
        if (st.charge >= 1) {
          this.over.arc(p.x, p.y, r * 1.6, 0, TAU, 3, colour(SPELL.burst.color), 0.6 + Math.sin(now * 14) * 0.3, 48);
        }
        break;
      }
      case POSE.HORNS: {
        const a = hand.tips.index;
        const b = hand.tips.pinky;
        if (Math.random() < 0.6) this.polyline(this.over, boltPath(a.x, a.y, b.x, b.y, 0.35, 3), 1.6, colour(SPELL.storm.color), 0.8);
        this.glowAt(SPELL.storm.color, ORDER.hand, a.x, a.y, this.tipDs(hand, 'index'), 40, 0.8);
        this.glowAt(SPELL.storm.color, ORDER.hand, b.x, b.y, this.tipDs(hand, 'pinky'), 40, 0.8);
        if (st.target) this.reticle(st.target.sx, st.target.sy, st.target.sr * 1.35, SPELL.storm.color, now);
        break;
      }
      case POSE.THUMB: {
        if (st.thumbUsed) break;
        const c = colour(SPELL.stasis.color);
        const R = hand.size * 0.9;
        this.over.arc(p.x, p.y, R, 0, TAU, 6, c, 0.25, 48);
        this.over.arc(p.x, p.y, R, -Math.PI / 2, -Math.PI / 2 + st.charge * TAU, 6, c, 1, 48);
        break;
      }
      case POSE.OPEN: {
        // The ward grows under the palm for a moment before the shield takes hold.
        const t = now - st.since;
        if (t < SHIELD_DELAY) {
          this.placeSigil(this.sigilPool('ward256', sigilSources().ward, ORDER.hand), p.x, p.y, 1, Math.min(hand.size * 1.3, 190) * (t / SHIELD_DELAY), now, 0.4);
        }
        break;
      }
      default:
        break;
    }
    if (st.trail.length > 1) this.trail(st, now);
  }

  // Four arcs turning around a target.
  reticle(x, y, r, hex, now) {
    const c = colour(hex);
    for (let k = 0; k < 4; k++) {
      const a = now * 2 + (k + 1) * (Math.PI / 2);
      this.over.arc(x, y, r, a - 0.45, a + 0.45, 2.5, c, 1, 16);
    }
  }

  // The rift trail fades out behind the cursor; a ring around the head shows how far the circle has come.
  trail(st, now) {
    const c = colour(SPELL.rift.color);
    const core = colour('#ffe0fa');
    for (let i = 1; i < st.trail.length; i++) {
      const a0 = st.trail[i - 1];
      const a1 = st.trail[i];
      const a = 1 - (now - a1.t) / 0.9;
      const seg = [[a0.x, a0.y], [a1.x, a1.y]];
      this.over.strip(seg, 16 * a, c, a * 0.35);
      this.over.strip(seg, 3.5 * a, core, a);
    }
    const head = st.trail[st.trail.length - 1];
    this.glowAt(SPELL.rift.color, ORDER.hand, head.x, head.y, 1, 60, 0.9);
    if (st.circle.progress > 0.15) {
      this.over.arc(head.x, head.y, 40, -Math.PI / 2, -Math.PI / 2 + st.circle.progress * TAU, 4, c, 0.9, 48);
    }
  }
}
