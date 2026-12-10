// Fill tool geometry (a paint bucket that works like a brush): the lines of a drawing close off
// areas; a stroke picks the areas it passes through, and they become one filled outline that
// fits them. Lines that almost meet count as closed (gap bridges), and little pieces of lines
// inside an area are filled over instead of cut out (skip small bits).
//
// Built in two steps so the brush is cheap: buildFillAreas works out every area once (lines →
// areas), then `at` / `along` only look up which areas a point or a piece of stroke is in.
// fillShape joins the picked areas into one outline, once, when the stroke ends.
//
// Everything is on the artboard. Outlines run along the middle of the lines (the fill goes
// under them, see docs/plans/fill-tool.md).

import { cutLines, edgeRegions, interiorPoint, mergeRegions, pointInRing, ringArea } from './arrangement';
import type { CutLines, LineRegion } from './arrangement';
import { offsetParts } from './combine';
import { fitCurves } from './curveFit';
import { pointsToD } from './pathPoints';
import type { SceneLine } from './extendTrim';
import type { PathPoint, SceneNode, Vec } from './types';

/** A line or outline on the artboard. */
export interface FillLine {
  pts: Vec[];
  closed: boolean;
  /** The layer it belongs to ('' for none). */
  id: string;
}

export interface FillOptions {
  /** Lines that almost meet, this near (artboard px) or nearer, count as closed. */
  gap: number;
  /** Pieces of lines no bigger than this (artboard px, their longer side) are filled over. 0: none. */
  skip: number;
  /** The artboard's edge counts as a line. */
  artboard?: { width: number; height: number };
}

/** An area a stroke can pick. */
export interface FillRegion {
  /** The outside, then holes (winding the other way). */
  rings: Vec[][];
  area: number;
  /** [minX, minY, maxX, maxY] of the outside. */
  box: number[];
  /** The layers whose lines it runs along. */
  ids: string[];
  /** It runs along the artboard's edge. */
  edge: boolean;
  /** Inside a little piece of lines that the big areas fill over. */
  small: boolean;
  /** For a small area: the big area it lies in (-1: none). */
  within: number;
}

export interface Bridge { a: Vec; b: Vec }

export interface FillAreas {
  regions: FillRegion[];
  /** Where gaps were closed (for the preview; not the mouths of bays, see expand). */
  bridges: Bridge[];
  /**
   * The picked areas with the areas that go with them: a bay (an area closed off only because a
   * bridge cut across its wide mouth) goes with the area it opens onto, both ways.
   */
  expand(picked: Iterable<number>): number[];
  /** The area at a point (a small one wins over the big one around it), or -1. */
  at(p: Vec): number;
  /** The areas the stroke p → q passes through after leaving p (q's own included), in order. */
  along(p: Vec, q: Vec): number[];
}

/** Two ends nearer than this already touch (the arrangement's own tolerance, 0.5 / 100). */
const TOUCH = 0.005;
/** A bridge to a line goes this much past it, so it surely crosses it after snapping. */
const OVERSHOOT = 0.05;
/** The smallest gap closed, even with Close gaps at 0 (rounding in transformed lines). */
const MIN_GAP = 0.05;
/** Two open ends win over a line this many times nearer (else the line wins). */
const ENDS_WIN = 1.5;
/** A line's own two ends pair up only if it is this many times longer than the gap between them. */
const SELF_CLOSE = 3;

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Scene lines (core/extendTrim.ts) as fill lines: a filled open line is filled as if closed. */
export function fillLinesFromScene(lines: SceneLine[]): FillLine[] {
  return lines.map((l) => ({ pts: l.pts, closed: l.closed || l.filled, id: l.id }));
}

// ---------- Close gaps ----------

interface LineSeg { a: Vec; b: Vec; line: number; s0: number; s1: number }

