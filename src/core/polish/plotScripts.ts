// Polish scripts for pen plotters: Hatch fills (fills become pen lines), Remove hidden lines
// (strokes covered by filled shapes in front are cut away), Plot order (fewer pen-up moves),
// Single-stroke text (text as single-line Hershey strokes a pen can draw).

import type { PathPoint, ShapeValue, Vec } from '../types';
import type { PolishResult, PolishScript, PolishTarget } from './types';
import { emptyResult, pathTargets, settingValue } from './types';
import { dist, insideLasso, piece, sampleShape, segCount, splitAtLasso, unroll } from './geometry';
import type { Sample } from './geometry';
import { reversePoints, segmentCubic } from '../pathPoints';
import { cubicAt } from './geometry';
import { HERSHEY, HERSHEY_FACES } from '../plot/hersheyData';
import { ringsOf, ringsResult } from './compound';
import type { HersheyFace } from '../plot/hersheyData';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A closed outline as a polygon (curves sampled every `step`). */
export function outlinePolygon(s: ShapeValue, step: number): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i < segCount(s); i++) {
    const c = segmentCubic(s.points, i);
    const curved = !!s.points[i].out || !!s.points[(i + 1) % s.points.length].in;
    const len = dist(c[0], c[1]) + dist(c[1], c[2]) + dist(c[2], c[3]);
    const m = curved ? Math.max(4, Math.ceil(len / Math.max(step, 1e-6))) : 1;
    for (let k = 0; k < m; k++) out.push(cubicAt(c, k / m));
  }
  return out;
}

/** How many times a polygon winds round `p`, with its direction (0: outside, by the nonzero rule). */
function winding(poly: Vec[], p: Vec): number {
  let w = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i], c = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
    if (a.y <= p.y) { if (b.y > p.y && c > 0) w++; } else if (b.y <= p.y && c < 0) w--;
  }
  return w;
}

function inPoly(poly: Vec[], p: Vec): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Straight lines (spacing apart, at `angleDeg`) filling a polygon, or the rings of a shape with
 * holes or several parts, as it is drawn (nonzero: a ring running the other way is a hole).
 */
export function hatchLines(poly: Vec[] | Vec[][], spacing: number, angleDeg: number): [Vec, Vec][] {
  const rings = (Array.isArray(poly[0]) ? poly as Vec[][] : [poly as Vec[]]).filter((r) => r.length >= 3);
  if (!rings.length || !(spacing > 0)) return [];
  const a = (angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  // Turn the polygons so the lines are level, scan, turn back.
  const rot = rings.map((r) => r.map((p) => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c })));
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rot) for (const p of r) { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const out: [Vec, Vec][] = [];
  const back = (x: number, y: number): Vec => ({ x: r2(x * c - y * s), y: r2(x * s + y * c) });
  // Lines sit on one grid for every shape (not per shape), so neighbouring hatches line up.
  for (let y = (Math.floor(y0 / spacing) + 0.5) * spacing; y < y1; y += spacing) {
    if (y <= y0) continue;
    // Where each side crosses the line, and which way it goes (+1 down, -1 up).
    const xs: { x: number; d: number }[] = [];
    for (const r of rot) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const p = r[i], q = r[j];
        if ((p.y > y) !== (q.y > y)) xs.push({ x: p.x + ((y - p.y) * (q.x - p.x)) / (q.y - p.y), d: p.y > q.y ? 1 : -1 });
      }
    }
    xs.sort((m, n) => m.x - n.x);
    // Inside where the winding is not 0.
    let w = 0, from = 0;
    for (const x of xs) {
      const was = w;
      w += x.d;
      if (was === 0 && w !== 0) from = x.x;
      else if (was !== 0 && w === 0 && x.x - from > 1e-6) out.push([back(from, y), back(x.x, y)]);
    }
  }
  return out;
}

const touchesLasso = (input: Parameters<PolishScript['run']>[0], t: PolishTarget) => ringsOf(t).some((r) => sampleShape(r, Math.max(input.unit * 4, 1)).some((s) => insideLasso(input.lasso, s.p)));

