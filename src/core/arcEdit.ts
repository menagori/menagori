// Arc-aware editing. Paths stay cubic Béziers (that is what export and morphs need), but a segment
// whose handles describe a circular arc is recognised as one, and edits keep it round:
// moving an end keeps the arc an arc (tangent to what it runs into at its other end, or with the
// same bend), and dragging a segment bends it into an arc through the pointer.
// Neighbouring segments on the same circle count as one arc.

import type { PathPoint, Vec } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Vec) => Math.hypot(a.x, a.y);
const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const rot = (a: Vec, t: number): Vec => ({ x: a.x * Math.cos(t) - a.y * Math.sin(t), y: a.x * Math.sin(t) + a.y * Math.cos(t) });
/** Signed angle from a to b (positive = clockwise on screen, y down). */
const angleBetween = (a: Vec, b: Vec) => Math.atan2(cross(a, b), dot(a, b));

/** Largest sweep one cubic draws accurately (beyond it an arc is split into several). */
export const MAX_PIECE = (120 * Math.PI) / 180; // a single cubic is within 0.15% of the circle

export interface ArcInfo {
  /** Signed sweep angle in radians (positive = turning clockwise on screen). 0 for a line. */
  sweep: number;
  center: Vec | null;
  r: number;
}

const n = (pts: PathPoint[]) => pts.length;
const next = (pts: PathPoint[], i: number) => (i + 1) % n(pts);
const segCount = (pts: PathPoint[], closed: boolean) => (closed ? n(pts) : n(pts) - 1);

/** Handles (out of p0, in of p3) of a circular arc from p0 to p3 with the given signed sweep. */
export function arcHandles(p0: Vec, p3: Vec, sweep: number): { out: Vec; in: Vec } | null {
  const c = sub(p3, p0);
  const L = len(c);
  if (L < 1e-9 || Math.abs(sweep) < 1e-6) return null;
  const r = L / (2 * Math.sin(Math.abs(sweep) / 2));
  const h = (4 / 3) * Math.tan(Math.abs(sweep) / 4) * r;
  const u = { x: c.x / L, y: c.y / L };
  const t0 = rot(u, -sweep / 2), t3 = rot(u, sweep / 2);
  return { out: { x: r2(p0.x + t0.x * h), y: r2(p0.y + t0.y * h) }, in: { x: r2(p3.x - t3.x * h), y: r2(p3.y - t3.y * h) } };
}

/** Centre and radius of the arc from p0 to p3 with this sweep. */
export function arcCenter(p0: Vec, p3: Vec, sweep: number): { center: Vec; r: number } | null {
  const c = sub(p3, p0);
  const L = len(c);
  if (L < 1e-9 || Math.abs(sweep) < 1e-6) return null;
  const r = L / (2 * Math.sin(Math.abs(sweep) / 2));
  const t0 = rot({ x: c.x / L, y: c.y / L }, -sweep / 2);
  const nrm = sweep > 0 ? { x: -t0.y, y: t0.x } : { x: t0.y, y: -t0.x };
  return { center: { x: p0.x + nrm.x * r, y: p0.y + nrm.y * r }, r };
}

/** The sweep of the arc from p0 to p3 that leaves p0 in direction t (unit or not). */
export function sweepFromStartTangent(p0: Vec, p3: Vec, t: Vec): number {
  return 2 * angleBetween(t, sub(p3, p0));
}

/** The sweep of the arc from p0 to p3 that arrives at p3 in direction t. */
export function sweepFromEndTangent(p0: Vec, p3: Vec, t: Vec): number {
  return 2 * angleBetween(sub(p3, p0), t);
}

/** The sweep of the arc from p0 through q to p3 (0 when q is on the chord). */
export function sweepThrough(p0: Vec, q: Vec, p3: Vec): number {
  const c = sub(p3, p0);
  const side = cross(c, sub(q, p0));
  const a = sub(p0, q), b = sub(p3, q);
  if (len(a) < 1e-9 || len(b) < 1e-9 || Math.abs(side) < 1e-9) return 0;
  const inscribed = Math.abs(angleBetween(a, b)); // angle p0-q-p3
  return -Math.sign(side) * 2 * (Math.PI - inscribed);
}

