// Erase: rub out whatever an eraser swept over. The sweep is a line of points on the artboard and
// a radius (a round brush dragged along it).
// - Lines (open paths, and outlines with no fill): the stretches under the eraser go; what is
//   left keeps its exact points and curves (cut with polish `piece`). A line cut in the middle
//   becomes two layers.
// - Filled shapes: the swept area is cut out of them (like Cut away); the new edges get the
//   shape's stroke. A shape cut in two becomes two layers; a hole becomes a real hole (one
//   compound outline); a shape rubbed out completely is removed. The outline of a shape that
//   was cut is rebuilt from lines and arcs, like shape builder results.
// Only layers the sweep touches change. Work happens at time t (the playhead).

import { buildRegions, interiorPoint, mergeRegions } from './arrangement';
import type { Region } from './arrangement';
import { ringsToPieces, tidyRing } from './combine';
import type { Mat2D } from './drawList';
import { resolveProps } from './interpolate';
import { shapeAt, withShapeAt } from './keyframes';
import { insideMatrix, invert } from './meshGroup';
import { outlineStroke } from './outlineStroke';
import { pointsToD } from './pathPoints';
import { piece, sampleShape, unroll } from './polish/geometry';
import { ensureEditablePoints } from './shapes';
import { areaRings, inArea } from './drawArea';
import type { DrawArea } from './types';
import type { PathPoint, SceneNode, ShapeValue, Vec } from './types';

const apply = (m: Mat2D, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const visible = (c: string | undefined) => !!c && c !== 'none' && c !== 'transparent';

/** Distance from p to the sweep (a polyline; one point is a dot). */
function distToSweep(p: Vec, sweep: Vec[]): number {
  if (sweep.length === 1) return Math.hypot(p.x - sweep[0].x, p.y - sweep[0].y);
  let best = Infinity;
  for (let i = 1; i < sweep.length; i++) {
    const a = sweep[i - 1], b = sweep[i];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - dx * u, p.y - a.y - dy * u));
  }
  return best;
}

/**
 * A line with the stretches within `r` of the sweep taken out: the pieces left (open paths),
 * or null when the sweep missed it. An empty list: all of it went.
 */
export function eraseLine(shape: ShapeValue, sweep: Vec[], r: number, limit?: (p: Vec) => boolean): ShapeValue[] | null {
  return cutLine(shape, (p) => distToSweep(p, sweep) < r && (!limit || limit(p)), Math.max(0.2, Math.min(1, r / 4)), Math.min(0.5, r / 2));
}

/**
 * A line with the stretches where `gone` says yes taken out: the pieces left, each keeping its
 * exact points and curves (null: nothing went; empty: all of it went). `step`: how finely the
 * line is checked; pieces shorter than `minLength` are dropped.
 */
export function cutLine(shape: ShapeValue, isGone: (p: Vec) => boolean, step: number, minLength = 0.5): ShapeValue[] | null {
  const pts = unroll(shape);
  if (pts.length < 2) return null;
  const S = sampleShape({ points: pts, closed: false }, step);
  const gone = S.map((q) => isGone(q.p));
  if (!gone.some(Boolean)) return null;
  // Runs of samples that stay.
  const runs: [number, number][] = [];
  for (let i = 0; i < S.length; i++) {
    if (gone[i]) continue;
    let j = i;
    while (j + 1 < S.length && !gone[j + 1]) j++;
    runs.push([i, j]);
    i = j;
  }
  // A run's end is half a step into the gap (the cut falls between a kept and a gone sample).
  const place = (i: number, toward: number) => {
    const a = S[i], b = S[toward];
    if (!b || b.seg !== a.seg) return { seg: a.seg, t: a.t };
    return { seg: a.seg, t: (a.t + b.t) / 2 };
  };
  let pieces: PathPoint[][] = runs.map(([i, j]) => piece(pts, i > 0 ? place(i, i - 1) : { seg: S[i].seg, t: 0 }, j < S.length - 1 ? place(j, j + 1) : { seg: S[j].seg, t: 1 }))
    .filter((p) => p.length >= 2);
  // A closed outline: the pieces at its start and end meet across where it starts.
  if (shape.closed && runs.length >= 2 && runs[0][0] === 0 && runs[runs.length - 1][1] === S.length - 1 && pieces.length >= 2) {
    const first = pieces[0], last = pieces[pieces.length - 1];
    const joint: PathPoint = { ...last[last.length - 1], ...(first[0].out ? { out: first[0].out } : {}) };
    delete joint.in;
    if (last[last.length - 1].in) joint.in = last[last.length - 1].in;
    pieces = [[...last.slice(0, -1), joint, ...first.slice(1)], ...pieces.slice(1, -1)];
  }
  const long = (p: PathPoint[]) => p.slice(1).reduce((t, q, k) => t + Math.hypot(q.x - p[k].x, q.y - p[k].y), 0) > minLength;
  return pieces.filter(long).map((p) => ({ points: p.map((q) => ({ ...q, x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 })), closed: false }));
}

