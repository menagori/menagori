// Big groups as pictures (docs/plans/group-images.md). A group with many layers inside, that
// nothing is being done to, is drawn as one bitmap on the editor canvas: moving it, or drawing
// over it, then costs the browser one picture instead of rasterizing every path again. The
// picture is made from the group as the canvas draws it (same renderer), at the zoom it is seen.

import { createContext } from 'react';
import type { SceneNode } from '../core/types';

/** What the canvas tells the groups: pictures on or off, the pixels per unit, and groups that must stay live. */
export interface PictureSettings {
  on: boolean;
  /** Screen pixels per artboard unit (zoom × device pixel ratio). */
  scale: number;
  /** Groups drawn live (entered, holding the selection, or asked for by a tool). */
  live: ReadonlySet<string>;
}
export const PictureCtx = createContext<PictureSettings | null>(null);

/** A group needs this many layers inside before it becomes a picture. */
export const PICTURE_MIN_LAYERS = 50;

const countCache = new WeakMap<SceneNode[], number>();
/** Layers inside (all levels), per children list. */
export function layersInside(kids: SceneNode[]): number {
  let v = countCache.get(kids);
  if (v === undefined) {
    v = 0;
    for (const n of kids) v += 1 + (n.children ? layersInside(n.children) : 0);
    countCache.set(kids, v);
  }
  return v;
}

const plainCache = new WeakMap<SceneNode[], boolean>();
/**
 * Nothing inside that a picture would get wrong: no blend mode (a picture blends with what is
 * under it as one flat image). Text is fine: installed fonts work in a picture, and the app's
 * web font (Inter) is embedded into it (`interFontCss`).
 */
export function plainInside(kids: SceneNode[]): boolean {
  let v = plainCache.get(kids);
  if (v === undefined) {
    v = kids.every((n) => !n.blend && (!n.children || plainInside(n.children)));
    plainCache.set(kids, v);
  }
  return v;
}

const marginCache = new WeakMap<SceneNode[], number>();
/**
 * How far the drawing may reach past the outlines' box (strokes, blur, shadows), in the group's
 * units: the picture is made this much bigger so nothing is cut off at its edges.
 */
export function pictureMargin(kids: SceneNode[]): number {
  let v = marginCache.get(kids);
  if (v === undefined) {
    let m = 0;
    const visit = (list: SceneNode[], k: number) => {
      for (const n of list) {
        const s = k * Math.max(Math.abs(n.base.scale ?? 1), 1) * Math.max(Math.abs(n.base.stretch ?? 1), 1);
        const stroke = (n.base.stroke && n.base.stroke !== 'none' ? n.base.strokeWidth ?? 0 : 0) * 2;
        const blur = (n.base.blur ?? 0) * 3;
        const sh = n.shadow ? Math.abs(n.shadow.x) + Math.abs(n.shadow.y) + n.shadow.blur * 3 : 0;
        m = Math.max(m, (stroke + blur + sh) * s);
        if (n.children) visit(n.children, s);
      }
    };
    visit(kids, 1);
    v = m + 2;
    marginCache.set(kids, v);
  }
  return v;
}

/** A group's drawing, kept so it can be turned into a bitmap at any zoom without drawing it live again. */
export interface PictureEntry {
  /** The group's children as SVG markup (from the live canvas). */
  markup: string;
  /** The outlines' box (what measuring and the selection frame use), in the group's units. */
  box: { x: number; y: number; w: number; h: number };
  /** The box the bitmap covers (with the margin). */
  padded: { x: number; y: number; w: number; h: number };
  /** The bitmap: a blob URL and the scale it was made at (null while it is being made). */
  url: string | null;
  /** The scale the bitmap was made at (lower than asked at very deep zoom), and the scale asked for. */
  scale: number;
  asked: number;
  /** Bumped when a bitmap is being made, so an older one finishing late doesn't win. */
  job: number;
}
/**
 * Pictures by key ('g:' + group id for a group's inside, 'r:…' for a run of layers outside an
 * entered group), valid while their layers are the same objects: moving or turning a group keeps
 * its picture, a change inside makes a new one. Old ones go (their bitmaps freed) past MAX_KEPT.
 */
const kept = new Map<string, PictureEntry & { refs: SceneNode[] }>();
const MAX_KEPT = 150;
export function getPicture(key: string, refs: SceneNode[]): PictureEntry | undefined {
  const e = kept.get(key);
  return e && e.refs.length === refs.length && e.refs.every((r, i) => r === refs[i]) ? e : undefined;
}
export function putPicture(key: string, refs: SceneNode[], entry: PictureEntry): PictureEntry {
  const old = kept.get(key);
  if (old?.url) { const u = old.url; setTimeout(() => URL.revokeObjectURL(u), 2000); }
  kept.delete(key);
  const e = Object.assign(entry, { refs: refs.slice() });
  kept.set(key, e);
  while (kept.size > MAX_KEPT) {
    const [k, v] = kept.entries().next().value as [string, PictureEntry];
    if (v.url) URL.revokeObjectURL(v.url);
    kept.delete(k);
  }
  return e;
}

