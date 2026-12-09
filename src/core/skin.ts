// Smooth bends (skinning): one drawn shape (a noodle arm, a worm, a tail, a sleeve) bent smoothly
// by a chain of bones. Plan: docs/plans/physics-and-ik.md §4.6; doc: docs/rigging.md → Smooth bends.
//
// - The bones are ordinary rig bones: nested groups with pivots at the joints. *Add bones* makes
//   bone-only ones (empty groups with `node.bone`, which draw nothing) along the shape's middle;
//   *Bind to bones* uses a chain that is already there.
// - The skin is a generator (kind 'skin') on the shape. It keeps where the joints were when it was
//   bound (its rest), and at every frame bends the shape's own outline (its morph keys too) by
//   how the bones turned since: each point turns round each joint by its share of that joint's
//   bend, from the tip back to the root (the way core/bend.ts turns points), then moves with the
//   root. A point's share grows smoothly across the joint over the Softness. Turning, not
//   blending positions, keeps the shape's width through the bend: arcs stay round.
// - The result is outline keys, kept only where straight in-betweens wouldn't do (within a third
//   of a pixel), so every export and FoxPack play it as a plain morph.

import { registerGenerator } from './generators';
import type { GenOutput } from './generators';
import { cacheKeyFor } from './constraints';
import { bonesOf, rigPose } from './rig';
import { worldMatrix } from './rigSpace';
import { apply, invert, ownMatrix } from './meshGroup';
import { mulMat } from './drawList';
import { shapeAt } from './keyframes';
import { flatten, parsePathD } from './flatten';
import { insertPointAt, pointsToD } from './pathPoints';
import { findNode } from './tree';
import { newId } from './ids';
import { defaultBase } from './types';
import type { Generator, Keyframe, PathPoint, Project, SceneNode, ShapeValue, Vec } from './types';

export const SKIN_KIND = 'skin' as const;

export interface SkinSettings {
  /** The shape that bends. */
  layer: string;
  /** The bones, root first, each inside the one before. */
  bones: string[];
  /** 0 = sharp bends at the joints … 1 = soft bends spread along the bones. */
  softness: number;
  /** Where the joints were when it was bound (the bones' pivots, then the last bone's end), in the shape's own coordinates. */
  rest: Vec[];
  /** Where the last bone ends, in its own coordinates. */
  tip: Vec;
}

export const DEFAULT_SOFTNESS = 0.5;

export const skinSettings = (g: Generator): SkinSettings => ({ softness: DEFAULT_SOFTNESS, ...(g.settings as Partial<SkinSettings>) } as SkinSettings);

/** The skin on a shape, if it has one. */
export const skinOf = (p: Project, layer: string): Generator | undefined =>
  p.generators?.find((g) => g.kind === SKIN_KIND && skinSettings(g).layer === layer);

/** A layer that can bend with bones: a drawn outline (points), not path data, a box or a circle. */
export const canSkin = (n: SceneNode | null | undefined): boolean => !!n && n.type === 'path' && (n.geom.points?.length ?? 0) >= 2;

// ---------- The bend ----------

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);
const smooth = (u: number) => { const v = Math.max(0, Math.min(1, u)); return v * v * (3 - 2 * v); };
const turn = (p: Vec, c: Vec, a: number): Vec => { const cs = Math.cos(a), sn = Math.sin(a), dx = p.x - c.x, dy = p.y - c.y; return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs }; };

/**
 * The bend from the rest joints to the joints now (both n + 1 points, in the shape's coordinates):
 * a function taking a point to where it goes. Points are placed along the rest chain by the
 * nearest point on it; joint i (1 … n − 1) bends them fully from `zone / 2` past it, not at all
 * `zone / 2` before it, zone = softness × the shorter of the two bones beside it.
 */
