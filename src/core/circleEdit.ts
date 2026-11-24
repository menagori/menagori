// The circle editor (Point select → Circles): the round parts of an outline shown as the circles
// they belong to, which can be moved and resized; the outline follows.
// - Rounded corners (a point with a radius): its fillet circle. Resizing sets the radius (as much
//   as fits); moving moves the corner point until the circle is where it was dragged.
// - Arcs (segments whose handles describe a circular arc; neighbours on one circle are one): moving
//   moves the arc's points (its neighbours stay joined: their ends move with them); resizing keeps
//   it tangent to straight lines it runs smoothly into (its ends slide along them), else it grows
//   round its centre. The arc's points stay the same points, so keys and morphs keep working.
// Pure: works on a ShapeValue in the layer's own coordinates.

import { arcHandles, arcRun, segmentArc } from './arcEdit';
import { corners } from './pathPoints';
import type { PathPoint, ShapeValue, Vec } from './types';

export type CircleItem =
  | { kind: 'corner'; index: number; center: Vec; r: number; max: number }
  /** Segments first…first+count−1; `whole`: the whole closed outline is this one circle. */
  | { kind: 'arc'; first: number; count: number; center: Vec; r: number; sweep: number; whole: boolean };

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const len = (a: Vec) => Math.hypot(a.x, a.y);
const norm = (a: Vec): Vec => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const r2 = (v: number) => Math.round(v * 100) / 100;
const rv = (p: Vec): Vec => ({ x: r2(p.x), y: r2(p.y) });

/** A rounded corner's circle (centre, radius as drawn, and the largest radius that fits), or null. */
function cornerCircle(pts: PathPoint[], closed: boolean, i: number): { center: Vec; r: number; max: number } | null {
  const c = corners(pts, closed)[i];
  if (!c?.arc) return null;
  const p = pts[i], n = pts.length;
  const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
  const u1 = norm(sub(prev.out ?? prev, p)), u2 = norm(sub(next.in ?? next, p));
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2))));
  const d = c.arc.r / Math.sin(theta / 2);
  const tMax = Math.min(len(sub(prev, p)), len(sub(next, p))) / 2;
  return { center: add(p, mul(norm(add(u1, u2)), d)), r: c.arc.r, max: tMax * Math.tan(theta / 2) };
}

/** Every round part of the outline, as its circle. */
export function circlesOf(shape: ShapeValue): CircleItem[] {
  const pts = shape.points, n = pts.length;
  const out: CircleItem[] = [];
  if (n < 2) return out;
  pts.forEach((_, i) => {
    if (!pts[i].radius) return;
    const c = cornerCircle(pts, shape.closed, i);
    if (c) out.push({ kind: 'corner', index: i, ...c });
  });
  const segs = shape.closed ? n : n - 1;
  // A closed outline that is one circle all round (a circle drawn as arcs).
  const all = Array.from({ length: segs }, (_, i) => segmentArc(pts, i));
  if (shape.closed && segs >= 2 && all.every((a) => a?.center && Math.abs(a.r - all[0]!.r) < Math.max(0.1, a.r * 0.005) && len(sub(a.center!, all[0]!.center!)) < Math.max(0.1, a.r * 0.005))) {
    out.push({ kind: 'arc', first: 0, count: segs, center: all[0]!.center!, r: all[0]!.r, sweep: all.reduce((t, a) => t + a!.sweep, 0), whole: true });
    return out;
  }
  const taken = new Set<number>();
  for (let i = 0; i < segs; i++) {
    if (taken.has(i)) continue;
    const run = arcRun(pts, shape.closed, i);
    if (!run || run.info.sweep === 0 || !run.info.center) continue;
    let sweep = 0;
    for (let k = 0; k < run.count; k++) { const s = (run.first + k) % segs; taken.add(s); sweep += segmentArc(pts, s)?.sweep ?? 0; }
    out.push({ kind: 'arc', first: run.first, count: run.count, center: run.info.center, r: run.info.r, sweep, whole: false });
  }
  return out;
}

