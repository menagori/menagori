// Extend / Shorten tool geometry: an open path's end grows to the next thing it meets, or is cut
// back to the nearest place where something crosses it. "Things" are other layers' outlines and
// lines, the path itself, drawing assistants (rulers and circles) and, for extending, the
// artboard's edges.
//
// Everything is measured on the artboard (the path is mapped there with its layer's matrix).
// Results are written back in the path's own coordinates: extending maps the new end back with
// the inverse matrix (an affine map keeps it on the same straight line), and shortening splits the
// curve at the same (segment, t), which an affine map does not change. So the rest of the path is
// left exactly as it was.

import type { Assistant, PathPoint, Project, Vec } from './types';
import { drawList, layerMatrix, mulMat, IDENTITY } from './drawList';
import type { DrawItem, Mat2D } from './drawList';
import { shapeOutline } from './drawGeometry';
import { flatten } from './flatten';
import { insertPointAt, reversePoints, segmentCubic } from './pathPoints';
import { applyMat } from './worldPoints';
import { radiusOf } from './assistants';

const r2 = (n: number) => Math.round(n * 100) / 100;
const EPS = 0.01;

/** What an end can run into, on the artboard. */
export interface Obstacles {
  /** Polylines (a closed outline repeats its first point at the end). */
  lines: Vec[][];
  /** Rulers and circles (parallel and concentric assistants are not in one place, so they are left out). */
  assistants: Assistant[];
  /** The artboard: extending stops at its edges. */
  bounds?: { width: number; height: number };
  /**
   * How near (artboard units) counts as touching; the UI passes about 1.5 screen pixels. A line
   * that ends this near the path counts as crossing it (a T junction whose stem stops a hair short,
   * from rounding or a layer's transform), and an end this near something is already on it.
   * Default 0.05.
   */
  touch?: number;
}

/** A polyline's segments; an open one's two end segments reach `touch` further, so ends that stop just short still meet. */
function reachSegments(line: Vec[], touch: number): { a: Vec; s: Vec }[] {
  const n = line.length;
  const open = n > 1 && (line[0].x !== line[n - 1].x || line[0].y !== line[n - 1].y);
  const out: { a: Vec; s: Vec }[] = [];
  for (let i = 0; i + 1 < n; i++) {
    let a = line[i], b = line[i + 1];
    const d = sub(b, a), l = Math.hypot(d.x, d.y);
    if (l < 1e-12) continue;
    const e = { x: (d.x / l) * touch, y: (d.y / l) * touch };
    if (open && i === 0) a = { x: a.x - e.x, y: a.y - e.y };
    if (open && i === n - 2) b = { x: b.x + e.x, y: b.y + e.y };
    out.push({ a, s: sub(b, a) });
  }
  return out;
}

/**
 * Outlines and lines of every visible layer at time t, on the artboard, except layer `skipId`
 * (the path being extended or shortened: its own crossings are found from its exact curve).
 * Echoes, masks themselves and text are left out.
 */
export function sceneLines(project: Project, t: number, skipId: string | null): Vec[][] {
  return sceneLinesWithIds(project, t, skipId).map((l) => l.pts);
}

/** A layer's outline or line on the artboard (see sceneLines). */
export interface SceneLine {
  /** The polyline; a closed one repeats its first point at the end. */
  pts: Vec[];
  closed: boolean;
  /** The layer has a fill (an open line with a fill is filled as if closed). */
  filled: boolean;
  /** The layer's id. */
  id: string;
}