/** A grid of segments for "what is near here". */
class SegGrid {
  private cells = new Map<string, number[]>();
  constructor(readonly segs: LineSeg[], private cell: number) {
    segs.forEach((s, i) => this.each(Math.min(s.a.x, s.b.x), Math.min(s.a.y, s.b.y), Math.max(s.a.x, s.b.x), Math.max(s.a.y, s.b.y), (k) => {
      const l = this.cells.get(k);
      if (l) l.push(i); else this.cells.set(k, [i]);
    }));
  }
  private each(x0: number, y0: number, x1: number, y1: number, fn: (k: string) => void) {
    const c = this.cell;
    const cx0 = Math.floor(x0 / c), cx1 = Math.floor(x1 / c), cy0 = Math.floor(y0 / c), cy1 = Math.floor(y1 / c);
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) fn(`${x},${y}`);
  }
  near(p: Vec, r: number): number[] {
    const out = new Set<number>();
    this.each(p.x - r, p.y - r, p.x + r, p.y + r, (k) => { for (const i of this.cells.get(k) ?? []) out.add(i); });
    return [...out];
  }
}

function closestOnSeg(p: Vec, a: Vec, b: Vec): Vec {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** How far along the ray o + d·s (s in 0…len) it meets segment a–b, or null. */
function rayHit(o: Vec, d: Vec, len: number, a: Vec, b: Vec): number | null {
  const sx = b.x - a.x, sy = b.y - a.y;
  const den = d.x * sy - d.y * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = a.x - o.x, qy = a.y - o.y;
  const s = (qx * sy - qy * sx) / den;
  const v = (qx * d.y - qy * d.x) / den;
  if (s < 0 || s > len || v < -1e-9 || v > 1 + 1e-9) return null;
  return s;
}

/**
 * Bridges for the open ends of lines that stop short of something, at most `gap` away. For each
 * end: another open end (two ends that don't quite meet), unless a line is much nearer; else the
 * line carried on straight hits a line (a T whose stem stops short); else the nearest point of
 * any line. A line's own two ends pair up when it is long enough to bend round (a circle drawn
 * with a gap), not when they are its whole length apart (a short tick). An end that already
 * touches something gets none; each end gets at most one.
 */
export function gapBridges(lines: FillLine[], gap: number): Bridge[] {
  gap = Math.max(gap, MIN_GAP);
  const segs: LineSeg[] = [];
  const lengths: number[] = [];
  lines.forEach((l, li) => {
    let s = 0;
    const n = l.pts.length;
    for (let i = 0; i < (l.closed ? n : n - 1); i++) {
      const a = l.pts[i], b = l.pts[(i + 1) % n];
      const d = dist(a, b);
      if (d < 1e-9) continue;
      segs.push({ a, b, line: li, s0: s, s1: s + d });
      s += d;
    }
    lengths.push(s);
  });
  // Ends of open lines, with the direction the line was going.
  interface End { p: Vec; dir: Vec; line: number; atStart: boolean; done: boolean }
  const ends: End[] = [];
  lines.forEach((l, li) => {
    if (l.closed || l.pts.length < 2 || lengths[li] < 1e-9) return;
    const back = Math.min(Math.max(gap, 1), lengths[li] / 2);
    for (const atStart of [true, false]) {
      const pts = atStart ? l.pts : [...l.pts].reverse();
      const p = pts[0];
      let q = pts[1], walked = 0;
      for (let i = 1; i < pts.length; i++) {
        walked += dist(pts[i - 1], pts[i]);
        q = pts[i];
        if (walked >= back) break;
      }
      const d = dist(p, q);
      if (d < 1e-9) continue;
      ends.push({ p, dir: { x: (p.x - q.x) / d, y: (p.y - q.y) / d }, line: li, atStart, done: false });
    }
  });
  if (!ends.length) return [];
  const grid = new SegGrid(segs, Math.max(gap * 2, 4));
  const endGrid = new SegGrid(ends.map((e, i) => ({ a: e.p, b: e.p, line: i, s0: 0, s1: 0 })), Math.max(gap * 2, 4));
  // Its own line counts only further along than this (else every end would touch itself).
  const ownSkip = Math.max(2 * gap, 1);
  const own = (e: End, s: LineSeg) => s.line === e.line && (e.atStart ? s.s0 < ownSkip : s.s1 > lengths[e.line] - ownSkip);

  const out: Bridge[] = [];
  // An open end right where a bridge lands is closed by it, and needs none of its own.
  const landed = (b: Vec) => { for (const i of endGrid.near(b, 2 * OVERSHOOT)) if (dist(ends[i].p, b) <= 2 * OVERSHOOT) ends[i].done = true; };
  for (const e of ends) {
    if (e.done) continue;
    const near = grid.near(e.p, gap + OVERSHOOT).map((i) => segs[i]).filter((s) => !own(e, s));
    let best: { c: Vec; d: number } | null = null;
    for (const s of near) {
      const c = closestOnSeg(e.p, s.a, s.b);
      const d = dist(c, e.p);
      if (!best || d < best.d) best = { c, d };
    }
    if (best && best.d <= TOUCH) continue;
    // Carried on straight.
    let hit = Infinity;
    for (const s of near) { const h = rayHit(e.p, e.dir, gap, s.a, s.b); if (h != null && h < hit) hit = h; }
    // Another open end.
    let other: End | null = null, od = Infinity;
    for (const i of endGrid.near(e.p, gap)) {
      const f = ends[i];
      if (f === e) continue;
      const d = dist(f.p, e.p);
      if (f.line === e.line && lengths[e.line] < SELF_CLOSE * d) continue;
      if (d <= gap && d < od) { od = d; other = f; }
    }
    // 1. Two ends that almost meet, unless a line is much nearer: a gap between two ends is what
    // Close gaps is for, and shooting past it to some line nearby cuts off a pocket instead.
    const rival = hit <= gap ? hit : best && best.d <= gap ? best.d : Infinity;
    if (other && od <= ENDS_WIN * rival) {
      out.push({ a: e.p, b: other.p });
      e.done = other.done = true;
      continue;
    }
    // 2. Carried on straight.
    if (hit <= gap) {
      const b = { x: e.p.x + e.dir.x * (hit + OVERSHOOT), y: e.p.y + e.dir.y * (hit + OVERSHOOT) };
      out.push({ a: e.p, b });
      e.done = true;
      landed(b);
      continue;
    }
    // 3. The nearest point of any line.
    if (best && best.d <= gap) {
      const k = (best.d + OVERSHOOT) / best.d;
      const b = { x: e.p.x + (best.c.x - e.p.x) * k, y: e.p.y + (best.c.y - e.p.y) * k };
      out.push({ a: e.p, b });
      e.done = true;
      landed(b);
    }
  }
  return out;
}

// ---------- Areas ----------

const inRegion = (r: { rings: Vec[][]; box: number[] }, p: Vec) =>
  p.x >= r.box[0] && p.x <= r.box[2] && p.y >= r.box[1] && p.y <= r.box[3] &&
  pointInRing(p, r.rings[0]) && !r.rings.slice(1).some((h) => pointInRing(p, h));

/** Pieces of lines (connected through crossings and touches), as a component index per edge. */
function components(cut: CutLines): { comp: number[]; boxes: number[][]; srcs: Set<number>[] } {
  const index = new Map<string, number>();
  const parent: number[] = [];
  const id = (p: Vec) => {
    const k = `${p.x},${p.y}`;
    let i = index.get(k);
    if (i == null) { i = parent.length; parent.push(i); index.set(k, i); }
    return i;
  };
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const ends = cut.edges.map(([a, b]) => [id(a), id(b)]);
  for (const [i, j] of ends) { const a = find(i), b = find(j); if (a !== b) parent[a] = b; }
  const compOf = new Map<number, number>();
  const boxes: number[][] = [], srcs: Set<number>[] = [];
  const comp = cut.edges.map(([a, b], e) => {
    const r = find(ends[e][0]);
    let c = compOf.get(r);
    if (c == null) { c = boxes.length; compOf.set(r, c); boxes.push([Infinity, Infinity, -Infinity, -Infinity]); srcs.push(new Set()); }
    const bx = boxes[c];
    for (const p of [a, b]) { bx[0] = Math.min(bx[0], p.x); bx[1] = Math.min(bx[1], p.y); bx[2] = Math.max(bx[2], p.x); bx[3] = Math.max(bx[3], p.y); }
    srcs[c].add(cut.src[e]);
    return c;
  });
  return { comp, boxes, srcs };
}

/**
 * Every area the lines close off, ready for picking. Gaps up to `gap` are bridged, pieces of
 * lines up to `skip` are filled over (they keep areas of their own, picked only from inside
 * them), and the artboard's edge is a line.
 */
export function buildFillAreas(lines: FillLine[], opts: FillOptions): FillAreas {
  const bridges = gapBridges(lines, opts.gap);
  const all: { pts: Vec[]; closed: boolean; id: string }[] = [...lines];
  const board = opts.artboard ? all.length : -1;
  if (opts.artboard) {
    const { width: w, height: h } = opts.artboard;
    all.push({ pts: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], closed: true, id: '' });
  }
  for (const b of bridges) all.push({ pts: [b.a, b.b], closed: false, id: '' });
  const cut = cutLines(all);

  const { comp, boxes, srcs } = components(cut);
  const isSmall = boxes.map((b, c) => opts.skip > 0 && !srcs[c].has(board) && Math.max(b[2] - b[0], b[3] - b[1]) <= opts.skip);
  const big: CutLines = { edges: [], src: [] }, small: CutLines = { edges: [], src: [] };
  cut.edges.forEach((e, i) => { const to = isSmall[comp[i]] ? small : big; to.edges.push(e); to.src.push(cut.src[i]); });

  const toRegion = (r: LineRegion, isSmallArea: boolean): FillRegion => ({
    rings: r.rings, area: r.area, box: r.box,
    ids: [...new Set(r.srcs.map((s) => all[s].id).filter(Boolean))],
    edge: r.srcs.includes(board),
    small: isSmallArea, within: -1,
  });
  const regions = edgeRegions(big).map((r) => toRegion(r, false));
  const nBig = regions.length;
  const bigAt = (p: Vec) => { for (let i = 0; i < nBig; i++) if (inRegion(regions[i], p)) return i; return -1; };
  const firstBridge = all.length - bridges.length;
  const bridgeOf = new Map<string, number>();
  cut.edges.forEach(([a, b], i) => {
    if (cut.src[i] < firstBridge) return;
    bridgeOf.set(`${a.x},${a.y},${b.x},${b.y}`, cut.src[i] - firstBridge);
    bridgeOf.set(`${b.x},${b.y},${a.x},${a.y}`, cut.src[i] - firstBridge);
  });
  const bays = joinBays(regions, bridgeOf, bigAt, Math.max(opts.gap, MIN_GAP));
  for (const r of edgeRegions(small)) {
    const f = toRegion(r, true);
    const p = interiorPoint(f.rings[0], f.rings.slice(1));
    f.within = p ? bigAt(p) : -1;
    regions.push(f);
  }
  const at = (p: Vec) => {
    for (let i = nBig; i < regions.length; i++) if (inRegion(regions[i], p)) return i;
    return bigAt(p);
  };
  const edges = cut.edges;
  const along = (p: Vec, q: Vec) => {
    const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y);
    const rx = q.x - p.x, ry = q.y - p.y;
    const ts: number[] = [0, 1];
    for (const [a, b] of edges) {
      if (Math.max(a.x, b.x) < x0 || Math.min(a.x, b.x) > x1 || Math.max(a.y, b.y) < y0 || Math.min(a.y, b.y) > y1) continue;
      const sx = b.x - a.x, sy = b.y - a.y;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((a.x - p.x) * sy - (a.y - p.y) * sx) / den;
      const v = ((a.x - p.x) * ry - (a.y - p.y) * rx) / den;
      if (t > 0 && t < 1 && v >= 0 && v <= 1) ts.push(t);
    }
    ts.sort((a, b) => a - b);
    const out: number[] = [];
    const add = (t: number) => { const i = at({ x: p.x + rx * t, y: p.y + ry * t }); if (i >= 0 && out[out.length - 1] !== i) out.push(i); };
    for (let k = 0; k + 1 < ts.length; k++) if (ts[k + 1] - ts[k] > 1e-9) add((ts[k] + ts[k + 1]) / 2);
    add(1);
    return out;
  };
  const group = regions.map((_, i) => (i < nBig ? bays.group[i] : i));
  const members = new Map<number, number[]>();
  group.forEach((g, i) => { const l = members.get(g); if (l) l.push(i); else members.set(g, [i]); });
  const expand = (picked: Iterable<number>) => {
    const out = new Set<number>();
    for (const i of picked) if (i >= 0 && i < regions.length) for (const j of members.get(group[i])!) out.add(j);
    return [...out];
  };
  return { regions, bridges: bridges.filter((_, k) => !bays.mouths.has(k)), at, along, expand };
}