/** The arc's points, in order (first…first+count; on a whole circle the last is the first again). */
function runPoints(item: Extract<CircleItem, { kind: 'arc' }>, n: number): number[] {
  return Array.from({ length: item.count + 1 }, (_, k) => (item.first + k) % n);
}

/** Lays the run's points on a circle from a to b (same point count), with arc handles. */
function layArc(pts: PathPoint[], idx: number[], center: Vec, a: Vec, b: Vec, sweepSign: number, whole: boolean): void {
  const ang = (p: Vec) => Math.atan2(p.y - center.y, p.x - center.x);
  const a0 = ang(a);
  let total = whole ? sweepSign * 2 * Math.PI : ang(b) - a0;
  if (!whole) {
    while (sweepSign > 0 && total <= 0) total += 2 * Math.PI;
    while (sweepSign < 0 && total >= 0) total -= 2 * Math.PI;
  }
  const r = len(sub(a, center));
  const segs = idx.length - 1;
  const spots = idx.map((_, k) => { const t = a0 + (total * k) / segs; return { x: center.x + Math.cos(t) * r, y: center.y + Math.sin(t) * r }; });
  if (!whole) { spots[0] = a; spots[segs] = b; }
  idx.forEach((pi, k) => { if (!(whole && k === segs)) { pts[pi] = { ...pts[pi], ...rv(spots[k]) }; } });
  for (let k = 0; k < segs; k++) {
    const h = arcHandles(pts[idx[k]], pts[idx[k + 1]], total / segs);
    if (!h) continue;
    pts[idx[k]] = { ...pts[idx[k]], out: h.out };
    pts[idx[k + 1]] = { ...pts[idx[k + 1]], in: h.in };
  }
}

/** A straight neighbouring segment the arc runs smoothly into at point `at` (its far point and direction), or null. */
function tangentLine(pts: PathPoint[], closed: boolean, at: number, far: number | null, center: Vec): { p: Vec; d: Vec } | null {
  if (far === null) return null;
  const n = pts.length;
  const a = pts[at], f = pts[far];
  const segIdx = (far + 1) % n === at ? far : at; // the segment between far and at
  if (!closed && (far < 0 || far >= n)) return null;
  const info = segmentArc(pts, segIdx);
  if (!info || info.sweep !== 0) return null;
  const d = norm(sub(a, f));
  // Tangent: the radius at the joint is square to the line.
  if (Math.abs(dot(d, norm(sub(a, center)))) > Math.sin((3 * Math.PI) / 180)) return null;
  return { p: f, d };
}

/** Centre at distance r from line 1 and line 2 on the old centre's side of each (two tangent lines). */
function centreBetween(l1: { p: Vec; d: Vec }, l2: { p: Vec; d: Vec }, old: Vec, r: number): Vec | null {
  const n1 = { x: -l1.d.y, y: l1.d.x }, n2 = { x: -l2.d.y, y: l2.d.x };
  const s1 = Math.sign(dot(sub(old, l1.p), n1)) || 1, s2 = Math.sign(dot(sub(old, l2.p), n2)) || 1;
  const c1 = dot(n1, l1.p) + s1 * r, c2 = dot(n2, l2.p) + s2 * r;
  const det = n1.x * n2.y - n1.y * n2.x;
  if (Math.abs(det) < 1e-6) return null; // parallel lines: no single circle of another size fits both
  return { x: (c1 * n2.y - n1.y * c2) / det, y: (n1.x * c2 - c1 * n2.x) / det };
}

/** Centre at distance r from the line (old centre's side) and r from point q, nearest the old centre. */
function centreLinePoint(l: { p: Vec; d: Vec }, q: Vec, old: Vec, r: number): Vec | null {
  const nrm = { x: -l.d.y, y: l.d.x };
  const s = Math.sign(dot(sub(old, l.p), nrm)) || 1;
  const base = add(l.p, mul(nrm, s * r)); // a point on the offset line
  const w = sub(base, q);
  const b = 2 * dot(w, l.d), c = dot(w, w) - r * r;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const us = [(-b - Math.sqrt(disc)) / 2, (-b + Math.sqrt(disc)) / 2].map((u) => add(base, mul(l.d, u)));
  return us.sort((x, y) => len(sub(x, old)) - len(sub(y, old)))[0];
}

