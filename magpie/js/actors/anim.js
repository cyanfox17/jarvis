// Poses. Each function writes hand and foot targets, torso angles and head turn for one moment
// of a movement; Figure.update eases into them, which gives the transitions for free.
// Pitch: negative leans forward. Hands are measured from the shoulder in the chest's frame.
import { clamp, lerp, smooth } from '../core/math.js';

const S = Math.sin, C = Math.cos, PI2 = Math.PI * 2;

/** Stride phase advance per second for a ground speed, so planted feet do not slide. */
export function strideRate(v) {
  const k = clamp((v - 1.4) / 5.6);
  return (v * lerp(0.62, 0.33, k) * Math.PI) / lerp(0.3, 0.5, k);
}

export function idle(f, t, look = 0) {
  const b = S(t * 1.7) * 0.012;
  f.reset().set({
    hy: -0.018 + b * 0.3, hr: S(t * 0.6) * 0.02, hw: 0.08, cp: b * 1.5, cw: -0.06, nw: look * 0.7,
    lx: -0.1, ly: -0.49 + b, lz: -0.06, rx: 0.1, ry: -0.49 + b, rz: -0.03, fx: -0.13, fz: -0.06, gx: 0.14, gz: 0.07, gk: 0.4,
  });
}

/** Walk to sprint. phase in radians, v in m/s, lean -1..1 into a turn. */
export function run(f, phase, v, lean = 0) {
  const k = clamp((v - 1.4) / 5.6), a = lerp(0.3, 0.5, k), duty = lerp(0.62, 0.33, k), lift = lerp(0.09, 0.36, k);
  const leg = (ph) => {
    const s = (((ph / PI2) % 1) + 1) % 1;
    if (s < duty) {
      const t = s / duty, off = smooth(0.55, 1, t);
      return { z: lerp(-a, a, t) * (t < 0.5 ? 0.92 : 1), y: 0.095 + off * 0.075, p: lerp(0.22, 0, smooth(0, 0.25, t)) - off * 0.75 };
    }
    const t = (s - duty) / (1 - duty), e = t * t * (3 - 2 * t);
    return { z: lerp(a, -a, e), y: 0.095 + 0.075 * (1 - t) + Math.sin(Math.PI * Math.pow(t, 0.72)) * lift, p: lerp(-1.15, 0.22, smooth(0.15, 1, t)) };
  };
  const L = leg(phase), R = leg(phase + Math.PI), sw = S(phase + 0.55), bob = C(phase * 2 + 1.1);
  const arm = (q) => ({ z: lerp(-0.05, -0.12, k) - q * lerp(0.14, 0.3, k), y: lerp(-0.49, -0.27, k) + Math.max(0, q) * 0.12 * k + Math.max(0, -q) * -0.06 * k });
  const l = arm(-sw), r = arm(sw);
  f.reset().set({
    hy: -0.035 - 0.03 * k + bob * lerp(0.012, 0.034, k), hx: S(phase) * -0.014, hp: -lerp(0.02, 0.17, k), hw: sw * lerp(0.05, 0.14, k), hr: -lean * 0.22 + S(phase) * 0.03,
    cp: -lerp(0.03, 0.12, k), cw: -sw * lerp(0.12, 0.42, k), cr: -lean * 0.1, np: lerp(0.03, 0.22, k), nw: sw * lerp(0.05, 0.25, k),
    lx: -0.06 + 0.06 * k, ly: l.y, lz: l.z, lex: -0.55, ley: -0.3, lez: 1, rx: 0.06 - 0.06 * k, ry: r.y, rz: r.z, rex: 0.55, rey: -0.3, rez: 1,
    fx: -lerp(0.1, 0.06, k), fy: L.y, fz: L.z, fp: L.p, gx: lerp(0.1, 0.06, k), gy: R.y, gz: R.z, gp: R.p, fk: 0.06, gk: 0.06,
  });
}