/** The area a sweep covers, as a polygon (a round-ended band, or a circle for a dot). */
function sweepPolygon(sweep: Vec[], r: number): Vec[] {
  if (sweep.length === 1 || sweep.every((p) => Math.hypot(p.x - sweep[0].x, p.y - sweep[0].y) < 1e-6)) {
    const c = sweep[0], n = 32;
    return Array.from({ length: n }, (_, k) => ({ x: c.x + Math.cos((k / n) * Math.PI * 2) * r, y: c.y + Math.sin((k / n) * Math.PI * 2) * r }));
  }
  const band = outlineStroke({ points: sweep.map((p) => ({ x: p.x, y: p.y })), closed: false }, r * 2, { cap: 'round', join: 'round' });
  if (!band) return [];
  return sampleShape(band, Math.max(0.25, r / 8)).map((q) => q.p);
}

/**
 * A filled outline with the sweep cut out: the pieces left (outside ring, then holes), or null
 * when the sweep missed it. An empty list: all of it went.
 */
export function eraseFill(shape: ShapeValue, sweep: Vec[], r: number, limit?: { rings: Vec[][]; inside: (p: Vec) => boolean }): Vec[][][] | null {
  const ring = sampleShape(shape, Math.max(0.25, Math.min(1, r / 6))).map((q) => q.p);
  if (ring.length < 3) return null;
  const cut = sweepPolygon(sweep, r);
  if (cut.length < 3) return null;
  // A drawing area (limit): its edges cut regions too, and only what is inside it can go.
  const extra = (limit?.rings ?? []).filter((g) => g.length >= 3).map((g, i) => ({ id: `a${i}`, ring: g }));
  const regions = buildRegions([{ id: 's', ring }, { id: 'e', ring: cut }, ...extra], 0.05);
  const goes = (g: Region) => g.members.includes('s') && g.members.includes('e') && (!limit || (() => { const p = interiorPoint(g.rings[0], g.rings.slice(1)); return !!p && limit.inside(p); })());
  if (!regions.some(goes)) return null;
  const left = regions.filter((g) => g.members.includes('s') && !goes(g));
  return left.length ? ringsToPieces(mergeRegions(left)) : [];
}

/** Rough reject: the sweep's box (grown by r) misses the outline's box. */
function misses(shape: ShapeValue, sweep: Vec[], r: number): boolean {
  const xs: number[] = [], ys: number[] = [];
  for (const p of shape.points) { xs.push(p.x, p.in?.x ?? p.x, p.out?.x ?? p.x); ys.push(p.y, p.in?.y ?? p.y, p.out?.y ?? p.y); }
  const sx = sweep.map((p) => p.x), sy = sweep.map((p) => p.y);
  return Math.max(...xs) < Math.min(...sx) - r || Math.min(...xs) > Math.max(...sx) + r || Math.max(...ys) < Math.min(...sy) - r || Math.min(...ys) > Math.max(...sy) + r;
}

export interface EraseReport { changed: number; removed: number; added: string[] }

/**
 * Erases along `sweep` (artboard coordinates, brush radius `r` on the artboard) in the layers of
 * `root` (in place) at time t. `scope`: only inside this group (an entered group), else everywhere.
 * Hidden and locked layers, text and mask layers are left alone. `newId` names the extra pieces.
 */
