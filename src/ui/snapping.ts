// Snapping for moving, resizing and drawing: to ruler guides, the grid, the artboard, and other
// layers' edges, centres and points. Everything is measured on screen at the start of a gesture.

import { shapeAt } from '../core/keyframes';
import { guideFor, isFixed, projectOnto } from '../core/assistants';
import { walk, lookupNode } from '../core/tree';
import { activeAssistantOf, getState } from '../state/store';
import { artboardEl, screenBox } from './measure';

export const SNAP_PX = 6;

export interface PointSnap {
  x: number;
  y: number;
  /** Screen x / y of the line (or point) that was snapped to, for drawing a guide. */
  lineX?: number;
  lineY?: number;
}

export interface BoxSnap {
  dx: number;
  dy: number;
  lineX?: number;
  lineY?: number;
}

export interface Snapper {
  /**
   * Snaps one screen point (drawing, point editing, resize handles). `anchor` (artboard units):
   * the previous point of a pen path, so a parallel or concentric assistant can guide the next one.
   */
  point(x: number, y: number, anchor?: { x: number; y: number }): PointSnap;
  /** Shifts so that one of the given screen x's / y's (box edges and centre) lands on a line. */
  box(xs: number[], ys: number[]): BoxSnap;
}

const NONE: Snapper = {
  point: (x, y) => ({ x, y }),
  box: () => ({ dx: 0, dy: 0 }),
};

/**
 * Builds a snapper from the current screen. `exclude`: layer ids that are being moved or edited
 * (they, their children and their groups are not snap targets). `points`: also snap to layer points.
 */
