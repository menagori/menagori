// Outline text: a text layer's letters as filled shapes (curves) in the text's own font. Core has
// no fonts, so the letters are drawn on a canvas (browser only: rasterText), traced along their
// edges (marching squares, the same as Shape Pouch's skin) and fitted with curves (the pencil's
// curve fit). Holes (inside O, A, B…) run against their letter, so they stay open with the
// default nonzero fill. See docs/editor-ui.md (Outline text).

import { pouchLoops, loopArea } from './pouch';
import type { PouchField } from './pouch';
import { fitCurves } from './curveFit';
import { pointsToD } from './pathPoints';
import type { LettersAlong } from './textPath';
import type { PathPoint, SceneNode, Vec } from './types';

/**
 * Letters drawn into a picture: `alpha` (0…255) per pixel, row by row. Pixel (i, j) covers the
 * art from (x0 + i / scale, y0 + j / scale), `scale` pixels per art unit.
 */
export interface TextRaster { alpha: ArrayLike<number>; w: number; h: number; x0: number; y0: number; scale: number }

/** The outline loops of a raster, in art units, as editable curves (closed, first point not repeated). */
export function traceRaster(r: TextRaster, tolPx = 0.6): PathPoint[][] {
  const { alpha, w, h } = r;
  const field: PouchField = {
    // Grid points fall on pixel centres (step 1, from -1): ≤ 0 inside a letter.
    at: (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0.5 : 0.5 - alpha[y * w + x] / 255),
    box: { x0: 0, y0: 0, x1: w - 1, y1: h - 1 },
    anchor: { x: 0, y: 0 },
    held: new Map(),
  };
  const toArt = (p: Vec): Vec => ({ x: round(r.x0 + (p.x + 0.5) / r.scale), y: round(r.y0 + (p.y + 0.5) / r.scale) });
  const out: PathPoint[][] = [];
  for (const loop of pouchLoops(field, true, 1)) {
    // Specks from anti-aliasing are not letters.
    if (Math.abs(loopArea(loop)) < 2) continue;
    // Small round loops (the dot of an i) can fit with two curved points: try finer first.
    let pts = fitCurves(loop, tolPx, { closed: true, unit: 1 });
    if (pts.length < 3) pts = fitCurves(loop, tolPx / 4, { closed: true, unit: 1 });
    if (pts.length < 2 || (pts.length === 2 && !pts.some((p) => p.in || p.out))) continue;
    out.push(pts.map((p) => ({ ...toArt(p), ...(p.in ? { in: toArt(p.in) } : {}), ...(p.out ? { out: toArt(p.out) } : {}) })));
  }
  return out;
}

const round = (x: number) => Math.round(x * 100) / 100;

/** The geometry of a path layer made of these loops: one loop keeps editable points, several become one compound outline. */
export function outlineGeom(loops: PathPoint[][]): SceneNode['geom'] | null {
  if (!loops.length) return null;
  if (loops.length === 1) return { points: loops[0], closed: true };
  return { d: loops.map((l) => pointsToD(l, true)).join(' ') };
}

/** Pixels per em the letters are traced at, and the most pixels one tracing may use. */
const EM_PX = 200, MAX_PIXELS = 16e6;

/**
 * Draws a text layer's letters (all of them, whatever Reveal is) on a canvas, in the text's own
 * coordinates. Browser only: null without a canvas. `along`: the letters' places on a path.
 */
export function rasterText(node: SceneNode, along: LettersAlong | null): TextRaster | null {
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') return null;
  const g = node.geom;
  const text = g.text ?? '';
  if (!text.trim()) return null;
  const size = g.fontSize ?? 16;
  const font = `${g.fontWeight ?? 400} ${size}px ${g.fontFamily ?? 'sans-serif'}`;
  const make = (w: number, h: number) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));
  const probe = make(8, 8).getContext('2d') as CanvasRenderingContext2D | null;
  if (!probe) return null;
  const setFont = (ctx: CanvasRenderingContext2D, spacing: number) => {
    ctx.font = font;
    (ctx as unknown as { letterSpacing: string }).letterSpacing = `${spacing}px`;
    ctx.textBaseline = 'alphabetic';
  };
  const chars = Array.from(text);
  // The box round the letters, in the text's coordinates (with room for overhanging letters).
  let x0: number, y0: number, x1: number, y1: number;
  const pad = size * 0.5;
  if (along) {
    const xs = along.x.filter(Number.isFinite), ys = along.y.filter(Number.isFinite);
    if (!xs.length) return null;
    x0 = Math.min(...xs) - size * 1.5; x1 = Math.max(...xs) + size * 1.5;
    y0 = Math.min(...ys) - size * 1.5; y1 = Math.max(...ys) + size * 1.5;
  } else {
    setFont(probe, g.letterSpacing ?? 0);
    const m = probe.measureText(text);
    const x = g.x ?? 0, y = g.y ?? 0;
    const left = g.textAnchor === 'middle' ? x - m.width / 2 : g.textAnchor === 'end' ? x - m.width : x;
    x0 = left - pad; x1 = left + m.width + pad;
    y0 = y - Math.max(m.actualBoundingBoxAscent || 0, size) - pad; y1 = y + Math.max(m.actualBoundingBoxDescent || 0, size * 0.3) + pad;
  }
  const bw = x1 - x0, bh = y1 - y0;
  const scale = Math.min(EM_PX / size, Math.sqrt(MAX_PIXELS / Math.max(1, bw * bh)));
  const w = Math.max(1, Math.ceil(bw * scale)), h = Math.max(1, Math.ceil(bh * scale));
  const ctx = make(w, h).getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as CanvasRenderingContext2D | null;
  if (!ctx) return null;
  ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
  ctx.fillStyle = '#000';
  if (along) {
    // Each letter at its own place, turned with the path (spacing is in the places).
    setFont(ctx, 0);
    ctx.textAlign = 'left';
    chars.forEach((ch, i) => {
      if (along.x[i] === undefined) return;
      ctx.save();
      ctx.translate(along.x[i], along.y[i]);
      ctx.rotate((along.rotate[i] * Math.PI) / 180);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
  } else {
    setFont(ctx, g.letterSpacing ?? 0);
    ctx.textAlign = g.textAnchor === 'middle' ? 'center' : g.textAnchor === 'end' ? 'right' : 'left';
    ctx.fillText(text, g.x ?? 0, g.y ?? 0);
  }
  const data = ctx.getImageData(0, 0, w, h).data;
  const alpha = new Uint8ClampedArray(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  return { alpha, w, h, x0, y0, scale };
}