export const hatchFills: PolishScript = {
  id: 'hatch',
  parts: 'whole',
  name: 'Hatch fills',
  tip: 'Filled shapes become lines a pen can draw: parallel lines (or a cross-hatch) in the fill colour, inside the shape.',
  settings: [
    { key: 'spacing', label: 'Spacing', kind: 'number', unit: 'len', min: 0.2, max: 100, step: 0.1, default: 4, tip: 'Distance between the lines: small is dark and dense, big is light and quick to plot' },
    { key: 'angle', label: 'Angle', kind: 'number', unit: '°', min: -90, max: 90, default: 45, tip: 'Direction of the lines (0 = level, 90 = upright)' },
    { key: 'cross', label: 'Cross-hatch', kind: 'toggle', default: false, tip: 'A second set of lines across the first: darker' },
    { key: 'outline', label: 'Keep outline', kind: 'toggle', default: true, tip: 'On: the shape keeps its outline (drawn in its stroke colour, or the fill colour if it had none). Off: only the lines' },
    { key: 'width', label: 'Line width', kind: 'number', unit: 'len', min: 0.05, max: 20, step: 0.05, default: 1, tip: 'How thick the hatch lines look (for plotting: your pen’s width)' },
  ],
  run(input) {
    const size = input.size ?? 1;
    const spacing = (settingValue(this, input.values, 'spacing') as number) * size;
    const angle = settingValue(this, input.values, 'angle') as number;
    const cross = settingValue(this, input.values, 'cross') as boolean;
    const outline = settingValue(this, input.values, 'outline') as boolean;
    const width = (settingValue(this, input.values, 'width') as number) * size;
    const res: PolishResult = { ...emptyResult(), restyled: [] };
    let n = 0;
    for (const t of pathTargets(input)) {
      // Every closed ring (a shape with holes: the lines stay out of them).
      const rings = ringsOf(t).filter((r) => r.closed);
      if (!t.filled || !rings.length || !touchesLasso(input, t)) continue;
      const poly = rings.map((r) => outlinePolygon(r, Math.max(spacing / 4, input.unit)));
      const lines = [...hatchLines(poly, spacing, angle), ...(cross ? hatchLines(poly, spacing, angle + 90) : [])];
      const colour = t.style?.fill ?? '#000000';
      for (const [a, b] of lines) {
        // Only the part inside the lasso.
        const { shape, segIn } = splitAtLasso({ points: [{ ...a }, { ...b }], closed: false }, input.lasso);
        segIn.forEach((inside, i) => {
          if (!inside) return;
          const p = shape.points[i], q = shape.points[i + 1];
          if (dist(p, q) < 1e-3) return;
          res.added.push({ from: t.id, shape: { points: [{ x: r2(p.x), y: r2(p.y) }, { x: r2(q.x), y: r2(q.y) }], closed: false }, style: { fill: 'none', stroke: colour, strokeWidth: width }, group: `hatch:${t.id}` });
        });
      }
      const keepStroke = outline ? (t.stroked ? {} : { stroke: colour, strokeWidth: width }) : { stroke: 'none' };
      res.restyled!.push({ id: t.id, style: { fill: 'none', ...keepStroke } });
      n++;
    }
    if (n) res.note = `${n} fill${n > 1 ? 's' : ''} hatched with ${res.added.length} lines.`;
    return res;
  },
};

/** Cuts the flagged stretches out of a target: none left → removed; else the first piece changes it, the rest are added. */
function cutOut(t: PolishTarget, samples: Sample[], gone: boolean[], minGone: number, res: PolishResult): boolean {
  const pieces = cutPieces(t.shape, samples, gone, minGone);
  if (!pieces) return false;
  if (!pieces.length) { res.removed.push(t.id); return true; }
  res.changed.push({ id: t.id, shape: pieces[0] });
  for (const p of pieces.slice(1)) res.added.push({ from: t.id, shape: p });
  return true;
}

/** What is left of an outline once the flagged stretches are cut out (open lines), or null when nothing is cut. */
function cutPieces(shape: ShapeValue, samples: Sample[], gone: boolean[], minGone: number): ShapeValue[] | null {
  const ranges: [Sample, Sample][] = [];
  for (let i = 0; i < samples.length;) {
    if (!gone[i]) { i++; continue; }
    let j = i;
    while (j + 1 < samples.length && gone[j + 1]) j++;
    const a = samples[Math.max(0, i - 1)], b = samples[Math.min(samples.length - 1, j + 1)];
    if (b.s - a.s >= minGone) ranges.push([i === 0 ? samples[0] : a, j === samples.length - 1 ? samples[samples.length - 1] : b]);
    i = j + 1;
  }
  if (!ranges.length) return null;
  const pts = unroll(shape);
  const keep: [Sample, Sample][] = [];
  let from = samples[0];
  for (const [a, b] of ranges) { if (a.s - from.s > 1e-6) keep.push([from, a]); from = b; }
  const last = samples[samples.length - 1];
  if (last.s - from.s > 1e-6) keep.push([from, last]);
  let pieces = keep.map(([a, b]) => piece(pts, a, b)).filter((p) => p.length >= 2);
  if (shape.closed && pieces.length > 1 && keep[0][0] === samples[0] && keep[keep.length - 1][1] === last) {
    const tail = pieces.pop()!;
    pieces[0] = [...tail.slice(0, -1), ...pieces[0]];
  }
  return pieces.map((p) => ({ points: p, closed: false }));
}

