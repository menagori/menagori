// Editable paths: points with corner radius and optional Bézier handles.
// pointsToD() turns them into SVG path data for display and export.

import type { ArrowMode, PathPoint, Vec } from './types';
import { curveTolerance, fitCurves } from './curveFit';

const f = (n: number) => Number(n.toFixed(2));
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const len = (a: Vec) => Math.hypot(a.x, a.y);
const norm = (a: Vec): Vec => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const pt = (v: Vec) => `${f(v.x)} ${f(v.y)}`;

export interface Corner { entry: Vec; exit: Vec; arc?: { r: number; sweep: 0 | 1 } }

export function corners(points: PathPoint[], closed: boolean): Corner[] {
  const n = points.length;
  return points.map((p, i) => {
    const plain = { entry: p, exit: p };
    const r = p.radius ?? 0;
    if (r <= 0 || p.in || p.out) return plain;
    if (!closed && (i === 0 || i === n - 1)) return plain;
    if (n < 3 && closed) return plain;
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const a = prev.out ?? prev;
    const b = next.in ?? next;
    const u1 = norm(sub(a, p));
    const u2 = norm(sub(b, p));
    const cos = Math.min(1, Math.max(-1, u1.x * u2.x + u1.y * u2.y));
    const theta = Math.acos(cos);
    if (theta < 1e-3 || theta > Math.PI - 1e-3) return plain;
    const tanHalf = Math.tan(theta / 2);
    let t = r / tanHalf;
    const tMax = Math.min(len(sub(prev, p)), len(sub(next, p))) / 2;
    if (t > tMax) t = tMax;
    if (t < 1e-3) return plain;
    const rEff = t * tanHalf;
    const sweep: 0 | 1 = cross(mul(u1, -1), u2) > 0 ? 1 : 0;
    return { entry: add(p, mul(u1, t)), exit: add(p, mul(u2, t)), arc: { r: rEff, sweep } };
  });
}

function arrowHead(tip: Vec, from: Vec, size: number): string {
  const dir = norm(sub(tip, from));
  const back = sub(tip, mul(dir, size));
  const perp = { x: -dir.y, y: dir.x };
  const a = add(back, mul(perp, size * 0.6));
  const b = sub(back, mul(perp, size * 0.6));
  return ` M${pt(a)} L${pt(tip)} L${pt(b)}`;
}

/** SVG path data for a list of points. Rounded corners become arcs, handles become cubic curves. */
export function pointsToD(points: PathPoint[], closed: boolean, arrow: ArrowMode = 'none', strokeWidth = 2): string {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) return `M${pt(points[0])}`;
  const c = corners(points, closed);
  let d = `M${pt(c[0].exit)}`;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const A = points[i];
    const B = points[j];
    const S = c[i].exit;
    const E = c[j].entry;
    if (A.out || B.in) d += ` C${pt(A.out ?? S)} ${pt(B.in ?? E)} ${pt(E)}`;
    else d += ` L${pt(E)}`;
    const arc = c[j].arc;
    if (arc && (closed || j !== n - 1)) d += ` A${f(arc.r)} ${f(arc.r)} 0 0 ${arc.sweep} ${pt(c[j].exit)}`;
  }
  if (closed) d += ' Z';
  if (!closed && arrow !== 'none') {
    const size = Math.max(8, strokeWidth * 3);
    const last = points[n - 1];
    const first = points[0];
    if (arrow === 'end' || arrow === 'both') d += arrowHead(last, last.in ?? points[n - 2], size);
    if (arrow === 'start' || arrow === 'both') d += arrowHead(first, first.out ?? points[1], size);
  }
  return d;
}

// ---------- Shape builders ----------

export function rectPoints(x: number, y: number, w: number, h: number, radius = 0): PathPoint[] {
  const r = radius > 0 ? radius : undefined;
  return [
    { x, y, radius: r },
    { x: x + w, y, radius: r },
    { x: x + w, y: y + h, radius: r },
    { x, y: y + h, radius: r },
  ];
}

export function polygonPoints(cx: number, cy: number, rx: number, ry: number, sides: number, radius = 0): PathPoint[] {
  const out: PathPoint[] = [];
  const s = Math.max(3, Math.round(sides));
  for (let i = 0; i < s; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / s;
    out.push({ x: f(cx + Math.cos(a) * rx), y: f(cy + Math.sin(a) * ry), radius: radius > 0 ? radius : undefined });
  }
  return out;
}

