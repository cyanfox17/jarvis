// Points of light: runway edges, approach slopes, masts, lanterns, wing tips. Each keeps a
// minimum size on screen so a runway still reads from ten kilometres out, and the haze takes
// its share on the way.
import { THREE, V3 } from '../core/math.js';
import { AIR_GLSL, U } from './air.js';

const VERT = /* glsl */ `
attribute vec3 aPos, aCol, aDir; attribute vec4 aOpt;
varying vec2 vUv; varying vec3 vC, vP;
uniform float uTime, uGain, uDark; uniform vec4 uPower;
void main() {
  vec3 pos = aPos;
  float kind = floor(aOpt.y + .5), k = 1.;
  // aOpt: size, kind, phase or angle, rate
  if (kind == 4.) pos.y += sin(uTime * 1.7 + aOpt.z) * .07;
  vec3 F = pos - cameraPosition; float d = length(F); F /= d;
  vC = aCol;
  if (kind == 1.) k = step(fract(uTime * aOpt.w + aOpt.z), .12);              // strobe
  else if (kind == 2.) k = .08 + .92 * smoothstep(-.1, .5, -dot(F, aDir));    // shines one way
  else if (kind == 3.) {                                                       // approach slope
    float el = asin(clamp(-F.y, -1., 1.)) * 57.2958;
    vC = mix(vec3(1., .05, .02), vec3(1., .96, .85), smoothstep(aOpt.z - .03, aOpt.z + .03, el)) * length(aCol);
    k = smoothstep(.05, .4, -dot(F, aDir));
  } else if (kind == 4.) k = .82 + .18 * sin(uTime * 7. + aOpt.z * 9.) * sin(uTime * 11.3 + aOpt.z);
  else if (kind == 5.) {                                                       // lighthouse
    float a = uTime * aOpt.w + aOpt.z;
    k = .03 + 9. * pow(max(0., dot(normalize(-F.xz), vec2(cos(a), sin(a)))), 260.);
  }
  else if (kind == 6.) k = smoothstep(0., .06, uDark);                         // street lamp: off by day
  if (kind != 4. && kind != 5.) {
    float pd = distance(pos.xz, uPower.xy);
    if (pd < uPower.w) k *= 1. - smoothstep(uPower.z - 40., uPower.z, pd);
  }
  float px = d * (kind == 4. ? .0017 : mix(.0011, .0019, uDark)), w = max(aOpt.x * (kind == 4. ? 1. : 1. + 1.5 * uDark), px); // eyes used to the dark see more glare
  vC *= k * uGain * min(1., aOpt.x / px + (kind == 4. ? .5 : .16));
  w *= kind == 5. ? 1. + min(k, 5.) : 1.;
  vec3 R = normalize(cross(F, vec3(0., 1., 0.))), Up = cross(R, F);
  vUv = position.xy; vP = pos;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos - F * min(max(.6, w * 1.3), d * .3) + (R * position.x + Up * position.y) * w, 1.);
  if (k < .002) gl_Position = vec4(2., 2., 2., 1.);
}`;
const FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vC, vP;
${AIR_GLSL}
void main() {
  float r = length(vUv);
  if (r > 1.) discard;
  float g = exp(-r * r * 26.) + .1 * pow(1. - r, 2.5);
  float d = distance(vP, cameraPosition);
  float od = uAir.x * exp(-uAir.y * max(min(cameraPosition.y, vP.y), 0.)) * d;
  gl_FragColor = vec4(vC * g * exp(-od * .8), 1.);
}`;

export const LAMP = { steady: 0, strobe: 1, aimed: 2, papi: 3, lantern: 4, beam: 5, street: 6 };

export class Lamps {
  constructor(scene, max = 900) {
    this.max = max;
    this.n = 0;
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [n, k] of [['aPos', 3], ['aCol', 3], ['aDir', 3], ['aOpt', 4]]) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * k), k);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, a);
      this[n] = a;
    }
    g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...U, uGain: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
    this.mat.onBeforeCompile = () => {};
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    scene?.add(this.mesh);
  }
  /** Returns an index you can move or dim later. */
  add(x, y, z, color, size = 0.5, { kind = 0, dir = null, phase = 0, rate = 1 } = {}) {
    if (this.n >= this.max) return -1;
    const i = this.n++;
    this.aPos.setXYZ(i, x, y, z);
    this.aCol.setXYZ(i, ...color);
    this.aDir.setXYZ(i, dir ? dir.x : 0, dir ? dir.y || 0 : 1, dir ? dir.z : 0);
    this.aOpt.setXYZW(i, size, kind, phase, rate);
    this.geo.instanceCount = this.n;
    this.touch();
    return i;
  }
  touch() {
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aDir.needsUpdate = this.aOpt.needsUpdate = true;
  }
  move(i, p, color) {
    if (i < 0) return;
    this.aPos.setXYZ(i, p.x, p.y, p.z);
    this.aPos.needsUpdate = true;
    if (color) {
      this.aCol.setXYZ(i, ...color);
      this.aCol.needsUpdate = true;
    }
  }
}
export { V3 };
