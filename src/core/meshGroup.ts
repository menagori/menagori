// A mesh in the document: the polygon paths of a group, read as a mesh (core/mesh.ts) at a moment
// and written back. Faces that survive an edit keep their layer; new faces become new paths on
// top; faces that went are removed. Other layers in the group are left alone.

import { mulMat, layerMatrix, IDENTITY } from './drawList';
import type { Mat2D } from './drawList';
import { resolveProps } from './interpolate';
import { shapeAt, withShapeAt } from './keyframes';
import { meshFromPolygons } from './mesh';
import type { Mesh, MVec } from './mesh';
import { pathNode } from './shapes';
import type { SceneNode } from './types';
import { defaultBase } from './types';
import { newId } from './ids';

export const ownMatrix = (n: SceneNode, t: number): Mat2D => {
  const p = resolveProps(n, t);
  return layerMatrix({ kind: 'layer', id: n.id, x: p.x, y: p.y, rotation: p.rotation, scale: p.scale, anchor: n.anchor, geomTransform: n.geom.transform, opacity: 1, body: [] });
};
export const apply = (m: Mat2D, p: MVec): MVec => ({ ...p, x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export function invert(m: Mat2D): Mat2D {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** From the inside of a node (its children's space) to the artboard. */
export function insideMatrix(nodes: SceneNode[], id: string, t: number): Mat2D | null {
  const go = (list: SceneNode[], m: Mat2D): Mat2D | null => {
    for (const n of list) {
      const own = mulMat(m, ownMatrix(n, t));
      if (n.id === id) return own;
      if (n.children) { const r = go(n.children, own); if (r) return r; }
    }
    return null;
  };
  return go(nodes, IDENTITY);
}

/** A path that is a plain polygon: closed, straight sides (no curve handles, no rounded corners). */
export function isFace(n: SceneNode, t: number): boolean {
  if (n.type !== 'path' || n.children) return false;
  const sh = shapeAt(n, t);
  return !!sh && sh.closed && sh.points.length >= 3 && sh.points.every((p) => !p.in && !p.out && !p.radius);
}

/** The group's faces as a mesh, in the group's inside coordinates, at time t. */
export function readMesh(group: SceneNode, t: number): Mesh {
  const polys = (group.children ?? []).filter((c) => isFace(c, t)).map((c) => {
    const m = ownMatrix(c, t);
    const fill = resolveProps(c, t).fill;
    return { pts: shapeAt(c, t)!.points.map((p) => apply(m, { x: p.x, y: p.y, ...(p.z !== undefined ? { z: p.z } : {}) })), id: c.id, fill, auto: c.autoFill === fill };
  });
  return meshFromPolygons(polys);
}

/**
 * Writes a mesh into the group at time t: faces with a layer update its outline (at t: into its
 * outline keyframe when it has some) and, when the tool may, its colour; new faces become new
 * paths; face layers no longer in the mesh go.
 */
export function writeMesh(group: SceneNode, mesh: Mesh, t: number, name = 'Face'): void {
  const kids = group.children ?? (group.children = []);
  const wanted = new Set(mesh.faces.map((f) => f.id).filter(Boolean));
  // Faces that went (only layers that were faces: other layers stay).
  group.children = kids.filter((c) => !isFace(c, t) || wanted.has(c.id));
  let n = 1 + group.children.filter((c) => c.type === 'path').length;
  for (const f of mesh.faces) {
    const pts = f.v.map((i) => mesh.verts[i]);
    const existing = f.id ? group.children.find((c) => c.id === f.id) : undefined;
    if (existing) {
      const inv = invert(ownMatrix(existing, t));
      withShapeAt(existing, t, (sh) => {
        sh.points = pts.map((p) => { const q = apply(inv, p); return { x: round(q.x), y: round(q.y), ...(p.z !== undefined ? { z: p.z } : {}) }; });
        sh.closed = true;
      });
      if (f.auto && !existing.tracks.fill?.length && existing.base.fill !== f.fill) { existing.base.fill = f.fill; existing.autoFill = f.fill; }
      continue;
    }
    const node = pathNode(`${name} ${n++}`, pts.map((p) => ({ x: round(p.x), y: round(p.y), ...(p.z !== undefined ? { z: p.z } : {}) })), true, { fill: f.fill, stroke: 'none', strokeWidth: 0 });
    if (f.auto) node.autoFill = f.fill;
    f.id = node.id;
    group.children.push(node);
  }
}

const round = (v: number) => Math.round(v * 100) / 100;

/** A new, empty mesh group. */
export function newMeshGroup(name: string): SceneNode {
  return { id: newId(), name, type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [] };
}