export function starPoints(cx: number, cy: number, rx: number, ry: number, count: number, innerRatio: number, radius = 0): PathPoint[] {
  const out: PathPoint[] = [];
  const c = Math.max(3, Math.round(count));
  for (let i = 0; i < c * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / c;
    const k = i % 2 === 0 ? 1 : innerRatio;
    out.push({ x: f(cx + Math.cos(a) * rx * k), y: f(cy + Math.sin(a) * ry * k), radius: radius > 0 ? radius : undefined });
  }
  return out;
}

export function pointsBBox(points: PathPoint[]): { x: number; y: number; width: number; height: number } {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of points) {
    for (const v of [p, p.in, p.out]) {
      if (!v) continue;
      x1 = Math.min(x1, v.x); y1 = Math.min(y1, v.y); x2 = Math.max(x2, v.x); y2 = Math.max(y2, v.y);
    }
  }
  if (x1 === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function translatePoints(points: PathPoint[], dx: number, dy: number): PathPoint[] {
  const m = (v?: Vec) => (v ? { x: f(v.x + dx), y: f(v.y + dy) } : undefined);
  return points.map((p) => ({ ...p, x: f(p.x + dx), y: f(p.y + dy), in: m(p.in), out: m(p.out) }));
}

// ---------- Pencil ----------

/** Ramer–Douglas–Peucker simplification. */
export function simplify(points: Vec[], epsilon: number): Vec[] {
  if (points.length < 3) return points.slice();
  const distToSeg = (p: Vec, a: Vec, b: Vec) => {
    const ab = sub(b, a);
    const l2 = ab.x * ab.x + ab.y * ab.y;
    if (l2 === 0) return len(sub(p, a));
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2));
    return len(sub(p, add(a, mul(ab, t))));
  };
  let maxD = 0, idx = 0;
  const last = points.length - 1;
  for (let i = 1; i < last; i++) {
    const d = distToSeg(points[i], points[0], points[last]);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= epsilon) return [points[0], points[last]];
  const left = simplify(points.slice(0, idx + 1), epsilon);
  const right = simplify(points.slice(idx), epsilon);
  return [...left.slice(0, -1), ...right];
}

/** Gives every point smooth handles (Catmull-Rom style). */
export function smoothPoints(points: Vec[], closed: boolean): PathPoint[] {
  const n = points.length;
  const k = 1 / 6;
  return points.map((p, i) => {
    const hasPrev = closed || i > 0;
    const hasNext = closed || i < n - 1;
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const a = hasPrev ? prev : p;
    const b = hasNext ? next : p;
    const t = mul(sub(b, a), k);
    const out: PathPoint = { x: f(p.x), y: f(p.y) };
    if (hasPrev && n > 2) out.in = { x: f(p.x - t.x), y: f(p.y - t.y) };
    if (hasNext && n > 2) out.out = { x: f(p.x + t.x), y: f(p.y + t.y) };
    return out;
  });
}

export type PencilMode = 'curves' | 'radius';

/** What the pencil records: pointer positions, plus Space ('corner') and Backspace ('undo') presses. */
export type StrokeEvent = Vec | 'corner' | 'undo';
export const isPoint = (e: StrokeEvent): e is Vec => typeof e === 'object';

/**
 * Splits a freehand stroke at the points placed with Space.
 * Backspace erases back to the last placed point; pressed again, it removes that point too.
 * Each segment starts where the previous one ended.
 */
export function strokeSegments(events: StrokeEvent[]): Vec[][] {
  const segs: Vec[][] = [[]];
  for (const ev of events) {
    const cur = segs[segs.length - 1];
    if (ev === 'corner') {
      const last = cur[cur.length - 1];
      if (last && cur.length > 1) segs.push([last]);
    } else if (ev === 'undo') {
      if (cur.length > 1) cur.splice(1); // erase back to the segment start
      else if (segs.length > 1) segs.pop(); // remove the placed point itself
    } else {
      cur.push(ev);
    }
  }
  return segs.filter((s) => s.length > 0);
}

