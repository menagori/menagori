// Shared geometry for polish scripts: the lasso, splitting a path exactly where it crosses the
// lasso edge (so scripts change only the part inside), runs of segments inside, sampling, ends.

import type { PathPoint, ShapeValue, Vec } from '../types';
import type { Lasso } from './types';
import { insertPointAt, segmentCubic } from '../pathPoints';

export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const norm = (a: Vec): Vec => { const l = Math.hypot(a.x, a.y); return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }; };
export const r2 = (n: number) => Math.round(n * 100) / 100;

function inPolygon(poly: Vec[], p: Vec): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Inside an added area and not in a taken-away one. */
export const insideLasso = (l: Lasso, p: Vec): boolean => l.add.some((poly) => inPolygon(poly, p)) && !l.sub.some((poly) => inPolygon(poly, p));

/** The lasso's bounding box. */
export function lassoBox(l: Lasso): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of l.add) for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
}

export const segCount = (s: ShapeValue) => (s.closed ? s.points.length : s.points.length - 1);

export function cubicAt(c: Vec[], t: number): Vec {
  const u = 1 - t;
  return {
    x: u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x,
    y: u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y,
  };
}

/** True when segment i's handles make it a curve. */
export const isCurve = (pts: PathPoint[], i: number) => !!pts[i].out || !!pts[(i + 1) % pts.length].in;

/**
 * The outline with points added where it crosses the lasso edge (its shape stays the same), and
 * for each segment whether it is inside.
 */
export function splitAtLasso(shape: ShapeValue, lasso: Lasso): { shape: ShapeValue; segIn: boolean[] } {
  let pts = shape.points.map((p) => ({ ...p }));
  const n = segCount(shape);
  const N = 24;
  // Crossings per segment (t values), found by sampling and halving.
  const cuts: { seg: number; t: number }[] = [];
  for (let i = 0; i < n; i++) {
    const c = segmentCubic(pts, i);
    let prev = insideLasso(lasso, c[0]);
    for (let k = 1; k <= N; k++) {
      const t1 = k / N;
      const now = insideLasso(lasso, cubicAt(c, t1));
      if (now !== prev) {
        let lo = (k - 1) / N, hi = t1;
        for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (insideLasso(lasso, cubicAt(c, m)) === prev) lo = m; else hi = m; }
        const t = (lo + hi) / 2;
        if (t > 1e-3 && t < 1 - 1e-3) cuts.push({ seg: i, t });
      }
      prev = now;
    }
  }
  // Insert from the last cut back, so earlier indexes stay valid. A second cut on the same
  // segment is found again on what is left of it (by its place, since a straight segment's t is
  // not proportional to length).
  cuts.sort((a, b) => b.seg - a.seg || b.t - a.t);
  const orig = shape.points.map((p) => ({ ...p }));
  for (const { seg, t } of cuts) {
    const at = cubicAt(segmentCubic(orig, seg), t);
    const c = segmentCubic(pts, seg);
    let best = 0, bd = Infinity;
    for (let k = 0; k <= 64; k++) { const d = dist(cubicAt(c, k / 64), at); if (d < bd) { bd = d; best = k / 64; } }
    let lo = Math.max(0, best - 1 / 64), hi = Math.min(1, best + 1 / 64);
    for (let it = 0; it < 40; it++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (dist(cubicAt(c, m1), at) < dist(cubicAt(c, m2), at)) hi = m2; else lo = m1; }
    const tt = (lo + hi) / 2;
    if (tt > 1e-3 && tt < 1 - 1e-3) pts = insertPointAt(pts, seg, tt);
  }
  const out: ShapeValue = { points: pts, closed: shape.closed };
  const segIn: boolean[] = [];
  for (let i = 0; i < segCount(out); i++) segIn.push(insideLasso(lasso, cubicAt(segmentCubic(pts, i), 0.5)));
  return { shape: out, segIn };
}

/** A run of segments inside: segments from..to (to inclusive, wrapping on closed paths); `all` when the whole closed path is inside. */
export interface Run { from: number; to: number; all: boolean }

