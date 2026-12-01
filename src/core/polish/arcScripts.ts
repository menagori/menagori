// Polish scripts that swap between the two ways a path can draw a rounded corner, without
// changing what it looks like:
// - Radius to arcs: a point with a corner radius becomes two points joined by a real arc (Bézier
//   handles on a circle), placed exactly where the renderer draws the rounded corner (`corners`).
// - Arcs to radius: an arc that leaves and joins its neighbours smoothly becomes one corner point
//   (where the two tangent lines meet) with that radius. Only done when the renderer would draw
//   the same corner again (it is checked with `corners`), so nothing moves.

import type { PathPoint, ShapeValue, Vec } from '../types';
import type { PolishInput, PolishResult, PolishScript } from './types';
import { emptyResult, pathTargets } from './types';
import { dist, insideLasso, lineCross, r2 } from './geometry';
import { corners } from '../pathPoints';
import type { Corner } from '../pathPoints';
import { arcCenter, arcHandles, arcRun, piecesFor, segmentArc, sweepFromStartTangent } from '../arcEdit';

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Vec) => Math.hypot(a.x, a.y);
const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const rot = (a: Vec, t: number): Vec => ({ x: a.x * Math.cos(t) - a.y * Math.sin(t), y: a.x * Math.sin(t) + a.y * Math.cos(t) });
const rv = (v: Vec): Vec => ({ x: r2(v.x), y: r2(v.y) });
/** Same direction, within about a degree. */
const tangent = (u: Vec, v: Vec) => len(u) > 1e-6 && len(v) > 1e-6 && dot(u, v) > 0 && Math.abs(Math.atan2(cross(u, v), dot(u, v))) < Math.PI / 180;

function eachShape(input: PolishInput, fix: (shape: ShapeValue) => ShapeValue | null): PolishResult {
  const res = emptyResult();
  for (const t of pathTargets(input)) {
    const next = fix(t.shape);
    if (next) res.changed.push({ id: t.id, shape: next });
  }
  return res;
}

// ---------- Radius to arcs ----------

/** The rounded corner of point p as an arc chain: entry … exit, with handles on the circle. */
function cornerArc(p: PathPoint, c: Corner): PathPoint[] {
  const entry = rv(c.entry), exit = rv(c.exit);
  const sweep = sweepFromStartTangent(entry, exit, sub(p, entry));
  const pieces = piecesFor(sweep);
  const cc = arcCenter(entry, exit, sweep);
  const chain: PathPoint[] = [{ ...entry }];
  for (let k = 1; k < pieces && cc; k++) {
    const v = rot(sub(entry, cc.center), (sweep * k) / pieces);
    chain.push(rv({ x: cc.center.x + v.x, y: cc.center.y + v.y }));
  }
  chain.push({ ...exit });
  for (let k = 0; k < chain.length - 1; k++) {
    const h = arcHandles(chain[k], chain[k + 1], sweep / pieces);
    if (h) { chain[k].out = h.out; chain[k + 1].in = h.in; }
  }
  if (p.pin) chain[0].pin = p.pin;
  if (p.z !== undefined) for (const q of chain) q.z = p.z;
  return chain;
}

/** Joins two points on the same spot: the first one's `in`, the second one's `out`. */
function merge(a: PathPoint, b: PathPoint): PathPoint {
  const m: PathPoint = { ...b };
  if (a.in) m.in = a.in; else delete m.in;
  if (a.pin && !m.pin) m.pin = a.pin;
  return m;
}