/** sceneLines, each with its layer, whether it is closed and whether the layer is filled. */
export function sceneLinesWithIds(project: Project, t: number, skipId: string | null): SceneLine[] {
  const out: SceneLine[] = [];
  const collect = (items: DrawItem[], m: Mat2D) => {
    for (const it of items) {
      if (it.kind === 'layer') { if (it.id !== skipId) collect(it.body, mulMat(m, layerMatrix(it))); }
      else if (it.kind === 'masked' || it.kind === 'tint' || it.kind === 'blur') collect(it.body, m);
      else if (it.kind === 'shape') {
        if (it.node.id === skipId) continue;
        const p = it.props;
        const filled = p.fill !== 'none' && (p.fillOpacity ?? 1) > 0;
        const stroked = p.stroke !== 'none' && p.strokeWidth > 0;
        if (!filled && !stroked) continue;
        const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
        for (const pl of flatten(shapeOutline(it), 0.25 / scale)) {
          if (pl.points.length < 2) continue;
          const pts = pl.points.map((q) => applyMat(m, q));
          if (pl.closed) pts.push(pts[0]);
          out.push({ pts, closed: pl.closed, filled, id: it.node.id });
        }
      }
    }
  };
  collect(drawList(project, t).items, IDENTITY);
  return out;
}

// ---------- Small geometry ----------

const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });

/** Where segment p→p+r meets segment q→q+s: u along the first, v along the second (both 0..1), or null. */
function segSeg(p: Vec, r: Vec, q: Vec, s: Vec): { u: number; v: number } | null {
  const den = cross(r, s);
  if (Math.abs(den) < 1e-12) return null;
  const qp = sub(q, p);
  const u = cross(qp, s) / den, v = cross(qp, r) / den;
  if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return null;
  return { u, v };
}

/** Distances along the ray (o + s·d, s > 0, d a unit vector) where it meets an assistant. */
function rayAssistant(o: Vec, d: Vec, as: Assistant): number[] {
  if (as.kind === 'line') {
    const dir = sub(as.b, as.a);
    const den = cross(d, dir);
    if (Math.abs(den) < 1e-12) return [];
    return [cross(sub(as.a, o), dir) / den];
  }
  if (as.kind !== 'circle') return [];
  const r = radiusOf(as);
  const f = sub(o, as.a);
  const b = f.x * d.x + f.y * d.y, c = f.x * f.x + f.y * f.y - r * r;
  const disc = b * b - c;
  if (disc < 0) return [];
  const sq = Math.sqrt(disc);
  return [-b - sq, -b + sq];
}

/** A signed function that is zero on the assistant (to find a crossing exactly). */
function assistantSide(as: Assistant): ((p: Vec) => number) | null {
  if (as.kind === 'line') { const dir = sub(as.b, as.a); return (p) => cross(dir, sub(p, as.a)); }
  if (as.kind === 'circle') { const r = radiusOf(as); return (p) => Math.hypot(p.x - as.a.x, p.y - as.a.y) - r; }
  return null;
}

const cubicAt = (c: Vec[], t: number): Vec => {
  const u = 1 - t;
  return {
    x: u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x,
    y: u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y,
  };
};

const mapPoint = (m: Mat2D, p: PathPoint): PathPoint => ({
  ...p,
  ...applyMat(m, p),
  ...(p.in ? { in: applyMat(m, p.in) } : {}),
  ...(p.out ? { out: applyMat(m, p.out) } : {}),
});

function invertMat(m: Mat2D): Mat2D | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

const isCurved = (points: PathPoint[], i: number) => !!points[i].out || !!points[i + 1].in;

/** The path cut into short straight pieces, each knowing its segment and t range. */
function pieces(points: PathPoint[]): { seg: number; t0: number; t1: number; a: Vec; b: Vec }[] {
  const out: { seg: number; t0: number; t1: number; a: Vec; b: Vec }[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const c = segmentCubic(points, i);
    const n = isCurved(points, i) ? 48 : 1;
    let prev = c[0];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const q = k === n ? c[3] : cubicAt(c, t);
      out.push({ seg: i, t0: (k - 1) / n, t1: t, a: prev, b: q });
      prev = q;
    }
  }
  return out;
}

// ---------- Extend ----------

export interface ExtendResult {
  /** The path's points afterwards (in its own coordinates). */
  points: PathPoint[];
  /** The old and new end, on the artboard (for drawing a preview). */
  from: Vec;
  to: Vec;
}

/**
 * Extends an open path from one end (`atStart`) straight on in the direction it ends in, to the
 * first thing it meets. `m` maps the path's coordinates to the artboard. A straight last segment
 * just gets longer; a curved one gets a straight piece added. Null when it meets nothing.
 */
