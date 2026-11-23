// Shape builder: reads the selected shapes from the canvas, cuts them into regions,
// and turns the regions you drag across into one new shape (or removes them with Alt).

import { addInto } from '../core/groups';
import type { InputShape, Region } from '../core/arrangement';
import { buildRegions, mergeRegions } from '../core/arrangement';
import { animatedProps } from '../core/interpolate';
import { pointsToD, simplify } from '../core/pathPoints';
import { simplifyToLinesAndArcs } from '../core/lineArcFit';
import { pathNode } from '../core/shapes';
import { findNode, removeNode, walk } from '../core/tree';
import type { PathPoint, SceneNode, Vec } from '../core/types';
import { defaultBase } from '../core/types';
import { newId } from '../core/ids';
import { edit, getState, insideGroupOf, setUi, showToast } from '../state/store';
import { artboardEl, nodeEl } from './measure';

export interface BuilderState {
  regions: Region[];
  /** Selected shape ids that take part, in paint order (bottom first). */
  shapeIds: string[];
  /** Why there are no regions, if so. */
  message?: string;
}

function shapeElement(id: string): SVGGeometryElement | null {
  const g = nodeEl(id);
  return (g?.querySelector(':scope > path, :scope > rect, :scope > ellipse, :scope > g > path, :scope > g > rect, :scope > g > ellipse') as SVGGeometryElement | null) ?? null;
}

/** The outline of a layer as a polygon in artboard coordinates (curves sampled finely). */
function flatten(node: SceneNode, el: SVGGeometryElement, root: SVGSVGElement): Vec[] | null {
  const m = root.getScreenCTM()?.inverse().multiply(el.getScreenCTM()!);
  if (!m) return null;
  const map = (x: number, y: number) => { const q = new DOMPoint(x, y).matrixTransform(m); return { x: q.x, y: q.y }; };
  const pts = node.geom.points;
  if (pts && !node.tracks.shape?.length && pts.every((p) => !p.in && !p.out && !p.radius)) return pts.map((p) => map(p.x, p.y));
  const total = el.getTotalLength();
  if (!(total > 0)) return null;
  const n = Math.min(1500, Math.max(32, Math.ceil(total / 1.5)));
  const ring: Vec[] = [];
  for (let i = 0; i < n; i++) { const p = el.getPointAtLength((total * i) / n); ring.push(map(p.x, p.y)); }
  return ring;
}

/** Regions of the current selection (needs at least two closed shapes). */
export function computeBuilder(): BuilderState {
  const s = getState();
  const root = artboardEl();
  if (!root) return { regions: [], shapeIds: [], message: 'Canvas not ready.' };
  const order: string[] = [];
  root.querySelectorAll('[data-node-id]').forEach((el) => order.push(el.getAttribute('data-node-id')!));
  const shapes: InputShape[] = [];
  const ids: string[] = [];
  for (const id of s.selectedIds.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b))) {
    const node = findNode(s.project.nodes, id);
    if (!node || node.hidden || node.type === 'group' || node.type === 'text') continue;
    if (node.geom.points && !node.geom.closed) continue;
    const el = shapeElement(id);
    const ring = el ? flatten(node, el, root) : null;
    if (ring && ring.length >= 3) { shapes.push({ id, ring }); ids.push(id); }
  }
  if (shapes.length < 2) return { regions: [], shapeIds: ids, message: 'Select two or more overlapping closed shapes (Shift-click), then use the shape builder.' };
  const regions = buildRegions(shapes);
  return { regions, shapeIds: ids, message: regions.length ? undefined : 'These shapes do not overlap.' };
}

const STYLE_KEYS = ['fill', 'stroke', 'strokeWidth', 'opacity', 'fillOpacity'] as const;

/**
 * A merged outline (a fine polygon) rebuilt as lines and arcs: straight sides stay straight,
 * round parts become real arcs, corners stay sharp. Falls back to the plain polygon.
 */
function tidyRing(ring: Vec[]): PathPoint[] {
  const poly = simplify([...ring, ring[0]], 0.15).slice(0, -1);
  const fit = poly.length > 3 ? simplifyToLinesAndArcs({ points: poly.map((p) => ({ x: p.x, y: p.y })), closed: true }, 0.4, false) : null;
  const pts = fit && fit.points.length >= 2 && fit.points.length < poly.length ? fit.points : poly;
  return pts.map((p) => ({ ...p, x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
}

function nodeFromRings(rings: Vec[][], name: string, from: SceneNode): SceneNode {
  const style: Partial<SceneNode['base']> = {};
  for (const k of STYLE_KEYS) (style as Record<string, unknown>)[k] = from.base[k];
  if (rings.length === 1) return pathNode(name, tidyRing(rings[0]), true, style);
  // Several rings (pieces or holes): keep them as one compound outline.
  const all = rings.flat();
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  return {
    id: newId(), name, type: 'path', base: defaultBase(style),
    anchor: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
    geom: { d: rings.map((r) => pointsToD(tidyRing(r), true)).join(' ') }, tracks: {},
  };
}

/**
 * Applies a shape-builder gesture. picked = region indexes the pointer went over.
 * remove = Alt held: those regions are deleted. Otherwise they become one new shape.
 * Everything else stays, each part going back to the shape on top of it.
 */
export function applyBuilder(state: BuilderState, picked: number[], remove: boolean): void {
  const pickedSet = new Set(picked);
  if (!pickedSet.size) return;
  const s = getState();
  const z = (id: string) => state.shapeIds.indexOf(id);
  const topOf = (r: Region) => r.members.reduce((a, b) => (z(b) > z(a) ? b : a));
  const chosen = state.regions.filter((_, i) => pickedSet.has(i));
  const rest = state.regions.filter((_, i) => !pickedSet.has(i));
  const biggest = chosen.reduce((a, b) => (Math.abs(b.area) > Math.abs(a.area) ? b : a));
  const mergedTop = topOf(biggest);
  let animatedLost = false;
  const newIds: string[] = [];
  let shapeNo = 0;
  walk(s.project.nodes, () => { shapeNo++; });

  edit((p) => {
    const originals = state.shapeIds.map((id) => findNode(p.nodes, id)!).filter(Boolean);
    // Where to put the results: at the lowest original's place among the top-level layers.
    const topIndex = (id: string) => p.nodes.findIndex((n) => n.id === id || !!findNode(n.children ?? [], id));
    const insertAt = Math.min(...originals.map((o) => topIndex(o.id)).filter((i) => i >= 0));
    const created: SceneNode[] = [];
    for (const o of originals) {
      if (animatedProps(o).length) animatedLost = true;
      const mine = rest.filter((r) => topOf(r) === o.id);
      if (mine.length) {
        const rings = mergeRegions(mine);
        if (rings.length) created.push(nodeFromRings(rings, o.name, o));
      }
      if (!remove && o.id === mergedTop) {
        const rings = mergeRegions(chosen);
        if (rings.length) created.push(nodeFromRings(rings, `Shape ${++shapeNo}`, o));
      }
    }
    for (const o of originals) removeNode(p.nodes, o.id);
    // Inside an entered group the new shapes stay in it (on top); else where the originals were.
    const inside = insideGroupOf();
    if (inside) addInto(p, inside, created, s.time);
    else p.nodes.splice(Math.min(insertAt, p.nodes.length), 0, ...created);
    newIds.push(...created.map((c) => c.id));
  });
  setUi({ selectedIds: newIds, selectedId: newIds[newIds.length - 1] ?? null, selectedPoints: [], selectedKeys: [] });
  if (animatedLost) showToast('The shape builder makes new, still shapes: animations on the original shapes were not kept.');
}
