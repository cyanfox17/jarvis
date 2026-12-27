// Light and air. One set of uniforms and one block of GLSL that every material in the
// game shares: sky colour, haze, mountain shadows, cloud shadows and the sun cascades.
import { THREE, V3, DEG, clamp } from '../core/math.js';
import { WORLD } from '../world/layout.js';

export const U = {
  uTime: { value: 0 },
  uSunDir: { value: new V3(0.4, 0.3, 0.5).normalize() },
  uSkyLut: { value: null },
  uShade: { value: null },
  uNoise: { value: null },
  uAir: { value: new THREE.Vector4(3.2e-5, 1 / 1100, 1, 1) }, // density, height falloff, haze gain, -
  uCloudSh: { value: new THREE.Vector4(1 / 5200, 0, 0, 0.5) }, // scale, drift x, drift z, strength
  uCover: { value: 0.5 },
  uDark: { value: 0 }, // 0 by day, 1 at night: windows and lamps come on
  uMist: { value: 0 }, // extra extinction per metre inside a cloud
  uPower: { value: new THREE.Vector4(0, 0, 1e6, 0) }, // x, z, radius with electricity, radius of the region that can lose it
};

export const LUT_W = 192, LUT_H = 128;

export const AIR_GLSL = /* glsl */ `
uniform sampler2D uSkyLut, uShade, uNoise;
uniform vec3 uSunDir;
uniform vec4 uAir, uCloudSh;
uniform float uTime, uCover, uDark, uMist;
vec3 skyAt(vec3 rd) {
  float l = asin(clamp(rd.y, -1., 1.));
  float v = .5 + .5 * sign(l) * sqrt(abs(l) / 1.5707963);
  float c = dot(normalize(rd.xz + 1e-5), normalize(uSunDir.xz + 1e-5));
  float u = acos(clamp(c, -1., 1.)) / 3.14159265;
  return texture2D(uSkyLut, vec2(u * ${((LUT_W - 1) / LUT_W).toFixed(5)} + ${(0.5 / LUT_W).toFixed(6)}, v)).rgb;
}
/** How much of the sun reaches a point: 0 behind a mountain, dimmer under a cloud. */
float sunReach(vec3 p) {
  vec2 s = texture2D(uShade, p.xz * ${(1 / WORLD.size).toExponential(6)} + .5).rg;
  float m = smoothstep(s.r - s.g, s.r + s.g, p.y + 1.5);
  vec2 q = (p.xz - uSunDir.xz / max(uSunDir.y, .12) * (p.y - 1100.)) * uCloudSh.x + uCloudSh.yz;
  float c = texture2D(uNoise, q).r * .68 + texture2D(uNoise, q * 3.1 + .37).g * .32;
  float k = smoothstep(uCover - .1, uCover + .13, c) * uCloudSh.w * smoothstep(1500., 1000., p.y);
  return m * (1. - k);
}
vec3 mistCol(vec3 rd) { return skyAt(vec3(rd.x, .4, rd.z)) * .75 + skyAt(vec3(rd.x, .05, rd.z)) * .35; }
/** Haze between the eye and a point, tinted by the sky in that direction. */
vec3 airOver(vec3 col, vec3 p) {
  vec3 ray = p - cameraPosition;
  float d = length(ray);
  vec3 rd = ray / max(d, .001);
  float b = uAir.y, x = b * ray.y;
  float od = uAir.x * exp(-b * max(cameraPosition.y, 0.)) * d * (abs(x) > 1e-3 ? (1. - exp(-x)) / x : 1.);
  float edge = d * 1.4e-5; // the sea has to end somewhere; let the haze close it off
  edge *= edge;
  vec3 ext = exp(-od * vec3(.72, 1., 1.42) - edge * edge);
  col = col * ext + skyAt(vec3(rd.x, max(rd.y, .012), rd.z)) * uAir.z * (1. - ext);
  return uMist > 0. ? mix(mistCol(rd), col, exp(-uMist * d)) : col;
}
`;

