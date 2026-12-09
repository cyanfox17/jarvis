// The hand the player controls: five fingers fanned out from a palm that sits
// on the mouse cursor. Raised fingers reach out, folded ones curl in.

import { FINGER_ORDER, FINGER_BITS, poseFor } from './gestures.js';
import { TAU } from './util.js';
import { glow, rgba } from './fx.js';

// Finger directions in radians, seen from the palm side (screen y points down).
const ANGLE = { thumb: -2.5, index: -1.9, middle: -1.57, ring: -1.25, pinky: -0.95 };
const REACH = { thumb: 0.62, index: 0.95, middle: 1.02, ring: 0.94, pinky: 0.74 };
const FOLDED = 0.34;
const IDLE = '#8d86b8';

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

/** Draws the hand in the sign's colour. Lit fingers glow; folded ones are dim. */
export function drawHand(ctx, hand, color) {
  const { palm, size } = hand;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba('#ffffff', 0.12);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(palm.x, palm.y, size * 0.3, 0, TAU);
  ctx.stroke();
  for (const f of FINGER_ORDER) {
    const t = hand.tips[f];
    const on = hand.up[f];
    const c = on ? color : IDLE;
    ctx.strokeStyle = rgba(c, on ? 0.9 : 0.35);
    ctx.lineWidth = on ? 6 : 4;
    ctx.beginPath();
    ctx.moveTo(palm.x, palm.y);
    ctx.lineTo(t.x, t.y);
    ctx.stroke();
    glow(ctx, t.x, t.y, on ? 16 : 8, c, on ? 0.95 : 0.4);
  }
  glow(ctx, palm.x, palm.y, 22, color, 0.8);
  ctx.restore();
}
