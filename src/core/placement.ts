// Putting new layers where the user points: centring imported artwork on a drop point, and
// spreading several dropped files so they don't land on top of each other.

import { IDENTITY, mulMat } from './drawList';
import type { Mat2D } from './drawList';
import { apply, ownMatrix } from './meshGroup';
import { outlineBox } from './style';
import { shiftPosition } from './transformGeom';
import type { SceneNode, Vec } from './types';

export interface ArtBox { x0: number; y0: number; x1: number; y1: number }

/**
 * The box around layers on the artboard at time t: each outline's box through its layer's
 * matrices (`parent`: the coordinates the layers sit in). Bézier handles are left out, so a
 * curve that bulges past its points can poke out a little. Null when nothing has a size.
 */
export function layersBox(nodes: SceneNode[], t: number, parent: Mat2D = IDENTITY): ArtBox | null {
  let box: ArtBox | null = null;
  const add = (p: Vec) => {
    box = box ? { x0: Math.min(box.x0, p.x), y0: Math.min(box.y0, p.y), x1: Math.max(box.x1, p.x), y1: Math.max(box.y1, p.y) } : { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  };
  const go = (list: SceneNode[], m: Mat2D) => {
    for (const n of list) {
      const own = mulMat(m, ownMatrix(n, t));
      if (n.children?.length) { go(n.children, own); continue; }
      const b = outlineBox(n, t);
      if (!b) continue;
      for (const c of [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }]) add(apply(own, c));
    }
  };
  go(nodes, parent);
  return box;
}

/**
 * Moves top-level layers (on the artboard) so the middle of their box is at `at`, position keys
 * included. Returns false (and moves nothing) when they have no size.
 */
export function centreOn(nodes: SceneNode[], t: number, at: Vec): boolean {
  const b = layersBox(nodes, t);
  if (!b) return false;
  const dx = at.x - (b.x0 + b.x1) / 2, dy = at.y - (b.y0 + b.y1) / 2;
  for (const n of nodes) shiftPosition(n, dx, dy);
  return true;
}

/** Where the i-th of several dropped files goes: a short cascade down and right from the drop point. */
export const dropSpot = (at: Vec, i: number, step = 24): Vec => ({ x: at.x + i * step, y: at.y + i * step });
