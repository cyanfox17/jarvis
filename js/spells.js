// The spellbook, and the Caster that turns held finger patterns into spells.

import { POSE, CircleDetector } from './gestures.js';
import { clamp, TAU, rand } from './util.js';
import { glow, drawSigil, sigil, boltPath, strokePath, rgba } from './fx.js';

const list = (k) => ['thumb', 'index', 'middle', 'ring', 'pinky'].map((f) => k[f]).join(' ');

// k holds the key label for each finger, e.g. { thumb: 'Space', index: 'F', ... }.
export const SPELLS = [
  {
    id: 'bolt', name: 'Arcane Bolt', pose: POSE.POINT, color: '#5cc8ff', cost: 4, cooldown: 0.19, costLabel: '4 mana a bolt',
    how: 'Put the cursor on a foe and hold the index finger. Seeking bolts fly at the foe under the cursor, or along the aim line if there is none.',
    sign: (k) => `Index finger: ${k.index}`, short: (k) => k.index,
  },
  {
    id: 'burst', name: 'Ember Burst', pose: POSE.FIST, color: '#ff7a2e', cost: 20, cooldown: 0.5, costLabel: '20 mana',
    how: 'Hold the left mouse button, close all five fingers into a fist, hold it, then open them. The longer the fist, the bigger the blast. It lands on the foe under the cursor.',
    sign: () => 'Mouse held: clench, then open all five', short: () => 'Clench',
  },
  {
    id: 'shield', name: 'Rune Shield', pose: POSE.OPEN, color: '#ffc94a', cost: 7, cooldown: 0, costLabel: '7 mana a second',
    how: 'Hold all five fingers up. A ward forms at the cursor: move it into the path of hexes and charging foes to bounce them back.',
    sign: (k) => `All five up: ${list(k)}`, short: () => 'All five',
  },
  {
    id: 'storm', name: 'Storm Chain', pose: POSE.HORNS, color: '#a98bff', cost: 24, cooldown: 1.1, costLabel: '24 mana',
    how: 'Index and pinky up. Lightning leaps from the cursor to the foe under it, then on through up to three more.',
    sign: (k) => `Index and pinky: ${k.index} + ${k.pinky}`, short: (k) => `${k.index}+${k.pinky}`,
  },
  {
    id: 'rift', name: 'Rift Portal', pose: POSE.VICTORY, color: '#ff4fd8', cost: 40, cooldown: 7, costLabel: '40 mana',
    how: 'Hold index and middle up, then trace a circle with the mouse. A portal opens inside it and swallows every foe that drifts in.',
    sign: (k) => `Index and middle: ${k.index} + ${k.middle}, then circle`, short: (k) => `${k.index}+${k.middle}`,
  },
  {
    id: 'stasis', name: 'Chrono Stasis', pose: POSE.THUMB, color: '#3ee6b0', cost: 50, cooldown: 20, costLabel: '50 mana',
    how: 'Thumb only, held for half a second. Slows every foe and hex for six seconds.',
    sign: (k) => `Thumb only: ${k.thumb}`, short: (k) => k.thumb,
  },
];
export const SPELL = Object.fromEntries(SPELLS.map((s) => [s.id, s]));

export const POSE_INFO = {
  [POSE.OPEN]: { label: 'All five up', color: SPELL.shield.color },
  [POSE.FIST]: { label: 'Fist', color: SPELL.burst.color },
  [POSE.POINT]: { label: 'Index up', color: SPELL.bolt.color },
  [POSE.VICTORY]: { label: 'Index and middle', color: SPELL.rift.color },
  [POSE.HORNS]: { label: 'Index and pinky', color: SPELL.storm.color },
  [POSE.THUMB]: { label: 'Thumb only', color: SPELL.stasis.color },
  [POSE.NONE]: { label: 'No sign', color: '#c9d2ff' },
};