export const removeHidden: PolishScript = {
  id: 'hidden',
  parts: 'whole',
  name: 'Remove hidden lines',
  tip: 'Lines covered by a filled shape in front of them are cut away, so overlapping drawings plot as they look.',
  settings: [],
  run(input) {
    const all = pathTargets(input);
    // What covers: filled shapes, as drawn (one with holes hides nothing through them).
    const covers = all
      .filter((t) => (t.occludes ?? (t.filled && t.shape.closed)) && t.shape.closed)
      .map((t) => {
        const rings = ringsOf(t).filter((r) => r.closed).map((r) => outlinePolygon(r, input.unit));
        return { t, rings, box: box(ringsOf(t).flatMap((r) => r.points)) };
      });
    const covered = (c: (typeof covers)[number], p: Vec) => {
      if (p.x < c.box.x0 || p.x > c.box.x1 || p.y < c.box.y0 || p.y > c.box.y1) return false;
      if (c.rings.length === 1) return inPoly(c.rings[0], p);
      let w = 0;
      for (const r of c.rings) w += winding(r, p);
      return w !== 0;
    };
    const res = emptyResult();
    let cut = 0;
    for (const t of all) {
      // Lines only: a filled shape would lose its fill if its outline were cut.
      if (t.filled || !t.stroked) continue;
      const front = covers.filter((c) => c.t.order > t.order && c.t.id !== t.id);
      if (!front.length) continue;
      const cutRing = (ring: ShapeValue) => {
        const samples = sampleShape(unroll(ring).length ? { points: unroll(ring), closed: false } : ring, Math.max(input.unit, 0.25));
        return { samples, gone: samples.map((s) => insideLasso(input.lasso, s.p) && front.some((c) => covered(c, s.p))) };
      };
      // A line drawing with several parts: each part is cut, and what is left stays one layer.
      if (t.parts) {
        if (ringsResult(res, t, t.parts.map((r) => { const { samples, gone } = cutRing(r); return cutPieces(r, samples, gone, 0); }))) cut++;
        continue;
      }
      const { samples, gone } = cutRing(t.shape);
      if (cutOut(t, samples, gone, 0, res)) cut++;
    }
    if (cut) res.note = `Cut hidden parts of ${cut} line${cut > 1 ? 's' : ''}.`;
    return res;
  },
};

function box(pts: PathPoint[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) for (const q of [p, p.in, p.out]) if (q) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  return { x0, y0, x1, y1 };
}

/** Pen-up travel of strokes in this order (from `start`). */
export function travelLength(paths: ShapeValue[], start: Vec = { x: 0, y: 0 }): number {
  let at = start, total = 0;
  for (const s of paths) {
    if (!s.points.length) continue;
    total += dist(at, s.points[0]);
    at = s.closed ? s.points[0] : s.points[s.points.length - 1];
  }
  return total;
}

/**
 * Greedy plot order: from `start`, always the nearest stroke next, entered at its nearer end
 * (reversed if needed); a closed one may start at its nearest point (reloop). Returns the strokes
 * in order with their (possibly reversed or rotated) outlines.
 */
export function planOrder(items: { id: string; shape: ShapeValue }[], o: { reverse: boolean; reloop: boolean; start?: Vec }): { id: string; shape: ShapeValue; turned: boolean }[] {
  const left = items.filter((i) => i.shape.points.length).map((i) => ({ ...i }));
  const out: { id: string; shape: ShapeValue; turned: boolean }[] = [];
  let at = o.start ?? { x: 0, y: 0 };
  while (left.length) {
    let best = -1, bd = Infinity, how: 'start' | 'end' | number = 'start';
    for (let i = 0; i < left.length; i++) {
      const s = left[i].shape;
      const pts = s.points;
      if (s.closed && o.reloop) {
        for (let k = 0; k < pts.length; k++) { const d = dist(at, pts[k]); if (d < bd) { bd = d; best = i; how = k; } }
      } else {
        const d0 = dist(at, pts[0]);
        if (d0 < bd) { bd = d0; best = i; how = 'start'; }
        if (o.reverse && !s.closed) { const d1 = dist(at, pts[pts.length - 1]); if (d1 < bd) { bd = d1; best = i; how = 'end'; } }
      }
    }
    const it = left.splice(best, 1)[0];
    let shape = it.shape, turned = false;
    if (how === 'end') { shape = { points: reversePoints(shape.points), closed: false }; turned = true; }
    else if (typeof how === 'number' && how > 0) { shape = { points: [...shape.points.slice(how), ...shape.points.slice(0, how)], closed: true }; turned = true; }
    out.push({ id: it.id, shape, turned });
    at = shape.closed ? shape.points[0] : shape.points[shape.points.length - 1];
  }
  return out;
}