export function extendEnd(local: PathPoint[], atStart: boolean, m: Mat2D, obs: Obstacles): ExtendResult | null {
  if (local.length < 2) return null;
  const inv = invertMat(m);
  if (!inv) return null;
  const loc = atStart ? reversePoints(local) : local.map((p) => ({ ...p }));
  const world = loc.map((p) => mapPoint(m, p));
  const n = world.length;
  const c = segmentCubic(world, n - 2);
  const end = c[3];
  // The direction the path ends in: from its last handle, else from the points before.
  let dir: Vec | null = null;
  for (const from of [c[2], c[1], c[0]]) {
    const d = sub(end, from), l = Math.hypot(d.x, d.y);
    if (l > 1e-6) { dir = { x: d.x / l, y: d.y / l }; break; }
  }
  if (!dir) return null;

  let best = Infinity;
  // Something within `touch` of the end is where it already is: grow on to the next thing.
  const skip = Math.max(EPS, obs.touch ?? 0.05);
  const take = (s: number) => { if (s > skip && s < best) best = s; };
  // A long segment along the ray, to meet straight pieces with segSeg.
  const FAR = 1e7;
  const ray = { x: dir.x * FAR, y: dir.y * FAR };
  const hitLine = (pts: Vec[]) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const h = segSeg(end, ray, pts[i], sub(pts[i + 1], pts[i]));
      if (h) take(h.u * FAR);
    }
  };
  for (const line of obs.lines) hitLine(line);
  // The path itself (the end piece starts on the ray, so it is skipped by the EPS distance).
  for (const p of pieces(world)) hitLine([p.a, p.b]);
  for (const as of obs.assistants) for (const s of rayAssistant(end, dir, as)) take(s);
  if (obs.bounds) {
    const { width: w, height: h } = obs.bounds;
    hitLine([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }, { x: 0, y: 0 }]);
  }
  if (!Number.isFinite(best)) return null;

  const to = { x: end.x + dir.x * best, y: end.y + dir.y * best };
  const q = applyMat(inv, to);
  const nq = { x: r2(q.x), y: r2(q.y) };
  const last = loc[n - 1];
  let out: PathPoint[];
  if (!isCurved(loc, n - 2)) {
    // Straight: the end moves on along its own line.
    out = [...loc.slice(0, -1), { ...last, ...nq }];
  } else {
    const kept: PathPoint = { ...last };
    delete kept.out;
    out = [...loc.slice(0, -1), kept, nq];
  }
  return { points: atStart ? reversePoints(out) : out, from: end, to };
}

// ---------- Shorten ----------

export interface ShortenResult {
  points: PathPoint[];
  /** Where it was cut, on the artboard. */
  at: Vec;
  /** The part that goes, on the artboard (for drawing a preview). */
  removed: Vec[];
}

/**
 * Cuts an open path back from one end to the nearest place where something crosses it (another
 * layer, the path itself or an assistant), or where another line ends on it (a T junction, within
 * `touch`). An end that already sits on a crossing goes back to the one before. Null when nothing
 * crosses it.
 */
