// Shape builder: reads the selected shapes from the canvas, cuts them into regions
// (core/shapeBuilder.ts, on real curves), and turns the regions you drag across into one new
// shape (or removes them with Alt).

import { addInto } from '../core/groups';
import { arrange } from '../core/shapeBuilder';
import type { Arrangement, BoolShape, Face } from '../core/shapeBuilder';
import { combinePieces } from '../core/combine';
import type { CombineOp } from '../core/combine';
import { animatedProps, resolveProps } from '../core/interpolate';
import { mapGradient } from '../core/gradient';
import { parseSubpaths } from '../core/pathPoints';
import { pathNode } from '../core/shapes';
import { transformD } from '../core/transformGeom';
import { findNode, removeNode, walk, lookupNode } from '../core/tree';
import type { SceneNode } from '../core/types';
import { defaultBase } from '../core/types';
import { newId } from '../core/ids';
import { edit, getState, insideGroupOf, setUi, showToast } from '../state/store';
import { artboardEl, nodeEl } from './measure';

export interface BuilderState {
  /** The regions, each with the shapes it is inside of. */
  regions: Face[];
  /** Joins regions back into outlines. */
  arrangement?: Arrangement;
  /** Each shape's own coordinates → artboard (results are drawn on the artboard; gradients are mapped by it). */
  mats?: Map<string, DOMMatrix>;
  /** Selected shape ids that take part, in paint order (bottom first). */
  shapeIds: string[];
  /** Selected groups whose shapes take part (removed when a combine leaves them empty). */
  groupIds?: string[];
  /** Why there are no regions, if so. */
  message?: string;
}

function shapeElement(id: string): SVGGeometryElement | null {
  const g = nodeEl(id);
  return (g?.querySelector(':scope > path, :scope > rect, :scope > ellipse, :scope > circle, :scope > g > path, :scope > g > rect, :scope > g > ellipse, :scope > g > circle') as SVGGeometryElement | null) ?? null;
}

/** The outline an element draws, as path data in its own coordinates (null when it draws none). */
function elementD(el: SVGGeometryElement): string | null {
  const n = (name: string) => parseFloat(el.getAttribute(name) ?? '0') || 0;
  switch (el.localName) {
    case 'path': return el.getAttribute('d');
    case 'rect': {
      const x = n('x'), y = n('y'), w = n('width'), h = n('height');
      if (!(w > 0 && h > 0)) return null;
      let rx = el.hasAttribute('rx') ? n('rx') : n('ry'), ry = el.hasAttribute('ry') ? n('ry') : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!(rx > 0 && ry > 0)) return `M${x} ${y} H${x + w} V${y + h} H${x} Z`;
      return `M${x + rx} ${y} H${x + w - rx} A${rx} ${ry} 0 0 1 ${x + w} ${y + ry} V${y + h - ry} A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h} H${x + rx} A${rx} ${ry} 0 0 1 ${x} ${y + h - ry} V${y + ry} A${rx} ${ry} 0 0 1 ${x + rx} ${y} Z`;
    }
    case 'ellipse':
    case 'circle': {
      const cx = n('cx'), cy = n('cy');
      const rx = el.localName === 'circle' ? n('r') : n('rx'), ry = el.localName === 'circle' ? n('r') : n('ry');
      if (!(rx > 0 && ry > 0)) return null;
      return `M${cx + rx} ${cy} A${rx} ${ry} 0 1 1 ${cx - rx} ${cy} A${rx} ${ry} 0 1 1 ${cx + rx} ${cy} Z`;
    }
  }
  return null;
}

/** The filled outline of a layer as path data in artboard coordinates (every part, holes too). */
function outlineD(node: SceneNode, el: SVGGeometryElement, root: SVGSVGElement, mats?: Map<string, DOMMatrix>): string | null {
  const m = root.getScreenCTM()?.inverse().multiply(el.getScreenCTM()!);
  if (!m) return null;
  mats?.set(node.id, m);
  const d = elementD(el);
  return d ? transformD(d, [m.a, m.b, m.c, m.d, m.e, m.f], true) : null;
}

const isFilled = (node: SceneNode, t: number) => {
  const look = resolveProps(node, t);
  return look.fill !== 'none' && (look.fillOpacity ?? 1) > 0;
};

/**
 * Whether a layer takes part in the shape builder and combine: closed shapes, and open outlines
 * that are filled (they count as closed, as SVG fills them; pencil drawings often are open).
 * A line without a fill doesn't.
 */
export function takesPart(node: SceneNode, t: number): boolean {
  if (node.hidden || node.type === 'group' || node.type === 'text') return false;
  return !node.geom.points || !!node.geom.closed || isFilled(node, t);
}

/**
 * The layers the shape builder and combine work on: the selected shapes, and the shapes inside
 * selected groups (at any depth). Each once.
 */
export function builderLayers(nodes: SceneNode[], selectedIds: string[], t: number): { shapes: SceneNode[]; groups: string[] } {
  const shapes = new Map<string, SceneNode>();
  const groups: string[] = [];
  const add = (n: SceneNode) => {
    if (n.hidden) return;
    if (n.type === 'group') { (n.children ?? []).forEach(add); return; }
    if (takesPart(n, t)) shapes.set(n.id, n);
  };
  for (const id of selectedIds) {
    const n = lookupNode(nodes, id);
    if (!n) continue;
    if (n.type === 'group' && !n.hidden) groups.push(n.id);
    add(n);
  }
  return { shapes: [...shapes.values()], groups };
}

