// Every surface texture is generated on the GPU at start-up. All of them tile.
import { THREE } from '../core/math.js';
import { Pass, U } from './air.js';

const NOISE = /* glsl */ `
precision highp float;
varying vec2 vUv;
vec2 h2(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453) * 2. - 1.; }
float gn(vec2 p, float per) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  float a = dot(h2(mod(i, per)), f), b = dot(h2(mod(i + vec2(1., 0.), per)), f - vec2(1., 0.));
  float c = dot(h2(mod(i + vec2(0., 1.), per)), f - vec2(0., 1.)), d = dot(h2(mod(i + 1., per)), f - 1.);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 uv, float per, int oct) {
  float s = 0., a = .5;
  for (int i = 0; i < 9; i++) { if (i >= oct) break; s += a * gn(uv * per + float(i) * 7.3, per); per *= 2.; a *= .5; }
  return s;
}
float ridge(vec2 uv, float per, int oct) {
  float s = 0., a = .5;
  for (int i = 0; i < 9; i++) { if (i >= oct) break; s += a * (1. - 2.2 * abs(gn(uv * per + float(i) * 3.1, per))); per *= 2.; a *= .5; }
  return s;
}
vec3 vor(vec2 uv, float per) {
  vec2 p = uv * per, i = floor(p), f = fract(p);
  float a = 9., b = 9., id = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)), h = h2(mod(i + o, per)) * .5 + .5;
    float d = length(o + h - f);
    if (d < a) { b = a; a = d; id = h.x; } else if (d < b) b = d;
  }
  return vec3(a, b - a, id);
}
`;

const HEIGHTS = {
  // Four octave bands of plain noise. Used for weather, dirt, foam and colour variation.
  noise: `vec4 field(vec2 u) {
    return vec4(.5 + .95 * fbm(u, 3., 7), .5 + .95 * fbm(u + .31, 9., 5), .5 + .95 * fbm(u + .67, 28., 4), vor(u, 14.).y);
  }`,
  // Choppy sea: warped ridges, sharp on top and flat in the troughs.
  waves: `float field(vec2 u) {
    vec2 w = vec2(fbm(u, 4., 4), fbm(u + .5, 4., 4)) * .055;
    float a = ridge((u + w) * vec2(1., 1.), 5., 5) * .55, b = ridge((u.yx - w) + .23, 7., 4) * .3;
    return .42 + .5 * (a + b) + .12 * fbm(u, 16., 5);
  }`,
  rock: `float field(vec2 u) {
    vec2 w = vec2(fbm(u, 5., 4), fbm(u + .4, 5., 4)) * .06;
    vec3 v = vor(u + w, 7.), v2 = vor(u - w, 19.);
    return .3 + .34 * smoothstep(0., .34, v.y) + .16 * v.z + .14 * smoothstep(0., .3, v2.y) + .3 * fbm(u, 8., 7);
  }`,
  grass: `float field(vec2 u) {
    float t = .5 + .6 * fbm(u, 6., 4);
    vec2 s = u + vec2(fbm(u, 10., 3), fbm(u + .2, 10., 3)) * .02;
    float b = abs(gn(vec2(s.x * 150., s.y * 34.), 1024.)) + abs(gn(vec2(s.x * 34. + s.y * 12., s.y * 150.) + 9., 1024.));
    return .32 * t + .42 * vor(s, 44.).x + .4 * b;
  }`,
  gravel: `float field(vec2 u) {
    vec3 a = vor(u, 60.), b = vor(u + .37, 128.);
    return .45 * smoothstep(0., .5, a.y) * (.6 + .4 * a.z) + .25 * smoothstep(0., .5, b.y) + .25 * (.5 + fbm(u, 6., 5));
  }`,
  cloth: `float field(vec2 u) {
    float a = sin(u.x * 6.28318 * 64.) * sin(u.y * 6.28318 * 64.);
    return .5 + .16 * a + .5 * fbm(u, 5., 4) + .08 * gn(u * 256., 256.);
  }`,
};

export function makeTextures(renderer) {
  const make = (size, frag, uniforms = {}) => {
    const rt = new THREE.WebGLRenderTarget(size, size, {
      generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    });
    const pass = new Pass(NOISE + frag, uniforms);
    pass.render(renderer, rt);
    pass.material.dispose();
    return rt.texture;
  };
  const relief = (field, size, strength) => make(size, `${field}
    void main() {
      float e = 1. / ${size.toFixed(1)}, h = field(vUv);
      float x = field(vUv + vec2(e, 0.)) - field(vUv - vec2(e, 0.)), y = field(vUv + vec2(0., e)) - field(vUv - vec2(0., e));
      vec3 n = normalize(vec3(-x * ${strength.toFixed(2)}, -y * ${strength.toFixed(2)}, 1.));
      gl_FragColor = vec4(n.xy * .5 + .5, h, 1.);
    }`);
  const tex = {
    noise: make(1024, `${HEIGHTS.noise} void main() { gl_FragColor = clamp(field(vUv), 0., 1.); }`),
    waves: relief(HEIGHTS.waves, 512, 9),
    rock: relief(HEIGHTS.rock, 512, 7),
    grass: relief(HEIGHTS.grass, 512, 4),
    gravel: relief(HEIGHTS.gravel, 512, 5),
    cloth: relief(HEIGHTS.cloth, 256, 1.6),
  };
  U.uNoise.value = tex.noise;
  return tex;
}
