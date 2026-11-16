// Variable-width strokes (the Width tool). A width profile lists points along the line
// (0 = start, 1 = end, by length) with a width multiplier (1 = the layer's stroke width).
// SVG has no variable-width strokes, so the line is drawn as a filled outline: one quad per
// small step along the path plus round joins and ends, all in one path that fills as a union.
// The same outline is used in the editor and in every export.

import { resolveProps } from './interpolate';
import { shapeAt } from './keyframes';
import { toCubics } from './morph';
import type { Cubic } from './morph';
import { ensureEditablePoints } from './shapes';
import type { SceneNode, ShapeValue, Vec, WidthPoint } from './types';

export const WIDTH_PROFILES: Record<string, { label: string; points: WidthPoint[] }> = {
  taperBoth: { label: 'Taper both ends', points: [{ at: 0, w: 0 }, { at: 0.5, w: 1 }, { at: 1, w: 0 }] },
  taperStart: { label: 'Taper the start', points: [{ at: 0, w: 0 }, { at: 1, w: 1 }] },
  taperEnd: { label: 'Taper the end', points: [{ at: 0, w: 1 }, { at: 1, w: 0 }] },
  bulge: { label: 'Bulge', points: [{ at: 0, w: 0.5 }, { at: 0.5, w: 1.8 }, { at: 1, w: 0.5 }] },
  pinch: { label: 'Pinch', points: [{ at: 0, w: 1.4 }, { at: 0.5, w: 0.25 }, { at: 1, w: 1.4 }] },
};

/** Width multiplier at fraction `f` of the length (smooth between points, flat outside them). */
export function widthAt(profile: WidthPoint[], f: number): number {
  if (!profile.length) return 1;
  const pts = [...profile].sort((a, b) => a.at - b.at);
  if (f <= pts[0].at) return pts[0].w;
  const last = pts[pts.length - 1];
  if (f >= last.at) return last.w;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (f >= a.at && f <= b.at) {
      const u = b.at - a.at < 1e-9 ? 1 : (f - a.at) / (b.at - a.at);
      const s = u * u * (3 - 2 * u);
      return a.w + (b.w - a.w) * s;
    }
  }
  return last.w;
}

export function hasWidthProfile(n: SceneNode): boolean {
  if (!n.widthProfile?.length) return false;
  if (n.type !== 'path' && n.type !== 'rect' && n.type !== 'ellipse') return false;
  return n.base.stroke !== 'none' || !!n.tracks.stroke?.length;
}

/** The layer's outline at time t as editable points (rects, ellipses and path data converted). */
export function outlineShape(node: SceneNode, t: number): ShapeValue | null {
  const s = shapeAt(node, t);
  if (s) return s;
  const copy = structuredClone(node);
  if (!ensureEditablePoints(copy) || !copy.geom.points) return null;
  return { points: copy.geom.points, closed: !!copy.geom.closed };
}

export interface PathSample { x: number; y: number; s: number; corner?: boolean }

function cubicAt(c: Cubic, u: number): Vec {
  const v = 1 - u;
  const a = v * v * v, b = 3 * v * v * u, cc = 3 * v * u * u, d = u * u * u;
  return { x: a * c[0] + b * c[2] + cc * c[4] + d * c[6], y: a * c[1] + b * c[3] + cc * c[5] + d * c[7] };
}

/** Points along the outline, each with its distance from the start; segment joins that turn sharply are corners. */
export function samplePath(shape: ShapeValue, step = 2): { pts: PathSample[]; length: number; closed: boolean } {
  const cubics = toCubics(shape);
  const pts: PathSample[] = [];
  if (!cubics.length) return { pts, length: 0, closed: shape.closed };
  let s = 0;
  const totalEst = cubics.reduce((t, c) => t + Math.hypot(c[2] - c[0], c[3] - c[1]) + Math.hypot(c[4] - c[2], c[5] - c[3]) + Math.hypot(c[6] - c[4], c[7] - c[5]), 0);
  const st = Math.max(step, totalEst / 1500);
  const push = (p: Vec, corner = false) => {
    const prev = pts[pts.length - 1];
    if (prev) {
      const d = Math.hypot(p.x - prev.x, p.y - prev.y);
      if (d < 1e-6) { if (corner) prev.corner = true; return; }
      s += d;
    }
    pts.push({ x: p.x, y: p.y, s, corner });
  };
  cubics.forEach((c, ci) => {
    const len = Math.hypot(c[2] - c[0], c[3] - c[1]) + Math.hypot(c[4] - c[2], c[5] - c[3]) + Math.hypot(c[6] - c[4], c[7] - c[5]);
    const n = Math.max(1, Math.ceil(len / st));
    if (ci === 0) push({ x: c[0], y: c[1] });
    for (let i = 1; i <= n; i++) push(cubicAt(c, i / n));
  });
  // Corners: where the direction changes a lot from one step to the next.
  const dir = (a: Vec, b: Vec) => Math.atan2(b.y - a.y, b.x - a.x);
  for (let i = 1; i < pts.length - 1; i++) {
    let d = dir(pts[i], pts[i + 1]) - dir(pts[i - 1], pts[i]);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) > 0.35) pts[i].corner = true;
  }
  return { pts, length: s, closed: shape.closed };
}