/**
 * What segment i (from point i to the next) is: a line (sweep 0), a circular arc, or null for
 * any other curve. Segments whose ends have a corner radius are not counted.
 */
export function segmentArc(pts: PathPoint[], i: number): ArcInfo | null {
  const a = pts[i], b = pts[next(pts, i)];
  if (!a || !b || a.radius || b.radius) return null;
  const c = sub(b, a);
  const L = len(c);
  if (L < 1e-6) return null;
  const c1 = a.out ?? a, c2 = b.in ?? b;
  const tol = Math.max(0.06, L * 0.004);
  // Straight: both handles lie on the chord, inside it.
  const onChord = (p: Vec) => Math.abs(cross(c, sub(p, a))) / L < tol && dot(sub(p, a), c) >= -tol * L && dot(sub(p, b), c) <= tol * L;
  if (onChord(c1) && onChord(c2)) return { sweep: 0, center: null, r: Infinity };
  const t0 = sub(c1, a);
  if (len(t0) < 1e-6) return null;
  const sweep = sweepFromStartTangent(a, b, t0);
  if (Math.abs(sweep) < 1e-4 || Math.abs(sweep) > 1.9 * Math.PI) return null;
  const h = arcHandles(a, b, sweep);
  if (!h || len(sub(h.out, c1)) > tol || len(sub(h.in, c2)) > tol) return null;
  const cc = arcCenter(a, b, sweep)!;
  return { sweep, center: cc.center, r: cc.r };
}

const sameCircle = (x: ArcInfo | null, y: ArcInfo | null) =>
  !!x && !!y && x.center && y.center && Math.sign(x.sweep) === Math.sign(y.sweep) &&
  Math.abs(x.r - y.r) < Math.max(0.1, x.r * 0.005) && len(sub(x.center, y.center)) < Math.max(0.1, x.r * 0.005);

/** Direction of travel along segment i as it leaves its start point (null if it has no length). */
function startDir(pts: PathPoint[], i: number): Vec | null {
  const a = pts[i], b = pts[next(pts, i)];
  for (const p of [a.out, b.in, b]) if (p && len(sub(p, a)) > 1e-6) return sub(p, a);
  return null;
}
/** Direction of travel along segment i as it arrives at its end point. */
function endDir(pts: PathPoint[], i: number): Vec | null {
  const a = pts[i], b = pts[next(pts, i)];
  for (const p of [b.in, a.out, a]) if (p && len(sub(b, p)) > 1e-6) return sub(b, p);
  return null;
}
const parallel = (u: Vec | null, v: Vec | null) => !!u && !!v && dot(u, v) > 0 && Math.abs(angleBetween(u, v)) < (2.5 * Math.PI) / 180;

/** A run of segments on one circle: segments first..first+count-1 (indices wrap on closed paths). */
export interface ArcRun { first: number; count: number; info: ArcInfo }

/**
 * The run of same-circle arc segments around segment i. It never passes a point in `stops`
 * and never takes a whole closed loop (then it is just segment i).
 */
export function arcRun(pts: PathPoint[], closed: boolean, i: number, stops: Set<number> = new Set()): ArcRun | null {
  const info = segmentArc(pts, i);
  if (!info) return null;
  if (info.sweep === 0) return { first: i, count: 1, info };
  const segs = segCount(pts, closed);
  let first = i, count = 1;
  // Backwards.
  while (count < segs) {
    const prev = closed ? (first - 1 + segs) % segs : first - 1;
    if (prev < 0 || stops.has(first) || !sameCircle(info, segmentArc(pts, prev))) break;
    first = prev; count++;
  }
  // Forwards.
  while (count < segs) {
    const last = (first + count - 1) % n(pts);
    const nx = closed ? (last + 1) % segs : last + 1;
    const joint = next(pts, last);
    if (nx >= segs || stops.has(joint) || !sameCircle(info, segmentArc(pts, nx))) break;
    count++;
  }
  if (closed && count >= segs) return { first: i, count: 1, info };
  const sweep = Array.from({ length: count }, (_, k) => segmentArc(pts, (first + k) % n(pts))!.sweep).reduce((s, x) => s + x, 0);
  return { first, count, info: { ...info, sweep } };
}

