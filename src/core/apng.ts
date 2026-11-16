// Animated PNG (APNG) from ordinary PNG frames (as the browser's canvas makes them).
// Every frame is stored whole: frame 1 as the normal image data, the rest as fdAT chunks.

import { ByteWriter, concat, crc32 } from './binary';

const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

interface Chunk { type: string; data: Uint8Array }

/** The chunks of one PNG file. */
export function readPngChunks(png: Uint8Array): Chunk[] {
  for (let i = 0; i < 8; i++) if (png[i] !== SIGNATURE[i]) throw new Error('Not a PNG file.');
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: Chunk[] = [];
  let o = 8;
  while (o + 12 <= png.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(png[o + 4], png[o + 5], png[o + 6], png[o + 7]);
    out.push({ type, data: png.subarray(o + 8, o + 8 + len) });
    o += 12 + len;
    if (type === 'IEND') break;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const td = concat([new ByteWriter().ascii(type).toBytes(), data]);
  return new ByteWriter().u32be(data.length).bytes(td).u32be(crc32(td)).toBytes();
}

/**
 * Builds an APNG. `delays` are per frame as [numerator, denominator] seconds
 * (1/30 s → [1, 30]). `loops` 0 = forever.
 */
export function encodeApng(frames: Uint8Array[], delays: [number, number][], loops = 0): Uint8Array {
  if (!frames.length) throw new Error('No frames.');
  const parsed = frames.map(readPngChunks);
  const ihdr = parsed[0].find((c) => c.type === 'IHDR');
  if (!ihdr) throw new Error('PNG without a header.');
  const dv = new DataView(ihdr.data.buffer, ihdr.data.byteOffset, ihdr.data.byteLength);
  const w = dv.getUint32(0), h = dv.getUint32(4);
  const parts: Uint8Array[] = [SIGNATURE, chunk('IHDR', ihdr.data)];
  // Colour information of the first frame (gamma, sRGB, …) applies to all.
  for (const c of parsed[0]) if (['sRGB', 'gAMA', 'cHRM', 'iCCP', 'pHYs'].includes(c.type)) parts.push(chunk(c.type, c.data));
  parts.push(chunk('acTL', new ByteWriter().u32be(frames.length).u32be(loops).toBytes()));
  let seq = 0;
  parsed.forEach((chunks, i) => {
    const [num, den] = delays[i] ?? delays[delays.length - 1];
    parts.push(chunk('fcTL', new ByteWriter()
      .u32be(seq++).u32be(w).u32be(h).u32be(0).u32be(0)
      .u16be(num).u16be(den)
      .u8(0) // dispose: none
      .u8(0) // blend: source (replace the whole frame, transparency included)
      .toBytes()));
    for (const c of chunks) {
      if (c.type !== 'IDAT') continue;
      if (i === 0) parts.push(chunk('IDAT', c.data));
      else parts.push(chunk('fdAT', concat([new ByteWriter().u32be(seq++).toBytes(), c.data])));
    }
  });
  parts.push(chunk('IEND', new Uint8Array(0)));
  return concat(parts);
}

/** Frame delays for APNG: exact fractions of a second. */
export function apngDelays(count: number, fps: number): [number, number][] {
  const f = Math.round(fps);
  return Array.from({ length: count }, () => (f > 0 && f < 65536 ? [1, f] : [Math.round(1000 / fps), 1000]) as [number, number]);
}