export interface PencilOptions {
  /** Art units per screen pixel (1 / zoom). Smoothing is measured on screen. Default 1. */
  unit?: number;
  /** Close the path (true), keep it open (false), or close it when its ends meet (undefined). */
  close?: boolean;
  /** For `close: undefined`: how near (screen pixels) the ends must be. 0 never closes. Default 12. */
  closeDist?: number;
}

/** A stroke that closes by itself: long enough and ending within `d` of its start. */
const endsMeet = (pts: Vec[], d: number) => d > 0 && pts.length > 8 && len(sub(pts[0], pts[pts.length - 1])) < d;

/**
 * Turns a freehand stroke into an editable path. smoothing: 0 (faithful) … 100 (very smooth).
 * "Smooth curves" fits Bézier curves to the stroke (see curveFit.ts); "Points with radius"
 * keeps the stroke's main points and rounds them. Points placed with Space stay where they are,
 * as sharp corners.
 */
export function pencilToPath(events: StrokeEvent[], mode: PencilMode, smoothing: number, opts: PencilOptions = {}): { points: PathPoint[]; closed: boolean } {
  const segs = strokeSegments(events);
  if (segs.length > 1) return pencilSegmentsToPath(segs, mode, smoothing, opts);
  return pencilStrokeToPath(segs[0] ?? [], mode, smoothing, opts);
}

/** Point-thinning tolerance for "Points with radius", in screen pixels. */
const radiusEps = (s: number) => 0.6 + (s / 100) * 7;

function pencilSegmentsToPath(segs: Vec[][], mode: PencilMode, smoothing: number, opts: PencilOptions): { points: PathPoint[]; closed: boolean } {
  const s = Math.max(0, Math.min(100, smoothing));
  const unit = opts.unit ?? 1;
  const all = segs.flat();
  const meetD = (opts.closeDist ?? 12) * unit;
  const closed = opts.close ?? endsMeet(all, meetD);
  const out: PathPoint[] = [];
  segs.forEach((seg, si) => {
    let pts: PathPoint[];
    if (mode === 'curves') pts = seg.length > 1 ? fitCurves(seg, curveTolerance(s) * unit, { unit }) : seg.map((p) => ({ x: f(p.x), y: f(p.y) }));
    else pts = (seg.length > 1 ? simplify(seg, radiusEps(s) * unit) : seg).map((p) => ({ x: f(p.x), y: f(p.y), radius: 2 + (s / 100) * 60 }));
    if (si > 0) {
      // Shared with the previous segment's end: a placed point is a corner, each side keeps its own handle.
      const join = out[out.length - 1];
      if (pts[0]?.out) join.out = pts[0].out;
      pts = pts.slice(1);
    }
    out.push(...pts);
  });
  // Placed points (segment joins) are sharp: no rounding there.
  if (mode === 'radius') {
    let idx = 0;
    segs.forEach((seg, si) => {
      idx += (seg.length > 1 ? simplify(seg, radiusEps(s) * unit) : seg).length - 1;
      if (si < segs.length - 1 && out[idx]) delete out[idx].radius;
    });
  }
  return closeUp(out, closed, Math.max(meetD, 1e-6));
}

/** A closed path does not repeat its first point: a last point on (or near) it is dropped, its incoming handle kept. */
function closeUp(out: PathPoint[], closed: boolean, near: number): { points: PathPoint[]; closed: boolean } {
  if (!closed || out.length < 3) return { points: out, closed: false };
  const first = out[0], last = out[out.length - 1];
  if (out.length > 3 && len(sub(first, last)) < near) {
    out.pop();
    if (last.in) first.in = last.in;
  }
  return { points: out, closed: true };
}

function pencilStrokeToPath(raw: Vec[], mode: PencilMode, smoothing: number, opts: PencilOptions): { points: PathPoint[]; closed: boolean } {
  const s = Math.max(0, Math.min(100, smoothing));
  const unit = opts.unit ?? 1;
  const pts = raw.filter((p, i) => i === 0 || len(sub(p, raw[i - 1])) > 0.5 * unit);
  if (pts.length < 2) return { points: pts.map((p) => ({ x: f(p.x), y: f(p.y) })), closed: false };
  const meetD = (opts.closeDist ?? 12) * unit;
  const closed = (opts.close ?? endsMeet(pts, meetD)) && pts.length > 2;
  if (mode === 'curves') {
    const points = fitCurves(pts, curveTolerance(s) * unit, { closed, unit });
    return { points, closed: closed && points.length >= 2 };
  }
  let simple = simplify(pts, radiusEps(s) * unit);
  if (closed && simple.length > 3 && len(sub(simple[0], simple[simple.length - 1])) < Math.max(meetD, radiusEps(s) * unit * 2)) simple = simple.slice(0, -1);
  const radius = 2 + (s / 100) * 60;
  return { points: simple.map((p) => ({ x: f(p.x), y: f(p.y), radius })), closed: closed && simple.length >= 3 };
}

