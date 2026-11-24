// Copy / Paste style: a layer's look (colours, widths, opacity, stroke style, width profile).

import { resolveProps } from './interpolate';
import { setPropValue, shapeAt } from './keyframes';
import { formatGradient, mapGradient, parseGradient, uniformGradient } from './gradient';
import { ensureEditablePoints } from './shapes';
import { parseHex } from './color';
import type { PropName, SceneNode, StrokeStyle, WidthPoint } from './types';

export interface LayerStyle {
  /** Gradient fill, with its points as fractions of the source layer's box (so it fits any layer). */
  fillGradient?: string;
  fill: string;
  fillOpacity: number;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  strokeStyle?: StrokeStyle;
  widthProfile?: WidthPoint[];
}

/** The animatable part of a style: pasted at the playhead, so animated ones get a key there. */
const PROPS = ['fill', 'fillOpacity', 'stroke', 'strokeWidth', 'opacity'] as const satisfies readonly PropName[];

function firstLeaf(n: SceneNode): SceneNode | null {
  if (n.type !== 'group') return n;
  for (const c of n.children ?? []) { const l = firstLeaf(c); if (l) return l; }
  return null;
}

/** The look of a layer at time t (a group: its first drawn layer). Null for an empty group. */
export function styleOf(node: SceneNode, t: number): LayerStyle | null {
  const n = firstLeaf(node);
  if (!n) return null;
  const p = resolveProps(n, t);
  const box = outlineBox(n, t);
  const grad = p.fillGradient && box ? mapGradient(p.fillGradient, (q) => ({ x: (q.x - box.x) / box.w, y: (q.y - box.y) / box.h })) : undefined;
  return {
    ...(grad ? { fillGradient: grad } : {}),
    fill: p.fill, fillOpacity: p.fillOpacity, stroke: p.stroke, strokeWidth: p.strokeWidth, opacity: p.opacity,
    ...(n.strokeStyle ? { strokeStyle: structuredClone(n.strokeStyle) } : {}),
    ...(n.widthProfile?.length && n.type !== 'text' ? { widthProfile: structuredClone(n.widthProfile) } : {}),
  };
}

/**
 * Gives a layer (a group: every layer inside it) a copied look at time t. Colours, widths and
 * opacity are set at the playhead (a key where they are animated); stroke style and width
 * profile are static and replaced. Text never gets a width profile.
 */
export function applyStyle(node: SceneNode, style: LayerStyle, t: number): void {
  if (node.type === 'group') { for (const c of node.children ?? []) applyStyle(c, style, t); return; }
  for (const prop of PROPS) {
    if (resolveProps(node, t)[prop] !== style[prop]) setPropValue(node, prop, t, style[prop]);
  }
  // The gradient, fitted to this layer's box. None: removed (or a plain key, when it is animated).
  const box = node.type === 'text' ? null : outlineBox(node, t);
  const grad = style.fillGradient && box ? mapGradient(style.fillGradient, (q) => ({ x: box.x + q.x * box.w, y: box.y + q.y * box.h })) : '';
  if (node.tracks.fillGradient?.length) {
    const g = grad || formatSolid(node, style.fill, t);
    if (g) setPropValue(node, 'fillGradient', t, g);
  } else if (grad) node.base.fillGradient = grad;
  else delete node.base.fillGradient;
  if (style.strokeStyle) node.strokeStyle = structuredClone(style.strokeStyle);
  else delete node.strokeStyle;
  if (node.type === 'text') return;
  if (style.widthProfile?.length) node.widthProfile = structuredClone(style.widthProfile);
  else { delete node.widthProfile; delete node.widthDraw; }
}

/** The box around a layer's outline at time t (its own coordinates; Bézier handles left out). Null when it has no size. */
export function outlineBox(node: SceneNode, t: number): { x: number; y: number; w: number; h: number } | null {
  const copy = structuredClone(node);
  if (!ensureEditablePoints(copy)) return null;
  const pts = shapeAt(copy, t)?.points;
  if (!pts?.length) return null;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  return { x, y, w: w || 1, h: h || 1 };
}

/** A gradient that is the plain colour all over, shaped like the layer's own animated one at t. */
function formatSolid(node: SceneNode, color: string, t: number): string | null {
  const g = parseGradient(resolveProps(node, t).fillGradient);
  return g && parseHex(color) ? formatGradient(uniformGradient(g, color)) : null;
}
