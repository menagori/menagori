// The Low-poly tool and reference images: their pixels (loaded once each, at most 1024 px wide),
// to snap points onto edges in the picture and to colour faces with the colour under them.
// Without a visible reference these do nothing.

import type { RefImage, Vec } from '../core/types';
import { averageColor, edgeMap, palette, snapToEdge, toHex } from '../core/lowPolyColor';
import type { Pixels, RGB } from '../core/lowPolyColor';
import type { Mesh, MVec } from '../core/mesh';
import { setMeshRecolor } from '../state/actions';
import { getState } from '../state/store';

interface Loaded { src: string; px: Pixels; edges?: Float32Array }
const cache = new Map<string, Loaded>();
const loading = new Set<string>();
const MAX = 1024;

/** Starts loading the pixels of the visible references (the ones not loaded yet). */
export function prepareReferences(refs: RefImage[] | undefined): void {
  for (const r of refs ?? []) {
    if (!r.visible || !r.src.startsWith('data:') && !r.src.startsWith('blob:') && !r.src.startsWith('http')) continue;
    const have = cache.get(r.id);
    if ((have && have.src === r.src) || loading.has(r.id + r.src)) continue;
    loading.add(r.id + r.src);
    const img = new Image();
    img.onload = () => {
      loading.delete(r.id + r.src);
      const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      if (!g) return;
      g.drawImage(img, 0, 0, w, h);
      try { cache.set(r.id, { src: r.src, px: g.getImageData(0, 0, w, h) }); } catch { /* a picture we may not read */ }
    };
    img.onerror = () => loading.delete(r.id + r.src);
    img.src = r.src;
  }
}

/** The topmost visible, loaded reference under an artboard point. */
function refAt(p: Vec): { r: RefImage; l: Loaded } | null {
  const refs = getState().project.references ?? [];
  for (let i = refs.length - 1; i >= 0; i--) {
    const r = refs[i];
    const l = cache.get(r.id);
    if (!r.visible || !l || l.src !== r.src) continue;
    if (p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height) return { r, l };
  }
  return null;
}
const toImg = (r: RefImage, l: Loaded, p: Vec) => ({ x: ((p.x - r.x) / r.width) * l.px.width, y: ((p.y - r.y) / r.height) * l.px.height });
const fromImg = (r: RefImage, l: Loaded, p: Vec) => ({ x: r.x + (p.x / l.px.width) * r.width, y: r.y + (p.y / l.px.height) * r.height });

/** p pulled onto the strongest edge of the reference image within `radius` (artboard units). */
export function snapToImageEdge(p: Vec, radius: number): Vec {
  const hit = refAt(p);
  if (!hit) return p;
  const { r, l } = hit;
  l.edges ??= edgeMap(l.px);
  const q = snapToEdge(l.edges, l.px.width, l.px.height, toImg(r, l, p), (radius / r.width) * l.px.width);
  const a = fromImg(r, l, q);
  return { x: Math.round(a.x * 10) / 10, y: Math.round(a.y * 10) / 10 };
}

/** Faces the tool coloured get the colour of the reference under them (and the palette, when set). */
function recolor(m: Mesh, insideToArt: (p: MVec) => MVec): Mesh {
  const o = getState().toolOptions;
  if (o.lpFromRef === false || !cache.size) return m;
  const picked: { i: number; c: RGB }[] = [];
  m.faces.forEach((f, i) => {
    if (!f.auto) return;
    const art = f.v.map((k) => insideToArt(m.verts[k]));
    const mid = { x: art.reduce((s, p) => s + p.x, 0) / art.length, y: art.reduce((s, p) => s + p.y, 0) / art.length };
    const hit = refAt(mid);
    if (!hit) return;
    const c = averageColor(hit.l.px, art.map((p) => toImg(hit.r, hit.l, p)));
    if (c) picked.push({ i, c });
  });
  if (!picked.length) return m;
  const cols = (o.lpPalette ?? 0) > 0 ? palette(picked.map((x) => x.c), o.lpPalette!) : picked.map((x) => x.c);
  const faces = m.faces.map((f) => ({ ...f }));
  picked.forEach(({ i }, k) => { faces[i].fill = toHex(cols[k]); });
  return { verts: m.verts, faces };
}

setMeshRecolor(recolor);
