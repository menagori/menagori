// Animated WebP from single WebP images (as the browser's canvas makes them).
// RIFF "WEBP" with VP8X (animation flag), ANIM (loop count) and one ANMF chunk per frame.

import { ByteWriter, concat } from './binary';

interface Chunk { fourcc: string; data: Uint8Array }

function readRiffChunks(webp: Uint8Array): Chunk[] {
  const dv = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const tag = (o: number) => String.fromCharCode(webp[o], webp[o + 1], webp[o + 2], webp[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') throw new Error('Not a WebP image.');
  const out: Chunk[] = [];
  let o = 12;
  while (o + 8 <= webp.length) {
    const size = dv.getUint32(o + 4, true);
    out.push({ fourcc: tag(o), data: webp.subarray(o + 8, o + 8 + size) });
    o += 8 + size + (size & 1);
  }
  return out;
}

function chunk(fourcc: string, data: Uint8Array): Uint8Array {
  const w = new ByteWriter().ascii(fourcc).u32le(data.length).bytes(data);
  if (data.length & 1) w.u8(0);
  return w.toBytes();
}

const u24 = (w: ByteWriter, v: number) => w.u8(v & 0xff).u8((v >>> 8) & 0xff).u8((v >>> 16) & 0xff);

/** Frame durations in whole milliseconds that add up correctly over time (no drift). */
export function webpDurations(count: number, fps: number): number[] {
  const out: number[] = [];
  let prev = 0;
  for (let i = 1; i <= count; i++) {
    const t = Math.round((i * 1000) / fps);
    out.push(Math.max(1, t - prev));
    prev = t;
  }
  return out;
}

/** Builds an animated WebP of size w × h. `loops` 0 = forever. */
export function encodeAnimatedWebp(frames: Uint8Array[], w: number, h: number, durations: number[], loops = 0): Uint8Array {
  if (!frames.length) throw new Error('No frames.');
  let alpha = false;
  const anmf = frames.map((f, i) => {
    // Keep the image chunks (ALPH + VP8, or VP8L); drop the per-image VP8X header.
    const body = readRiffChunks(f).filter((c) => c.fourcc === 'ALPH' || c.fourcc === 'VP8 ' || c.fourcc === 'VP8L');
    if (body.some((c) => c.fourcc === 'ALPH' || c.fourcc === 'VP8L')) alpha = true;
    const head = new ByteWriter();
    u24(head, 0); u24(head, 0); // x / 2, y / 2
    u24(head, w - 1); u24(head, h - 1);
    u24(head, durations[i] ?? durations[durations.length - 1]);
    head.u8(0b10); // do not blend with the previous frame; no disposal
    return chunk('ANMF', concat([head.toBytes(), ...body.map((c) => chunk(c.fourcc, c.data))]));
  });
  const vp8x = new ByteWriter().u8((alpha ? 0x10 : 0) | 0x02).u8(0).u8(0).u8(0);
  u24(vp8x, w - 1); u24(vp8x, h - 1);
  const anim = new ByteWriter().u32le(0x00000000).u16le(loops); // background: transparent
  const body = concat([new ByteWriter().ascii('WEBP').toBytes(), chunk('VP8X', vp8x.toBytes()), chunk('ANIM', anim.toBytes()), ...anmf]);
  return concat([new ByteWriter().ascii('RIFF').u32le(body.length).toBytes(), body]);
}