/**
 * Lays an arc with the given total sweep over the run of `count` segments starting at point
 * `first`, as `pieces` segments (the run's inner points are placed, added or removed as needed).
 * Returns the new points and the index of the run's start point in them.
 */
function layArc(pts: PathPoint[], first: number, count: number, sweep: number, pieces: number): { pts: PathPoint[]; start: number } {
  const N = n(pts);
  const a = first, b = (first + count) % N;
  const p0 = pts[a], p3 = pts[b];
  const cc = arcCenter(p0, p3, sweep);
  const piece = sweep / pieces;
  const chain: PathPoint[] = [{ ...p0 }];
  for (let k = 1; k < pieces; k++) {
    const old = pieces === count ? pts[(a + k) % N] : undefined;
    const v = cc ? rot(sub(p0, cc.center), piece * k) : { x: 0, y: 0 };
    const q: PathPoint = cc ? { x: r2(cc.center.x + v.x), y: r2(cc.center.y + v.y) } : { x: r2(p0.x + ((p3.x - p0.x) * k) / pieces), y: r2(p0.y + ((p3.y - p0.y) * k) / pieces) };
    if (old?.pin) q.pin = old.pin;
    chain.push(q);
  }
  chain.push({ ...p3 });
  for (let k = 0; k < chain.length - 1; k++) {
    const h = arcHandles(chain[k], chain[k + 1], piece);
    if (h) { chain[k].out = h.out; chain[k + 1].in = h.in; } else { delete chain[k].out; delete chain[k + 1].in; }
  }
  if (pieces === count) {
    // Same number of points: replace in place, so no index changes.
    const out = pts.slice();
    chain.forEach((p, k) => { out[(a + k) % N] = p; });
    return { pts: out, start: a };
  }
  if (a + count < N) return { pts: [...pts.slice(0, a), ...chain, ...pts.slice(a + count + 1)], start: a };
  if (a + count === N) {
    // The run ends at point 0 (closing segment).
    const out = [...pts.slice(0, a), ...chain.slice(0, -1)];
    out[0] = chain[chain.length - 1];
    return { pts: out, start: a };
  }
  // The run passes point 0: start the list at the run instead.
  const rotated = [...pts.slice(a), ...pts.slice(0, a)];
  return layArc(rotated, 0, count, sweep, pieces);
}

/** Pieces needed for a sweep. */
export const piecesFor = (sweep: number) => Math.max(1, Math.ceil(Math.abs(sweep) / MAX_PIECE - 1e-9));

/** Makes the handle on the far side of point p (opposite to `dir`) point away along dir, keeping its length. */
function alignOpposite(p: PathPoint, side: 'in' | 'out', dir: Vec) {
  const h = p[side];
  if (!h) return;
  const l = len(sub(h, p));
  const d = len(dir) || 1;
  // `dir` is the direction of travel through p: an `in` handle sits behind p, an `out` handle ahead.
  const s = side === 'in' ? -1 : 1;
  p[side] = { x: r2(p.x + (s * dir.x * l) / d), y: r2(p.y + (s * dir.y * l) / d) };
}

/**
 * After points were moved (`moved` = their indices; `next` = the points after the move, same
 * count as `original`), reshapes the arcs that touch a moved point so they stay circular:
 * - an arc with one end fixed stays tangent to what it joins there (if the join was smooth),
 *   otherwise it keeps its bend (sweep);
 * - an arc with both ends moved keeps its bend;
 * - same-circle runs reshape as one arc (their inner points move along).
 * A moved point that was smooth turns its other handle to stay smooth.
 */
