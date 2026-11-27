import { pictureBox, pictureOf } from './pictures';
// Measuring layers on screen, and aligning / distributing them.
// Works on the rendered artboard, so it handles groups, imported transforms and animation.

import { shiftPosition } from '../core/transformGeom';
import { ownProps, resolveProps } from '../core/interpolate';
import { setPropValue, shapeAt, upsertKey, withShapeAt } from '../core/keyframes';
import { ensureEditablePoints } from '../core/shapes';
import { newId } from '../core/ids';
import type { EffectClip } from '../core/types';
import { findNode, removeNode, lookupNode } from '../core/tree';
import { edit, getState, setUi, showToast } from '../state/store';
import { flipNode } from '../core/transformGeom';
import { reshapeArcs } from '../core/arcEdit';
import { setPivotLocal } from '../state/actions';

export interface Box { left: number; top: number; right: number; bottom: number }

export function artboardEl(): SVGSVGElement | null {
  return document.querySelector('svg.artboard');
}

export function nodeEl(id: string): SVGGraphicsElement | null {
  return artboardEl()?.querySelector(`[data-node-id="${CSS.escape(id)}"]`) ?? null;
}

export function screenBox(el: Element): Box | null {
  // A group drawn as a picture: the outlines' box, not the picture's (it has a margin for strokes).
  const pic = pictureOf(el);
  const m = pic?.getScreenCTM();
  if (pic && m) {
    const b = pictureBox(pic);
    const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m));
    return { left: Math.min(...pts.map((p) => p.x)), top: Math.min(...pts.map((p) => p.y)), right: Math.max(...pts.map((p) => p.x)), bottom: Math.max(...pts.map((p) => p.y)) };
  }
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

