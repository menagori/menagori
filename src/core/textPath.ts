// Text along a path: where each letter goes. The text layer names a path layer (geom.onPath);
// at any moment the letters sit on that layer's outline as it is drawn then (its own movement,
// morphs and the groups around it count), from `textStart` % of its length. Each letter is
// centred on the path at its place and turned with it; it sits on the path with its baseline.
//
// The result is in the text layer's own coordinates, as per-letter x / y / rotate lists, which
// SVG <text> takes directly; FoxPack and Lottie place letters one by one from the same lists.
// So the text follows its path: moving the text layer itself does not take it off the path.

import { resolveProps } from './interpolate';
import { insideMatrix, invert } from './meshGroup';
import type { Mat2D } from './drawList';
import { letterAdvances } from './textMeasure';
import type { SceneNode, Vec } from './types';
import { findNode } from './tree';
import { outlineShape, samplePath } from './widthStroke';

export interface LettersAlong {
  x: number[];
  y: number[];
  /** Degrees, each letter turned around its own x / y. */
  rotate: number[];
}

const apply = (m: Mat2D, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** A polyline with the distance along it at every point. */
interface Track { pts: Vec[]; s: number[]; length: number; closed: boolean }

function track(pts: Vec[], closed: boolean): Track | null {
  const p = closed && pts.length > 2 ? [...pts, pts[0]] : pts;
  if (p.length < 2) return null;
  const s = [0];
  for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
  const length = s[s.length - 1];
  return length > 1e-6 ? { pts: p, s, length, closed } : null;
}

/** Point and direction at distance d (closed paths wrap round; open ones carry on straight past their ends). */
function at(tr: Track, d: number): { p: Vec; t: Vec } {
  let dd = d;
  if (tr.closed) dd = ((d % tr.length) + tr.length) % tr.length;
  const n = tr.pts.length;
  let i = 1;
  if (dd <= 0) i = 1;
  else if (dd >= tr.length) i = n - 1;
  else { let lo = 1, hi = n - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (tr.s[mid] < dd) lo = mid + 1; else hi = mid; } i = lo; }
  const a = tr.pts[i - 1], b = tr.pts[i];
  const seg = tr.s[i] - tr.s[i - 1] || 1e-9;
  const u = (dd - tr.s[i - 1]) / seg;
  const t = { x: (b.x - a.x) / seg, y: (b.y - a.y) / seg };
  return { p: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, t };
}

/**
 * Lays a text out along a polyline (the text's own coordinates). anchor start / middle / end puts
 * the beginning, centre or end of the text at `start` % of the line.
 */
export function layoutAlong(text: string, pts: Vec[], closed: boolean, o: { start: number; anchor: 'start' | 'middle' | 'end'; size: number; family: string; weight: number; spacing: number; flip?: boolean }): LettersAlong | null {
  const line = o.flip ? [...pts].reverse() : pts;
  const tr = track(line, closed);
  if (!tr) return null;
  const { width, advance } = letterAdvances(text, { family: o.family, size: o.size, weight: o.weight }, o.spacing);
  const total = advance.reduce((a, b) => a + b, 0);
  let d = (o.start / 100) * tr.length - (o.anchor === 'middle' ? total / 2 : o.anchor === 'end' ? total : 0);
  const out: LettersAlong = { x: [], y: [], rotate: [] };
  const r2 = (v: number) => Math.round(v * 100) / 100;
  width.forEach((w, i) => {
    const { p, t } = at(tr, d + w / 2);
    out.x.push(r2(p.x - (t.x * w) / 2));
    out.y.push(r2(p.y - (t.y * w) / 2));
    out.rotate.push(r2((Math.atan2(t.y, t.x) * 180) / Math.PI));
    d += advance[i];
  });
  return out;
}

/**
 * Where the letters of text layer `node` go at time t, when it is on a path (null otherwise, or
 * when the path is gone). `root` is the whole layer tree (the path may be anywhere in it).
 */
export function lettersAlong(root: SceneNode[], node: SceneNode, t: number): LettersAlong | null {
  const ref = node.geom.onPath;
  if (!ref || node.type !== 'text') return null;
  const path = findNode(root, ref.id);
  if (!path || path.type === 'group' || path.type === 'text') return null;
  const shape = outlineShape(path, t);
  if (!shape) return null;
  const mp = insideMatrix(root, path.id, t), mt = insideMatrix(root, node.id, t);
  if (!mp || !mt) return null;
  // The path's outline, from its own coordinates onto the artboard, then into the text's.
  const m = mulInto(invert(mt), mp);
  const pts = samplePath(shape, 1).pts.map((q) => apply(m, q));
  const g = node.geom;
  return layoutAlong(g.text ?? '', pts, shape.closed, {
    start: resolveProps(node, t).textStart ?? 0,
    anchor: g.textAnchor ?? 'start',
    size: g.fontSize ?? 16, family: g.fontFamily ?? 'sans-serif', weight: g.fontWeight ?? 400, spacing: g.letterSpacing ?? 0,
    flip: ref.flip,
  });
}

function mulInto(a: Mat2D, b: Mat2D): Mat2D {
  return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
}

/** Layers a text could follow: everything with an outline (not groups or text, not itself). */
export function pathCandidates(root: SceneNode[], self: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (list: SceneNode[]) => list.forEach((n) => { if (n.id !== self && n.type !== 'group' && n.type !== 'text') out.push(n); if (n.children) walk(n.children); });
  walk(root);
  return out;
}