/** Low and wide, leaning into a gale. Used on top of aircraft. */
export function brace(f, phase, v, t, wind = 1) {
  const k = clamp(v / 3.5), st = S(phase), ct = C(phase), sh = S(t * 23) * 0.006 * wind;
  const up = (q) => 0.095 + Math.max(0, q) * 0.11 * k;
  f.reset().set({
    hy: -0.25 + sh, hz: 0.06, hp: -0.42 * wind - 0.1, cp: -0.26, np: 0.62, hw: st * 0.1 * k, cw: -st * 0.22 * k, cr: sh,
    lx: -0.24, ly: -0.36, lz: -0.2 + st * 0.12 * k, lex: -1, ley: 0.1, lez: 0.5, rx: 0.24, ry: -0.36, rz: -0.2 - st * 0.12 * k, rex: 1, rey: 0.1, rez: 0.5,
    fx: -0.2, fy: up(-ct), fz: -0.14 - st * 0.2 * k, gx: 0.21, gy: up(ct), gz: 0.2 + st * 0.2 * k, fk: 0.4, gk: 0.5, gp: -0.35,
  });
}

export function leap(f, t, vy) {
  const u = clamp(vy / 7, -1, 1);
  f.reset().set({
    hp: -0.18, cp: -0.05, np: 0.15, lx: -0.26, ly: 0.02 + u * 0.2, lz: -0.3, lex: -1, ley: -0.6, lez: 0.2, rx: 0.36, ry: -0.18, rz: 0.12, rex: 0.3, rey: -0.4, rez: 1,
    fx: -0.1, fy: 0.36, fz: -0.34, fp: -0.1, gx: 0.12, gy: 0.2, gz: 0.36, gp: -1, fk: 0.12, gk: 0.16,
  });
}

/** Free fall, belly to the wind when fast. */
export function fall(f, t, k = 0) {
  const w = S(t * 7) * 0.05, q = C(t * 6.1) * 0.05;
  f.reset().set({
    hp: -0.1 - 0.15 * k, cp: 0.12 + 0.22 * k, np: 0.15 + 0.3 * k,
    lx: -0.42, ly: 0.06 + w + 0.12 * k, lz: -0.08 + 0.1 * k, lex: -0.4, ley: -1, lez: 0.4, rx: 0.42, ry: 0.06 - q + 0.12 * k, rz: -0.08 + 0.1 * k, rex: 0.4, rey: -1, rez: 0.4,
    fx: -0.24, fy: 0.2 + q, fz: 0.18 + 0.24 * k, fp: -0.8, gx: 0.24, gy: 0.17 - w, gz: 0.1 + 0.3 * k, gp: -0.8, fk: 0.35, gk: 0.35,
  });
}

/** On the line. `drive` is speed along the facing direction (m/s), `reel` true while winching. */
export function swing(f, t, drive, reel, twist = 0) {
  const d = clamp(drive / 22, -1, 1), tuck = reel ? 1 : 0, s = S(t * 2.1) * 0.02;
  f.reset().set({
    hp: -0.16 - d * 0.34 + tuck * 0.12, cp: 0.1 + d * 0.12, cr: 0.12, hr: 0.05, hw: 0.12, np: 0.12 + d * 0.22, nw: twist * 0.6,
    lx: 0.12, ly: 0.52, lz: -0.05, lex: -1, ley: 0, lez: 0.1, rx: -0.13, ry: 0.34, rz: -0.14, rex: 1, rey: -0.4, rez: 0.2,
    fx: -0.07, fy: 0.13 + tuck * 0.3 + s, fz: 0.1 + d * 0.36 - tuck * 0.34, fp: -0.9, gx: 0.09, gy: 0.24 + tuck * 0.16 - s, gz: 0.2 + d * 0.3 - tuck * 0.18, gp: -0.95, fk: 0.1, gk: 0.22,
  });
}

/** Flying the wingsuit: the root lies along the flight path, face down. */
export function glide(f, t, roll = 0, pitch = 0) {
  const s = S(t * 9) * 0.012;
  f.reset().set({
    hp: 0.05, cp: 0.12 - pitch * 0.12, cr: roll * 0.16, np: 0.85 + pitch * 0.2, nw: -roll * 0.3,
    lx: -0.5, ly: -0.03 + s - roll * 0.09, lz: 0.03 - roll * 0.05, lex: -0.2, ley: 0.2, lez: 1, rx: 0.5, ry: -0.03 - s + roll * 0.09, rz: 0.03 + roll * 0.05, rex: 0.2, rey: 0.2, rez: 1,
    fx: -0.29, fy: 0.13, fz: 0.07 + pitch * 0.08, fp: -1.15, gx: 0.29, gy: 0.13, gz: 0.07 + pitch * 0.08, gp: -1.15, fk: 0.2, gk: 0.2,
  });
}