export function reshapeArcs(original: PathPoint[], moved: PathPoint[], closed: boolean, movedIdx: Iterable<number>): PathPoint[] {
  const mv = new Set(movedIdx);
  if (!mv.size || n(original) < 2) return moved;
  const segs = segCount(original, closed);
  const N = n(original);
  const runs: ArcRun[] = [];
  const taken = new Set<number>();
  let pts = moved.map((p) => ({ ...p }));
  // A single moved point inside a run of one circle (its ends staying put): the run becomes the
  // arc through its ends and the moved point, which stays where it was put.
  for (let i = 0; i < segs; i++) {
    if (taken.has(i)) continue;
    const run = arcRun(original, closed, i);
    if (!run || run.info.sweep === 0 || run.count < 2) continue;
    const a = run.first, b = (run.first + run.count) % N;
    if (mv.has(a) || mv.has(b)) continue;
    const inner = Array.from({ length: run.count - 1 }, (_, k) => (a + 1 + k) % N);
    const movedInner = inner.filter((k) => mv.has(k));
    if (movedInner.length !== 1) continue;
    const m = movedInner[0];
    const before = (m - a + N) % N; // segments from a to m
    const total = sweepThrough(pts[a], pts[m], pts[b]);
    const cc = total ? arcCenter(pts[a], pts[b], total) : null;
    if (!cc) continue;
    let first = angleBetween(sub(pts[a], cc.center), sub(pts[m], cc.center));
    if (Math.sign(first) !== Math.sign(total)) first += Math.sign(total) * 2 * Math.PI;
    if (Math.abs(first) >= Math.abs(total)) continue;
    pts = layArc(pts, a, before, first, before).pts;
    pts = layArc(pts, m, run.count - before, total - first, run.count - before).pts;
    for (let k = 0; k < run.count; k++) taken.add((a + k) % N);
  }
  // Runs on the original that touch a moved point at an end (inner points stop runs).
  for (let i = 0; i < segs; i++) {
    if (taken.has(i)) continue;
    const run = arcRun(original, closed, i, mv);
    if (!run) continue;
    for (let k = 0; k < run.count; k++) taken.add((run.first + k) % N);
    if (run.info.sweep === 0) continue;
    const a = run.first, b = (run.first + run.count) % N;
    if (!mv.has(a) && !mv.has(b)) continue;
    runs.push(run);
  }
  if (!runs.length && !taken.size) return moved;
  // Runs keep their piece count here, so indices never change.
  const reshapedAt = new Map<number, { side: 'in' | 'out'; dir: Vec }>(); // moved point → the handle side the arc owns
  for (const run of runs) {
    const a = run.first, b = (run.first + run.count) % N;
    const p0 = pts[a], p3 = pts[b];
    let sweep = run.info.sweep;
    const fixedStart = !mv.has(a) && mv.has(b), fixedEnd = mv.has(a) && !mv.has(b);
    if (fixedStart) {
      // Did the arc leave point a smoothly from the segment before it?
      const before = closed ? (a - 1 + segs) % segs : a - 1;
      const tArc = startDir(original, a);
      if (before >= 0 && before !== a + run.count - 1 && parallel(endDir(original, before), tArc)) sweep = sweepFromStartTangent(p0, p3, tArc!);
    } else if (fixedEnd) {
      const lastSeg = (a + run.count - 1) % N;
      const after = closed ? b % segs : b;
      const tArc = endDir(original, lastSeg);
      if (after < segs && after !== a && parallel(startDir(original, after), tArc)) sweep = sweepFromEndTangent(p0, p3, tArc!);
    }
    if (Math.abs(sweep) > 1.95 * Math.PI) sweep = Math.sign(sweep) * 1.95 * Math.PI;
    pts = layArc(pts, a, run.count, sweep, run.count).pts;
    const cc = arcHandles(pts[a], pts[(a + 1) % N], sweep / run.count);
    if (mv.has(a) && cc) reshapedAt.set(a, { side: 'out', dir: sub(cc.out, pts[a]) });
    const lb = (a + run.count - 1) % N;
    const ce = arcHandles(pts[lb], pts[b], sweep / run.count);
    if (mv.has(b) && ce) reshapedAt.set(b, { side: 'in', dir: sub(pts[b], ce.in) });
  }
  // Moved points that were smooth: the handle on the other side follows the arc's new tangent,
  // unless that side was reshaped too.
  for (const [i, r] of reshapedAt) {
    const o = original[i];
    if (!o.in || !o.out) continue;
    if (!parallel(sub(o, o.in), sub(o.out, o))) continue;
    const otherSide = r.side === 'out' ? 'in' : 'out';
    const otherSeg = otherSide === 'in' ? (closed ? (i - 1 + N) % N : i - 1) : i;
    if (otherSeg < 0 || otherSeg >= segs) continue;
    if (runs.some((run) => Array.from({ length: run.count }, (_, k) => (run.first + k) % N).includes(otherSeg))) continue;
    alignOpposite(pts[i], otherSide, r.dir);
  }
  return pts;
}

