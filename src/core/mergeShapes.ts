// Animated SVG export: neighbouring layers painted the same way become one <path>.
// The project is not changed; only the file gets smaller. Rules that keep the picture identical:
// - only layers next to each other in the stacking order, in the same group, no masks;
// - same paint (fill, stroke, stroke width and style), fully opaque, nothing drawn partly (Draw);
// - layers without animation are merged with their position, turn and scale written into the
//   outline; layers with exactly the same animation (and pivot) share it as one path;
// - with fill and stroke both, members must not overlap (a fill would otherwise cover a stroke
//   in a different order); fill-only or stroke-only overlaps are fine (the union looks the same);
// - every member's outline goes the same way round, so overlaps don't become holes.

import { layerAffine } from './stretch';
import { pointsToD, rectPoints, reversePoints, segmentCubic } from './pathPoints';
import type { Keyframe, PathPoint, SceneNode, Vec } from './types';

type Mat = [number, number, number, number, number, number];
const apply = (m: Mat, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** The static transform of a layer (as the editor draws it): translate(p) translate(a) R S translate(−a). */
function staticMatrix(n: SceneNode): Mat {
  return layerAffine(n.base.x, n.base.y, n.anchor, n.base.rotation, n.base.scale, n.base.stretch, n.base.stretchAngle);
}

const opaqueColor = (c: string) => c === 'none' || (!/^rgba|^hsla|transparent/i.test(c) && !/^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(c));

/** Keyframes without their ids (to compare animations). */
const tracksKey = (n: SceneNode) => JSON.stringify(Object.entries(n.tracks).filter(([, k]) => k?.length).sort(([a], [b]) => a.localeCompare(b)).map(([p, ks]) => [p, (ks as Keyframe[]).map((k) => ({ ...k, id: '' }))]));

const animated = (n: SceneNode) => Object.values(n.tracks).some((k) => k?.length);

/** Can this layer be merged at all? */
function eligible(n: SceneNode, masks: Set<string>): boolean {
  if (n.hidden || n.mask || masks.has(n.id) || n.children || n.type === 'text' || n.type === 'group') return false;
  if (n.widthProfile?.length || n.autoOrient || n.geom.transform || n.geom.dFrames || n.smear) return false;
  // A stretched stroke is thicker one way than the other: it can't be baked into the outline.
  if (n.base.stretch || n.tracks.stretch?.length) return false;
  if ((n.strokeStyle?.align ?? 'center') !== 'center') return false;
  const t = n.tracks;
  if (t.shape?.length || t.draw?.length || t.width?.length || t.height?.length || t.reveal?.length) return false;
  if (n.base.draw < 0.9999 || n.base.opacity < 0.9999 || n.base.fillOpacity < 0.999) return false;
  if (t.opacity?.length || t.fillOpacity?.length || t.fill?.length || t.stroke?.length) {
    // Animated paint is shared by the whole merged path: fine, as long as nothing is see-through.
    if (t.opacity?.length || t.fillOpacity?.length) return false;
  }
  if (!opaqueColor(n.base.fill) || !opaqueColor(n.base.stroke)) return false;
  if (n.type === 'path' && !n.geom.points?.length) return false; // raw imported data: left alone for now
  // Gradients sit in the layer's own coordinates: not merged.
  if (n.base.fillGradient || t.fillGradient?.length) return false;
  // Nor are slants, blurs, shadows and blend modes.
  if (n.base.skew || t.skew?.length || n.base.blur || t.blur?.length || n.shadow || n.blend) return false;
  if (n.type === 'rect' && (n.geom.rx ?? 0) !== (n.geom.ry ?? n.geom.rx ?? 0)) return false;
  return true;
}

const hasFill = (n: SceneNode) => n.base.fill !== 'none' || !!n.tracks.fill?.length;
const hasStroke = (n: SceneNode) => (n.base.stroke !== 'none' || !!n.tracks.stroke?.length) && (n.base.strokeWidth > 0 || !!n.tracks.strokeWidth?.length);

/** Outline points of a layer (rectangles as points; null for ellipses, written as arcs). */
function pointsOf(n: SceneNode): { points: PathPoint[]; closed: boolean } | null {
  const g = n.geom;
  if (n.type === 'path') return { points: g.points!, closed: !!g.closed };
  if (n.type === 'rect') return { points: rectPoints(g.x ?? 0, g.y ?? 0, g.width ?? 0, g.height ?? 0, g.rx ?? 0), closed: true };
  return null;
}

/** Signed area (positive = clockwise on screen) of a point outline, curves sampled. */
function signedArea(points: PathPoint[], closed: boolean): number {
  const poly: Vec[] = [];
  const segs = closed ? points.length : points.length - 1;
  for (let i = 0; i < segs; i++) {
    const [p0, p1, p2, p3] = segmentCubic(points, i);
    for (let k = 0; k < 8; k++) {
      const t = k / 8, u = 1 - t;
      poly.push({ x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y });
    }
  }
  if (!closed) poly.push(points[points.length - 1]);
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

interface Part { d: string; box: { x0: number; y0: number; x1: number; y1: number } }

/**
 * A layer's outline as path data, in its parent's coordinates (`bake`) or its own, going
 * clockwise when filled. Null when that can't be done exactly.
 */
function partOf(n: SceneNode, bake: boolean, filled: boolean, dashed: boolean): Part | null {
  const m: Mat = bake ? staticMatrix(n) : [1, 0, 0, 1, 0, 0];
  const s = Math.hypot(m[0], m[1]);
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (p: Vec) => { box.x0 = Math.min(box.x0, p.x); box.y0 = Math.min(box.y0, p.y); box.x1 = Math.max(box.x1, p.x); box.y1 = Math.max(box.y1, p.y); };
  if (n.type === 'ellipse') {
    const g = n.geom;
    const c = apply(m, { x: g.cx ?? 0, y: g.cy ?? 0 });
    const rx = (g.rx ?? 0) * s, ry = (g.ry ?? 0) * s;
    if (rx <= 0 || ry <= 0) return null;
    const ang = Math.atan2(m[1], m[0]);
    // Four quarter arcs, clockwise on screen from the right-hand point (browsers draw arcs just
    // like <ellipse>; half arcs would be ambiguous once the numbers are rounded).
    const deg = (ang * 180) / Math.PI;
    const loc = (lx: number, ly: number) => ({ x: c.x + lx * Math.cos(ang) - ly * Math.sin(ang), y: c.y + lx * Math.sin(ang) + ly * Math.cos(ang) });
    const P = [loc(rx, 0), loc(0, ry), loc(-rx, 0), loc(0, -ry)];
    const r = Math.max(rx, ry);
    grow({ x: c.x - r, y: c.y - r }); grow({ x: c.x + r, y: c.y + r });
    return { d: `M${P[0].x} ${P[0].y}` + [1, 2, 3, 0].map((i) => `A${rx} ${ry} ${deg} 0 1 ${P[i].x} ${P[i].y}`).join('') + 'Z', box };
  }
  const o = pointsOf(n);
  if (!o) return null;
  let pts = o.points.map((p) => {
    const q: PathPoint = { ...p, ...apply(m, p) };
    if (p.in) q.in = apply(m, p.in);
    if (p.out) q.out = apply(m, p.out);
    if (p.radius) q.radius = p.radius * s;
    return q;
  });
  if (filled && signedArea(pts, o.closed) < 0) {
    if (dashed) return null; // turning it round would move the dashes
    pts = reversePoints(pts);
  }
  for (const p of pts) { grow(p); if (p.in) grow(p.in); if (p.out) grow(p.out); }
  return { d: pointsToD(pts, o.closed, n.geom.arrow, n.base.strokeWidth * s), box };
}

const overlaps = (a: Part['box'], b: Part['box'], pad: number) => a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;

/** Ids of layers used as masks in this list. */
function maskIds(list: SceneNode[]): Set<string> {
  const s = new Set<string>();
  for (const n of list) if (n.mask) s.add(n.mask.id);
  return s;
}

/** A merged path → the layers it was made from (so the exporter can keep whichever is smaller). */
export const mergedFrom = new WeakMap<SceneNode, SceneNode[]>();

/** The list with runs of mergeable neighbours replaced by one path each. `keepApart`: layers that must stay their own (named layers while names are on). */
export function mergeSiblings(list: SceneNode[], keepApart?: (n: SceneNode) => boolean): SceneNode[] {
  const masks = maskIds(list);
  const out: SceneNode[] = [];
  let run: { n: SceneNode; part: Part }[] = [];
  let runKey = '';
  const flush = () => {
    if (run.length >= 2) {
      const first = run[0].n;
      const baked = !animated(first);
      const fm = staticMatrix(first);
      const s = baked ? Math.hypot(fm[0], fm[1]) : 1;
      const merged: SceneNode = {
        ...first,
        id: `${first.id}-merged`,
        name: run.map((r) => r.n.name).join(' + '),
        type: 'path',
        geom: { d: run.map((r) => r.part.d).join('') },
        base: baked ? { ...first.base, x: 0, y: 0, rotation: 0, scale: 1, strokeWidth: first.base.strokeWidth * s } : first.base,
        anchor: baked ? { x: 0, y: 0 } : first.anchor,
        effects: undefined,
      };
      mergedFrom.set(merged, run.map((r) => r.n));
      out.push(merged);
    } else run.forEach((r) => out.push(r.n));
    run = []; runKey = '';
  };
  for (const n of list) {
    if (!eligible(n, masks) || keepApart?.(n)) { flush(); out.push(n); continue; }
    const bake = !animated(n);
    const filled = hasFill(n), stroked = hasStroke(n);
    const dashed = !!n.strokeStyle?.dash?.length;
    // Same look: paint, stroke style, and (when it would be baked) the scale it is drawn at.
    const m = staticMatrix(n);
    const scale = bake ? Math.hypot(m[0], m[1]) : 1;
    const key = JSON.stringify({
      fill: filled ? n.base.fill.toLowerCase() : 'none', stroke: stroked ? n.base.stroke.toLowerCase() : 'none',
      sw: stroked ? Math.round(n.base.strokeWidth * scale * 1000) / 1000 : 0,
      style: stroked ? n.strokeStyle ?? null : null, dash: dashed && bake && Math.abs(scale - 1) > 1e-9 ? 'scaled' : null,
      anim: bake ? null : { tracks: tracksKey(n), anchor: n.anchor, base: [n.base.x, n.base.y, n.base.rotation, n.base.scale] },
    });
    // A scaled dash pattern would need scaling too: keep it simple, don't merge those.
    if (dashed && bake && Math.abs(scale - 1) > 1e-9) { flush(); out.push(n); continue; }
    const part = partOf(n, bake, filled, dashed);
    if (!part) { flush(); out.push(n); continue; }
    if (key !== runKey) { flush(); runKey = key; }
    // Fill and stroke together: no overlaps within the run (strokes would be covered differently).
    if (filled && stroked) {
      const pad = n.base.strokeWidth * scale * 2;
      if (run.some((r) => overlaps(r.part.box, part.box, pad))) { flush(); runKey = key; }
    }
    run.push({ n, part });
  }
  flush();
  return out;
}
