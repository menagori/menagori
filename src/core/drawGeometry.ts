// A draw-list shape as outline + paint, for renderers that draw triangles (FoxPack's WebGL).
// Same rules as the SVG writer: the path data it would write, the paint attributes it would set.

import { parseHex } from './color';
import type { RGBA } from './color';
import type { DrawShape } from './drawList';
import { ellipsePath, parsePathD, rectPath } from './flatten';
import type { Cap, Join, SubPath } from './flatten';
import { drawnGeom } from './size';
import { DEFAULT_CAP, DEFAULT_JOIN } from './strokes';
import { pathD } from './svgExport';

export interface ShapePaint {
  /** Premultiplied-ready colours (0..1), or null for none. */
  fill: RGBA | null;
  fillOpacity: number;
  stroke: RGBA | null;
  strokeWidth: number;
  cap: Cap;
  join: Join;
  /** Dash pattern and offset (SVG stroke-dasharray / -dashoffset), or null. */
  dash: number[] | null;
  dashOffset: number;
  /** Draw-on: how much of the outline is stroked (1 = all). */
  draw: number;
}

/** The colour of a paint value (#rgb, #rrggbb, #rrggbbaa), or null for none / unknown. */
export function paintColor(v: string | undefined): RGBA | null {
  if (!v || v === 'none' || v === 'transparent') return null;
  const c = parseHex(v);
  return c ? [c[0] / 255, c[1] / 255, c[2] / 255, c[3]] : null;
}

export function shapeOutline(it: DrawShape): SubPath[] {
  const { node, props: p } = it;
  const g = drawnGeom(node, p);
  switch (node.type) {
    case 'rect': return rectPath(g.x ?? 0, g.y ?? 0, g.width ?? 0, g.height ?? 0, g.rx, g.ry);
    case 'ellipse': return ellipsePath(g.cx ?? 0, g.cy ?? 0, g.rx ?? 0, g.ry ?? 0);
    case 'path': return parsePathD(pathD(node, p.strokeWidth, it.t, g));
    default: return [];
  }
}

export function shapePaint(it: DrawShape): ShapePaint {
  const { node, props: p } = it;
  const st = node.strokeStyle;
  const draw = Math.min(1, Math.max(0, p.draw));
  const drawing = draw < 0.9999;
  return {
    fill: paintColor(p.fill),
    fillOpacity: Math.max(0, Math.min(1, p.fillOpacity ?? 1)),
    stroke: p.strokeWidth > 0 ? paintColor(p.stroke) : null,
    strokeWidth: p.strokeWidth,
    cap: (st?.cap ?? DEFAULT_CAP) as Cap,
    join: (st?.join ?? DEFAULT_JOIN) as Join,
    dash: !drawing && st?.dash?.length ? st.dash.map((v) => Math.max(0, v)) : null,
    dashOffset: !drawing ? p.dashOffset ?? 0 : 0,
    draw,
  };
}
