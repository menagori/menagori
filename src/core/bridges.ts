// Bridges for cutting: filled areas with holes get thin gaps (bridges) cut across them, so every
// piece is hole-free. In a stencil the filled area is cut away; without bridges the middle of an
// "O" (the hole) would fall out. Pure geometry on polygons, built on the shape builder's planar
// arrangement (core/arrangement.ts): subtracting a bridge = keeping the regions inside the outline
// and outside every hole and bar. See docs/polish.md (Add bridges, Cutout text).

import { buildRegions, lineFaces, mergeRegions, pointInRing, ringArea } from './arrangement';
import type { Region } from './arrangement';
import type { Vec } from './types';

/** A filled area: its outside ring and its holes (polygons). */
export interface Piece { outer: Vec[]; holes: Vec[][] }

/**
 * A closed shape as drawn, back to front: `ink` is its fill colour, or null when it paints the
 * background (cuts away). `rings`: a shape with holes or several parts (filled by the nonzero
 * rule: a ring running the other way is a hole); then `ring` is not used.
 */
export interface InkShape { id: string; ring: Vec[]; rings?: Vec[][]; ink: string | null }

/** What is seen in one colour: pieces, and the front-most shape painted in it (for its look). */
export interface InkPieces { ink: string; from: string; pieces: Piece[] }

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Rings from mergeRegions sorted into outsides (positive area) and their holes (negative). */
export function piecesOf(rings: Vec[][]): Piece[] {
  const outs = rings.filter((r) => ringArea(r) > 0).map((r) => ({ outer: r, holes: [] as Vec[][], area: ringArea(r) }));
  for (const h of rings.filter((r) => ringArea(r) < 0)) {
    let best: (typeof outs)[number] | null = null;
    for (const o of outs) {
      const inside = h.filter((p) => pointInRing(p, o.outer)).length;
      if (inside * 2 >= h.length && (!best || o.area < best.area)) best = o;
    }
    best?.holes.push(h);
  }
  return outs.map(({ outer, holes }) => ({ outer, holes }));
}

/** Pieces of rings filled even-odd (a letter's contours: a contour inside another is a hole). */
export function evenOddPieces(rings: Vec[][]): Piece[] {
  const regions = buildRegions(rings.map((ring, i) => ({ id: String(i), ring })), 0.01);
  return piecesOf(mergeRegions(regions.filter((r) => r.members.length % 2 === 1)));
}

/**
 * What a stack of shapes looks like, colour by colour: every overlap goes to the front-most shape
 * there; areas whose front shape paints the background are left out (holes).
 */
export function inkPieces(shapes: InkShape[]): InkPieces[] {
  // Every ring of every shape, with the way it runs (+1 / -1).
  const rings = shapes.flatMap((s, i) => (s.rings ?? [s.ring]).map((ring, k) => ({ id: `${i}:${k}`, ring, i, way: Math.sign(ringArea(ring)) || 1 })));
  const byId = new Map(rings.map((r) => [r.id, r]));
  const groups = new Map<string, { regions: Region[]; from: number }>();
  for (const r of buildRegions(rings.map((x) => ({ id: x.id, ring: x.ring })), 0.01)) {
    // A shape covers a region when its rings wind round it (a hole of its own winds back to 0).
    const wind = new Map<number, number>();
    for (const m of r.members) { const x = byId.get(m); if (x) wind.set(x.i, (wind.get(x.i) ?? 0) + x.way); }
    const covering = [...wind].filter(([, w]) => w !== 0).map(([i]) => i);
    if (!covering.length) continue;
    const top = Math.max(...covering);
    const ink = shapes[top]?.ink;
    if (!ink) continue;
    const g = groups.get(ink) ?? { regions: [], from: top };
    g.regions.push(r);
    g.from = Math.max(g.from, top);
    groups.set(ink, g);
  }
  return [...groups].map(([ink, g]) => ({ ink, from: shapes[g.from].id, pieces: piecesOf(mergeRegions(g.regions)) }));
}

/** Points along a ring, at most `step` apart (so a bridge can start in the middle of a long edge). */
function densify(ring: Vec[], step: number): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

function closestOnRing(p: Vec, ring: Vec[]): { q: Vec; d: number } {
  let best = { q: ring[0], d: Infinity };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const q = { x: a.x + dx * t, y: a.y + dy * t };
    const d = dist(p, q);
    if (d < best.d) best = { q, d };
  }
  return best;
}

/**
 * The shortest link from one of `idx` (indices into pts, a ring's points in order) to any of the
 * rings. When a stretch of points ties (a straight wall of even thickness), the middle of the
 * longest such stretch: bridges sit mid-wall, not at a corner.
 */
