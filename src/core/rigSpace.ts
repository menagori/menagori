// Artboard ↔ parent coordinates for generators (physics, IK, pins, springs). They work on the
// artboard; keys are written in each layer's parent coordinates. Matrices are the renderers' own
// (drawList.layerMatrix via meshGroup.ownMatrix), so what is solved is what is drawn.

import { IDENTITY, mulMat } from './drawList';
import type { Mat2D } from './drawList';
import { apply, invert, ownMatrix } from './meshGroup';
import type { SceneNode, Vec } from './types';

/** The layers from the top of the tree down to `id` (the layer itself last), or null. */
export function pathTo(nodes: SceneNode[], id: string): SceneNode[] | null {
  for (const n of nodes) {
    if (n.id === id) return [n];
    if (n.children) { const r = pathTo(n.children, id); if (r) return [n, ...r]; }
  }
  return null;
}

/** Parent coordinates → artboard, at time t (identity at the top level). */
export function parentMatrix(nodes: SceneNode[], id: string, t: number): Mat2D {
  const path = pathTo(nodes, id);
  if (!path) return IDENTITY;
  return path.slice(0, -1).reduce((m, a) => mulMat(m, ownMatrix(a, t)), IDENTITY as Mat2D);
}

/** The layer's own coordinates → artboard, at time t. */
export function worldMatrix(nodes: SceneNode[], id: string, t: number): Mat2D {
  const path = pathTo(nodes, id);
  if (!path) return IDENTITY;
  return path.reduce((m, a) => mulMat(m, ownMatrix(a, t)), IDENTITY as Mat2D);
}

/** Direction of a matrix's x axis, degrees. */
export const matrixAngle = (m: Mat2D): number => (Math.atan2(m[1], m[0]) * 180) / Math.PI;

/** Where the layer's pivot is on the artboard at time t. */
export function worldPivot(nodes: SceneNode[], node: SceneNode, t: number): Vec {
  return apply(worldMatrix(nodes, node.id, t), node.anchor);
}

/** Which way the layer points on the artboard at time t (degrees; its parents' turns included). */
export function worldAngle(nodes: SceneNode[], node: SceneNode, t: number): number {
  return matrixAngle(worldMatrix(nodes, node.id, t));
}

/**
 * The x, y and rotation that put the layer's pivot at `pivot` on the artboard, its x axis
 * pointing at `angle` (exact unless the layer itself is stretched), at time t (its parents as
 * they are then). Scale and stretch stay as they are. The
 * angle is unwrapped towards `near` (degrees), so turning past 180° doesn't jump a full turn.
 */
export function toParentProps(nodes: SceneNode[], node: SceneNode, t: number, pivot: Vec, angle: number, near?: number): { x: number; y: number; rotation: number } {
  const P = parentMatrix(nodes, node.id, t);
  const Pi = invert(P);
  const q = apply(Pi, pivot);
  // The wanted direction in the parent's coordinates (exact even when a parent is stretched).
  const r = (angle * Math.PI) / 180, dx = Math.cos(r), dy = Math.sin(r);
  const lx = Pi[0] * dx + Pi[2] * dy, ly = Pi[1] * dx + Pi[3] * dy;
  // In the parent, the pivot sits at (x + anchor): position = that − anchor.
  return { x: q.x - node.anchor.x, y: q.y - node.anchor.y, rotation: unwrapNear((Math.atan2(ly, lx) * 180) / Math.PI, near) };
}

/** The angle a + k·360 closest to `near` (or a itself). */
export function unwrapNear(a: number, near?: number): number {
  if (near === undefined) return a;
  return a + Math.round((near - a) / 360) * 360;
}

/** Unwraps a run of angles so neighbours never differ by more than 180°. */
export function unwrapAngles(as: number[]): number[] {
  const out: number[] = [];
  for (const a of as) out.push(out.length ? unwrapNear(a, out[out.length - 1]) : a);
  return out;
}