export function buildSnapper(exclude: string[], points = true): Snapper {
  const s = getState();
  const prefs = s.canvasPrefs;
  // Snapping works along screen lines, so it is off while the canvas is rotated.
  if (!prefs.snap || s.viewRotation) return NONE;
  const art = artboardEl();
  const ctm = art?.getScreenCTM();
  if (!art || !ctm) return NONE;
  const xs: number[] = [];
  const ys: number[] = [];
  const pts: { x: number; y: number }[] = [];

  if (prefs.snapGuides && prefs.rulers) {
    for (const g of s.project.guides ?? []) {
      if (g.axis === 'x') xs.push(ctm.e + g.pos * ctm.a);
      else ys.push(ctm.f + g.pos * ctm.d);
    }
  }
  if (prefs.snapLayers) {
    const ab = screenBox(art);
    if (ab) { xs.push(ab.left, (ab.left + ab.right) / 2, ab.right); ys.push(ab.top, (ab.top + ab.bottom) / 2, ab.bottom); }
    // Every layer element once (a lookup per layer would search the whole drawing each time).
    const els = new Map<string, Element>();
    art.querySelectorAll('[data-node-id]').forEach((el) => { const id = el.getAttribute('data-node-id'); if (id && !els.has(id)) els.set(id, el); });
    // Not snap targets: the layers being edited, what is inside them, and the groups around them.
    const excluded = new Set(exclude.map((id) => els.get(id)).filter(Boolean) as Element[]);
    const around = new Set<Element>();
    for (const x of excluded) for (let a = x.parentElement?.closest('[data-node-id]'); a; a = a.parentElement?.closest('[data-node-id]')) around.add(a);
    const skip = (el: Element) => {
      if (around.has(el)) return true;
      for (let a: Element | null = el; a; a = a.parentElement?.closest('[data-node-id]') ?? null) if (excluded.has(a)) return true;
      return false;
    };
    // Only what is on screen can be snapped to (the pointer is on screen): with thousands of
    // layers, measuring the rest is most of the work.
    const wrap = art.parentElement?.getBoundingClientRect();
    const M = 40;
    const onScreen = (b: { left: number; top: number; right: number; bottom: number }) =>
      !wrap || (b.right >= wrap.left - M && b.left <= wrap.right + M && b.bottom >= wrap.top - M && b.top <= wrap.bottom + M);
    const shown = new Set<Element>();
    for (const el of els.values()) {
      if (skip(el)) continue;
      const b = screenBox(el);
      if (!b || !onScreen(b)) continue;
      shown.add(el);
      xs.push(b.left, (b.left + b.right) / 2, b.right);
      ys.push(b.top, (b.top + b.bottom) / 2, b.bottom);
    }
    if (points) {
      walk(s.project.nodes, (n) => {
        if (n.hidden || n.type === 'group' || n.type === 'text') return;
        const el = els.get(n.id);
        if (!el || !shown.has(el)) return;
        const draw = el.querySelector(':scope > :is(path, rect, ellipse), :scope > g:not([data-node-id]) > :is(path, rect, ellipse)') as SVGGraphicsElement | null;
        const m = draw?.getScreenCTM();
        if (!m) return;
        const add = (x: number, y: number) => { const q = new DOMPoint(x, y).matrixTransform(m); pts.push({ x: q.x, y: q.y }); };
        const sh = shapeAt(n, s.time);
        if (sh) for (const p of sh.points) add(p.x, p.y);
        else if (n.type === 'ellipse') {
          const g = n.geom, cx = g.cx ?? 0, cy = g.cy ?? 0, rx = g.rx ?? 0, ry = g.ry ?? 0;
          add(cx, cy); add(cx - rx, cy); add(cx + rx, cy); add(cx, cy - ry); add(cx, cy + ry);
        } else if (n.type === 'rect') {
          const g = n.geom, x = g.x ?? 0, y = g.y ?? 0, w = g.width ?? 0, h = g.height ?? 0;
          add(x, y); add(x + w, y); add(x + w, y + h); add(x, y + h);
        }
      });
    }
  }
  // The active drawing assistant: points (pen, shapes, point editing) land on a ruler or circle
  // nearby; with a parallel or concentric one, pen points land on the line or circle through the
  // previous point.
  const active = points && s.tool !== 'assistant' ? activeAssistantOf(s) : null;
  const inv = active ? ctm.inverse() : null;
  const grid = prefs.grid && prefs.snapGrid ? s.toolOptions.gridSize : 0;
  const gridX = (v: number) => ctm.e + Math.round((v - ctm.e) / (grid * ctm.a)) * grid * ctm.a;
  const gridY = (v: number) => ctm.f + Math.round((v - ctm.f) / (grid * ctm.d)) * grid * ctm.d;

  const nearest = (v: number, lines: number[], g: ((v: number) => number) | null) => {
    let best: number | undefined;
    let bestD = SNAP_PX + 1e-9;
    for (const l of lines) { const d = Math.abs(l - v); if (d < bestD) { bestD = d; best = l; } }
    if (g) { const l = g(v); const d = Math.abs(l - v); if (d < bestD) { bestD = d; best = l; } }
    return best;
  };

  return {
    point(x, y, anchor) {
      let bestP: { x: number; y: number } | null = null;
      let bestD = SNAP_PX * 1.5;
      for (const p of pts) { const d = Math.hypot(p.x - x, p.y - y); if (d < bestD) { bestD = d; bestP = p; } }
      if (bestP) return { x: bestP.x, y: bestP.y, lineX: bestP.x, lineY: bestP.y };
      if (inv && active) {
        const guide = isFixed(active) ? guideFor(active, active.a) : anchor ? guideFor(active, anchor) : null;
        if (guide) {
          const q = new DOMPoint(x, y).matrixTransform(inv);
          const pr = projectOnto(guide, q);
          const sp = new DOMPoint(pr.x, pr.y).matrixTransform(ctm);
          // A parallel or concentric guide pulls from further away: it is aimed at on purpose.
          const reach = isFixed(active) ? SNAP_PX * 1.5 : SNAP_PX * 4;
          if (Math.hypot(sp.x - x, sp.y - y) < reach) return { x: sp.x, y: sp.y };
        }
      }
      const lx = nearest(x, xs, grid ? gridX : null);
      const ly = nearest(y, ys, grid ? gridY : null);
      return { x: lx ?? x, y: ly ?? y, lineX: lx, lineY: ly };
    },
    box(bx, by) {
      const pick = (vals: number[], lines: number[], g: ((v: number) => number) | null) => {
        let best: { d: number; line: number } | null = null;
        for (const v of vals) {
          const l = nearest(v, lines, g);
          if (l !== undefined && (!best || Math.abs(l - v) < Math.abs(best.d))) best = { d: l - v, line: l };
        }
        return best;
      };
      const px = pick(bx, xs, grid ? gridX : null);
      const py = pick(by, ys, grid ? gridY : null);
      return { dx: px?.d ?? 0, dy: py?.d ?? 0, lineX: px?.line, lineY: py?.line };
    },
  };
}

/** Ids whose layers should not be snap targets while editing `id` (just the layer itself). */
export const selfOnly = (id: string | null) => (id && lookupNode(getState().project.nodes, id) ? [id] : []);