/**
 * Bays: areas closed off only because a bridge cut across their mouth, no thicker than Close
 * gaps (thickness: 2 · area / perimeter, loose ends left out), with a mouth at least twice as wide
 * as that, and one bigger area across all of their bridges. A bay goes with that area (a hook drawn near an outline must not leave a white
 * sliver behind it), while a hole whose gap is narrow for its size (a circle or a candy cane drawn
 * with a gap) stays an area of its own. Returns each area's group (the index of the area it goes
 * with, all the way up) and the bridges that are mouths of bays.
 */
function joinBays(regions: FillRegion[], bridgeOf: Map<string, number>, bigAt: (p: Vec) => number, gap: number): { group: number[]; mouths: Set<number> } {
  const parent = regions.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const mouths = new Set<number>();
  regions.forEach((r, i) => {
    const ring = r.rings[0];
    // Loose ends run out and back along the same edge: they are not part of the outline.
    const walked = new Set<string>();
    for (let k = 0; k < ring.length; k++) { const a = ring[k], b = ring[(k + 1) % ring.length]; walked.add(`${a.x},${a.y},${b.x},${b.y}`); }
    let perimeter = 0, mouth = 0;
    const across = new Set<number>(), used = new Set<number>();
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k], b = ring[(k + 1) % ring.length];
      const len = dist(a, b);
      if (!walked.has(`${b.x},${b.y},${a.x},${a.y}`)) perimeter += len;
      const bridge = len > 1e-9 ? bridgeOf.get(`${a.x},${a.y},${b.x},${b.y}`) : undefined;
      if (bridge == null) continue;
      mouth += len;
      used.add(bridge);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const nx = (-(b.y - a.y) / len) * 0.05, ny = ((b.x - a.x) / len) * 0.05;
      for (const side of [1, -1]) { const j = bigAt({ x: m.x + nx * side, y: m.y + ny * side }); if (j !== i) across.add(j); }
    }
    if (across.size !== 1 || !mouth || perimeter <= 0) return;
    const j = [...across][0];
    const thick = (2 * r.area) / perimeter;
    if (j < 0 || regions[j].area <= r.area || thick > gap || mouth < 2 * thick) return;
    parent[find(i)] = find(j);
    for (const k of used) mouths.add(k);
  });
  return { group: regions.map((_, i) => find(i)), mouths };
}

