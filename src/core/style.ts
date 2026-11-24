// Copy / Paste style: a layer's look (colours, widths, opacity, stroke style, width profile).

import { resolveProps } from './interpolate';
import { setPropValue, shapeAt } from './keyframes';
import { formatGradient, mapGradient, parseGradient, uniformGradient } from './gradient';
import { ensureEditablePoints } from './shapes';
import { parseHex } from './color';
import type { BlendMode, LayerShadow, PropName, SceneNode, StrokeStyle, WidthPoint } from './types';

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
  /** Effects: blend mode, drop shadow, blur. */
  blend?: BlendMode;
  shadow?: LayerShadow;
  blur: number;
}

/** What a style paste carries (the Style tool's chips; ⌥⌘V uses the same choice). */
export type StylePart = 'fill' | 'stroke' | 'width' | 'opacity' | 'effects';
export const STYLE_PARTS: { id: StylePart; label: string; tip: string }[] = [
  { id: 'fill', label: 'Fill', tip: 'Fill colour, its opacity and gradient' },
  { id: 'stroke', label: 'Stroke', tip: 'Stroke colour, width and style (dashes, line ends, corners)' },
  { id: 'width', label: 'Width profile', tip: 'How the line\'s width changes along it (from the Width tool)' },
  { id: 'opacity', label: 'Opacity', tip: 'How see-through the whole layer is' },
  { id: 'effects', label: 'Effects', tip: 'Blend mode, drop shadow and blur' },
];
/** Carried unless chosen otherwise: everything but the effects. */
export const DEFAULT_STYLE_PARTS: StylePart[] = ['fill', 'stroke', 'width', 'opacity'];

/** The animatable part of a style, by part: pasted at the playhead, so animated ones get a key there. */
const PROPS: Record<StylePart, readonly PropName[]> = {
  fill: ['fill', 'fillOpacity'],
  stroke: ['stroke', 'strokeWidth'],
  width: [],
  opacity: ['opacity'],
  effects: ['blur'],
};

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
    fill: p.fill, fillOpacity: p.fillOpacity, stroke: p.stroke, strokeWidth: p.strokeWidth, opacity: p.opacity, blur: p.blur ?? 0,
    ...(n.strokeStyle ? { strokeStyle: structuredClone(n.strokeStyle) } : {}),
    ...(n.widthProfile?.length && n.type !== 'text' ? { widthProfile: structuredClone(n.widthProfile) } : {}),
    ...(n.blend ? { blend: n.blend } : {}),
    ...(n.shadow ? { shadow: structuredClone(n.shadow) } : {}),
  };
}

/**
 * Gives a layer (a group: every layer inside it) the chosen `parts` of a copied look at time t.
 * Colours, widths, opacity and blur are set at the playhead (a key where they are animated);
 * stroke style, width profile, blend and shadow are static and replaced. Text never gets a width
 * profile.
 */
export function applyStyle(node: SceneNode, style: LayerStyle, t: number, parts: readonly StylePart[] = DEFAULT_STYLE_PARTS): void {
  if (node.type === 'group') { for (const c of node.children ?? []) applyStyle(c, style, t, parts); return; }
  const on = new Set(parts);
  for (const part of on) {
    for (const prop of PROPS[part]) {
      const v = style[prop as keyof LayerStyle] as number | string | undefined;
      const now = resolveProps(node, t)[prop] ?? (prop === 'blur' ? 0 : undefined);
      if (v !== undefined && now !== v) setPropValue(node, prop, t, v);
    }
  }
  if (on.has('fill')) {
    // The gradient, fitted to this layer's box. None: removed (or a plain key, when it is animated).
    const box = node.type === 'text' ? null : outlineBox(node, t);
    const grad = style.fillGradient && box ? mapGradient(style.fillGradient, (q) => ({ x: box.x + q.x * box.w, y: box.y + q.y * box.h })) : '';
    if (node.tracks.fillGradient?.length) {
      const g = grad || formatSolid(node, style.fill, t);
      if (g) setPropValue(node, 'fillGradient', t, g);
    } else if (grad) node.base.fillGradient = grad;
    else delete node.base.fillGradient;
  }
  if (on.has('stroke')) {
    if (style.strokeStyle) node.strokeStyle = structuredClone(style.strokeStyle);
    else delete node.strokeStyle;
  }
  if (on.has('effects')) {
    if (style.blend) node.blend = style.blend; else delete node.blend;
    if (style.shadow) node.shadow = structuredClone(style.shadow); else delete node.shadow;
  }
  if (node.type === 'text' || !on.has('width')) return;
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