// ---------- Importing path data ----------

/**
 * Converts SVG path data into editable points.
 * Supports M L H V C S Q T A Z (absolute and relative) and one subpath; arcs become cubic
 * segments (one per quarter turn at most). Returns null for compound paths, which stay as plain
 * path data for now.
 */
export function parsePathData(d: string): { points: PathPoint[]; closed: boolean } | null {
  const all = parseSubpaths(d);
  return all && all.length === 1 ? all[0] : null;
}

/**
 * Every part of SVG path data as its own outline (a path with holes or several pieces gives one
 * per part), or null when the data can't be read. Same commands as parsePathData.
 */
export function parseSubpaths(d: string): { points: PathPoint[]; closed: boolean }[] | null {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return null;
  const parts: { points: PathPoint[]; closed: boolean }[] = [];
  let pts: PathPoint[] = [];
  let i = 0;
  let cmd = '';
  let cur: Vec = { x: 0, y: 0 };
  let start: Vec = { x: 0, y: 0 };
  let lastCtrl: Vec | null = null;
  let lastQuad: Vec | null = null;
  let closed = false;
  const finish = () => {
    if (!pts.length) return;
    // A closing segment that returns exactly to the start: merge the duplicate point. Data like
    // "… C … P L P Z" returns twice (a curve, then a line of no length): both go, and the
    // curve's handle moves to the first point.
    while (closed && pts.length > 1) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      if (Math.abs(a.x - b.x) >= 0.01 || Math.abs(a.y - b.y) >= 0.01) break;
      if (b.in) a.in = b.in;
      pts.pop();
    }
    parts.push({ points: pts, closed });
    pts = [];
    closed = false;
  };
  const num = () => parseFloat(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const push = (p: Vec) => { pts.push({ x: f(p.x), y: f(p.y) }); cur = p; };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const base = rel ? cur : { x: 0, y: 0 };
    const C = cmd.toUpperCase();
    if (closed && C !== 'Z') {
      // Something after Z starts a new part, at the start of the one before (unless it moves).
      finish();
      if (C !== 'M') push(cur);
    }
    switch (C) {
      case 'M': {
        finish();
        const p = { x: base.x + num(), y: base.y + num() };
        push(p);
        start = p;
        cmd = rel ? 'l' : 'L';
        lastCtrl = lastQuad = null;
        break;
      }
      case 'L': push({ x: base.x + num(), y: base.y + num() }); lastCtrl = lastQuad = null; break;
      case 'H': push({ x: (rel ? cur.x : 0) + num(), y: cur.y }); lastCtrl = lastQuad = null; break;
      case 'V': push({ x: cur.x, y: (rel ? cur.y : 0) + num() }); lastCtrl = lastQuad = null; break;
      case 'C':
      case 'S': {
        let c1: Vec;
        if (C === 'C') c1 = { x: base.x + num(), y: base.y + num() };
        else c1 = lastCtrl ? { x: 2 * cur.x - lastCtrl.x, y: 2 * cur.y - lastCtrl.y } : cur;
        const c2 = { x: base.x + num(), y: base.y + num() };
        const e = { x: base.x + num(), y: base.y + num() };
        pts[pts.length - 1].out = { x: f(c1.x), y: f(c1.y) };
        push(e);
        pts[pts.length - 1].in = { x: f(c2.x), y: f(c2.y) };
        lastCtrl = c2;
        lastQuad = null;
        break;
      }
      case 'Q':
      case 'T': {
        const q: Vec = C === 'Q' ? { x: base.x + num(), y: base.y + num() } : lastQuad ? { x: 2 * cur.x - lastQuad.x, y: 2 * cur.y - lastQuad.y } : cur;
        const e = { x: base.x + num(), y: base.y + num() };
        const c1 = add(cur, mul(sub(q, cur), 2 / 3));
        const c2 = add(e, mul(sub(q, e), 2 / 3));
        pts[pts.length - 1].out = { x: f(c1.x), y: f(c1.y) };
        push(e);
        pts[pts.length - 1].in = { x: f(c2.x), y: f(c2.y) };
        lastQuad = q;
        lastCtrl = null;
        break;
      }
      case 'A': {
        const rx = num(), ry = num(), phi = num(), large = num(), sweep = num();
        const e = { x: base.x + num(), y: base.y + num() };
        for (const [c1, c2, p] of arcToCubics(cur, rx, ry, phi, !!large, !!sweep, e)) {
          pts[pts.length - 1].out = { x: f(c1.x), y: f(c1.y) };
          push(p);
          pts[pts.length - 1].in = { x: f(c2.x), y: f(c2.y) };
        }
        cur = e;
        lastCtrl = lastQuad = null;
        break;
      }
      case 'Z':
        closed = true;
        cur = start;
        break;
      default:
        return null; // anything unknown
    }
    if (C === 'Z' && isNum()) return null;
  }
  finish();
  return parts.length ? parts : null;
}