function shortestLink(pts: Vec[], idx: number[], rings: Vec[][], tol: number): { i: number; p: Vec; q: Vec; d: number } | null {
  const links = idx.map((i) => {
    let best = { q: pts[i], d: Infinity };
    for (const r of rings) { const c = closestOnRing(pts[i], r); if (c.d < best.d) best = c; }
    return { i, p: pts[i], q: best.q, d: best.d };
  });
  if (!links.length) return null;
  const min = Math.min(...links.map((l) => l.d));
  // Square on: the link crosses the hole's edge at a right angle (not at a corner).
  const square = (l: { i: number; p: Vec; q: Vec; d: number }) => {
    const a = pts[(l.i - 1 + pts.length) % pts.length], b = pts[(l.i + 1) % pts.length];
    const tx = b.x - a.x, ty = b.y - a.y, tl = Math.hypot(tx, ty) || 1;
    return l.d < 1e-9 || Math.abs(((l.q.x - l.p.x) * tx + (l.q.y - l.p.y) * ty) / (tl * l.d)) < 0.2;
  };
  let near = links.map((l) => l.d <= min + tol && square(l));
  if (!near.some(Boolean)) near = links.map((l) => l.d <= min + tol);
  // Longest run of near-shortest links (idx is in ring order; a run may wrap round the end).
  const n = links.length;
  const follows = (a: number, b: number) => near[a] && near[b] && links[b].i === (links[a].i + 1) % pts.length;
  if (near.every(Boolean) && links.every((_, k) => follows(k, (k + 1) % n))) return links[0]; // all the way round: any
  let bestStart = links.findIndex((l) => l.d === min), bestLen = 1;
  for (let s = 0; s < n; s++) {
    if (!near[s] || follows((s - 1 + n) % n, s)) continue; // only where a run starts
    let len = 1;
    while (len < n && follows((s + len - 1) % n, (s + len) % n)) len++;
    if (len > bestLen) { bestLen = len; bestStart = s; }
  }
  return links[(bestStart + Math.floor((bestLen - 1) / 2)) % n];
}

/** A bar `width` wide from p to q, reaching a little past both ends (so it cuts cleanly through curved edges). */
export function bar(p: Vec, q: Vec, width: number): Vec[] {
  let dx = q.x - p.x, dy = q.y - p.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
  const ext = width * 0.6, h = width / 2;
  const a = { x: p.x - dx * ext, y: p.y - dy * ext }, b = { x: q.x + dx * ext, y: q.y + dy * ext };
  return [
    { x: a.x - dy * h, y: a.y + dx * h }, { x: b.x - dy * h, y: b.y + dx * h },
    { x: b.x + dy * h, y: b.y - dx * h }, { x: a.x + dy * h, y: a.y - dx * h },
  ];
}

/**
 * Where to cut bridges for one piece: each hole (that `wants` says to) gets one bar along the
 * shortest way to the outside or to another hole, and with `two` a second one from the opposite
 * side of the hole (an "O" becomes two halves, like a stencil letter).
 */
export function bridgeBars(piece: Piece, width: number, two: boolean, wants: (hole: Vec[]) => boolean = () => true): Vec[][] {
  const bars: Vec[][] = [];
  piece.holes.forEach((h, hi) => {
    if (!wants(h)) return;
    const others = [piece.outer, ...piece.holes.filter((_, j) => j !== hi)];
    const pts = densify(h, Math.max(width / 2, 1e-3));
    const tol = width * 0.05;
    const first = shortestLink(pts, pts.map((_, i) => i), others, tol);
    if (!first) return;
    bars.push(bar(first.p, first.q, width));
    if (!two || pts.length < 8) return;
    // The second bridge starts on the far side: the middle 40% of the hole's outline away from the first.
    const n = pts.length;
    const far = pts.map((_, i) => i).filter((i) => { const k = (i - first.i + n) % n; return k > n * 0.3 && k < n * 0.7; });
    const second = shortestLink(pts, far, others, tol);
    if (second && dist(second.p, first.p) > width * 2) bars.push(bar(second.p, second.q, width));
  });
  return bars;
}

/** A piece minus some bars. */
export function subtractBars(piece: Piece, bars: Vec[][]): Piece[] {
  if (!bars.length) return [piece];
  const shapes = [{ id: 'o', ring: piece.outer }, ...piece.holes.map((ring, i) => ({ id: `h${i}`, ring })), ...bars.map((ring, i) => ({ id: `b${i}`, ring }))];
  const keep = buildRegions(shapes, 0.01).filter((r) => r.members.length === 1 && r.members[0] === 'o');
  return piecesOf(mergeRegions(keep));
}

/**
 * Bridges cut until no piece has a hole left (that `wants` bridging). Two bridges per hole on the
 * first pass with `two`; holes joined by a bridge into one bigger hole get one more on a later pass.
 */
export function bridgePieces(pieces: Piece[], width: number, two: boolean, wants: (hole: Vec[]) => boolean = () => true): { pieces: Piece[]; bridges: number } {
  let cur = pieces;
  let bridges = 0;
  const holes = (ps: Piece[]) => ps.reduce((n, p) => n + p.holes.filter(wants).length, 0);
  for (let pass = 0; pass < 32 && holes(cur) > 0; pass++) {
    const before = holes(cur);
    const next: Piece[] = [];
    for (const p of cur) {
      const bars = bridgeBars(p, width, two && pass === 0, wants);
      bridges += bars.length;
      next.push(...subtractBars(p, bars));
    }
    cur = next;
    if (holes(cur) >= before) break; // bars too thin to open anything: stop rather than loop
  }
  return { pieces: cur, bridges };
}

