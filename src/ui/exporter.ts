// Exporting in the browser: draws frames from the SVG of each moment and encodes them.

import { encodeGif, gifDelays } from '../core/gif';
import type { VideoSample } from '../core/mp4';
import { muxMp4 } from '../core/mp4';
import { animatedSvg, clipsSvg, staticSvg } from '../core/svgExport';
import { clipFileName, clipLoops, clipProject } from '../core/clips';
import type { ExportFormat } from '../core/svgExport';
import type { AnimClip, Project } from '../core/types';
import { muxWebm } from '../core/webm';
import { makeZip } from '../core/zip';
import { apngDelays, encodeApng } from '../core/apng';
import { encodeAnimatedWebp, webpDurations } from '../core/webpAnim';
import { MAX_SHEET_AREA, MAX_SHEET_SIDE, sheetJson, sheetLayout } from '../core/spriteSheet';

export interface ExportOptions {
  format: ExportFormat;
  /** Output size: multiplier of the artboard (custom widths become a scale too). */
  scale: number;
  /** Animated WebP quality, 0..1 (1 = lossless). */
  quality?: number;
  /** Sprite sheet columns (0 = automatic). */
  columns?: number;
  loop: boolean;
  transparent: boolean;
  /** Time of the frame for single PNG export. */
  time: number;
  /** Animated SVG: decimals in path data ('auto' from the artboard size, or 'high'). */
  precision?: 'auto' | 'high';
}

export interface ExportProgress {
  (done: number, total: number, label: string): void;
}

