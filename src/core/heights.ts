// Heights of points (PathPoint.z), for low-poly lighting in FoxPack: each triangle's face is
// shaded by how it turns towards the light, and that needs a height at every corner.
// - generateHeights: rolling hills from smooth noise, by where each point is on the artboard,
//   so points that sit on the same spot (joined corners) get the same height.
// - setHeights: the height of chosen points, and of every point joined to them.
// - clearHeights.

import { layerMatrix, mulMat, IDENTITY } from './drawList';
import type { Mat2D } from './drawList';
import { resolveProps } from './interpolate';
import { shapeAt, withShapeAt } from './keyframes';
import type { PathPoint, SceneNode, ShapeValue } from './types';

// ---------- noise ----------

/** Smooth 2D noise (gradient noise), about −1..1, repeatable for a seed. */
export function noise2(x: number, y: number, seed = 1): number {
  const grad = (ix: number, iy: number) => {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const a = ((h ^ (h >>> 16)) >>> 0) / 4294967296 * Math.PI * 2;
    return [Math.cos(a), Math.sin(a)];
  };
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const dot = (ix: number, iy: number) => { const [gx, gy] = grad(ix, iy); return gx * (x - ix) + gy * (y - iy); };
  const u = fade(fx), v = fade(fy);
  const a = dot(x0, y0) + (dot(x0 + 1, y0) - dot(x0, y0)) * u;
  const b = dot(x0, y0 + 1) + (dot(x0 + 1, y0 + 1) - dot(x0, y0 + 1)) * u;
  return (a + (b - a) * v) * 1.4;
}

/** Noise with detail: three layers, each finer and fainter. */
export function fbm(x: number, y: number, seed = 1): number {
  return noise2(x, y, seed) * 0.6 + noise2(x * 2.1, y * 2.1, seed + 1) * 0.28 + noise2(x * 4.3, y * 4.3, seed + 2) * 0.12;
}

// ---------- where points are ----------

/** Every path layer with its transform to artboard coordinates at time t (through its groups). */
function pathLayers(nodes: SceneNode[], t: number, m: Mat2D = IDENTITY, out: { node: SceneNode; m: Mat2D }[] = []): { node: SceneNode; m: Mat2D }[] {
  for (const n of nodes) {
    const p = resolveProps(n, t);
    const own = mulMat(m, layerMatrix({ kind: 'layer', id: n.id, x: p.x, y: p.y, rotation: p.rotation, scale: p.scale, stretch: p.stretch, stretchAngle: p.stretchAngle, anchor: n.anchor, geomTransform: n.geom.transform, opacity: 1, body: [] }));
    if (n.children) pathLayers(n.children, t, own, out);
    else if (n.type === 'path' && (n.geom.points || n.tracks.shape?.length)) out.push({ node: n, m: own });
  }
  return out;
}
const ap = (m: Mat2D, p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** Every outline a layer has: its geometry and every outline keyframe. */
function outlinesOf(n: SceneNode): PathPoint[][] {
  const out: PathPoint[][] = [];
  if (n.geom.points) out.push(n.geom.points);
  for (const k of n.tracks.shape ?? []) out.push((k.value as ShapeValue).points);
  return out;
}

export interface HeightNoise { scale: number; strength: number; seed: number }
export const HEIGHT_NOISE_DEFAULTS: HeightNoise = { scale: 240, strength: 60, seed: 1 };

/**
 * Heights from noise for these layers (ids; null = every path), by where each point is on the
 * artboard at time t: points on the same spot get the same height. Returns how many points got one.
 */
export function generateHeights(nodes: SceneNode[], ids: string[] | null, o: HeightNoise, t = 0): number {
  let count = 0;
  const scale = Math.max(1, o.scale);
  for (const { node, m } of pathLayers(nodes, t)) {
    if (ids && !ids.includes(node.id)) continue;
    for (const pts of outlinesOf(node)) for (const p of pts) {
      const w = ap(m, p);
      p.z = Math.round(fbm(w.x / scale, w.y / scale, Math.round(o.seed)) * o.strength * 10) / 10;
      count++;
    }
  }
  return count;
}

/** Removes the heights of these layers (null = all). */
export function clearHeights(nodes: SceneNode[], ids: string[] | null): number {
  let count = 0;
  const visit = (list: SceneNode[]) => list.forEach((n) => {
    if (n.children) visit(n.children);
    if (ids && !ids.includes(n.id)) return;
    for (const pts of outlinesOf(n)) for (const p of pts) if (p.z !== undefined) { delete p.z; count++; }
  });
  visit(nodes);
  return count;
}

/**
 * Sets the height of points of a layer (at time t; on its outline key there when it has some),
 * and of every point of other layers on the same spot (joined corners), within `tol` units.
 */
export function setHeights(nodes: SceneNode[], id: string, indices: number[], z: number | undefined, t: number, tol = 0.5): number {
  const layers = pathLayers(nodes, t);
  const self = layers.find((l) => l.node.id === id);
  if (!self) return 0;
  const shape = shapeAt(self.node, t);
  if (!shape) return 0;
  const spots = indices.filter((i) => shape.points[i]).map((i) => ap(self.m, shape.points[i]));
  let count = 0;
  for (const { node, m } of layers) {
    const sh = shapeAt(node, t);
    if (!sh) continue;
    const hit = node.id === id
      ? indices.filter((i) => sh.points[i])
      : sh.points.map((p, i) => ({ i, w: ap(m, p) })).filter(({ w }) => spots.some((s) => Math.hypot(s.x - w.x, s.y - w.y) <= tol)).map(({ i }) => i);
    if (!hit.length) continue;
    withShapeAt(node, t, (s) => { for (const i of hit) { if (z === undefined) delete s.points[i].z; else s.points[i].z = z; } });
    count += hit.length;
  }
  return count;
}

/** Lowest and highest height of a layer, or null when it has none. */
export function heightRange(n: SceneNode): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const pts of outlinesOf(n)) for (const p of pts) if (p.z !== undefined) { lo = Math.min(lo, p.z); hi = Math.max(hi, p.z); }
  return lo === Infinity ? null : [lo, hi];
}
