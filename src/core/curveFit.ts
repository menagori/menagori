// Pencil "Smooth curves": fits cubic Bézier curves to a freehand stroke, the way drawing apps'
// pencils do (after P. J. Schneider, "An Algorithm for Automatically Fitting Digitized Curves",
// Graphics Gems, 1990). Each curve's handles are fitted to the drawn samples (least squares),
// so a long sweep needs one curve, and the result stays within `tol` of what was drawn.
// Sharp turns are found first and become corners (their two handles are independent).

import type { PathPoint, Vec } from './types';

const f = (n: number) => Number(n.toFixed(2));
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const len = (a: Vec) => Math.hypot(a.x, a.y);
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const norm = (a: Vec): Vec => { const l = len(a); return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }; };

type Bez = [Vec, Vec, Vec, Vec];

/** The pencil's Smoothing slider (0…100) as a tolerance in screen pixels: 1 px (faithful) … 12 px (very smooth). */
export const curveTolerance = (slider: number): number => {
  const s = Math.max(0, Math.min(100, slider)) / 100;
  return 1 + 11 * s * s;
};

export interface CurveFitOptions {
  /** The stroke is a loop: the last point joins the first. */
  closed?: boolean;
  /** Art units per screen pixel (1 / zoom), so corner finding feels the same at any zoom. */
  unit?: number;
  /** A turn sharper than this (radians) becomes a corner. Default 65°. */
  cornerAngle?: number;
  /** Even out pointer jitter before fitting (default true). False for exact outlines (fills, merged shapes). */
  smooth?: boolean;
}

/**
 * Fits Bézier curves to `raw` (a pointer stroke in art units) so that none strays more than
 * `tol` (art units) from it. Returns editable points: handles are absolute (`in` / `out`);
 * nearly straight pieces get no handles. A closed result does not repeat its first point.
 */
export function fitCurves(raw: Vec[], tol: number, opts: CurveFitOptions = {}): PathPoint[] {
  const unit = opts.unit ?? 1;
  const closed = !!opts.closed;
  tol = Math.max(tol, 0.05 * unit);
  let pts = dedupe(raw, Math.min(0.5 * unit, tol / 4));
  if (closed && pts.length > 2) {
    // Drop a tail that comes back onto the start, then bridge any gap back to it.
    while (pts.length > 3 && dist(pts[pts.length - 1], pts[0]) < Math.min(0.5 * unit, tol / 4)) pts.pop();
    pts = [...pts, ...bridge(pts[pts.length - 1], pts[0], Math.max(2 * unit, tol))];
  }
  if (pts.length < 2) return pts.map((p) => ({ x: f(p.x), y: f(p.y) }));
  if (pts.length === 2 && !closed) return pts.map((p) => ({ x: f(p.x), y: f(p.y) }));

  const reach = Math.max(8 * unit, 1.5 * tol);
  const cornerAngle = opts.cornerAngle ?? (65 * Math.PI) / 180;
  const passes = opts.smooth === false ? 0 : Math.max(1, Math.min(4, Math.round(tol / unit / 2)));
  const curves: Bez[] = [];

  if (!closed) {
    const cuts = [0, ...findCorners(pts, reach, cornerAngle, false), pts.length - 1];
    for (let c = 0; c + 1 < cuts.length; c++) fitRun(pts.slice(cuts[c], cuts[c + 1] + 1), tol, unit, passes, curves);
    return toPoints(curves, false, tol);
  }

  // Closed: `pts` is the loop without its repeated start (the bridge stops short of it).
  const n = pts.length;
  const cs = findCorners(pts, reach, cornerAngle, true);
  if (!cs.length) {
    // No corners: one smooth loop. Start where the drawing started, with a shared tangent across the seam.
    const loop = smoothRun([...pts, pts[0]], passes, true);
    const t = norm(sub(along(loop, 0, reach / 2, 1), along(loop, loop.length - 1, reach / 2, -1)));
    fitCubic(loop, 0, loop.length - 1, t, mul(t, -1), tol, curves, 0);
    return toPoints(curves, true, tol);
  }
  // Start at a corner so the seam is a corner too.
  const rot = [...pts.slice(cs[0]), ...pts.slice(0, cs[0] + 1)];
  const cuts = [0, ...cs.slice(1).map((i) => (i - cs[0] + n) % n), n];
  for (let c = 0; c + 1 < cuts.length; c++) fitRun(rot.slice(cuts[c], cuts[c + 1] + 1), tol, unit, passes, curves);
  return toPoints(curves, true, tol);
}