export function union(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  return {
    left: Math.min(...boxes.map((b) => b.left)),
    top: Math.min(...boxes.map((b) => b.top)),
    right: Math.max(...boxes.map((b) => b.right)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
  };
}

/** Converts a screen-space movement into a movement in the layer's own x/y (its parent's coordinates). */
export function screenDeltaToLocal(el: Element, dx: number, dy: number): { x: number; y: number } {
  const parent = el.parentNode as SVGGraphicsElement | null;
  const ctm = parent?.getScreenCTM?.();
  if (!ctm) return { x: dx, y: dy };
  const inv = ctm.inverse();
  const a = new DOMPoint(0, 0).matrixTransform(inv);
  const b = new DOMPoint(dx, dy).matrixTransform(inv);
  return { x: b.x - a.x, y: b.y - a.y };
}

/**
 * Moves several layers by screen-space offsets in one undo step (or none, during a drag).
 * An animated position is keyed at the playhead (that moment moves); with `whole`, the layer's
 * whole animation moves instead: its position and every X / Y key shift together.
 */
/** `via`: the layer whose element converts the move (a copy not drawn yet moves like its original). */
export function moveByScreen(moves: { id: string; dx: number; dy: number; via?: string }[], history = true, whole = false): void {
  const t = getState().time;
  const deltas = moves.map((m) => {
    const el = nodeEl(m.via ?? m.id);
    return { id: m.id, d: el ? screenDeltaToLocal(el, m.dx, m.dy) : { x: m.dx, y: m.dy } };
  });
  edit((p) => {
    for (const { id, d } of deltas) {
      const n = findNode(p.nodes, id);
      if (!n || n.locked) continue; // locked layers stay where they are
      if (whole) { shiftPosition(n, d.x, d.y); continue; }
      const cur = resolveProps(n, t);
      // Position animated: key X and Y together so the keys form a motion path.
      const both = !!(n.tracks.x?.length || n.tracks.y?.length);
      const nx = Math.round((cur.x + d.x) * 100) / 100, ny = Math.round((cur.y + d.y) * 100) / 100;
      if (both) { upsertKey(n, 'x', t, nx); upsertKey(n, 'y', t, ny); continue; }
      if (Math.abs(d.x) > 1e-6) setPropValue(n, 'x', t, nx);
      if (Math.abs(d.y) > 1e-6) setPropValue(n, 'y', t, ny);
    }
  }, { history, only: deltas.map((m) => m.id) });
}

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vmiddle' | 'bottom';
export type AlignTarget = 'artboard' | 'selection';

export function alignSelection(mode: AlignMode, target: AlignTarget): void {
  const ids = getState().selectedIds;
  const items = ids.map((id) => ({ id, box: (() => { const el = nodeEl(id); return el ? screenBox(el) : null; })() })).filter((x) => x.box) as { id: string; box: Box }[];
  if (!items.length) return;
  const art = artboardEl();
  const ref = target === 'artboard' && art ? screenBox(art) : union(items.map((i) => i.box));
  if (!ref) return;
  const moves = items.map(({ id, box }) => {
    let dx = 0, dy = 0;
    if (mode === 'left') dx = ref.left - box.left;
    if (mode === 'right') dx = ref.right - box.right;
    if (mode === 'hcenter') dx = (ref.left + ref.right) / 2 - (box.left + box.right) / 2;
    if (mode === 'top') dy = ref.top - box.top;
    if (mode === 'bottom') dy = ref.bottom - box.bottom;
    if (mode === 'vmiddle') dy = (ref.top + ref.bottom) / 2 - (box.top + box.bottom) / 2;
    return { id, dx, dy };
  });
  moveByScreen(moves);
}

/** Equal gaps between three or more layers. */
export function distributeSelection(axis: 'x' | 'y'): void {
  const ids = getState().selectedIds;
  const items = ids.map((id) => { const el = nodeEl(id); return { id, box: el ? screenBox(el) : null }; }).filter((x) => x.box) as { id: string; box: Box }[];
  if (items.length < 3) return;
  const start = (b: Box) => (axis === 'x' ? b.left : b.top);
  const size = (b: Box) => (axis === 'x' ? b.right - b.left : b.bottom - b.top);
  items.sort((a, b) => start(a.box) - start(b.box));
  const first = items[0].box;
  const last = items[items.length - 1].box;
  const span = start(last) + size(last) - start(first);
  const total = items.reduce((s, i) => s + size(i.box), 0);
  const gap = (span - total) / (items.length - 1);
  let pos = start(first);
  const moves = items.map(({ id, box }) => {
    const d = pos - start(box);
    pos += size(box) + gap;
    return { id, dx: axis === 'x' ? d : 0, dy: axis === 'y' ? d : 0 };
  });
  moveByScreen(moves);
}

/**
 * Morph A into B: A gets shape keyframes from its own outline (at the playhead) to B's outline
 * (after `duration` seconds), plus a colour change if the fills differ. B is hidden.
 * B's outline is mapped into A's coordinates, so it lands exactly where B is on the canvas.
 */
export function morphSelectionInto(duration: number): string | null {
  const s = getState();
  if (s.selectedIds.length !== 2) return 'Select exactly two shapes: first the one that changes, then the one it becomes.';
  const [aId, bId] = s.selectedIds;
  const A = lookupNode(s.project.nodes, aId);
  const B = lookupNode(s.project.nodes, bId);
  if (!A || !B) return 'Those layers no longer exist.';
  const a2 = structuredClone(A), b2 = structuredClone(B);
  if (!ensureEditablePoints(a2) || !ensureEditablePoints(b2)) return 'Both layers must be shapes (not text or groups).';
  const elA = nodeEl(aId)?.querySelector(':scope > path, :scope > g > path, :scope > rect, :scope > ellipse, :scope > g > rect, :scope > g > ellipse') as SVGGraphicsElement | null;
  const elB = nodeEl(bId)?.querySelector(':scope > path, :scope > g > path, :scope > rect, :scope > ellipse, :scope > g > rect, :scope > g > ellipse') as SVGGraphicsElement | null;
  const ma = elA?.getScreenCTM();
  const mb = elB?.getScreenCTM();
  if (!ma || !mb) return 'Could not measure the shapes. Make sure both are visible.';
  const m = ma.inverse().multiply(mb);
  const map = (v: { x: number; y: number }) => { const q = new DOMPoint(v.x, v.y).matrixTransform(m); return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 }; };
  const scaleK = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  const target = {
    closed: !!b2.geom.closed,
    points: b2.geom.points!.map((p) => ({
      ...map(p),
      ...(p.radius ? { radius: p.radius * scaleK } : {}),
      ...(p.in ? { in: map(p.in) } : {}),
      ...(p.out ? { out: map(p.out) } : {}),
      ...(p.pin ? { pin: p.pin } : {}),
    })),
  };
  const t0 = s.time;
  const t1 = Math.min(s.project.duration, Number((t0 + duration).toFixed(4)));
  if (t1 - t0 < 1 / s.project.fps) return 'Move the playhead earlier: there is no room left for the morph.';
  edit((p) => {
    const a = findNode(p.nodes, aId)!;
    const b = findNode(p.nodes, bId)!;
    ensureEditablePoints(a);
    const startShape = shapeAt(a, t0)!;
    const k0 = upsertKey(a, 'shape', t0, structuredClone(startShape), 'easeInOut');
    const k1 = upsertKey(a, 'shape', t1, target, 'easeInOut');
    const keys: EffectClip['keys'] = [{ prop: 'shape', keyId: k0.id }, { prop: 'shape', keyId: k1.id }];
    const fa = resolveProps(a, t0).fill, fb = resolveProps(b, t0).fill;
    if (fa !== fb && fa.startsWith('#') && fb.startsWith('#')) {
      const c0 = upsertKey(a, 'fill', t0, fa, 'easeInOut');
      const c1 = upsertKey(a, 'fill', t1, fb, 'easeInOut');
      keys.push({ prop: 'fill', keyId: c0.id }, { prop: 'fill', keyId: c1.id });
    }
    a.effects = [...(a.effects ?? []), { id: newId('fx'), presetId: 'morph', label: `Morph into ${b.name}`, keys }];
    b.hidden = true;
  });
  return null;
}