/**
 * An SVG elliptical arc (endpoint form, as in the A command) as cubic segments:
 * [control 1, control 2, end] for each, at most a quarter turn each. Empty for a zero-length arc;
 * a straight segment (one cubic on the line) when a radius is 0.
 */
export function arcToCubics(p0: Vec, rx: number, ry: number, phiDeg: number, large: boolean, sweep: boolean, p1: Vec): [Vec, Vec, Vec][] {
  if (Math.abs(p0.x - p1.x) < 1e-9 && Math.abs(p0.y - p1.y) < 1e-9) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < 1e-9 || ry < 1e-9) return [[p0, p1, p1]];
  const phi = (phiDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  // SVG spec F.6.5: centre parameterisation.
  const dx = (p0.x - p1.x) / 2, dy = (p0.y - p1.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { const k = Math.sqrt(lam); rx *= k; ry *= k; }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cx1 = (co * rx * y1) / ry, cy1 = (-co * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p1.x) / 2, cy = sin * cx1 + cos * cy1 + (p0.y + p1.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / segs;
  const k = (4 / 3) * Math.tan(step / 4);
  const at = (t: number): Vec => ({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos });
  const deriv = (t: number): Vec => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos });
  const out: [Vec, Vec, Vec][] = [];
  for (let i = 0; i < segs; i++) {
    const a = t1 + step * i, b = a + step;
    const pa = i === 0 ? p0 : at(a), pb = i === segs - 1 ? p1 : at(b);
    const da = deriv(a), db = deriv(b);
    out.push([{ x: pa.x + k * da.x, y: pa.y + k * da.y }, { x: pb.x - k * db.x, y: pb.y - k * db.y }, pb]);
  }
  return out;
}

// ---------- Pencil on a grid ----------

export interface GridStroke {
  points: Vec[];
  closed: boolean;
  /** Last fixed corner: guides are drawn from here. */
  anchor: Vec;
  /** Direction currently followed from the anchor (unit steps, e.g. {x:1,y:-1}), or null. */
  dir: Vec | null;
}

/** Nearest of the 8 directions (as unit grid steps) for a movement d. */
function nearestDir(d: Vec): Vec {
  const oct = ((Math.round(Math.atan2(d.y, d.x) / (Math.PI / 4)) % 8) + 8) % 8;
  const dirs: Vec[] = [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 }, { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 }];
  return dirs[oct];
}

/**
 * Turns a freehand stroke into a tidy path on a grid, the way you would draw it:
 * starting from the last fixed corner, follow the guide (0/45/90/135°) nearest to the pointer,
 * land on the grid point on that guide closest to the pointer, and only fix a new corner
 * when the pointer clearly leaves the guide. Corners already fixed never move again,
 * so the live preview is stable and equals the final result.
 */