function dedupe(raw: Vec[], minStep: number): Vec[] {
  const out: Vec[] = [];
  for (const p of raw) if (!out.length || dist(p, out[out.length - 1]) > minStep) out.push({ x: p.x, y: p.y });
  const end = raw[raw.length - 1];
  if (end && out.length > 1 && (out[out.length - 1].x !== end.x || out[out.length - 1].y !== end.y)) out[out.length - 1] = { x: end.x, y: end.y };
  return out;
}

/** Points along the straight gap from a to b (excluding both ends). */
function bridge(a: Vec, b: Vec, step: number): Vec[] {
  const d = dist(a, b);
  const k = Math.floor(d / step);
  return Array.from({ length: Math.max(0, k) }, (_, i) => add(a, mul(sub(b, a), (i + 1) / (k + 1))));
}

/** Light [1 2 1] smoothing that keeps both ends where they are (or wraps round for a loop). */
function smoothRun(pts: Vec[], passes: number, loop = false): Vec[] {
  let cur = pts;
  for (let k = 0; k < passes && cur.length > 2; k++) {
    const n = cur.length;
    cur = cur.map((p, i) => {
      if (!loop && (i === 0 || i === n - 1)) return p;
      // A loop repeats its start at the end: neighbours wrap past that repeat.
      const prev = cur[i === 0 ? n - 2 : i - 1];
      const next = cur[i === n - 1 ? 1 : i + 1];
      return { x: (prev.x + 2 * p.x + next.x) / 4, y: (prev.y + 2 * p.y + next.y) / 4 };
    });
    if (loop) cur[n - 1] = cur[0];
  }
  return cur;
}

/** The sample about `d` along the stroke from index i, going forward (dir 1) or back (-1). */
function along(pts: Vec[], i: number, d: number, dir: 1 | -1): Vec {
  let acc = 0;
  let j = i;
  while (j + dir >= 0 && j + dir < pts.length) {
    acc += dist(pts[j], pts[j + dir]);
    j += dir;
    if (acc >= d) break;
  }
  return pts[j];
}

/**
 * Indices where the stroke turns sharply: the direction over `reach` before a sample and over
 * `reach` after it differ by more than `angle`, and it is the sharpest spot nearby.
 */
export function findCorners(pts: Vec[], reach: number, angle: number, closed: boolean): number[] {
  const n = pts.length;
  if (n < 3) return [];
  // A loop is checked on three copies end to end, so the seam looks like any other spot.
  const ext = closed ? [...pts, ...pts, ...pts] : pts;
  const off = closed ? n : 0;
  const turn: number[] = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const k = i + off;
    const a = along(ext, k, reach, -1);
    const b = along(ext, k, reach, 1);
    const p = ext[k];
    // Near an open end there is not enough stroke to judge.
    if (!closed && (dist(a, p) < reach * 0.5 || dist(b, p) < reach * 0.5)) continue;
    const u = norm(sub(p, a)), v = norm(sub(b, p));
    turn[i] = Math.acos(Math.max(-1, Math.min(1, dot(u, v))));
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (turn[i] <= angle) continue;
    // The sharpest sample within `reach` along the stroke wins (ties: the first).
    let best = true;
    for (const dir of [-1, 1] as const) {
      let acc = 0;
      for (let s = 1; s < n; s++) {
        const j = i + dir * s;
        const jj = closed ? ((j % n) + n) % n : j;
        if (!closed && (j < 0 || j >= n)) break;
        const prev = closed ? (((j - dir) % n) + n) % n : j - dir;
        acc += dist(pts[jj], pts[prev]);
        if (acc > reach) break;
        if (jj !== i && (turn[jj] > turn[i] || (turn[jj] === turn[i] && jj < i))) { best = false; break; }
      }
      if (!best) break;
    }
    if (best && (closed || (i > 0 && i < n - 1))) out.push(i);
  }
  return out;
}