const SHIELD_DELAY = 0.22;
const THUMB_HOLD = 0.5;
const CLENCH_MIN = 0.35;   // a fist shorter than this does not burst
const CLENCH_MAX = 1.25;   // a fist this long gives full power
const FIST_TO_OPEN = 0.6;  // the hand must open again within this time of the fist ending

export class Caster {
  constructor(world, sound, fx) {
    this.world = world;
    this.sound = sound;
    this.fx = fx;
    this.state = new Map();
    this.ready = {};
    this.enabled = false;
    this.cdScale = {}; // per-spell cooldown multipliers (practice shortens the long ones)
    this.lastFizzle = 0;
  }

  reset() {
    this.state.clear();
    this.ready = {};
  }

  cool(id) { return SPELL[id].cooldown * (this.cdScale[id] ?? 1); }

  /** 0 when ready, up to 1 right after casting (drives the HUD cooldown sweep). */
  cooldownLeft(id, now) {
    if (!SPELL[id].cooldown || !this.ready[id]) return 0;
    return clamp((this.ready[id] - now) / this.cool(id), 0, 1);
  }

  handState(hand) {
    let st = this.state.get(hand.id);
    if (!st) {
      st = {
        pose: POSE.NONE, since: 0, charge: 0, nextBolt: 0, shield: false, shieldBroken: false,
        target: null, announced: false, thumbUsed: false, chargeSfx: false,
        fistStart: 0, fistEnd: -9, fistDur: 0, fistArmed: false,
        circle: new CircleDetector({ minRadius: 36 }), trail: [], seen: 0, lastTrace: 0,
      };
      this.state.set(hand.id, st);
    }
    return st;
  }

  fizzle(x, y, msg) {
    const w = this.world;
    if (w.time - this.lastFizzle < 0.6) return;
    this.lastFizzle = w.time;
    this.sound.play('fizzle');
    this.fx.text(x, y - 40, msg, '#9fb0ff', 18);
    this.fx.burst(x, y, '#6b72a8', { count: 8, speed: 90, size: 8, life: 0.4 });
  }

  spend(spell, x, y) {
    if (this.world.spend(spell.cost)) return true;
    this.fizzle(x, y, 'Not enough mana');
    return false;
  }

