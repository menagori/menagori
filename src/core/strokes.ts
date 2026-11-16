// Stroke styles: dashes, line ends, corners, and strokes inside or outside a closed shape.
// SVG only draws strokes centred on the outline, so an inside / outside stroke is drawn as:
// the fill, then a stroke twice as wide that is masked to the inside (or the outside) of the
// shape. That is written as a small group using the same masks as everything else, so the
// editor and every export draw it identically.

import type { BaseProps, Keyframe, SceneNode, StrokeStyle } from './types';

export const DEFAULT_CAP = 'round';
export const DEFAULT_JOIN = 'round';

/** Dash presets, sized to the stroke width. */
export function dashPreset(kind: 'solid' | 'dashed' | 'dotted' | 'dashdot', width: number): Pick<StrokeStyle, 'dash' | 'cap'> {
  const w = Math.max(1, width);
  const r = (v: number) => Math.round(v * 100) / 100;
  switch (kind) {
    case 'solid': return { dash: undefined };
    case 'dashed': return { dash: [r(w * 3), r(w * 2)] };
    case 'dotted': return { dash: [0.01, r(w * 2)], cap: 'round' };
    case 'dashdot': return { dash: [r(w * 4), r(w * 2), 0.01, r(w * 2)], cap: 'round' };
  }
}

export function dashKind(dash: number[] | undefined, width: number): 'solid' | 'dashed' | 'dotted' | 'dashdot' | 'custom' {
  if (!dash?.length) return 'solid';
  for (const k of ['dashed', 'dotted', 'dashdot'] as const) {
    const d = dashPreset(k, width).dash!;
    if (d.length === dash.length && d.every((v, i) => Math.abs(v - dash[i]) < 0.02)) return k;
  }
  return 'custom';
}

/**
 * Stroke attributes for a shape (SVG attribute names → values). A "draw" animation uses the
 * dash pattern itself, so while it is drawing, the dash style waits.
 */
export function strokeStyleAttrs(style: StrokeStyle | undefined, p: Pick<BaseProps, 'draw' | 'dashOffset'>, drawAnimated = false): Record<string, string> {
  const out: Record<string, string> = {
    'stroke-linecap': style?.cap ?? DEFAULT_CAP,
    'stroke-linejoin': style?.join ?? DEFAULT_JOIN,
  };
  const drawing = drawAnimated || Math.min(1, Math.max(0, p.draw)) < 0.9999;
  if (!drawing && style?.dash?.length) {
    out['stroke-dasharray'] = style.dash.map((v) => String(Math.max(0, v))).join(' ');
    if (Math.abs(p.dashOffset ?? 0) > 1e-9) out['stroke-dashoffset'] = String(p.dashOffset);
  }
  return out;
}

const STROKE_PROPS = ['stroke', 'strokeWidth', 'draw', 'dashOffset'] as const;

/** True when the layer needs the inside / outside stroke treatment. */
export function needsAlign(node: SceneNode): boolean {
  if (node.widthProfile?.length) return false; // variable-width strokes are always centred
  const a = node.strokeStyle?.align;
  if (!a || a === 'center') return false;
  if (node.type !== 'path' && node.type !== 'rect' && node.type !== 'ellipse') return false;
  if (node.type === 'path' && !node.geom.closed && !node.tracks.shape?.some((k) => (k.value as { closed: boolean }).closed)) return false;
  return node.base.stroke !== 'none' || !!node.tracks.stroke?.length;
}

/**
 * Inside / outside strokes as a group: [fill copy, stroke copy (doubled width, masked), mask shape].
 * The group keeps the layer's id, transform and opacity; the parts are plain, unmoved copies.
 */
export function expandStrokeAlign(node: SceneNode): SceneNode {
  if (!needsAlign(node)) return node;
  const inside = node.strokeStyle!.align === 'inside';
  const still = { x: 0, y: 0, rotation: 0, scale: 1, opacity: 1 };
  const keep = (n: SceneNode, drop: string[]) => {
    const tracks = { ...n.tracks };
    for (const p of ['x', 'y', 'rotation', 'scale', 'opacity', ...drop]) delete (tracks as Record<string, unknown>)[p];
    return tracks;
  };
  const geom = { ...node.geom };
  delete geom.transform;
  const base = { ...node.base, ...still };
  const fill: SceneNode = {
    id: `${node.id}-fill`, name: node.name, type: node.type, anchor: node.anchor, geom,
    base: { ...base, stroke: 'none' }, tracks: keep(node, [...STROKE_PROPS]),
  };
  const doubled = (keys?: Keyframe[]) => keys?.map((k) => ({ ...k, value: (k.value as number) * 2 }));
  const strokeTracks = keep(node, ['fill', 'fillOpacity']);
  if (strokeTracks.strokeWidth) strokeTracks.strokeWidth = doubled(strokeTracks.strokeWidth);
  const stroke: SceneNode = {
    id: `${node.id}-stroke`, name: node.name, type: node.type, anchor: node.anchor, geom,
    base: { ...base, fill: 'none', strokeWidth: node.base.strokeWidth * 2 },
    tracks: strokeTracks,
    strokeStyle: { ...node.strokeStyle, align: 'center' },
    mask: { id: `${node.id}-clip`, ...(inside ? {} : { invert: true }) },
  };
  const clip: SceneNode = {
    id: `${node.id}-clip`, name: node.name, type: node.type, anchor: node.anchor, geom,
    base: { ...base, fill: '#000', fillOpacity: 1, stroke: 'none', draw: 1 },
    tracks: { ...(node.tracks.shape ? { shape: node.tracks.shape } : {}), ...(node.tracks.width ? { width: node.tracks.width } : {}), ...(node.tracks.height ? { height: node.tracks.height } : {}) },
  };
  return {
    ...node,
    type: 'group',
    children: [fill, stroke, clip],
    tracks: Object.fromEntries(Object.entries(node.tracks).filter(([p]) => ['x', 'y', 'rotation', 'scale', 'opacity'].includes(p))),
    strokeStyle: undefined,
    geom: node.geom.transform ? { transform: node.geom.transform } : {},
  };
}
