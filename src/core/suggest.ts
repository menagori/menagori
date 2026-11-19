// Optimize, step 2: what makes the animated SVG big, and changes that need your say (they can
// change the look a little, or change how the layer is built). Each suggestion can be applied
// to a copy of the project, so its saving can be measured before you decide.

import { nodeReduction } from './keyReduce';
import { simplifyToLinesAndArcs } from './lineArcFit';
import { rectPoints } from './pathPoints';
import { resolveProps } from './interpolate';
import { curvedSegments } from './motion';
import { animatedSvg } from './svgExport';
import { findNode, onlyLayers, walk } from './tree';
import type { Keyframe, Project, SceneNode, ShapeValue } from './types';
import { canMaskDraw, hasWidthProfile, outlineAnimates } from './widthStroke';

export type SuggestionKind = 'maskDraw' | 'rectMorph' | 'simplify' | 'alignSize' | 'fewerKeys' | 'motionFrames';

export interface Suggestion {
  /** Stable for a layer and kind (used to remember "ignore"). */
  id: string;
  kind: SuggestionKind;
  nodeId: string;
  layer: string;
  title: string;
  detail: string;
  /** Button text, when there is a one-click fix. */
  fixLabel?: string;
  /** Applies the fix to the project (mutates it). */
  fix?: (p: Project) => void;
}

const EPS = 1e-6;

// ---------- Sizes ----------

/** Bytes of the animated SVG. */
export const svgBytes = (p: Project) => new TextEncoder().encode(animatedSvg(p)).length;

/** What a layer adds to the animated SVG, in bytes (the layer exported alone, minus an empty file). */
export function layerBytes(p: Project, id: string, empty = svgBytes({ ...p, nodes: [] })): number {
  return Math.max(0, svgBytes(onlyLayers(p, [id])) - empty);
}

/** Layers worth measuring: drawn layers (not groups), not hidden. */
export function measurableLayers(p: Project): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const visit = (list: SceneNode[], hidden: boolean) => list.forEach((n) => {
    const h = hidden || !!n.hidden;
    if (n.children) visit(n.children, h);
    else if (!h) out.push({ id: n.id, name: n.name });
  });
  visit(p.nodes, false);
  return out;
}

// ---------- Rectangle morphs → Width / Height ----------

interface Box { x: number; y: number; w: number; h: number; r: number }

/** The axis-aligned rectangle a shape keyframe is (4 corners, no curves, one corner radius), or null. */
function rectOf(s: ShapeValue): Box | null {
  if (!s.closed || s.points.length !== 4) return null;
  if (s.points.some((q) => q.in || q.out)) return null;
  const r = s.points[0].radius ?? 0;
  if (s.points.some((q) => Math.abs((q.radius ?? 0) - r) > EPS)) return null;
  const xs = [...new Set(s.points.map((q) => Math.round(q.x * 1000) / 1000))], ys = [...new Set(s.points.map((q) => Math.round(q.y * 1000) / 1000))];
  if (xs.length > 2 || ys.length > 2) return null;
  // Each corner must be a corner of the box (and all four used).
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const corners = new Set(s.points.map((q) => `${Math.abs(q.x - x0) < 1e-3 ? 0 : 1}${Math.abs(q.y - y0) < 1e-3 ? 0 : 1}`));
  if (corners.size !== 4) return null;
  // Neighbouring points share an x or a y (not a crossed "bow tie").
  for (let i = 0; i < 4; i++) {
    const a = s.points[i], b = s.points[(i + 1) % 4];
    if (Math.abs(a.x - b.x) > 1e-3 && Math.abs(a.y - b.y) > 1e-3) return null;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, r };
}

/** Fits pos_i = pivot − f·size_i. Null if it doesn't fit (the box moves as well as resizes). */
function fitPivot(pos: number[], size: number[]): { pivot: number; f: number } | null {
  const n = pos.length;
  const sMean = size.reduce((a, b) => a + b, 0) / n, pMean = pos.reduce((a, b) => a + b, 0) / n;
  const varS = size.reduce((a, s) => a + (s - sMean) ** 2, 0);
  if (varS < 1e-9) return pos.every((p) => Math.abs(p - pos[0]) < 0.05) ? { pivot: NaN, f: NaN } : null;
  const cov = size.reduce((a, s, i) => a + (s - sMean) * (pos[i] - pMean), 0);
  const slope = cov / varS;
  const pivot = pMean - slope * sMean;
  if (pos.some((p, i) => Math.abs(pivot + slope * size[i] - p) > 0.05)) return null;
  return { pivot, f: -slope };
}

