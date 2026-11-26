// Auto rig: separate parts of a figure (shapes or groups side by side in one group) become a rig:
// nested groups with pivots at the joints, so the Pose tool can bend them.
//
// 1. Joints: between two parts, where they overlap (the middle of the overlap: the points of
//    each inside the other and where their outlines cross), or where they touch or nearly touch
//    (the middle of the gap, up to `tol` px past their strokes).
// 2. How joint-like an overlap is: at the end of a part (along its length), across its whole
//    width. A forearm tucked into the upper arm scores high; an arm lying along the body (an
//    overlap down its middle) or a hand grazing a hip corner (a sliver of its width) score low.
//    Overlaps beat gaps.
// 3. The tree: the best links first (a maximum spanning tree), then hung from the root: the part
//    joined to the most others (a torso), the largest on a tie.
//    Parts should overlap where they join: arms drawn glued to the body along their whole length
//    have no visible shoulder, and no rule can find one.
// 4. Each part is wrapped in a group whose pivot is its joint with its parent. The groups don't
//    move, turn or scale anything, so the picture and every key stay exactly as they were.

import { newId } from './ids';
import type { WorldOutline } from './worldPoints';
import type { SceneNode, Vec } from './types';
import { defaultBase } from './types';

export interface RigPart {
  id: string;
  /** Its outlines on the artboard (or any one space shared by all parts). */
  outlines: WorldOutline[];
}

export interface RigLink { parent: string; child: string; joint: Vec; strength: number }
export interface RigPlan { root: string; links: RigLink[]; /** Parts joined to nothing. */ loose: string[] }

type Seg = [Vec, Vec];
const segsOf = (o: WorldOutline): Seg[] => {
  const s: Seg[] = [];
  for (let i = 0; i < o.points.length - 1; i++) s.push([o.points[i], o.points[i + 1]]);
  if (o.closed && o.points.length > 2) s.push([o.points[o.points.length - 1], o.points[0]]);
  return s;
};

function crossing(a: Seg, b: Seg): Vec | null {
  const [p, p2] = a, [q, q2] = b;
  const r = { x: p2.x - p.x, y: p2.y - p.y }, s = { x: q2.x - q.x, y: q2.y - q.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / den, u = ((q.x - p.x) * r.y - (q.y - p.y) * r.x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: p.x + r.x * t, y: p.y + r.y * t } : null;
}

function inside(pt: Vec, o: WorldOutline): boolean {
  if (!o.closed) return false;
  let c = false;
  const ps = o.points;
  for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) {
    const a = ps[i], b = ps[j];
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Is the point on one of these segments (within 0.05)? */
function onOutline(p: Vec, segs: Seg[]): boolean {
  for (const [u, v] of segs) {
    const dx = v.x - u.x, dy = v.y - u.y, l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / l2));
    if (Math.hypot(u.x + dx * t - p.x, u.y + dy * t - p.y) < 0.05) return true;
  }
  return false;
}

/** Closest points of two segments. */
function closest(a: Seg, b: Seg): { d: number; mid: Vec } {
  const pt = (p: Vec, s: Seg) => {
    const [u, v] = s, dx = v.x - u.x, dy = v.y - u.y, l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / l2));
    return { x: u.x + dx * t, y: u.y + dy * t };
  };
  let best = { d: Infinity, mid: a[0] };
  for (const [p, s] of [[a[0], b], [a[1], b], [b[0], a], [b[1], a]] as [Vec, Seg][]) {
    const q = pt(p, s), d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < best.d) best = { d, mid: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } };
  }
  return best;
}