export function eraseAlong(root: SceneNode[], sweep: Vec[], r: number, t: number, newId: () => string, scope?: string | null, area?: DrawArea | null): EraseReport {
  const report: EraseReport = { changed: 0, removed: 0, added: [] };
  if (!sweep.length || !(r > 0)) return report;
  const masks = new Set<string>();
  const findMasks = (list: SceneNode[]) => list.forEach((n) => { if (n.mask) masks.add(n.mask.id); if (n.children) findMasks(n.children); });
  findMasks(root);
  const visit = (list: SceneNode[], inScope: boolean) => {
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.hidden || n.locked) continue;
      if (n.type === 'group') { visit(n.children ?? [], inScope || n.id === scope); continue; }
      if (!inScope || n.type === 'text' || masks.has(n.id)) continue;
      const out = eraseNode(root, n, sweep, r, t, newId, area ?? null);
      if (!out) continue;
      report.changed++;
      if (!out.length) { list.splice(i, 1); i--; report.removed++; continue; }
      list.splice(i, 1, ...out);
      report.added.push(...out.slice(1).map((o) => o.id));
      i += out.length - 1;
    }
  };
  visit(root, !scope);
  return report;
}

/** One layer erased: null when untouched; [] when rubbed out; else the layer and any extra pieces. */
function eraseNode(root: SceneNode[], n: SceneNode, sweepArt: Vec[], rArt: number, t: number, newId: () => string, area: DrawArea | null): SceneNode[] | null {
  const m = insideMatrix(root, n.id, t);
  if (!m) return null;
  const inv = invert(m);
  // A drawing area (on the artboard): only what is in it can be erased.
  const limit = area ? { inside: (q: Vec) => inArea(area, apply(m, q)), rings: areaRings(area).map((g) => g.map((q) => apply(inv, q))) } : undefined;
  const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const sweep = sweepArt.map((p) => apply(inv, p));
  const p = resolveProps(n, t);
  const work = structuredClone(n);
  if (!ensureEditablePoints(work)) return null;
  const shape = shapeAt(work, t);
  if (!shape || shape.points.length < 2) return null;
  const filled = shape.closed && visible(p.fill) && p.fillOpacity > 0;
  // A line counts as touched where the eraser meets the stroke, not only its middle.
  const r = rArt / k + (filled ? 0 : Math.max(0, p.strokeWidth) / 2);
  if (misses(shape, sweep, r)) return null;

  // The first piece stays this layer (keyed at the playhead if its outline is animated); the rest are copies.
  const place = (shapes: { geom: SceneNode['geom'] }[]): SceneNode[] => shapes.map((s, i) => {
    if (i === 0) {
      const own = structuredClone(work);
      if (s.geom.points && !own.tracks.pathData?.length) {
        withShapeAt(own, t, (sh) => { sh.points = s.geom.points!; sh.closed = !!s.geom.closed; });
      } else {
        own.geom = { ...s.geom, ...(own.geom.transform ? { transform: own.geom.transform } : {}) };
        delete own.tracks.shape; delete own.tracks.pathData;
      }
      delete own.widthProfile; delete own.widthDraw;
      return own;
    }
    const copy: SceneNode = { ...structuredClone(work), id: newId(), name: `${n.name} ${i + 1}`, geom: { ...s.geom, ...(work.geom.transform ? { transform: work.geom.transform } : {}) } };
    delete copy.tracks.shape; delete copy.tracks.pathData; delete copy.widthProfile; delete copy.widthDraw; delete copy.effects; delete copy.mask;
    return copy;
  });

  if (filled) {
    const pieces = eraseFill(shape, sweep, r, limit);
    if (!pieces) return null;
    return place(pieces.map((rings) => ({
      geom: rings.length === 1 ? { points: tidyRing(rings[0]), closed: true } : { d: rings.map((g) => pointsToD(tidyRing(g), true)).join(' ') },
    })));
  }
  const lines = eraseLine(shape, sweep, r, limit?.inside);
  if (!lines) return null;
  return place(lines.map((s) => ({ geom: { points: s.points, closed: false } })));
}
