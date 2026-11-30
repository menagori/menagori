// The box everything drawn covers over the whole animation (Fit to content on the artboard).
// Measured on the draw list, so it is what every export draws: curves by their real extremes,
// strokes with their caps and corners, text, blur and shadows, masks cutting things off.
// See docs/editor-ui.md → Artboard.

import { IDENTITY, drawList, layerMatrix, mulMat } from './drawList';
import type { DrawItem, DrawShape, DrawText, Mat2D } from './drawList';
import { shapeOutline } from './drawGeometry';
import { flatten } from './flatten';
import { DEFAULT_CAP, DEFAULT_JOIN } from './strokes';
import { letterAdvances } from './textMeasure';
import { checkTimes } from './visualCheck';
import type { Project, Vec } from './types';

export interface Box { x0: number; y0: number; x1: number; y1: number }

const apply = (m: Mat2D, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
/** The most the matrix stretches any direction (a stroke's half width grows by this much at most). */
const maxScale = (m: Mat2D) => {
  const t = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] + m[3] * m[3];
  const d = m[0] * m[3] - m[1] * m[2];
  return Math.sqrt((t + Math.sqrt(Math.max(0, t * t - 4 * d * d))) / 2);
};
const union = (a: Box | null, b: Box | null): Box | null => (!a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const grow = (b: Box | null, r: number): Box | null => (b ? { x0: b.x0 - r, y0: b.y0 - r, x1: b.x1 + r, y1: b.y1 + r } : null);
const shift = (b: Box | null, dx: number, dy: number): Box | null => (b ? { x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy } : null);
const around = (pts: Vec[]): Box | null => {
  if (!pts.length) return null;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of pts) { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); }
  return b;
};
const painted = (c: string | undefined) => !!c && c !== 'none' && c !== 'transparent';

function shapeBox(it: DrawShape, m: Mat2D): Box | null {
  const p = it.props;
  const fillOn = painted(p.fill) && (p.fillOpacity ?? 1) > 0.0005;
  const strokeOn = painted(p.stroke) && p.strokeWidth > 0 && p.draw > 0.0001;
  if (!fillOn && !strokeOn) return null;
  // Curves flattened finely: their real extremes, not their handles.
  const cap = it.node.strokeStyle?.cap ?? DEFAULT_CAP, join = it.node.strokeStyle?.join ?? DEFAULT_JOIN;
  // A piece with no size draws nothing (a width stroke barely drawn on leaves one), unless a
  // stroke with round or square ends turns it into a dot.
  const dot = strokeOn && cap !== 'butt';
  const lines = flatten(shapeOutline(it), 0.05).filter((l) => dot || l.points.some((q) => q.x !== l.points[0].x || q.y !== l.points[0].y));
  const pts: Vec[] = [];
  for (const l of lines) for (const q of l.points) pts.push(apply(m, q));
  let box = around(pts);
  if (!box || !strokeOn) return box;
  const hw = (p.strokeWidth / 2) * maxScale(m);
  box = grow(box, cap === 'square' ? hw * Math.SQRT2 : hw);
  // Sharp corners: a mitre reaches past the corner (up to SVG's limit of 4 half widths).
  if (join === 'miter') {
    for (const l of lines) {
      const P = l.points.map((q) => apply(m, q));
      const n = P.length;
      for (let i = 0; i < n; i++) {
        if (!l.closed && (i === 0 || i === n - 1)) continue;
        const a = P[(i - 1 + n) % n], c = P[i], b = P[(i + 1) % n];
        const u = { x: a.x - c.x, y: a.y - c.y }, v = { x: b.x - c.x, y: b.y - c.y };
        const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
        if (lu < 1e-9 || lv < 1e-9) continue;
        const cos = Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / (lu * lv)));
        const half = Math.acos(cos) / 2;
        if (half < 1e-6) continue;
        const ratio = 1 / Math.sin(half);
        if (ratio > 4) continue; // past the limit SVG draws a bevel, inside hw already
        const dir = { x: -(u.x / lu + v.x / lv), y: -(u.y / lu + v.y / lv) };
        const ld = Math.hypot(dir.x, dir.y);
        if (ld < 1e-9) continue;
        const tip = { x: c.x + (dir.x / ld) * hw * ratio, y: c.y + (dir.y / ld) * hw * ratio };
        box = union(box, { x0: tip.x, y0: tip.y, x1: tip.x, y1: tip.y });
      }
    }
  }
  return box;
}