export function insideRuns(segIn: boolean[], closed: boolean): Run[] {
  const n = segIn.length;
  if (!n) return [];
  if (segIn.every(Boolean)) return [{ from: 0, to: n - 1, all: closed }];
  const runs: Run[] = [];
  // On a closed path, start after a segment that is outside, so no run is cut at the seam.
  const start = closed ? (segIn.findIndex((v) => !v) + 1) % n : 0;
  let cur: Run | null = null;
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (segIn[i]) { if (cur) cur.to = i; else cur = { from: i, to: i, all: false }; }
    else if (cur) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  return runs;
}

/** Point indexes of a run, in order (from its first point to its last). */
export function runPoints(run: Run, count: number): number[] {
  const out: number[] = [];
  const segs = ((run.to - run.from + count) % count) + 1;
  for (let k = 0; k <= segs; k++) out.push((run.from + k) % count);
  if (run.all) out.pop(); // a whole closed path: its first point is not repeated
  return out;
}

/** The run drawn as a polyline (curves sampled every `step` or finer). */
export function sampleRun(pts: PathPoint[], run: Run, step: number): Vec[] {
  const out: Vec[] = [];
  const segs = run.all ? pts.length : ((run.to - run.from + pts.length) % pts.length) + 1;
  for (let k = 0; k < segs; k++) {
    const i = (run.from + k) % pts.length;
    const c = segmentCubic(pts, i);
    const len = dist(c[0], c[1]) + dist(c[1], c[2]) + dist(c[2], c[3]);
    const m = isCurve(pts, i) ? Math.max(4, Math.ceil(len / Math.max(step, 1e-6))) : 1;
    for (let j = k === 0 ? 0 : 1; j <= m; j++) out.push(cubicAt(c, j / m));
  }
  return out;
}

/**
 * The outline with a run replaced by `fresh` (its first and last points take the run's first and
 * last places; for a whole closed path, all of it).
 */
export function replaceRun(shape: ShapeValue, run: Run, fresh: PathPoint[]): ShapeValue {
  const pts = shape.points;
  if (run.all) return { points: fresh.map((p) => ({ ...p })), closed: true };
  const idx = runPoints(run, pts.length);
  const first = idx[0], last = idx[idx.length - 1];
  // The run's end points keep their handles on the outside and take the new ones on the inside.
  const f0 = fresh[0], f1 = fresh[fresh.length - 1];
  const a: PathPoint = { ...pts[first], x: f0.x, y: f0.y };
  delete a.out; if (f0.out) a.out = f0.out;
  const b: PathPoint = { ...pts[last], x: f1.x, y: f1.y };
  delete b.in; if (f1.in) b.in = f1.in;
  const middle = fresh.slice(1, -1).map((p) => ({ ...p }));
  if (!shape.closed) return { points: [...pts.slice(0, first), a, ...middle, b, ...pts.slice(last + 1)], closed: false };
  // Closed: the run, then the points outside it (from after its last point round to its first).
  const outside: PathPoint[] = [];
  for (let k = (last + 1) % pts.length; k !== first; k = (k + 1) % pts.length) outside.push(pts[k]);
  return { points: [a, ...middle, b, ...outside], closed: true };
}

/** Samples along the whole outline with their place (segment, t) and length so far. */
export interface Sample { p: Vec; seg: number; t: number; s: number }
export function sampleShape(shape: ShapeValue, step: number): Sample[] {
  const pts = shape.points;
  const out: Sample[] = [];
  let s = 0;
  for (let i = 0; i < segCount(shape); i++) {
    const c = segmentCubic(pts, i);
    const len = dist(c[0], c[1]) + dist(c[1], c[2]) + dist(c[2], c[3]);
    const m = Math.max(1, Math.ceil(len / Math.max(step, 1e-6)));
    for (let j = i === 0 ? 0 : 1; j <= m; j++) {
      const p = cubicAt(c, j / m);
      if (out.length) s += dist(out[out.length - 1].p, p);
      out.push({ p, seg: i, t: j / m, s });
    }
  }
  return out;
}

export const shapeLength = (shape: ShapeValue) => { const s = sampleShape(shape, 2); return s.length ? s[s.length - 1].s : 0; };

