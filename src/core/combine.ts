// One-click combine (Join, Cut away, Keep overlap, Remove overlap, Split into pieces) and
// Grow / shrink outline. Both work on polygons through core/arrangement.ts.

import { buildRegions, interiorPoint, mergeRegions, pointInRing, ringArea } from './arrangement';
import type { Region } from './arrangement';
import { strokeSides } from './outlineStroke';
import type { ShapeValue, Vec } from './types';
import { samplePath } from './widthStroke';
import { simplify } from './pathPoints';
import { simplifyToLinesAndArcs } from './lineArcFit';
import type { PathPoint } from './types';

export type CombineOp = 'join' | 'cut' | 'overlap' | 'exclude' | 'split';

/** One result layer: the regions it is made of, and the shape whose look it takes. */
export interface CombinePiece<R extends Member = Region> {
  regions: R[];
  from: string;
}

/** Anything that knows which shapes it is inside of (a polygon region or a shape-builder face). */
export interface Member { members: string[] }

/**
 * Which regions each result is made of. `order` lists the shape ids bottom first.
 * - join: everything, one layer, the top shape's look
 * - cut: the back shape without every shape in front of it (its look)
 * - overlap: only where all the shapes overlap (the top shape's look)
 * - exclude: where an odd number of shapes overlap (the top shape's look)
 * - split: every region its own layer, with the look of the topmost shape over it
 * Empty when nothing would be left.
 */
export function combinePieces<R extends Member>(regions: R[], order: string[], op: CombineOp): CombinePiece<R>[] {
  if (order.length < 2 || !regions.length) return [];
  const top = order[order.length - 1], back = order[0];
  const z = (id: string) => order.indexOf(id);
  const topOf = (r: R) => r.members.reduce((a, b) => (z(b) > z(a) ? b : a));
  const one = (keep: R[], from: string): CombinePiece<R>[] => (keep.length ? [{ regions: keep, from }] : []);
  switch (op) {
    case 'join': return one(regions, top);
    case 'cut': return one(regions.filter((r) => r.members.length === 1 && r.members[0] === back), back);
    case 'overlap': return one(regions.filter((r) => order.every((id) => r.members.includes(id))), top);
    case 'exclude': return one(regions.filter((r) => r.members.length % 2 === 1), top);
    case 'split': return regions.map((r) => ({ regions: [r], from: topOf(r) }));
  }
}

/** Region indexes a combine keeps (for the hover preview). */
export function keptRegions<R extends Member>(regions: R[], order: string[], op: CombineOp): Set<number> {
  const kept = new Set<R>(combinePieces(regions, order, op).flatMap((p) => p.regions));
  return new Set(regions.map((r, i) => (kept.has(r) ? i : -1)).filter((i) => i >= 0));
}

/**
 * Sorts merged rings into pieces: each outside ring with the holes inside it. Outsides and holes
 * wind opposite ways (mergeRegions keeps the regions' winding); the biggest ring is an outside.
 */
export function ringsToPieces(rings: Vec[][]): Vec[][][] {
  if (!rings.length) return [];
  const big = rings.reduce((a, b) => (Math.abs(ringArea(b)) > Math.abs(ringArea(a)) ? b : a));
  const outSign = Math.sign(ringArea(big));
  const outs = rings.filter((r) => Math.sign(ringArea(r)) === outSign);
  const holes = rings.filter((r) => Math.sign(ringArea(r)) !== outSign);
  const pieces = outs.map((o) => [o]);
  for (const h of holes) {
    let best = -1;
    outs.forEach((o, i) => {
      if (pointInRing(h[0], o) && (best < 0 || Math.abs(ringArea(o)) < Math.abs(ringArea(outs[best])))) best = i;
    });
    if (best >= 0) pieces[best].push(h);
  }
  return pieces;
}

