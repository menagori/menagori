import { flushSync } from 'react-dom';
import { forceLive, pictureBox, pictureOf } from './pictures';
// Resize and rotate handles of the Select tool. Works on the rendered artboard (DOM matrices),
// so groups, rotated layers and imported transforms all resize correctly.

import { ownProps, resolveProps } from '../core/interpolate';
import { setPropValue } from '../core/keyframes';
import { apply, conjugate, followAnchor, inv, mul, scaleAbout, transformGeometry } from '../core/transformGeom';
import type { Mat } from '../core/transformGeom';
import { findNode, replaceNode, walk, lookupNode } from '../core/tree';
import type { Project, SceneNode, Vec } from '../core/types';
import { beginGesture, edit, getState, restoreDuringGesture, setUi, showToast } from '../state/store';
import { duplicateInPlace } from '../state/actions';
import { nodeEl, screenBox, union } from './measure';
import { buildSnapper } from './snapping';
import type { Box } from './measure';

/** The selection frame: a box in frame coordinates and the matrix from frame to screen. */
export interface Frame {
  F: Mat;
  box: { x: number; y: number; w: number; h: number };
}

const toMat = (m: DOMMatrix): Mat => [m.a, m.b, m.c, m.d, m.e, m.f];

/** One layer: its own (rotated) box. Several: the screen box around them all. */
export function measureFrame(ids: string[]): Frame | null {
  if (ids.length === 1) {
    const el = nodeEl(ids[0]);
    // A group drawn as a picture: the frame of its outlines' box, in the picture's units.
    const pic = el ? pictureOf(el) : null;
    const pm = pic?.getScreenCTM();
    if (pic && pm) {
      const b = pictureBox(pic);
      if (b.w > 0 || b.h > 0) return { F: toMat(pm), box: b };
    }
    const ctm = el?.getScreenCTM();
    if (el && ctm) {
      try {
        const b = el.getBBox();
        if (b.width > 0 || b.height > 0) return { F: toMat(ctm), box: { x: b.x, y: b.y, w: b.width, h: b.height } };
      } catch { /* not rendered */ }
    }
  }
  const boxes = ids.map((id) => { const el = nodeEl(id); return el ? screenBox(el) : null; }).filter(Boolean) as Box[];
  const u = union(boxes);
  if (!u) return null;
  return { F: [1, 0, 0, 1, 0, 0], box: { x: u.left, y: u.top, w: u.right - u.left, h: u.bottom - u.top } };
}

/** The element that draws a layer's outline (its points are in this element's coordinates). */
function drawEl(id: string): SVGGraphicsElement | null {
  const el = nodeEl(id);
  return (el?.querySelector(':scope > :is(path, rect, ellipse, text, polygon, polyline, line), :scope > g:not([data-node-id]) > :is(path, rect, ellipse, text)') as SVGGraphicsElement | null) ?? null;
}

interface Leaf { id: string; geom: Mat; node: Mat }

/** Every drawable layer inside the selection, with the matrices to reach it from the screen. */
function leavesOf(ids: string[]): Leaf[] {
  const s = getState();
  const out: Leaf[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const n = lookupNode(s.project.nodes, id);
    if (!n) continue;
    walk([n], (x) => {
      if (x.type === 'group' || seen.has(x.id)) return;
      seen.add(x.id);
      const d = drawEl(x.id)?.getScreenCTM();
      const g = nodeEl(x.id)?.getScreenCTM();
      if (d && g) out.push({ id: x.id, geom: toMat(d), node: toMat(g) });
    });
  }
  return out;
}

/** Runs `apply` on fresh copies of the original layers at every pointer move (one undo step). */
function liveEdit(ids: string[], run: (nodes: SceneNode[], originals: Map<string, SceneNode>) => void) {
  const originals = new Map<string, SceneNode>();
  for (const id of ids) {
    const n = lookupNode(getState().project.nodes, id);
    if (n) originals.set(id, structuredClone(n));
  }
  let began = false;
  return () => {
    if (!began) { beginGesture(); began = true; }
    edit((p) => {
      for (const o of originals.values()) replaceNode(p.nodes, structuredClone(o));
      run(p.nodes, originals);
    }, { history: false, only: [...originals.keys()] });
  };
}