const f2 = (v: number) => String(Math.round(v * 100) / 100);

/**
 * The filled outline of a variable-width line as path data. `halfWidth` is half the base
 * stroke width; `draw` (0..1) cuts the line short like the Draw property; `roundEnds` adds
 * round caps on open lines.
 */
export function widthOutlineD(shape: ShapeValue, profile: WidthPoint[], halfWidth: number, draw = 1, roundEnds = true): string {
  const { pts: all, length, closed } = samplePath(shape);
  if (all.length < 2 || length <= 0 || halfWidth <= 0) return '';
  const end = Math.min(1, Math.max(0, draw)) * length;
  if (end <= 0) return '';
  const pts = all.filter((p) => p.s <= end + 1e-9);
  if (pts.length && pts[pts.length - 1].s < end - 1e-9) {
    // Cut the last step at exactly the drawn length.
    const i = pts.length;
    const a = all[i - 1], b = all[i];
    if (b) { const u = (end - a.s) / (b.s - a.s || 1); pts.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, s: end }); }
  }
  if (pts.length < 2) return '';
  const w = (p: PathSample) => halfWidth * Math.max(0, widthAt(profile, p.s / length));
  const n = pts.length;
  const isClosedLoop = closed && draw >= 0.9999;
  const dirOf = (a: PathSample, b: PathSample) => { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; };
  // Left normal for each step.
  const segN = (i: number) => { const d = dirOf(pts[i], pts[i + 1]); return { x: -d.y, y: d.x }; };
  const nrm = (i: number, side: 'in' | 'out'): Vec => {
    const first = i === 0, last = i === n - 1;
    if (pts[i].corner || (!isClosedLoop && (first || last))) {
      if (side === 'out' && !last) return segN(i);
      if (side === 'in' && !first) return segN(i - 1);
      return segN(first ? 0 : n - 2);
    }
    // Smooth point: average of the steps around it, so neighbouring quads share an edge.
    const a = first ? segN(n - 2) : segN(i - 1), b = last ? segN(0) : segN(Math.min(i, n - 2));
    const x = a.x + b.x, y = a.y + b.y, l = Math.hypot(x, y) || 1;
    return { x: x / l, y: y / l };
  };
  const quads: Vec[][] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const na = nrm(i, 'out'), nb = nrm(i + 1, 'in');
    const wa = w(a), wb = w(b);
    quads.push([
      { x: a.x + na.x * wa, y: a.y + na.y * wa },
      { x: b.x + nb.x * wb, y: b.y + nb.y * wb },
      { x: b.x - nb.x * wb, y: b.y - nb.y * wb },
      { x: a.x - na.x * wa, y: a.y - na.y * wa },
    ]);
  }
  // Every piece must wind the same way so overlaps add up instead of cancelling.
  const area = (q: Vec[]) => q.reduce((t, p, i) => { const r = q[(i + 1) % q.length]; return t + p.x * r.y - r.x * p.y; }, 0);
  let out = '';
  for (const q of quads) {
    const ordered = area(q) < 0 ? [...q].reverse() : q;
    out += `M${f2(ordered[0].x)} ${f2(ordered[0].y)}L${f2(ordered[1].x)} ${f2(ordered[1].y)}L${f2(ordered[2].x)} ${f2(ordered[2].y)}L${f2(ordered[3].x)} ${f2(ordered[3].y)}Z`;
  }
  // Round joins at corners, round ends on open lines (clockwise like the quads above).
  const circle = (p: PathSample) => {
    const r = w(p);
    if (r < 0.05) return '';
    return `M${f2(p.x + r)} ${f2(p.y)}A${f2(r)} ${f2(r)} 0 1 1 ${f2(p.x - r)} ${f2(p.y)}A${f2(r)} ${f2(r)} 0 1 1 ${f2(p.x + r)} ${f2(p.y)}Z`;
  };
  pts.forEach((p, i) => {
    const isEnd = i === 0 || i === n - 1;
    if (p.corner || (isEnd && (isClosedLoop || roundEnds))) out += circle(p);
  });
  return out;
}