/** One stretch between two corners (or ends): its end tangents come from the stroke around them. */
function fitRun(run: Vec[], tol: number, unit: number, passes: number, curves: Bez[]): void {
  if (run.length < 2) return;
  const pts = smoothRun(run, passes);
  const n = pts.length;
  if (n === 2 || dist(pts[0], pts[n - 1]) < 1e-9 && n < 4) {
    curves.push(line(pts[0], pts[n - 1]));
    return;
  }
  const d = Math.max(2 * unit, Math.min(2 * tol, chord(pts) / 4));
  const t1 = norm(sub(along(pts, 0, d, 1), pts[0]));
  const t2 = norm(sub(along(pts, n - 1, d, -1), pts[n - 1]));
  fitCubic(pts, 0, n - 1, t1, t2, tol, curves, 0);
}

const chord = (pts: Vec[]) => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i], pts[i - 1]); return s; };
const line = (a: Vec, b: Vec): Bez => [a, add(a, mul(sub(b, a), 1 / 3)), add(a, mul(sub(b, a), 2 / 3)), b];

function fitCubic(d: Vec[], first: number, last: number, t1: Vec, t2: Vec, tol: number, out: Bez[], depth: number): void {
  const nPts = last - first + 1;
  if (nPts === 2) {
    const dd = dist(d[first], d[last]) / 3;
    out.push([d[first], add(d[first], mul(t1, dd)), add(d[last], mul(t2, dd)), d[last]]);
    return;
  }
  let u = chordParams(d, first, last);
  let bez = generate(d, first, last, u, t1, t2);
  let [err, split] = maxError(d, first, last, bez, u);
  const tol2 = tol * tol;
  if (err < tol2) { out.push(bez); return; }
  if (err < tol2 * 16) {
    for (let k = 0; k < 6; k++) {
      const u2 = reparameterize(d, first, u, bez);
      const bez2 = generate(d, first, last, u2, t1, t2);
      const [e2, s2] = maxError(d, first, last, bez2, u2);
      if (e2 < tol2) { out.push(bez2); return; }
      if (e2 >= err) break;
      u = u2; bez = bez2; err = e2; split = s2;
    }
  }
  if (depth > 40) { out.push(bez); return; }
  // Split where the fit is worst, with a tangent there taken from the stroke around it.
  split = Math.max(first + 1, Math.min(last - 1, split));
  const reachD = Math.max(tol, dist(d[split - 1], d[split + 1]) / 2);
  const back = along(d.slice(first, last + 1), split - first, reachD, -1);
  const fwd = along(d.slice(first, last + 1), split - first, reachD, 1);
  let tc = norm(sub(back, fwd));
  if (len(tc) < 0.5) tc = norm(sub(d[split - 1], d[split + 1]));
  fitCubic(d, first, split, t1, tc, tol, out, depth + 1);
  fitCubic(d, split, last, mul(tc, -1), t2, tol, out, depth + 1);
}

function chordParams(d: Vec[], first: number, last: number): number[] {
  const u = [0];
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + dist(d[i], d[i - 1]));
  const total = u[u.length - 1] || 1;
  return u.map((x) => x / total);
}

const B0 = (t: number) => (1 - t) ** 3;
const B1 = (t: number) => 3 * t * (1 - t) ** 2;
const B2 = (t: number) => 3 * t * t * (1 - t);
const B3 = (t: number) => t ** 3;

function at(b: Bez, t: number): Vec {
  return {
    x: B0(t) * b[0].x + B1(t) * b[1].x + B2(t) * b[2].x + B3(t) * b[3].x,
    y: B0(t) * b[0].y + B1(t) * b[1].y + B2(t) * b[2].y + B3(t) * b[3].y,
  };
}

