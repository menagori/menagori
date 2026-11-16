// Minimal WebM writer for one VP9 video track (from the browser's VideoEncoder).

import { ByteWriter, concat } from './binary';
import type { VideoSample } from './mp4';

/** EBML variable-length size. */
function vsize(n: number): Uint8Array {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out = new Uint8Array(len);
      let v = n;
      for (let i = len - 1; i >= 0; i--) { out[i] = v & 0xff; v = Math.floor(v / 256); }
      out[0] |= 1 << (8 - len);
      return out;
    }
  }
  throw new Error('Element too large');
}

function idBytes(id: number): Uint8Array {
  const bytes: number[] = [];
  let v = id;
  while (v > 0) { bytes.unshift(v & 0xff); v = Math.floor(v / 256); }
  return Uint8Array.from(bytes);
}

function el(id: number, ...body: Uint8Array[]): Uint8Array {
  const b = concat(body);
  return concat([idBytes(id), vsize(b.length), b]);
}

function uint(id: number, v: number): Uint8Array {
  const bytes: number[] = [];
  let x = v;
  do { bytes.unshift(x & 0xff); x = Math.floor(x / 256); } while (x > 0);
  return el(id, Uint8Array.from(bytes));
}

function str(id: number, s: string): Uint8Array {
  return el(id, new TextEncoder().encode(s));
}

function float64(id: number, v: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return el(id, b);
}

export function muxWebm(opts: { width: number; height: number; fps: number; codec?: string; samples: VideoSample[] }): Uint8Array {
  const { width, height, fps, samples } = opts;
  const frameMs = 1000 / fps;
  const hasAlpha = samples.some((x) => x.alpha?.length);
  const header = el(0x1a45dfa3,
    uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8),
    str(0x4282, 'webm'), uint(0x4287, 2), uint(0x4285, 2));
  const info = el(0x1549a966,
    uint(0x2ad7b1, 1_000_000), // timestamps in milliseconds
    str(0x4d80, 'Keyfox'), str(0x5741, 'Keyfox'),
    float64(0x4489, samples.length * frameMs));
  const tracks = el(0x1654ae6b, el(0xae,
    uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), str(0x86, opts.codec ?? 'V_VP9'),
    uint(0x23e383, Math.round(1e9 / fps)), // default frame duration (ns)
    ...(hasAlpha ? [uint(0x6264, 1)] : []), // MaxBlockAdditionID
    el(0xe0, uint(0xb0, width), uint(0xba, height), ...(hasAlpha ? [uint(0x53c0, 1)] : [])))); // AlphaMode

  // A new cluster at every key frame (and at least every 30 s, the limit of a block's relative time).
  const clusters: Uint8Array[] = [];
  const clusterTimes: number[] = [];
  let current: Uint8Array[] = [];
  let clusterStart = 0;
  const flush = () => { if (current.length) { clusters.push(el(0x1f43b675, uint(0xe7, clusterStart), ...current)); clusterTimes.push(clusterStart); } current = []; };
  samples.forEach((s, i) => {
    const t = Math.round(i * frameMs);
    if (s.keyFrame || t - clusterStart > 30000 || i === 0) { flush(); clusterStart = t; }
    const rel = t - clusterStart;
    if (s.alpha?.length) {
      // Transparency travels next to the picture: BlockGroup → Block + BlockAdditions (id 1).
      const block = new ByteWriter().u8(0x81).u16be(rel & 0xffff).u8(0).bytes(s.data).toBytes();
      current.push(el(0xa0, el(0xa1, block), el(0x75a1, el(0xa6, uint(0xee, 1), el(0xa5, s.alpha))), ...(s.keyFrame ? [] : [el(0xfb, Uint8Array.from([0xff]))])));
      return;
    }
    const block = new ByteWriter().u8(0x81).u16be(rel & 0xffff).u8(s.keyFrame ? 0x80 : 0).bytes(s.data).toBytes();
    current.push(el(0xa3, block));
  });
  flush();
  // Index so players can jump anywhere: a SeekHead at the start points at Info, Tracks and the
  // Cues at the end; the Cues list where each cluster (key frame) starts.
  const fixed = (id: number, v: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v)); return el(id, b); };
  const seekEntry = (target: number, pos: number) => el(0x4dbb, el(0x53ab, idBytes(target)), fixed(0x53ac, pos));
  const seekHeadSize = (body: Uint8Array) => body.length;
  // The SeekHead's size does not depend on the positions (fixed 8-byte numbers).
  const draft = el(0x114d9b74, seekEntry(0x1549a966, 0), seekEntry(0x1654ae6b, 0), seekEntry(0x1c53bb6b, 0));
  const headLen = seekHeadSize(draft);
  let pos = headLen + info.length + tracks.length;
  const cuePoints = clusters.map((c, i) => {
    const cp = el(0xbb, uint(0xb3, clusterTimes[i]), el(0xb7, uint(0xf7, 1), fixed(0xf1, pos)));
    pos += c.length;
    return cp;
  });
  const cues = el(0x1c53bb6b, ...cuePoints);
  const seekHead = el(0x114d9b74,
    seekEntry(0x1549a966, headLen),
    seekEntry(0x1654ae6b, headLen + info.length),
    seekEntry(0x1c53bb6b, pos));
  const segment = el(0x18538067, seekHead, info, tracks, ...clusters, cues);
  return concat([header, segment]);
}