export function gridPath(events: StrokeEvent[], grid: number, close?: boolean): GridStroke {
  const g = Math.max(2, grid);
  const raw = events.filter(isPoint);
  const start = snapToGrid(raw[0] ?? { x: 0, y: 0 }, g);
  const pts: Vec[] = [start];
  let anchor = start;
  let dir: Vec | null = null;
  let tip = start;
  const LEAVE = 0.75 * g; // how far off the guide counts as a turn
  const ON = 0.4 * g; // close enough to the guide to count as following it
  let lastOnGuide = 0; // furthest step reached while still following the guide

  for (const ev of events) {
    if (ev === 'corner') {
      // Space: fix a corner where the line currently ends.
      if (!same(tip, anchor)) { anchor = tip; pts.push(anchor); }
      dir = null; lastOnGuide = 0;
      continue;
    }
    if (ev === 'undo') {
      // Backspace: remove the last fixed corner and continue from the one before.
      if (pts.length > 1) { pts.pop(); anchor = pts[pts.length - 1]; }
      tip = anchor; dir = null; lastOnGuide = 0;
      continue;
    }
    const p = ev;
    for (let pass = 0; pass < 2; pass++) {
      const d = sub(p, anchor);
      if (len(d) < 0.5 * g) { tip = anchor; dir = null; lastOnGuide = 0; break; }
      const step = (v: Vec) => ({ x: v.x * g, y: v.y * g });
      const proj = (v: Vec) => { const sv = step(v); return (d.x * sv.x + d.y * sv.y) / (sv.x * sv.x + sv.y * sv.y); };
      // Keep choosing the nearest guide until the stroke has really followed one; then it is locked.
      if (!dir || lastOnGuide < 2) {
        const nd = nearestDir(d);
        if (!dir || nd.x !== dir.x || nd.y !== dir.y) lastOnGuide = 0;
        dir = nd;
      }
      const sv = step(dir);
      const t = proj(dir);
      const n = Math.max(0, Math.round(t));
      const off = len(sub(d, mul(sv, t)));
      if (off <= ON) lastOnGuide = Math.max(lastOnGuide, n);
      const cornerAt = Math.max(1, lastOnGuide);
      if (n >= 1 && off > LEAVE && lastOnGuide >= 1 && pass === 0) {
        // Clear turn: fix the corner where the stroke last followed the guide,
        // then continue from it with the same pointer position.
        anchor = add(anchor, mul(sv, Math.min(n, cornerAt)));
        pts.push(anchor);
        dir = null;
        lastOnGuide = 0;
        continue;
      }
      tip = add(anchor, mul(sv, n));
      break;
    }
  }

  let out = [...pts];
  if (!same(tip, out[out.length - 1])) out.push(tip);

  const last = raw[raw.length - 1] ?? start;
  let closed = false;
  // close: undefined closes when the stroke ends back on its start; true / false force it.
  if (out.length >= 3 && (close ?? (raw.length > 8 && (same(out[out.length - 1], start) || len(sub(last, start)) < 0.75 * g)))) {
    closed = true;
    if (same(out[out.length - 1], start)) out.pop();
    const lp = out[out.length - 1];
    const dx = start.x - lp.x, dy = start.y - lp.y;
    if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) {
      // The way back is at an odd angle: go diagonally, then straight.
      const m = Math.min(Math.abs(dx), Math.abs(dy));
      out.push({ x: lp.x + Math.sign(dx) * m, y: lp.y + Math.sign(dy) * m });
    }
  }
  out = mergeCollinear(out, closed);
  return { points: out, closed: closed && out.length >= 3, anchor, dir };
}

export function snapToGrid(p: Vec, g: number): Vec {
  return { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g };
}