/** Regions of the current selection (needs at least two closed or filled shapes). */
export function computeBuilder(): BuilderState {
  const s = getState();
  const root = artboardEl();
  if (!root) return { regions: [], shapeIds: [], message: 'Canvas not ready.' };
  const order: string[] = [];
  root.querySelectorAll('[data-node-id]').forEach((el) => order.push(el.getAttribute('data-node-id')!));
  const shapes: BoolShape[] = [];
  const ids: string[] = [];
  const mats = new Map<string, DOMMatrix>();
  const layers = builderLayers(s.project.nodes, s.selectedIds, s.time);
  for (const node of layers.shapes.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))) {
    const id = node.id;
    const el = shapeElement(id);
    const d = el ? outlineD(node, el, root, mats) : null;
    if (d) { shapes.push({ id, d }); ids.push(id); }
  }
  if (shapes.length < 2) return { regions: [], shapeIds: ids, message: 'Select two or more overlapping shapes (Shift-click), then use the shape builder. Lines without a fill don\'t take part.' };
  let arrangement: Arrangement;
  try { arrangement = arrange(shapes); } catch (err) {
    console.warn('Shape builder could not cut these shapes', err);
    return { regions: [], shapeIds: ids, message: 'The shape builder could not work these shapes out. Try fewer shapes at a time.' };
  }
  const regions = arrangement.faces;
  return { regions, arrangement, shapeIds: ids, groupIds: layers.groups, mats, message: regions.length ? undefined : 'These shapes do not overlap.' };
}

const STYLE_KEYS = ['fill', 'stroke', 'strokeWidth', 'opacity', 'fillOpacity'] as const;

/** A new layer from path data on the artboard, with the look of `from`. One part becomes an editable shape. */
function nodeFromD(d: string, name: string, from: SceneNode, mat?: DOMMatrix): SceneNode | null {
  const parts = parseSubpaths(d);
  if (!parts?.length) return null;
  const style: Partial<SceneNode['base']> = {};
  for (const k of STYLE_KEYS) (style as Record<string, unknown>)[k] = from.base[k];
  // A gradient fill comes along, moved from the shape's own coordinates onto the artboard (as it looks now).
  const g = resolveProps(from, getState().time).fillGradient;
  if (g && mat) style.fillGradient = mapGradient(g, (p) => { const q = new DOMPoint(p.x, p.y).matrixTransform(mat); return { x: q.x, y: q.y }; });
  if (parts.length === 1) return pathNode(name, parts[0].points, true, style);
  // Several parts (pieces or holes): keep them as one outline of several parts.
  const all = parts.flatMap((p) => p.points);
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  return {
    id: newId(), name, type: 'path', base: defaultBase(style),
    anchor: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
    geom: { d }, tracks: {},
  };
}

/**
 * Applies a shape-builder gesture. picked = region indexes the pointer went over.
 * remove = Alt held: those regions are deleted. Otherwise they become one new shape.
 * Everything else stays, each part going back to the shape on top of it.
 */
export function applyBuilder(state: BuilderState, picked: number[], remove: boolean): void {
  const pickedSet = new Set(picked);
  const A = state.arrangement;
  if (!pickedSet.size || !A) return;
  const s = getState();
  const z = (id: string) => state.shapeIds.indexOf(id);
  const topOf = (r: Face) => r.members.reduce((a, b) => (z(b) > z(a) ? b : a));
  const all = state.regions.map((_, i) => i);
  const chosen = all.filter((i) => pickedSet.has(i));
  const rest = all.filter((i) => !pickedSet.has(i));
  const biggest = chosen.reduce((a, b) => (state.regions[b].area > state.regions[a].area ? b : a));
  const mergedTop = topOf(state.regions[biggest]);
  let shapeNo = 0;
  walk(s.project.nodes, () => { shapeNo++; });
  replaceShapes(state.shapeIds, state.groupIds ?? [], (originals) => {
    const created: SceneNode[] = [];
    const add = (n: SceneNode | null) => { if (n) created.push(n); };
    for (const o of originals) {
      const mine = rest.filter((i) => topOf(state.regions[i]) === o.id);
      if (mine.length) { const d = A.merge(mine); if (d) add(nodeFromD(d, o.name, o, state.mats?.get(o.id))); }
      if (!remove && o.id === mergedTop) { const d = A.merge(chosen); if (d) add(nodeFromD(d, `Shape ${++shapeNo}`, o, state.mats?.get(o.id))); }
    }
    return created;
  });
}

/**
 * Swaps the shapes `ids` for the layers `make` builds from them, as one undo step: at the
 * lowest original's place among the top-level layers (inside an entered group: on top in it),
 * then selects them. Results are still shapes, so animations on the originals are lost (toast).
 */
function replaceShapes(ids: string[], groups: string[], make: (originals: SceneNode[]) => SceneNode[]): void {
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
    // A selected group whose shapes all went into the result goes too (innermost first).
    for (const g of [...groups].reverse()) { const n = findNode(p.nodes, g); if (n && !n.children?.length) removeNode(p.nodes, g); }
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
  replaceShapes(b.shapeIds, b.groupIds ?? [], (originals) => {
    const byId = new Map(originals.map((o) => [o.id, o]));
    const made: { n: SceneNode; z: number }[] = [];
    for (const piece of pieces) {
      const from = byId.get(piece.from) ?? originals[originals.length - 1];
      const d = b.arrangement!.merge(piece.regions.map((r) => b.regions.indexOf(r)));
      const n = d ? nodeFromD(d, op === 'cut' ? from.name : `Shape ${++shapeNo}`, from, b.mats?.get(from.id)) : null;
      if (n) made.push({ n, z: originals.indexOf(from) });
    }
    // Pieces keep the paint order of the shapes they look like (sort is stable).
    return made.sort((a, b) => a.z - b.z).map((x) => x.n);
  });
}
