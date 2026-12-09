// Line-art hand icons for each sign, drawn as SVG so they stay crisp at any size.

const FINGER = {
  // x, y of the knuckle, lean in degrees, length when straight, stroke width
  index: [37, 50, -8, 31, 9.5],
  middle: [47, 48, -1, 35, 9.5],
  ring: [57, 49, 6, 31, 9.5],
  pinky: [66, 53, 14, 24, 8.5],
};

const SHAPES = {
  open: { up: ['index', 'middle', 'ring', 'pinky'], thumb: 'out' },
  fist: { up: [], thumb: 'tucked' },
  point: { up: ['index'], thumb: 'tucked' },
  victory: { up: ['index', 'middle'], thumb: 'tucked' },
  horns: { up: ['index', 'pinky'], thumb: 'tucked' },
  thumb: { up: [], thumb: 'up' },
};

function handParts(pose) {
  const shape = SHAPES[pose] || SHAPES.open;
  const lines = [];
  for (const [name, [x, y, lean, len, w]] of Object.entries(FINGER)) {
    const a = (lean * Math.PI) / 180;
    if (shape.up.includes(name)) {
      lines.push([x, y + 6, x + Math.sin(a) * len, y - Math.cos(a) * len, w]);
    } else {
      lines.push([x, y + 5, x + Math.sin(a) * 2, y - 3, w + 0.5]);
    }
  }
  if (shape.thumb === 'out') lines.push([33, 74, 17, 55, 10]);
  else if (shape.thumb === 'up') lines.push([32, 60, 30, 26, 10.5]);
  else lines.push([34, 75, 51, 61, 10]);
  return lines;
}

const PALM = 'M31 55 Q31 46 38 46 L66 46 Q72 47 71.5 55 L70 78 Q69 88 60 92 L60 112 L40 112 L40 92 Q31 88 31 78 Z';

/** A single hand sign as an SVG <g>, outlined in `color`, at offset (dx, dy) and scale s. */
export function handGroup(pose, color, dx = 0, dy = 0, s = 1) {
  const parts = handParts(pose);
  const seg = (stroke, extra) => parts.map(([x1, y1, x2, y2, w]) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${w + extra}" stroke-linecap="round"/>`).join('');
  return `<g transform="translate(${dx} ${dy}) scale(${s})">
    <g>${seg(color, 3.2)}<path d="${PALM}" fill="${color}" stroke="${color}" stroke-width="3.2" stroke-linejoin="round"/></g>
    <g>${seg('var(--glyph-fill, #120c26)', 0)}<path d="${PALM}" fill="var(--glyph-fill, #120c26)"/></g>
    <path d="M40 70 Q50 74 61 70" fill="none" stroke="${color}" stroke-opacity=".45" stroke-width="1.4" stroke-linecap="round"/>
  </g>`;
}

// Inline <svg> clips to its viewBox by default, so the wrist can run off the bottom.
const svg = (w, body, label) =>
  `<svg viewBox="0 0 ${w} 108" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

/** The icon for a spell: its hand sign plus a hint of the motion, if any. */
export function spellGlyph(spell) {
  const c = spell.color;
  switch (spell.id) {
    case 'burst':
      return svg(200,
        handGroup('fist', c, 0, 8, 0.92) +
        `<path d="M92 50 h22 m-7 -7 l7 7 l-7 7" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` +
        handGroup('open', c, 108, 4, 0.92) +
        `<g stroke="${c}" stroke-width="2.4" stroke-linecap="round" opacity=".8"><path d="M150 10 l-4 -7"/><path d="M168 12 l6 -6"/><path d="M182 30 l8 -3"/></g>`,
        `${spell.name}: make a fist, then open your hand`);
    case 'rift':
      return svg(120,
        `<circle cx="56" cy="34" r="30" fill="none" stroke="${c}" stroke-width="2.6" stroke-dasharray="7 6" class="spin"/>` +
        `<path d="M84 22 l3 9 l-9 -1" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` +
        handGroup('victory', c, 10, 4, 0.92),
        `${spell.name}: two fingers up, trace a circle`);
    case 'bolt':
      return svg(120,
        handGroup('point', c, 10, 4, 0.92) +
        `<g stroke="${c}" stroke-width="2.6" stroke-linecap="round"><path d="M46 8 l0 -6"/><path d="M34 12 l-5 -5"/><path d="M58 12 l5 -5"/></g>`,
        `${spell.name}: point your index finger`);
    case 'storm':
      return svg(120,
        handGroup('horns', c, 10, 4, 0.92) +
        `<path d="M44 14 l8 6 l-6 3 l10 7" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
        `${spell.name}: index and pinky up`);
    case 'stasis':
      return svg(120,
        handGroup('thumb', c, 18, 4, 0.92) +
        `<circle cx="78" cy="24" r="14" fill="none" stroke="${c}" stroke-width="2.4"/><path d="M78 16 v8 l6 4" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`,
        `${spell.name}: thumbs up`);
    case 'shield':
    default:
      return svg(120,
        `<circle cx="56" cy="62" r="46" fill="none" stroke="${c}" stroke-width="2" stroke-opacity=".5"/>` +
        handGroup('open', c, 10, 4, 0.92),
        `${spell.name}: open palm`);
  }
}

/** Small icon for whatever sign a hand is showing right now (HUD chips). */
export function poseGlyph(pose, color) {
  return `<svg viewBox="0 0 100 108" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">${handGroup(pose, color, 0, 2, 1)}</svg>`;
}