export function chute(f, t, turn = 0, flare = 0) {
  const s = S(t * 1.6) * 0.03;
  f.reset().set({
    hp: 0.08 + flare * 0.1, cp: 0.05, np: -0.1, hr: turn * 0.1,
    lx: -0.13, ly: 0.42 - Math.max(0, -turn) * 0.4 - flare * 0.55, lz: -0.1, lex: -1, ley: -0.5, lez: 0.2, rx: 0.13, ry: 0.42 - Math.max(0, turn) * 0.4 - flare * 0.55, rz: -0.1, rex: 1, rey: -0.5, rez: 0.2,
    fx: -0.1, fy: 0.16 + s, fz: -0.14 - flare * 0.16, fp: -0.3 + flare * 0.5, gx: 0.1, gy: 0.14 - s, gz: -0.08 - flare * 0.2, gp: -0.35 + flare * 0.5,
  });
}

/** Hauling up onto something. k runs 0..1. */
export function climb(f, k) {
  const a = smooth(0, 0.5, k), b = smooth(0.45, 1, k);
  f.reset().set({
    hy: -0.12 * (1 - b) - 0.2 * b * (1 - b) * 2, hp: -0.15 - 0.55 * a * (1 - b * 0.6), cp: -0.2 * a, np: 0.5,
    lx: -0.08, ly: lerp(0.45, -0.42, a), lz: lerp(-0.2, -0.24, a), lex: -1, ley: 0.2, lez: 0.4, rx: 0.1, ry: lerp(0.38, -0.3, smooth(0.15, 0.7, k)), rz: -0.28, rex: 1, rey: 0.2, rez: 0.4,
    fx: -0.12, fy: lerp(0.2, 0.52, a) * (1 - b) + 0.095 * b, fz: lerp(0.12, -0.3, a) * (1 - b) - 0.12 * b, fp: -0.2, gx: 0.12, gy: lerp(0.14, 0.24, a) * (1 - b) + 0.095 * b, gz: lerp(0.18, 0.34, a) * (1 - b * 0.6), gp: -0.8 * (1 - b), fk: 0.2, gk: 0.2,
  });
}

const FIST = { lx: 0.06, ly: -0.12, lz: -0.27, lex: -0.7, ley: -1, lez: 0.2, rx: -0.05, ry: -0.14, rz: -0.2, rex: 0.7, rey: -1, rez: 0.2 };
/** Fists up. Ready between blows. */
export function guardUp(f, t) {
  f.reset().set({ ...FIST, hy: -0.09 + S(t * 6) * 0.012, hw: -0.35, cw: -0.12, hp: -0.12, cp: -0.12, np: 0.12, nw: 0.42, fx: -0.13, fz: -0.24, gx: 0.15, gz: 0.24, gp: -0.4, fk: 0.1, gk: 0.5 });
}
/** Three-blow combination: jab, cross, front kick. k runs 0..1 through one blow. */
export function strike(f, n, k) {
  const hit = smooth(0.12, 0.34, k) * (1 - smooth(0.5, 0.95, k)), wind = smooth(0, 0.14, k) * (1 - smooth(0.14, 0.3, k));
  guardUp(f, 0);
  if (n === 0) f.set({ lx: lerp(0.06, 0.13, hit), ly: lerp(-0.12, 0.03, hit), lz: lerp(-0.2 + wind * 0.1, -0.54, hit), cw: lerp(-0.12, -0.5, hit), hp: -0.12 - hit * 0.14, fz: -0.24 - hit * 0.16 });
  else if (n === 1) f.set({ rx: lerp(-0.05, -0.16, hit), ry: lerp(-0.14, 0.05, hit), rz: lerp(-0.14 + wind * 0.22, -0.55, hit), cw: lerp(-0.2 - wind * 0.3, 0.75, hit), hw: lerp(-0.35, 0.3, hit), hp: -0.14 - hit * 0.2, nw: -0.3 * hit + 0.2, gz: 0.24 - hit * 0.1, gp: -0.8 });
  else f.set({ hp: hit * 0.42, cp: -0.25 * hit, hy: -0.06, gx: 0.05, gy: lerp(0.095, 1.08, hit) + wind * 0.4, gz: lerp(0.2, -0.78, hit), gp: 0.7 * hit, gk: 0.05, lx: -0.2, ly: -0.2, lz: -0.05, rx: 0.3, ry: -0.2, rz: 0.12, fz: 0.02, hw: 0.1, nw: 0 });
}
/** Heaving the line in with both hands. */
export function yank(f, k) {
  const p = smooth(0.1, 0.45, k) * (1 - smooth(0.7, 1, k));
  guardUp(f, 0);
  f.set({ lx: lerp(0.02, 0.2, p), ly: lerp(0.02, -0.34, p), lz: lerp(-0.5, 0.02, p), rx: lerp(-0.12, 0.12, p), ry: lerp(-0.02, -0.3, p), rz: lerp(-0.44, 0.14, p), hp: 0.28 * p, cw: 0.55 * p, hy: -0.15 * p - 0.05, fz: -0.36, gz: 0.3 });
}
export function hurt(f, t, k) {
  f.add({ hp: 0.28 * k, cp: 0.25 * k, cr: S(t * 31) * 0.14 * k, np: -0.3 * k, lx: -0.12 * k, rx: 0.14 * k, ly: 0.12 * k });
}
export function sit(f, t, roll = 0, pitch = 0) {
  f.reset().set({
    hy: -0.46, hz: 0.12, hp: 0.12, cp: -0.02, np: 0.02, nw: -roll * 0.18, nr: -roll * 0.06,
    lx: 0.06, ly: -0.2 - roll * 0.05, lz: -0.42 + pitch * 0.05, lex: -0.7, ley: -1, lez: 0.2, rx: -0.03, ry: -0.2 + roll * 0.05, rz: -0.42 + pitch * 0.05, rex: 0.7, rey: -1, rez: 0.2,
    fx: -0.14, fy: 0.18, fz: -0.6, fp: 0.35, gx: 0.14, gy: 0.18, gz: -0.6, gp: 0.35, fk: 0.2, gk: 0.2,
  });
}

