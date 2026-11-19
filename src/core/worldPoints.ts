// Where the things a layer draws are on the artboard, read from the draw list (exactly what is
// seen). Used for physics bodies (their hull) and rig bones (where a hand or foot ends).

import { drawList, layerMatrix, mulMat, IDENTITY } from './drawList';
import type { DrawItem, DrawLayer, Mat2D } from './drawList';
import { shapeOutline } from './drawGeometry';
import { flatten } from './flatten';
import type { Project, Vec } from './types';

export const applyMat = (m: Mat2D, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** Every layer in a draw list with its matrix to the artboard (its own transform included). */
export function layerMatrices(items: DrawItem[], m: Mat2D = IDENTITY, out = new Map<string, { item: DrawLayer; world: Mat2D; around: Mat2D }>()) {
  for (const it of items) {
    if (it.kind === 'layer') {
      const world = mulMat(m, layerMatrix(it));
      out.set(it.id, { item: it, world, around: m });
      layerMatrices(it.body, world, out);
    } else if (it.kind === 'masked') layerMatrices(it.body, m, out);
  }
  return out;
}

/**
 * Points of everything inside a draw list layer, on the artboard. `stroke`: strokes widen the
 * outline (eight points round each point, half the stroke width away); otherwise the centre line.
 * `skip`: layers whose contents are left out (child bones, for a bone's own shapes).
 */
export function contentPoints(items: DrawItem[], m: Mat2D, o: { stroke?: boolean; skip?: Set<string> } = {}): Vec[] {
  const pts: Vec[] = [];
  const collect = (list: DrawItem[], mm: Mat2D) => {
    for (const it of list) {
      if (it.kind === 'layer') { if (!o.skip?.has(it.id)) collect(it.body, mulMat(mm, layerMatrix(it))); }
      else if (it.kind === 'masked') collect(it.body, mm);
      else if (it.kind === 'shape') {
        const p = it.props;
        const filled = p.fill !== 'none' && (p.fillOpacity ?? 1) > 0;
        const stroked = p.stroke !== 'none' && p.strokeWidth > 0;
        if (!filled && !stroked) continue;
        const scale = Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2])) || 1;
        const r = o.stroke && stroked ? (p.strokeWidth * scale) / 2 : 0;
        for (const pl of flatten(shapeOutline(it), 0.5 / scale)) {
          for (const q of pl.points) {
            const w = applyMat(mm, q);
            if (r > 0) for (let k = 0; k < 8; k++) pts.push({ x: w.x + r * Math.cos((k * Math.PI) / 4), y: w.y + r * Math.sin((k * Math.PI) / 4) });
            else pts.push(w);
          }
        }
      } else if (it.kind === 'text') {
        // Text: its box, roughly (the browser measures letters; core can't).
        const g = it.node.geom, fs = g.fontSize ?? 16, len = Array.from(g.text ?? '').length;
        const w = fs * 0.56 * len, x0 = g.textAnchor === 'middle' ? (g.x ?? 0) - w / 2 : g.textAnchor === 'end' ? (g.x ?? 0) - w : g.x ?? 0;
        const y0 = (g.y ?? 0) - fs * 0.8;
        for (const q of [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + fs }, { x: x0, y: y0 + fs }]) pts.push(applyMat(mm, q));
      }
    }
  };
  collect(items, m);
  return pts;
}

/** The draw list layer for `id` at time t, with its matrices, or null. */
export function layerAt(project: Project, id: string, t: number) {
  return layerMatrices(drawList(project, t).items).get(id) ?? null;
}

export interface WorldOutline {
  points: Vec[];
  /** A closed, filled outline (has an inside). */
  closed: boolean;
  /** Half the stroke width on the artboard (lines are this thick each side). */
  half: number;
}

/** The outlines of everything inside a draw list layer, on the artboard (flattened). */
export function contentOutlines(items: DrawItem[], m: Mat2D): WorldOutline[] {
  const out: WorldOutline[] = [];
  const collect = (list: DrawItem[], mm: Mat2D) => {
    for (const it of list) {
      if (it.kind === 'layer') collect(it.body, mulMat(mm, layerMatrix(it)));
      else if (it.kind === 'masked') collect(it.body, mm);
      else if (it.kind === 'shape') {
        const p = it.props;
        const filled = p.fill !== 'none' && (p.fillOpacity ?? 1) > 0;
        const stroked = p.stroke !== 'none' && p.strokeWidth > 0;
        if (!filled && !stroked) continue;
        const scale = Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2])) || 1;
        for (const pl of flatten(shapeOutline(it), 0.75 / scale)) {
          if (pl.points.length < 2) continue;
          out.push({ points: pl.points.map((q) => applyMat(mm, q)), closed: pl.closed && filled, half: stroked ? (p.strokeWidth * scale) / 2 : 0 });
        }
      }
    }
  };
  collect(items, m);
  return out;
}
