// Reads a TrueType font and writes src/core/plot/stencilData.ts: the letters' outlines as SVG
// path data (font units, y down from the baseline) with their advance widths and kerning pairs.
// No dependencies: a small reader for the head, hhea, hmtx, maxp, cmap (format 4), loca, glyf
// (simple and composite glyphs) and kern (format 0) tables.
//
//   npx tsx scripts/extractStencilFont.ts scripts/fonts/AllertaStencil-Regular.ttf

import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2] ?? 'scripts/fonts/AllertaStencil-Regular.ttf';
const out = process.argv[3] ?? 'src/core/plot/stencilData.ts';
const buf = readFileSync(file);
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
const u16 = (o: number) => dv.getUint16(o);
const i16 = (o: number) => dv.getInt16(o);
const u32 = (o: number) => dv.getUint32(o);

const tables = new Map<string, number>();
for (let i = 0, n = u16(4); i < n; i++) {
  const rec = 12 + i * 16;
  tables.set(String.fromCharCode(...buf.subarray(rec, rec + 4)), u32(rec + 8));
}
const at = (tag: string) => { const o = tables.get(tag); if (o == null) throw new Error(`no ${tag} table`); return o; };

const head = at('head');
const unitsPerEm = u16(head + 18);
const longLoca = i16(head + 50) === 1;
const hhea = at('hhea');
const ascent = i16(hhea + 4), descent = i16(hhea + 6);
const numHMetrics = u16(hhea + 34);
const numGlyphs = u16(at('maxp') + 4);
const hmtx = at('hmtx');
const advance = (g: number) => u16(hmtx + 4 * Math.min(g, numHMetrics - 1));
const loca = at('loca');
const glyfAt = (g: number) => (longLoca ? u32(loca + 4 * g) : u16(loca + 2 * g) * 2);
const glyf = at('glyf');

// cmap format 4 (Unicode BMP).
const cmap = at('cmap');
let sub = -1;
for (let i = 0, n = u16(cmap + 2); i < n; i++) {
  const r = cmap + 4 + i * 8;
  const pid = u16(r), eid = u16(r + 2), off = u32(r + 4);
  if (u16(cmap + off) === 4 && (pid === 3 && eid === 1 || pid === 0)) sub = cmap + off;
}
if (sub < 0) throw new Error('no format 4 cmap');
const segX2 = u16(sub + 6);
const ends = sub + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
function glyphOf(code: number): number {
  for (let s = 0; s < segX2 / 2; s++) {
    if (code > u16(ends + 2 * s)) continue;
    if (code < u16(starts + 2 * s)) return 0;
    const ro = u16(ranges + 2 * s);
    if (!ro) return (code + i16(deltas + 2 * s)) & 0xffff;
    const g = u16(ranges + 2 * s + ro + 2 * (code - u16(starts + 2 * s)));
    return g ? (g + i16(deltas + 2 * s)) & 0xffff : 0;
  }
  return 0;
}

interface Pt { x: number; y: number; on: boolean }

/** A glyph's contours (font units, y up). */
function contours(g: number, depth = 0): Pt[][] {
  if (g >= numGlyphs || depth > 8) return [];
  const start = glyfAt(g), end = glyfAt(g + 1);
  if (end <= start) return [];
  const o = glyf + start;
  const nc = i16(o);
  if (nc < 0) {
    // Composite: parts placed with x/y offsets (scales are not used by this font).
    const res: Pt[][] = [];
    let p = o + 10, more = true;
    while (more) {
      const flags = u16(p), idx = u16(p + 2);
      p += 4;
      let dx = 0, dy = 0;
      if (flags & 1) { dx = i16(p); dy = i16(p + 2); p += 4; } else { dx = dv.getInt8(p); dy = dv.getInt8(p + 1); p += 2; }
      if (!(flags & 2)) dx = dy = 0; // point matching: not supported
      if (flags & 8) p += 2; else if (flags & 0x40) p += 4; else if (flags & 0x80) p += 8;
      for (const c of contours(idx, depth + 1)) res.push(c.map((q) => ({ x: q.x + dx, y: q.y + dy, on: q.on })));
      more = !!(flags & 0x20);
    }
    return res;
  }
  const endPts: number[] = [];
  for (let i = 0; i < nc; i++) endPts.push(u16(o + 10 + 2 * i));
  const n = nc ? endPts[nc - 1] + 1 : 0;
  let p = o + 10 + 2 * nc;
  p += 2 + u16(p); // instructions
  const flags: number[] = [];
  while (flags.length < n) {
    const f = buf[p++];
    flags.push(f);
    if (f & 8) { let r = buf[p++]; while (r--) flags.push(f); }
  }
  const xs: number[] = [], ys: number[] = [];
  let v = 0;
  for (const f of flags) { if (f & 2) v += f & 16 ? buf[p++] : -buf[p++]; else if (!(f & 16)) { v += i16(p); p += 2; } xs.push(v); }
  v = 0;
  for (const f of flags) { if (f & 4) v += f & 32 ? buf[p++] : -buf[p++]; else if (!(f & 32)) { v += i16(p); p += 2; } ys.push(v); }
  const res: Pt[][] = [];
  let s = 0;
  for (const e of endPts) { res.push(Array.from({ length: e - s + 1 }, (_, k) => ({ x: xs[s + k], y: ys[s + k], on: !!(flags[s + k] & 1) }))); s = e + 1; }
  return res;
}