/**
 * Bends a run of segments (one segment or a same-circle run) into one circular arc with the
 * given sweep; 0 makes it straight. Big sweeps are split into several points. Smooth ends stay
 * smooth (their other handles turn along).
 */
export function bendRun(pts: PathPoint[], run: { first: number; count: number }, sweep: number): PathPoint[] {
  const N = n(pts);
  const a = run.first, b = (run.first + run.count) % N;
  const pieces = sweep === 0 ? 1 : piecesFor(sweep);
  const o0 = pts[a], o3 = pts[b];
  const smooth0 = !!(o0.in && o0.out && parallel(sub(o0, o0.in), sub(o0.out, o0)));
  const smooth3 = !!(o3.in && o3.out && parallel(sub(o3, o3.in), sub(o3.out, o3)));
  const { pts: out, start } = layArc(pts, a, run.count, sweep, pieces);
  const M = n(out);
  const P0 = out[start], P3 = out[(start + pieces) % M];
  if (sweep === 0) {
    delete P0.out; delete P3.in;
    if (smooth0) alignOpposite(P0, 'in', sub(P3, P0));
    if (smooth3) alignOpposite(P3, 'out', sub(P3, P0));
    return out;
  }
  if (smooth0 && P0.out) alignOpposite(P0, 'in', sub(P0.out, P0));
  if (smooth3 && P3.in) alignOpposite(P3, 'out', sub(P3, P3.in));
  return out;
}

/** Sagitta (bulge height) of an arc with this chord length and sweep. */
export const sagitta = (chord: number, sweep: number) => (chord / 2) * Math.tan(Math.abs(sweep) / 4);

/**
 * The sweeps a bend can snap to for a run: straight, and tangent to the segment before / after
 * (when there is one). Each with a label.
 */
export function bendSnaps(pts: PathPoint[], closed: boolean, run: { first: number; count: number }): { sweep: number; label: string }[] {
  const N = n(pts), segs = segCount(pts, closed);
  const a = run.first, b = (run.first + run.count) % N;
  const p0 = pts[a], p3 = pts[b];
  const out: { sweep: number; label: string }[] = [{ sweep: 0, label: 'straight' }];
  const before = closed ? (a - 1 + segs) % segs : a - 1;
  const after = closed ? b % segs : b;
  const inRun = (s: number) => Array.from({ length: run.count }, (_, k) => (a + k) % N).includes(s);
  if (before >= 0 && !inRun(before)) { const t = endDir(pts, before); if (t) out.push({ sweep: sweepFromStartTangent(p0, p3, t), label: 'tangent' }); }
  if (after < segs && !inRun(after)) { const t = startDir(pts, after); if (t) out.push({ sweep: sweepFromEndTangent(p0, p3, t), label: 'tangent' }); }
  return out;
}

/**
 * Bends a free curve segment i so the spot at t follows a move by d: both handles shift
 * (created at the ends when missing). Smooth ends stay smooth.
 */
export function bendCurve(pts: PathPoint[], i: number, t: number, d: Vec): PathPoint[] {
  const out = pts.map((p) => ({ ...p }));
  const j = next(pts, i);
  const a = out[i], b = out[j];
  const tt = Math.min(0.85, Math.max(0.15, t));
  const k = 1 / (3 * tt * (1 - tt));
  const o0 = pts[i], o3 = pts[j];
  const smooth0 = !!(o0.in && o0.out && parallel(sub(o0, o0.in), sub(o0.out, o0)));
  const smooth3 = !!(o3.in && o3.out && parallel(sub(o3, o3.in), sub(o3.out, o3)));
  const c1 = o0.out ?? o0, c2 = o3.in ?? o3;
  a.out = { x: r2(c1.x + d.x * k), y: r2(c1.y + d.y * k) };
  b.in = { x: r2(c2.x + d.x * k), y: r2(c2.y + d.y * k) };
  delete a.radius; delete b.radius;
  if (smooth0) alignOpposite(a, 'in', sub(a.out, a));
  if (smooth3) alignOpposite(b, 'out', sub(b, b.in));
  return out;
}
