// Changing a layer's own outline by a 2D matrix (used by the resize handles), and copying
// layers with fresh ids (duplicate, copy / paste).

import { mapGradient } from './gradient';
import { newId } from './ids';
import { layerLinear } from './stretch';
import { ensureEditablePoints } from './shapes';
import { parseSubpaths, pointsToD } from './pathPoints';
import type { EffectClip, Keyframe, PathPoint, SceneNode, ShapeValue, Vec } from './types';
import type { Mat2D } from './drawList';

/** Affine matrix [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f (same as SVG / DOMMatrix). */
export type Mat = [number, number, number, number, number, number];

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

export function apply(m: Mat, p: Vec): Vec {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** m1 · m2 (m2 is applied first). */
export function mul(m1: Mat, m2: Mat): Mat {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function inv(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** Scale by (sx, sy) around point (ox, oy). */
export const scaleAbout = (sx: number, sy: number, ox: number, oy: number): Mat => [sx, 0, 0, sy, ox - sx * ox, oy - sy * oy];

/** The same change expressed in another coordinate system: C⁻¹ · M · C. */
export const conjugate = (m: Mat, c: Mat): Mat => mul(inv(c), mul(m, c));

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const isAxisAligned = (m: Mat) => Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;

function mapPoint(m: Mat, p: PathPoint): PathPoint {
  const q = apply(m, p);
  const out: PathPoint = { ...p, x: r3(q.x), y: r3(q.y) };
  if (p.in) { const v = apply(m, p.in); out.in = { x: r3(v.x), y: r3(v.y) }; }
  if (p.out) { const v = apply(m, p.out); out.out = { x: r3(v.x), y: r3(v.y) }; }
  return out; // corner radius stays as it is, on purpose
}

const mapShape = (m: Mat, s: ShapeValue): ShapeValue => ({ ...s, points: s.points.map((p) => mapPoint(m, p)) });

/**
 * Path data (any number of parts, holes too) moved by matrix `m`: every point and handle of every
 * part, so curves stay exact. Arcs come back as curves. `close`: write every part closed (for
 * filled outlines whose parts close by themselves). Null when the data can't be read.
 */
export function transformD(d: string, m: Mat, close = false): string | null {
  const parts = parseSubpaths(d);
  if (!parts) return null;
  return parts.map((p) => pointsToD(p.points.map((q) => mapPoint(m, q)), close || p.closed)).join(' ');
}

/**
 * Changes the layer's outline by matrix `m`, given in the layer's geometry coordinates
 * (the coordinates its points are written in). Stroke width and corner radii stay the same.
 * Shapes that cannot be written exactly (rotated ellipses, rects) become editable paths.
 * Animated outlines (shape keyframes) change on every keyframe. Returns false if not possible.
 */
export function transformGeometry(node: SceneNode, m: Mat): boolean {
  const done = transformOutline(node, m);
  if (done) mapGradients(node, m);
  return done;
}

/** A gradient fill sits in the outline's coordinates: it follows the outline (base and keys). */
function mapGradients(node: SceneNode, m: Mat): void {
  const f = (p: Vec) => { const q = apply(m, p); return { x: q.x, y: q.y }; };
  if (node.base.fillGradient) node.base.fillGradient = mapGradient(node.base.fillGradient, f);
  if (node.tracks.fillGradient) node.tracks.fillGradient = node.tracks.fillGradient.map((k) => ({ ...k, value: mapGradient(String(k.value), f) }));
}

function transformOutline(node: SceneNode, m: Mat): boolean {
  const g = node.geom;
  if (node.type === 'group') return false;
  if (node.type === 'text') {
    const p = apply(m, { x: g.x ?? 0, y: g.y ?? 0 });
    g.x = r3(p.x); g.y = r3(p.y);
    g.fontSize = r3(Math.max(1, (g.fontSize ?? 16) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))));
    return true;
  }
  if (node.type === 'ellipse' && isAxisAligned(m) && !node.tracks.shape?.length) {
    const c = apply(m, { x: g.cx ?? 0, y: g.cy ?? 0 });
    g.cx = r3(c.x); g.cy = r3(c.y);
    g.rx = r3(Math.abs((g.rx ?? 0) * m[0])); g.ry = r3(Math.abs((g.ry ?? 0) * m[3]));
    scaleSizeKeys(node, m);
    return true;
  }
  if (node.type === 'rect' && isAxisAligned(m) && !g.points) {
    const a = apply(m, { x: g.x ?? 0, y: g.y ?? 0 });
    const b = apply(m, { x: (g.x ?? 0) + (g.width ?? 0), y: (g.y ?? 0) + (g.height ?? 0) });
    g.x = r3(Math.min(a.x, b.x)); g.y = r3(Math.min(a.y, b.y));
    g.width = r3(Math.abs(b.x - a.x)); g.height = r3(Math.abs(b.y - a.y));
    scaleSizeKeys(node, m);
    return true;
  }
  if (!g.points && node.type === 'path' && g.d && !node.tracks.shape?.length && !ensureEditablePoints(node)) {
    // Several parts or holes: stays path data, every part moved by m (animated outlines too).
    const d = transformD(g.d, m);
    if (d == null) return false;
    const keys = node.tracks.pathData?.map((k) => ({ ...k, value: transformD(String(k.value), m) }));
    if (keys?.some((k) => k.value == null)) return false;
    g.d = d;
    if (keys) node.tracks.pathData = keys as Keyframe[];
    if (node.base.pathData != null) {
      const bd = transformD(node.base.pathData, m);
      if (bd != null) node.base.pathData = bd;
    }
    return true;
  }
  if (!g.points && !ensureEditablePoints(node)) return false;
  node.geom.points = node.geom.points!.map((p) => mapPoint(m, p));
  if (isAxisAligned(m)) scaleSizeKeys(node, m);
  if (node.tracks.shape) node.tracks.shape = node.tracks.shape.map((k) => ({ ...k, value: mapShape(m, k.value as ShapeValue) }));
  return true;
}

/** Resizing an axis-aligned rectangle or ellipse: its Width / Height keyframes scale along. */
function scaleSizeKeys(node: SceneNode, m: Mat): void {
  const sx = Math.abs(m[0]), sy = Math.abs(m[3]);
  if (node.tracks.width) node.tracks.width = node.tracks.width.map((k) => ({ ...k, value: r3((k.value as number) * sx) }));
  if (node.tracks.height) node.tracks.height = node.tracks.height.map((k) => ({ ...k, value: r3((k.value as number) * sy) }));
}

/**
 * Moves the layer's pivot along with its resized outline (so it stays in the same spot of the
 * shape) without moving anything on screen. Skipped when rotation or scale is animated or the
 * layer keeps an imported transform, because then no single correction is right at every moment.
 * `m` is in the layer's own coordinates.
 */
export function followAnchor(node: SceneNode, m: Mat): void {
  if (node.geom.transform || node.tracks.rotation?.length || node.tracks.scale?.length || node.tracks.stretch?.length || node.tracks.stretchAngle?.length || node.tracks.skew?.length) return;
  const a = node.anchor;
  const a2 = apply(m, a);
  const [la, lb, lc, ld] = layerLinear(node.base.rotation, node.base.scale, node.base.stretch, node.base.stretchAngle, node.base.skew);
  // On screen: x + (I − L)·a + L·q (L = stretch · turn · scale). Changing a to a2 needs x to change by −(I − L)(a2 − a).
  const dx = a2.x - a.x, dy = a2.y - a.y;
  const ox = dx - (la * dx + lc * dy);
  const oy = dy - (lb * dx + ld * dy);
  node.anchor = { x: r3(a2.x), y: r3(a2.y) };
  shiftPosition(node, -ox, -oy);
}

/** Moves a layer by (dx, dy) in its parent's coordinates, animated or not. */
export function shiftPosition(node: SceneNode, dx: number, dy: number): void {
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return;
  node.base.x = r3(node.base.x + dx);
  node.base.y = r3(node.base.y + dy);
  for (const [prop, d] of [['x', dx], ['y', dy]] as const) {
    const keys = node.tracks[prop];
    if (keys) node.tracks[prop] = keys.map((k) => ({ ...k, value: r3((k.value as number) + d) }));
  }
}

/** Deep copy of a layer (and its children) with new ids for layers, keyframes and effects. */
export function cloneWithNewIds(node: SceneNode): SceneNode {
  const copy = structuredClone(node);
  const fix = (n: SceneNode) => {
    n.id = newId();
    // Generators aren't copied: the copy keeps the keys it has (the result when copied from the
    // canvas; the layer's own keys when duplicated inside an edit).
    delete n.driven;
    const keyIds = new Map<string, string>();
    for (const prop of Object.keys(n.tracks) as (keyof SceneNode['tracks'])[]) {
      n.tracks[prop] = n.tracks[prop]!.map((k: Keyframe) => {
        const id = newId('k');
        keyIds.set(k.id, id);
        return { ...k, id };
      });
    }
    if (n.effects) {
      n.effects = n.effects
        .map((c: EffectClip) => ({ ...c, id: newId('fx'), keys: c.keys.filter((r) => keyIds.has(r.keyId)).map((r) => ({ ...r, keyId: keyIds.get(r.keyId)! })) }))
        .filter((c) => c.keys.length > 0);
    }
    n.children?.forEach(fix);
  };
  const ids = new Map<string, string>();
  const collect = (a: SceneNode, b: SceneNode) => { ids.set(a.id, b.id); a.children?.forEach((c, i) => collect(c, b.children![i])); };
  const before = structuredClone(copy);
  fix(copy);
  collect(before, copy);
  // Masks inside the copy point at the copied mask layers.
  const remap = (n: SceneNode) => { if (n.mask && ids.has(n.mask.id)) n.mask = { ...n.mask, id: ids.get(n.mask.id)! }; n.children?.forEach(remap); };
  remap(copy);
  return copy;
}

/** Clipboard text for layers, so they can be pasted into another project or browser tab. */
export const LAYERS_MIME_TAG = 'menagori-layers';

/**
 * `parents`: each layer's parent coordinates → artboard when it was copied, so a paste can put it
 * back in the same place on the artboard even inside another group (or another project).
 */
export function layersToClipboardText(nodes: SceneNode[], parents?: Mat2D[]): string {
  return JSON.stringify(parents ? { [LAYERS_MIME_TAG]: 1, nodes, parents } : { [LAYERS_MIME_TAG]: 1, nodes });
}

/** Layers from clipboard text, with their parents' matrices when the text has them (one per layer). */
export function clipboardLayers(text: string): { nodes: SceneNode[]; parents?: Mat2D[] } | null {
  if (!text || text[0] !== '{' || !text.includes(LAYERS_MIME_TAG)) return null;
  try {
    const data = JSON.parse(text);
    if (!data || data[LAYERS_MIME_TAG] !== 1 || !Array.isArray(data.nodes)) return null;
    const ok = (n: SceneNode): boolean => !!n && typeof n.id === 'string' && typeof n.type === 'string' && !!n.base && !!n.geom && !!n.tracks && (!n.children || n.children.every(ok));
    if (!data.nodes.every(ok)) return null;
    const isMat = (m: unknown): m is Mat2D => Array.isArray(m) && m.length === 6 && m.every((v) => typeof v === 'number' && Number.isFinite(v));
    const parents = Array.isArray(data.parents) && data.parents.length === data.nodes.length && data.parents.every(isMat) ? (data.parents as Mat2D[]) : undefined;
    return { nodes: data.nodes as SceneNode[], parents };
  } catch {
    return null;
  }
}

export const layersFromClipboardText = (text: string): SceneNode[] | null => clipboardLayers(text)?.nodes ?? null;

/**
 * Mirrors a layer in its parent's coordinates about the line x = c ('h', left-right) or y = c
 * ('v', up-down): its outline flips, its position mirrors, its rotation turns the other way,
 * animated or not. Groups flip everything inside them.
 */
export function flipNode(node: SceneNode, axis: 'h' | 'v', c: number): void {
  const k = axis === 'h' ? 'x' : 'y';
  const a = node.anchor[k];
  const pos = (v: number) => r3(2 * c - 2 * a - v);
  node.base[k] = pos(node.base[k]);
  const keys = node.tracks[k];
  if (keys) node.tracks[k] = keys.map((key) => ({ ...key, value: pos(key.value as number) }));
  // Curved motion: the path handles (kept on the X keys) mirror too.
  const xs = node.tracks.x;
  if (xs) {
    const mv = (v?: Vec) => (v ? { ...v, [k]: -v[k] } as Vec : v);
    node.tracks.x = xs.map((key) => ({ ...key, ...(key.pathIn ? { pathIn: mv(key.pathIn) } : {}), ...(key.pathOut ? { pathOut: mv(key.pathOut) } : {}) }));
  }
  node.base.rotation = r3(-node.base.rotation);
  const rot = node.tracks.rotation;
  if (rot) node.tracks.rotation = rot.map((key) => ({ ...key, value: r3(-(key.value as number)) }));
  if (node.type === 'group') { for (const ch of node.children ?? []) flipNode(ch, axis, a); return; }
  transformGeometry(node, axis === 'h' ? scaleAbout(-1, 1, node.anchor.x, node.anchor.y) : scaleAbout(1, -1, node.anchor.x, node.anchor.y));
}

// ---------- Pivot ----------

/**
 * Where a layer's pivot is in its parent's coordinates, given its position, rotation and scale
 * (the pivot is the one point those do not move).
 */
export function pivotInParent(node: SceneNode, x: number, y: number): Vec {
  return { x: r3(x + node.anchor.x), y: r3(y + node.anchor.y) };
}

/**
 * A point in the parent's coordinates, in the layer's own coordinates, for the layer as it is
 * with position (x, y), rotation (degrees) and scale.
 */
export function parentToLocal(node: SceneNode, p: Vec, x: number, y: number, rotation: number, scale: number, stretch?: number, stretchAngle?: number, skew?: number): Vec {
  const a = node.anchor;
  const [la, lb, lc, ld] = layerLinear(rotation, scale || 1, stretch, stretchAngle, skew);
  const det = la * ld - lb * lc || 1e-12;
  const dx = p.x - x - a.x, dy = p.y - y - a.y;
  return { x: a.x + (ld * dx - lc * dy) / det, y: a.y + (-lb * dx + la * dy) / det };
}

/**
 * Moves the layer's pivot to `a2` (its own coordinates) without moving it on screen at the
 * moment whose rotation and scale are given (the playhead). Its position, and every position
 * keyframe, shifts by the same amount; at moments with other rotation or scale the layer now
 * turns around the new pivot, which is the point.
 */
export function movePivot(node: SceneNode, a2: Vec, rotation: number, scale: number, stretch?: number, stretchAngle?: number, skew?: number): void {
  const a = node.anchor;
  const [la, lb, lc, ld] = layerLinear(rotation, scale, stretch, stretchAngle, skew);
  // On screen: x + (I − L)·a + L·q. Changing a to a2 needs x to change by −(I − L)(a2 − a).
  const dx = a2.x - a.x, dy = a2.y - a.y;
  const ox = -(dx - (la * dx + lc * dy));
  const oy = -(dy - (lb * dx + ld * dy));
  node.anchor = { x: r3(a2.x), y: r3(a2.y) };
  node.base.x = r3(node.base.x + ox);
  node.base.y = r3(node.base.y + oy);
  if (node.tracks.x) node.tracks.x = node.tracks.x.map((k) => ({ ...k, value: r3((k.value as number) + ox) }));
  if (node.tracks.y) node.tracks.y = node.tracks.y.map((k) => ({ ...k, value: r3((k.value as number) + oy) }));
}
