// Polish scripts for cutting (laser, vinyl, stencils): Cutout text (text as stencil letters whose
// middles stay attached) and Add bridges (filled areas with holes get thin gaps, so nothing falls
// out). Geometry in core/bridges.ts, letters in core/plot/stencil.ts. See docs/polish.md.

import type { ShapeValue, Vec } from '../types';
import type { PolishScript } from './types';
import { emptyResult, pathTargets, settingValue } from './types';
import { cubicAt, insideLasso, piece, segCount, unroll } from './geometry';
import { segmentCubic } from '../pathPoints';
import { outlinePolygon } from './plotScripts';
import { mapPoints } from './targets';
import { stencilLetters, stencilMissing } from '../plot/stencil';
import { bridgePieces, evenOddPieces, inkPieces, lineGaps, overlapGroups, ringBox } from '../bridges';
import type { InkShape } from '../bridges';
import { pointInRing } from '../arrangement';
import { ringsOf, ringsResult } from './compound';

const r2 = (n: number) => Math.round(n * 100) / 100;
const polygonShape = (ring: Vec[]) => ({ points: ring.map((p) => ({ x: r2(p.x), y: r2(p.y) })), closed: true });
const segDist = (p: Vec, a: Vec, b: Vec) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - dx * u, p.y - a.y - dy * u);
};
const sameColour = (a: string, b: string) => {
  const norm = (c: string) => { const s = c.trim().toLowerCase(); return /^#[0-9a-f]{3}$/.test(s) ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` : s; };
  return norm(a) === norm(b);
};

// ---------- Cutout text ----------

export const cutoutText: PolishScript = {
  id: 'cutout',
  parts: 'whole',
  name: 'Cutout text',
  tip: 'Text becomes stencil letters you can cut: filled outlines whose middles (the inside of O, A, B…) stay attached by small bridges.',
  settings: [],
  run(input) {
    const res = emptyResult();
    let n = 0, missing = '';
    for (const t of input.targets) {
      if (t.kind !== 'text' || !t.text) continue;
      const tx = t.text;
      const m = tx.world;
      const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
      const letters = stencilLetters(tx.content, tx.size, tx.letterSpacing, tx.anchor, tx.x, tx.y)
        .map((l) => l.map((s) => ({ points: mapPoints(m, s.points), closed: true })));
      if (!letters.some((l) => l.some((s) => s.points.some((p) => insideLasso(input.lasso, p))))) continue;
      const colour = t.style?.fill && t.style.fill !== 'none' ? t.style.fill : t.style?.stroke && t.style.stroke !== 'none' ? t.style.stroke : '#000000';
      const style = { fill: colour, stroke: 'none', strokeWidth: 0 };
      const group = `text:${t.id}`;
      for (const contours of letters) {
        // A letter with a contour inside another (a hole) gets bridges; the stencil font has
        // almost none, but accented capitals and symbols can.
        const rings = contours.map((s) => outlinePolygon(s, Math.max(tx.size * k / 60, 0.05)));
        const nested = rings.some((r, i) => rings.some((o, j) => j !== i && pointInRing(r[0], o)));
        if (!nested) { for (const s of contours) res.added.push({ from: t.id, shape: s, style, group }); continue; }
        const { pieces } = bridgePieces(evenOddPieces(rings), tx.size * k * 0.06, true);
        for (const p of pieces) res.added.push({ from: t.id, shape: polygonShape(p.outer), style, group });
      }
      res.removed.push(t.id);
      missing += stencilMissing(tx.content);
      n++;
    }
    const left = [...new Set(missing)].join(' ');
    if (n) res.note = `${n} text${n > 1 ? 's' : ''} turned into stencil letters.${left ? ` Left out (not in the stencil font): ${left}` : ''}`;
    return res;
  },
};

// ---------- Add bridges ----------

/** A path as a polyline (curves sampled every `step`), its end included when open. */
function polyline(s: ShapeValue, step: number): Vec[] {
  const pts = outlinePolygon(s, step);
  if (!s.closed && s.points.length) pts.push({ x: s.points[s.points.length - 1].x, y: s.points[s.points.length - 1].y });
  return pts;
}

/**
 * A path with gaps `width` long cut out of it, centred on the given points (which lie on it):
 * the pieces left, each keeping its curves. A closed path opens up; pieces that meet across the
 * start of a closed path are joined into one.
 */
export function gapPath(shape: ShapeValue, centres: Vec[], width: number): ShapeValue[] {
  const pts = unroll(shape);
  const n = segCount({ points: pts, closed: false });
  // Arc length along the path, sampled finely (segment, t, length so far).
  const N = 24;
  const table: { seg: number; t: number; s: number; p: Vec }[] = [{ seg: 0, t: 0, s: 0, p: pts[0] }];
  for (let i = 0; i < n; i++) {
    const c = segmentCubic(pts, i);
    for (let k = 1; k <= N; k++) {
      const p = cubicAt(c, k / N), last = table[table.length - 1];
      table.push({ seg: i, t: k / N, s: last.s + Math.hypot(p.x - last.p.x, p.y - last.p.y), p });
    }
  }
  const L = table[table.length - 1].s;
  if (L <= 0) return [shape];
  const lengthAt = (m: Vec) => {
    let best = 0, bd = Infinity;
    for (let k = 1; k < table.length; k++) {
      const a = table[k - 1], b = table[k], dx = b.p.x - a.p.x, dy = b.p.y - a.p.y, l2 = dx * dx + dy * dy;
      const u = l2 ? Math.max(0, Math.min(1, ((m.x - a.p.x) * dx + (m.y - a.p.y) * dy) / l2)) : 0;
      const d = Math.hypot(m.x - a.p.x - dx * u, m.y - a.p.y - dy * u);
      if (d < bd) { bd = d; best = a.s + (b.s - a.s) * u; }
    }
    return best;
  };
  // A length along the path as (segment, t): the sample step it falls in, interpolated.
  const placeAt = (s: number) => {
    let k = table.findIndex((e) => e.s >= s);
    if (k < 1) k = k === 0 ? 1 : table.length - 1;
    const a = table[k - 1], b = table[k];
    const u = b.s > a.s ? Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s))) : 0;
    const t0 = a.seg === b.seg ? a.t : 0;
    return { seg: b.seg, t: t0 + (b.t - t0) * u };
  };
  // Gaps as length intervals; on a closed path they may wrap past the start.
  let cuts: [number, number][] = [];
  for (const m of centres) {
    const c = lengthAt(m), a = c - width / 2, b = c + width / 2;
    if (!shape.closed) cuts.push([Math.max(0, a), Math.min(L, b)]);
    else if (a < 0) cuts.push([0, b], [L + a, L]);
    else if (b > L) cuts.push([a, L], [0, b - L]);
    else cuts.push([a, b]);
  }
  cuts.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const c of cuts) { const last = merged[merged.length - 1]; if (last && c[0] <= last[1]) last[1] = Math.max(last[1], c[1]); else merged.push([...c]); }
  cuts = merged;
  // What is left between the gaps.
  const keep: [number, number][] = [];
  let at = 0;
  for (const [a, b] of cuts) { if (a > at) keep.push([at, a]); at = Math.max(at, b); }
  if (at < L) keep.push([at, L]);
  const minLen = Math.min(width * 0.25, L * 0.01);
  const pieces = keep.filter(([a, b]) => b - a > 1e-6).map(([a, b]) => ({ a, b, pts: piece(pts, placeAt(a), placeAt(b)) }));
  // A closed path's piece running into its end continues with the one from its start.
  if (shape.closed && pieces.length > 1 && pieces[0].a <= 1e-6 && pieces[pieces.length - 1].b >= L - 1e-6) {
    const head = pieces.shift()!, tail = pieces.pop()!;
    const joint = { ...tail.pts[tail.pts.length - 1], ...(head.pts[0].out ? { out: head.pts[0].out } : {}) };
    pieces.push({ a: tail.a, b: head.b + L, pts: [...tail.pts.slice(0, -1), joint, ...head.pts.slice(1)] });
  }
  return pieces.filter((x) => x.b - x.a >= minLen && x.pts.length >= 2).map((x) => ({ points: x.pts, closed: false }));
}