// ---- Patch three.js so every built-in material gets the same air and the same sun ----
const C = THREE.ShaderChunk;
C.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vAirPos;\n#endif';
C.fog_vertex = '#ifdef USE_FOG\nvAirPos = (vec4(mvPosition.xyz, 0.) * viewMatrix).xyz + cameraPosition;\n#endif';
C.fog_pars_fragment = AIR_GLSL + '\n#ifdef USE_FOG\nvarying vec3 vAirPos;\n#endif';
C.fog_fragment = '#ifdef USE_FOG\ngl_FragColor.rgb = airOver(gl_FragColor.rgb, vAirPos);\n#endif';
{
  const from = C.lights_fragment_begin;
  const a = from.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const b = from.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  const original = from.slice(a, b);
  // Two directional lights are one sun: a tight shadow map near the eye and a wide one beyond it.
  const sun = /* glsl */ `
#if ( NUM_DIR_LIGHTS == 2 ) && defined( RE_Direct ) && defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS == 2 )
  vec3 sunWp = (vec4(-vViewPosition, 0.) * viewMatrix).xyz + cameraPosition;
  float sunVis = sunReach(sunWp);
  getDirectionalLightInfo(directionalLights[0], directLight);
  if (receiveShadow && sunVis > .001) {
    vec3 s0 = vDirectionalShadowCoord[0].xyz, s1 = vDirectionalShadowCoord[1].xyz;
    vec2 e0 = abs(s0.xy - .5), e1 = abs(s1.xy - .5);
    float m0 = max(e0.x, e0.y), m1 = max(e1.x, e1.y);
    if (m0 < .485 && s0.z < 1.) {
      sunVis *= getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, 1., directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]);
    } else if (m1 < .495 && s1.z < 1.) {
      float w = getShadow(directionalShadowMap[1], directionalLightShadows[1].shadowMapSize, 1., directionalLightShadows[1].shadowBias, directionalLightShadows[1].shadowRadius, vDirectionalShadowCoord[1]);
      sunVis *= mix(w, 1., smoothstep(.42, .49, m1));
    }
  }
  directLight.color *= sunVis;
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
#else
${original}
#endif
`;
  C.lights_fragment_begin = from.slice(0, a) + sun + from.slice(b);
}
THREE.Material.prototype.onBeforeCompile = function share(shader) {
  Object.assign(shader.uniforms, U);
};

/** Chain extra shader edits on top of the shared uniforms. */
export function patch(material, key, fn) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    fn(shader);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

// ---- Atmosphere ----
const ATMO = /* glsl */ `
const float RG = 6360e3, RT = 6420e3;
const vec3 BR = vec3(5.802e-6, 13.558e-6, 33.1e-6);
const vec3 BO = vec3(.65e-6, 1.881e-6, .085e-6);
uniform float uMie;
vec2 hit(vec3 o, vec3 d, float r) {
  float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
  if (h < 0.) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
vec3 dens(float h) { return vec3(exp(-h / 8000.), exp(-h / 1200.), max(0., 1. - abs(h - 25000.) / 15000.)); }
vec3 through(vec3 od) { return exp(-(BR * od.x + uMie * 1.11 * od.y + BO * od.z)); }
vec3 lightOd(vec3 p, vec3 s) {
  float t = hit(p, s, RT).y / 8., g = hit(p, s, RG).x;
  if (g > 0. && g < 1e8) return vec3(1e9);
  vec3 od = vec3(0.);
  for (int i = 0; i < 8; i++) od += dens(length(p + s * (float(i) + .5) * t) - RG) * t;
  return od;
}
`;

