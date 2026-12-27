// Where everything is. Metres, x east, z south, y up, sea level at y = 0.
// The terrain baker flattens the ground to match, so change both together.

export const WORLD = { size: 20480, half: 10240, seaFar: 60000 };
export const HEIGHT_MAP = { n: 2048, min: -60, max: 960 };

/** Runways. `heading` is the compass bearing you fly when landing on them. */
export const STRIPS = {
  merrow: { name: 'Merrow', x: -3500, z: 4250, y: 4, heading: 0, length: 1600, width: 44, paved: true, number: '36', other: '18' },
  hallam: { name: 'Hallam', x: -4700, z: -5350, y: 7, heading: 285, length: 1900, width: 46, paved: true, number: '28', other: '10' },
  kittiwake: { name: 'Kittiwake', x: 6150, z: -5150, y: 126, heading: 62, length: 1050, width: 30, paved: false, number: '06', other: '24' },
  ansa: { name: 'Ansa', x: 4050, z: 5650, y: 9, heading: 20, length: 900, width: 28, paved: false, number: '02', other: '20' },
};

/** Compass bearing (degrees) to a unit vector on the ground. */
export function bearing(deg) {
  const a = (deg * Math.PI) / 180;
  return { x: Math.sin(a), z: -Math.cos(a) };
}

/** The gorge between West and East Storr: centre line and half width at sea level. */
export const GORGE = {
  zMin: -3600, zMax: 3300,
  x: (z) => 420 + 190 * Math.sin(z / 980) + 60 * Math.sin(z / 370 + 1.3),
  half: (z) => 185 + 35 * Math.sin(z / 610 + 0.6),
};

export const BRIDGE = { z: 0, deck: 92, tower: 168, spanHalf: 158 };

/** Flat ground. hx/hz are half sizes in the pad's own frame, `blend` is the shoulder width. */
export const PADS = [
  { x: -3560, z: 4250, yaw: 0, hx: 270, hz: 1010, y: 4, blend: 260 },
  { x: -4700, z: -5350, yaw: 285, hx: 120, hz: 1080, y: 7, blend: 420 },
  { x: -4250, z: -4820, yaw: 285, hx: 210, hz: 520, y: 9, blend: 340 },
  { x: 6150, z: -5150, yaw: 62, hx: 85, hz: 640, y: 126, blend: 240 },
  { x: 4050, z: 5650, yaw: 20, hx: 60, hz: 520, y: 9, blend: 200 },
];

/** Water cut hard against the harbour quay. */
export const CUTS = [{ x0: -3292, x1: -2700, z0: 3080, z1: 5420 }];

/** Ansa's valley floor, under water since the storm: a line A-B with a flat bed. */
export const FLOODED = { ax: 6500, az: 3350, bx: 4950, bz: 4550, floor: -1.7, half: 420, shoulder: 620 };

/** A notch through the coastal ridge, so that aircraft can enter the valley from the west. */
export const NOTCH = { ax: 3250, az: 4880, bx: 4650, bz: 4480, floor: 14, half: 120, shoulder: 430 };

/** Dry ground left in the flood. The airdrop aims for these. */
export const KNOLLS = [
  { name: 'the church', x: 5230, z: 4230, r: 62, y: 3.4 },
  { name: 'the school field', x: 5830, z: 3960, r: 66, y: 2.8 },
  { name: 'the clinic', x: 6390, z: 3570, r: 60, y: 3.2 },
];

/** Sea stacks: rock columns standing in the water. */
export const STACKS = [
  { x: -3290, z: 2760, r: 46, h: 104 },
  { x: -3660, z: 2330, r: 38, h: 84 },
  { x: -3330, z: 1880, r: 52, h: 128 },
  { x: -3730, z: 1420, r: 36, h: 74 },
  { x: -3390, z: 960, r: 46, h: 98 },
  { x: 4700, z: -3650, r: 50, h: 118 },
  { x: 4350, z: -3900, r: 34, h: 74 },
  { x: 7900, z: -5900, r: 55, h: 132 },
  { x: -2350, z: -5200, r: 42, h: 84 },
  { x: 2250, z: 6500, r: 40, h: 92 },
  { x: 300, z: -4650, r: 48, h: 110 },
  { x: 760, z: -4900, r: 36, h: 70 },
];

/** Settlements get houses scattered on buildable ground inside the radius. */
export const TOWNS = [
  { name: 'Hallam', x: -4050, z: -4700, r: 780, houses: 190, church: true },
  { name: 'Merrow', x: -4150, z: 4500, r: 520, houses: 60, church: false },
  { name: 'Kittiwake', x: 5700, z: -4700, r: 420, houses: 34, church: true },
  { name: 'Ansa', x: 5350, z: 4400, r: 620, houses: 88, church: true },
  { name: 'Storr', x: 1500, z: 260, r: 380, houses: 22, church: true },
];

export const LIGHTHOUSES = [
  { x: 1500, z: 6900 },
  { x: -7800, z: 1400 },
  { x: 7950, z: -1500 },
];