function distToPolyline(p: Vec, poly: Vec[], closed: boolean): number {
  let best = Infinity;
  const n = poly.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/**
 * Grow (d > 0) or shrink (d < 0) an outline by |d|, in its own units. Round corners follow the
 * grown corner with an arc; sharp ones are mitred (very sharp ones cut off). An open line grows
 * into a band around it (a shrink does nothing). Returns the result as pieces of polygons
 * (outside ring, then holes): a shrink can split a shape in two, or make it vanish (empty).
 */
export function offsetOutline(shape: ShapeValue, d: number, corners: 'round' | 'sharp'): Vec[][][] {
  if (!d || (!shape.closed && d < 0)) return [];
  const w = Math.abs(d) * 2;
  const sides = strokeSides(shape, w, { join: corners === 'round' ? 'round' : 'miter', cap: corners === 'round' ? 'round' : 'square' });
  if (!sides) return [];
  const { L, R, closed, cap } = sides;
  let ring: Vec[];
  if (!closed) ring = [...L, ...cap.end, ...R.slice().reverse(), ...cap.start];
  else {
    const grown = Math.abs(ringArea(L)) >= Math.abs(ringArea(R));
    ring = (d > 0) === grown ? L : R;
  }
  if (ring.length < 3) return [];
  let regions = buildRegions([{ id: 'o', ring }], 0.05);
  if (d < 0) {
    // Folds where the shape is thinner than the shrink leave bits that are too near the edge: drop them.
    const outline = samplePath(shape, Math.max(0.25, Math.abs(d) / 8)).pts;
    regions = regions.filter((r) => {
      const p = interiorPoint(r.rings[0], r.rings.slice(1));
      return !!p && pointInRing(p, outline) && distToPolyline(p, outline, true) >= Math.abs(d) * 0.98;
    });
  }
  return ringsToPieces(mergeRegions(regions));
}

/**
 * Grow / shrink an outline of several parts (a path with pieces or holes), as offsetOutline does
 * for one. `filled`: the parts are filled areas, so open parts count as closed (SVG fills them
 * that way; pencil drawings are often open) and parts winding against the biggest one are holes,
 * which shrink as the shape grows. Not filled: every part is a line or outline of its own and the
 * results are joined.
 */
export function offsetParts(parts: ShapeValue[], d: number, corners: 'round' | 'sharp', filled: boolean): Vec[][][] {
  const shapes = parts.filter((p) => p.points.length >= 2).map((p) => (filled ? { ...p, closed: true } : p));
  if (!d || !shapes.length) return [];
  if (shapes.length === 1) return offsetOutline(shapes[0], d, corners);
  const areas = shapes.map((s) => (s.closed ? ringArea(samplePath(s, 1).pts) : 0));
  const big = areas.reduce((a, b, i) => (Math.abs(b) > Math.abs(areas[a]) ? i : a), 0);
  const outSign = Math.sign(areas[big]);
  const isHole = (i: number) => filled && areas[i] !== 0 && Math.sign(areas[i]) !== outSign;
  // Each part on its own (holes the other way), then outsides joined minus holes.
  const input: { id: string; ring: Vec[] }[] = [];
  const outs: string[] = [], holes: string[] = [];
  shapes.forEach((s, i) => {
    offsetOutline(s, isHole(i) ? -d : d, corners).forEach((piece, k) => {
      const id = `${i}.${k}`;
      (isHole(i) ? holes : outs).push(id);
      piece.forEach((ring, r) => input.push({ id: r ? `${id}h` : id, ring }));
    });
  });
  if (!outs.length) return [];
  const inside = (r: Region, id: string) => r.members.includes(id) && !r.members.includes(`${id}h`);
  const kept = buildRegions(input, 0.05).filter((r) => outs.some((id) => inside(r, id)) && !holes.some((id) => inside(r, id)));
  return ringsToPieces(mergeRegions(kept));
}

/**
 * A merged outline (a fine polygon) rebuilt as lines and arcs: straight sides stay straight,
 * round parts become real arcs, corners stay sharp. Falls back to the plain polygon.
 */
export function tidyRing(ring: Vec[]): PathPoint[] {
  const poly = simplify([...ring, ring[0]], 0.15).slice(0, -1);
  const fit = poly.length > 3 ? simplifyToLinesAndArcs({ points: poly.map((p) => ({ x: p.x, y: p.y })), closed: true }, 0.4, false) : null;
  const pts = fit && fit.points.length >= 2 && fit.points.length < poly.length ? fit.points : poly;
  return pts.map((p) => ({ ...p, x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
}