export const plotOrder: PolishScript = {
  id: 'order',
  parts: 'each',
  name: 'Plot order',
  tip: 'Sets the order and direction lines are drawn in, so the pen travels as little as possible between them (the dashed lines in the preview are the pen-up moves).',
  settings: [
    { key: 'reverse', label: 'Draw lines either way', kind: 'toggle', default: true, tip: 'A line may be drawn from its other end when that is nearer' },
    { key: 'reloop', label: 'Best start on closed shapes', kind: 'toggle', default: true, tip: 'Closed shapes start at the point nearest the pen' },
  ],
  run(input) {
    const strokes = pathTargets(input).filter((t) => t.stroked && sampleShape(t.shape, Math.max(input.unit * 4, 1)).some((s) => insideLasso(input.lasso, s.p)));
    const res: PolishResult = { ...emptyResult(), travel: [], order: [] };
    if (strokes.length < 1) return res;
    const before = travelLength(strokes.map((t) => t.shape));
    const plan = planOrder(strokes.map((t) => ({ id: t.id, shape: t.shape })), {
      reverse: settingValue(this, input.values, 'reverse') as boolean,
      reloop: settingValue(this, input.values, 'reloop') as boolean,
    });
    let at: Vec = { x: 0, y: 0 };
    for (const p of plan) {
      res.travel!.push([at, p.shape.points[0]]);
      at = p.shape.closed ? p.shape.points[0] : p.shape.points[p.shape.points.length - 1];
      res.order!.push(p.id);
      if (p.turned) res.changed.push({ id: p.id, shape: p.shape });
    }
    const after = travelLength(plan.map((p) => p.shape));
    const u = (input.size ?? 1) === 1 ? 'px' : 'mm';
    const k = input.size ?? 1;
    res.note = `Pen-up travel ${Math.round(before / k)} → ${Math.round(after / k)} ${u} over ${plan.length} line${plan.length > 1 ? 's' : ''}.`;
    return res;
  },
};

// ---------- Single-stroke text ----------

const HERSHEY_CAP = 21; // font units from cap top (y = 1) to the baseline (y = 22)
const HERSHEY_BASE = 22;
const HERSHEY_SPACE = 12;

/** Accents the single-line fonts draw themselves (the fonts are ASCII only), by combining mark. */
const MARKS: Record<string, (cx: number, top: number, bottom: number) => [number, number][][]> = {
  '\u0301': (c, t, b) => [[[c - 1, b], [c + 2, t]]], // acute
  '\u0300': (c, t, b) => [[[c - 2, t], [c + 1, b]]], // grave
  '\u030B': (c, t, b) => [[[c - 3, b], [c, t]], [[c + 1, b], [c + 4, t]]], // double acute (ő ű)
  '\u0302': (c, t, b) => [[[c - 3, b], [c, t], [c + 3, b]]], // circumflex
  '\u030C': (c, t, b) => [[[c - 3, t], [c, b], [c + 3, t]]], // caron
  '\u0308': (c, t, b) => [c - 2.5, c + 2.5].map((x) => { const m = (t + b) / 2; return [[x, m - 1], [x - 1, m], [x, m + 1], [x + 1, m], [x, m - 1]] as [number, number][]; }), // diaeresis
  '\u030A': (c, t, b) => { const m = (t + b) / 2; return [[[c, m - 1.5], [c - 1.5, m], [c, m + 1.5], [c + 1.5, m], [c, m - 1.5]]]; }, // ring
};

/** A character's glyph in a face: itself, or its base letter with the accents drawn on (Á, ő, ű…). */
function hersheyGlyph(glyphs: [number, string][], ch: string): { g: [number, string]; marks: string[]; upper: boolean } | null {
  const own = glyphs[ch.charCodeAt(0) - 33];
  if (own) return { g: own, marks: [], upper: false };
  const [base, ...marks] = Array.from(ch.normalize('NFD'));
  const g = base && base !== ch ? glyphs[base.charCodeAt(0) - 33] : undefined;
  if (!g) return null;
  // i and j lose their dot under an accent (strokes that never reach below y = 10: the dot; Sans draws it at 0–2, Script at 8–9).
  const d = 'ij'.includes(base) ? g[1].split('M').filter((p) => p.trim() && p.split(/[\s,L]+/).filter(Boolean).some((v, i) => i % 2 === 1 && +v > 10)).map((p) => `M${p}`).join(' ') : g[1];
  return { g: [g[0], d], marks: marks.filter((m) => MARKS[m]), upper: base !== base.toLowerCase() };
}