export function skinBend(rest: Vec[], now: Vec[], softness: number): (p: Vec) => Vec {
  const n = rest.length - 1;
  const restA: number[] = [], nowA: number[] = [], L: number[] = [], S: number[] = [0];
  for (let i = 0; i < n; i++) {
    restA.push(Math.atan2(rest[i + 1].y - rest[i].y, rest[i + 1].x - rest[i].x));
    nowA.push(Math.atan2(now[i + 1].y - now[i].y, now[i + 1].x - now[i].x));
    L.push(dist(rest[i], rest[i + 1]));
    S.push(S[i] + L[i]);
  }
  // Each joint's own bend (relative to the bone before), the root's turn, and the root's move.
  const d = restA.map((_, i) => (i === 0 ? wrap(nowA[0] - restA[0]) : wrap(nowA[i] - restA[i] - (nowA[i - 1] - restA[i - 1]))));
  const zone = d.map((_, i) => (i === 0 ? 0 : Math.max(1, Math.max(0, Math.min(1, softness)) * Math.min(L[i - 1], L[i]))));
  const move = { x: now[0].x - rest[0].x, y: now[0].y - rest[0].y };
  const along = (p: Vec): number => {
    let best = Infinity, s = 0;
    for (let i = 0; i < n; i++) {
      const a = rest[i], b = rest[i + 1], l2 = L[i] * L[i] || 1e-12;
      let u = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2;
      // Past the ends the chain goes straight on (a point beyond the tip is further along).
      u = i === 0 && i === n - 1 ? u : i === 0 ? Math.min(1, u) : i === n - 1 ? Math.max(0, u) : Math.max(0, Math.min(1, u));
      const q = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, e = dist(p, q);
      if (e < best - 1e-9) { best = e; s = S[i] + u * L[i]; }
    }
    return s;
  };
  return (p: Vec) => {
    const s = along(p);
    let q = p;
    for (let i = n - 1; i >= 1; i--) if (d[i]) q = turn(q, rest[i], d[i] * smooth((s - S[i] + zone[i] / 2) / zone[i]));
    q = turn(q, rest[0], d[0]);
    return { x: q.x + move.x, y: q.y + move.y };
  };
}

/** A shape bent: every point with its handles (each handle as its point is placed). */
export function bendShape(shape: ShapeValue, rest: Vec[], now: Vec[], softness: number): ShapeValue {
  const n = rest.length - 1;
  const still = now.every((p, i) => dist(p, rest[i]) < 1e-9);
  if (still || n < 1) return structuredClone(shape);
  const f = skinBend(rest, now, softness);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    closed: shape.closed,
    points: shape.points.map((p): PathPoint => {
      // The handles turn exactly as their point does: the same bend applied to point + offset
      // would weigh them by where the handle is, not where the point is.
      const q = f(p);
      const tw = (h: Vec): Vec => { const e = 1e-3, a = f({ x: p.x + (h.x - p.x) * e, y: p.y + (h.y - p.y) * e }); return { x: r2(q.x + (a.x - q.x) / e), y: r2(q.y + (a.y - q.y) / e) }; };
      return { ...p, x: r2(q.x), y: r2(q.y), ...(p.in ? { in: tw(p.in) } : {}), ...(p.out ? { out: tw(p.out) } : {}) };
    }),
  };
}

// ---------- The generator ----------

/** Where the joints are now (pivots, then the last bone's end), in the shape's own coordinates. */
export function jointsNow(project: Project, s: SkinSettings, t: number): Vec[] | null {
  const layer = findNode(project.nodes, s.layer);
  if (!layer || !s.bones.length) return null;
  const toShape = invert(worldMatrix(project.nodes, s.layer, t));
  const out: Vec[] = [];
  for (const id of s.bones) {
    const b = findNode(project.nodes, id);
    if (!b) return null;
    out.push(apply(mulMat(toShape, worldMatrix(project.nodes, id, t)), b.anchor));
  }
  out.push(apply(mulMat(toShape, worldMatrix(project.nodes, s.bones[s.bones.length - 1], t)), s.tip));
  return out;
}

/** How far (px) the outline may stray from the bend between two kept keys (as Bend's 10° steps do on a 120 px arm). */
const KEEP_WITHIN = 0.5;

