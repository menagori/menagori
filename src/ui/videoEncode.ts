// Video files from frames, with the browser's own encoder (WebCodecs): H.264 in MP4 or VP9 in
// WebM, muxed by Keyfox's own writers. Shared by Keyfox (animation export) and FoxPack (scenes).

import type { VideoSample } from '../core/mp4';
import { muxMp4 } from '../core/mp4';
import { muxWebm } from '../core/webm';

export interface VideoEncodeOptions {
  format: 'mp4' | 'webm';
  /** Even pixel sizes (encoders need them). */
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** Draws frame i and returns what to encode (a canvas of width × height). */
  frame: (i: number) => Promise<CanvasImageSource>;
  /** WebM only: the RGBA pixels of frame i, for a transparency stream (only called when given). */
  alphaPixels?: (i: number) => Uint8ClampedArray;
  progress: (done: number, total: number, label: string) => void;
  /** Throws to stop (cancelling). */
  check: () => void;
}

async function pickCodec(candidates: string[], w: number, h: number, fps: number, bitrate: number, extra: Partial<VideoEncoderConfig>): Promise<VideoEncoderConfig | null> {
  for (const codec of candidates) {
    const config: VideoEncoderConfig = { codec, width: w, height: h, bitrate, framerate: fps, ...extra };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** Encodes the frames into a video file. */
export async function encodeVideoFrames(o: VideoEncodeOptions): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined') throw new Error('This browser cannot encode video. Use Chrome or Edge, or export a PNG sequence.');
  const { width: w, height: h, fps, frames, format } = o;
  const alpha = format === 'webm' && !!o.alphaPixels;
  const bitrate = Math.max(1_000_000, Math.round(w * h * fps * 0.15));
  const config = format === 'mp4'
    ? await pickCodec(['avc1.640033', 'avc1.4d0033', 'avc1.42003e', 'avc1.42001f'], w, h, fps, bitrate, { avc: { format: 'avc' } })
    : await pickCodec(['vp09.00.40.08', 'vp09.00.31.08', 'vp09.00.10.08'], w, h, fps, bitrate, {});
  if (!config) throw new Error(`This browser cannot make ${format.toUpperCase()} video at ${w} × ${h}. Try a smaller size or the other video format.`);

  const samples: VideoSample[] = [];
  // Held in an object: they are filled in by the encoder's callbacks.
  const st: { description: Uint8Array | null; failure: Error | null } = { description: null, failure: null };
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, keyFrame: chunk.type === 'key' });
      const d = meta?.decoderConfig?.description;
      if (d && !st.description) {
        st.description = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array((d as ArrayBufferView).buffer.slice((d as ArrayBufferView).byteOffset, (d as ArrayBufferView).byteOffset + (d as ArrayBufferView).byteLength));
      }
    },
    error: (e) => { st.failure = e as Error; },
  });
  encoder.configure(config);

  // Transparency (WebM): a second stream of the same codec whose brightness is the alpha
  // channel, stored next to each picture. Browsers' encoders cannot do this themselves.
  const alphaChunks: Uint8Array[] = [];
  const alphaEncoder = alpha
    ? new VideoEncoder({
        output: (chunk) => { const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); alphaChunks.push(d); },
        error: (e) => { st.failure = e as Error; },
      })
    : null;
  alphaEncoder?.configure({ ...config, bitrate: Math.round(bitrate / 2) });
  const yuv = alpha ? new Uint8Array(w * h + 2 * (w / 2) * (h / 2)) : null;
  if (yuv) yuv.fill(128, w * h);

  try {
    for (let i = 0; i < frames; i++) {
      o.check();
      if (st.failure) throw st.failure;
      const source = await o.frame(i);
      const frame = new VideoFrame(source, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      const key = i % (fps * 2) === 0;
      encoder.encode(frame, { keyFrame: key });
      frame.close();
      if (alphaEncoder && yuv && o.alphaPixels) {
        const px = o.alphaPixels(i);
        for (let p = 0, j = 3; p < w * h; p++, j += 4) yuv[p] = px[j];
        const af = new VideoFrame(yuv, { format: 'I420', codedWidth: w, codedHeight: h, timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        alphaEncoder.encode(af, { keyFrame: key });
        af.close();
      }
      while (encoder.encodeQueueSize > 6 || (alphaEncoder?.encodeQueueSize ?? 0) > 6) await new Promise((r) => setTimeout(r, 2));
      o.progress(i + 1, frames + 1, 'Encoding video');
    }
    await encoder.flush();
    await alphaEncoder?.flush();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
    if (alphaEncoder && alphaEncoder.state !== 'closed') alphaEncoder.close();
  }
  if (alpha) {
    if (alphaChunks.length !== samples.length) throw new Error('The transparency could not be encoded. Export a PNG sequence, APNG or WebP instead.');
    samples.forEach((smp, i) => { smp.alpha = alphaChunks[i]; });
  }
  if (st.failure) throw st.failure;
  o.progress(frames, frames + 1, 'Writing file');
  if (format === 'mp4') {
    const description = st.description;
    if (!description) throw new Error('The video encoder did not provide its settings; try WebM instead.');
    return new Blob([muxMp4({ width: w, height: h, fps, avcC: description, samples }) as BlobPart], { type: 'video/mp4' });
  }
  return new Blob([muxWebm({ width: w, height: h, fps, samples }) as BlobPart], { type: 'video/webm' });
}