  /** Called every frame with the hands in play. */
  update(hands, now, dt) {
    const w = this.world;
    const shields = [];
    for (const hand of hands) {
      const st = this.handState(hand);
      st.seen = now;
      if (hand.pose !== st.pose) this.changePose(hand, st, st.pose, hand.pose, now);
      const held = now - st.since;
      st.target = null;
      if (!this.enabled) continue;
      const p = hand.palm;

      switch (hand.pose) {
        case POSE.POINT: {
          st.target = w.pickTarget(p.x, p.y);
          if (held > 0.12 && now >= st.nextBolt) {
            st.nextBolt = now + SPELL.bolt.cooldown;
            const tip = hand.tips.index;
            if (this.spend(SPELL.bolt, tip.x, tip.y)) {
              w.fireBolt(tip.x, tip.y, hand.aim, st.target);
              if (!st.announced) { w.announce('bolt'); st.announced = true; }
            }
          }
          break;
        }
        case POSE.FIST: {
          // Only a fist made while the mouse button is held charges.
          if (!hand.grip) st.fistArmed = false;
          st.charge = st.fistArmed ? clamp((held - 0.1) / 1.1, 0, 1) : 0;
          if (held > 0.15 && !st.chargeSfx) { st.chargeSfx = true; this.sound.play('charge'); }
          if (Math.random() < 0.5 + st.charge) {
            const a = rand(TAU), r = hand.size * (0.9 + rand(0.6));
            this.fx.add({ x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, vx: -Math.cos(a) * r * 2.4, vy: -Math.sin(a) * r * 2.4, drag: 0, size: rand(5, 10), life: 0.35, color: SPELL.burst.color });
          }
          break;
        }
        case POSE.OPEN: {
          if (held >= SHIELD_DELAY && !st.shieldBroken) {
            if (!st.shield) {
              st.shield = true;
              this.sound.play('shieldUp');
              w.announce('shield');
            }
            if (w.drain(SPELL.shield.cost * dt)) {
              const u = w.unitScale();
              shields.push({ id: hand.id, x: p.x, y: p.y, r: clamp(hand.size * 1.3, 85 * u, 190 * u), age: held - SHIELD_DELAY });
            } else {
              st.shield = false;
              st.shieldBroken = true;
              this.fizzle(p.x, p.y, 'Shield faded: out of mana');
            }
          }
          break;
        }
        case POSE.HORNS: {
          st.target = w.pickTarget(p.x, p.y);
          if (held > 0.18 && now >= (this.ready.storm || 0)) {
            this.ready.storm = now + this.cool('storm');
            if (this.spend(SPELL.storm, p.x, p.y)) {
              w.castStorm(p.x, p.y, st.target, hand.aim);
              w.announce('storm');
            }
          }
          break;
        }
        case POSE.VICTORY: {
          st.trail.push({ x: p.x, y: p.y, t: now });
          const hit = st.circle.add(p.x, p.y, now * 1000);
          if (st.circle.progress > 0.25 && now - st.lastTrace > 0.12) {
            st.lastTrace = now;
            this.sound.play('trace', { power: st.circle.progress });
          }
          if (hit) {
            if (now < (this.ready.rift || 0)) this.fizzle(hit.x, hit.y, 'The rift is still closing');
            else if (this.spend(SPELL.rift, hit.x, hit.y)) {
              this.ready.rift = now + this.cool('rift');
              w.openRift(hit.x, hit.y, hit.r);
              w.announce('rift');
              st.trail.length = 0;
            }
          }
          break;
        }
        case POSE.THUMB: {
          st.charge = clamp(held / THUMB_HOLD, 0, 1);
          if (held >= THUMB_HOLD && !st.thumbUsed) {
            st.thumbUsed = true;
            if (now < (this.ready.stasis || 0)) this.fizzle(p.x, p.y, 'Time resists: wait for it');
            else if (this.spend(SPELL.stasis, p.x, p.y)) {
              this.ready.stasis = now + this.cool('stasis');
              w.castStasis();
              w.announce('stasis');
            }
          }
          break;
        }
        default:
          break;
      }
      // The rift trail fades out behind the cursor.
      while (st.trail.length && now - st.trail[0].t > 0.9) st.trail.shift();
    }
    for (const [id, st] of this.state) if (now - st.seen > 1) this.state.delete(id);
    w.setShields(shields);
  }

  changePose(hand, st, prev, next, now) {
    if (prev === POSE.OPEN) {
      st.shield = false;
      st.shieldBroken = false;
    }
    if (next === POSE.FIST) {
      st.fistStart = now;
      st.fistArmed = !!hand.grip;
    }
    if (prev === POSE.FIST) {
      st.fistEnd = now;
      st.fistDur = now - st.fistStart;
    }
    if (next === POSE.OPEN && st.fistArmed && now - st.fistEnd < FIST_TO_OPEN && st.fistDur >= CLENCH_MIN) {
      st.fistArmed = false;
      this.burst(hand, st, now);
    }
    if (prev === POSE.VICTORY) st.circle.reset();
    if (prev === POSE.POINT) st.announced = false;
    st.thumbUsed = false;
    st.chargeSfx = false;
    st.charge = 0;
    st.pose = next;
    st.since = now;
  }

  burst(hand, st, now) {
    if (now < (this.ready.burst || 0)) return;
    const power = clamp((st.fistDur - CLENCH_MIN) / (CLENCH_MAX - CLENCH_MIN), 0, 1) * 0.85 + 0.15;
    const p = hand.palm;
    if (!this.spend(SPELL.burst, p.x, p.y)) return;
    this.ready.burst = now + this.cool('burst');
    this.world.fireBurst(p.x, p.y, power, hand.aim);
    this.world.announce('burst');
  }

