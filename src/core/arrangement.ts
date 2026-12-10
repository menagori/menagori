// Shape builder geometry: overlapping outlines are cut into all their separate regions
// (a planar arrangement), and chosen regions are joined back into new outlines.

import type { Vec } from './types';

export interface InputShape {
  id: string;
  /** Closed outline as a polygon (curves already flattened), in shared coordinates. */
  ring: Vec[];
}

export interface Region {
  /** First ring is the outside, the rest are holes. Outside and holes wind in opposite directions. */
  rings: Vec[][];
  /** Ids of the shapes this region is inside of. */
  members: string[];
  area: number;
}

const SNAP = 100; // coordinates are snapped to 1/100 unit so touching edges meet exactly
const snap = (v: number) => Math.round(v * SNAP) / SNAP;
const key = (p: Vec) => `${p.x},${p.y}`;

export function ringArea(r: Vec[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function pointInRing(pt: Vec, ring: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

interface Seg { a: Vec; b: Vec; cuts: number[]; src: number }

/**
 * Pairs of segments whose boxes overlap (within 1e-6), each pair once (i < j). A uniform grid
 * keeps this near linear for line art with thousands of segments; few segments are compared
 * pair by pair.
 */
function overlappingPairs(box: number[][], visit: (i: number, j: number) => void): void {
  const n = box.length;
  const overlaps = (A: number[], B: number[]) => !(A[0] > B[2] + 1e-6 || B[0] > A[2] + 1e-6 || A[1] > B[3] + 1e-6 || B[1] > A[3] + 1e-6);
  if (n < 64) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (overlaps(box[i], box[j])) visit(i, j);
    return;
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sum = 0;
  for (const b of box) {
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    sum += Math.max(b[2] - b[0], b[3] - b[1]);
  }
  // Cells about twice the average segment, at most 512 a side.
  const span = Math.max(x1 - x0, y1 - y0, 1e-9);
  const cell = Math.max((2 * sum) / n, span / 512, 1e-9);
  const cols = Math.floor((x1 - x0) / cell) + 1;
  const cellsOf = (b: number[]) => {
    const cx0 = Math.max(0, Math.floor((b[0] - 1e-6 - x0) / cell)), cx1 = Math.floor((b[2] + 1e-6 - x0) / cell);
    const cy0 = Math.max(0, Math.floor((b[1] - 1e-6 - y0) / cell)), cy1 = Math.floor((b[3] + 1e-6 - y0) / cell);
    return [cx0, cy0, cx1, cy1];
  };
  const grid = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const [cx0, cy0, cx1, cy1] = cellsOf(box[i]);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const k = cy * cols + cx;
      const l = grid.get(k);
      if (l) l.push(i); else grid.set(k, [i]);
    }
  }
  const seen = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const [cx0, cy0, cx1, cy1] = cellsOf(box[i]);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      for (const j of grid.get(cy * cols + cx) ?? []) {
        if (j <= i || seen[j] === i) continue;
        seen[j] = i;
        if (overlaps(box[i], box[j])) visit(i, j);
      }
    }
  }
}

/**
 * Cuts every segment where it meets another one (crossings, touches and overlaps). Rings are
 * closed unless `closed[i]` is false (an open line). `srcOut`, if given, gets the ring index each
 * returned edge came from.
 */
