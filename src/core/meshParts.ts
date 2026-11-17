// Parts of a low-poly mesh that move on their own (a leg, an arm, a tail): which corners they
// share with the rest, where they hinge, and a joint cap to hide the gap a turn opens.

import type { Mesh, MVec } from './mesh';

export interface PartPlan {
  /** Corners the part shares with the rest of the mesh (vertex indices). */
  shared: number[];
  /** Where it turns. */
  hinge: MVec;
  /** True when it shares exactly one corner: it turns without ever separating. */
  clean: boolean;
  /**
   * A cap behind the joint (several shared corners), in the body's colour: the part's own faces
   * near the joint (clipped to a disc round the hinge). At rest the part hides it exactly; when the
   * part turns, it fills the gap that opens at the joint, like a rounded shoulder.
   */
  cap: { polys: MVec[][]; fill: string } | null;
}

/** The plan for making faces `picked` (indices) a part; `hinge` chooses one of the shared corners. */
export function planPart(m: Mesh, picked: number[], hinge?: number): PartPlan {
  const inPart = new Set(picked.flatMap((i) => m.faces[i].v));
  const rest = m.faces.filter((_, i) => !picked.includes(i));
  const inRest = new Set(rest.flatMap((f) => f.v));
  const shared = [...inPart].filter((v) => inRest.has(v)).sort((a, b) => a - b);
  let at: MVec;
  if (hinge !== undefined && shared.includes(hinge)) at = m.verts[hinge];
  else if (shared.length) at = { x: avg(shared.map((v) => m.verts[v].x)), y: avg(shared.map((v) => m.verts[v].y)) };
  else { const vs = [...inPart]; at = { x: avg(vs.map((v) => m.verts[v].x)), y: avg(vs.map((v) => m.verts[v].y)) }; }
  at = { x: round(at.x), y: round(at.y) };
  const clean = shared.length === 1 || (hinge !== undefined && shared.length === 1);
  let cap: PartPlan['cap'] = null;
  if (shared.length > 1) {
    const r = Math.max(...shared.map((v) => Math.hypot(m.verts[v].x - at.x, m.verts[v].y - at.y))) * 1.05;
    // The body's colour round the joint: the most common among the rest's faces on the shared corners.
    const count = new Map<string, number>();
    for (const f of rest) if (f.v.some((v) => shared.includes(v))) count.set(f.fill, (count.get(f.fill) ?? 0) + 1);
    const fill = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '#888888';
    const n = 24;
    const disc = Array.from({ length: n }, (_, k) => ({ x: at.x + r * Math.cos((2 * Math.PI * k) / n), y: at.y + r * Math.sin((2 * Math.PI * k) / n) }));
    const polys = picked.map((i) => clipConvex(m.faces[i].v.map((v) => m.verts[v]), disc).map((q) => ({ x: round(q.x), y: round(q.y) }))).filter((p) => p.length >= 3);
    cap = polys.length ? { polys, fill } : null;
  }
  return { shared, hinge: at, clean, cap };
}

/** Faces whose middle is inside a lasso (a polygon). */
export function facesInLasso(m: Mesh, lasso: MVec[]): number[] {
  const out: number[] = [];
  m.faces.forEach((f, i) => {
    const c = { x: avg(f.v.map((v) => m.verts[v].x)), y: avg(f.v.map((v) => m.verts[v].y)) };
    let inside = false;
    for (let a = 0, b = lasso.length - 1; a < lasso.length; b = a++) {
      const p = lasso[a], q = lasso[b];
      if ((p.y > c.y) !== (q.y > c.y) && c.x < ((q.x - p.x) * (c.y - p.y)) / (q.y - p.y) + p.x) inside = !inside;
    }
    if (inside) out.push(i);
  });
  return out;
}

/** The part of a convex polygon inside another convex one (Sutherland–Hodgman). */
export function clipConvex(subject: MVec[], clip: MVec[]): MVec[] {
  const ccw = signedArea(clip) > 0 ? 1 : -1;
  let out = subject.map((p) => ({ x: p.x, y: p.y }));
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const side = (p: MVec) => ccw * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    const input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const p = input[k], q = input[(k + 1) % input.length];
      const sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }); }
    }
  }
  return out;
}
const signedArea = (pts: MVec[]) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0);

const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
const round = (v: number) => Math.round(v * 100) / 100;