/** A text line as single strokes (Hershey), in the text's own coordinates. */
export function hersheyLines(text: string, face: HersheyFace, size: number, letterSpacing: number, anchor: 'start' | 'middle' | 'end', x: number, y: number): Vec[][] {
  const glyphs = HERSHEY[face] ?? HERSHEY.sans; // an old choice (Serif) falls back to Sans
  const scale = (size * 0.72) / HERSHEY_CAP; // about the cap height of the editor's fonts
  const slant = face === 'script' ? 1.5 : 0; // accents lean with the handwriting
  const chars = Array.from(text);
  const adv = (ch: string) => {
    const h = hersheyGlyph(glyphs, ch);
    return (ch === ' ' || !h ? HERSHEY_SPACE : h.g[0] * 2) * scale;
  };
  const width = chars.reduce((w, ch) => w + adv(ch), 0) + letterSpacing * Math.max(0, chars.length - 1);
  let pen = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  const out: Vec[][] = [];
  const at = (u: number, v: number): Vec => ({ x: pen + u * scale, y: y + (v - HERSHEY_BASE) * scale });
  for (const ch of chars) {
    const h = ch === ' ' ? null : hersheyGlyph(glyphs, ch);
    if (h) {
      for (const part of h.g[1].split('M').filter((p) => p.trim())) {
        const nums = part.replace(/L/g, ' ').trim().split(/[\s,]+/).map(Number);
        const line: Vec[] = [];
        for (let i = 0; i + 1 < nums.length; i += 2) line.push(at(nums[i], nums[i + 1]));
        if (line.length >= 2) out.push(line);
      }
      // Accents above the letter: over the cap height for capitals, over the x-height otherwise.
      const [top, bottom] = h.upper ? [-4, -1] : [3, 6];
      for (const m of h.marks) for (const stroke of MARKS[m](h.g[0] + slant, top, bottom)) out.push(stroke.map(([u, v]) => at(u, v)));
    }
    pen += adv(ch) + letterSpacing;
  }
  return out;
}

export const singleStrokeText: PolishScript = {
  id: 'text',
  parts: 'whole',
  name: 'Single-stroke text',
  tip: 'Text becomes single-line letters a pen draws (or a cutter cuts) in one pass, every stroke once (Hershey fonts), in the text’s colour.',
  settings: [
    { key: 'face', label: 'Letters', kind: 'choice', default: 'sans', options: HERSHEY_FACES, tip: 'The single-line font: Sans, or Script (joined-up handwriting)' },
    { key: 'width', label: 'Line width', kind: 'number', unit: 'len', min: 0.05, max: 20, step: 0.05, default: 1.5, tip: 'How thick the letters look (for plotting: your pen’s width)' },
  ],
  run(input) {
    const face = settingValue(this, input.values, 'face') as HersheyFace;
    const width = (settingValue(this, input.values, 'width') as number) * (input.size ?? 1);
    const res = emptyResult();
    let n = 0;
    for (const t of input.targets) {
      if (t.kind !== 'text' || !t.text) continue;
      const tx = t.text;
      const m = tx.world;
      const lines = hersheyLines(tx.content, face, tx.size, tx.letterSpacing, tx.anchor, tx.x, tx.y)
        .map((l) => l.map((p) => ({ x: r2(m[0] * p.x + m[2] * p.y + m[4]), y: r2(m[1] * p.x + m[3] * p.y + m[5]) })));
      if (!lines.some((l) => l.some((p) => insideLasso(input.lasso, p)))) continue;
      const colour = t.style?.fill && t.style.fill !== 'none' ? t.style.fill : t.style?.stroke ?? '#000000';
      for (const l of lines) res.added.push({ from: t.id, shape: { points: l.map((p) => ({ x: p.x, y: p.y })), closed: false }, style: { fill: 'none', stroke: colour, strokeWidth: width }, group: `text:${t.id}` });
      res.removed.push(t.id);
      n++;
    }
    if (n) res.note = `${n} text${n > 1 ? 's' : ''} turned into single-line strokes.`;
    return res;
  },
};