function splitSegments(rings: Vec[][], closed?: boolean[], srcOut?: number[]): [Vec, Vec][] {
  const segs: Seg[] = [];
  for (const [ri, r] of rings.entries()) {
    for (let i = 0; i < (closed && !closed[ri] ? r.length - 1 : r.length); i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      if (a.x !== b.x || a.y !== b.y) segs.push({ a, b, cuts: [0, 1], src: ri });
    }
  }
  const EPS = 1e-9;
  const box = segs.map((s) => [Math.min(s.a.x, s.b.x), Math.min(s.a.y, s.b.y), Math.max(s.a.x, s.b.x), Math.max(s.a.y, s.b.y)]);
  const onSeg = (p: Vec, s: Seg) => {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const l2 = dx * dx + dy * dy;
    const t = ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2;
    if (t <= EPS || t >= 1 - EPS) return null;
    const cx = s.a.x + dx * t, cy = s.a.y + dy * t;
    return Math.hypot(cx - p.x, cy - p.y) < 0.5 / SNAP ? t : null;
  };
  overlappingPairs(box, (i, j) => {
    const s = segs[i], u = segs[j];
    const rx = s.b.x - s.a.x, ry = s.b.y - s.a.y, sx = u.b.x - u.a.x, sy = u.b.y - u.a.y;
    const den = rx * sy - ry * sx;
    const qpx = u.a.x - s.a.x, qpy = u.a.y - s.a.y;
    if (Math.abs(den) > 1e-12) {
      const t = (qpx * sy - qpy * sx) / den;
      const v = (qpx * ry - qpy * rx) / den;
      if (t > -EPS && t < 1 + EPS && v > -EPS && v < 1 + EPS) {
        if (t > EPS && t < 1 - EPS) s.cuts.push(t);
        if (v > EPS && v < 1 - EPS) u.cuts.push(v);
      }
    }
    // Touching or overlapping: an end point lying on the other segment.
    for (const p of [u.a, u.b]) { const t = onSeg(p, s); if (t != null) s.cuts.push(t); }
    for (const p of [s.a, s.b]) { const t = onSeg(p, u); if (t != null) u.cuts.push(t); }
  });
  const out: [Vec, Vec][] = [];
  const seen = new Set<string>();
  for (const s of segs) {
    const ts = [...new Set(s.cuts)].sort((x, y) => x - y);
    for (let k = 0; k < ts.length - 1; k++) {
      const p = { x: snap(s.a.x + (s.b.x - s.a.x) * ts[k]), y: snap(s.a.y + (s.b.y - s.a.y) * ts[k]) };
      const q = { x: snap(s.a.x + (s.b.x - s.a.x) * ts[k + 1]), y: snap(s.a.y + (s.b.y - s.a.y) * ts[k + 1]) };
      if (p.x === q.x && p.y === q.y) continue;
      const k1 = key(p), k2 = key(q);
      const id = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      if (seen.has(id)) continue; // the same edge from two shapes counts once
      seen.add(id);
      out.push([p, q]);
      srcOut?.push(s.src);
    }
  }
  return out;
}

/**
 * Walks the faces of the cut-up edges. Returns every closed cycle with its signed area and its
 * half-edges (2·edge for a → b, 2·edge + 1 for b → a).
 */
function traceFaces(edges: [Vec, Vec][]): { ring: Vec[]; area: number; halfEdges: number[] }[] {
  const ids = new Map<string, number>();
  const pts: Vec[] = [];
  const vid = (p: Vec) => {
    const k = key(p);
    let i = ids.get(k);
    if (i == null) { i = pts.length; pts.push(p); ids.set(k, i); }
    return i;
  };
  const from: number[] = [], to: number[] = [];
  const outOf: number[][] = [];
  edges.forEach(([a, b], e) => {
    const i = vid(a), j = vid(b);
    from[2 * e] = i; to[2 * e] = j; from[2 * e + 1] = j; to[2 * e + 1] = i;
    (outOf[i] ??= []).push(2 * e);
    (outOf[j] ??= []).push(2 * e + 1);
  });
  // Outgoing half-edges at each vertex, sorted by angle, and where each sits in its list.
  const ang = new Float64Array(2 * edges.length);
  for (let h = 0; h < ang.length; h++) { const p = pts[from[h]], q = pts[to[h]]; ang[h] = Math.atan2(q.y - p.y, q.x - p.x); }
  const pos = new Int32Array(2 * edges.length);
  for (const list of outOf) {
    if (!list) continue;
    list.sort((x, y) => ang[x] - ang[y]);
    list.forEach((h, k) => { pos[h] = k; });
  }
  const used = new Uint8Array(2 * edges.length);
  const faces: { ring: Vec[]; area: number; halfEdges: number[] }[] = [];
  for (const list of outOf) {
    if (!list) continue;
    for (const start of list) {
      if (used[start]) continue;
      const ring: Vec[] = [];
      const halfEdges: number[] = [];
      let h = start;
      let guard = 0;
      while (!used[h] && guard++ < 1000000) {
        used[h] = 1;
        halfEdges.push(h);
        ring.push(pts[from[h]]);
        // At its end, turn to the edge just before the way back (keeps the face on one side).
        const around = outOf[to[h]];
        h = around[(pos[h ^ 1] - 1 + around.length) % around.length];
      }
      if (ring.length >= 3) faces.push({ ring, area: ringArea(ring), halfEdges });
    }
  }
  return faces;
}

/** A ring's box: [minX, minY, maxX, maxY]. */
export function ringBox(r: Vec[]): number[] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of r) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
  return [x0, y0, x1, y1];
}