/** Outline path data for a layer with a width profile, at time t. */
export function layerWidthOutline(node: SceneNode, t: number): string {
  const p = resolveProps(node, t);
  const shape = outlineShape(node, t);
  if (!shape) return '';
  return widthOutlineD(shape, node.widthProfile ?? [], p.strokeWidth / 2, p.draw, (node.strokeStyle?.cap ?? 'round') === 'round');
}

/** Light draw-on works when only Draw animates (not the outline itself or the width) on a path with points. */
export function canMaskDraw(node: SceneNode): boolean {
  return !!node.widthProfile?.length && !!node.tracks.draw?.length && !node.tracks.shape?.length && !node.tracks.strokeWidth?.length && !!node.geom.points?.length;
}

/** Does the outline change over time (so exports must redraw it per frame)? */
export function outlineAnimates(node: SceneNode): boolean {
  return !!(node.tracks.shape?.length || node.tracks.strokeWidth?.length || node.tracks.draw?.length);
}

/**
 * A layer with a width profile as a group: [the fill, the stroke as a filled outline]. The
 * group keeps the layer's id, transform and opacity. With `frames` (exports), an animated
 * outline carries one outline per frame in `geom.dFrames`.
 */
export function expandWidthStroke(node: SceneNode, t: number, frames?: { fps: number; duration: number }): SceneNode {
  if (!hasWidthProfile(node)) return node;
  const still = { x: 0, y: 0, rotation: 0, scale: 1, opacity: 1 };
  const drop = (keep: (p: string) => boolean) => Object.fromEntries(Object.entries(node.tracks).filter(([p]) => keep(p)));
  const geom = { ...node.geom };
  delete geom.transform;
  const fill: SceneNode = {
    id: `${node.id}-fill`, name: node.name, type: node.type, anchor: node.anchor, geom,
    base: { ...node.base, ...still, stroke: 'none' },
    tracks: drop((p) => ['fill', 'fillOpacity', 'shape'].includes(p)),
  };
  if (node.widthDraw === 'mask' && canMaskDraw(node)) {
    // Light draw-on: the whole stroke, revealed by a wide round line that draws on.
    const p = resolveProps(node, t);
    const shape = outlineShape(node, t);
    const full = shape ? widthOutlineD(shape, node.widthProfile ?? [], p.strokeWidth / 2, 1, (node.strokeStyle?.cap ?? 'round') === 'round') : '';
    const maxW = Math.max(1, ...(node.widthProfile ?? []).map((w) => w.w));
    const reveal: SceneNode = {
      id: `${node.id}-reveal`, name: node.name, type: 'path', anchor: node.anchor,
      geom: { points: node.geom.points, closed: node.geom.closed },
      base: { ...node.base, ...still, fill: 'none', fillOpacity: 1, stroke: '#fff', strokeWidth: p.strokeWidth * maxW + 2 },
      tracks: node.tracks.draw ? { draw: node.tracks.draw } : {},
      strokeStyle: { cap: 'round', join: 'round' },
    };
    const outline: SceneNode = {
      id: `${node.id}-width`, name: node.name, type: 'path', anchor: node.anchor,
      geom: { d: full || 'M0 0' },
      base: { ...node.base, ...still, fill: node.base.stroke, fillOpacity: 1, stroke: 'none', draw: 1 },
      tracks: node.tracks.stroke ? { fill: node.tracks.stroke } : {},
      mask: { id: reveal.id },
    };
    return {
      ...node,
      type: 'group',
      children: [fill, outline, reveal],
      tracks: drop((p2) => ['x', 'y', 'rotation', 'scale', 'opacity'].includes(p2)),
      widthProfile: undefined,
      strokeStyle: undefined,
      geom: node.geom.transform ? { transform: node.geom.transform } : {},
    };
  }
  let dFrames: string[] | undefined;
  if (frames && outlineAnimates(node)) {
    const count = Math.max(1, Math.round(frames.duration * frames.fps));
    dFrames = Array.from({ length: count + 1 }, (_, f) => layerWidthOutline(node, Math.min(frames.duration, f / frames.fps)));
  }
  const outline: SceneNode = {
    id: `${node.id}-width`, name: node.name, type: 'path', anchor: node.anchor,
    geom: { d: layerWidthOutline(node, t) || 'M0 0', ...(dFrames ? { dFrames } : {}) },
    base: { ...node.base, ...still, fill: node.base.stroke, fillOpacity: 1, stroke: 'none', draw: 1 },
    tracks: node.tracks.stroke ? { fill: node.tracks.stroke } : {},
  };
  return {
    ...node,
    type: 'group',
    children: [fill, outline],
    tracks: drop((p) => ['x', 'y', 'rotation', 'scale', 'opacity'].includes(p)),
    widthProfile: undefined,
    strokeStyle: undefined,
    geom: node.geom.transform ? { transform: node.geom.transform } : {},
  };
}