/** Text: its letters' advances across, ascent and descent up and down (or each letter along its path). */
function textBox(it: DrawText, m: Mat2D): Box | null {
  const g = it.node.geom;
  const text = g.text ?? '';
  if (!text.trim()) return null;
  const size = g.fontSize ?? 16;
  const font = { family: g.fontFamily ?? 'sans-serif', size, weight: g.fontWeight ?? 400 };
  const { advance } = letterAdvances(text, font, g.letterSpacing ?? 0);
  const up = size * 0.95, down = size * 0.3;
  const sw = painted(it.props.stroke) ? it.props.strokeWidth / 2 : 0;
  if (it.along) {
    const pts: Vec[] = [];
    it.along.x.forEach((x, i) => { const r = Math.max(size, advance[i] ?? size); for (const p of [{ x: x - r, y: it.along!.y[i] - r }, { x: x + r, y: it.along!.y[i] + r }]) pts.push(apply(m, p)); });
    return grow(around(pts), sw * maxScale(m));
  }
  const w = advance.reduce((s, a) => s + a, 0);
  const x = g.x ?? 0, y = g.y ?? 0;
  const x0 = g.textAnchor === 'middle' ? x - w / 2 : g.textAnchor === 'end' ? x - w : x;
  const corners = [{ x: x0, y: y - up }, { x: x0 + w, y: y - up }, { x: x0, y: y + down }, { x: x0 + w, y: y + down }].map((p) => apply(m, p));
  return grow(around(corners), sw * maxScale(m));
}

function itemsBox(items: DrawItem[], m: Mat2D): Box | null {
  let b: Box | null = null;
  for (const it of items) b = union(b, itemBox(it, m));
  return b;
}

function itemBox(it: DrawItem, m: Mat2D): Box | null {
  switch (it.kind) {
    case 'shape': return shapeBox(it, m);
    case 'text': return textBox(it, m);
    case 'fade': case 'tint': return itemsBox(it.body, m);
    // A Gaussian blur shows to about three standard deviations (radius / 2 each).
    case 'blur': return grow(itemsBox(it.body, m), 1.5 * it.radius * maxScale(m));
    case 'masked': {
      const body = itemsBox(it.body, m);
      if (it.invert || !body) return body;
      const mask = itemsBox(it.mask, m);
      if (!mask) return null;
      const x0 = Math.max(body.x0, mask.x0), y0 = Math.max(body.y0, mask.y0), x1 = Math.min(body.x1, mask.x1), y1 = Math.min(body.y1, mask.y1);
      return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
    }
    case 'layer': {
      if (it.opacity <= 0.0001) return null;
      const b = itemsBox(it.body, mulMat(m, layerMatrix(it)));
      if (!b || !it.shadow || it.shadow.opacity <= 0) return b;
      // The shadow: the layer moved by its offset (in the parent's space), softened.
      const off = { x: m[0] * it.shadow.x + m[2] * it.shadow.y, y: m[1] * it.shadow.x + m[3] * it.shadow.y };
      return union(b, grow(shift(b, off.x, off.y), 1.5 * it.shadow.blur * maxScale(m)));
    }
  }
}

/** What is drawn at time t (null when nothing is). */
export function drawnBox(project: Project, t: number): Box | null {
  return itemsBox(drawList(project, t).items, IDENTITY);
}

/**
 * The box everything covers over the whole animation: every keyframe, the middle between keys
 * and an even spread of moments (a still: its one picture). Null when nothing is drawn.
 */
export function contentBox(project: Project): Box | null {
  const still = project.mode === 'still';
  // The very end too: an animation that plays once stays on its last frame.
  const times = still ? [0] : [...checkTimes(project, project, 240, Math.max(1, Math.min(120, Math.round(project.duration * project.fps)))), project.duration];
  let b: Box | null = null;
  for (const t of times) b = union(b, drawnBox(project, t));
  return b && Number.isFinite(b.x0) && b.x1 > b.x0 && b.y1 > b.y0 ? b : null;
}

/** The artboard size and the move that fit the content with `margin` round it (whole pixels, 16 to 8192). */
export function fitPlan(project: Project, margin = 0): { width: number; height: number; dx: number; dy: number } | null {
  const b = contentBox(project);
  if (!b) return null;
  const m = Math.max(0, margin);
  const x0 = Math.floor(b.x0), y0 = Math.floor(b.y0), x1 = Math.ceil(b.x1), y1 = Math.ceil(b.y1);
  const w = x1 - x0 + 2 * m, h = y1 - y0 + 2 * m;
  const width = Math.min(8192, Math.max(16, w)), height = Math.min(8192, Math.max(16, h));
  // Smaller than the smallest artboard: centred in it.
  return { width, height, dx: -x0 + m + Math.round((width - w) / 2), dy: -y0 + m + Math.round((height - h) / 2) };
}

/** Each layer's box on the artboard at time t (groups and the layers inside them), by id. */
export function layerBoxes(project: Project, t: number): Map<string, Box> {
  const out = new Map<string, Box>();
  const visit = (items: DrawItem[], m: Mat2D) => {
    for (const it of items) {
      if (it.kind === 'layer') {
        const b = itemBox(it, m);
        if (b) out.set(it.id, b);
        visit(it.body, mulMat(m, layerMatrix(it)));
      } else if ('body' in it && Array.isArray(it.body)) visit(it.body, m);
    }
  };
  visit(drawList(project, t).items, IDENTITY);
  return out;
}