/** The groups you are in (from the top), while pictures are on: the layers beside them become pictures. */
export const ChainCtx = createContext<ReadonlySet<string> | null>(null);
/** How faded layers outside the entered group are (Canvas.tsx fadeCss uses the same). */
export const OUTSIDE_FADE = 0.22;

/** Bitmaps have at most this many pixels a side and in all. */
const MAX_SIDE = 8192;
const MAX_PIXELS = 24_000_000;
/**
 * A sharp bitmap of these layers fits at this scale. At deeper zoom it would have to be coarser
 * than the screen (blocky edges), so the layers are drawn live there: only a small part of them
 * is on screen then, which is cheap.
 */
export function fitsAt(entry: PictureEntry, scale: number): boolean {
  const w = entry.padded.w * scale, h = entry.padded.h * scale;
  return w <= MAX_SIDE && h <= MAX_SIDE && w * h <= MAX_PIXELS;
}

/** The mask filters the canvas defines once per document (ui/SceneSvg.tsx MaskFilters); a picture needs its own copy. */
const MASK_DEFS = '<defs><filter id="kf-mask-white" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0"/></filter><filter id="kf-mask-black" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/></filter></defs>';

/** The web font the app loads (styles.css): a picture can't load it, so it gets it embedded. */
const INTER_CSS = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
let interFaces: Promise<string | null> | null = null;
/** Inter's @font-face rules with the font files as data URLs (Latin and Latin Extended), fetched once; null offline. */
export function interFontCss(): Promise<string | null> {
  interFaces ??= (async () => {
    try {
      const css = await (await fetch(INTER_CSS)).text();
      const blocks = css.split('@font-face').slice(1).filter((b) => /U\+0000-00FF|U\+0100-02/.test(b));
      const faces = await Promise.all(blocks.map(async (b) => {
        const url = b.match(/url\((https:[^)]+)\)/)?.[1];
        const weight = b.match(/font-weight:\s*(\d+)/)?.[1] ?? '400';
        const range = b.match(/unicode-range:\s*([^;]+);/)?.[1];
        if (!url) return '';
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return `@font-face{font-family:Inter;font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${btoa(bin)}) format('woff2');${range ? `unicode-range:${range};` : ''}}`;
      }));
      const out = faces.filter(Boolean).join('');
      return out || null;
    } catch {
      interFaces = null; // try again next time (offline now)
      return null;
    }
  })();
  return interFaces;
}

/** Turns a group's markup into a PNG blob URL at `scale` pixels per unit (null when it can't: then the layers stay live). */
export async function rasterize(entry: PictureEntry, scale: number): Promise<{ url: string; scale: number } | null> {
  const { padded: p } = entry;
  // Text in the app's web font: embedded, or no picture (it would show in another font).
  let fonts = '';
  if (/font-family="[^"]*Inter/.test(entry.markup)) {
    const css = await interFontCss();
    if (!css) return null;
    fonts = `<defs><style>${css}</style></defs>`;
  }
  let k = scale;
  if (p.w * k > MAX_SIDE) k = MAX_SIDE / p.w;
  if (p.h * k > MAX_SIDE) k = MAX_SIDE / p.h;
  if (p.w * p.h * k * k > MAX_PIXELS) k = Math.sqrt(MAX_PIXELS / (p.w * p.h));
  const W = Math.max(1, Math.ceil(p.w * k)), H = Math.max(1, Math.ceil(p.h * k));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${p.x} ${p.y} ${p.w} ${p.h}">${fonts}${MASK_DEFS}${entry.markup}</svg>`;
  const src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.drawImage(img, 0, 0, W, H);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    return blob ? { url: URL.createObjectURL(blob), scale: k } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(src);
  }
}

// ---------- Groups a gesture needs live (a resize changes the layers inside) ----------

let forced: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
export const subscribeForced = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getForced = () => forced;
/** Draws these groups live (call inside flushSync when the DOM is needed right away); `release` ends it. */
export function forceLive(ids: string[]): () => void {
  forced = new Set([...forced, ...ids]);
  listeners.forEach((l) => l());
  return () => {
    const next = new Set(forced);
    for (const id of ids) next.delete(id);
    forced = next;
    listeners.forEach((l) => l());
  };
}

/** The picture of a layer element, if it is a group drawn as one (its own, not a group's inside it). */
export function pictureOf(el: Element): SVGImageElement | null {
  const img = el.querySelector('image[data-picture-box]') as SVGImageElement | null;
  return img && img.closest('[data-node-id]') === el ? img : null;
}

/** The outlines' box of a picture, in its own units. */
export function pictureBox(img: SVGImageElement): { x: number; y: number; w: number; h: number } {
  const [x, y, w, h] = (img.getAttribute('data-picture-box') ?? '0 0 0 0').split(' ').map(Number);
  return { x, y, w, h };
}