/**
 * Arrow keys: moves the selected layers by (dx, dy) artboard pixels, one undo step.
 * A layer inside a selected group moves with its group only. False when nothing is selected.
 */
export function nudgeSelection(dx: number, dy: number, whole = false): boolean {
  const ids = getState().selectedIds;
  const m = artboardEl()?.getScreenCTM();
  if (!ids.length || !m) return false;
  const set = new Set(ids);
  const top = ids.filter((id) => {
    let el = nodeEl(id)?.parentElement?.closest('[data-node-id]');
    while (el) { if (set.has(el.getAttribute('data-node-id') ?? '')) return false; el = el.parentElement?.closest('[data-node-id]'); }
    return true;
  });
  // Artboard pixels to screen pixels (zoom and canvas rotation).
  const sx = m.a * dx + m.c * dy, sy = m.b * dx + m.d * dy;
  moveByScreen(top.map((id) => ({ id, dx: sx, dy: sy })), true, whole);
  return true;
}

/** The selected layers without those inside another selected layer. */
function topSelectedIds(): string[] {
  const ids = getState().selectedIds;
  const set = new Set(ids);
  return ids.filter((id) => {
    let el = nodeEl(id)?.parentElement?.closest('[data-node-id]');
    while (el) { if (set.has(el.getAttribute('data-node-id') ?? '')) return false; el = el.parentElement?.closest('[data-node-id]'); }
    return true;
  });
}

/** Flips the selected layers left-right ('h') or up-down ('v') about the middle of the selection. One undo step. */
export function flipSelection(axis: 'h' | 'v'): void {
  const ids = topSelectedIds();
  const items = ids.map((id) => ({ id, el: nodeEl(id) })).filter((x) => x.el) as { id: string; el: SVGGraphicsElement }[];
  const all = union(items.map((i) => screenBox(i.el)).filter(Boolean) as Box[]);
  if (!all) { showToast('Select a layer to flip.'); return; }
  const mid = new DOMPoint((all.left + all.right) / 2, (all.top + all.bottom) / 2);
  // The mirror line, in each layer's parent coordinates.
  const lines = items.map(({ id, el }) => {
    const m = (el.parentNode as SVGGraphicsElement | null)?.getScreenCTM?.();
    const q = m ? mid.matrixTransform(m.inverse()) : mid;
    return { id, c: axis === 'h' ? q.x : q.y };
  });
  edit((p) => {
    for (const { id, c } of lines) { const n = findNode(p.nodes, id); if (n && !n.locked) flipNode(n, axis, c); }
  });
}

