// Stencil letters (Cutout text): a line of text laid out with the stencil font in stencilData.ts,
// as closed outlines with Bézier handles, in the text's own coordinates (baseline at y).

import { parsePathD } from '../flatten';
import type { SubPath } from '../flatten';
import type { PathPoint, ShapeValue, Vec } from '../types';
import { STENCIL_GLYPHS, STENCIL_UNITS } from './stencilData';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A subpath of cubics as editable points (straight segments get no handles). */
export function subPathShape(sp: SubPath): ShapeValue {
  const segs = sp.segs.filter((s) => Math.hypot(s.d.x - s.a.x, s.d.y - s.a.y) > 1e-9 || Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) > 1e-9);
  const pts: PathPoint[] = segs.map((s) => ({ x: r2(s.a.x), y: r2(s.a.y) }));
  const n = segs.length;
  segs.forEach((s, i) => {
    const dx = s.d.x - s.a.x, dy = s.d.y - s.a.y, len = Math.hypot(dx, dy) || 1;
    const off = (p: Vec) => Math.abs((p.x - s.a.x) * dy - (p.y - s.a.y) * dx) / len;
    if (off(s.b) < 1e-3 && off(s.c) < 1e-3) return; // straight
    pts[i].out = { x: r2(s.b.x), y: r2(s.b.y) };
    if (sp.closed || i + 1 < n) pts[(i + 1) % n].in = { x: r2(s.c.x), y: r2(s.c.y) };
  });
  return { points: pts, closed: sp.closed };
}

/** The glyph for a character: itself, or its base letter without accents, or none. */
function glyph(ch: string): [number, string] | undefined {
  return STENCIL_GLYPHS[ch] ?? STENCIL_GLYPHS[ch.normalize('NFD')[0]];
}

/** Can the stencil font write this character (or its base letter)? */
export const stencilHas = (ch: string) => /\s/.test(ch) || !!glyph(ch);

/** The characters of a text the stencil font can't write (left out, as a space), each once. */
export const stencilMissing = (text: string) => [...new Set(Array.from(text).filter((ch) => !stencilHas(ch)))].join('');

/**
 * A text line in stencil letters: one entry per letter with its closed outlines (font size `size`,
 * extra `letterSpacing` between letters, aligned on x by `anchor`, baseline at y).
 */
export function stencilLetters(text: string, size: number, letterSpacing: number, anchor: 'start' | 'middle' | 'end', x: number, y: number): ShapeValue[][] {
  const k = size / STENCIL_UNITS;
  const chars = Array.from(text);
  const space = STENCIL_GLYPHS[' ']?.[0] ?? STENCIL_UNITS * 0.27;
  const adv = (ch: string) => (glyph(ch)?.[0] ?? space) * k;
  const width = chars.reduce((w, ch) => w + adv(ch), 0) + letterSpacing * Math.max(0, chars.length - 1);
  let pen = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  const out: ShapeValue[][] = [];
  for (const ch of chars) {
    const g = glyph(ch);
    if (g?.[1]) {
      const px = pen;
      const subs = parsePathD(g[1]).map((sp) => ({
        ...sp,
        start: { x: px + sp.start.x * k, y: y + sp.start.y * k },
        segs: sp.segs.map((s) => ({ a: { x: px + s.a.x * k, y: y + s.a.y * k }, b: { x: px + s.b.x * k, y: y + s.b.y * k }, c: { x: px + s.c.x * k, y: y + s.c.y * k }, d: { x: px + s.d.x * k, y: y + s.d.y * k } })),
      }));
      out.push(subs.map(subPathShape).filter((s) => s.points.length >= 3));
    }
    pen += adv(ch) + letterSpacing;
  }
  return out;
}
