// Renderer and the film: HDR scene, bloom, sun shafts, tone curve, grain, speed blur.
import { THREE, V3, clamp } from '../core/math.js';
import { Pass, U } from './air.js';
import { Pace } from './pace.js';

const DOWN = /* glsl */ `
varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uPx; uniform float uFirst;
vec3 s(vec2 o) { vec3 c = texture2D(uTex, vUv + o * uPx).rgb; return min(c, vec3(60.)); }
void main() {
  vec3 a = s(vec2(-1., -1.)) + s(vec2(1., -1.)) + s(vec2(-1., 1.)) + s(vec2(1., 1.));
  vec3 b = s(vec2(-2., 0.)) + s(vec2(2., 0.)) + s(vec2(0., -2.)) + s(vec2(0., 2.));
  vec3 c = a * .17 + b * .06 + s(vec2(0.)) * .08;
  if (uFirst > 0.) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(.55, 2.6, l * uFirst); }
  gl_FragColor = vec4(c, 1.);
}`;
const UPS = /* glsl */ `
varying vec2 vUv; uniform sampler2D uTex, uAdd; uniform vec2 uPx; uniform float uMix;
void main() {
  vec3 c = texture2D(uTex, vUv).rgb * .25;
  c += (texture2D(uTex, vUv + uPx * vec2(1., 0.)).rgb + texture2D(uTex, vUv - uPx * vec2(1., 0.)).rgb + texture2D(uTex, vUv + uPx * vec2(0., 1.)).rgb + texture2D(uTex, vUv - uPx * vec2(0., 1.)).rgb) * .125;
  c += (texture2D(uTex, vUv + uPx).rgb + texture2D(uTex, vUv - uPx).rgb + texture2D(uTex, vUv + uPx * vec2(1., -1.)).rgb + texture2D(uTex, vUv + uPx * vec2(-1., 1.)).rgb) * .0625;
  gl_FragColor = vec4(texture2D(uAdd, vUv).rgb + c * uMix, 1.);
}`;
const SHAFTS = /* glsl */ `
varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uSunUv; uniform float uAspect;
void main() {
  vec2 d = (uSunUv - vUv) / 26.;
  vec2 p = vUv + d * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 c = vec3(0.); float w = 1.;
  for (int i = 0; i < 24; i++) {
    vec2 q = clamp(p, 0., 1.);
    float in1 = step(abs(p.x - .5), .5) * step(abs(p.y - .5), .5);
    c += min(texture2D(uTex, q).rgb, vec3(3.)) * w * in1; w *= .955; p += d;
  }
  float r = length((uSunUv - vUv) * vec2(uAspect, 1.));
  gl_FragColor = vec4(c / 24. * exp(-r * 1.3), 1.);
}`;
const FILM = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uTex, uBloom, uRays;
uniform vec2 uPx; uniform float uExp, uRay, uBloomAmt, uSpeed, uHurt, uFade, uTimeF, uGrain, uAspect, uGrey; uniform vec3 uFadeCol;
vec3 tone(vec3 x) {
  // ACES fit (Hill), a touch softer in the shoulder.
  const mat3 A = mat3(.59719, .076, .0284, .35458, .90834, .13383, .04823, .01566, .83777);
  const mat3 B = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  x = A * x;
  x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .432951) + .238081);
  return clamp(B * x, 0., 1.);
}
vec3 grab(vec2 uv) { return min(texture2D(uTex, uv).rgb, vec3(80.)); }
void main() {
  vec2 c = vUv - .5; float r2 = dot(c * vec2(min(uAspect, 1.8) / 1.5, 1.), c * vec2(min(uAspect, 1.8) / 1.5, 1.));
  vec3 col;
  if (uSpeed > .01) {
    // Streaks at the edge of vision, none where you are looking.
    vec2 d = c * uSpeed * smoothstep(.05, .42, r2) * -.055;
    float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + uTimeF) * 43758.5453);
    col = vec3(0.);
    for (int i = 0; i < 7; i++) col += grab(vUv + d * (float(i) + j) / 7.);
    col /= 7.;
  } else {
    col = grab(vUv);
    vec3 n = grab(vUv + vec2(uPx.x, 0.)) + grab(vUv - vec2(uPx.x, 0.)) + grab(vUv + vec2(0., uPx.y)) + grab(vUv - vec2(0., uPx.y));
    vec3 lo = min(col, n * .25) , hi = max(col, n * .25);
    col = clamp(col + (col - n * .25) * .32, lo * .82, hi * 1.18);
  }
  col += texture2D(uBloom, vUv).rgb * uBloomAmt + texture2D(uRays, vUv).rgb * uRay;
  col *= uExp * (1. - r2 * .72);
  col = tone(col);
  // Grade: cool shadows, warm highlights, slightly held-back colour.
  float l = dot(col, vec3(.2126, .7152, .0722));
  col = mix(vec3(l), col, 1.06 - uGrey * .85);
  col = mix(col * vec3(.965, 1., 1.045), col * vec3(1.03, 1.003, .962), smoothstep(.08, .7, l));
  col = pow(col, vec3(1. / 2.2));
  col = mix(col, vec3(.42, .02, .015), uHurt * smoothstep(.06, .5, r2) * .85);
  col += (fract(sin(dot(gl_FragCoord.xy + fract(uTimeF) * 61., vec2(12.9898, 78.233))) * 43758.5453) - .5) * uGrain;
  gl_FragColor = vec4(mix(col, uFadeCol, uFade), 1.);
}`;

/** A phone or a tablet: a dense little screen, held close. */
export const inHand = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;

// `dpr` and `hand`: the most pixels drawn per page pixel, on a desk and in the hand.
// `sharp`: how much of that is drawn at best, at least for 60 frames a second, and at least for 30.
export const TIERS = {
  low: { low: true, dpr: 1, hand: 1.6, samples: 0, sharp: [0.8, 0.6, 0.4], shadow: 1024, clouds: 0.45, shafts: false },
  phone: { low: true, dpr: 1, hand: 2, samples: 4, sharp: [1, 0.62, 0.42], shadow: 1024, clouds: 0.6, shafts: true },
  medium: { low: false, dpr: 1.25, hand: 2, samples: 2, sharp: [0.9, 0.7, 0.5], shadow: 2048, clouds: 0.75, shafts: true },
  high: { low: false, dpr: 2, hand: 2.5, samples: 4, sharp: [1, 0.7, 0.5], shadow: 2048, clouds: 1, shafts: true },
};

/** How many samples a pixel can be smoothed with, tried out for real: a chip that only claims to manage would show black. */
function smoothing(r, want = 4) {
  const gl = r.getContext(), S = 4, F = gl.FRAMEBUFFER, B = gl.RENDERBUFFER, made = [];
  let n = 0;
  try {
    n = Math.max(0, ...[...(gl.getInternalformatParameter(B, gl.RGBA16F, gl.SAMPLES) || [])].filter((k) => k <= want));
    const buffer = (format, spot) => {
      const b = gl.createRenderbuffer();
      made.push(() => gl.deleteRenderbuffer(b));
      gl.bindRenderbuffer(B, b);
      gl.renderbufferStorageMultisample(B, n, format, S, S);
      gl.framebufferRenderbuffer(F, spot, B, b);
    };
    const [from, to] = [0, 0].map(() => {
      const f = gl.createFramebuffer();
      made.push(() => gl.deleteFramebuffer(f));
      return f;
    });
    if (n > 1) {
      gl.bindFramebuffer(F, from);
      buffer(gl.RGBA16F, gl.COLOR_ATTACHMENT0);
      buffer(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
      let ok = gl.checkFramebufferStatus(F) === gl.FRAMEBUFFER_COMPLETE;
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.clearColor(0.25, 3, 0.5, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const t = gl.createTexture(), px = new Float32Array(4);
      made.push(() => gl.deleteTexture(t));
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, S, S);
      gl.bindFramebuffer(F, to);
      gl.framebufferTexture2D(F, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
      gl.blitFramebuffer(0, 0, S, S, 0, 0, S, S, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(F, to);
      gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.FLOAT, px);
      ok &&= gl.getError() === gl.NO_ERROR && Math.abs(px[0] - 0.25) < 0.01 && Math.abs(px[1] - 3) < 0.02;
      if (!ok) n = 0;
    } else n = 0;
  } catch {
    n = 0;
  }
  made.forEach((f) => f());
  while (gl.getError() && !gl.isContextLost());
  r.resetState();
  return n;
}

export class Stage {
  constructor(canvas, tier) {
    this.canvas = canvas;
    this.tier = TIERS[tier];
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' }));
    r.toneMapping = THREE.NoToneMapping;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = this.tier.low ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    r.info.autoReset = false;
    this.samples = smoothing(r);
    r.setClearColor(0x000000, 1);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.2, 110000);
    this.hand = inHand();
    this.pace = new Pace(...this.tier.sharp);
    this.levels = [];
    this.sums = [];
    this.down = new Pass(DOWN, { uTex: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.up = new Pass(UPS, { uTex: { value: null }, uAdd: { value: null }, uPx: { value: new THREE.Vector2() }, uMix: { value: 1 } });
    this.shafts = new Pass(SHAFTS, { uTex: { value: null }, uSunUv: { value: new THREE.Vector2() }, uAspect: { value: 1 } });
    const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    black.needsUpdate = true;
    this.black = black;
    this.film = new Pass(FILM, {
      uTex: { value: null }, uBloom: { value: null }, uRays: { value: black }, uPx: { value: new THREE.Vector2() }, uExp: { value: 1 }, uRay: { value: 0 },
      uBloomAmt: { value: 0.055 }, uSpeed: { value: 0 }, uHurt: { value: 0 }, uFade: { value: 0 }, uFadeCol: { value: new THREE.Color(0x05080a) },
      uTimeF: { value: 0 }, uGrain: { value: 0.022 }, uAspect: { value: 1 }, uGrey: { value: 0 },
    });
    this.fx = { speed: 0, hurt: 0, fade: 1, grey: 0, bloom: 1, exposure: 1 };
    this.resize();
  }

  resize() {
    const w = Math.max(2, this.canvas.clientWidth || innerWidth), h = Math.max(2, this.canvas.clientHeight || innerHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, this.hand ? this.tier.hand : this.tier.dpr);
    if (this.hand) dpr = Math.min(dpr, Math.max(1, Math.sqrt(2.2e6 / (w * h)))); // a tablet has more page to fill
    this.w = Math.round(w * dpr);
    this.h = Math.round(h * dpr);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.makeTargets();
  }

  makeTargets() {
    const k = this.pace.now, w = Math.max(2, Math.round(this.w * k)), h = Math.max(2, Math.round(this.h * k));
    if (this.hdr && this.hdr.width === w && this.hdr.height === h) return;
    this.hdr?.dispose();
    [...this.levels, ...this.sums].forEach((l) => l.dispose());
    this.hdr = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: Math.min(this.samples, this.tier.samples), minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.levels = []; // going down
    this.sums = []; // coming back up
    let a = w, b = h;
    for (let i = 0; i < 6; i++) {
      a = Math.max(2, a >> 1);
      b = Math.max(2, b >> 1);
      const o = { type: THREE.HalfFloatType, depthBuffer: false };
      this.levels.push(new THREE.WebGLRenderTarget(a, b, o));
      if (i < 5) this.sums.push(new THREE.WebGLRenderTarget(a, b, o));
    }
    this.rays?.dispose();
    this.rays = new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), { type: THREE.HalfFloatType, depthBuffer: false });
  }

  render(exposure, dt) {
    const r = this.renderer, cam = this.camera;
    r.info.reset();
    r.setRenderTarget(this.hdr);
    r.clear(true, true, false);
    r.render(this.scene, cam);
    // Bloom chain
    let src = this.hdr;
    this.levels.forEach((l, i) => {
      this.down.u.uTex.value = src.texture;
      this.down.u.uPx.value.set(1 / src.width, 1 / src.height);
      this.down.u.uFirst.value = i ? 0 : exposure;
      this.down.render(r, l);
      src = l;
    });
    // Sun shafts from the bright parts of the picture, only when the sun is near the frame.
    const f = this.film.u;
    f.uRay.value = 0;
    f.uRays.value = this.black;
    if (this.tier.shafts && U.uSunDir.value.y > -0.02) {
      _v.copy(U.uSunDir.value).multiplyScalar(1000).add(cam.position).project(cam);
      cam.getWorldDirection(_w);
      const facing = _w.dot(U.uSunDir.value), off = Math.max(Math.abs(_v.x), Math.abs(_v.y));
      const amt = facing > 0 ? clamp(1.9 - off) : 0;
      if (amt > 0) {
        this.shafts.u.uTex.value = this.levels[1].texture;
        this.shafts.u.uSunUv.value.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5);
        this.shafts.u.uAspect.value = cam.aspect;
        this.shafts.render(r, this.rays);
        f.uRays.value = this.rays.texture;
        f.uRay.value = 0.075 * amt;
      }
    }
    let sum = this.levels[this.levels.length - 1];
    for (let i = this.levels.length - 2; i >= 0; i--) {
      this.up.u.uTex.value = sum.texture;
      this.up.u.uPx.value.set(1 / sum.width, 1 / sum.height);
      this.up.u.uAdd.value = this.levels[i].texture;
      this.up.u.uMix.value = 0.85;
      this.up.render(r, this.sums[i]);
      sum = this.sums[i];
    }
    f.uTex.value = this.hdr.texture;
    f.uBloom.value = sum.texture;
    f.uPx.value.set(1 / this.hdr.width, 1 / this.hdr.height);
    f.uAspect.value = cam.aspect;
    f.uExp.value = exposure * this.fx.exposure;
    f.uBloomAmt.value = 0.05 * this.fx.bloom;
    f.uSpeed.value = this.tier.low ? 0 : this.fx.speed;
    f.uHurt.value = this.fx.hurt;
    f.uFade.value = this.fx.fade;
    f.uGrey.value = this.fx.grey;
    f.uTimeF.value = (f.uTimeF.value + dt) % 10;
    this.film.render(r, null);
  }

  /** Changes picture quality on the fly. Shadow filtering and particle counts stay as they were at start. */
  setTier(name) {
    this.tier = TIERS[name];
    this.pace.range(...this.tier.sharp);
    this.hdr?.dispose();
    this.hdr = null;
    this.resize();
  }
  /** Trades sharpness for frame rate, where that works. Called with real frame times in milliseconds. */
  tune(ms) {
    if (!this.locked && this.pace.add(ms)) this.makeTargets();
  }
}
const _v = new V3(), _w = new V3();
