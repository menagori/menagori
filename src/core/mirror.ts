// Mirror drawing: a new drawing also gets its mirrored copies. Across a line (copies 1), or turned
// round a centre (copies 2…12, that many in all, evenly spread). A line drawn with one end on the
// mirror line is joined to its copy into one path; with both ends on it, into a closed outline
// (so half a heart drawn from the line becomes a heart). Pure: works on new layers whose outline
// is on the artboard (as drawing tools make them).

import { centerOf } from './shapes';
import { transformGeometry } from './transformGeom';
import type { Mat } from './transformGeom';
import type { Mirror, PathPoint, SceneNode, Vec } from './types';

/** Reflection across the line through a and b. */
export function reflectMatrix(a: Vec, b: Vec): Mat {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
  const c = (dx * dx - dy * dy) / l2, s = (2 * dx * dy) / l2;
  // x' = a + R (x − a), R = [[c, s], [s, −c]]
  return [c, s, s, -c, a.x - c * a.x - s * a.y, a.y - s * a.x + c * a.y];
}

/** Turn by `deg` round c. */
export function rotateMatrix(c: Vec, deg: number): Mat {
  const r = (deg * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r);
  return [co, si, -si, co, c.x - co * c.x + si * c.y, c.y - si * c.x - co * c.y];
}

const ap = (m: Mat, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const r2 = (v: number) => Math.round(v * 100) / 100;

function distToLine(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / l;
}

/** Points in reverse order (handles swap sides). */
function reversed(pts: PathPoint[]): PathPoint[] {
  return [...pts].reverse().map((p) => { const q: PathPoint = { ...p }; delete q.in; delete q.out; if (p.out) q.in = p.out; if (p.in) q.out = p.in; return q; });
}

/** A copy of a layer with its outline (and pivot) moved by m. */
function moved(node: SceneNode, m: Mat, id: string, name: string): SceneNode {
  const c: SceneNode = { ...structuredClone(node), id, name };
  transformGeometry(c, m);
  const q = ap(m, c.anchor);
  c.anchor = { x: r2(q.x), y: r2(q.y) };
  return c;
}

/**
 * The layers a new drawing becomes with the mirror on: the drawing (maybe joined with its copy)
 * and its copies. `near`: how close an end must be to the mirror line to join (artboard units).
 */
export function mirrorDrawing(node: SceneNode, mirror: Mirror, newId: () => string, near: number): SceneNode[] {
  const { a, b } = mirror;
  if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) return [node];
  if (mirror.copies >= 2) {
    const out = [node];
    for (let k = 1; k < mirror.copies; k++) out.push(moved(node, rotateMatrix(a, (360 * k) / mirror.copies), newId(), `${node.name} ${k + 1}`));
    return out;
  }
  const m = reflectMatrix(a, b);
  const pts = node.type === 'path' && !node.geom.closed ? node.geom.points : undefined;
  if (pts && pts.length >= 2 && !node.tracks.shape?.length) {
    const startOn = distToLine(pts[0], a, b) <= near, endOn = distToLine(pts[pts.length - 1], a, b) <= near;
    if (startOn || endOn) {
      // Put the touching ends exactly on the line, then go on along the mirrored copy.
      const onLine = (p: PathPoint): PathPoint => {
        const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
        const u = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
        const q = { x: r2(a.x + dx * u), y: r2(a.y + dy * u) };
        const sh = { x: q.x - p.x, y: q.y - p.y };
        return { ...p, ...q, ...(p.in ? { in: { x: p.in.x + sh.x, y: p.in.y + sh.y } } : {}), ...(p.out ? { out: { x: p.out.x + sh.x, y: p.out.y + sh.y } } : {}) };
      };
      const own = pts.map((p, i) => ((i === 0 && startOn) || (i === pts.length - 1 && endOn) ? onLine(p) : { ...p }));
      const mir = own.map((p) => ({ ...p, ...ap(m, p), ...(p.in ? { in: ap(m, p.in) } : {}), ...(p.out ? { out: ap(m, p.out) } : {}) }))
        .map((p) => ({ ...p, x: r2(p.x), y: r2(p.y), ...(p.in ? { in: { x: r2(p.in.x), y: r2(p.in.y) } } : {}), ...(p.out ? { out: { x: r2(p.out.x), y: r2(p.out.y) } } : {}) }));
      // Joined at an end on the line: that point once, its handle from each side.
      const join = (x: PathPoint, y: PathPoint): PathPoint => { const j: PathPoint = { ...x }; delete j.out; if (y.out) j.out = y.out; return j; };
      let joined: PathPoint[];
      let closed = false;
      if (endOn) {
        const back = reversed(mir); // starts at the mirrored end (= the same point on the line)
        joined = [...own.slice(0, -1), join(own[own.length - 1], back[0]), ...back.slice(1)];
        if (startOn) {
          // Both ends on the line: the last point is the first again.
          const last = joined.pop()!;
          if (last.in) joined[0] = { ...joined[0], in: last.in };
          closed = true;
        }
      } else {
        const back = reversed(mir);
        joined = [...back.slice(0, -1), join(back[back.length - 1], own[0]), ...own.slice(1)];
      }
      const whole: SceneNode = { ...node, geom: { ...node.geom, points: joined, closed }, anchor: centerOf(joined) };
      delete whole.widthProfile;
      return [whole];
    }
  }
  return [node, moved(node, m, newId(), `${node.name} (mirror)`)];
}