/** Least-squares handle lengths along the given end tangents. */
function generate(d: Vec[], first: number, last: number, u: number[], t1: Vec, t2: Vec): Bez {
  const p0 = d[first], p3 = d[last];
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < u.length; i++) {
    const t = u[i];
    const a0 = mul(t1, B1(t)), a1 = mul(t2, B2(t));
    c00 += dot(a0, a0); c01 += dot(a0, a1); c11 += dot(a1, a1);
    const tmp = sub(d[first + i], add(mul(p0, B0(t) + B1(t)), mul(p3, B2(t) + B3(t))));
    x0 += dot(a0, tmp); x1 += dot(a1, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let al = 0, ar = 0;
  if (Math.abs(det) > 1e-12) {
    al = (x0 * c11 - x1 * c01) / det;
    ar = (c00 * x1 - c01 * x0) / det;
  }
  // A run that comes back to its start (a loop with one corner) has no chord: use its length.
  let poly = 0;
  for (let i = first + 1; i <= last; i++) poly += dist(d[i], d[i - 1]);
  const seg = Math.max(dist(p0, p3), poly / 3);
  const eps = 1e-6 * seg;
  // Degenerate or backwards handles: fall back to a third of the chord (Wu / Barsky heuristic).
  if (al < eps || ar < eps || al > seg * 3 || ar > seg * 3) { al = ar = seg / 3; }
  return [p0, add(p0, mul(t1, al)), add(p3, mul(t2, ar)), p3];
}

function maxError(d: Vec[], first: number, last: number, b: Bez, u: number[]): [number, number] {
  let max = 0;
  let split = Math.floor((first + last) / 2);
  for (let i = first + 1; i < last; i++) {
    const p = at(b, u[i - first]);
    const e = (p.x - d[i].x) ** 2 + (p.y - d[i].y) ** 2;
    if (e >= max) { max = e; split = i; }
  }
  return [max, split];
}

function reparameterize(d: Vec[], first: number, u: number[], b: Bez): number[] {
  const q1: Vec[] = [mul(sub(b[1], b[0]), 3), mul(sub(b[2], b[1]), 3), mul(sub(b[3], b[2]), 3)];
  const q2: Vec[] = [mul(sub(q1[1], q1[0]), 2), mul(sub(q1[2], q1[1]), 2)];
  const d1 = (t: number) => add(add(mul(q1[0], (1 - t) ** 2), mul(q1[1], 2 * t * (1 - t))), mul(q1[2], t * t));
  const d2 = (t: number) => add(mul(q2[0], 1 - t), mul(q2[1], t));
  return u.map((t, k) => {
    const diff = sub(at(b, t), d[first + k]);
    const a = d1(t), c = d2(t);
    const den = dot(a, a) + dot(diff, c);
    if (Math.abs(den) < 1e-12) return t;
    return Math.max(0, Math.min(1, t - dot(diff, a) / den));
  });
}

/** Joins the curves into points; pieces that are as good as straight lose their handles. */
function toPoints(curves: Bez[], closed: boolean, tol: number): PathPoint[] {
  if (!curves.length) return [];
  const flat = curves.map((b) => {
    const ab = sub(b[3], b[0]);
    const l = len(ab);
    if (l < 1e-9) return false;
    const off = (p: Vec) => Math.abs((p.x - b[0].x) * ab.y - (p.y - b[0].y) * ab.x) / l;
    const inside = (p: Vec) => { const s = dot(sub(p, b[0]), ab) / (l * l); return s >= -0.01 && s <= 1.01; };
    return off(b[1]) < tol * 0.25 && off(b[2]) < tol * 0.25 && inside(b[1]) && inside(b[2]);
  });
  const P = (v: Vec): Vec => ({ x: f(v.x), y: f(v.y) });
  const out: PathPoint[] = [];
  curves.forEach((b, k) => {
    if (k === 0) out.push(P(b[0]));
    if (!flat[k]) out[out.length - 1].out = P(b[1]);
    const end: PathPoint = P(b[3]);
    if (!flat[k]) end.in = P(b[2]);
    out.push(end);
  });
  if (closed && out.length > 2) {
    // The last point is the first one again: keep its incoming handle on the first point.
    const end = out.pop()!;
    if (end.in) out[0].in = end.in;
  }
  return out;
}