const LUT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uSun; uniform vec3 uNight; uniform float uGain;
${ATMO}
void main() {
  float u = clamp((vUv.x * ${LUT_W}. - .5) / ${LUT_W - 1}., 0., 1.);
  float v = vUv.y * 2. - 1., l = sign(v) * v * v * 1.5707963, az = u * 3.14159265;
  vec3 rd = vec3(cos(l) * cos(az), sin(l), cos(l) * sin(az));
  vec3 s = normalize(vec3(length(uSun.xz), uSun.y, 0.));
  vec3 o = vec3(0., RG + 320., 0.);
  float tg = hit(o, rd, RG).x, tEnd = hit(o, rd, RT).y;
  if (tg > 0. && tg < 1e8) tEnd = tg;
  float mu = dot(rd, s);
  float pr = .0596831 * (1. + mu * mu), g = .78;
  float pm = .1193662 * ((1. - g * g) * (1. + mu * mu)) / ((2. + g * g) * pow(1. + g * g - 2. * g * mu, 1.5));
  vec3 L = vec3(0.), od = vec3(0.);
  float prev = 0.;
  for (int i = 0; i < 36; i++) {
    float t = tEnd * pow((float(i) + 1.) / 36., 2.2), dt = t - prev, tm = prev + dt * .5;
    prev = t;
    vec3 p = o + rd * tm;
    vec3 d = dens(length(p) - RG) * dt;
    od += d * .5;
    vec3 T = through(od), Ts = through(lightOd(p, s));
    // Second bounce, roughly: soft light that lags the sun as it sets.
    float hs = dot(normalize(p), s);
    vec3 ms = vec3(.042, .05, .062) * smoothstep(-.16, .3, hs) + vec3(.0025, .004, .0075) * smoothstep(-.3, 0., hs);
    L += T * (BR * d.x * (pr * Ts + ms) + uMie * d.y * (pm * Ts + ms));
    od += d * .5;
  }
  if (tg > 0. && tg < 1e8) {
    // Below the horizon the dome only feeds reflections: dark sea.
    L += through(od) * vec3(.012, .02, .025) * max(s.y, 0.);
  }
  gl_FragColor = vec4(L * uGain + uNight * (1. + rd.y * .4), 1.);
}
`;

const QUAD_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

/** Runs a fragment shader into a render target. */
export class Pass {
  constructor(frag, uniforms = {}, extra = {}) {
    this.material = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false, ...extra });
    this.material.onBeforeCompile = () => {};
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.camera = new THREE.Camera();
  }
  get u() {
    return this.material.uniforms;
  }
  render(renderer, target) {
    const prev = renderer.getRenderTarget(), auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(prev);
    renderer.autoClear = auto;
  }
}

/** Sun colour after its trip through the atmosphere, matching the shader above. */
function sunThrough(y, mie) {
  const RG = 6360e3, RT = 6420e3;
  const sy = Math.max(y, -0.015), sx = Math.sqrt(1 - sy * sy);
  const py = RG + 400, b = py * sy, t = -b + Math.sqrt(b * b - (py * py - RT * RT));
  let r = 0, m = 0, o = 0;
  for (let i = 0; i < 40; i++) {
    const s = (i + 0.5) * (t / 40), h = Math.max(0, Math.hypot(sx * s, py + sy * s) - RG);
    r += Math.exp(-h / 8000) * (t / 40);
    m += Math.exp(-h / 1200) * (t / 40);
    o += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * (t / 40);
  }
  return [5.802e-6, 13.558e-6, 33.1e-6].map((br, i) => Math.exp(-(br * r + mie * 1.11 * m + [0.65e-6, 1.881e-6, 0.085e-6][i] * o)));
}

const SHADE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uHeight; uniform vec3 uSun; uniform float uCell;
void main() {
  // For each spot, the height you would have to climb to for the sun to clear the hills.
  vec2 dir = normalize(uSun.xz);
  float tanE = max(uSun.y, .004) / length(uSun.xz), top = -400., soft = 6.;
  float t = 14.;
  for (int i = 0; i < 110; i++) {
    vec2 q = vUv + dir * t * uCell;
    if (q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1.) break;
    float y = texture2D(uHeight, q).r - t * tanE;
    if (y > top) { top = y; soft = 3. + t * .013; }
    if (t * tanE > 1000.) break;
    t *= 1.052; t += 5.;
  }
  gl_FragColor = vec4(top, soft, 0., 1.);
}
`;

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
  gl_Position = p.xyww;
}`;
const DOME_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uSunCol; uniform float uStars, uCirrus, uLow;
${AIR_GLSL}
float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 rd = normalize(vDir);
  vec3 c = skyAt(vec3(rd.x, max(rd.y, uLow), rd.z));
  float mu = dot(rd, uSunDir);
  if (rd.y > .004 && uCirrus > 0.) {
    // High ice cloud, combed out by the wind.
    vec2 q = (cameraPosition.xz + rd.xz / (rd.y + .03) * 7600.) * .000018;
    float w = texture2D(uNoise, q * vec2(.9, 2.6) + uTime * .00016).r;
    float f = texture2D(uNoise, q * vec2(4., 13.) + w * .22).g, f2 = texture2D(uNoise, q * vec2(11., 31.)).b;
    float a = smoothstep(.44, .86, w * .72 + f * .3 + f2 * .1) * smoothstep(.004, .16, rd.y) * uCirrus;
    vec3 lit = skyAt(vec3(rd.x, .16, rd.z)) * .9 + uSunCol * (.09 + .55 * pow(max(mu, 0.), 14.));
    c = mix(c, lit, a);
    c += uSunCol * smoothstep(.99994, .99998, mu) * 34. * (1. - a);
  } else c += uSunCol * smoothstep(.99994, .99998, mu) * 34.;
  if (uStars > 0. && rd.y > 0.) {
    vec3 g = rd * 210., i = floor(g), f = fract(g) - .5;
    float h = hash(i);
    if (h > .988) c += uStars * smoothstep(.22, .0, length(f)) * (h - .988) * 60. * smoothstep(0., .25, rd.y);
  }
  if (uMist > 0.) c = mix(mistCol(rd), c, exp(-uMist * 2500.));
  gl_FragColor = vec4(c, 1.);
}`;