const same = (a: Vec, b: Vec) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** Drops points in the middle of a straight run. */
function mergeCollinear(points: Vec[], closed: boolean): Vec[] {
  const dir = (a: Vec, b: Vec) => `${Math.sign(b.x - a.x)},${Math.sign(b.y - a.y)}`;
  let pts = points.filter((p, i) => i === 0 || !same(p, points[i - 1]));
  let changed = true;
  while (changed && pts.length > 2) {
    changed = false;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const prev = pts[(i - 1 + n) % n];
      const next = pts[(i + 1) % n];
      if (dir(prev, pts[i]) === dir(pts[i], next)) {
        pts = pts.filter((_, j) => j !== i);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

// ---------- Editing paths: add points, continue paths ----------

type Cubic = [Vec, Vec, Vec, Vec];

/** Control points of the segment from point i to the next one (corner radius ignored). */
export function segmentCubic(points: PathPoint[], i: number): Cubic {
  const a = points[i], b = points[(i + 1) % points.length];
  return [{ x: a.x, y: a.y }, a.out ?? { x: a.x, y: a.y }, b.in ?? { x: b.x, y: b.y }, { x: b.x, y: b.y }];
}

const cubicAt = ([p0, p1, p2, p3]: Cubic, t: number): Vec => {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
};

/**
 * The place on the path's segments nearest to (x, y), measured after `map` (e.g. to screen).
 * Null when nothing is within maxDist.
 */
export function nearestOnSegments(points: PathPoint[], closed: boolean, map: (v: Vec) => Vec, x: number, y: number, maxDist: number): { seg: number; t: number; d: number } | null {
  const segs = closed ? points.length : points.length - 1;
  let best: { seg: number; t: number; d: number } | null = null;
  for (let i = 0; i < segs; i++) {
    const c = segmentCubic(points, i);
    const dist = (t: number) => { const q = map(cubicAt(c, t)); return Math.hypot(q.x - x, q.y - y); };
    let bt = 0, bd = Infinity;
    for (let k = 0; k <= 40; k++) { const t = k / 40, d = dist(t); if (d < bd) { bd = d; bt = t; } }
    // Refine around the best sample.
    let lo = Math.max(0, bt - 1 / 40), hi = Math.min(1, bt + 1 / 40);
    for (let k = 0; k < 20; k++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      if (dist(m1) < dist(m2)) hi = m2; else lo = m1;
    }
    bt = (lo + hi) / 2; bd = dist(bt);
    if (bd <= maxDist && (!best || bd < best.d)) best = { seg: i, t: bt, d: bd };
  }
  return best;
}

/** Adds a point on segment `seg` at t without changing the path's shape. The new point is at index seg + 1. */
export function insertPointAt(points: PathPoint[], seg: number, t: number): PathPoint[] {
  const out = points.map((p) => ({ ...p }));
  const a = out[seg], bi = (seg + 1) % out.length, b = out[bi];
  const curved = !!a.out || !!b.in;
  const r2 = (v: Vec) => ({ x: Math.round(v.x * 100) / 100, y: Math.round(v.y * 100) / 100 });
  if (!curved) {
    // Same place as nearestOnSegments measured (the segment as a cubic with handles on its ends).
    const np: PathPoint = r2(cubicAt(segmentCubic(out, seg), t));
    out.splice(seg + 1, 0, np);
    return out;
  }
  // De Casteljau split.
  const [p0, p1, p2, p3] = segmentCubic(out, seg);
  const L = (u: Vec, v: Vec) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  const q0 = L(p0, p1), q1 = L(p1, p2), q2 = L(p2, p3);
  const r0 = L(q0, q1), r1 = L(q1, q2);
  const s = L(r0, r1);
  a.out = r2(q0);
  b.in = r2(q2);
  out.splice(seg + 1, 0, { ...r2(s), in: r2(r0), out: r2(r1) });
  return out;
}

/** The same path drawn the other way round. */
export function reversePoints(points: PathPoint[]): PathPoint[] {
  return [...points].reverse().map((p) => {
    const q: PathPoint = { ...p };
    delete q.in; delete q.out;
    if (p.out) q.in = p.out;
    if (p.in) q.out = p.in;
    return q;
  });
}

/**
 * Continues an open path with more points. `add` starts at the end being continued (its first
 * point is that end); atStart means the path is extended from its first point.
 */
export function continuePath(base: PathPoint[], add: PathPoint[], atStart: boolean): PathPoint[] {
  if (add.length < 2) return base.map((p) => ({ ...p }));
  if (atStart) return reversePoints(continuePath(reversePoints(base), add, false));
  const end = base[base.length - 1];
  const joined: PathPoint = { ...end };
  delete joined.out;
  if (add[0].out) joined.out = add[0].out;
  return [...base.slice(0, -1).map((p) => ({ ...p })), joined, ...add.slice(1).map((p) => ({ ...p }))];
}

/** A place on a path: segment index and position along it (0…1). */
export interface PathSpot { seg: number; t: number }

/** Splits the path at two places; returns the new points and where the two places ended up. */
function splitAtTwo(points: PathPoint[], a: PathSpot, b: PathSpot): { pts: PathPoint[]; ia: number; ib: number } {
  const aFirst = a.seg + a.t <= b.seg + b.t;
  const first = aFirst ? a : b, second = aFirst ? b : a;
  const posFirst = cubicAt(segmentCubic(points, first.seg), first.t);
  let pts = insertPointAt(points, second.seg, second.t);
  let i2 = second.seg + 1;
  // The segment may have changed under the first place: find it again by position.
  const sub = [pts[first.seg], pts[(first.seg + 1) % pts.length]];
  const t1 = first.seg === second.seg ? nearestOnSegments(sub, false, (v) => v, posFirst.x, posFirst.y, Infinity)?.t ?? first.t : first.t;
  pts = insertPointAt(pts, first.seg, t1);
  const i1 = first.seg + 1;
  i2 += 1;
  return aFirst ? { pts, ia: i1, ib: i2 } : { pts, ia: i2, ib: i1 };
}

/** Points from i to j going forward (wrapping round a closed path). */
const forward = (pts: PathPoint[], i: number, j: number): PathPoint[] => {
  const out: PathPoint[] = [];
  for (let k = i; ; k = (k + 1) % pts.length) { out.push({ ...pts[k] }); if (k === j) break; }
  return out;
};

/** Joins kept part → new part → kept part: corners where they meet, existing handles kept outside. */
function stitch(before: PathPoint[], mid: PathPoint[], after: PathPoint[]): PathPoint[] {
  const out = before.map((p) => ({ ...p }));
  const j = out[out.length - 1];
  delete j.out;
  if (mid[0]?.out) j.out = mid[0].out;
  const inner = mid.slice(1, -1).map((p) => ({ ...p }));
  const tail = after.map((p) => ({ ...p }));
  if (tail.length) {
    delete tail[0].in;
    if (mid[mid.length - 1]?.in) tail[0].in = mid[mid.length - 1].in;
  }
  return [...out, ...inner, ...tail];
}

/**
 * Redraws part of a path: the stretch between places a and b is replaced by `add` (drawn from a
 * to b; its first and last points are taken to be a and b). On a closed path there are two
 * stretches between a and b; `score` says how well a stretch matches the new line (lower is
 * closer) and the closer one is replaced.
 */
export function replaceSection(points: PathPoint[], closed: boolean, a: PathSpot, b: PathSpot, add: PathPoint[], score?: (stretch: PathPoint[]) => number): { points: PathPoint[]; closed: boolean } {
  const { pts, ia, ib } = splitAtTwo(points, a, b);
  const A = pts[ia], B = pts[ib];
  const mid = add.map((p) => ({ ...p }));
  mid[0] = { ...mid[0], x: A.x, y: A.y };
  mid[mid.length - 1] = { ...mid[mid.length - 1], x: B.x, y: B.y };
  if (!closed) {
    // Keep the start up to the earlier place, the new line, then the rest after the later place.
    const lo = Math.min(ia, ib), hi = Math.max(ia, ib);
    const m = ia <= ib ? mid : reversePoints(mid);
    return { points: stitch(pts.slice(0, lo + 1), m, pts.slice(hi)), closed: false };
  }
  const ab = forward(pts, ia, ib), ba = forward(pts, ib, ia);
  const replaceAB = score ? score(ab) <= score(ba) : ab.length <= ba.length;
  // Keep the other stretch, then close the loop with the new line.
  if (replaceAB) {
    const kept = ba; // b … a
    const res = stitch(kept, mid, []);
    res[0] = { ...res[0] };
    delete res[0].in;
    if (mid[mid.length - 1].in) res[0].in = mid[mid.length - 1].in;
    return { points: res, closed: true };
  }
  const kept = ab; // a … b
  const back = reversePoints(mid);
  const res = stitch(kept, back, []);
  res[0] = { ...res[0] };
  delete res[0].in;
  if (back[back.length - 1].in) res[0].in = back[back.length - 1].in;
  return { points: res, closed: true };
}

/**
 * Redraws from a place on an open path to one of its ends: `add` starts at the place; towardEnd
 * replaces the stretch from there to the last point, otherwise the stretch back to the first.
 */
export function replaceToEnd(points: PathPoint[], a: PathSpot, add: PathPoint[], towardEnd: boolean): PathPoint[] {
  const pts = insertPointAt(points, a.seg, a.t);
  const ia = a.seg + 1;
  const m = add.map((p) => ({ ...p }));
  m[0] = { ...m[0], x: pts[ia].x, y: pts[ia].y };
  return towardEnd ? continuePath(pts.slice(0, ia + 1), m, false) : continuePath(pts.slice(ia), m, true);
}
