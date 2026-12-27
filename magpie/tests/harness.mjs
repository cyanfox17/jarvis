// Runs the real game simulation in Node: real terrain, buildings and aircraft, no browser.
import { readFileSync } from 'node:fs';

// Models paint their lettering on canvases; nothing here looks at the result.
const ctx = new Proxy({}, { get: (t, k) => (k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : k === 'measureText' ? () => ({ width: 10 }) : t[k] ?? (() => {})), set: (t, k, v) => ((t[k] = v), true) });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };
globalThis.innerHeight = 720;

const root = new URL('../', import.meta.url);
export const { V3, DEG, clamp, lerp, THREE } = await import(new URL('js/core/math.js', root));
const { Terrain } = await import(new URL('js/world/terrain.js', root));
const { World } = await import(new URL('js/sim/world.js', root));

let heights = null;
export async function makeWorld() {
  heights ||= await Terrain.parse(new Uint8Array(readFileSync(new URL('assets/height.png', root))).buffer);
  return new World(heights, new THREE.Scene());
}

let failed = 0;
export function check(name, ok, info = '') {
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? '  ' + info : ''));
}
export const finish = () => process.exit(failed ? 1 : 0);

/** A blank controller for bots. `tap` presses for one step. */
export class Pad {
  constructor() {
    this.move = { x: 0, y: 0 };
    this.held = {};
    this.pressed = {};
    this.look = { x: 0, y: 0 };
  }
  tap(k) {
    this.pressed[k] = true;
  }
  clear() {
    this.pressed = {};
  }
}
/** Points the camera from behind the player at a world position. */
export function lookAt(player, at) {
  const d = new V3().subVectors(at, player.pos);
  player.camYaw = Math.atan2(-d.x, -d.z);
  player.camPitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
}
export function eye(player) {
  return player.camDir(new V3()).multiplyScalar(-4.2).add(player.pos).add(new V3(0, 0.75, 0));
}
export function aimAt(player, at) {
  lookAt(player, at);
  const e = eye(player), d = new V3().subVectors(at, e).normalize();
  return player.seek(e, d);
}