/** A pencil sample: a point and, from a pen, its pressure (0…1). */
export type PressurePoint = Vec & { p?: number };

/**
 * Turns the pen pressure along a drawn stroke into a width profile: light pressure is thin,
 * normal (0.5) is the line width, full pressure about twice as wide. Null when the stroke has
 * no pressure data or the width hardly changes.
 */
export function pressureProfile(pts: PressurePoint[], minW = 0.12, maxW = 1.9): WidthPoint[] | null {
  if (pts.length < 2 || pts.some((q) => typeof q.p !== 'number')) return null;
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const L = d[d.length - 1];
  if (L < 1) return null;
  // Average the pressure in a small window around evenly spaced places along the stroke.
  const N = 25;
  const win = L * 0.04;
  const samples: WidthPoint[] = [];
  for (let i = 0; i < N; i++) {
    const at = i / (N - 1);
    const c = at * L;
    let sum = 0, n = 0, best = 0, bestD = Infinity;
    for (let j = 0; j < pts.length; j++) {
      const dd = Math.abs(d[j] - c);
      if (dd <= win) { sum += pts[j].p!; n++; }
      if (dd < bestD) { bestD = dd; best = pts[j].p!; }
    }
    const p = Math.max(0, Math.min(1, n ? sum / n : best));
    samples.push({ at: Math.round(at * 1000) / 1000, w: Math.round((minW + (maxW - minW) * p) * 100) / 100 });
  }
  const ws = samples.map((s) => s.w);
  if (Math.max(...ws) - Math.min(...ws) < 0.08) return null;
  // Keep only the samples needed to follow the shape of the width (Douglas–Peucker on at/w).
  const keep = new Set([0, N - 1]);
  const dp = (a: number, b: number) => {
    let worst = -1, wd = 0.035;
    for (let i = a + 1; i < b; i++) {
      const u = (samples[i].at - samples[a].at) / (samples[b].at - samples[a].at);
      const dev = Math.abs(samples[i].w - (samples[a].w + u * (samples[b].w - samples[a].w)));
      if (dev > wd) { wd = dev; worst = i; }
    }
    if (worst >= 0) { keep.add(worst); dp(a, worst); dp(worst, b); }
  };
  dp(0, N - 1);
  return samples.filter((_, i) => keep.has(i));
}

/**
 * Width profile for a path continued with another stroke: each part keeps its own profile over
 * its share of the total length (a part without one is the normal width).
 */
export function joinProfiles(base: WidthPoint[] | undefined, baseLen: number, add: WidthPoint[] | null, addLen: number, atStart: boolean): WidthPoint[] | undefined {
  if (!base?.length && !add?.length) return undefined;
  const total = baseLen + addLen;
  if (total <= 0) return base;
  const flat: WidthPoint[] = [{ at: 0, w: 1 }, { at: 1, w: 1 }];
  const b = base?.length ? base : flat;
  const a = add?.length ? add : flat;
  const fb = baseLen / total;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const scaled = (prof: WidthPoint[], from: number, span: number, rev: boolean) =>
    [...prof].sort((m, n) => m.at - n.at).map((p) => ({ at: r3(from + (rev ? 1 - p.at : p.at) * span), w: p.w }));
  // The new stroke is drawn away from the end it continues; at the start that runs backwards.
  const parts = atStart ? [...scaled(a, 0, 1 - fb, true), ...scaled(b, 1 - fb, fb, false)] : [...scaled(b, 0, fb, false), ...scaled(a, fb, 1 - fb, false)];
  return parts.sort((m, n) => m.at - n.at);
}

/** Length of a path, for sharing a width profile out. */
export const shapeLength = (shape: ShapeValue): number => samplePath(shape, 4).length;