export type DragLabel = { x: number; y: number; text: string; lines?: { x?: number; y?: number } } | null;

/**
 * Resize from handle (hx, hy) ∈ {0, 0.5, 1}². Shift keeps proportions, Alt resizes from the centre.
 * The outline itself changes; Scale, stroke width and corner radii stay as they are.
 */
export function startResize(e: PointerEvent, ids: string[], frame: Frame, hx: number, hy: number, onLabel: (l: DragLabel) => void): void {
  const { F, box } = frame;
  const Fi = inv(F);
  // A group drawn as a picture (ui/pictures.ts) has no layers on screen to measure: while
  // dragging, the selection is only stretched on screen; on letting go the groups are drawn live
  // and the layers inside change once.
  const pictured = ids.some((id) => { const el = nodeEl(id); return !!el && !!pictureOf(el); });
  let leaves = pictured ? [] : leavesOf(ids);
  if (!pictured && !leaves.length) return;
  const shown = pictured ? (ids.map(nodeEl).filter(Boolean) as SVGGraphicsElement[]) : [];
  const shownT = shown.map((el) => el.getAttribute('transform'));
  const shownP = shown.map((el) => { const m = (el.parentNode as SVGGraphicsElement | null)?.getScreenCTM?.(); return m ? toMat(m) : null; });
  let moved = false;
  const toFrame = (cx: number, cy: number) => apply(Fi, { x: cx, y: cy });
  const H = { x: box.x + hx * box.w, y: box.y + hy * box.h };
  const p0 = toFrame(e.clientX, e.clientY);
  const grab = { x: H.x - p0.x, y: H.y - p0.y }; // keep the handle under the pointer where it was grabbed
  let failed = false;
  // Artboard units per frame unit, for the size label.
  const art = (document.querySelector('svg.artboard') as SVGGraphicsElement | null)?.getScreenCTM();
  const artInv: Mat | null = art ? inv(toMat(art)) : null;
  const sizeIn = (a: Vec, b: Vec) => { if (!artInv) return 0; const p = apply(artInv, apply(F, a)), q = apply(artInv, apply(F, b)); return Math.hypot(q.x - p.x, q.y - p.y); };

  let cur: { sx: number; sy: number; O: Vec } = { sx: 1, sy: 1, O: { x: 0, y: 0 } };
  const run = liveEdit(ids, (nodes) => {
    const M = mul(F, mul(scaleAbout(cur.sx, cur.sy, cur.O.x, cur.O.y), Fi)); // screen space
    for (const leaf of leaves) {
      const n = findNode(nodes, leaf.id);
      if (!n) continue;
      if (!transformGeometry(n, conjugate(M, leaf.geom))) { failed = true; continue; }
      followAnchor(n, conjugate(M, leaf.node));
    }
  });

  // Snap the dragged handle to guides, grid and other layers (straight frames only; ⌘/Ctrl turns it off).
  const straight = Math.abs(F[1]) < 1e-6 && Math.abs(F[2]) < 1e-6;
  const snapper = straight ? buildSnapper(ids) : null;
  const target = e.target as Element;
  target.setPointerCapture?.(e.pointerId);
  const move = (ev: PointerEvent) => {
    let p = toFrame(ev.clientX, ev.clientY);
    p.x += grab.x; p.y += grab.y;
    let lines: { x?: number; y?: number } | undefined;
    if (snapper && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey) {
      const hs = apply(F, p);
      const r = snapper.point(hs.x, hs.y);
      const q = apply(Fi, { x: hx === 0.5 ? hs.x : r.x, y: hy === 0.5 ? hs.y : r.y });
      p = q;
      lines = { x: hx === 0.5 ? undefined : r.lineX, y: hy === 0.5 ? undefined : r.lineY };
    }
    const centre = ev.altKey;
    const O = centre ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : { x: box.x + (1 - hx) * box.w, y: box.y + (1 - hy) * box.h };
    let sx = hx === 0.5 || box.w < 1e-6 ? 1 : (p.x - O.x) / (H.x - O.x);
    let sy = hy === 0.5 || box.h < 1e-6 ? 1 : (p.y - O.y) / (H.y - O.y);
    if (ev.shiftKey) {
      const k = hx === 0.5 ? sy : hy === 0.5 ? sx : Math.max(sx, sy);
      sx = box.w < 1e-6 ? 1 : k; sy = box.h < 1e-6 ? 1 : k;
    }
    // No flipping, and never smaller than one unit.
    sx = Math.max(sx, box.w > 1e-6 ? 1 / box.w : 1);
    sy = Math.max(sy, box.h > 1e-6 ? 1 / box.h : 1);
    cur = { sx, sy, O };
    moved = true;
    if (pictured) {
      const M = mul(F, mul(scaleAbout(sx, sy, O.x, O.y), Fi));
      shown.forEach((el, i) => {
        const pm = shownP[i];
        if (!pm) return;
        const local = mul(inv(pm), mul(M, pm));
        el.setAttribute('transform', `matrix(${local.join(' ')})${shownT[i] ? ` ${shownT[i]}` : ''}`);
      });
    } else run();
    const w = sizeIn({ x: box.x, y: box.y }, { x: box.x + box.w * sx, y: box.y });
    const h = sizeIn({ x: box.x, y: box.y }, { x: box.x, y: box.y + box.h * sy });
    onLabel({ x: ev.clientX, y: ev.clientY, text: `${Math.round(w)} × ${Math.round(h)}`, lines });
  };
  const up = () => {
    target.removeEventListener('pointermove', move as EventListener);
    target.removeEventListener('pointerup', up);
    onLabel(null);
    if (pictured) {
      shown.forEach((el, i) => { if (shownT[i] === null) el.removeAttribute('transform'); else el.setAttribute('transform', shownT[i]!); });
      if (moved) {
        const release = flushSync(() => forceLive(ids));
        leaves = leavesOf(ids);
        if (leaves.length) run();
        release();
      }
    }
    if (failed) showToast('Some layers could not be resized (paths menagori cannot edit as points).');
  };
  target.addEventListener('pointermove', move as EventListener);
  target.addEventListener('pointerup', up);
}

