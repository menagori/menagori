// What polish scripts work on: the project's paths, rectangles and ellipses (as their outline) and
// text layers at time t, in artboard coordinates, with their look. Used by the Polish tool and by
// the plot export (which chains scripts on a copy with applyResult).

import { drawList } from '../drawList';
import type { Mat2D } from '../drawList';
import { shapeAt } from '../keyframes';
import { resolveProps } from '../interpolate';
import { drawnGeom, sizeDetached } from '../size';
import { parseSubpaths, rectPoints } from '../pathPoints';
import { DEFAULT_CAP, DEFAULT_JOIN } from '../strokes';
import { applyMat, layerMatrices } from '../worldPoints';
import type { PathPoint, Project, SceneNode, ShapeValue } from '../types';
import type { PolishResult, PolishTarget, TargetStyle } from './types';
import { toParts } from './compound';

export interface Found {
  target: PolishTarget;
  /** The layer's matrix to the artboard (to write results back in its own coordinates). */
  world: Mat2D;
  /** A rectangle or ellipse: becomes a path if a script changes its outline. */
  convert?: boolean;
}

export const mapPoints = (m: Mat2D, pts: PathPoint[]): PathPoint[] => {
  const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  return pts.map((p) => {
    const q: PathPoint = { ...p, ...applyMat(m, p) };
    if (p.in) q.in = applyMat(m, p.in);
    if (p.out) q.out = applyMat(m, p.out);
    if (p.radius) q.radius = p.radius * k;
    return q;
  });
};

/** An ellipse as four Bézier points. */
export function ellipsePoints(cx: number, cy: number, rx: number, ry: number): PathPoint[] {
  const kx = rx * 0.5523, ky = ry * 0.5523;
  return [
    { x: cx, y: cy - ry, in: { x: cx - kx, y: cy - ry }, out: { x: cx + kx, y: cy - ry } },
    { x: cx + rx, y: cy, in: { x: cx + rx, y: cy - ky }, out: { x: cx + rx, y: cy + ky } },
    { x: cx, y: cy + ry, in: { x: cx + kx, y: cy + ry }, out: { x: cx - kx, y: cy + ry } },
    { x: cx - rx, y: cy, in: { x: cx - rx, y: cy + ky }, out: { x: cx - rx, y: cy - ky } },
  ];
}

/** Imported path data read as outlines (cached: the same data is read again on every lasso). */
const dCache = new Map<string, ShapeValue[] | null>();
function readD(d: string): ShapeValue[] | null {
  let v = dCache.get(d);
  if (v === undefined) {
    v = parseSubpaths(d);
    if (dCache.size > 2000) dCache.clear();
    dCache.set(d, v);
  }
  return v && structuredClone(v);
}

/**
 * A layer's outline in its own coordinates (paths, rectangles, ellipses), or null. Path data with
 * several parts or holes comes as `parts` (combine, the shape builder, Erase and imports make
 * it); animated path data is `leftOut`: scripts can't change it.
 */
function ownOutline(n: SceneNode, t: number): { shape: ShapeValue; convert: boolean } | { parts: ShapeValue[] } | { leftOut: ShapeValue[]; why: LeftOut['why'] } | null {
  if (n.type === 'path') {
    if (sizeDetached(n)) return null; // its size is animated: its points can't be edited
    if (!n.geom.points && n.geom.d && !n.tracks.shape?.length) {
      // Imported path data: read as points (written back as points only if a script changes it).
      // Data with several parts or holes doesn't fit one outline, and animated data changes shape.
      const parts = readD(n.geom.d);
      if (!parts) return null;
      if (n.tracks.pathData?.length) return { leftOut: parts, why: 'animated' };
      if (parts.length > 1) return { parts };
      return parts[0].points.length >= 2 ? { shape: parts[0], convert: false } : null;
    }
    const s = shapeAt(n, t);
    return s && s.points.length >= 2 ? { shape: s, convert: false } : null;
  }
  const g = drawnGeom(n, resolveProps(n, t));
  if (n.type === 'rect') return { shape: { points: rectPoints(g.x ?? 0, g.y ?? 0, g.width ?? 0, g.height ?? 0, g.rx ?? 0), closed: true }, convert: true };
  if (n.type === 'ellipse') return { shape: { points: ellipsePoints(g.cx ?? 0, g.cy ?? 0, g.rx ?? 0, g.ry ?? 0), closed: true }, convert: true };
  return null;
}

