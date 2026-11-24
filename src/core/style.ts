// Copy / Paste style: a layer's look (colours, widths, opacity, stroke style, width profile).

import { resolveProps } from './interpolate';
import { setPropValue } from './keyframes';
import type { PropName, SceneNode, StrokeStyle, WidthPoint } from './types';

export interface LayerStyle {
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
  return {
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
  if (style.strokeStyle) node.strokeStyle = structuredClone(style.strokeStyle);
  else delete node.strokeStyle;
  if (node.type === 'text') return;
  if (style.widthProfile?.length) node.widthProfile = structuredClone(style.widthProfile);
  else { delete node.widthProfile; delete node.widthDraw; }
}
