// Minimal MP4 writer for one H.264 video track (from the browser's VideoEncoder) and, when
// given, one audio track (AAC or Opus, from the AudioEncoder).
// The index (moov) is written before the data, so videos start playing right away.

import { ByteWriter, concat } from './binary';

export interface VideoSample {
  /** WebM only: the alpha (transparency) stream for this frame, from the encoder. */
  alpha?: Uint8Array;
  data: Uint8Array;
  keyFrame: boolean;
}

/** Encoded audio: packets with their durations (in samples at sampleRate). */
export interface AudioTrack {
  codec: 'aac' | 'opus';
  sampleRate: number;
  channels: number;
  /** From the encoder: AAC's AudioSpecificConfig, or Opus's OpusHead. */
  description?: Uint8Array;
  packets: { data: Uint8Array; duration: number }[];
}

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** AAC-LC AudioSpecificConfig (when the encoder gave none). */
export function aacConfig(rate: number, channels: number): Uint8Array {
  const fi = Math.max(0, AAC_RATES.indexOf(rate));
  return Uint8Array.from([(2 << 3) | (fi >> 1), ((fi & 1) << 7) | (channels << 3)]);
}

/** Opus's start-up samples to drop, from an OpusHead (312 when unknown, the usual value). */
export function opusPreSkip(head?: Uint8Array): number {
  if (head && head.length >= 12 && String.fromCharCode(...head.subarray(0, 8)) === 'OpusHead') return head[10] | (head[11] << 8);
  return 312;
}

/** An OpusHead (WebM needs one; built when the encoder gave none). */
export function opusHead(channels: number, rate: number, preSkip = 312): Uint8Array {
  const b = new Uint8Array(19);
  b.set([...'OpusHead'].map((c) => c.charCodeAt(0)));
  b[8] = 1; b[9] = channels; b[10] = preSkip & 0xff; b[11] = preSkip >> 8;
  new DataView(b.buffer).setUint32(12, rate, true);
  return b;
}

/** MPEG-4 descriptor: tag, size, body. */
function desc(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const body = concat(parts);
  return concat([Uint8Array.from([tag, 0x80, 0x80, 0x80, body.length & 0x7f]), body]);
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const body = concat(parts);
  return new ByteWriter().u32be(body.length + 8).ascii(type).bytes(body).toBytes();
}

function fullBox(type: string, version: number, flags: number, ...parts: Uint8Array[]): Uint8Array {
  const head = new ByteWriter().u8(version).u8((flags >> 16) & 0xff).u8((flags >> 8) & 0xff).u8(flags & 0xff).toBytes();
  return box(type, head, ...parts);
}

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];
const matrix = () => { const w = new ByteWriter(); MATRIX.forEach((v) => w.u32be(v)); return w.toBytes(); };

/**
 * Builds an .mp4 file.
 * avcC = the decoder configuration from VideoEncoder (metadata.decoderConfig.description).
 */
export function muxMp4(opts: { width: number; height: number; fps: number; avcC: Uint8Array; samples: VideoSample[]; audio?: AudioTrack }): Uint8Array {
  const { width, height, fps, avcC, samples, audio } = opts;
  const audioOn = !!audio && audio.packets.length > 0;
  const timescale = 90000;
  const delta = Math.round(timescale / fps);
  const duration = delta * samples.length;
  const movieTimescale = 1000;
  const audioSamples = audioOn ? audio!.packets.reduce((a, p) => a + p.duration, 0) : 0;
  const movieDuration = Math.round(Math.max(samples.length / fps, audioOn ? audioSamples / audio!.sampleRate : 0) * 1000);
  const videoBytes = samples.reduce((s, x) => s + x.data.length, 0);

  const build = (mdatOffset: number) => {
    const mvhd = fullBox('mvhd', 0, 0, new ByteWriter()
      .u32be(0).u32be(0).u32be(movieTimescale).u32be(movieDuration)
      .u32be(0x00010000).u16be(0x0100).zeros(10).bytes(matrix()).zeros(24).u32be(audioOn ? 3 : 2).toBytes());
    const tkhd = fullBox('tkhd', 0, 3, new ByteWriter()
      .u32be(0).u32be(0).u32be(1).u32be(0).u32be(movieDuration)
      .zeros(8).u16be(0).u16be(0).u16be(0).u16be(0).bytes(matrix())
      .u32be(width << 16).u32be(height << 16).toBytes());
    const mdhd = fullBox('mdhd', 0, 0, new ByteWriter().u32be(0).u32be(0).u32be(timescale).u32be(duration).u16be(0x55c4).u16be(0).toBytes());
    const hdlr = fullBox('hdlr', 0, 0, new ByteWriter().u32be(0).ascii('vide').zeros(12).ascii('menagori video').u8(0).toBytes());
    const vmhd = fullBox('vmhd', 0, 1, new ByteWriter().zeros(8).toBytes());
    const dref = fullBox('dref', 0, 0, new ByteWriter().u32be(1).toBytes(), fullBox('url ', 0, 1));
    const dinf = box('dinf', dref);
    const avc1 = box('avc1', new ByteWriter()
      .zeros(6).u16be(1) // reserved, data reference index
      .zeros(16).u16be(width).u16be(height)
      .u32be(0x00480000).u32be(0x00480000).u32be(0).u16be(1)
      .zeros(32).u16be(0x0018).u16be(0xffff).toBytes(), box('avcC', avcC));
    const stsd = fullBox('stsd', 0, 0, new ByteWriter().u32be(1).toBytes(), avc1);
    const stts = fullBox('stts', 0, 0, new ByteWriter().u32be(1).u32be(samples.length).u32be(delta).toBytes());
    const keys = samples.map((s, i) => (s.keyFrame ? i + 1 : 0)).filter(Boolean);
    const stssW = new ByteWriter().u32be(keys.length); keys.forEach((k) => stssW.u32be(k));
    const stss = fullBox('stss', 0, 0, stssW.toBytes());
    const stsc = fullBox('stsc', 0, 0, new ByteWriter().u32be(1).u32be(1).u32be(samples.length).u32be(1).toBytes());
    const stszW = new ByteWriter().u32be(0).u32be(samples.length); samples.forEach((s) => stszW.u32be(s.data.length));
    const stsz = fullBox('stsz', 0, 0, stszW.toBytes());
    const stco = fullBox('stco', 0, 0, new ByteWriter().u32be(1).u32be(mdatOffset).toBytes());
    const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, mdia);
    return box('moov', mvhd, trak, ...(audioOn ? [audioTrak(audio!, mdatOffset + videoBytes, movieDuration)] : []));
  };

  const ftyp = box('ftyp', new ByteWriter().ascii('isom').u32be(512).ascii('isom').ascii('iso2').ascii('avc1').ascii('mp41').toBytes());
  const sizeOfMoov = build(0).length;
  const audioBytes = audioOn ? audio!.packets.reduce((s, x) => s + x.data.length, 0) : 0;
  const mdatHeader = new ByteWriter().u32be(videoBytes + audioBytes + 8).ascii('mdat').toBytes();
  const moov = build(ftyp.length + sizeOfMoov + mdatHeader.length);
  // The video's data, then the audio's (each one chunk).
  return concat([ftyp, moov, mdatHeader, ...samples.map((s) => s.data), ...(audioOn ? audio!.packets.map((p) => p.data) : [])]);
}

