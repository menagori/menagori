// Repeat: many copies of the selection in one go, as a group of ordinary layers (everything stays
// keyframes: no live repeat). A grid; round a centre; or along a path. On an animated project each
// copy can start a little later than the one before (Delay), for staggered animations.
//
// Placements are worked out in the selection's parent coordinates from its box. A copy that turns
// (round a centre, or along a path with Turn copies) is wrapped in a group turned round the
// right point, so its own animation stays exactly as it was.

import { emptyGroup } from './groups';
import { applyShift } from './shift';
import { cloneWithNewIds, shiftPosition } from './transformGeom';
import type { SceneNode, Vec } from './types';
import { findNode } from './tree';
import { insideMatrix, invert } from './meshGroup';
import { outlineShape, samplePath } from './widthStroke';

export type RepeatOptions =
  | { kind: 'grid'; cols: number; rows: number; gapX: number; gapY: number }
  /** `radius`: from the centre (below the selection) to the selection's middle; `sweep`: degrees (360: all round). */
  | { kind: 'round'; count: number; radius: number; sweep: number; turn: boolean }
  | { kind: 'path'; count: number; turn: boolean };

/** Where one copy goes: moved by (dx, dy), then turned by `turn` degrees round `about`. */
export interface Placement { dx: number; dy: number; turn: number; about: Vec }

export interface Box { x: number; y: number; w: number; h: number }

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Points along a polyline at equal distances (closed: all round; open: end to end). */
function along(pts: Vec[], closed: boolean, count: number): { p: Vec; angle: number }[] {
  const line = closed ? [...pts, pts[0]] : pts;
  const s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
  const L = s[s.length - 1];
  if (!(L > 0)) return [];
  const step = closed ? L / count : count > 1 ? L / (count - 1) : 0;
  const out: { p: Vec; angle: number }[] = [];
  for (let k = 0; k < count; k++) {
    const d = Math.min(L, k * step);
    let i = 1;
    while (i < line.length - 1 && s[i] < d) i++;
    const a = line[i - 1], b = line[i], seg = s[i] - s[i - 1] || 1;
    const u = (d - s[i - 1]) / seg;
    out.push({ p: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI });
  }
  return out;
}

/**
 * Where every copy goes (the selection itself is copy 0 and stays put; the list is copies 1…).
 * `path`: the path to follow, in the same coordinates as the box (kind 'path' only): the first
 * copy sits at its start and the selection's middle moves to each point along it.
 */
export function repeatPlacements(o: RepeatOptions, box: Box, path?: { pts: Vec[]; closed: boolean }): Placement[] {
  const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const out: Placement[] = [];
  if (o.kind === 'grid') {
    for (let j = 0; j < Math.max(1, o.rows); j++) for (let i = 0; i < Math.max(1, o.cols); i++) {
      if (!i && !j) continue;
      out.push({ dx: r2(i * (box.w + o.gapX)), dy: r2(j * (box.h + o.gapY)), turn: 0, about: c });
    }
    return out;
  }
  if (o.kind === 'round') {
    const centre = { x: c.x, y: c.y + o.radius };
    const n = Math.max(1, o.count);
    const full = Math.abs(o.sweep) >= 359.999;
    const step = n > 1 ? o.sweep / (full ? n : n - 1) : 0;
    for (let k = 1; k < n; k++) {
      const deg = step * k;
      if (o.turn) { out.push({ dx: 0, dy: 0, turn: r2(deg), about: centre }); continue; }
      const r = (deg * Math.PI) / 180;
      const vx = c.x - centre.x, vy = c.y - centre.y;
      out.push({ dx: r2(centre.x + vx * Math.cos(r) - vy * Math.sin(r) - c.x), dy: r2(centre.y + vx * Math.sin(r) + vy * Math.cos(r) - c.y), turn: 0, about: c });
    }
    return out;
  }
  if (!path || path.pts.length < 2) return out;
  const spots = along(path.pts, path.closed, Math.max(1, o.count));
  if (!spots.length) return out;
  // The selection moves to the path's first spot too (a copy of it at the start).
  return spots.map((sp) => ({ dx: r2(sp.p.x - c.x), dy: r2(sp.p.y - c.y), turn: o.turn ? r2(sp.angle - spots[0].angle) : 0, about: sp.p }));
}

/**
 * The repeat as a group: the selection (kept as it is, unless the placements move it: along a
 * path) and its copies, each copy k starting `delay` × k seconds later. Copies that turn get a
 * wrapper group turned round their point.
 */
export function buildRepeat(originals: SceneNode[], placements: Placement[], delay: number, newGroupId: () => string, alongPath = false): SceneNode {
  const all: SceneNode[] = [];
  // Copies come from the selection as it was (along a path the selection itself moves too).
  const pristine = originals.map((o) => structuredClone(o));
  const copyOf = (k: number, p: Placement): SceneNode[] => {
    const nodes = originals.map((o, i) => {
      const c = k === 0 ? o : cloneWithNewIds(pristine[i]);
      shiftPosition(c, p.dx, p.dy);
      if (delay && k > 0) applyShift(c, structuredClone(c), delay * k);
      return c;
    });
    if (!p.turn) return nodes;
    const at = { x: p.about.x, y: p.about.y };
    const g: SceneNode = { ...emptyGroup(`Copy ${k + 1}`, at), id: newGroupId(), children: nodes };
    g.base.rotation = p.turn;
    return [g];
  };
  if (alongPath) placements.forEach((p, k) => all.push(...copyOf(k, p)));
  else { all.push(...originals); placements.forEach((p, k) => all.push(...copyOf(k + 1, p))); }
  const xs = placements.map((p) => p.about.x), ys = placements.map((p) => p.about.y);
  const centre = xs.length ? { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 } : { x: 0, y: 0 };
  return { ...emptyGroup('Repeat', centre), id: newGroupId(), children: all };
}

/**
 * The outline of layer `pathId` at time t as a polyline in the coordinates of `parentId`'s
 * children (null: the artboard), for Repeat along a path.
 */
export function pathPolyline(root: SceneNode[], pathId: string, parentId: string | null, t: number): { pts: Vec[]; closed: boolean } | null {
  const node = findNode(root, pathId);
  if (!node || node.type === 'group' || node.type === 'text') return null;
  const shape = outlineShape(node, t);
  const mp = insideMatrix(root, pathId, t);
  if (!shape || !mp) return null;
  const mpar = parentId ? insideMatrix(root, parentId, t) : null;
  const inv = mpar ? invert(mpar) : null;
  const ap = (m: number[], p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
  return { pts: samplePath(shape, 2).pts.map((q) => { const w = ap(mp, q); return inv ? ap(inv, w) : w; }), closed: shape.closed };
}
