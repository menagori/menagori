// The collision shape of a physical layer: the convex hull of everything it draws at a moment
// (strokes included), on the artboard, read from the draw list so it is exactly what is seen.
// A lone round circle stays a circle. Concave shapes collide as their hull (bumps and hollows
// count as filled in).

import { drawList, layerMatrix, mulMat, IDENTITY } from '../drawList';
import type { DrawItem, Mat2D } from '../drawList';
import { shapeOutline } from '../drawGeometry';
import { flatten } from '../flatten';
import type { Project, Vec } from '../types';

export type BodyShape =
  | { kind: 'circle'; centre: Vec; radius: number }
  | { kind: 'polygon'; points: Vec[] };

/** Most corners a polygon may have (planck's limit). */
export const MAX_CORNERS = 12;

const ap = (m: Mat2D, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** The layer item for `id` in a draw list, with the matrix of what is around it. */
function findLayer(items: DrawItem[], id: string, m: Mat2D): { item: Extract<DrawItem, { kind: 'layer' }>; around: Mat2D } | null {
  for (const it of items) {
    if (it.kind === 'layer') {
      if (it.id === id) return { item: it, around: m };
      const r = findLayer(it.body, id, mulMat(m, layerMatrix(it)));
      if (r) return r;
    } else if (it.kind === 'masked') {
      const r = findLayer(it.body, id, m);
      if (r) return r;
    }
  }
  return null;
}

/** The layer's shape on the artboard at time t, or null when it draws nothing. */
export function bodyShapeAt(project: Project, id: string, t: number): BodyShape | null {
  const found = findLayer(drawList(project, t).items, id, IDENTITY);
  if (!found) return null;
  const own = mulMat(found.around, layerMatrix(found.item));
  // A lone circle (not squashed by any transform) stays a circle.
  const only = found.item.body.length === 1 ? found.item.body[0] : null;
  if (only?.kind === 'shape' && only.node.type === 'ellipse') {
    const g = only.node.geom, p = only.props;
    const rx = (p.width ?? (g.rx ?? 0) * 2) / 2, ry = (p.height ?? (g.ry ?? 0) * 2) / 2;
    const sx = Math.hypot(own[0], own[1]), sy = Math.hypot(own[2], own[3]);
    const similar = Math.abs(sx - sy) < 1e-6 * Math.max(1, sx) && Math.abs(own[0] * own[2] + own[1] * own[3]) < 1e-6 * sx * sx;
    if (rx > 0 && Math.abs(rx - ry) < 1e-6 * rx && similar) {
      const stroke = p.stroke !== 'none' && p.strokeWidth > 0 ? p.strokeWidth / 2 : 0;
      return { kind: 'circle', centre: ap(own, { x: g.cx ?? 0, y: g.cy ?? 0 }), radius: (rx + stroke) * sx };
    }
  }
  const pts: Vec[] = [];
  const collect = (items: DrawItem[], m: Mat2D) => {
    for (const it of items) {
      if (it.kind === 'layer') collect(it.body, mulMat(m, layerMatrix(it)));
      else if (it.kind === 'masked') collect(it.body, m);
      else if (it.kind === 'shape') {
        const p = it.props;
        const filled = p.fill !== 'none' && (p.fillOpacity ?? 1) > 0;
        const stroked = p.stroke !== 'none' && p.strokeWidth > 0;
        if (!filled && !stroked) continue;
        const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
        const r = stroked ? (p.strokeWidth * scale) / 2 : 0;
        for (const pl of flatten(shapeOutline(it), 0.5 / scale)) {
          for (const q of pl.points) {
            const w = ap(m, q);
            if (r > 0) for (let k = 0; k < 8; k++) pts.push({ x: w.x + r * Math.cos((k * Math.PI) / 4), y: w.y + r * Math.sin((k * Math.PI) / 4) });
            else pts.push(w);
          }
        }
      } else if (it.kind === 'text') {
        // Text: its box, roughly (the browser measures letters; core can't).
        const g = it.node.geom, fs = g.fontSize ?? 16, len = Array.from(g.text ?? '').length;
        const w = fs * 0.56 * len, x0 = g.textAnchor === 'middle' ? (g.x ?? 0) - w / 2 : g.textAnchor === 'end' ? (g.x ?? 0) - w : g.x ?? 0;
        const y0 = (g.y ?? 0) - fs * 0.8;
        for (const q of [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + fs }, { x: x0, y: y0 + fs }]) pts.push(ap(m, q));
      }
    }
  };
  collect(found.item.body, own);
  if (pts.length < 3) return null;
  const hull = simplifyHull(convexHull(pts), MAX_CORNERS);
  return hull.length >= 3 && Math.abs(area(hull)) > 1 ? { kind: 'polygon', points: hull } : thinBox(pts);
}

/** Convex hull, counter-clockwise in y-down artboard terms (monotone chain). */
export function convexHull(points: Vec[]): Vec[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Vec, a: Vec, b: Vec) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec[] = [], upper: Vec[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-9) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-9) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * At most `max` corners, keeping the hull as close as it can: repeatedly drops the corner whose
 * removal loses the least area (the hull only shrinks a little, and stays convex).
 */
export function simplifyHull(hull: Vec[], max: number): Vec[] {
  const h = [...hull];
  const loss = (i: number) => { const a = h[(i - 1 + h.length) % h.length], b = h[i], c = h[(i + 1) % h.length]; return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2; };
  while (h.length > max) {
    let best = 0, bl = Infinity;
    for (let i = 0; i < h.length; i++) { const l = loss(i); if (l < bl) { bl = l; best = i; } }
    h.splice(best, 1);
  }
  return h;
}

export const area = (pts: Vec[]) => pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;

/** A line or a dot: a thin box round it, 2 px thick, so it still collides. */
function thinBox(pts: Vec[]): BodyShape | null {
  let a = pts[0], b = pts[0], best = -1;
  for (const u of pts) for (const v of pts) { const d = Math.hypot(u.x - v.x, u.y - v.y); if (d > best) { best = d; a = u; b = v; } }
  const len = Math.max(best, 2), ux = best > 1e-9 ? (b.x - a.x) / best : 1, uy = best > 1e-9 ? (b.y - a.y) / best : 0;
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, nx = -uy, ny = ux, h = len / 2, w = 1;
  return { kind: 'polygon', points: [
    { x: cx - ux * h - nx * w, y: cy - uy * h - ny * w }, { x: cx + ux * h - nx * w, y: cy + uy * h - ny * w },
    { x: cx + ux * h + nx * w, y: cy + uy * h + ny * w }, { x: cx - ux * h + nx * w, y: cy - uy * h + ny * w },
  ] };
}