// ---------- The shape ----------

export interface FillShapeOptions {
  /** Grow the outline this much (artboard px), so it tucks under its neighbours' edges. Default 0.5. */
  tuck?: number;
  /** How closely the fitted curves follow the areas (artboard px). Default 0.25. */
  tol?: number;
}

export interface FillShape {
  /** Outsides and holes as polygons (holes wind the other way). */
  rings: Vec[][];
  /** The same as editable points, one list per part (closed). */
  parts: PathPoint[][];
  /** Path data of all parts (nonzero fill). */
  d: string;
  /** The layers whose lines bound it (the fill goes under them). */
  ids: string[];
  /** It reaches the artboard's edge. */
  edge: boolean;
}

/**
 * The picked areas joined into one outline: lines between them drop out, holes stay where
 * nothing inside them was picked. A small area inside a picked big one adds nothing (the big one
 * already covers it). Null when nothing is picked.
 */
export function fillShape(areas: FillAreas, picked: Iterable<number>, opts: FillShapeOptions = {}): FillShape | null {
  const set = new Set(areas.expand(picked));
  const chosen = [...set].map((i) => areas.regions[i]).filter((r) => !(r.small && set.has(r.within)));
  if (!chosen.length) return null;
  let rings = mergeRegions(chosen.map((r) => ({ rings: r.rings, members: [], area: r.area }))).filter((r) => Math.abs(ringArea(r)) > 1e-6);
  if (!rings.length) return null;
  const tuck = opts.tuck ?? 0.5;
  if (tuck > 0) {
    const pieces = offsetParts(rings.map((r) => ({ points: r.map((p) => ({ x: p.x, y: p.y })), closed: true })), tuck, 'sharp', true);
    if (pieces.length) {
      // Outsides wind one way, holes the other (nonzero fill).
      rings = pieces.flatMap((piece) => piece.map((r, k) => ((ringArea(r) > 0) === (k === 0) ? r : [...r].reverse())));
    }
  }
  const tol = opts.tol ?? 0.25;
  // A small round part can fit to two points (two half circles); fit it closer, else keep the
  // polygon. A part is never dropped: a lost hole would fill over something the preview left out.
  // The outline is exact (not a pointer stroke): no smoothing, corners as fine as a quarter pixel,
  // and points every pixel so the fit is checked along long straight sides too (else curves bulge
  // out between far apart points and show past the lines).
  const fit = (r: Vec[]): PathPoint[] => {
    const dense = densify(r, 1);
    for (const t of [tol, tol / 4]) { const p = fitCurves(dense, t, { closed: true, unit: 0.25, smooth: false }); if (p.length >= 3) return p; }
    return r.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
  };
  const parts = rings.filter((r) => r.length >= 3).map(fit);
  if (!parts.length) return null;
  return {
    rings,
    parts,
    d: parts.map((p) => pointsToD(p, true)).join(' '),
    ids: [...new Set(chosen.flatMap((r) => r.ids))],
    edge: chosen.some((r) => r.edge),
  };
}

