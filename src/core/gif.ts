// Animated GIF encoder: one shared 256-colour palette built from the frames, LZW compression, looping.

import { ByteWriter } from './binary';

/** Picks up to 256 colours: the most used colours (at 5 bits per channel) across all frames. */
export function buildPalette(frames: Uint8ClampedArray[], sampleStep = 2): Uint8Array {
  const counts = new Uint32Array(32768);
  for (const f of frames) {
    for (let i = 0; i < f.length; i += 4 * sampleStep) {
      counts[((f[i] >> 3) << 10) | ((f[i + 1] >> 3) << 5) | (f[i + 2] >> 3)]++;
    }
  }
  const used: number[] = [];
  for (let c = 0; c < 32768; c++) if (counts[c]) used.push(c);
  used.sort((a, b) => counts[b] - counts[a]);
  const palette = new Uint8Array(256 * 3);
  const top = used.slice(0, 256);
  top.forEach((c, i) => {
    palette[i * 3] = ((c >> 10) & 31) * 255 / 31;
    palette[i * 3 + 1] = ((c >> 5) & 31) * 255 / 31;
    palette[i * 3 + 2] = (c & 31) * 255 / 31;
  });
  return palette;
}

/** Nearest palette index for every 15-bit colour. */
function lookupTable(palette: Uint8Array): Uint8Array {
  const lut = new Uint8Array(32768);
  for (let c = 0; c < 32768; c++) {
    const r = ((c >> 10) & 31) * 255 / 31, g = ((c >> 5) & 31) * 255 / 31, b = (c & 31) * 255 / 31;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < 256; i++) {
      const dr = r - palette[i * 3], dg = g - palette[i * 3 + 1], db = b - palette[i * 3 + 2];
      const d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
      if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
    }
    lut[c] = best;
  }
  return lut;
}

/** GIF LZW compression of colour indexes (min code size 8), split into sub-blocks. */
function lzw(indexes: Uint8Array): Uint8Array {
  const minCode = 8;
  const clear = 1 << minCode;
  const eoi = clear + 1;
  const out: number[] = [];
  let bitBuf = 0, bitLen = 0;
  let codeSize = minCode + 1;
  const emit = (code: number) => {
    bitBuf |= code << bitLen;
    bitLen += codeSize;
    while (bitLen >= 8) { out.push(bitBuf & 0xff); bitBuf >>>= 8; bitLen -= 8; }
  };
  let dict = new Map<number, number>();
  let next = eoi + 1;
  emit(clear);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const k = indexes[i];
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next - 1 === (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map();
      next = eoi + 1;
      codeSize = minCode + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bitLen > 0) out.push(bitBuf & 0xff);
  // Sub-blocks of at most 255 bytes.
  const w = new ByteWriter().u8(minCode);
  for (let i = 0; i < out.length; i += 255) {
    const chunk = out.slice(i, i + 255);
    w.u8(chunk.length).bytes(chunk);
  }
  w.u8(0);
  return w.toBytes();
}

/**
 * Encodes RGBA frames as a looping GIF.
 * delays are in hundredths of a second per frame.
 */
export function encodeGif(width: number, height: number, frames: Uint8ClampedArray[], delays: number[], loop = true): Uint8Array {
  const palette = buildPalette(frames);
  const lut = lookupTable(palette);
  const w = new ByteWriter()
    .ascii('GIF89a').u16le(width).u16le(height)
    .u8(0xf7).u8(0).u8(0) // global colour table, 256 entries
    .bytes(palette);
  if (loop) w.bytes([0x21, 0xff, 0x0b]).ascii('NETSCAPE2.0').bytes([0x03, 0x01, 0x00, 0x00, 0x00]);
  frames.forEach((f, idx) => {
    const indexes = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < f.length; i += 4, p++) indexes[p] = lut[((f[i] >> 3) << 10) | ((f[i + 1] >> 3) << 5) | (f[i + 2] >> 3)];
    w.bytes([0x21, 0xf9, 0x04, 0x04]).u16le(Math.max(2, delays[idx] ?? 4)).u8(0).u8(0); // graphic control: keep frame, delay
    w.u8(0x2c).u16le(0).u16le(0).u16le(width).u16le(height).u8(0);
    w.bytes(lzw(indexes));
  });
  w.u8(0x3b);
  return w.toBytes();
}

/** Frame delays in 1/100 s that add up to the right total even when 100 / fps is not whole. */
export function gifDelays(frameCount: number, fps: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < frameCount; i++) out.push(Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps));
  return out;
}