function runSkin(project: Project, g: Generator): GenOutput[] {
  const s = skinSettings(g);
  const node = findNode(project.nodes, s.layer);
  if (!canSkin(node) || s.rest.length !== s.bones.length + 1) return [];
  const D = project.duration, fps = project.fps;
  const times: number[] = [];
  for (let f = 0; f / fps < D - 1e-9; f++) times.push(f / fps);
  times.push(D);
  const own = node!.tracks.shape;
  const shapes: ShapeValue[] = [];
  let moved = false;
  for (const t of times) {
    const input = shapeAt(node!, t);
    const now = jointsNow(project, s, t);
    if (!input || !now) return [];
    if (now.some((p, i) => dist(p, s.rest[i]) > 1e-3)) moved = true;
    shapes.push(bendShape(input, s.rest, now, s.softness));
  }
  // The bones never moved: the shape keeps its own keys (none: its outline as drawn).
  if (!moved) return [{ nodeId: s.layer, prop: 'shape', keys: (own ?? []).map((k) => ({ ...k })) }];
  const keep = keptFrames(times, shapes, KEEP_WITHIN);
  const keys: Keyframe[] = keep.map((i, n) => ({ id: `gen-${g.id}-${s.layer}-shape-${n}`, time: Math.round(times[i] * 1e4) / 1e4, value: shapes[i], easing: 'linear' }));
  return [{ nodeId: s.layer, prop: 'shape', keys }];
}

/** The frames to keep so that straight in-betweens stay within `tol` of every frame (greedy, from the start). */
export function keptFrames(times: number[], shapes: ShapeValue[], tol: number): number[] {
  const m = times.length - 1;
  if (m <= 0) return [0];
  const fits = (k: number, j: number): boolean => {
    const A = shapes[k].points, B = shapes[j].points;
    if (A.length !== B.length) return j === k + 1;
    for (let f = k + 1; f < j; f++) {
      const u = (times[f] - times[k]) / (times[j] - times[k]), F = shapes[f].points;
      if (F.length !== A.length) return false;
      for (let i = 0; i < A.length; i++) {
        const lx = A[i].x + (B[i].x - A[i].x) * u, ly = A[i].y + (B[i].y - A[i].y) * u;
        if (Math.hypot(lx - F[i].x, ly - F[i].y) > tol) return false;
        for (const h of ['in', 'out'] as const) {
          const a = A[i][h], b = B[i][h], c = F[i][h];
          if (!a || !b || !c) continue;
          if (Math.hypot(a.x + (b.x - a.x) * u - c.x, a.y + (b.y - a.y) * u - c.y) > tol) return false;
        }
      }
    }
    return true;
  };
  const keep = [0];
  let k = 0;
  while (k < m) {
    let j = k + 1;
    while (j < m && fits(k, j + 1)) j++;
    keep.push(j);
    k = j;
  }
  return keep;
}

/** Last of the bakes: it follows everything that moves the bones (pins, springs, physics). */
registerGenerator({
  kind: SKIN_KIND,
  rank: 5,
  writes: (project, g) => {
    const s = skinSettings(g);
    return canSkin(findNode(project.nodes, s.layer)) && s.bones.every((id) => findNode(project.nodes, id)) ? [{ nodeId: s.layer, prop: 'shape' }] : [];
  },
  reads: (_p, g) => skinSettings(g).bones,
  cacheKey: (project, g) => cacheKeyFor(project, g, [skinSettings(g).layer, ...skinSettings(g).bones]),
  run: runSkin,
});

// ---------- Binding and adding bones (call inside edit()) ----------

/**
 * Binds a shape to a chain of bones (root first, each inside the one before), as they are at time
 * t: that pose is the rest the bends are measured from. Returns an error in plain words, or null.
 */
