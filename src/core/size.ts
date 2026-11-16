// Width and Height as animatable properties of shapes (rectangles, ellipses and paths).
// The outline (geom) holds the static size; Width / Height keyframes override it. A size change
// grows and shrinks around the layer's pivot: the pivot keeps its place in the shape (pivot on
// the left edge → grows to the right; pivot in the middle → grows both ways). Unlike Scale,
// corner radii and the stroke stay as they are, so a rounded bar stays a rounded bar.
// For paths the outline is stretched (points and handles); a shape can have animated size or a
// morph (shape keyframes), not both.

import { segmentCubic } from './pathPoints';
import type { Geometry, PathPoint, SceneNode } from './types';

export interface Box { x: number; y: number; w: number; h: number }

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** True for layers that have Width and Height. */
export function hasSize(node: SceneNode): boolean {
  if (node.type === 'rect' || node.type === 'ellipse') return !node.geom.points;
  return node.type === 'path' && !!node.geom.points && node.geom.points.length >= 2 && !node.tracks.shape?.length && !node.geom.dFrames;
}

/** Visual bounds of an outline (curves sampled), ignoring corner radii. */
export function outlineBox(points: PathPoint[], closed: boolean): Box {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const take = (x: number, y: number) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
  const segs = closed ? points.length : points.length - 1;
  for (const p of points) take(p.x, p.y);
  for (let i = 0; i < segs; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (!a.out && !b.in) continue;
    const [p0, p1, p2, p3] = segmentCubic(points, i);
    for (let k = 1; k < 16; k++) {
      const t = k / 16, u = 1 - t;
      take(u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y);
    }
  }
  if (x1 === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** The layer's static box (from its outline). */
export function staticBox(node: SceneNode): Box | null {
  if (!hasSize(node)) return null;
  const g = node.geom;
  if (node.type === 'rect') return { x: g.x ?? 0, y: g.y ?? 0, w: g.width ?? 0, h: g.height ?? 0 };
  if (node.type === 'ellipse') {
    const rx = g.rx ?? 0, ry = g.ry ?? 0;
    return { x: (g.cx ?? 0) - rx, y: (g.cy ?? 0) - ry, w: 2 * rx, h: 2 * ry };
  }
  const b = outlineBox(g.points!, !!g.closed);
  return { x: r3(b.x), y: r3(b.y), w: r3(b.w), h: r3(b.h) };
}

/** Where the pivot sits in the box, as fractions of its size (0 = left / top, 1 = right / bottom). */
export function pivotFraction(node: SceneNode, b: Box): { fx: number; fy: number } {
  const a = node.anchor;
  return { fx: b.w > 1e-9 ? (a.x - b.x) / b.w : 0.5, fy: b.h > 1e-9 ? (a.y - b.y) / b.h : 0.5 };
}

/** Stretches points around (ax, ay) by (sx, sy); corner radii stay. */
function stretchPoints(points: PathPoint[], ax: number, ay: number, sx: number, sy: number): PathPoint[] {
  const m = (v: { x: number; y: number }) => ({ x: r3(ax + (v.x - ax) * sx), y: r3(ay + (v.y - ay) * sy) });
  return points.map((p) => {
    const q: PathPoint = { ...p, ...m(p) };
    if (p.in) q.in = m(p.in);
    if (p.out) q.out = m(p.out);
    return q;
  });
}

/** Geometry at size (w, h), resized around the pivot. A zero static size can't stretch on that axis. */
export function geomAtSize(node: SceneNode, w: number, h: number): Geometry {
  const b = staticBox(node);
  if (!b) return node.geom;
  w = Math.max(0, w); h = Math.max(0, h);
  const a = node.anchor;
  const { fx, fy } = pivotFraction(node, b);
  const g = { ...node.geom };
  if (node.type === 'rect') Object.assign(g, { x: r3(a.x - fx * w), y: r3(a.y - fy * h), width: r3(w), height: r3(h) });
  else if (node.type === 'ellipse') Object.assign(g, { cx: r3(a.x - fx * w + w / 2), cy: r3(a.y - fy * h + h / 2), rx: r3(w / 2), ry: r3(h / 2) });
  else g.points = stretchPoints(node.geom.points!, a.x, a.y, b.w > 1e-9 ? w / b.w : 1, b.h > 1e-9 ? h / b.h : 1);
  return g;
}

/** True when Width or Height has keyframes. */
export const sizeAnimated = (node: SceneNode) => !!(node.tracks.width?.length || node.tracks.height?.length);

/**
 * True when the drawn size differs from the outline: animated, or set (almost) to zero — the
 * outline is never squashed flat (it could not grow back), the zero is kept as a value instead.
 */
export const sizeDetached = (node: SceneNode) => sizeAnimated(node) || node.base?.width != null || node.base?.height != null;

/** Below this a static size is kept as a value and the outline stays as it is. */
const FLAT = 0.5;

/** Sets the static size (no keyframes), around the pivot. */
export function setStaticSize(node: SceneNode, w: number | undefined, h: number | undefined): void {
  const b = staticBox(node);
  if (!b) return;
  const base = node.base;
  if (w != null) { if (w < FLAT) base.width = Math.max(0, w); else delete base.width; }
  if (h != null) { if (h < FLAT) base.height = Math.max(0, h); else delete base.height; }
  const nw = w != null && w >= FLAT ? w : b.w, nh = h != null && h >= FLAT ? h : b.h;
  if (nw !== b.w || nh !== b.h) node.geom = geomAtSize(node, nw, nh);
}

/** The geometry to draw, given the resolved properties at that moment (animated size applied). */
export function drawnGeom(node: SceneNode, p: { width?: number; height?: number }): Geometry {
  if (!sizeDetached(node) || p.width == null || p.height == null || !hasSize(node)) return node.geom;
  return geomAtSize(node, p.width, p.height);
}