/** A point safely inside a face (and outside its holes). */
export function interiorPoint(outer: Vec[], holes: Vec[][]): Vec | null {
  const sign = Math.sign(ringArea(outer)) || 1;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i], b = outer[(i + 1) % outer.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    for (const d of [0.02, 0.1, 0.4]) {
      // Left or right of the edge depending on winding.
      const nx = (-(b.y - a.y) / len) * sign * d, ny = ((b.x - a.x) / len) * sign * d;
      for (const f of [0.5, 0.25, 0.75]) {
        const p = { x: a.x + (b.x - a.x) * f + nx, y: a.y + (b.y - a.y) * f + ny };
        if (pointInRing(p, outer) && !holes.some((h) => pointInRing(p, h))) return p;
      }
    }
  }
  return null;
}

/** The smallest filled face a negative (outer-border) face lies in, or -1 (it is on the outside). */
function ownerFace(h: { ring: Vec[]; area: number }, positive: { ring: Vec[]; area: number }[], boxes?: number[][]): number {
  let best = -1;
  const hb = boxes ? ringBox(h.ring) : null;
  for (let i = 0; i < positive.length; i++) {
    const pf = positive[i];
    if (pf.area <= -h.area + 1e-6) continue;
    if (hb && boxes) { const b = boxes[i]; if (hb[0] < b[0] - 1e-6 || hb[1] < b[1] - 1e-6 || hb[2] > b[2] + 1e-6 || hb[3] > b[3] + 1e-6) continue; }
    if (!h.ring.every((p) => pointInRing(p, pf.ring) || pf.ring.some((q) => q.x === p.x && q.y === p.y))) continue;
    if (!pointInRing(h.ring[0], pf.ring) && !pointInRing({ x: (h.ring[0].x + h.ring[1].x) / 2, y: (h.ring[0].y + h.ring[1].y) / 2 }, pf.ring)) continue;
    if (best < 0 || pf.area < positive[best].area) best = i;
  }
  return best;
}

/**
 * The areas a set of lines (open or closed polylines) closes off, as a cutter would leave them:
 * every bounded face of their arrangement, and every edge with the faces on its two sides
 * (-1 = the outside). Edges with the same face on both sides (loose ends) are left out.
 */
export function lineFaces(lines: { pts: Vec[]; closed: boolean }[], minArea = 1e-4): { faces: { ring: Vec[]; area: number }[]; edges: { a: Vec; b: Vec; sides: [number, number] }[] } {
  const rings = lines.map((l) => l.pts.map((p) => ({ x: snap(p.x), y: snap(p.y) })));
  const segs = splitSegments(rings, lines.map((l) => l.closed));
  const all = traceFaces(segs);
  const faces = all.filter((f) => f.area > minArea);
  const owner = new Map<number, number>();
  faces.forEach((f, i) => { for (const e of f.halfEdges) owner.set(e, i); });
  const boxes = faces.map((f) => ringBox(f.ring));
  for (const f of all) if (f.area < 0) { const o = ownerFace(f, faces, boxes); for (const e of f.halfEdges) owner.set(e, o); }
  const edges: { a: Vec; b: Vec; sides: [number, number] }[] = [];
  for (const [e, [a, b]] of segs.entries()) {
    const s1 = owner.get(2 * e) ?? -1, s2 = owner.get(2 * e + 1) ?? -1;
    if (s1 !== s2) edges.push({ a, b, sides: [s1, s2] });
  }
  return { faces: faces.map(({ ring, area }) => ({ ring, area })), edges };
}

/** Lines cut where they meet, as edges, each with the index of the line it came from. */
export interface CutLines { edges: [Vec, Vec][]; src: number[] }

/** Cuts lines (open or closed polylines) where they cross, touch or overlap; points snap to 1/100. */
export function cutLines(lines: { pts: Vec[]; closed: boolean }[]): CutLines {
  const src: number[] = [];
  const edges = splitSegments(lines.map((l) => l.pts.map((p) => ({ x: snap(p.x), y: snap(p.y) }))), lines.map((l) => l.closed), src);
  return { edges, src };
}

/** An area closed off by lines: its outside, its holes, and the lines its edges came from. */
export interface LineRegion {
  /** First ring is the outside, the rest are holes (they wind the other way). */
  rings: Vec[][];
  area: number;
  /** [minX, minY, maxX, maxY] of the outside. */
  box: number[];
  /** Indexes of the lines (as given to cutLines) its outside and holes run along. */
  srcs: number[];
}

/**
 * Every bounded area of cut lines (from cutLines, or a subset of its edges), with holes where
 * separate pieces of lines lie inside it. Loose ends stay in the rings, walked both ways (they
 * cancel out when the rings are merged).
 */