export function radiusToArcs(shape: ShapeValue, inside: (p: Vec) => boolean): ShapeValue | null {
  const pts = shape.points, n = pts.length;
  const cs = corners(pts, shape.closed);
  const rounded = (i: number) => !!cs[i].arc && (shape.closed || (i > 0 && i < n - 1));
  const turn = new Set<number>();
  for (let i = 0; i < n; i++) if (rounded(i) && inside(pts[i])) turn.add(i);
  if (!turn.size) return null;
  // A rounded corner is at most half a side long, measured to the next point. Next to a converted
  // corner that point moves closer (to where the rounding starts), so a neighbour whose rounding
  // no longer fits is converted too; one that still fits keeps its radius, set to the size it is
  // drawn at (it may have been made smaller to fit).
  const side = (k: number, j: number) => dist(pts[k], j === (k + 1) % n ? cs[j].entry : cs[j].exit);
  for (let grew = true; grew;) {
    grew = false;
    for (let k = 0; k < n; k++) {
      if (turn.has(k) || !rounded(k)) continue;
      const t = dist(pts[k], cs[k].entry);
      for (const j of [(k + 1) % n, (k - 1 + n) % n]) {
        if (turn.has(j) && t > side(k, j) / 2 + 1e-6) { turn.add(k); grew = true; break; }
      }
    }
  }
  const resized = (k: number): PathPoint => {
    const p = { ...pts[k] };
    const touches = turn.has((k + 1) % n) || turn.has((k - 1 + n) % n);
    if (touches && rounded(k) && Math.abs((p.radius ?? 0) - cs[k].arc!.r) > 0.01) p.radius = r2(cs[k].arc!.r);
    return p;
  };
  const out: PathPoint[] = [];
  const push = (q: PathPoint) => {
    const last = out[out.length - 1];
    if (last && dist(last, q) < 0.011) out[out.length - 1] = merge(last, q);
    else out.push(q);
  };
  for (let i = 0; i < n; i++) {
    if (!turn.has(i)) { push(resized(i)); continue; }
    for (const q of cornerArc(pts[i], cs[i])) push(q);
  }
  if (shape.closed && out.length > 1 && dist(out[0], out[out.length - 1]) < 0.011) out[0] = merge(out.pop()!, out[0]);
  return { ...shape, points: out };
}

export const radiusToArcsScript: PolishScript = {
  id: 'radius2arc',
  parts: 'each',
  name: 'Radius to arcs',
  tip: 'Rounded corners inside the lasso become real curves (two points and an arc). It looks the same; the curve can then be bent and edited like any other.',
  settings: [],
  run(input) {
    return eachShape(input, (shape) => radiusToArcs(shape, (p) => insideLasso(input.lasso, p)));
  },
};

// ---------- Arcs to radius ----------

interface Candidate {
  /** First and last point of the arc (indices in the original points). */
  a: number; b: number;
  /** The points the arc runs through (a … b). */
  idx: number[];
  corner: Vec; r: number;
  /** The arc starts / ends at a joint shared with another arc (no straight line between). */
  sharedStart: boolean; sharedEnd: boolean;
}

function candidate(pts: PathPoint[], closed: boolean, a: number, count: number, inside: (p: Vec) => boolean): Candidate | null {
  const n = pts.length;
  const b = (a + count) % n;
  if (!closed && (a === 0 || b === n - 1)) return null;
  const idx = Array.from({ length: count + 1 }, (_, k) => (a + k) % n);
  if (!idx.every((k) => inside(pts[k])) || idx.slice(1, -1).some((k) => pts[k].pin)) return null;
  const E = pts[a], X = pts[b];
  const tIn = sub(E.out!, E), tOut = sub(X, X.in!);
  // What the arc meets at each end must run on along its tangent.
  const prev = pts[(a - 1 + n) % n], nxt = pts[(b + 1) % n];
  const before = E.in ? sub(E, E.in) : sub(E, prev.out ?? prev);
  const after = X.out ? sub(X.out, X) : sub(nxt.in ?? nxt, X);
  if (!tangent(before, tIn) || !tangent(tOut, after)) return null;
  // The corner is where the lines meet (the longer neighbouring lines give it more exactly than
  // the short handles), and the radius is the one that puts the rounding at E and X.
  const hit = lineCross(E, before, X, after);
  if (!hit || hit.s <= 0 || hit.u >= 0) return null;
  const P = hit.at;
  const u1 = sub(E, P), u2 = sub(X, P);
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2) / (len(u1) * len(u2)))));
  const r = ((len(u1) + len(u2)) / 2) * Math.tan(theta / 2);
  return { a, b, idx, corner: rv(P), r: r2(r), sharedStart: !!E.in, sharedEnd: !!X.out };
}