const hullArea = (pts: Vec[]): number => {
  if (pts.length < 3) return 0;
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cr = (o: Vec, a: Vec, b: Vec) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Vec[] = [], up: Vec[] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const h = [...lo.slice(0, -1), ...up.slice(0, -1)];
  return Math.abs(h.reduce((s, a, i) => { const b = h[(i + 1) % h.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
};

/** A part's length axis (principal axis of its points), and its extent along and across it. */
export interface PartShape { c: Vec; u: Vec; len: number; wid: number }
export function partShape(outlines: WorldOutline[]): PartShape {
  const pts = outlines.flatMap((o) => o.points);
  const half = Math.max(0, ...outlines.map((o) => o.half));
  const n = pts.length || 1;
  const c = pts.reduce((s, p) => ({ x: s.x + p.x / n, y: s.y + p.y / n }), { x: 0, y: 0 });
  let xx = 0, xy = 0, yy = 0;
  for (const p of pts) { const dx = p.x - c.x, dy = p.y - c.y; xx += dx * dx; xy += dx * dy; yy += dy * dy; }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy), u = { x: Math.cos(a), y: Math.sin(a) };
  let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
  for (const p of pts) {
    const s1 = (p.x - c.x) * u.x + (p.y - c.y) * u.y, s2 = -(p.x - c.x) * u.y + (p.y - c.y) * u.x;
    lo = Math.min(lo, s1); hi = Math.max(hi, s1); lo2 = Math.min(lo2, s2); hi2 = Math.max(hi2, s2);
  }
  // Centre the axis on the extent (not the point average, which crowds where outlines are detailed).
  const mid = (lo + hi) / 2;
  return { c: { x: c.x + u.x * mid, y: c.y + u.y * mid }, u, len: Math.max(1e-6, hi - lo + 2 * half), wid: Math.max(2 * half, hi2 - lo2 + 2 * half, 1e-6) };
}

/** How joint-like an overlap (its points) is for a part: 0 … 1 (at an end, across all its width). */
function jointness(hits: Vec[], sh: PartShape): number {
  let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
  for (const p of hits) {
    const s1 = (p.x - sh.c.x) * sh.u.x + (p.y - sh.c.y) * sh.u.y, s2 = -(p.x - sh.c.x) * sh.u.y + (p.y - sh.c.y) * sh.u.x;
    lo = Math.min(lo, s1); hi = Math.max(hi, s1); lo2 = Math.min(lo2, s2); hi2 = Math.max(hi2, s2);
  }
  const end = Math.min(1, Math.abs((lo + hi) / 2) / (sh.len / 2));
  // A line (as thin as its stroke) is covered by any touch.
  const cover = sh.wid <= 2 + 1e-6 || hi2 - lo2 + 1e-6 >= sh.wid * 0.999 ? 1 : Math.min(1, (hi2 - lo2) / sh.wid);
  return end * (sh.wid <= 12 ? 1 : cover);
}

/**
 * Where two parts join, and how strongly (null: not joined). Overlaps score 2 … 3 by how
 * joint-like they are for either part; touching or near gaps (up to `tol`) score below 1.
 */
export function findJoint(a: WorldOutline[], b: WorldOutline[], tol = 8, sa0?: PartShape, sb0?: PartShape): { joint: Vec; strength: number } | null {
  const hits: Vec[] = [];
  let gap = { d: Infinity, mid: { x: 0, y: 0 } as Vec };
  for (const oa of a) for (const ob of b) {
    const sa = segsOf(oa), sb = segsOf(ob);
    for (const s of sa) for (const t of sb) {
      const x = crossing(s, t);
      if (x) hits.push(x);
      const c = closest(s, t), d = c.d - oa.half - ob.half;
      if (d < gap.d) gap = { d, mid: c.mid };
    }
    // Points inside the other, or lying on its outline (sides lying on each other never cross:
    // two parts of the same width stacked end to end overlap only like that).
    for (const p of oa.points) if (inside(p, ob) || onOutline(p, sb)) hits.push(p);
    for (const p of ob.points) if (inside(p, oa) || onOutline(p, sa)) hits.push(p);
  }
  if (hits.length) {
    const c = hits.reduce((s, p) => ({ x: s.x + p.x / hits.length, y: s.y + p.y / hits.length }), { x: 0, y: 0 });
    const ja = jointness(hits, sa0 ?? partShape(a)), jb = jointness(hits, sb0 ?? partShape(b));
    return { joint: c, strength: 2 + Math.max(ja, jb) };
  }
  if (gap.d <= tol) return { joint: gap.mid, strength: 1 / (1 + Math.max(0, gap.d)) };
  return null;
}

/** How much a part covers (its hull; lines: their length × thickness), for breaking ties. */
function partArea(p: RigPart): number {
  const pts = p.outlines.flatMap((o) => o.points);
  const lines = p.outlines.reduce((s, o) => s + o.points.slice(1).reduce((l, q, i) => l + Math.hypot(q.x - o.points[i].x, q.y - o.points[i].y), 0) * 2 * o.half, 0);
  return Math.max(hullArea(pts), lines);
}

/**
 * The tree: from the root over the strongest links (Prim's maximum spanning tree). The root is
 * `root` if given, else the part joined to the most others (a torso joins head, arms and legs),
 * the largest on a tie.
 */
export function planRig(parts: RigPart[], root?: string, tol = 8): RigPlan {
  const ids = parts.map((p) => p.id);
  if (!ids.length) return { root: '', links: [], loose: [] };
  const shapes = new Map(parts.map((p) => [p.id, partShape(p.outlines)]));
  const all: { a: string; b: string; joint: Vec; strength: number }[] = [];
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const a = parts[i], b = parts[j];
    const f = findJoint(a.outlines, b.outlines, tol, shapes.get(a.id), shapes.get(b.id));
    if (f) all.push({ a: a.id, b: b.id, ...f });
  }
  // Best links first, never closing a loop (Kruskal).
  const up = new Map(ids.map((i) => [i, i]));
  const find = (x: string): string => { while (up.get(x) !== x) x = up.get(x)!; return x; };
  const tree = new Map<string, { other: string; joint: Vec; strength: number }[]>();
  for (const e of [...all].sort((x, y) => y.strength - x.strength)) {
    const ra = find(e.a), rb = find(e.b);
    if (ra === rb) continue;
    up.set(ra, rb);
    tree.set(e.a, [...(tree.get(e.a) ?? []), { other: e.b, joint: e.joint, strength: e.strength }]);
    tree.set(e.b, [...(tree.get(e.b) ?? []), { other: e.a, joint: e.joint, strength: e.strength }]);
  }
  const degree = (id: string) => all.filter((e) => e.a === id || e.b === id).length;
  const area = new Map(parts.map((p) => [p.id, partArea(p)]));
  const r = root && ids.includes(root) ? root : [...ids].sort((a, b) => degree(b) - degree(a) || area.get(b)! - area.get(a)!)[0];
  // Hang the tree from the root.
  const links: RigLink[] = [];
  const seen = new Set([r]);
  const queue = [r];
  while (queue.length) {
    const p = queue.shift()!;
    for (const e of tree.get(p) ?? []) {
      if (seen.has(e.other)) continue;
      seen.add(e.other); queue.push(e.other);
      links.push({ parent: p, child: e.other, joint: e.joint, strength: e.strength });
    }
  }
  return { root: r, links, loose: ids.filter((i) => !seen.has(i)) };
}

/**
 * Builds the rig inside a list of sibling layers (mutated): each part of the plan is wrapped in
 * a group pivoting at its joint (`toLocal` turns artboard points into the list's coordinates),
 * nested by the tree; the root group takes the place of the first (back-most) part. Returns the root
 * group's id.
 */
export function buildRig(list: SceneNode[], plan: RigPlan, toLocal: (p: Vec) => Vec, rootPivot: Vec): string {
  const order = new Map(list.map((n, i) => [n.id, i]));
  const node = new Map(list.map((n) => [n.id, n]));
  const kids = new Map<string, RigLink[]>();
  for (const l of plan.links) kids.set(l.parent, [...(kids.get(l.parent) ?? []), l]);
  const make = (id: string, pivot: Vec): { g: SceneNode; first: number } => {
    const parts: { n: SceneNode; first: number }[] = [{ n: node.get(id)!, first: order.get(id)! }];
    for (const l of kids.get(id) ?? []) { const c = make(l.child, toLocal(l.joint)); parts.push({ n: c.g, first: c.first }); }
    // Keep the stacking: each part (or limb) where its first layer was (lists draw in order:
    // first is furthest back).
    parts.sort((a, b) => a.first - b.first);
    const n = node.get(id)!;
    const g: SceneNode = {
      id: newId(), name: n.name, ...(n.named ? { named: true as const } : {}), type: 'group', base: defaultBase(),
      anchor: { x: Math.round(pivot.x * 100) / 100, y: Math.round(pivot.y * 100) / 100 }, geom: {}, tracks: {}, children: parts.map((p) => p.n),
    };
    return { g, first: Math.min(...parts.map((p) => p.first)) };
  };
  const { g, first } = make(plan.root, toLocal(rootPivot));
  const used = new Set([plan.root, ...plan.links.map((l) => l.child)]);
  const rest = list.filter((n) => !used.has(n.id));
  // Insert the rig where its first part was (among what's left).
  const at = rest.filter((n) => order.get(n.id)! < first).length;
  list.splice(0, list.length, ...rest.slice(0, at), g, ...rest.slice(at));
  return g.id;
}
