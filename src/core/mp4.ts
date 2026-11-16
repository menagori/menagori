// Minimal MP4 writer for one H.264 video track (from the browser's VideoEncoder).
// The index (moov) is written before the data, so videos start playing right away.

import { ByteWriter, concat } from './binary';

export interface VideoSample {
  /** WebM only: the alpha (transparency) stream for this frame, from the encoder. */
  alpha?: Uint8Array;
  data: Uint8Array;
  keyFrame: boolean;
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
export function muxMp4(opts: { width: number; height: number; fps: number; avcC: Uint8Array; samples: VideoSample[] }): Uint8Array {
  const { width, height, fps, avcC, samples } = opts;
  const timescale = 90000;
  const delta = Math.round(timescale / fps);
  const duration = delta * samples.length;
  const movieTimescale = 1000;
  const movieDuration = Math.round((samples.length / fps) * 1000);

  const build = (mdatOffset: number) => {
    const mvhd = fullBox('mvhd', 0, 0, new ByteWriter()
      .u32be(0).u32be(0).u32be(movieTimescale).u32be(movieDuration)
      .u32be(0x00010000).u16be(0x0100).zeros(10).bytes(matrix()).zeros(24).u32be(2).toBytes());
    const tkhd = fullBox('tkhd', 0, 3, new ByteWriter()
      .u32be(0).u32be(0).u32be(1).u32be(0).u32be(movieDuration)
      .zeros(8).u16be(0).u16be(0).u16be(0).u16be(0).bytes(matrix())
      .u32be(width << 16).u32be(height << 16).toBytes());
    const mdhd = fullBox('mdhd', 0, 0, new ByteWriter().u32be(0).u32be(0).u32be(timescale).u32be(duration).u16be(0x55c4).u16be(0).toBytes());
    const hdlr = fullBox('hdlr', 0, 0, new ByteWriter().u32be(0).ascii('vide').zeros(12).ascii('Keyfox video').u8(0).toBytes());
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
    return box('moov', mvhd, trak);
  };

  const ftyp = box('ftyp', new ByteWriter().ascii('isom').u32be(512).ascii('isom').ascii('iso2').ascii('avc1').ascii('mp41').toBytes());
  const sizeOfMoov = build(0).length;
  const dataSize = samples.reduce((s, x) => s + x.data.length, 0);
  const mdatHeader = new ByteWriter().u32be(dataSize + 8).ascii('mdat').toBytes();
  const moov = build(ftyp.length + sizeOfMoov + mdatHeader.length);
  return concat([ftyp, moov, mdatHeader, ...samples.map((s) => s.data)]);
}