/** Weather and time of day. `sun` is [compass bearing, elevation] in degrees. */
export const MOODS = {
  dawn: { sun: [66, 7.5], mie: 1.15e-5, power: 22, haze: 5.2e-5, fall: 1 / 520, cover: 0.55, shade: 0.3, cirrus: 0.9, exposure: 1.0, clouds: 0.75, wind: 5 },
  day: { sun: [212, 53], mie: 5e-6, power: 20, haze: 2.3e-5, fall: 1 / 1300, cover: 0.47, shade: 0.62, cirrus: 0.6, exposure: 1.08, clouds: 1, wind: 8 },
  dusk: { sun: [262, 3.4], mie: 7e-6, power: 22, haze: 2.8e-5, fall: 1 / 900, cover: 0.5, shade: 0.3, cirrus: 0.95, exposure: 1.25, clouds: 1, wind: 10 },
  night: { sun: [266, -5.5], mie: 6e-6, power: 22, haze: 2.4e-5, fall: 1 / 900, cover: 0.5, shade: 0, cirrus: 0.5, exposure: 2.6, clouds: 0.8, wind: 7, stars: 1 },
};

export class Air {
  constructor(renderer, scene, heightTex, opts = {}) {
    this.renderer = renderer;
    this.scene = scene;
    const rt = (w, h, o) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, ...o });
    this.lut = rt(LUT_W, LUT_H);
    this.shade = rt(1024, 1024, { format: THREE.RGFormat });
    U.uSkyLut.value = this.lut.texture;
    U.uShade.value = this.shade.texture;
    this.lutPass = new Pass(LUT_FRAG, { uSun: { value: new V3() }, uMie: { value: 4e-6 }, uGain: { value: 20 }, uNight: { value: new V3() } });
    this.shadePass = new Pass(SHADE_FRAG, { uHeight: { value: heightTex }, uSun: { value: new V3() }, uCell: { value: 1 / WORLD.size } });

    this.domeMat = new THREE.ShaderMaterial({
      vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
      uniforms: { ...U, uSunCol: { value: new V3() }, uStars: { value: 0 }, uCirrus: { value: 0.6 }, uLow: { value: 0.004 } },
    });
    this.domeMat.onBeforeCompile = () => {};
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.domeMat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 900;
    scene.add(this.dome);
    // three only needs to know fog exists; the patched chunk does the work.
    scene.fog = new THREE.FogExp2(0xffffff, 1);

    const size = opts.shadowSize || 2048;
    const make = (half, near, far, bias, nb) => {
      const l = new THREE.DirectionalLight(0xffffff, 1);
      l.castShadow = true;
      l.shadow.mapSize.set(size, size);
      Object.assign(l.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near, far });
      l.shadow.bias = bias;
      l.shadow.normalBias = nb;
      l.half = half;
      scene.add(l, l.target);
      return l;
    };
    this.near = make(26, 1, 420, -0.0004, 0.035);
    this.wide = make(210, 1, 1100, -0.0008, 0.3);
    this.near.shadow.radius = 1.6;
    this.wide.shadow.radius = 1.2;

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envDome = new THREE.Mesh(this.dome.geometry, this.domeMat);
    this.envDome.frustumCulled = false;
    this.envScene.add(this.envDome);
    this.sunColor = new V3();
    this.exposure = 1;
    this.mood = null;
    this.flash = 0;
  }

  setMood(name, over = {}) {
    const m = { stars: 0, ...MOODS[name], ...over };
    this.mood = m;
    this.moodName = name;
    this.setSun(m.sun[0], m.sun[1]);
  }

  /** Moves the sun and rebuilds everything that depends on it. A few milliseconds of GPU work. */
  setSun(bearing, elevation) {
    const m = this.mood, a = bearing * DEG, e = elevation * DEG;
    const dir = U.uSunDir.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    this.elevation = elevation;
    const p = this.lutPass.u;
    p.uSun.value.copy(dir);
    p.uMie.value = m.mie;
    p.uGain.value = m.power;
    const dark = clamp((2 - elevation) / 8);
    p.uNight.value.set(0.0035, 0.0055, 0.0105).multiplyScalar(dark);
    this.lutPass.render(this.renderer, this.lut);

    const t = sunThrough(dir.y, m.mie), up = clamp((elevation + 0.9) / 2.2);
    this.sunColor.set(t[0], t[1], t[2]).multiplyScalar(m.power * 0.26 * up);
    this.domeMat.uniforms.uSunCol.value.copy(this.sunColor);
    this.domeMat.uniforms.uStars.value = m.stars * dark;
    this.domeMat.uniforms.uCirrus.value = m.cirrus;
    U.uAir.value.set(m.haze, m.fall, 1, 1);
    U.uCover.value = m.cover;
    U.uDark.value = clamp((9 - elevation) / 10);
    U.uCloudSh.value.w = m.shade;

    // After sunset the moon takes over as the directional light.
    this.lightDir = dir.clone();
    const col = this.sunColor.clone();
    if (elevation < -0.5) {
      this.lightDir.set(-0.45, 0.62, 0.3).normalize();
      col.set(0.085, 0.115, 0.17).multiplyScalar(clamp((-0.5 - elevation) / 4));
    }
    for (const l of [this.near, this.wide]) l.color.setRGB(col.x, col.y, col.z);
    const s = this.shadePass.u;
    s.uSun.value.copy(this.lightDir);
    this.shadePass.render(this.renderer, this.shade);

    this.scene.environment?.dispose?.();
    const old = this.envTarget;
    const hold = this.domeMat.uniforms.uSunCol.value.clone();
    this.domeMat.uniforms.uSunCol.value.multiplyScalar(0.25); // the disc itself would sparkle in the env map
    this.domeMat.uniforms.uLow.value = -1; // reflections do see the dark sea below the horizon
    this.envTarget = this.pmrem.fromScene(this.envScene, 0, 0.1, 10);
    this.domeMat.uniforms.uSunCol.value.copy(hold);
    this.domeMat.uniforms.uLow.value = 0.004;
    this.scene.environment = this.envTarget.texture;
    old?.dispose();
    this.exposure = m.exposure;
  }

  /** Keeps the shadow maps centred on what matters. Snapped to texels so edges do not crawl. */
  follow(center, nearHalf = 26, wideHalf = 210) {
    for (const [l, half] of [[this.near, nearHalf], [this.wide, wideHalf]]) {
      const cam = l.shadow.camera;
      if (l.half !== half) {
        l.half = half;
        cam.left = cam.bottom = -half;
        cam.right = cam.top = half;
        cam.updateProjectionMatrix();
      }
      const back = cam.far * 0.55;
      _m.lookAt(_o, this.lightDir.clone().negate(), _up);
      _i.copy(_m).invert();
      _p.copy(center).applyMatrix4(_i);
      const texel = (half * 2) / l.shadow.mapSize.x;
      _p.x = Math.round(_p.x / texel) * texel;
      _p.y = Math.round(_p.y / texel) * texel;
      _p.applyMatrix4(_m);
      l.target.position.copy(_p);
      l.position.copy(_p).addScaledVector(this.lightDir, back);
      l.target.updateMatrixWorld();
      l.updateMatrixWorld();
    }
  }

  update(dt) {
    U.uTime.value += dt;
    const w = this.mood.wind * U.uCloudSh.value.x;
    U.uCloudSh.value.y -= dt * w * 0.8;
    U.uCloudSh.value.z += dt * w * 0.45;
  }
}
const _m = new THREE.Matrix4(), _i = new THREE.Matrix4(), _p = new V3(), _o = new V3(), _up = new V3(0, 1, 0);