export const addBridges: PolishScript = {
  id: 'bridges',
  parts: 'whole',
  name: 'Add bridges',
  tip: 'So nothing falls out when you cut: filled shapes with holes get thin gaps cut across them (like stencil letters), and lines that close off an area (a loop, an O, strokes meeting all round) get a small gap left uncut.',
  settings: [
    { key: 'width', label: 'Width', kind: 'number', unit: 'len', min: 0.1, max: 200, step: 0.1, default: 3, tip: 'How wide each bridge is: thin looks neat, wide holds better' },
    { key: 'two', label: 'Two per hole', kind: 'toggle', default: true, tip: 'Hold each middle from both sides, like stencil letters. Off: one bridge, at the thinnest place (for lines: one gap)' },
  ],
  run(input) {
    const width = (settingValue(this, input.values, 'width') as number) * (input.size ?? 1);
    const two = settingValue(this, input.values, 'two') as boolean;
    const bg = input.background ?? '#ffffff';
    const res = emptyResult();
    // Filled closed shapes, back to front, as polygons; ones painted the background colour are holes.
    const step = Math.max(input.unit, width / 8, 1e-3);
    const shapes: (InkShape & { order: number })[] = pathTargets(input)
      .filter((t) => t.shape.closed && t.filled && t.style)
      .sort((a, b) => a.order - b.order)
      .map((t) => {
        // A shape with holes or several parts: every closed ring (its holes run the other way).
        const rings = t.parts ? t.parts.filter((r) => r.closed).map((r) => outlinePolygon(r, step)).filter((r) => r.length >= 3) : undefined;
        return { id: t.id, ring: rings?.[0] ?? outlinePolygon(t.shape, step), ...(rings && rings.length > 1 ? { rings } : {}), ink: sameColour(t.style!.fill, bg) ? null : t.style!.fill, order: t.order };
      })
      .filter((s) => s.ring.length >= 3);
    let holes = 0, bridges = 0;
    for (const group of overlapGroups(shapes, (s) => ringBox(s.rings ? s.rings.flat() : s.ring))) {
      // A shape on its own with one outline has no hole.
      if ((group.length < 2 && !group[0].rings) || !group.some((s) => s.ink)) continue;
      const inks = inkPieces(group);
      const wanted = inks.some((g) => g.pieces.some((p) => p.holes.some((h) => h.some((q) => insideLasso(input.lasso, q)))));
      if (!wanted) continue;
      for (const g of inks) {
        holes += g.pieces.reduce((s, p) => s + p.holes.length, 0);
        const done = bridgePieces(g.pieces, width, two);
        bridges += done.bridges;
        for (const p of done.pieces) res.added.push({ from: g.from, shape: polygonShape(p.outer), style: { fill: g.ink, stroke: 'none', strokeWidth: 0 } });
      }
      res.removed.push(...group.map((s) => s.id));
    }
    // Lines (strokes without a fill): every area they close off gets a gap left uncut.
    // Each ring of a line drawing with several parts is a line of its own here (`k`: which ring).
    const lines = pathTargets(input).filter((t) => t.stroked && !t.filled)
      .flatMap((t) => ringsOf(t).map((shape, k) => ({ t, k, shape, pts: polyline(shape, step) })))
      .filter((l) => l.pts.length >= 2);
    const gapsOf = new Map<(typeof lines)[number], Vec[]>();
    for (const group of overlapGroups(lines, (l) => ringBox(l.pts))) {
      if (group.length === 1 && !group[0].shape.closed && group[0].pts.length < 4) continue;
      const found = lineGaps(group.map((l) => ({ pts: l.pts, closed: l.shape.closed })), width, two, (ring) => ring.some((q) => insideLasso(input.lasso, q)));
      holes += found.islands;
      for (const g of found.gaps) {
        // Every line through the gap is cut there (a line drawn twice would still hold it otherwise).
        for (const l of group) {
          if (!l.pts.some((p, i) => i > 0 && segDist(g, l.pts[i - 1], p) < 0.05) && !(l.shape.closed && segDist(g, l.pts[l.pts.length - 1], l.pts[0]) < 0.05)) continue;
          gapsOf.set(l, [...(gapsOf.get(l) ?? []), g]);
        }
        bridges++;
      }
    }
    const done = new Set<string>();
    for (const [l, centres] of gapsOf) {
      const { t } = l;
      if (t.parts) {
        // All of its rings at once: what is left stays one layer.
        if (done.has(t.id)) continue;
        done.add(t.id);
        ringsResult(res, t, t.parts.map((r, k) => { const at = [...gapsOf].find(([x]) => x.t === t && x.k === k); return at ? gapPath(r, at[1], width) : null; }));
        continue;
      }
      const [first, ...rest] = gapPath(t.shape, centres, width);
      if (!first) { res.removed.push(t.id); continue; }
      res.changed.push({ id: t.id, shape: first });
      for (const s of rest) res.added.push({ from: t.id, shape: s });
    }
    res.count = bridges;
    res.note = holes
      ? `${bridges} bridge${bridges === 1 ? '' : 's'} added: ${holes} closed-off area${holes === 1 ? '' : 's'} now stay${holes === 1 ? 's' : ''} attached.`
      : 'Nothing closed off: nothing would fall out.';
    return res;
  },
};