/**
 * Turns the selected layers by `deg` degrees (90: a quarter turn clockwise, -90: back). One layer
 * turns around its pivot; several turn together around the middle of the selection, like the
 * round knob. Animated rotation and position get a key at the playhead. One undo step.
 */
export function turnSelection(deg: number): void {
  const s = getState();
  const t = s.time;
  const ids = topSelectedIds();
  const items = ids.map((id) => {
    const n = lookupNode(s.project.nodes, id);
    const el = nodeEl(id);
    const ctm = el?.getScreenCTM();
    const parent = (el?.parentNode as SVGGraphicsElement | null)?.getScreenCTM?.();
    if (!n || n.locked || !el || !ctm || !parent) return null;
    return { id, el, pivot: new DOMPoint(n.anchor.x, n.anchor.y).matrixTransform(ctm), parentInv: parent.inverse(), rot0: ownProps(n, t).rotation, pos0: resolveProps(n, t) };
  }).filter(Boolean) as { id: string; el: SVGGraphicsElement; pivot: DOMPoint; parentInv: DOMMatrix; rot0: number; pos0: { x: number; y: number } }[];
  if (!items.length) { showToast('Select a layer to turn.'); return; }
  const single = items.length === 1;
  const all = union(items.map((i) => screenBox(i.el)).filter(Boolean) as Box[]);
  const C = single || !all ? items[0].pivot : new DOMPoint((all.left + all.right) / 2, (all.top + all.bottom) / 2);
  const rad = (deg * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  edit((p) => {
    for (const it of items) {
      const n = findNode(p.nodes, it.id);
      if (!n) continue;
      setPropValue(n, 'rotation', t, r2(it.rot0 + deg));
      if (single) continue;
      // Swing the pivot around the common centre.
      const dx = it.pivot.x - C.x, dy = it.pivot.y - C.y;
      const to = new DOMPoint(C.x + dx * cos - dy * sin, C.y + dx * sin + dy * cos);
      const a = it.pivot.matrixTransform(it.parentInv), b = to.matrixTransform(it.parentInv);
      if (Math.abs(b.x - a.x) > 1e-6) setPropValue(n, 'x', t, r2(it.pos0.x + b.x - a.x));
      if (Math.abs(b.y - a.y) > 1e-6) setPropValue(n, 'y', t, r2(it.pos0.y + b.y - a.y));
    }
  });
}

/**
 * Join: makes one path of the two selected open paths, connecting their nearest ends (ends that
 * touch become one point; otherwise a straight line links them). If the other two ends touch as
 * well, the path closes. The first selected layer keeps its look; the second is removed.
 */
export function joinSelectedPaths(): void {
  const st = getState();
  const [idA, idB] = st.selectedIds;
  const A = idA ? lookupNode(st.project.nodes, idA) : null, B = idB ? lookupNode(st.project.nodes, idB) : null;
  const shA = A ? shapeAt(structuredCloneEditable(A), st.time) : null, shB = B ? shapeAt(structuredCloneEditable(B), st.time) : null;
  const ma = idA ? nodeEl(idA)?.getScreenCTM() : null, mb = idB ? nodeEl(idB)?.getScreenCTM() : null;
  if (st.selectedIds.length !== 2 || !A || !B || !shA || !shB || !ma || !mb || shA.closed || shB.closed || shA.points.length < 2 || shB.points.length < 2) {
    showToast('Select two open paths to join them.');
    return;
  }
  // B's points in A's coordinates.
  const m = ma.inverse().multiply(mb);
  const mapV = (v: { x: number; y: number }) => { const q = new DOMPoint(v.x, v.y).matrixTransform(m); return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 }; };
  type P = (typeof shA.points)[number];
  const mapP = (p: P): P => ({ ...p, ...mapV(p), ...(p.in ? { in: mapV(p.in) } : {}), ...(p.out ? { out: mapV(p.out) } : {}) });
  const rev = (pts: P[]): P[] => [...pts].reverse().map((p) => { const q: P = { ...p }; delete q.in; delete q.out; if (p.out) q.in = p.out; if (p.in) q.out = p.in; return q; });
  let a = shA.points.map((p) => ({ ...p })), b = shB.points.map(mapP);
  const d = (u: P, v: P) => Math.hypot(u.x - v.x, u.y - v.y);
  const combos = [
    { da: d(a[a.length - 1], b[0]), ra: false, rb: false },
    { da: d(a[a.length - 1], b[b.length - 1]), ra: false, rb: true },
    { da: d(a[0], b[0]), ra: true, rb: false },
    { da: d(a[0], b[b.length - 1]), ra: true, rb: true },
  ].sort((x, y) => x.da - y.da)[0];
  if (combos.ra) a = rev(a);
  if (combos.rb) b = rev(b);
  const touch = (u: P, v: P) => d(u, v) < 0.75;
  let pts: P[];
  if (touch(a[a.length - 1], b[0])) {
    const j: P = { ...a[a.length - 1] };
    delete j.out;
    if (b[0].out) j.out = b[0].out;
    pts = [...a.slice(0, -1), j, ...b.slice(1)];
  } else pts = [...a, ...b];
  let closed = false;
  if (pts.length > 2 && touch(pts[0], pts[pts.length - 1])) {
    const last = pts.pop()!;
    if (last.in) pts[0] = { ...pts[0], in: last.in };
    closed = true;
  }
  edit((p) => {
    const n = findNode(p.nodes, idA);
    if (!n || !ensureEditablePoints(n)) return;
    withShapeAt(n, st.time, (sh) => { sh.points = pts; sh.closed = closed; });
    delete n.widthProfile;
    removeNode(p.nodes, idB);
  });
  setUi({ selectedId: idA, selectedPoints: [], selectedKeys: [] });
}