/**
 * Gaps for cut lines (strokes, not fills): every area the lines close off (a loop, or strokes
 * meeting round it) would fall out, so each gets a gap in one of its edges, chosen outward from
 * the outside like a spanning tree: the longest edge between an area already held and one not
 * yet held. With `two`, each area gets a second gap on its own outline, as far from the first as
 * it can. Areas `wants` turns down, and specks less than four widths round, get no gap of their
 * own. Returns the gap centres and how many areas got one.
 */
export function lineGaps(lines: { pts: Vec[]; closed: boolean }[], width: number, two: boolean, wants: (ring: Vec[]) => boolean = () => true): { gaps: Vec[]; islands: number } {
  // An end that stops less than half a bridge short of another line counts as touching it (the
  // sliver left would be no real hold: Hershey's A stops its bar just short of the legs). The
  // joins are only for finding areas; a gap is never put on one.
  const near = (p: Vec, pts: Vec[], closed: boolean, skip: (i: number) => boolean) => {
    let best: { q: Vec; d: number } | null = null;
    for (let i = 0; i < (closed ? pts.length : pts.length - 1); i++) {
      if (skip(i)) continue;
      const a = pts[i], b = pts[(i + 1) % pts.length], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const u = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
      const q = { x: a.x + dx * u, y: a.y + dy * u }, d = dist(p, q);
      if (!best || d < best.d) best = { q, d };
    }
    return best;
  };
  const joins: { pts: Vec[]; closed: boolean }[] = [];
  lines.forEach((l, li) => {
    if (l.closed || l.pts.length < 2) return;
    for (const [end, at] of [[l.pts[0], 0], [l.pts[l.pts.length - 1], l.pts.length - 2]] as [Vec, number][]) {
      // Its own line counts only away from this end (a few segments on).
      const found = lines.map((o, oi) => near(end, o.pts, o.closed, (i) => oi === li && Math.abs(i - at) <= 2));
      const best = found.reduce<{ q: Vec; d: number } | null>((b, c) => (c && (!b || c.d < b.d) ? c : b), null);
      if (best && best.d > 1e-6 && best.d < width / 2) joins.push({ pts: [end, best.q], closed: false });
    }
  });
  const { faces, edges: all } = lineFaces([...lines, ...joins]);
  if (!faces.length) return { gaps: [], islands: 0 };
  const onLine = (m: Vec) => lines.some((l) => { const c = near(m, l.pts, l.closed, () => false); return !!c && c.d < 0.05; });
  const edges = all.filter((e) => onLine({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }));
  const len = (e: { a: Vec; b: Vec }) => dist(e.a, e.b);
  const mid = (e: { a: Vec; b: Vec }) => ({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 });
  // Specks (a dot drawn as a tiny loop) are left alone: a gap would cut most of them away.
  const round = (r: Vec[]) => r.reduce((l, p, i) => l + dist(p, r[(i + 1) % r.length]), 0);
  const want = faces.map((f) => round(f.ring) >= width * 4 && wants(f.ring));
  const held = new Set<number>([-1]);
  const first = new Map<number, Vec>();
  const gaps: Vec[] = [];
  while (held.size <= faces.length) {
    let best: (typeof edges)[number] | null = null, next = -1;
    for (const e of edges) {
      const [s, t] = e.sides;
      const reach = held.has(s) && !held.has(t) ? t : held.has(t) && !held.has(s) ? s : null;
      if (reach == null || (best && len(e) <= len(best))) continue;
      best = e; next = reach;
    }
    if (!best) break; // the rest is not linked to anything held (cannot happen for faces of one arrangement)
    held.add(next);
    if (!want[next]) continue;
    gaps.push(mid(best));
    first.set(next, mid(best));
  }
  if (two) {
    faces.forEach((_, i) => {
      const at = first.get(i);
      if (!at) return;
      let best: Vec | null = null, far = width * 2;
      for (const e of edges) {
        if (!e.sides.includes(i) || len(e) < width) continue;
        const m = mid(e), d = dist(m, at);
        if (d > far) { far = d; best = m; }
      }
      if (best) gaps.push(best);
    });
  }
  return { gaps, islands: want.filter(Boolean).length };
}

/** Groups of items whose boxes overlap (directly or through others), so each group is worked out on its own. */
export function overlapGroups<T>(items: T[], box: (t: T) => { x0: number; y0: number; x1: number; y1: number }): T[][] {
  const bs = items.map(box);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = bs[i], b = bs[j];
      if (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, T[]>();
  items.forEach((t, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), t]); });
  return [...groups.values()];
}

export const ringBox = (ring: Vec[]) => ({
  x0: Math.min(...ring.map((p) => p.x)), y0: Math.min(...ring.map((p) => p.y)),
  x1: Math.max(...ring.map((p) => p.x)), y1: Math.max(...ring.map((p) => p.y)),
});