export class ExportCancelled extends Error {
  constructor() { super('Export cancelled'); }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Draws one moment of the animation onto a canvas. */
export async function drawFrame(ctx: CanvasRenderingContext2D, project: Project, t: number, w: number, h: number, transparent: boolean): Promise<void> {
  const svg = staticSvg(project, t, { transparent });
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'sync';
    img.src = url;
    await img.decode();
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function makeCanvas(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return { canvas, ctx };
}

const toBlob = (canvas: HTMLCanvasElement, type = 'image/png', quality?: number) =>
  new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not create the image.'))), type, quality));
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

/** Runs an export and returns the file. `cancelled()` is checked between frames. */
export async function runExport(project: Project, o: ExportOptions, progress: ExportProgress, cancelled: () => boolean): Promise<{ blob: Blob; filename: string }> {
  const base = (project.name || 'animation').replace(/[^\w.-]+/g, '-');
  const frames = Math.max(1, Math.round(project.duration * project.fps));
  const W = Math.round(project.width * o.scale);
  const H = Math.round(project.height * o.scale);
  const check = () => { if (cancelled()) throw new ExportCancelled(); };

  switch (o.format) {
    case 'svg': {
      const text = animatedSvg(project, { loop: o.loop, transparent: o.transparent, scale: o.scale, precision: o.precision });
      return { blob: new Blob([text], { type: 'image/svg+xml' }), filename: `${base}.svg` };
    }
    case 'png': {
      const { canvas, ctx } = makeCanvas(W, H);
      await drawFrame(ctx, project, o.time, W, H, o.transparent);
      return { blob: await toBlob(canvas), filename: `${base}-${o.time.toFixed(2)}s.png` };
    }
    case 'png-seq': {
      const { canvas, ctx } = makeCanvas(W, H);
      const files: { name: string; data: Uint8Array }[] = [];
      const digits = String(frames).length;
      for (let i = 0; i < frames; i++) {
        check();
        await drawFrame(ctx, project, i / project.fps, W, H, o.transparent);
        const png = new Uint8Array(await (await toBlob(canvas)).arrayBuffer());
        files.push({ name: `${base}/${base}_${String(i).padStart(digits, '0')}.png`, data: png });
        progress(i + 1, frames, 'Drawing frames');
      }
      return { blob: new Blob([makeZip(files) as BlobPart], { type: 'application/zip' }), filename: `${base}-frames.zip` };
    }
    case 'gif': {
      const { ctx } = makeCanvas(W, H);
      const rgba: Uint8ClampedArray[] = [];
      for (let i = 0; i < frames; i++) {
        check();
        await drawFrame(ctx, project, i / project.fps, W, H, false);
        rgba.push(ctx.getImageData(0, 0, W, H).data);
        progress(i + 1, frames + 1, 'Drawing frames');
      }
      progress(frames, frames + 1, 'Compressing GIF');
      await tick();
      const gif = encodeGif(W, H, rgba, gifDelays(frames, project.fps), o.loop);
      return { blob: new Blob([gif as BlobPart], { type: 'image/gif' }), filename: `${base}.gif` };
    }
    case 'apng': {
      const { canvas, ctx } = makeCanvas(W, H);
      const pngs: Uint8Array[] = [];
      for (let i = 0; i < frames; i++) {
        check();
        await drawFrame(ctx, project, i / project.fps, W, H, o.transparent);
        pngs.push(await bytesOf(await toBlob(canvas)));
        progress(i + 1, frames + 1, 'Drawing frames');
      }
      progress(frames, frames + 1, 'Writing APNG');
      const apng = encodeApng(pngs, apngDelays(frames, project.fps), o.loop ? 0 : 1);
      return { blob: new Blob([apng as BlobPart], { type: 'image/apng' }), filename: `${base}.png` };
    }
    case 'webp': {
      const { canvas, ctx } = makeCanvas(W, H);
      const probe = await toBlob(canvas, 'image/webp', 0.9).catch(() => null);
      if (!probe || probe.type !== 'image/webp') throw new Error('This browser cannot make WebP images. Use Chrome or Edge, or export APNG or GIF.');
      const webps: Uint8Array[] = [];
      for (let i = 0; i < frames; i++) {
        check();
        await drawFrame(ctx, project, i / project.fps, W, H, o.transparent);
        webps.push(await bytesOf(await toBlob(canvas, 'image/webp', o.quality ?? 0.9)));
        progress(i + 1, frames + 1, 'Drawing frames');
      }
      progress(frames, frames + 1, 'Writing WebP');
      const webp = encodeAnimatedWebp(webps, W, H, webpDurations(frames, project.fps), o.loop ? 0 : 1);
      return { blob: new Blob([webp as BlobPart], { type: 'image/webp' }), filename: `${base}.webp` };
    }
    case 'sprite': {
      const layout = sheetLayout(frames, W, H, o.columns ?? 0);
      if (layout.width > MAX_SHEET_SIDE || layout.height > MAX_SHEET_SIDE || layout.width * layout.height > MAX_SHEET_AREA) {
        throw new Error(`The sheet would be ${layout.width} × ${layout.height} pixels, too big for the browser. Pick a smaller size or fewer frames per second.`);
      }
      const frame = makeCanvas(W, H);
      const sheet = makeCanvas(layout.width, layout.height);
      for (let i = 0; i < frames; i++) {
        check();
        await drawFrame(frame.ctx, project, i / project.fps, W, H, o.transparent);
        sheet.ctx.drawImage(frame.canvas, (i % layout.columns) * W, Math.floor(i / layout.columns) * H);
        progress(i + 1, frames + 1, 'Drawing frames');
      }
      progress(frames, frames + 1, 'Writing sheet');
      const png = await bytesOf(await toBlob(sheet.canvas));
      const json = new TextEncoder().encode(sheetJson(base, frames, W, H, project.fps, layout, o.loop));
      const zip = makeZip([{ name: `${base}.png`, data: png }, { name: `${base}.json`, data: json }]);
      return { blob: new Blob([zip as BlobPart], { type: 'application/zip' }), filename: `${base}-sprites.zip` };
    }
    case 'mp4':
    case 'webm':
      return encodeVideo(project, o.format, o.scale, frames, progress, check, base, o.format === 'webm' && o.transparent);
  }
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

async function encodeVideo(project: Project, format: 'mp4' | 'webm', scale: number, frames: number, progress: ExportProgress, check: () => void, base: string, alpha = false) {
  if (typeof VideoEncoder === 'undefined') throw new Error('This browser cannot encode video. Use Chrome or Edge, or export a PNG sequence.');
  const w = even(project.width * scale);
  const h = even(project.height * scale);
  const fps = project.fps;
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

  const { canvas, ctx } = makeCanvas(w, h);
  try {
    for (let i = 0; i < frames; i++) {
      check();
      if (st.failure) throw st.failure;
      await drawFrame(ctx, project, i / fps, w, h, alpha);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      const key = i % (fps * 2) === 0;
      encoder.encode(frame, { keyFrame: key });
      frame.close();
      if (alphaEncoder && yuv) {
        const px = ctx.getImageData(0, 0, w, h).data;
        for (let p = 0, j = 3; p < w * h; p++, j += 4) yuv[p] = px[j];
        const af = new VideoFrame(yuv, { format: 'I420', codedWidth: w, codedHeight: h, timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        alphaEncoder.encode(af, { keyFrame: key });
        af.close();
      }
      while (encoder.encodeQueueSize > 6 || (alphaEncoder?.encodeQueueSize ?? 0) > 6) await new Promise((r) => setTimeout(r, 2));
      progress(i + 1, frames + 1, 'Encoding video');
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
  progress(frames, frames + 1, 'Writing file');
  if (format === 'mp4') {
    const description = st.description;
    if (!description) throw new Error('The video encoder did not provide its settings; try WebM instead.');
    return { blob: new Blob([muxMp4({ width: w, height: h, fps, avcC: description, samples }) as BlobPart], { type: 'video/mp4' }), filename: `${base}.mp4` };
  }
  return { blob: new Blob([muxWebm({ width: w, height: h, fps, samples }) as BlobPart], { type: 'video/webm' }), filename: `${base}.webm` };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Exports named clips: every clip as a file of its own (zipped, with a clips.json listing them),
 * or (animated SVG) all of them in one file that switches between them.
 */
export async function runClipsExport(project: Project, clips: AnimClip[], mode: 'each' | 'one-svg', o: ExportOptions, progress: ExportProgress, cancelled: () => boolean): Promise<{ blob: Blob; filename: string }> {
  const base = (project.name || 'animation').replace(/[^\w.-]+/g, '-');
  if (mode === 'one-svg') {
    const text = clipsSvg(project, clips.map((c) => ({ name: c.name, project: clipProject(project, c), loop: clipLoops(c) })), { transparent: o.transparent, scale: o.scale, precision: o.precision });
    return { blob: new Blob([text], { type: 'image/svg+xml' }), filename: `${base}-clips.svg` };
  }
  const files: { name: string; data: Uint8Array }[] = [];
  const list: { name: string; file: string; from: number; to: number; duration: number; loop: boolean }[] = [];
  const used = new Set<string>();
  for (let i = 0; i < clips.length; i++) {
    if (cancelled()) throw new ExportCancelled();
    const c = clips[i];
    const p = clipProject(project, c);
    const { blob, filename } = await runExport(p, { ...o, loop: clipLoops(c) }, (d, t, label) => progress(i * 1000 + Math.round((d / Math.max(1, t)) * 1000), clips.length * 1000, `${c.name}: ${label}`), cancelled);
    const ext = filename.slice(filename.lastIndexOf('.'));
    let name = clipFileName(c.name);
    while (used.has(name)) name += '-2';
    used.add(name);
    files.push({ name: `${base}/${name}${ext}`, data: new Uint8Array(await blob.arrayBuffer()) });
    list.push({ name: c.name, file: `${name}${ext}`, from: c.from, to: c.to, duration: Number((c.to - c.from).toFixed(6)), loop: clipLoops(c) });
  }
  files.push({ name: `${base}/clips.json`, data: new TextEncoder().encode(JSON.stringify({ clips: list }, null, 2)) });
  return { blob: new Blob([makeZip(files) as BlobPart], { type: 'application/zip' }), filename: `${base}-clips.zip` };
}
