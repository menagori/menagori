// Joints: points of different shapes that sit on the same spot (the corners of neighbouring
// triangles in low-poly art, say) move together. A joint is found from where the points are, not
// stored: drag a point onto another shape's point (it snaps) and they are joined; drag one away
// with joints turned off and they are apart again.

import { reshapeArcs } from './arcEdit';
import { upsertKey, withShapeAt } from './keyframes';
import { resolveProps } from './interpolate';
import type { Keyframe, PathPoint, SceneNode, ShapeValue } from './types';

export interface PointMove { index: number; dx: number; dy: number }

/**
 * Joined shapes animate together: when some of them have outline keyframes and others don't,
 * the others get a key at time t too, so a later change at another moment moves all of them.
 * Returns the ids that got their first outline key.
 */
export function keyShapesTogether(nodes: SceneNode[], t: number): string[] {
  if (!nodes.some((n) => n.tracks.shape?.length)) return [];
  // The moments the animated ones are keyed at: the still ones hold their outline there, so
  // changing them now (at t) doesn't change them at those other moments.
  const times = new Set<number>([t]);
  const easeAt = new Map<number, { easing: Keyframe['easing']; bezier?: Keyframe['bezier'] }>();
  for (const n of nodes) for (const k of n.tracks.shape ?? []) { times.add(k.time); if (!easeAt.has(k.time)) easeAt.set(k.time, { easing: k.easing, bezier: k.bezier }); }
  const made: string[] = [];
  for (const n of nodes) {
    if (n.tracks.shape?.length || !n.geom.points) continue;
    const still = { points: n.geom.points, closed: !!n.geom.closed };
    for (const tt of [...times].sort((x, y) => x - y)) {
      const e = easeAt.get(tt);
      const k = upsertKey(n, 'shape', tt, structuredClone(still), e?.easing ?? 'easeInOut');
      if (e?.bezier) k.bezier = [...e.bezier];
    }
    made.push(n.id);
  }
  return made;
}

/** Moves points of one shape (from an untouched copy of its outline), at time t. */
export function movePoints(n: SceneNode, t: number, original: ShapeValue, moves: PointMove[], keepArcs = true): void {
  withShapeAt(n, t, (sh) => {
    const pts: PathPoint[] = structuredClone(original.points);
    for (const m of moves) {
      const p = pts[m.index];
      if (!p) continue;
      p.x = Math.round((p.x + m.dx) * 100) / 100; p.y = Math.round((p.y + m.dy) * 100) / 100;
      if (p.in) p.in = { x: p.in.x + m.dx, y: p.in.y + m.dy };
      if (p.out) p.out = { x: p.out.x + m.dx, y: p.out.y + m.dy };
    }
    sh.points = keepArcs ? reshapeArcs(original.points, pts, original.closed, moves.map((m) => m.index)) : pts;
  });
}

/** Points closer than `tol` to `at` in a list of positions (same coordinates). */
export function pointsNear<T extends { x: number; y: number }>(list: T[], at: { x: number; y: number }, tol: number): T[] {
  return list.filter((p) => Math.hypot(p.x - at.x, p.y - at.y) <= tol);
}

// ---------- Seams ----------

export const SEAM_WIDTH = 0.6;
const SHAPES = new Set(['path', 'rect', 'ellipse']);

/**
 * Shapes that touch edge to edge show a hairline of background between them (anti-aliasing).
 * With seams closed, every filled shape without an outline gets a thin outline in its own fill
 * colour, which covers it. (Shapes with see-through fill are left alone.)
 */
export function closeSeams(nodes: SceneNode[]): SceneNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    if (n.children) {
      const kids = closeSeams(n.children);
      if (kids === n.children) return n;
      changed = true;
      return { ...n, children: kids };
    }
    if (!SHAPES.has(n.type) || n.hidden) return n;
    const strokeShows = (n.base.stroke !== 'none' && n.base.strokeWidth > 0) || !!n.tracks.stroke?.length;
    if (strokeShows || n.base.fill === 'none' && !n.tracks.fill?.length) return n;
    if (n.base.fillOpacity < 0.999 || n.tracks.fillOpacity?.length || n.widthProfile?.length || n.base.draw < 0.999 || n.tracks.draw?.length) return n;
    if (n.geom.points && !n.geom.closed && !n.tracks.shape?.length) return n; // an open line has no inside edge to cover
    changed = true;
    const tracks = { ...n.tracks };
    if (n.tracks.fill?.length) tracks.stroke = n.tracks.fill;
    delete tracks.strokeWidth;
    return { ...n, base: { ...n.base, stroke: n.base.fill, strokeWidth: SEAM_WIDTH }, tracks, strokeStyle: { ...n.strokeStyle, join: 'round' as const, align: 'center' as const, dash: undefined } };
  });
  return changed ? out : nodes;
}

/** Is the outline of n at time t made of editable points? */
export const hasPoints = (n: SceneNode, t: number) => n.type === 'path' && !!(resolveProps(n, t).shape ?? n.geom.points);