export function shortenEnd(local: PathPoint[], atStart: boolean, m: Mat2D, obs: Obstacles): ShortenResult | null {
  if (local.length < 2) return null;
  const loc = atStart ? reversePoints(local) : local.map((p) => ({ ...p }));
  const world = loc.map((p) => mapPoint(m, p));
  const ps = pieces(world);
  // Length along the path from the end, to skip a crossing right at the end.
  const fromEnd: number[] = new Array(ps.length);
  let acc = 0;
  for (let k = ps.length - 1; k >= 0; k--) { fromEnd[k] = acc; acc += Math.hypot(ps[k].b.x - ps[k].a.x, ps[k].b.y - ps[k].a.y); }

  const touch = obs.touch ?? 0.05;
  const obsSegs = obs.lines.map((l) => reachSegments(l, touch));
  type Hit = { k: number; u: number; side?: (p: Vec) => number };
  for (let k = ps.length - 1; k >= 0; k--) {
    const p = ps[k];
    const r = sub(p.b, p.a);
    const len = Math.hypot(r.x, r.y);
    if (len < 1e-9) continue;
    let hit: Hit | null = null;
    const consider = (u: number, side?: (q: Vec) => number) => {
      if (u < 0 || u > 1) return;
      // Distance from the end along the path; crossings closer than this to the end are skipped.
      if (fromEnd[k] + (1 - u) * len <= Math.max(0.5, touch)) return;
      if (!hit || u > hit.u) hit = { k, u, side };
    };
    for (const segs of obsSegs) {
      for (const { a, s } of segs) {
        const h = segSeg(p.a, r, a, s);
        if (h) consider(h.u, (q) => cross(s, sub(q, a)));
      }
    }
    // The path itself: pieces that are not next to this one.
    for (let j = 0; j < ps.length; j++) {
      if (Math.abs(j - k) <= 1) continue;
      const o = ps[j];
      const s = sub(o.b, o.a);
      const h = segSeg(p.a, r, o.a, s);
      if (h) consider(h.u, (q) => cross(s, sub(q, o.a)));
    }
    for (const as of obs.assistants) {
      const side = assistantSide(as);
      if (!side) continue;
      // A sign change along the piece (a circle crossed twice within one short piece is ignored).
      const fa = side(p.a), fb = side(p.b);
      if (fa * fb > 0 || fa === fb) continue;
      consider(fa / (fa - fb), side);
    }
    if (hit) {
      const h: Hit = hit;
      // The exact t on the curve: bisect where the crossed thing's side changes.
      let t = p.t0 + (p.t1 - p.t0) * h.u;
      const c = segmentCubic(world, p.seg);
      if (h.side && isCurved(world, p.seg)) {
        let lo = p.t0, hi = p.t1;
        const flo = h.side(cubicAt(c, lo));
        if (flo * h.side(cubicAt(c, hi)) < 0) {
          for (let it = 0; it < 40; it++) {
            const mid = (lo + hi) / 2;
            if (h.side(cubicAt(c, mid)) * flo > 0) lo = mid; else hi = mid;
          }
          t = (lo + hi) / 2;
        }
      }
      return cutAt(loc, world, p.seg, t, atStart);
    }
  }
  return null;
}

function cutAt(loc: PathPoint[], world: PathPoint[], seg: number, t: number, atStart: boolean): ShortenResult | null {
  // A straight segment is cut where the line was crossed (t is linear along it); a curve with
  // de Casteljau at t (insertPointAt), so its shape stays the same.
  const straight = !isCurved(loc, seg);
  const lerp = (a: Vec, b: Vec, u: number): Vec => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
  let kept: PathPoint[];
  if (t <= 1e-4) kept = loc.slice(0, seg + 1);
  else if (t >= 1 - 1e-4) kept = loc.slice(0, seg + 2);
  else if (straight) { const q = lerp(loc[seg], loc[seg + 1], t); kept = [...loc.slice(0, seg + 1), { x: r2(q.x), y: r2(q.y) }]; }
  else kept = insertPointAt(loc, seg, t).slice(0, seg + 2);
  if (kept.length < 2) return null;
  const last = { ...kept[kept.length - 1] };
  delete last.out;
  delete last.radius;
  kept[kept.length - 1] = last;
  // The part that goes, for the preview.
  const c = segmentCubic(world, seg);
  const at = straight ? lerp(world[seg], world[seg + 1], t) : cubicAt(c, t);
  const removed: Vec[] = [at];
  const steps = 24;
  if (straight) removed.push({ x: world[seg + 1].x, y: world[seg + 1].y });
  else for (let k = 1; k <= steps; k++) removed.push(cubicAt(c, t + ((1 - t) * k) / steps));
  for (let i = seg + 1; i + 1 < world.length; i++) {
    const ci = segmentCubic(world, i);
    const n = isCurved(world, i) ? steps : 1;
    for (let k = 1; k <= n; k++) removed.push(cubicAt(ci, k / n));
  }
  return { points: atStart ? reversePoints(kept) : kept, at, removed };
}