/** Contours as SVG path data (quadratics), y flipped so it points down from the baseline. */
function toD(cs: Pt[][]): string {
  const f = (q: { x: number; y: number }) => `${q.x} ${-q.y}`;
  const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  let d = '';
  for (const c of cs) {
    if (c.length < 2) continue;
    // Start on an on-curve point (or between two off-curve ones).
    const k = c.findIndex((q) => q.on);
    const pts = k >= 0 ? [...c.slice(k), ...c.slice(0, k)] : [mid(c[c.length - 1], c[0]), ...c];
    d += `M${f(pts[0])}`;
    for (let i = 1; i <= pts.length; i++) {
      const q = pts[i % pts.length];
      if (q.on) { if (i < pts.length) d += `L${f(q)}`; continue; } // back at the start: Z closes it
      const nx = pts[(i + 1) % pts.length];
      const to = nx.on ? nx : mid(q, nx);
      d += `Q${f(q)} ${f(to)}`;
      if (nx.on) i++;
    }
    d += 'Z';
  }
  return d;
}

// Printable ASCII and the Latin-1 / Latin Extended-A letters the font has.
const codes: number[] = [];
for (let c = 32; c <= 126; c++) codes.push(c);
for (let c = 0xa0; c <= 0x17f; c++) if (glyphOf(c)) codes.push(c);
for (const c of [0x2018, 0x2019, 0x201c, 0x201d, 0x2013, 0x2014, 0x2026, 0x20ac]) if (glyphOf(c)) codes.push(c);

const glyphs: [string, number, string][] = [];
const byGlyph = new Map<number, string>();
for (const c of codes) {
  const g = glyphOf(c);
  if (!g && c !== 32) continue;
  const ch = String.fromCodePoint(c);
  byGlyph.set(g, ch);
  glyphs.push([ch, advance(g), toD(contours(g))]);
}

// Hungarian ő ű Ő Ű when the font lacks them: the acute letter with its accent twice, side by side.
for (const [ch, from, base] of [['ő', 'ó', 'o'], ['ű', 'ú', 'u'], ['Ő', 'Ó', 'O'], ['Ű', 'Ú', 'U']]) {
  if (glyphOf(ch.codePointAt(0)!) || !glyphOf(from.codePointAt(0)!)) continue;
  const g = glyphOf(from.codePointAt(0)!);
  const top = Math.max(...contours(glyphOf(base.codePointAt(0)!)).flat().map((q) => q.y));
  const all = contours(g);
  const accent = all.filter((c) => Math.min(...c.map((q) => q.y)) > top);
  if (!accent.length) continue;
  const xs = accent.flat().map((q) => q.x);
  const dx = Math.round((Math.max(...xs) - Math.min(...xs)) * 0.55);
  const shifted = (k: number) => accent.map((c) => c.map((q) => ({ ...q, x: q.x + k })));
  glyphs.push([ch, advance(g), toD([...all.filter((c) => !accent.includes(c)), ...shifted(-dx), ...shifted(dx)])]);
}

// kern format 0 pairs between the characters above.
const kerns: [string, number][] = [];
const kern = tables.get('kern');
if (kern != null) {
  let p = kern + 4;
  for (let t = 0, nt = u16(kern + 2); t < nt; t++) {
    const len = u16(p + 2), cov = u16(p + 4);
    if (cov >> 8 === 0 && cov & 1) {
      for (let i = 0, np = u16(p + 6); i < np; i++) {
        const r = p + 14 + i * 6;
        const a = byGlyph.get(u16(r)), b = byGlyph.get(u16(r + 2)), v = i16(r + 4);
        if (a && b && v) kerns.push([a + b, v]);
      }
    }
    p += len;
  }
}

const js = (s: string) => JSON.stringify(s);
const text = `// Stencil letters for cutting (Cutout text): outlines whose middles stay attached by small bridges.
// Derived from Allerta Stencil, Copyright (c) 2010, Matt McInerney (matt@pixelspread.com),
// with Reserved Font Name Allerta, licensed under the SIL Open Font License 1.1
// (scripts/fonts/OFL.txt). Shown in the app as "Stencil", not under the reserved name.
// Generated by scripts/extractStencilFont.ts; do not edit by hand.
//
// Units: font units (unitsPerEm per em), y down from the baseline (cap tops are negative).
// glyphs: character → [advance width, SVG path data (M/L/Q/Z)]; kern: pair → adjustment.

export const STENCIL_UNITS = ${unitsPerEm};
export const STENCIL_ASCENT = ${ascent};
export const STENCIL_DESCENT = ${descent};

export const STENCIL_GLYPHS: Record<string, [number, string]> = {
${glyphs.map(([ch, adv, d]) => `  ${js(ch)}: [${adv}, ${js(d)}],`).join('\n')}
};

export const STENCIL_KERN: Record<string, number> = {
${kerns.map(([k, v]) => `  ${js(k)}: ${v},`).join('\n')}
};
`;
writeFileSync(out, text);
console.log(`${glyphs.length} glyphs, ${kerns.length} kerning pairs, ${(text.length / 1024).toFixed(1)} KB → ${out}`);