const foot = (l: { p: Vec; d: Vec }, c: Vec): Vec => add(l.p, mul(l.d, dot(sub(c, l.p), l.d)));

/** The outline with a circle resized to radius r. */
export function resizeCircle(shape: ShapeValue, item: CircleItem, r: number): ShapeValue {
  const pts = shape.points.map((p) => ({ ...p }));
  if (item.kind === 'corner') {
    pts[item.index].radius = r2(Math.max(0, Math.min(item.max, r)));
    return { ...shape, points: pts };
  }
  const n = pts.length, rr = Math.max(0.5, r);
  const idx = runPoints(item, n);
  const sign = Math.sign(item.sweep) || 1;
  if (item.whole) {
    const k = rr / item.r;
    const a = add(item.center, mul(sub(pts[idx[0]], item.center), k));
    layArc(pts, idx, item.center, a, a, sign, true);
    return { ...shape, points: pts };
  }
  const A = idx[0], B = idx[idx.length - 1];
  const prevOf = (i: number) => (shape.closed ? (i - 1 + n) % n : i - 1 >= 0 ? i - 1 : null);
  const nextOf = (i: number) => (shape.closed ? (i + 1) % n : i + 1 < n ? i + 1 : null);
  const la = tangentLine(pts, shape.closed, A, prevOf(A), item.center);
  const lb = tangentLine(pts, shape.closed, B, nextOf(B), item.center);
  let c: Vec | null = null, a: Vec | null = null, b: Vec | null = null;
  if (la && lb) { c = centreBetween(la, lb, item.center, rr); if (c) { a = foot(la, c); b = foot(lb, c); } }
  else if (la) { c = centreLinePoint(la, pts[B], item.center, rr); if (c) { a = foot(la, c); b = pts[B]; } }
  else if (lb) { c = centreLinePoint(lb, pts[A], item.center, rr); if (c) { a = pts[A]; b = foot(lb, c); } }
  if (!c || !a || !b) {
    // Grows round its centre: its ends move straight out (or in).
    const k = rr / item.r;
    c = item.center;
    a = add(c, mul(sub(pts[A], c), k));
    b = add(c, mul(sub(pts[B], c), k));
  }
  layArc(pts, idx, c, a, b, sign, false);
  return { ...shape, points: pts };
}

/** The outline with a circle moved by d. */
export function moveCircle(shape: ShapeValue, item: CircleItem, d: Vec): ShapeValue {
  const pts = shape.points.map((p) => ({ ...p }));
  const shift = (p: PathPoint, v: Vec): PathPoint => ({ ...p, ...rv(add(p, v)), ...(p.in ? { in: rv(add(p.in, v)) } : {}), ...(p.out ? { out: rv(add(p.out, v)) } : {}) });
  if (item.kind === 'corner') {
    // Move the corner point until its circle is where it was dragged (its sides turn round their other ends).
    const target = add(item.center, d);
    for (let k = 0; k < 8; k++) {
      const cc = cornerCircle(pts, shape.closed, item.index);
      if (!cc) break;
      const miss = sub(target, cc.center);
      if (len(miss) < 0.01) break;
      pts[item.index] = shift(pts[item.index], miss);
    }
    return { ...shape, points: pts };
  }
  const idx = new Set(runPoints(item, pts.length));
  for (const i of idx) pts[i] = shift(pts[i], d);
  return { ...shape, points: pts };
}

/** Where a circle's resize knob goes: on its rim, on the side away from the outline's middle. */
export function knobOf(item: CircleItem, shape: ShapeValue): Vec {
  const xs = shape.points.map((p) => p.x), ys = shape.points.map((p) => p.y);
  const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  let dir = sub(item.center, mid);
  if (len(dir) < 1e-6) dir = { x: 1, y: 0 };
  // Upper right of that direction, so it is not on top of the outline itself.
  const u = norm(dir);
  const k = norm({ x: u.x + 0.6 * u.y, y: u.y - 0.6 * u.x });
  return add(item.center, mul(k, item.r));
}