export function bindSkin(project: Project, layer: string, bones: string[], t: number, softness = DEFAULT_SOFTNESS): string | null {
  const node = findNode(project.nodes, layer);
  if (!canSkin(node)) return 'Only drawn shapes can bend with bones (draw it with the Pencil or the Pen; a plain box can be one too).';
  const all = bonesOf(project.nodes);
  if (!bones.length || bones.some((id) => !all.has(id))) return 'Select a chain of bones (groups of a rig) to bind it to.';
  for (let i = 1; i < bones.length; i++) if (all.get(bones[i])!.parent !== bones[i - 1]) return 'The bones must be one chain, each inside the one before (an arm: upper arm, then forearm).';
  if (bones.includes(layer) || bones.some((id) => isInside(project.nodes, layer, id))) return 'The shape can’t be inside its own bones: it would turn with them twice.';
  const last = findNode(project.nodes, bones[bones.length - 1])!;
  // Where the last bone ends, in its own coordinates.
  let tip = last.bone?.tip;
  if (!tip) {
    const end = rigPose(project, all, t).get(last.id)?.tip;
    if (!end) return 'The last bone has no end to bend to (give it a child bone or something drawn in it).';
    tip = apply(invert(worldMatrix(project.nodes, last.id, t)), end);
  }
  const s: SkinSettings = { layer, bones, softness, rest: [], tip };
  const rest = jointsNow(project, s, t);
  if (!rest) return 'Those bones aren’t there.';
  // Enough points to bend: long sides are split (a box has only its corners). Not while it has
  // outline keys of its own (they would no longer match).
  if (!node!.tracks.shape?.length) {
    const shortest = Math.min(...rest.slice(1).map((p, i) => dist(p, rest[i])));
    node!.geom.points = densify(node!.geom.points!, !!node!.geom.closed, Math.max(6, shortest / 3));
  }
  s.rest = rest.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
  const old = skinOf(project, layer);
  if (old) project.generators = project.generators!.filter((g) => g !== old);
  (project.generators ??= []).push({ id: newId('skin'), kind: SKIN_KIND, label: 'Bends with bones', from: 0, to: project.duration, settings: { ...s } });
  return null;
}

/** The outline with points added along sides longer than `maxLen` (curves split exactly). */
export function densify(points: PathPoint[], closed: boolean, maxLen: number): PathPoint[] {
  let out = points.map((p) => ({ ...p }));
  for (let i = 0; i < (closed ? out.length : out.length - 1) && out.length < 2000; i++) {
    const a = out[i], b = out[(i + 1) % out.length];
    const k = Math.ceil(dist(a, b) / maxLen);
    if (k <= 1) continue;
    // A straight side: a point 1/k of the way along (insertPointAt's parameter isn't even in length there).
    if (!a.out && !b.in) out.splice(i + 1, 0, { x: Math.round((a.x + (b.x - a.x) / k) * 100) / 100, y: Math.round((a.y + (b.y - a.y) / k) * 100) / 100 });
    else out = insertPointAt(out, i, 1 / k);
  }
  return out;
}

function isInside(nodes: SceneNode[], a: string, b: string): boolean {
  const outer = findNode(nodes, b);
  const find = (list: SceneNode[]): boolean => list.some((n) => n.id === a || (!!n.children && find(n.children)));
  return !!outer?.children && find(outer.children);
}

/**
 * The shape's middle line, as n + 1 points from one end to the other (its own coordinates): the
 * middle of cross-sections across its longest direction. The end nearer its pivot comes first
 * (else the left or top one).
 */
export function middleLine(node: SceneNode, n: number): Vec[] | null {
  const pts = node.geom.points;
  if (!pts || pts.length < 2) return null;
  const closed = !!node.geom.closed;
  const lines = flatten(parsePathD(pointsToD(pts, closed)), 0.5);
  const all = lines.flatMap((l) => l.points);
  if (all.length < 2) return null;
  const c = all.reduce((s, p) => ({ x: s.x + p.x / all.length, y: s.y + p.y / all.length }), { x: 0, y: 0 });
  let xx = 0, xy = 0, yy = 0;
  for (const p of all) { const dx = p.x - c.x, dy = p.y - c.y; xx += dx * dx; xy += dx * dy; yy += dy * dy; }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy);
  let u = { x: Math.cos(a), y: Math.sin(a) };
  if (u.x < -1e-9 || (Math.abs(u.x) < 1e-9 && u.y < 0)) u = { x: -u.x, y: -u.y };
  const v = { x: -u.y, y: u.x };
  const sOf = (p: Vec) => (p.x - c.x) * u.x + (p.y - c.y) * u.y, wOf = (p: Vec) => (p.x - c.x) * v.x + (p.y - c.y) * v.y;
  const lo = Math.min(...all.map(sOf)), hi = Math.max(...all.map(sOf)), len = hi - lo;
  if (len < 4) return null;
  // Closed shapes: the end sections are inset (a rounded end has no width right at its tip).
  const inset = closed ? 0.06 * len : 1e-3 * len;
  const out: Vec[] = [];
  for (let k = 0; k <= n; k++) {
    const s = lo + inset + ((len - 2 * inset) * k) / n;
    const ws: number[] = [];
    for (const l of lines) {
      const P = l.points, m = l.closed ? P.length : P.length - 1;
      for (let i = 0; i < m; i++) {
        const p = P[i], q = P[(i + 1) % P.length], sp = sOf(p), sq = sOf(q);
        if ((sp - s) * (sq - s) > 0 || sp === sq) continue;
        const f = (s - sp) / (sq - sp);
        ws.push(wOf({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f }));
      }
    }
    const w = ws.length ? (Math.min(...ws) + Math.max(...ws)) / 2 : out.length ? wOf(out[out.length - 1]) : 0;
    out.push({ x: c.x + u.x * s + v.x * w, y: c.y + u.y * s + v.y * w });
  }
  // The end nearer the pivot is the root.
  const pv = node.anchor;
  if (dist(out[out.length - 1], pv) < dist(out[0], pv) - 1e-6) out.reverse();
  return out;
}