// ---- Guards ----
/** Weapon held low. */
export function ready(f, t, v = 0, phase = 0) {
  if (v > 0.4) run(f, phase, v);
  else idle(f, t);
  f.set({ cw: -0.12, lx: 0.24, ly: -0.3, lz: -0.32, lex: -0.8, ley: -1, lez: 0, rx: -0.04, ry: -0.36, rz: -0.12, rex: 1, rey: -0.5, rez: 0.5 });
}
export function aim(f, t, kick = 0, v = 0, phase = 0) {
  if (v > 0.4) run(f, phase, Math.min(v, 3));
  else f.reset().set({ fx: -0.12, fz: -0.22, gx: 0.16, gz: 0.22, gk: 0.5, hy: -0.07 });
  f.set({ hw: -0.5, cw: -0.12, hp: -0.06 + kick * 0.05, cp: -0.08 + kick * 0.05, np: 0.02, nw: 0.56, nr: -0.1, lx: 0.23, ly: -0.05, lz: -0.42 + kick * 0.03, lex: -0.4, ley: -1, lez: 0, rx: -0.02, ry: -0.07, rz: -0.2 + kick * 0.04, rex: 1, rey: -0.35, rez: 0.25 });
}
export function dazed(f, t, k = 1) {
  f.reset().set({ hy: -0.16 * k, hp: -0.5 * k, cp: -0.3 * k, np: 0.2, nr: S(t * 5) * 0.2, hr: S(t * 3) * 0.08, lx: 0.12, ly: -0.36, lz: -0.2, rx: -0.12, ry: -0.36, rz: -0.2, fx: -0.17, fz: -0.1, gx: 0.17, gz: 0.16, fk: 0.4, gk: 0.4 });
}
export function flail(f, t) {
  f.reset().set({
    hp: 0.1, cp: 0.2 + S(t * 9) * 0.2, cw: S(t * 7) * 0.3, np: 0.3,
    lx: -0.32 + S(t * 13) * 0.12, ly: 0.2 + C(t * 13) * 0.3, lz: S(t * 11) * 0.3, rx: 0.32, ry: 0.2 + S(t * 12) * 0.3, rz: C(t * 14) * 0.3,
    fx: -0.2, fy: 0.24 + S(t * 11) * 0.14, fz: S(t * 10) * 0.3, gx: 0.2, gy: 0.24 + C(t * 11) * 0.14, gz: C(t * 9) * 0.3, fp: -0.6, gp: -0.6,
  });
}
export function surrender(f, t) {
  idle(f, t);
  f.set({ lx: -0.2, ly: 0.26, lz: -0.14, lex: -1, ley: -0.4, lez: 0, rx: 0.2, ry: 0.26, rz: -0.14, rex: 1, rey: -0.4, rez: 0 });
}