function arcCandidates(pts: PathPoint[], closed: boolean, inside: (p: Vec) => boolean): Candidate[] {
  const n = pts.length, segs = closed ? n : n - 1;
  const seen = new Set<number>();
  const found: Candidate[] = [];
  for (let i = 0; i < segs; i++) {
    if (seen.has(i)) continue;
    const info = segmentArc(pts, i);
    if (!info || info.sweep === 0) continue;
    const run = arcRun(pts, closed, i);
    if (!run) continue;
    for (let k = 0; k < run.count; k++) seen.add((run.first + k) % n);
    // Corners turn less than half a circle: a longer run on one circle (two corners that meet,
    // like the ends of a stadium) is split at its points into pieces that do.
    const parts: { first: number; count: number }[] = [];
    let turn = 0, first = run.first, count = 0;
    for (let k = 0; k < run.count; k++) {
      const sw = Math.abs(segmentArc(pts, (run.first + k) % n)!.sweep);
      if (count && turn + sw > Math.PI - 1e-3) { parts.push({ first, count }); first = (run.first + k) % n; count = 0; turn = 0; }
      turn += sw; count++;
    }
    parts.push({ first, count });
    for (const part of parts) {
      const c = candidate(pts, closed, part.first, part.count, inside);
      if (c) found.push(c);
    }
  }
  return found;
}

export function arcsToRadius(shape: ShapeValue, inside: (p: Vec) => boolean): ShapeValue | null {
  const pts = shape.points, n = pts.length;
  if (n < 3) return null;
  let cands = arcCandidates(pts, shape.closed, inside);
  const orig = corners(pts, shape.closed);
  const tol = (r: number) => Math.max(0.05, r * 0.003);
  for (let guard = 0; cands.length && guard < n + 2; guard++) {
    // An arc sharing a joint with another arc needs that one to go too (the joint goes).
    const starts = new Set(cands.map((c) => c.a)), ends = new Set(cands.map((c) => c.b));
    const linked = cands.filter((c) => (!c.sharedStart || ends.has(c.a)) && (!c.sharedEnd || starts.has(c.b)));
    if (linked.length !== cands.length) { cands = linked; continue; }
    // Build: each arc's points become its corner point.
    const byStart = new Map(cands.map((c) => [c.a, c]));
    const gone = new Set<number>();
    for (const c of cands) c.idx.forEach((k) => gone.add(k));
    const out: PathPoint[] = [];
    const from: ({ kept: number } | { cand: Candidate })[] = [];
    // Start the walk at a point that stays or at an arc's start, so no arc is cut in two.
    let start = 0;
    while (start < n && gone.has(start) && !byStart.has(start)) start++;
    if (start >= n) return null;
    for (let s = 0; s < n; s++) {
      const i = (start + s) % n;
      const c = byStart.get(i);
      if (c) {
        const E = pts[c.a];
        const q: PathPoint = { x: c.corner.x, y: c.corner.y, radius: c.r };
        if (E.pin) q.pin = E.pin;
        if (E.z !== undefined) q.z = E.z;
        out.push(q); from.push({ cand: c });
      } else if (!gone.has(i)) { out.push({ ...pts[i] }); from.push({ kept: i }); }
    }
    // Check the renderer draws every corner as before.
    const now = corners(out, shape.closed);
    const bad = new Set<Candidate>();
    from.forEach((f, k) => {
      const c = now[k];
      if ('cand' in f) {
        const E = pts[f.cand.a], X = pts[f.cand.b];
        if (!c.arc || dist(c.entry, E) > tol(f.cand.r) || dist(c.exit, X) > tol(f.cand.r)) bad.add(f.cand);
      } else {
        const o = orig[f.kept];
        if (!!o.arc !== !!c.arc || dist(o.entry, c.entry) > tol(o.arc?.r ?? 0) || dist(o.exit, c.exit) > tol(o.arc?.r ?? 0)) {
          // Blame the arcs next to it.
          for (const d of [-1, 1]) { const g = from[(k + d + from.length) % from.length]; if ('cand' in g) bad.add(g.cand); }
        }
      }
    });
    if (!bad.size) return { ...shape, points: out };
    cands = cands.filter((c) => !bad.has(c));
  }
  return null;
}

export const arcsToRadiusScript: PolishScript = {
  id: 'arc2radius',
  parts: 'each',
  name: 'Arcs to radius',
  tip: 'Round curves inside the lasso that join straight lines smoothly become one corner point with a radius. It looks the same; the corner can then be moved and its radius changed in one place.',
  settings: [],
  run(input) {
    return eachShape(input, (shape) => arcsToRadius(shape, (p) => insideLasso(input.lasso, p)));
  },
};
