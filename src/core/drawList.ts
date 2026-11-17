// The scene at one moment, as a list of things to draw: what Keyfox's renderers have in common.
// Every animation feature (keyframes, morphs, motion paths, smears, masks, variable-width and
// inside / outside strokes, seams) is already worked out here; a renderer only has to draw
// layers (a transform and an opacity around their contents), shapes, text, faded echo copies
// and masks. Keyfox writes it as SVG; FoxPack will draw it with WebGL.

import { resolveProps } from './interpolate';
import { closeSeams } from './joints';
import { maskPlan } from './masks';
import { parseTransformList } from './importAnim';
import { ECHO_FADE, echoCount, echoGap, trailNodesAt, trailSource } from './smear';
import { expandStrokeAlign } from './strokes';
import { expandWidthStroke, hasWidthProfile } from './widthStroke';
import type { BaseProps, Project, SceneNode, Vec } from './types';

/** A layer: its own transform and opacity around what it draws. */
export interface DrawLayer {
  kind: 'layer';
  id: string;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  anchor: Vec;
  /** Static transform kept from an imported SVG, applied inside the animated one. */
  geomTransform?: string;
  opacity: number;
  body: DrawItem[];
}
/** A filled / stroked outline (path, rectangle or ellipse) with its values at this moment. */
export interface DrawShape { kind: 'shape'; node: SceneNode; props: BaseProps; t: number }
export interface DrawText { kind: 'text'; node: SceneNode; props: BaseProps }
/** Echoes: an earlier moment of a layer, faded. */
export interface DrawFade { kind: 'fade'; opacity: number; body: DrawItem[] }
/** Content shown only inside (or, inverted, outside) the mask's content. */
export interface DrawMasked { kind: 'masked'; id: string; invert: boolean; body: DrawItem[]; mask: DrawItem[] }

/** Colours inside mixed towards a colour (fog: far things fade into the sky). amount 0..1. */
export interface DrawTint { kind: 'tint'; color: string; amount: number; body: DrawItem[] }
/** Contents blurred (depth of field). radius in the list's units. */
export interface DrawBlur { kind: 'blur'; radius: number; body: DrawItem[] }

export type DrawItem = DrawLayer | DrawShape | DrawText | DrawFade | DrawMasked | DrawTint | DrawBlur;

export interface DrawList {
  width: number;
  height: number;
  background: string;
  items: DrawItem[];
}

/** Everything drawn at time t, in drawing order (back to front). */
export function drawList(project: Project, t: number): DrawList {
  const nodes = trailNodesAt(project.seams ? closeSeams(project.nodes) : project.nodes, t, project.fps);
  return { width: project.width, height: project.height, background: project.background, items: listItems(nodes, (n) => nodeItems(n, t, project.fps)) };
}

/** Sibling layers with their masks (a mask layer itself is not drawn). */
export function listItems(nodes: SceneNode[], render: (n: SceneNode) => DrawItem[], idPrefix = 'kfm-'): DrawItem[] {
  const plan = maskPlan(nodes);
  const out: DrawItem[] = [];
  for (const n of nodes) {
    if (plan.sources.has(n.id)) continue;
    const body = render(n);
    const m = plan.targets.get(n.id);
    if (!m || !body.length) { out.push(...body); continue; }
    out.push({ kind: 'masked', id: `${idPrefix}${n.id}`, invert: !!n.mask!.invert, body, mask: render(m) });
  }
  return out;
}

/** A layer with its echoes behind it. */
function nodeItems(nd: SceneNode, t: number, fps: number): DrawItem[] {
  const count = nd.hidden ? 0 : echoCount(nd);
  const own = layerItem(nd, t, fps);
  if (!count) return own ? [own] : [];
  const src = trailSource.get(nd) ?? nd;
  const out: DrawItem[] = [];
  for (let k = count; k >= 1; k--) {
    const g = layerItem(src, Math.max(0, t - (k * echoGap(nd)) / fps), fps);
    if (g) out.push({ kind: 'fade', opacity: ECHO_FADE ** k, body: [g] });
  }
  if (own) out.push(own);
  return out;
}

function layerItem(original: SceneNode, t: number, fps: number): DrawLayer | null {
  if (original.hidden) return null;
  // Variable-width strokes become filled outlines; inside / outside strokes a small masked group.
  const node = hasWidthProfile(original) ? expandWidthStroke(original, t) : expandStrokeAlign(original);
  const p = resolveProps(node, t);
  let body: DrawItem[];
  if (node.type === 'group') body = listItems(node.children ?? [], (c) => nodeItems(c, t, fps));
  else if (node.type === 'text') body = [{ kind: 'text', node, props: p }];
  else body = [{ kind: 'shape', node, props: p, t }];
  return {
    kind: 'layer', id: node.id, x: p.x, y: p.y, rotation: p.rotation, scale: p.scale, anchor: node.anchor,
    ...(node.geom.transform ? { geomTransform: node.geom.transform } : {}),
    opacity: p.opacity, body,
  };
}

// ---------- Matrices (for renderers that need them, like WebGL) ----------

/** 2D affine matrix [a, b, c, d, e, f], as in SVG's matrix(). */
export type Mat2D = [number, number, number, number, number, number];
export const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];
export const mulMat = (m: Mat2D, k: Mat2D): Mat2D => [m[0] * k[0] + m[2] * k[1], m[1] * k[0] + m[3] * k[1], m[0] * k[2] + m[2] * k[3], m[1] * k[2] + m[3] * k[3], m[0] * k[4] + m[2] * k[5] + m[4], m[1] * k[4] + m[3] * k[5] + m[5]];

/** A transform attribute (translate, scale, rotate, matrix, skewX/Y) as a matrix. */
export function transformAttrMatrix(s: string): Mat2D {
  let m: Mat2D = IDENTITY;
  for (const f of parseTransformList(s) ?? []) {
    const a = f.args.map(parseFloat), nm = f.name.toLowerCase();
    let k: Mat2D = IDENTITY;
    if (nm === 'translate') k = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (nm === 'scale') k = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (nm === 'rotate') { const r = (a[0] * Math.PI) / 180, c = Math.cos(r), si = Math.sin(r), cx = a[1] || 0, cy = a[2] || 0; k = [c, si, -si, c, cx - c * cx + si * cy, cy - si * cx - c * cy]; }
    else if (nm === 'skewx') k = [1, 0, Math.tan((a[0] * Math.PI) / 180), 1, 0, 0];
    else if (nm === 'skewy') k = [1, Math.tan((a[0] * Math.PI) / 180), 0, 1, 0, 0];
    else if (nm === 'matrix' && a.length === 6) k = a as Mat2D;
    m = mulMat(m, k);
  }
  return m;
}

/** A layer's transform as a matrix (its contents' coordinates → its parent's). */
export function layerMatrix(l: DrawLayer): Mat2D {
  const r = (l.rotation * Math.PI) / 180, c = Math.cos(r) * l.scale, s = Math.sin(r) * l.scale, a = l.anchor;
  const m: Mat2D = [c, s, -s, c, l.x + a.x - (c * a.x - s * a.y), l.y + a.y - (s * a.x + c * a.y)];
  return l.geomTransform ? mulMat(m, transformAttrMatrix(l.geomTransform)) : m;
}