/** A morph that only resizes a rectangle: how to write it as Width / Height (or null). */
export function rectMorphPlan(node: SceneNode): { boxes: Box[]; pivot: { x: number; y: number } } | null {
  const keys = node.tracks.shape;
  if (node.type !== 'path' || !keys || keys.length < 2 || node.tracks.width || node.tracks.height || node.widthProfile?.length) return null;
  const boxes = keys.map((k) => rectOf(k.value as ShapeValue));
  if (boxes.some((b) => !b)) return null;
  const B = boxes as Box[];
  if (B.some((b) => Math.abs(b.r - B[0].r) > EPS) || B[0].w < 0.5 || B[0].h < 0.5) return null;
  const fx = fitPivot(B.map((b) => b.x), B.map((b) => b.w)), fy = fitPivot(B.map((b) => b.y), B.map((b) => b.h));
  if (!fx || !fy) return null;
  const a = node.anchor;
  const pivot = { x: Number.isNaN(fx.pivot) ? a.x : fx.pivot, y: Number.isNaN(fy.pivot) ? a.y : fy.pivot };
  const moved = Math.abs(pivot.x - a.x) > 0.01 || Math.abs(pivot.y - a.y) > 0.01;
  // Moving the pivot is only free when nothing turns or scales around it.
  if (moved && (node.base.rotation !== 0 || node.base.scale !== 1 || node.tracks.rotation?.length || node.tracks.scale?.length)) return null;
  return { boxes: B, pivot };
}

function applyRectMorph(node: SceneNode) {
  const plan = rectMorphPlan(node);
  if (!plan) return;
  const keys = node.tracks.shape!;
  const b0 = plan.boxes[0];
  node.anchor = { x: Math.round(plan.pivot.x * 1000) / 1000, y: Math.round(plan.pivot.y * 1000) / 1000 };
  node.geom.points = rectPoints(b0.x, b0.y, b0.w, b0.h, b0.r);
  node.geom.closed = true;
  const mk = (k: Keyframe, v: number): Keyframe => ({ id: `${k.id}w${Math.random().toString(36).slice(2, 6)}`, time: k.time, value: Math.round(v * 1000) / 1000, easing: k.easing, ...(k.bezier ? { bezier: k.bezier } : {}) });
  const varies = (vals: number[]) => vals.some((v) => Math.abs(v - vals[0]) > EPS);
  const ws = plan.boxes.map((b) => b.w), hs = plan.boxes.map((b) => b.h);
  if (varies(ws)) node.tracks.width = keys.map((k, i) => mk(k, ws[i]));
  if (varies(hs)) node.tracks.height = keys.map((k, i) => mk(k, hs[i]));
  delete node.tracks.shape;
  // Effects that pointed at the shape keys now point at the size keys.
  if (node.effects) node.effects = node.effects.map((e) => ({ ...e, keys: e.keys.flatMap((r) => {
    if (r.prop !== 'shape') return [r];
    const i = keys.findIndex((k) => k.id === r.keyId);
    return [...(node.tracks.width ? [{ prop: 'width' as const, keyId: node.tracks.width[i].id }] : []), ...(node.tracks.height ? [{ prop: 'height' as const, keyId: node.tracks.height[i].id }] : [])];
  }) })).filter((e) => e.keys.length);
}

// ---------- Width / Height keyed at different times ----------

function alignSizeKeys(node: SceneNode) {
  const W = node.tracks.width, H = node.tracks.height;
  if (!W?.length || !H?.length) return;
  const times = [...new Set([...W, ...H].map((k) => Math.round(k.time * 1e6) / 1e6))].sort((a, b) => a - b);
  const easingAt = (keys: Keyframe[], t: number) => {
    // The easing of the stretch this moment falls in (or of the key itself).
    let k = keys[0];
    for (const q of keys) if (q.time <= t + EPS) k = q;
    return k;
  };
  const build = (keys: Keyframe[], other: Keyframe[], prop: 'width' | 'height'): Keyframe[] => times.map((t) => {
    const own = keys.find((k) => Math.abs(k.time - t) < EPS);
    const lead = own ?? other.find((k) => Math.abs(k.time - t) < EPS) ?? easingAt(keys, t);
    return { id: own?.id ?? `k${Math.random().toString(36).slice(2, 10)}`, time: t, value: own ? own.value : Math.round((resolveProps(node, t)[prop] as number) * 1000) / 1000, easing: lead.easing, ...(lead.bezier ? { bezier: lead.bezier } : {}) };
  });
  const w2 = build(W, H, 'width'), h2 = build(H, W, 'height');
  // One timing for both: height follows width's easing.
  h2.forEach((k, i) => { k.easing = w2[i].easing; if (w2[i].bezier) k.bezier = w2[i].bezier; else delete k.bezier; });
  node.tracks.width = w2;
  node.tracks.height = h2;
}

const sizeTimingDiffers = (n: SceneNode) => {
  const W = n.tracks.width, H = n.tracks.height;
  if (n.type !== 'path' || !W?.length || !H?.length) return false;
  return W.length !== H.length || W.some((k, i) => Math.abs(k.time - H[i].time) > EPS || k.easing !== H[i].easing);
};

// ---------- The list ----------

/** Tolerance for "Simplify" suggestions, in layer units. */
const SIMPLIFY_TOL = 1;