/** Direction an open path's end points to (going out of the path), from its handle or the points before. */
export function endDirection(pts: PathPoint[], atStart: boolean): Vec {
  const e = atStart ? pts[0] : pts[pts.length - 1];
  const h = atStart ? e.out : e.in;
  if (h && dist(h, e) > 1e-6) return norm(sub(e, h));
  const list = atStart ? pts.slice(1) : pts.slice(0, -1).reverse();
  for (const q of list) {
    const ref = atStart ? q.in ?? q : q.out ?? q;
    if (dist(ref, e) > 1e-6) return norm(sub(e, ref));
  }
  return { x: 0, y: 0 };
}

/** Moves an end point to `to`, its handle moving with it (so the end keeps its direction). */
export function moveEnd(pts: PathPoint[], atStart: boolean, to: Vec): PathPoint[] {
  const out = pts.map((p) => ({ ...p }));
  const i = atStart ? 0 : out.length - 1;
  const e = out[i];
  const d = sub(to, e);
  const h = atStart ? 'out' : 'in';
  if (e[h]) e[h] = { x: r2(e[h]!.x + d.x), y: r2(e[h]!.y + d.y) };
  e.x = r2(to.x); e.y = r2(to.y);
  return out;
}

/** Where the line p + s·d meets the line q + u·e (s along the first), or null when parallel. */
export function lineCross(p: Vec, d: Vec, q: Vec, e: Vec): { s: number; u: number; at: Vec } | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-9) return null;
  const w = sub(q, p);
  const s = (w.x * e.y - w.y * e.x) / den;
  const u = (w.x * d.y - w.y * d.x) / den;
  return { s, u, at: { x: p.x + d.x * s, y: p.y + d.y * s } };
}

// ---------- Cutting stretches out of an outline ----------

/** A closed outline as an open one going once round (the start point repeated at the end). */
export function unroll(s: ShapeValue): PathPoint[] {
  if (!s.closed) return s.points.map((p) => ({ ...p }));
  const first = s.points[0];
  const end: PathPoint = { x: first.x, y: first.y, ...(first.in ? { in: first.in } : {}) };
  const start: PathPoint = { ...first };
  delete start.in;
  return [start, ...s.points.slice(1).map((p) => ({ ...p })), end];
}

/** The part of an open outline between two places (segment, t), as its own points. */
export function piece(pts: PathPoint[], a: { seg: number; t: number }, b: { seg: number; t: number }): PathPoint[] {
  let work = pts;
  // b first (later on the path), then a; same segment: a is re-measured on what is left.
  let ib: number;
  if (b.t >= 1 - 1e-6) ib = b.seg + 1;
  else if (b.t <= 1e-6) ib = b.seg;
  else { work = insertPointAt(work, b.seg, b.t); ib = b.seg + 1; }
  let ia: number;
  // Same segment, b split off first: find a again on what is left by its place (a segment's t
  // is not even along it, so a.t / b.t would be off, most of all on straight segments).
  const at = a.seg === b.seg && b.t > 1e-6 && b.t < 1 - 1e-6 ? paramOf(work, a.seg, cubicAt(segmentCubic(pts, a.seg), a.t)) : a.t;
  if (at >= 1 - 1e-6) ia = a.seg + 1;
  else if (at <= 1e-6) ia = a.seg;
  else { work = insertPointAt(work, a.seg, at); ia = a.seg + 1; ib++; }
  const out = work.slice(ia, ib + 1).map((p) => ({ ...p }));
  if (out.length) { delete out[0].in; delete out[out.length - 1].out; }
  return out;
}


/** The t on segment `seg` nearest to point p (coarse search, then refined). */
function paramOf(pts: PathPoint[], seg: number, p: Vec): number {
  const c = segmentCubic(pts, seg);
  const d2 = (t: number) => { const q = cubicAt(c, t); return (q.x - p.x) ** 2 + (q.y - p.y) ** 2; };
  let best = 0, bd = Infinity;
  for (let k = 0; k <= 64; k++) { const v = d2(k / 64); if (v < bd) { bd = v; best = k / 64; } }
  let lo = Math.max(0, best - 1 / 64), hi = Math.min(1, best + 1 / 64);
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (d2(m1) < d2(m2)) hi = m2; else lo = m1;
  }
  return (lo + hi) / 2;
}
