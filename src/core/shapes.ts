// Creating new layers from the drawing tools.

import { newId } from './ids';
import { parsePathData, pointsBBox, polygonPoints, rectPoints, starPoints } from './pathPoints';
import type { PathPoint, SceneNode, ShapeLook, Vec } from './types';
import { defaultBase } from './types';

export type ShapeKind = 'rect' | 'ellipse' | 'polygon' | 'star' | 'line' | 'arrow' | 'logo';

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Star',
  line: 'Line',
  arrow: 'Arrow',
  logo: 'menagori logo',
};

export interface ShapeOptions {
  cornerRadius: number;
  sides: number;
  starPoints: number;
  /** 0.1 … 0.95, inner radius of a star relative to the outer one. */
  innerRatio: number;
  /** The project's style defaults (Project → Style defaults); missing: menagori's own. */
  lineWidth?: number;
  lineColor?: string;
  fillColor?: string;
  shapeLook?: ShapeLook;
}

export const SHAPE_FILL = '#f97316';
export const LINE_STROKE = '#1c1917';

export function centerOf(points: PathPoint[]): Vec {
  const b = pointsBBox(points);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

export function pathNode(name: string, points: PathPoint[], closed: boolean, style: Partial<SceneNode['base']>, arrow?: SceneNode['geom']['arrow']): SceneNode {
  return {
    id: newId(),
    name,
    type: 'path',
    base: defaultBase(style),
    anchor: centerOf(points),
    geom: { points, closed, ...(arrow ? { arrow } : {}) },
    tracks: {},
  };
}

/** Builds a shape from a dragged box (a = start corner, b = end corner) in artboard coordinates. */
export function makeShape(kind: ShapeKind, a: Vec, b: Vec, opts: ShapeOptions, name: string): SceneNode {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const w = Math.abs(b.x - a.x);
  const h = Math.abs(b.y - a.y);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const look = opts.shapeLook ?? 'fill';
  const ink = opts.lineColor ?? LINE_STROKE;
  const fill = {
    fill: look === 'outline' ? 'none' : opts.fillColor ?? SHAPE_FILL,
    stroke: look === 'fill' ? 'none' : ink,
    // Without an outline the width is kept for when it gets one (⇧X, a stroke colour).
    strokeWidth: opts.lineWidth ?? 2,
  };
  if (kind === 'logo') return menagoriLogo(x, y, w, h, name);
  switch (kind) {
    case 'rect':
      return pathNode(name, rectPoints(x, y, w, h, opts.cornerRadius), true, fill);
    case 'ellipse':
      return {
        id: newId(), name, type: 'ellipse', base: defaultBase(fill), anchor: { x: cx, y: cy },
        geom: { cx, cy, rx: w / 2, ry: h / 2 }, tracks: {},
      };
    case 'polygon':
      return pathNode(name, polygonPoints(cx, cy, w / 2, h / 2, opts.sides, opts.cornerRadius), true, fill);
    case 'star':
      return pathNode(name, starPoints(cx, cy, w / 2, h / 2, opts.starPoints, opts.innerRatio, opts.cornerRadius), true, fill);
    case 'line':
    case 'arrow':
      return pathNode(name, [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], false, { fill: 'none', stroke: ink, strokeWidth: opts.lineWidth ?? 4 }, kind === 'arrow' ? 'end' : undefined);
  }
}

/**
 * Makes a layer's outline editable as points, if it is not already.
 * Imported rectangles and simple paths convert; ellipses, text and paths with arcs do not (yet).
 * Mutates the node; returns false when it cannot be converted.
 */
export function ensureEditablePoints(node: SceneNode): boolean {
  if (node.geom.points) return true;
  // Animated Width / Height only work on rectangles and ellipses.
  if (node.tracks.width?.length || node.tracks.height?.length || node.base?.width != null || node.base?.height != null) return false;
  if (node.type === 'rect') {
    const g = node.geom;
    node.geom = { ...g, points: rectPoints(g.x ?? 0, g.y ?? 0, g.width ?? 0, g.height ?? 0, g.rx ?? 0), closed: true };
    delete node.geom.x; delete node.geom.y; delete node.geom.width; delete node.geom.height; delete node.geom.rx; delete node.geom.ry;
    node.type = 'path';
    return true;
  }
  if (node.type === 'ellipse') {
    // Four points with handles make a (near-perfect) ellipse.
    const g = node.geom;
    const cx = g.cx ?? 0, cy = g.cy ?? 0, rx = g.rx ?? 0, ry = g.ry ?? 0;
    const kx = rx * 0.5523, ky = ry * 0.5523;
    node.geom = {
      transform: g.transform,
      closed: true,
      points: [
        { x: cx + rx, y: cy, in: { x: cx + rx, y: cy - ky }, out: { x: cx + rx, y: cy + ky } },
        { x: cx, y: cy + ry, in: { x: cx + kx, y: cy + ry }, out: { x: cx - kx, y: cy + ry } },
        { x: cx - rx, y: cy, in: { x: cx - rx, y: cy + ky }, out: { x: cx - rx, y: cy - ky } },
        { x: cx, y: cy - ry, in: { x: cx - kx, y: cy - ry }, out: { x: cx + kx, y: cy - ry } },
      ],
    };
    if (!node.geom.transform) delete node.geom.transform;
    node.type = 'path';
    return true;
  }
  if (node.type === 'path' && node.geom.d) {
    const parsed = parsePathData(node.geom.d);
    if (!parsed) return false;
    node.geom = { ...node.geom, points: parsed.points, closed: parsed.closed };
    delete node.geom.d;
    return true;
  }
  return false;
}

export const TEXT_FONTS: { label: string; css: string }[] = [
  { label: 'Inter', css: 'Inter, system-ui, sans-serif' },
  { label: 'System', css: 'system-ui, -apple-system, sans-serif' },
  { label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  { label: 'Georgia', css: 'Georgia, serif' },
  { label: 'Courier', css: '"Courier New", monospace' },
];

/** Rough centre of a text layer, used as its rotation/scale pivot. */
export function textCenter(g: SceneNode['geom']): Vec {
  const size = g.fontSize ?? 16;
  const n = Array.from(g.text ?? '').length;
  const w = 0.56 * size * n + (g.letterSpacing ?? 0) * Math.max(0, n - 1);
  const x = g.x ?? 0;
  const left = g.textAnchor === 'middle' ? x - w / 2 : g.textAnchor === 'end' ? x - w : x;
  return { x: Math.round(left + w / 2), y: Math.round((g.y ?? 0) - size * 0.35) };
}

export function makeText(at: Vec, name: string, color = LINE_STROKE): SceneNode {
  const geom: SceneNode['geom'] = { text: 'Text', x: at.x, y: at.y, fontSize: 48, fontWeight: 600, fontFamily: TEXT_FONTS[0].css, textAnchor: 'start', letterSpacing: 0 };
  return { id: newId(), name, type: 'text', base: defaultBase({ fill: color }), anchor: textCenter(geom), geom, tracks: {} };
}

/** Width and height the menagori logo is drawn at (its natural proportions). */
export const LOGO_SIZE = { w: 120, h: 172 };

/**
 * The menagori logo fitted into a box, as a group of separate layers (two ears, the head outline,
 * two eyes) so each part can be coloured and animated on its own.
 */
export function menagoriLogo(x: number, y: number, w: number, h: number, name: string): SceneNode {
  const sx = w / LOGO_SIZE.w, sy = h / LOGO_SIZE.h;
  // The artwork is drawn in a box from (60, 26) to (180, 198).
  const pt = (px: number, py: number): PathPoint => ({ x: Math.round((x + (px - 60) * sx) * 100) / 100, y: Math.round((y + (py - 26) * sy) * 100) / 100 });
  const INK = '#1c1917', ORANGE = '#f97316';
  const part = (n: string, pts: [number, number][], style: Partial<SceneNode['base']>): SceneNode => {
    const node = pathNode(n, pts.map(([px, py]) => pt(px, py)), true, style);
    node.strokeStyle = { join: 'round' };
    return node;
  };
  const eye = (n: string, cx: number): SceneNode => {
    const c = pt(cx, 118);
    return { id: newId(), name: n, type: 'ellipse', base: defaultBase({ fill: INK }), anchor: { x: c.x, y: c.y }, geom: { cx: c.x, cy: c.y, rx: 6 * sx, ry: 6 * sy }, tracks: {} };
  };
  const children = [
    part('ear-left', [[60, 84], [74, 26], [108, 70]], { fill: ORANGE }),
    part('ear-right', [[132, 70], [166, 26], [180, 84]], { fill: ORANGE }),
    part('fox-head', [[60, 84], [120, 66], [180, 84], [168, 144], [120, 198], [72, 144]], { fill: '#ffffff', stroke: INK, strokeWidth: Math.max(1, Math.round(5 * Math.min(sx, sy) * 10) / 10) }),
    eye('eye-left', 98),
    eye('eye-right', 142),
  ];
  return { id: newId(), name, type: 'group', base: defaultBase(), anchor: { x: x + w / 2, y: y + h / 2 }, geom: {}, tracks: {}, children };
}
