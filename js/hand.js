// The hand the player controls: five fingers fanned out from a palm that sits
// on the mouse cursor. Raised fingers reach out, folded ones curl in.

import { FINGER_ORDER, FINGER_BITS, poseFor } from './gestures.js';

// Finger directions in radians, seen from the palm side (screen y points down).
const ANGLE = { thumb: -2.5, index: -1.9, middle: -1.57, ring: -1.25, pinky: -0.95 };
const REACH = { thumb: 0.62, index: 0.95, middle: 1.02, ring: 0.94, pinky: 0.74 };
const FOLDED = 0.34;

/**
 * Builds the hand for one frame.
 * mask: finger pattern. x, y: cursor (the palm). originX, originY: where spells
 * are cast from, so the aim line runs from there through the cursor. grip: the
 * mouse button is held (it charges a fist).
 */
export function makeHand({ mask, x, y, size = 92, originX, originY, grip = false }) {
  const up = {};
  const tips = {};
  for (const f of FINGER_ORDER) {
    const isUp = (mask & FINGER_BITS[f]) !== 0;
    up[f] = isUp;
    const r = size * (isUp ? REACH[f] : FOLDED);
    tips[f] = { x: x + Math.cos(ANGLE[f]) * r, y: y + Math.sin(ANGLE[f]) * r };
  }
  const dx = x - originX, dy = y - originY;
  const len = Math.hypot(dx, dy) || 1;
  return {
    id: 'hand',
    mask,
    pose: poseFor(mask),
    up,
    tips,
    palm: { x, y },
    tip: tips.index,
    size,
    grip,
    aim: { x: dx / len, y: dy / len },
    aimOk: true,
  };
}