/**
 * A path a script can't change: path data with several parts or holes (when the script doesn't
 * take them, or the caller didn't ask for them: `CollectOptions.compound`), or animated path data.
 */
export interface LeftOut { id: string; why: 'parts' | 'animated' }

/** A short note for leaving these out (empty when there are none). `who`: the script's name (else "Polish"). */
export function leftOutNote(list: LeftOut[], who = 'Polish'): string {
  if (!list.length) return '';
  const parts = list.filter((l) => l.why === 'parts').length, moving = list.length - parts;
  const n = (k: number) => `${k} shape${k === 1 ? '' : 's'}`;
  const bits = [parts ? `${n(parts)} with holes or several parts` : '', moving ? `${moving} imported shape${moving === 1 ? '' : 's'} whose outline is animated` : ''].filter(Boolean);
  return `Left out ${bits.join(' and ')}: ${who} can’t change ${list.length === 1 ? 'it' : 'them'} yet.`;
}

export interface CollectOptions {
  /** Only layers inside this group (Enter group). */
  inside?: string | null;
  /** Only these layers (and what is inside them, for groups). */
  only?: Set<string> | null;
  /** Leave out layers wholly outside this box (artboard units). */
  box?: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Text layers too (as `kind: 'text'` targets). */
  text?: boolean;
  /** Filled with the paths that were left out (and why). */
  leftOut?: LeftOut[];
  /**
   * Shapes with several parts or holes as targets with `parts` (core/polish/compound.ts decides
   * per script what it gets). Default: left out (`why: 'parts'`), for callers that only take
   * single outlines (the plot export).
   */
  compound?: boolean;
}

/** True when some of the points (or their handles) are in the box: the layer may be in the lasso. */
function inBox(pts: PathPoint[], box: { x0: number; y0: number; x1: number; y1: number }): boolean {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of pts) for (const v of [q, q.in, q.out]) {
    if (!v) continue;
    if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x; if (v.y < y0) y0 = v.y; if (v.y > y1) y1 = v.y;
  }
  return !(x1 < box.x0 || x0 > box.x1 || y1 < box.y0 || y0 > box.y1);
}

/** The project's visible, unlocked paths, rectangles, ellipses (and text) at time t, in artboard coordinates. */
export function collectTargets(project: Project, t: number, o: CollectOptions = {}): Found[] {
  const mats = layerMatrices(drawList(project, t).items);
  const found: Found[] = [];
  let order = 0;
  const visit = (list: SceneNode[], off: boolean, within: boolean, picked: boolean) => {
    for (const n of list) {
      const hidden = off || !!n.hidden || !!n.locked;
      const inGroup = within || n.id === o.inside;
      const chosen = picked || !o.only || o.only.has(n.id);
      if (n.children) { visit(n.children, hidden, inGroup, chosen); continue; }
      order++;
      if (hidden || !inGroup || !chosen) continue;
      const m = mats.get(n.id)?.world;
      if (!m) continue;
      const p = resolveProps(n, t);
      const filled = p.fill !== 'none' && (p.fillOpacity ?? 1) > 0;
      const stroked = p.stroke !== 'none' && p.strokeWidth > 0;
      const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
      const style: TargetStyle = { fill: filled ? p.fill : 'none', stroke: stroked ? p.stroke : 'none', strokeWidth: stroked ? p.strokeWidth * k : 0 };
      const styleKey = `${style.fill}|${style.stroke}|${stroked ? p.strokeWidth : 0}|${JSON.stringify(n.strokeStyle ?? null)}`;
      if (n.type === 'text') {
        if (!o.text || !(n.geom.text ?? '').trim()) continue;
        const g = n.geom;
        found.push({
          world: m,
          target: {
            id: n.id, kind: 'text', shape: { points: [], closed: false }, filled, stroked, styleKey, order, style, occludes: false,
            text: { content: g.text ?? '', size: g.fontSize ?? 16, letterSpacing: g.letterSpacing ?? 0, anchor: g.textAnchor ?? 'start', x: g.x ?? 0, y: g.y ?? 0, world: m },
          },
        });
        continue;
      }
      const own = ownOutline(n, t);
      if (!own) continue;
      if ('leftOut' in own || ('parts' in own && !o.compound)) {
        const rings = 'leftOut' in own ? own.leftOut : own.parts;
        if (o.leftOut && (!o.box || rings.some((part) => inBox(mapPoints(m, part.points), o.box!)))) o.leftOut.push({ id: n.id, why: 'leftOut' in own ? own.why : 'parts' });
        continue;
      }
      if ('parts' in own) {
        const rings = own.parts.map((r) => ({ points: mapPoints(m, r.points), closed: r.closed }));
        if (o.box && !rings.some((r) => inBox(r.points, o.box!))) continue;
        const parts = toParts(rings);
        const first = parts.find((r) => !r.hole && r.points.length >= 2) ?? parts[0];
        found.push({
          world: m,
          target: {
            id: n.id, shape: { points: first.points, closed: first.closed }, parts, filled, stroked, styleKey, order, style, occludes: filled && first.closed,
            ...(stroked ? { line: { cap: n.strokeStyle?.cap ?? DEFAULT_CAP, join: n.strokeStyle?.join ?? DEFAULT_JOIN, ...(n.strokeStyle?.dash?.some((d) => d > 0) ? { dashed: true } : {}), ...(n.strokeStyle?.align && n.strokeStyle.align !== 'center' ? { align: n.strokeStyle.align } : {}) } } : {}),
          },
        });
        continue;
      }
      const pts = mapPoints(m, own.shape.points);
      if (o.box && !inBox(pts, o.box)) continue;
      found.push({
        world: m,
        convert: own.convert,
        target: {
          id: n.id, shape: { points: pts, closed: own.shape.closed }, filled, stroked, styleKey, order, style, occludes: filled && own.shape.closed,
          ...(stroked ? { line: { cap: n.strokeStyle?.cap ?? DEFAULT_CAP, join: n.strokeStyle?.join ?? DEFAULT_JOIN, ...(n.widthProfile?.length ? { profile: n.widthProfile } : {}), ...(n.strokeStyle?.dash?.some((d) => d > 0) ? { dashed: true } : {}), ...(n.strokeStyle?.align && n.strokeStyle.align !== 'center' ? { align: n.strokeStyle.align } : {}) } } : {}),
        },
      });
    }
  };
  visit(project.nodes, false, !o.inside, false);
  return found;
}

