// The spellbook, and the Caster that turns steady hand signs into spells.

import { POSE, CircleDetector } from './gestures.js';
import { clamp, TAU, rand } from './util.js';
import { glow, drawSigil, sigil, boltPath, strokePath, rgba } from './fx.js';

export const SPELLS = [
  {
    id: 'bolt', name: 'Arcane Bolt', pose: POSE.POINT, color: '#5cc8ff', key: '1',
    sign: 'Point one finger',
    how: 'Point at a foe. Seeking bolts fly from your fingertip for as long as you hold the sign.',
    cost: 4, cooldown: 0.19, costLabel: '4 mana a bolt',
  },
  {
    id: 'burst', name: 'Ember Burst', pose: POSE.FIST, color: '#ff7a2e', key: '2',
    sign: 'Make a fist, then open it',
    how: 'Clench to gather fire (hold longer for a bigger blast), then fling your fingers open. It lands on the foe nearest your hand.',
    cost: 20, cooldown: 0.5, costLabel: '20 mana',
  },
  {
    id: 'shield', name: 'Rune Shield', pose: POSE.OPEN, color: '#ffc94a', key: '3',
    sign: 'Show an open palm',
    how: 'A ward forms on your palm. Move it into the path of hexes and charging foes: hexes bounce back at whoever cast them.',
    cost: 7, cooldown: 0, costLabel: '7 mana a second',
  },
  {
    id: 'storm', name: 'Storm Chain', pose: POSE.HORNS, color: '#a98bff', key: '4',
    sign: 'Index and pinky up',
    how: 'Lightning leaps from your hand to the foe you aim at, then on through up to three more.',
    cost: 24, cooldown: 1.1, costLabel: '24 mana',
  },
  {
    id: 'rift', name: 'Rift Portal', pose: POSE.VICTORY, color: '#ff4fd8', key: '5',
    sign: 'Two fingers up, trace a circle',
    how: 'Hold two fingers up and draw a circle in the air. A portal opens there and swallows every foe that drifts inside.',
    cost: 40, cooldown: 7, costLabel: '40 mana',
  },
  {
    id: 'stasis', name: 'Chrono Stasis', pose: POSE.THUMB, color: '#3ee6b0', key: '6',
    sign: 'Thumbs up',
    how: 'Hold a thumbs-up for half a second to slow time for every foe and hex for six seconds.',
    cost: 50, cooldown: 20, costLabel: '50 mana',
  },
];
export const SPELL = Object.fromEntries(SPELLS.map((s) => [s.id, s]));

export const POSE_INFO = {
  [POSE.OPEN]: { label: 'Open palm', color: SPELL.shield.color },
  [POSE.FIST]: { label: 'Fist', color: SPELL.burst.color },
  [POSE.POINT]: { label: 'Pointing', color: SPELL.bolt.color },
  [POSE.VICTORY]: { label: 'Two fingers', color: SPELL.rift.color },
  [POSE.HORNS]: { label: 'Horns', color: SPELL.storm.color },
  [POSE.THUMB]: { label: 'Thumbs up', color: SPELL.stasis.color },
  [POSE.NONE]: { label: 'Reading your hand', color: '#c9d2ff' },
};

