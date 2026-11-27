// Shape builder: reads the selected shapes from the canvas, cuts them into regions,
// and turns the regions you drag across into one new shape (or removes them with Alt).

import { addInto } from '../core/groups';
import type { InputShape, Region } from '../core/arrangement';
import { buildRegions, mergeRegions } from '../core/arrangement';
import { combinePieces, tidyRing } from '../core/combine';
import type { CombineOp } from '../core/combine';
import { animatedProps, resolveProps } from '../core/interpolate';
import { mapGradient } from '../core/gradient';
import { pointsToD } from '../core/pathPoints';
import { pathNode } from '../core/shapes';
import { findNode, removeNode, walk, lookupNode } from '../core/tree';
import type { SceneNode, Vec } from '../core/types';
import { defaultBase } from '../core/types';
import { newId } from '../core/ids';
import { edit, getState, insideGroupOf, setUi, showToast } from '../state/store';
import { artboardEl, nodeEl } from './measure';

export interface BuilderState {
  regions: Region[];
  /** Each shape's own coordinates → artboard (results are drawn on the artboard; gradients are mapped by it). */
  mats?: Map<string, DOMMatrix>;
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
function flatten(node: SceneNode, el: SVGGeometryElement, root: SVGSVGElement, mats?: Map<string, DOMMatrix>): Vec[] | null {
  const m = root.getScreenCTM()?.inverse().multiply(el.getScreenCTM()!);
  if (!m) return null;
  mats?.set(node.id, m);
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
  const mats = new Map<string, DOMMatrix>();
  for (const id of s.selectedIds.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b))) {
    const node = lookupNode(s.project.nodes, id);
    if (!node || node.hidden || node.type === 'group' || node.type === 'text') continue;
    if (node.geom.points && !node.geom.closed) continue;
    const el = shapeElement(id);
    const ring = el ? flatten(node, el, root, mats) : null;
    if (ring && ring.length >= 3) { shapes.push({ id, ring }); ids.push(id); }
  }
  if (shapes.length < 2) return { regions: [], shapeIds: ids, message: 'Select two or more overlapping closed shapes (Shift-click), then use the shape builder.' };
  const regions = buildRegions(shapes);
  return { regions, shapeIds: ids, mats, message: regions.length ? undefined : 'These shapes do not overlap.' };
}

const STYLE_KEYS = ['fill', 'stroke', 'strokeWidth', 'opacity', 'fillOpacity'] as const;


function nodeFromRings(rings: Vec[][], name: string, from: SceneNode, mat?: DOMMatrix): SceneNode {
  const style: Partial<SceneNode['base']> = {};
  for (const k of STYLE_KEYS) (style as Record<string, unknown>)[k] = from.base[k];
  // A gradient fill comes along, moved from the shape's own coordinates onto the artboard (as it looks now).
  const g = resolveProps(from, getState().time).fillGradient;
  if (g && mat) style.fillGradient = mapGradient(g, (p) => { const q = new DOMPoint(p.x, p.y).matrixTransform(mat); return { x: q.x, y: q.y }; });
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
  let shapeNo = 0;
  walk(s.project.nodes, () => { shapeNo++; });
  replaceShapes(state.shapeIds, (originals) => {
    const created: SceneNode[] = [];
    for (const o of originals) {
      const mine = rest.filter((r) => topOf(r) === o.id);
      if (mine.length) {
        const rings = mergeRegions(mine);
        if (rings.length) created.push(nodeFromRings(rings, o.name, o, state.mats?.get(o.id)));
      }
      if (!remove && o.id === mergedTop) {
        const rings = mergeRegions(chosen);
        if (rings.length) created.push(nodeFromRings(rings, `Shape ${++shapeNo}`, o, state.mats?.get(o.id)));
      }
    }
    return created;
  });
}

/**
 * Swaps the shapes `ids` for the layers `make` builds from them, as one undo step: at the
 * lowest original's place among the top-level layers (inside an entered group: on top in it),
 * then selects them. Results are still shapes, so animations on the originals are lost (toast).
 */
function replaceShapes(ids: string[], make: (originals: SceneNode[]) => SceneNode[]): void {
  const s = getState();
  let animatedLost = false;
  const newIds: string[] = [];
  edit((p) => {
    const originals = ids.map((id) => findNode(p.nodes, id)!).filter(Boolean);
    animatedLost = originals.some((o) => animatedProps(o).length > 0);
    const topIndex = (id: string) => p.nodes.findIndex((n) => n.id === id || !!findNode(n.children ?? [], id));
    const insertAt = Math.min(...originals.map((o) => topIndex(o.id)).filter((i) => i >= 0));
    const created = make(originals);
    for (const o of originals) removeNode(p.nodes, o.id);
    const inside = insideGroupOf();
    if (inside) addInto(p, inside, created, s.time);
    else p.nodes.splice(Math.min(insertAt, p.nodes.length), 0, ...created);
    newIds.push(...created.map((c) => c.id));
  });
  setUi({ selectedIds: newIds, selectedId: newIds[newIds.length - 1] ?? null, selectedPoints: [], selectedKeys: [], combinePreview: null });
  if (animatedLost) showToast('Combining makes new, still shapes from this moment: animations on the original shapes were not kept.');
}

export const COMBINE_LABELS: Record<CombineOp, { label: string; tip: string }> = {
  join: { label: 'Join', tip: 'Join: one shape covering them all (looks like the top one)' },
  cut: { label: 'Cut away', tip: 'Cut away: the shapes in front cut out of the one at the back' },
  overlap: { label: 'Keep overlap', tip: 'Keep overlap: only where they all overlap' },
  exclude: { label: 'Remove overlap', tip: 'Remove overlap: everything except where they overlap' },
  split: { label: 'Split into pieces', tip: 'Split into pieces: every overlap becomes its own shape' },
};

/** Shape builder bar: one-click Join / Cut away / Keep overlap / Remove overlap / Split on the selected shapes. One undo step. */
export function combineSelection(op: CombineOp): void {
  const b = computeBuilder();
  if (b.message) { showToast(b.message); return; }
  const pieces = combinePieces(b.regions, b.shapeIds, op);
  if (!pieces.length) { showToast(op === 'overlap' ? 'These shapes have no place where they all overlap.' : 'Nothing would be left.'); return; }
  let shapeNo = 0;
  walk(getState().project.nodes, () => { shapeNo++; });
  replaceShapes(b.shapeIds, (originals) => {
    const byId = new Map(originals.map((o) => [o.id, o]));
    const made: { n: SceneNode; z: number }[] = [];
    for (const piece of pieces) {
      const from = byId.get(piece.from) ?? originals[originals.length - 1];
      const rings = mergeRegions(piece.regions);
      if (rings.length) made.push({ n: nodeFromRings(rings, op === 'cut' ? from.name : `Shape ${++shapeNo}`, from, b.mats?.get(from.id)), z: originals.indexOf(from) });
    }
    // Pieces keep the paint order of the shapes they look like (sort is stable).
    return made.sort((a, b) => a.z - b.z).map((x) => x.n);
  });
}
