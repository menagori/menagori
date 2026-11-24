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

interface Seg { a: Vec; b: Vec; cuts: number[] }

/** Cuts every segment where it meets another one (crossings, touches and overlaps). Rings are closed unless `closed[i]` is false (an open line). */
function splitSegments(rings: Vec[][], closed?: boolean[]): [Vec, Vec][] {
  const segs: Seg[] = [];
  for (const [ri, r] of rings.entries()) {
    for (let i = 0; i < (closed && !closed[ri] ? r.length - 1 : r.length); i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      if (a.x !== b.x || a.y !== b.y) segs.push({ a, b, cuts: [0, 1] });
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
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const A = box[i], B = box[j];
      if (A[0] > B[2] + 1e-6 || B[0] > A[2] + 1e-6 || A[1] > B[3] + 1e-6 || B[1] > A[3] + 1e-6) continue;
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
    }
  }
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
    }
  }
  return out;
}

/** Walks the faces of the cut-up edges. Returns every closed cycle with its signed area. */
function traceFaces(edges: [Vec, Vec][]): { ring: Vec[]; area: number; halfEdges: string[] }[] {
  const pts = new Map<string, Vec>();
  const out = new Map<string, string[]>();
  const add = (a: Vec, b: Vec) => {
    pts.set(key(a), a); pts.set(key(b), b);
    if (!out.has(key(a))) out.set(key(a), []);
    out.get(key(a))!.push(key(b));
  };
  for (const [a, b] of edges) { add(a, b); add(b, a); }
  // Outgoing edges at each vertex, sorted by angle.
  const sorted = new Map<string, string[]>();
  for (const [k, list] of out) {
    const p = pts.get(k)!;
    sorted.set(k, list.slice().sort((x, y) => {
      const a = pts.get(x)!, b = pts.get(y)!;
      return Math.atan2(a.y - p.y, a.x - p.x) - Math.atan2(b.y - p.y, b.x - p.x);
    }));
  }
  const used = new Set<string>();
  const faces: { ring: Vec[]; area: number; halfEdges: string[] }[] = [];
  for (const [from, list] of sorted) {
    for (const to of list) {
      if (used.has(`${from}>${to}`)) continue;
      const ring: Vec[] = [];
      const halfEdges: string[] = [];
      let u = from, v = to;
      let guard = 0;
      while (!used.has(`${u}>${v}`) && guard++ < 100000) {
        used.add(`${u}>${v}`);
        halfEdges.push(`${u}>${v}`);
        ring.push(pts.get(u)!);
        // At v, turn to the edge just before the way back (keeps the face on one side).
        const around = sorted.get(v)!;
        const back = around.indexOf(u);
        const next = around[(back - 1 + around.length) % around.length];
        u = v; v = next;
      }
      if (ring.length >= 3) faces.push({ ring, area: ringArea(ring), halfEdges });
    }
  }
  return faces;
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
function ownerFace(h: { ring: Vec[]; area: number }, positive: { ring: Vec[]; area: number }[]): number {
  let best = -1;
  for (let i = 0; i < positive.length; i++) {
    const pf = positive[i];
    if (pf.area <= -h.area + 1e-6) continue;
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
  const owner = new Map<string, number>();
  faces.forEach((f, i) => { for (const e of f.halfEdges) owner.set(e, i); });
  for (const f of all) if (f.area < 0) { const o = ownerFace(f, faces); for (const e of f.halfEdges) owner.set(e, o); }
  const edges: { a: Vec; b: Vec; sides: [number, number] }[] = [];
  for (const [a, b] of segs) {
    const s1 = owner.get(`${key(a)}>${key(b)}`) ?? -1, s2 = owner.get(`${key(b)}>${key(a)}`) ?? -1;
    if (s1 !== s2) edges.push({ a, b, sides: [s1, s2] });
  }
  return { faces: faces.map(({ ring, area }) => ({ ring, area })), edges };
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
  for (const h of negative) {
    const best = ownerFace(h, positive);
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