export function edgeRegions(cut: CutLines, minArea = 1e-4): LineRegion[] {
  const all = traceFaces(cut.edges);
  const positive = all.filter((f) => f.area > minArea);
  const boxes = positive.map((f) => ringBox(f.ring));
  const holes = new Map<number, typeof all>();
  for (const h of all) {
    if (h.area >= -1e-9) continue;
    const o = ownerFace(h, positive, boxes);
    if (o < 0) continue;
    if (!holes.has(o)) holes.set(o, []);
    holes.get(o)!.push(h);
  }
  return positive.map((f, i) => {
    const hs = holes.get(i) ?? [];
    const srcs = new Set<number>();
    for (const g of [f, ...hs]) for (const h of g.halfEdges) srcs.add(cut.src[h >> 1]);
    return { rings: [f.ring, ...hs.map((h) => h.ring)], area: f.area + hs.reduce((s, h) => s + h.area, 0), box: boxes[i], srcs: [...srcs] };
  });
}

/** Cuts overlapping shapes into all their regions. Regions outside every shape are left out. */
export function buildRegions(shapes: InputShape[], minArea = 0.5): Region[] {
  const rings = shapes.map((s) => s.ring.map((p) => ({ x: snap(p.x), y: snap(p.y) })));
  const faces = traceFaces(splitSegments(rings));
  // Faces winding one way are filled areas; the other way are outer borders of a connected piece,
  // which act as holes of whatever face surrounds them.
  const positive = faces.filter((f) => f.area > 0);
  const negative = faces.filter((f) => f.area < 0);
  const holesOf = new Map<number, Vec[][]>();
  const boxes = positive.map((f) => ringBox(f.ring));
  for (const h of negative) {
    const best = ownerFace(h, positive, boxes);
    if (best >= 0) {
      if (!holesOf.has(best)) holesOf.set(best, []);
      holesOf.get(best)!.push(h.ring);
    }
  }
  const regions: Region[] = [];
  positive.forEach((f, i) => {
    const holes = holesOf.get(i) ?? [];
    const area = f.area + holes.reduce((s, h) => s + ringArea(h), 0);
    if (area < minArea) return;
    const p = interiorPoint(f.ring, holes);
    if (!p) return;
    const members = shapes.filter((_, si) => pointInRing(p, rings[si])).map((sh) => sh.id);
    if (members.length) regions.push({ rings: [f.ring, ...holes], members, area });
  });
  return regions;
}

/**
 * Joins regions into outlines: edges shared by two chosen regions disappear,
 * the rest are chained into closed rings (outsides and holes).
 */
export function mergeRegions(regions: Region[]): Vec[][] {
  const edges = new Map<string, [Vec, Vec]>();
  for (const r of regions) {
    for (const ring of r.rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const fwd = `${key(a)}>${key(b)}`, rev = `${key(b)}>${key(a)}`;
        if (edges.has(rev)) edges.delete(rev);
        else edges.set(fwd, [a, b]);
      }
    }
  }
  const byStart = new Map<string, [Vec, Vec][]>();
  for (const e of edges.values()) {
    const k = key(e[0]);
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k)!.push(e);
  }
  const rings: Vec[][] = [];
  const take = (k: string) => { const l = byStart.get(k); const e = l?.pop(); if (l && !l.length) byStart.delete(k); return e; };
  while (byStart.size) {
    const startKey = byStart.keys().next().value as string;
    const ring: Vec[] = [];
    let e = take(startKey);
    let guard = 0;
    while (e && guard++ < 100000) {
      ring.push(e[0]);
      if (key(e[1]) === startKey) break;
      e = take(key(e[1]));
    }
    if (ring.length >= 3) rings.push(simplifyRing(ring));
  }
  return rings.filter((r) => r.length >= 3);
}

/** Removes points in the middle of straight runs. */
export function simplifyRing(ring: Vec[], tol = 0.02): Vec[] {
  let pts = ring;
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      const len = Math.hypot(c.x - a.x, c.y - a.y) || 1;
      if (Math.abs(cross) / len < tol) { pts = pts.filter((_, j) => j !== i); changed = true; break; }
    }
  }
  return pts;
}

export function ringsToD(rings: Vec[][]): string {
  const f = (n: number) => String(Number(n.toFixed(2)));
  return rings.map((r) => `M${r.map((p) => `${f(p.x)} ${f(p.y)}`).join(' L')} Z`).join(' ');
}
