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

export * from './pad.mjs';
