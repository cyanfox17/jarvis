// Small maths helpers used everywhere.
import * as THREE from '../../vendor/three.module.min.js';

export { THREE };
export const V3 = THREE.Vector3;
export const Q4 = THREE.Quaternion;
export const DEG = Math.PI / 180;
export const UP = new V3(0, 1, 0);

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent approach: `rate` is how many times per second it closes ~63%. */
export const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
export const dampV = (v, to, rate, dt) => v.lerp(to, 1 - Math.exp(-rate * dt));
export const dampQ = (q, to, rate, dt) => q.slerp(to, 1 - Math.exp(-rate * dt));
export const move = (a, b, step) => (a < b ? Math.min(b, a + step) : Math.max(b, a - step));
/** Shortest signed angle from a to b, radians. */
export const angleTo = (a, b) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
export const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
export const pick = (list) => list[(Math.random() * list.length) | 0];

/** Compass heading in degrees of a direction. */
export const headingOf = (v) => ((Math.atan2(v.x, -v.z) / DEG) + 360) % 360;
