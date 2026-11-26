// Masks: a layer can be shown only inside (or only outside) another layer of the same group.
// The mask layer itself is not drawn; its shape (and opacity) decides what shows.
// SVG: <mask> in luminance mode. The mask layer is painted white (or black on white when
// inverted) by a colour filter that keeps its transparency, so any colours work as a mask.

import type { SceneNode } from './types';
import { needsAlign } from './strokes';

export interface MaskPlan {
  /** Layers used as a mask by a sibling: not drawn themselves. */
  sources: Set<string>;
  /** Masked layer id → its mask layer. */
  targets: Map<string, SceneNode>;
}

/** Which layers of one list (siblings) mask which. Hidden or missing masks do nothing. */
export function maskPlan(siblings: SceneNode[]): MaskPlan {
  const byId = new Map(siblings.map((n) => [n.id, n]));
  const plan: MaskPlan = { sources: new Set(), targets: new Map() };
  for (const n of siblings) {
    if (!n.mask || n.hidden) continue;
    const m = byId.get(n.mask.id);
    if (!m || m === n || m.hidden) continue;
    plan.targets.set(n.id, m);
    plan.sources.add(m.id);
  }
  // A layer that is itself a mask cannot also be masked (keeps things simple and predictable).
  for (const id of plan.sources) plan.targets.delete(id);
  return plan;
}

/** True if any list in the tree uses a mask. */
export function usesMasks(nodes: SceneNode[]): boolean {
  if (maskPlan(nodes).targets.size) return true;
  if (nodes.some((n) => !n.hidden && needsAlign(n))) return true; // inside / outside strokes use masks
  return nodes.some((n) => (n.children ? usesMasks(n.children) : false));
}

export const MASK_REGION = { x: -100000, y: -100000, w: 200000, h: 200000 };

/** Colour filters for mask content (white keeps, black cuts away), as SVG markup. */
export const MASK_FILTERS_SVG =
  '<filter id="kf-mask-white" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0"/></filter>' +
  '<filter id="kf-mask-black" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/></filter>';

/** Wraps already-rendered SVG markup of a masked layer (string serializers). */
export function maskedMarkup(id: string, invert: boolean, content: string, maskContent: string): string {
  const r = MASK_REGION;
  const bg = invert ? `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#fff"/>` : '';
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}">${bg}<g filter="url(#kf-mask-${invert ? 'black' : 'white'})">${maskContent}</g></mask><g mask="url(#${id})">${content}</g>`;
}

/** Serializes a list of sibling layers with their masks (used by the SVG exporters). */
export function listMarkup(nodes: SceneNode[], render: (n: SceneNode) => string, idPrefix = 'kfm-', decorate?: (n: SceneNode, markup: string) => string): string {
  const plan = maskPlan(nodes);
  const done = decorate ?? ((_n: SceneNode, m: string) => m);
  return nodes.map((n) => {
    if (plan.sources.has(n.id)) return '';
    const content = render(n);
    const m = plan.targets.get(n.id);
    if (!m || !content) return content ? done(n, content) : content;
    // `decorate` (layer names) goes round the mask and the masked group together.
    return done(n, maskedMarkup(`${idPrefix}${n.id}`, !!n.mask!.invert, content, done(m, render(m))));
  }).join('');
}
