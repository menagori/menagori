// Exporting in the browser: draws frames from the SVG of each moment and encodes them.

import { isStill } from '../core/projectMode';
import { encodeGif, gifDelays } from '../core/gif';
import { pouchWarmSteps, setPouchQuality } from '../core/drawList';
import { animatedSvg, clipsSvg, staticSvg } from '../core/svgExport';
import { lottieSteps } from '../core/lottie';
import { clipFileName, clipLoops, clipProject } from '../core/clips';
import type { ExportFormat } from '../core/svgExport';
import type { SvgNames } from '../core/svgNames';
import { cleanSvg } from '../core/svgClean';
import { diffFrames, verdictOf } from '../core/visualCheck';
import type { AnimClip, Project } from '../core/types';
import { encodeVideoFrames } from './videoEncode';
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
  /** SVG formats: write the names users gave their layers ('ids'), or none ('off', the default). */
  names?: SvgNames;
  /** Clean file (core/svgClean.ts). Still SVG: transforms worked into the coordinates, nothing unused. Animated SVG: the same for layers that never change. */
  clean?: boolean;
}

export interface ExportProgress {
  (done: number, total: number, label: string): void;
}

export class ExportCancelled extends Error {
  constructor() { super('Export cancelled'); }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Two SVGs of this project draw the same picture (anti-aliased edge noise aside, as the visual check counts it). */
async function sameLook(project: Project, a: string, b: string): Promise<boolean> {
  const s = Math.min(2, 640 / Math.max(project.width, project.height));
  const w = Math.max(1, Math.round(project.width * s)), h = Math.max(1, Math.round(project.height * s));
  const pixels = async (svg: string) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try { const img = new Image(); img.src = url; await img.decode(); ctx.drawImage(img, 0, 0, w, h); } finally { URL.revokeObjectURL(url); }
    return ctx.getImageData(0, 0, w, h).data;
  };
  try {
    const d = diffFrames(await pixels(a), await pixels(b), w, h);
    return verdictOf([{ t: 0, changed: d.changed, ratio: d.ratio }]) !== 'differs';
  } catch {
    return false;
  }
}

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
export async function runExport(project: Project, o: ExportOptions, progress: ExportProgress, cancelled: () => boolean): Promise<{ blob: Blob; filename: string; note?: string }> {
  // Pouch skins at a finer grid for files (put back afterwards).
  setPouchQuality(1.6);
  try { return await runExportInner(project, o, progress, cancelled); } finally { setPouchQuality(1); }
}

/** Animated SVG builds pouch skins for every frame: make them first, a slice at a time, so the app stays responsive. */
export async function warmPouches(projects: Project[], alive: () => boolean = () => true): Promise<void> {
  const steps = projects.flatMap((p) => pouchWarmSteps(p, 1.3));
  let t0 = performance.now();
  for (const step of steps) {
    if (!alive()) return;
    step();
    if (performance.now() - t0 > 24) { await new Promise((r) => setTimeout(r, 0)); t0 = performance.now(); }
  }
}

async function runExportInner(project: Project, o: ExportOptions, progress: ExportProgress, cancelled: () => boolean): Promise<{ blob: Blob; filename: string; note?: string }> {
  const base = (project.name || 'animation').replace(/[^\w.-]+/g, '-');
  const frames = Math.max(1, Math.round(project.duration * project.fps));
  const W = Math.round(project.width * o.scale);
  const H = Math.round(project.height * o.scale);
  const check = () => { if (cancelled()) throw new ExportCancelled(); };

  switch (o.format) {
    case 'svg': {
      await warmPouches([project], () => !cancelled());
      check();
      const text = animatedSvg(project, { loop: o.loop, transparent: o.transparent, scale: o.scale, precision: o.precision, names: o.names, clean: o.clean });
      return { blob: new Blob([text], { type: 'image/svg+xml' }), filename: `${base}.svg` };
    }
    case 'svg-still': {
      await warmPouches([project], () => !cancelled());
      check();
      const svgOpts = { transparent: o.transparent, scale: o.scale, names: o.names };
      let text = staticSvg(project, o.time, svgOpts);
      let note: string | undefined;
      if (o.clean) {
        // Checked, not trusted: the clean file must draw the same picture, else the plain one is saved.
        const clean = cleanSvg(project, o.time, svgOpts).svg;
        if (await sameLook(project, text, clean)) text = clean;
        else note = 'The clean version looked slightly different here, so the file is the plain SVG.';
      }
      return { blob: new Blob([text], { type: 'image/svg+xml' }), filename: isStill(project) ? `${base}.svg` : `${base}-${o.time.toFixed(2)}s.svg`, ...(note ? { note } : {}) };
    }
    case 'lottie': {
      await warmPouches([project], () => !cancelled());
      // Sampling every frame is the slow part: a slice at a time, so the app stays responsive.
      const steps = lottieSteps(project, { transparent: o.transparent, scale: o.scale, precision: o.precision, names: o.names });
      const total = frames + 1;
      let t0 = performance.now();
      for (;;) {
        const r = steps.next();
        if (r.done) return { blob: new Blob([JSON.stringify(r.value.json)], { type: 'application/json' }), filename: `${base}.json` };
        if (performance.now() - t0 > 24) { check(); progress(r.value + 1, total, 'Reading frames'); await tick(); t0 = performance.now(); }
      }
    }
    case 'png': {
      const { canvas, ctx } = makeCanvas(W, H);
      await drawFrame(ctx, project, o.time, W, H, o.transparent);
      return { blob: await toBlob(canvas), filename: isStill(project) ? `${base}.png` : `${base}-${o.time.toFixed(2)}s.png` };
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
    case 'plot': throw new Error('Plotter files are made by the plot wizard.');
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

async function encodeVideo(project: Project, format: 'mp4' | 'webm', scale: number, frames: number, progress: ExportProgress, check: () => void, base: string, alpha = false) {
  const w = even(project.width * scale);
  const h = even(project.height * scale);
  const { canvas, ctx } = makeCanvas(w, h);
  const blob = await encodeVideoFrames({
    format, width: w, height: h, fps: project.fps, frames, progress, check,
    frame: async (i) => { await drawFrame(ctx, project, i / project.fps, w, h, alpha); return canvas; },
    alphaPixels: alpha ? () => ctx.getImageData(0, 0, w, h).data : undefined,
  });
  return { blob, filename: `${base}.${format}` };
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
export async function runClipsExport(project: Project, clips: AnimClip[], mode: 'each' | 'one-svg', o: ExportOptions, progress: ExportProgress, cancelled: () => boolean): Promise<{ blob: Blob; filename: string; note?: string }> {
  const base = (project.name || 'animation').replace(/[^\w.-]+/g, '-');
  if (mode === 'one-svg') {
    await warmPouches(clips.map((c) => clipProject(project, c)), () => !cancelled());
    const text = clipsSvg(project, clips.map((c) => ({ name: c.name, project: clipProject(project, c), loop: clipLoops(c) })), { transparent: o.transparent, scale: o.scale, precision: o.precision, names: o.names, clean: o.clean });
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