const SHIELD_DELAY = 0.22;
const THUMB_HOLD = 0.5;
const BURST_WINDOW = 0.5;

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

  /** 0 when ready, up to 1 right after casting (drives the HUD cooldown sweep). */
  cooldownLeft(id, now) {
    const s = SPELL[id];
    if (!s.cooldown || !this.ready[id]) return 0;
    return clamp((this.ready[id] - now) / this.cool(id), 0, 1);
  }

  cool(id) { return SPELL[id].cooldown * (this.cdScale[id] ?? 1); }

  handState(hand) {
    let st = this.state.get(hand.id);
    if (!st) {
      st = {
        pose: POSE.NONE, since: 0, fistEnd: -1, fistCharge: 0, charge: 0, nextBolt: 0,
        shield: false, thumbUsed: false, target: null, chargeSfx: false,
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

  /** Called every frame with the hands currently in view. */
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

      switch (hand.pose) {
        case POSE.POINT: {
          st.target = w.pickTarget(hand.tip.x, hand.tip.y, hand.aimOk ? hand.aim : null);
          if (held > 0.12 && now >= st.nextBolt) {
            st.nextBolt = now + SPELL.bolt.cooldown;
            if (this.spend(SPELL.bolt, hand.tip.x, hand.tip.y)) {
              w.fireBolt(hand.tip.x, hand.tip.y, hand.aimOk ? hand.aim : null, st.target);
              if (!st.announced) { w.announce('bolt'); st.announced = true; }
            }
          }
          break;
        }
        case POSE.FIST: {
          st.charge = clamp((held - 0.1) / 1.1, 0, 1);
          if (held > 0.15 && !st.chargeSfx) { st.chargeSfx = true; this.sound.play('charge'); }
          if (Math.random() < 0.5 + st.charge) {
            const a = rand(TAU), r = hand.size * (0.9 + rand(0.6));
            this.fx.add({ x: hand.palm.x + Math.cos(a) * r, y: hand.palm.y + Math.sin(a) * r, vx: -Math.cos(a) * r * 2.4, vy: -Math.sin(a) * r * 2.4, drag: 0, size: rand(5, 10), life: 0.35, color: SPELL.burst.color });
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
              shields.push({ id: hand.id, x: hand.palm.x, y: hand.palm.y, r: clamp(hand.size * 1.3, 85 * u, 190 * u), age: held - SHIELD_DELAY });
            } else {
              st.shield = false;
              st.shieldBroken = true;
              this.fizzle(hand.palm.x, hand.palm.y, 'Shield faded: out of mana');
            }
          }
          break;
        }
        case POSE.HORNS: {
          st.target = w.pickTarget(hand.tip.x, hand.tip.y, hand.aimOk ? hand.aim : null);
          if (held > 0.18 && now >= (this.ready.storm || 0)) {
            this.ready.storm = now + this.cool('storm');
            if (this.spend(SPELL.storm, hand.tip.x, hand.tip.y)) {
              w.castStorm(hand.tip.x, hand.tip.y, st.target);
              w.announce('storm');
            }
          }
          break;
        }
        case POSE.VICTORY: {
          const x = (hand.tips.index.x + hand.tips.middle.x) / 2;
          const y = (hand.tips.index.y + hand.tips.middle.y) / 2;
          st.trail.push({ x, y, t: now });
          const hit = st.circle.add(x, y, now * 1000);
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
            if (now < (this.ready.stasis || 0)) this.fizzle(hand.palm.x, hand.palm.y, 'Time resists: wait for it');
            else if (this.spend(SPELL.stasis, hand.palm.x, hand.palm.y)) {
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
      // Trail fades out behind the fingers.
      while (st.trail.length && now - st.trail[0].t > 0.9) st.trail.shift();
    }
    // Forget hands that left the view.
    for (const [id, st] of this.state) if (now - st.seen > 1) this.state.delete(id);
    w.setShields(shields);
  }

  changePose(hand, st, prev, next, now) {
    if (prev === POSE.FIST) {
      st.fistEnd = now;
      st.fistCharge = now - st.since > 0.12 ? Math.max(0.15, st.charge) : 0;
    }
    if (next === POSE.OPEN && this.enabled && st.fistCharge > 0 && now - st.fistEnd < BURST_WINDOW) {
      if (now >= (this.ready.burst || 0) && this.spend(SPELL.burst, hand.palm.x, hand.palm.y)) {
        this.ready.burst = now + this.cool('burst');
        this.world.fireBurst(hand.palm.x, hand.palm.y, st.fistCharge);
        this.world.announce('burst');
      }
      st.fistCharge = 0;
    }
    if (prev === POSE.VICTORY) st.circle.reset();
    if (prev === POSE.POINT) st.announced = false;
    if (prev === POSE.OPEN) { st.shield = false; st.shieldBroken = false; }
    st.thumbUsed = false;
    st.chargeSfx = false;
    st.charge = 0;
    st.pose = next;
    st.since = now;
  }

  /** Effects that stick to the hands: charge orbs, traced trails, aim reticles. */
  draw(ctx, hands, now) {
    if (!this.enabled) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const hand of hands) {
      const st = this.state.get(hand.id);
      if (!st) continue;
      const t = now - st.since;
      switch (hand.pose) {
        case POSE.POINT:
          glow(ctx, hand.tip.x, hand.tip.y, 26 + Math.sin(now * 30) * 4, SPELL.bolt.color, 0.9);
          if (st.target) drawReticle(ctx, st.target.sx, st.target.sy, st.target.sr * 1.35, SPELL.bolt.color, now);
          break;
        case POSE.FIST: {
          const r = 18 + st.charge * 46;
          glow(ctx, hand.palm.x, hand.palm.y, r * 2.2, SPELL.burst.color, 0.55 + st.charge * 0.4);
          glow(ctx, hand.palm.x, hand.palm.y, r, '#ffe2a8', 0.9);
          if (st.charge >= 1) {
            ctx.strokeStyle = rgba(SPELL.burst.color, 0.6 + Math.sin(now * 14) * 0.3);
            ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(hand.palm.x, hand.palm.y, r * 1.6, 0, TAU); ctx.stroke();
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
          ctx.beginPath(); ctx.arc(hand.palm.x, hand.palm.y, hand.size * 0.9, 0, TAU); ctx.stroke();
          ctx.strokeStyle = c;
          ctx.beginPath(); ctx.arc(hand.palm.x, hand.palm.y, hand.size * 0.9, -Math.PI / 2, -Math.PI / 2 + st.charge * TAU); ctx.stroke();
          break;
        }
        case POSE.OPEN:
          if (t < SHIELD_DELAY) drawSigil(ctx, sigil(SPELL.shield.color, 'ward', 256), hand.palm.x, hand.palm.y, Math.min(hand.size * 1.3, 190) * (t / SHIELD_DELAY), now, 0.4);
          break;
        default:
          break;
      }
      // Rift tracing trail
      if (st.trail.length > 1) {
        const c = SPELL.rift.color;
        for (let i = 1; i < st.trail.length; i++) {
          const p = st.trail[i - 1], q = st.trail[i];
          const a = 1 - (now - q.t) / 0.9;
          ctx.strokeStyle = rgba(c, a * 0.35);
          ctx.lineWidth = 16 * a;
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
          ctx.strokeStyle = rgba('#ffe0fa', a);
          ctx.lineWidth = 3.5 * a;
          ctx.stroke();
        }
        const head = st.trail[st.trail.length - 1];
        glow(ctx, head.x, head.y, 30, c, 0.9);
        if (hand.pose === POSE.VICTORY && st.circle.progress > 0.15) {
          ctx.strokeStyle = rgba(c, 0.9);
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(head.x, head.y, 40, -Math.PI / 2, -Math.PI / 2 + st.circle.progress * TAU);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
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