/**
 * Rotate with the knob. One layer turns around its pivot; several turn together around their
 * common centre. Shift snaps to 15°. Animated rotation gets a keyframe at the playhead. Alt turns
 * copies instead (the originals stay as they were): Alt can go down or up at any time during the
 * drag, like Alt-drag with Select, and it is all one undo step.
 */
export function startRotate(e: PointerEvent, ids: string[], frame: Frame, onLabel: (l: DragLabel) => void): void {
  const s = getState();
  const t = s.time;
  const single = ids.length === 1;
  const items = ids.map((id) => {
    const n = lookupNode(s.project.nodes, id);
    const g = nodeEl(id);
    const ctm = g?.getScreenCTM();
    const parent = (g?.parentNode as SVGGraphicsElement | null)?.getScreenCTM?.();
    if (!n || !ctm || !parent) return null;
    const pivot = apply(toMat(ctm), n.anchor);
    return { id, rot0: ownProps(n, t).rotation, pos0: resolveProps(n, t), pivot, parentInv: inv(toMat(parent)) };
  }).filter(Boolean) as { id: string; rot0: number; pos0: { x: number; y: number }; pivot: Vec; parentInv: Mat }[];
  if (!items.length) return;
  const { F, box } = frame;
  const C = single ? items[0].pivot : apply(F, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
  const a0 = Math.atan2(e.clientY - C.y, e.clientX - C.x);
  let delta = 0;
  const r2 = (n: number) => Math.round(n * 100) / 100;

  // What turns: the layers themselves, or (Alt) their copies. original id → the layer that turns,
  // and that layer as it was when the drag (or the copying) began.
  let began = false;
  let startProject: Project | null = null;
  let copying = false;
  let turning = new Map(items.map((it) => [it.id, it.id]));
  let before = new Map<string, SceneNode>();
  const remember = () => {
    before = new Map();
    for (const id of turning.values()) { const n = lookupNode(getState().project.nodes, id); if (n) before.set(id, structuredClone(n)); }
  };
  const setCopying = (on: boolean) => {
    if (began && on === copying) return;
    if (!began) { beginGesture(); began = true; startProject = getState().project; }
    else restoreDuringGesture(startProject!); // the originals as they were, earlier copies gone
    copying = on;
    if (on) {
      setUi({ selectedIds: ids, selectedId: ids[ids.length - 1] ?? null });
      const made = duplicateInPlace(); // copy id → original id
      turning = new Map([...made].map(([copy, orig]) => [orig, copy]));
    } else {
      turning = new Map(items.map((it) => [it.id, it.id]));
      setUi({ selectedIds: ids, selectedId: ids[ids.length - 1] ?? null, selectedKeys: [] });
    }
    remember();
  };
  const run = () => {
    const rad = (delta * Math.PI) / 180;
    edit((p) => {
      for (const o of before.values()) replaceNode(p.nodes, structuredClone(o));
      for (const it of items) {
        const n = findNode(p.nodes, turning.get(it.id) ?? it.id);
        if (!n) continue;
        setPropValue(n, 'rotation', t, r2(it.rot0 + delta));
        if (single) continue;
        // Swing the layer's pivot around the common centre.
        const dx = it.pivot.x - C.x, dy = it.pivot.y - C.y;
        const to = { x: C.x + dx * Math.cos(rad) - dy * Math.sin(rad), y: C.y + dx * Math.sin(rad) + dy * Math.cos(rad) };
        const a = apply(it.parentInv, it.pivot), b = apply(it.parentInv, to);
        if (Math.abs(b.x - a.x) > 1e-6) setPropValue(n, 'x', t, r2(it.pos0.x + b.x - a.x));
        if (Math.abs(b.y - a.y) > 1e-6) setPropValue(n, 'y', t, r2(it.pos0.y + b.y - a.y));
      }
    }, { history: false, only: [...before.keys()] });
  };
  const target = e.target as Element;
  target.setPointerCapture?.(e.pointerId);
  let last: Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey'> | null = null;
  type Ptr = Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey'>;
  const move = (ev: Ptr) => {
    last = { clientX: ev.clientX, clientY: ev.clientY, shiftKey: ev.shiftKey, altKey: ev.altKey };
    let d = ((Math.atan2(ev.clientY - C.y, ev.clientX - C.x) - a0) * 180) / Math.PI;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    if (ev.shiftKey) d = single ? Math.round((items[0].rot0 + d) / 15) * 15 - items[0].rot0 : Math.round(d / 15) * 15;
    // Keep turning past ±180° smoothly.
    const prev = delta;
    while (d - prev > 180) d -= 360;
    while (d - prev < -180) d += 360;
    delta = d;
    setCopying(ev.altKey);
    run();
    const shown = single ? items[0].rot0 + delta : delta;
    onLabel({ x: ev.clientX, y: ev.clientY, text: `${Math.round(shown * 10) / 10}°${copying ? ' copy' : ''}` });
  };
  const onMove = (ev: Event) => move(ev as PointerEvent);
  // Alt pressed or let go while the pointer stands still switches too.
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Alt') return;
    ev.preventDefault(); // Windows: a lone Alt would open the browser's menu bar
    if (began && last) move({ ...last, altKey: ev.type === 'keydown' });
  };
  const up = () => {
    target.removeEventListener('pointermove', onMove);
    target.removeEventListener('pointerup', up);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keyup', onKey);
    onLabel(null);
  };
  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', up);
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
}