/** A closed ring with points at most `step` apart. */
function densify(ring: Vec[], step: number): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

// ---------- Where the new layer goes ----------

/**
 * Where the fill goes in the layer tree: in the deepest group that holds every bounding layer
 * (never above the scope, the entered group or null for the top), just below the lowest of them
 * (children are drawn first to last, so it goes at that index). No bounding layers: at the
 * bottom of the scope.
 */
export function fillPlacement(roots: SceneNode[], ids: string[], scopeId: string | null): { parentId: string | null; index: number } {
  // The groups above each layer, from the top.
  const chains = new Map<string, string[]>();
  const visit = (list: SceneNode[], above: string[]) => {
    for (const n of list) {
      chains.set(n.id, above);
      if (n.children) visit(n.children, [...above, n.id]);
    }
  };
  visit(roots, []);
  const scopeChain = scopeId && chains.has(scopeId) ? [...chains.get(scopeId)!, scopeId] : [];
  const found = ids.map((id) => chains.get(id)).filter((c): c is string[] => !!c);
  let common: string[] = scopeChain;
  if (found.length) {
    common = found[0];
    for (const c of found.slice(1)) { let k = 0; while (k < common.length && k < c.length && common[k] === c[k]) k++; common = common.slice(0, k); }
    if (common.length < scopeChain.length || scopeChain.some((g, k) => common[k] !== g)) common = scopeChain;
  }
  const parentId = common.length ? common[common.length - 1] : null;
  const children = parentId ? (findIn(roots, parentId)?.children ?? []) : roots;
  const wanted = new Set(ids);
  const holds = (n: SceneNode): boolean => wanted.has(n.id) || (n.children ?? []).some(holds);
  const index = children.findIndex(holds);
  return { parentId, index: Math.max(0, index) };
}

function findIn(list: SceneNode[], id: string): SceneNode | null {
  for (const n of list) {
    if (n.id === id) return n;
    const f = n.children ? findIn(n.children, id) : null;
    if (f) return f;
  }
  return null;
}