/** Suggestions for the project, most useful kinds first. Cheap to compute (no exports). */
export function listSuggestions(project: Project): Suggestion[] {
  const out: Suggestion[] = [];
  const at = (id: string) => (p: Project) => findNode(p.nodes, id);
  walk(project.nodes, (n) => {
    if (n.hidden) return;
    if (hasWidthProfile(n) && outlineAnimates(n) && n.widthDraw !== 'mask') {
      if (canMaskDraw(n)) {
        out.push({
          id: `${n.id}:maskDraw`, kind: 'maskDraw', nodeId: n.id, layer: n.name,
          title: 'Variable-width stroke drawn on frame by frame',
          detail: 'Reveal the finished stroke through a moving mask instead: a fraction of the size. The tip of the stroke is round while it draws.',
          fixLabel: 'Use light draw-on',
          fix: (p) => { const m = at(n.id)(p); if (m) m.widthDraw = 'mask'; },
        });
      } else {
        out.push({
          id: `${n.id}:widthFrames`, kind: 'maskDraw', nodeId: n.id, layer: n.name,
          title: 'Variable-width stroke written frame by frame',
          detail: 'Its outline or width animates, so every frame is a new outline. A constant width, or Outline stroke (then animate the filled shape), is much smaller.',
        });
      }
    }
    if (rectMorphPlan(n)) {
      out.push({
        id: `${n.id}:rectMorph`, kind: 'rectMorph', nodeId: n.id, layer: n.name,
        title: 'Rectangle morph that only resizes',
        detail: 'The same animation as Width / Height keyframes: much less data, and corners stay round.' + (rectMorphPlan(n)!.pivot.x !== n.anchor.x || rectMorphPlan(n)!.pivot.y !== n.anchor.y ? ' Its pivot moves to where the rectangle grows from.' : ''),
        fixLabel: 'Use Width / Height',
        fix: (p) => { const m = at(n.id)(p); if (m) applyRectMorph(m); },
      });
    }
    if (n.type === 'path' && n.geom.points && n.geom.points.length > 24 && !n.tracks.shape?.length && !n.widthProfile?.length) {
      const sh = { points: n.geom.points, closed: !!n.geom.closed };
      const res = simplifyToLinesAndArcs(sh, SIMPLIFY_TOL);
      if (res && res.points.length <= n.geom.points.length * 0.6) {
        out.push({
          id: `${n.id}:simplify`, kind: 'simplify', nodeId: n.id, layer: n.name,
          title: `${n.geom.points.length} points`,
          detail: `Simplify to lines & arcs: ${res.points.length} points, within 1 px of the current outline.`,
          fixLabel: 'Simplify',
          fix: (p) => { const m = at(n.id)(p); if (m) m.geom.points = res.points; },
        });
      }
    }
    if (sizeTimingDiffers(n)) {
      out.push({
        id: `${n.id}:alignSize`, kind: 'alignSize', nodeId: n.id, layer: n.name,
        title: 'Width and Height keyed at different times',
        detail: 'So its outline is written frame by frame. Keying both at the same moments (with the same easing) writes it as one small animation; the timing changes slightly.',
        fixLabel: 'Line up keyframes',
        fix: (p) => { const m = at(n.id)(p); if (m) alignSizeKeys(m); },
      });
    }
    const fewer = nodeReduction(n, project.fps);
    if (fewer.length) {
      const before = fewer.reduce((s, t) => s + n.tracks[t.prop]!.length, 0), after = fewer.reduce((s, t) => s + t.keys.length, 0);
      out.push({
        id: `${n.id}:fewerKeys`, kind: 'fewerKeys', nodeId: n.id, layer: n.name,
        title: `${before} keyframes, almost one per frame`,
        detail: `${after} keyframes with curves between them move the same (within a fifth of a pixel), and are much easier to edit.`,
        fixLabel: 'Use fewer keyframes',
        fix: (p) => { const m = at(n.id)(p); if (m) for (const t of fewer) m.tracks[t.prop] = structuredClone(t.keys); },
      });
    }
    if (curvedSegments(n).length || (n.autoOrient && (n.tracks.x?.length || n.tracks.y?.length))) {
      out.push({
        id: `${n.id}:motionFrames`, kind: 'motionFrames', nodeId: n.id, layer: n.name,
        title: n.autoOrient ? 'Turns along its motion path' : 'Curved motion path',
        detail: 'Written frame by frame (CSS has no curves for moves). Fewer curved stretches, or straight ones, make it smaller.',
      });
    }
  });
  return out;
}

/** Bytes a suggestion saves (its layer exported before and after the fix). */
export function suggestionSaving(project: Project, s: Suggestion): number | null {
  if (!s.fix) return null;
  const copy: Project = structuredClone(project);
  s.fix(copy);
  const empty = svgBytes({ ...project, nodes: [] });
  return layerBytes(project, s.nodeId, empty) - layerBytes(copy, s.nodeId, empty);
}