function structuredCloneEditable<T extends Parameters<typeof ensureEditablePoints>[0]>(n: T): T {
  const c = structuredClone(n);
  ensureEditablePoints(c);
  return c;
}

/** Puts a layer's pivot at a spot of its own frame: fx, fy are 0 (left / top), 0.5 (middle) or 1 (right / bottom). */
export function setPivotToFrame(id: string, fx: number, fy: number): void {
  const el = nodeEl(id) as SVGGraphicsElement | null;
  let b: DOMRect | null = null;
  try { b = el?.getBBox() ?? null; } catch { b = null; }
  if (!b) { showToast('Could not measure this layer. Make sure it is visible.'); return; }
  setPivotLocal(id, { x: b.x + b.width * fx, y: b.y + b.height * fy });
}

/**
 * Point select: moves the selected points of the selected path by (dx, dy) artboard pixels.
 * Arcs touching them stay round. One undo step per press.
 */
export function nudgePoints(dx: number, dy: number): boolean {
  const s = getState();
  const id = s.selectedId;
  if (s.tool !== 'direct' || !id || !s.selectedPoints.length) return false;
  const node = lookupNode(s.project.nodes, id);
  const shape = node ? shapeAt(node, s.time) : null;
  const el = nodeEl(id)?.querySelector(':scope > path, :scope > g > path') as SVGGraphicsElement | null;
  const m = el?.getScreenCTM(), art = artboardEl()?.getScreenCTM();
  if (!shape || !m || !art) return false;
  // Artboard pixels → screen → the path's own units (zoom, rotation and layer transforms).
  const sx = art.a * dx + art.c * dy, sy = art.b * dx + art.d * dy;
  const inv = m.inverse();
  const lx = inv.a * sx + inv.c * sy, ly = inv.b * sx + inv.d * sy;
  const sel = s.selectedPoints;
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (!n) return;
    withShapeAt(n, s.time, (sh) => {
      const original = sh.points.map((q) => ({ ...q }));
      const moved = original.map((q) => ({ ...q }));
      for (const i of sel) {
        const q = moved[i];
        if (!q) continue;
        q.x = Math.round((q.x + lx) * 100) / 100; q.y = Math.round((q.y + ly) * 100) / 100;
        if (q.in) q.in = { x: q.in.x + lx, y: q.in.y + ly };
        if (q.out) q.out = { x: q.out.x + lx, y: q.out.y + ly };
      }
      sh.points = reshapeArcs(original, moved, sh.closed, sel);
    });
  });
  return true;
}
