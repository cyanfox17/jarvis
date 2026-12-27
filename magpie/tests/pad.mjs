// Shared by bots in Node and in the browser: a controller to press, and ways to look at things.
import { V3 } from '../js/core/math.js';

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