/** The audio track (id 2): AAC in an esds, or Opus in a dOps. */
function audioTrak(a: AudioTrack, offset: number, movieDuration: number): Uint8Array {
  const total = a.packets.reduce((s, p) => s + p.duration, 0);
  const tkhd = fullBox('tkhd', 0, 3, new ByteWriter()
    .u32be(0).u32be(0).u32be(2).u32be(0).u32be(movieDuration)
    .zeros(8).u16be(0).u16be(1).u16be(0x0100).u16be(0).bytes(matrix())
    .u32be(0).u32be(0).toBytes());
  const mdhd = fullBox('mdhd', 0, 0, new ByteWriter().u32be(0).u32be(0).u32be(a.sampleRate).u32be(total).u16be(0x55c4).u16be(0).toBytes());
  const hdlr = fullBox('hdlr', 0, 0, new ByteWriter().u32be(0).ascii('soun').zeros(12).ascii('menagori sound').u8(0).toBytes());
  const smhd = fullBox('smhd', 0, 0, new ByteWriter().u16be(0).u16be(0).toBytes());
  const dinf = box('dinf', fullBox('dref', 0, 0, new ByteWriter().u32be(1).toBytes(), fullBox('url ', 0, 1)));
  const entryHead = new ByteWriter().zeros(6).u16be(1).zeros(8).u16be(a.channels).u16be(16).u16be(0).u16be(0).u32be((a.sampleRate & 0xffff) * 65536).toBytes();
  let entry: Uint8Array;
  if (a.codec === 'aac') {
    const asc = a.description?.length ? a.description : aacConfig(a.sampleRate, a.channels);
    const es = desc(0x03, new ByteWriter().u16be(0).u8(0).toBytes(),
      desc(0x04, new ByteWriter().u8(0x40).u8(0x15).u8(0).u16be(0).u32be(0).u32be(0).toBytes(), desc(0x05, asc)),
      desc(0x06, Uint8Array.from([0x02])));
    entry = box('mp4a', entryHead, fullBox('esds', 0, 0, es));
  } else {
    const dOps = box('dOps', new ByteWriter().u8(0).u8(a.channels).u16be(opusPreSkip(a.description)).u32be(a.sampleRate).u16be(0).u8(0).toBytes());
    entry = box('Opus', entryHead, dOps);
  }
  const stsd = fullBox('stsd', 0, 0, new ByteWriter().u32be(1).toBytes(), entry);
  // Durations as runs of equal values.
  const runs: [number, number][] = [];
  for (const p of a.packets) { const last = runs[runs.length - 1]; if (last && last[1] === p.duration) last[0]++; else runs.push([1, p.duration]); }
  const sttsW = new ByteWriter().u32be(runs.length); runs.forEach(([n, d]) => sttsW.u32be(n).u32be(d));
  const stts = fullBox('stts', 0, 0, sttsW.toBytes());
  const stsc = fullBox('stsc', 0, 0, new ByteWriter().u32be(1).u32be(1).u32be(a.packets.length).u32be(1).toBytes());
  const stszW = new ByteWriter().u32be(0).u32be(a.packets.length); a.packets.forEach((p) => stszW.u32be(p.data.length));
  const stsz = fullBox('stsz', 0, 0, stszW.toBytes());
  const stco = fullBox('stco', 0, 0, new ByteWriter().u32be(1).u32be(offset).toBytes());
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
  return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', smhd, dinf, stbl)));
}