/**
 * A script's result applied to targets in memory (for chaining scripts: the plot export).
 * New targets get ids from `newId` and sit just in front of where they came from.
 */
export function applyResult(targets: PolishTarget[], r: PolishResult, newId: () => string): PolishTarget[] {
  const removed = new Set(r.removed);
  const changed = new Map(r.changed.map((c) => [c.id, c]));
  const restyle = new Map((r.restyled ?? []).map((x) => [x.id, x.style]));
  let out = targets.filter((t) => !removed.has(t.id)).map((t) => {
    const s = changed.get(t.id);
    const st = restyle.get(t.id);
    if (!s && !st) return t;
    const style = { ...(t.style ?? { fill: 'none', stroke: '#000000', strokeWidth: 1 }), ...(st ?? {}) };
    const next: PolishTarget = { ...t, ...(s ? { shape: s.shape } : {}), style, filled: style.fill !== 'none', stroked: style.stroke !== 'none' && style.strokeWidth > 0 };
    // Several rings stay several (with their hole marks); one ring left is a plain outline.
    if (s) { if (s.parts && s.parts.length > 1) next.parts = toParts(s.parts); else delete next.parts; }
    return next;
  });
  const byId = new Map(targets.map((t) => [t.id, t]));
  const front = targets.reduce((m, t) => Math.max(m, t.order), 0) + 1;
  r.added.forEach((a, i) => {
    const src = a.from ? byId.get(a.from) : undefined;
    const style = { ...(src?.style ?? { fill: 'none', stroke: '#000000', strokeWidth: 1 }), ...(a.style ?? {}) };
    out.push({
      id: newId(), shape: a.shape, ...(a.parts && a.parts.length > 1 ? { parts: toParts(a.parts) } : {}), style,
      filled: style.fill !== 'none' && a.shape.closed, stroked: style.stroke !== 'none' && style.strokeWidth > 0,
      styleKey: `${style.fill}|${style.stroke}|${style.strokeWidth}`,
      order: (src?.order ?? front) + 1e-4 * (i + 1), occludes: false,
    });
  });
  if (r.order) {
    const at = new Map(r.order.map((id, i) => [id, i]));
    out = [...out].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity));
  }
  return out;
}