/**
 * Add bones: a chain of `count` bone-only groups along the shape's middle, next to it (in the same
 * group), and the shape bound to them. Returns the bones (root first) or an error in plain words.
 */
export function addBones(project: Project, layer: string, count: number, t: number, softness = DEFAULT_SOFTNESS): { bones: string[] } | { error: string } {
  const node = findNode(project.nodes, layer);
  if (!canSkin(node)) return { error: 'Add bones works on drawn shapes (Pencil, Pen, or a box from the Shapes tool), one at a time.' };
  const n = Math.max(1, Math.min(8, Math.round(count)));
  const line = middleLine(node!, n);
  if (!line) return { error: 'This shape is too small to bend.' };
  // The joints in the coordinates of the shape's group (where the bones go).
  const M = ownMatrix(node!, t);
  const J = line.map((p) => { const q = apply(M, p); return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 }; });
  const name = node!.name || 'Shape';
  let inner: SceneNode | null = null;
  for (let k = n - 1; k >= 0; k--) {
    const b: SceneNode = { id: newId('bone'), name: `${name} bone ${k + 1}`, type: 'group', base: defaultBase({}), anchor: J[k], geom: {}, tracks: {}, children: inner ? [inner] : [], bone: { tip: J[k + 1] } };
    inner = b;
  }
  const root = inner!;
  const list = siblingsOf(project.nodes, layer)!;
  list.splice(list.findIndex((x) => x.id === layer) + 1, 0, root);
  const ids: string[] = [];
  for (let b: SceneNode | undefined = root; b; b = b.children?.[0]) ids.push(b.id);
  const err = bindSkin(project, layer, ids, t, softness);
  return err ? { error: err } : { bones: ids };
}

function siblingsOf(nodes: SceneNode[], id: string): SceneNode[] | null {
  if (nodes.some((n) => n.id === id)) return nodes;
  for (const n of nodes) if (n.children) { const r = siblingsOf(n.children, id); if (r) return r; }
  return null;
}

/** The chain a selection of bones makes, root first (or null when they aren't one chain). */
export function chainOf(project: Project, ids: string[]): string[] | null {
  const bones = bonesOf(project.nodes);
  const set = new Set(ids.filter((id) => bones.has(id)));
  if (!set.size) return null;
  // The deepest selected bone, and its chain up through the selected ones.
  const deepest = [...set].find((id) => !bones.get(id)!.children.some((c) => set.has(c)) && [...set].every((o) => o === id || isUnder(bones, id, o)));
  if (!deepest) return null;
  const chain: string[] = [];
  for (let b = bones.get(deepest); b && set.has(b.id); b = b.parent ? bones.get(b.parent) : undefined) chain.unshift(b.id);
  return chain.length === set.size ? chain : null;
}

const isUnder = (bones: ReturnType<typeof bonesOf>, a: string, b: string): boolean => { for (let x = bones.get(a); x; x = x.parent ? bones.get(x.parent) : undefined) if (x.id === b) return true; return false; };

