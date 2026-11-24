// Groups as places to draw into: empty groups, and putting a new layer (made in artboard
// coordinates) inside a group so it shows exactly where it was drawn. See "Enter group" in
// docs/editor-ui.md.

import type { Project, SceneNode, Vec } from './types';
import { defaultBase } from './types';
import { layerAffine } from './stretch';
import { IDENTITY, mulMat } from './drawList';
import type { Mat2D } from './drawList';
import { shiftPosition } from './transformGeom';
import { insideMatrix, invert } from './meshGroup';
import { findNode } from './tree';
import { newId } from './ids';

/** A group with nothing in it yet; `anchor` is its pivot (in its parent's coordinates). */
export function emptyGroup(name: string, anchor: Vec): SceneNode {
  return {
    id: newId(), name, type: 'group',
    base: defaultBase({ x: 0, y: 0 }),
    anchor: { x: Math.round(anchor.x * 100) / 100, y: Math.round(anchor.y * 100) / 100 },
    geom: {}, tracks: {}, children: [],
  };
}

/**
 * The layer `node` (whose position, turn and size are on the artboard) with its own transform
 * changed so that, inside group `groupId`, it shows in the same place at time t. Its outline is
 * not touched. Exact when the group only moves, turns and scales evenly (stretched groups come
 * close). Returns the node itself when the group is not found.
 */
export function placeInside(node: SceneNode, project: Project, groupId: string, t: number): SceneNode {
  const M = insideMatrix(project.nodes, groupId, t);
  return M ? moveBetween(node, IDENTITY, M) : node;
}

/**
 * The layer `node`, now placed in the coordinates `from` (its parent's → artboard), moved into
 * the coordinates `to` so it shows in the same place. When the two only differ by a move (the
 * usual case) its position keys move with it, so an animation stays where it was; otherwise
 * only its base position, turn and size change (exact for even scale, close for stretch).
 * Returns a new node (the original is not changed); the same node when nothing changes.
 */
export function moveBetween(node: SceneNode, from: Mat2D, to: Mat2D): SceneNode {
  const D = mulMat(invert(to), from);
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  if (near(D[0], 1) && near(D[1], 0) && near(D[2], 0) && near(D[3], 1)) {
    if (near(D[4], 0) && near(D[5], 0)) return node;
    const out: SceneNode = { ...node, base: { ...node.base }, tracks: { ...node.tracks } };
    shiftPosition(out, D[4], D[5]);
    return out;
  }
  const b = node.base;
  const A = mulMat(D, layerAffine(b.x, b.y, node.anchor, b.rotation, b.scale));
  const scale = Math.sqrt(Math.abs(A[0] * A[3] - A[1] * A[2]));
  const rotation = (Math.atan2(A[1], A[0]) * 180) / Math.PI;
  // layerAffine(x, y, …) is layerAffine(0, 0, …) moved by (x, y).
  const at0 = layerAffine(0, 0, node.anchor, rotation, scale);
  const r = (v: number, k = 100) => Math.round(v * k) / k;
  return {
    ...node,
    base: { ...b, x: r(A[4] - at0[4]), y: r(A[5] - at0[5]), rotation: r(rotation, 1000), scale: r(scale, 100000) },
  };
}

/** Ids from the top level down to the layer (empty when it is not there). */
export function chainTo(nodes: SceneNode[], id: string): string[] {
  const go = (list: SceneNode[], trail: string[]): string[] | null => {
    for (const n of list) {
      const t = [...trail, n.id];
      if (n.id === id) return t;
      const r = n.children ? go(n.children, t) : null;
      if (r) return r;
    }
    return null;
  };
  return go(nodes, []) ?? [];
}

/** Puts new layers on top inside group `groupId` (placed so they show where they were made), or on top of the artboard. */
export function addInto(project: Project, groupId: string | null, nodes: SceneNode[], t: number): void {
  const g = groupId ? findNode(project.nodes, groupId) : null;
  if (g && g.type === 'group') {
    g.children = [...(g.children ?? []), ...nodes.map((n) => placeInside(n, project, g.id, t))];
  } else project.nodes.push(...nodes);
}