  /** Effects that stay with the hand: charge glows, lightning, the rift trail, the reticle. */
  draw(ctx, hands, now) {
    if (!this.enabled) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const hand of hands) {
      const st = this.state.get(hand.id);
      if (!st) continue;
      const p = hand.palm;
      switch (hand.pose) {
        case POSE.POINT: {
          const tip = hand.tips.index;
          glow(ctx, tip.x, tip.y, 26 + Math.sin(now * 30) * 4, SPELL.bolt.color, 0.9);
          if (st.target) drawReticle(ctx, st.target.sx, st.target.sy, st.target.sr * 1.35, SPELL.bolt.color, now);
          break;
        }
        case POSE.FIST: {
          const r = 18 + st.charge * 46;
          glow(ctx, p.x, p.y, r * 2.2, SPELL.burst.color, 0.55 + st.charge * 0.4);
          glow(ctx, p.x, p.y, r, '#ffe2a8', 0.9);
          if (st.charge >= 1) {
            ctx.strokeStyle = rgba(SPELL.burst.color, 0.6 + Math.sin(now * 14) * 0.3);
            ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(p.x, p.y, r * 1.6, 0, TAU); ctx.stroke();
          }
          break;
        }
        case POSE.HORNS: {
          const a = hand.tips.index, b = hand.tips.pinky;
          if (Math.random() < 0.6) strokePath(ctx, boltPath(a.x, a.y, b.x, b.y, 0.35, 3), SPELL.storm.color, 1.6, 0.8);
          glow(ctx, a.x, a.y, 20, SPELL.storm.color, 0.8);
          glow(ctx, b.x, b.y, 20, SPELL.storm.color, 0.8);
          if (st.target) drawReticle(ctx, st.target.sx, st.target.sy, st.target.sr * 1.35, SPELL.storm.color, now);
          break;
        }
        case POSE.THUMB: {
          if (st.thumbUsed) break;
          const c = SPELL.stasis.color;
          ctx.strokeStyle = rgba(c, 0.25);
          ctx.lineWidth = 6;
          ctx.beginPath(); ctx.arc(p.x, p.y, hand.size * 0.9, 0, TAU); ctx.stroke();
          ctx.strokeStyle = c;
          ctx.beginPath(); ctx.arc(p.x, p.y, hand.size * 0.9, -Math.PI / 2, -Math.PI / 2 + st.charge * TAU); ctx.stroke();
          break;
        }
        case POSE.OPEN: {
          const t = now - st.since;
          if (t < SHIELD_DELAY) drawSigil(ctx, sigil(SPELL.shield.color, 'ward', 256), p.x, p.y, Math.min(hand.size * 1.3, 190) * (t / SHIELD_DELAY), now, 0.4);
          break;
        }
        default:
          break;
      }
      if (st.trail.length > 1) this.drawTrail(ctx, st, now);
    }
    ctx.restore();
  }

  drawTrail(ctx, st, now) {
    const c = SPELL.rift.color;
    for (let i = 1; i < st.trail.length; i++) {
      const a0 = st.trail[i - 1], a1 = st.trail[i];
      const a = 1 - (now - a1.t) / 0.9;
      ctx.strokeStyle = rgba(c, a * 0.35);
      ctx.lineWidth = 16 * a;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y); ctx.stroke();
      ctx.strokeStyle = rgba('#ffe0fa', a);
      ctx.lineWidth = 3.5 * a;
      ctx.stroke();
    }
    const head = st.trail[st.trail.length - 1];
    glow(ctx, head.x, head.y, 30, c, 0.9);
    if (st.circle.progress > 0.15) {
      ctx.strokeStyle = rgba(c, 0.9);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 40, -Math.PI / 2, -Math.PI / 2 + st.circle.progress * TAU);
      ctx.stroke();
    }
  }
}

function drawReticle(ctx, x, y, r, color, now) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(now * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.arc(0, 0, r, -0.45, 0.45);
    ctx.stroke();
  }
  ctx.restore();
}
