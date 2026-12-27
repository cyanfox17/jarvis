// Minimal PNG reader. Used for the 16-bit height map: going through a canvas would
// cut it to 8 bits, and some browsers add noise to canvas reads.

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Decodes 8/16-bit grey or RGB, non-interlaced. Returns { width, height, channels, data }. */
export async function decodePNG(buffer) {
  const src = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (view.getUint32(0) !== 0x89504e47) throw new Error('Not a PNG file');
  let pos = 8, width = 0, height = 0, depth = 8, type = 0;
  const parts = [];
  while (pos < src.length) {
    const len = view.getUint32(pos);
    const tag = String.fromCharCode(src[pos + 4], src[pos + 5], src[pos + 6], src[pos + 7]);
    const at = pos + 8;
    if (tag === 'IHDR') {
      width = view.getUint32(at);
      height = view.getUint32(at + 4);
      depth = src[at + 8];
      type = src[at + 9];
    } else if (tag === 'IDAT') parts.push(src.subarray(at, at + len));
    else if (tag === 'IEND') break;
    pos = at + len + 4;
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const packed = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    packed.set(p, o);
    o += p.length;
  }
  const raw = await inflate(packed);
  const channels = type === 0 ? 1 : 3;
  const bpp = channels * (depth >> 3);
  const stride = width * bpp;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    let s = y * (stride + 1) + 1;
    const row = y * stride, up = row - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[row + x - bpp] : 0;
      const b = y ? out[up + x] : 0;
      let v = raw[s++];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const c = x >= bpp && y ? out[up + x - bpp] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[row + x] = v;
    }
  }
  if (depth === 8) return { width, height, channels, data: out };
  const data = new Uint16Array(width * height * channels);
  for (let i = 0; i < data.length; i++) data[i] = (out[i * 2] << 8) | out[i * 2 + 1];
  return { width, height, channels, data };
}
