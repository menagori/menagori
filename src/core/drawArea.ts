// The drawing area (Drawing area tool): a lasso that limits the drawing tools. Pencil, Pen and
// Shapes keep only what falls inside it (outside, with `outside`); Erase only rubs out there.
// Lines are cut at its edge exactly (their curves inside are untouched); filled shapes are cut to
// it (Keep overlap). Done once, when a stroke or shape is finished. Pure: on the artboard.

import { buildRegions, interiorPoint, mergeRegions, pointInRing } from './arrangement';
import type { Region } from './arrangement';
import { ringsToPieces, tidyRing } from './combine';
import { cutLine } from './erase';
import { pointsToD } from './pathPoints';
import { sampleShape } from './polish/geometry';
import { ensureEditablePoints } from './shapes';
import type { DrawArea, SceneNode, ShapeValue, Vec } from './types';

/** Is p in the area (inside its rings and not in a cut-out; the other way round with `outside`)? */
export function inArea(a: DrawArea, p: Vec): boolean {
  const inside = a.add.some((r) => r.length >= 3 && pointInRing(p, r)) && !a.sub.some((r) => r.length >= 3 && pointInRing(p, r));
  return a.outside ? !inside : inside;
}

export const areaRings = (a: DrawArea): Vec[][] => [...a.add, ...a.sub].filter((r) => r.length >= 3);

/** An area that has something in it (rings of at least three points). */
export const hasArea = (a: DrawArea | null | undefined): a is DrawArea => !!a && a.add.some((r) => r.length >= 3);

/** A line cut to the area: the pieces inside (null: all of it is inside; empty: none of it). */
export function clipLine(shape: ShapeValue, a: DrawArea): ShapeValue[] | null {
  return cutLine(shape, (p) => !inArea(a, p), 0.5, 0.5);
}

/** A filled outline cut to the area: pieces of polygons (null: all of it is inside; empty: none of it). */
export function clipFill(shape: ShapeValue, a: DrawArea): Vec[][][] | null {
  const ring = sampleShape(shape, 0.75).map((q) => q.p);
  if (ring.length < 3) return null;
  const regions = buildRegions([{ id: 's', ring }, ...areaRings(a).map((r, i) => ({ id: `a${i}`, ring: r }))], 0.05);
  const inside = (g: Region) => { const p = interiorPoint(g.rings[0], g.rings.slice(1)); return !!p && inArea(a, p); };
  const mine = regions.filter((g) => g.members.includes('s'));
  const kept = mine.filter(inside);
  if (kept.length === mine.length) return null;
  return kept.length ? ringsToPieces(mergeRegions(kept)) : [];
}

const visible = (c: string | undefined) => !!c && c !== 'none' && c !== 'transparent';

/**
 * A layer a drawing tool just made (its outline on the artboard), cut to the area: [node] when
 * it is all inside, [] when none of it is, else its pieces (the first keeps the id).
 */
export function clipToArea(node: SceneNode, a: DrawArea, newId: () => string): SceneNode[] {
  if (node.type === 'group' || node.type === 'text') return [node];
  const work = structuredClone(node);
  if (!ensureEditablePoints(work) || !work.geom.points) return [node];
  const shape: ShapeValue = { points: work.geom.points, closed: !!work.geom.closed };
  const filled = shape.closed && visible(node.base.fill);
  const make = (geom: SceneNode['geom'], i: number): SceneNode => ({ ...structuredClone(work), id: i === 0 ? node.id : newId(), name: i === 0 ? node.name : `${node.name} ${i + 1}`, geom });
  if (filled) {
    const pieces = clipFill(shape, a);
    if (!pieces) return [node];
    return pieces.map((rings, i) => make(rings.length === 1 ? { points: tidyRing(rings[0]), closed: true } : { d: rings.map((r) => pointsToD(tidyRing(r), true)).join(' ') }, i));
  }
  const lines = clipLine(shape, a);
  if (!lines) return [node];
  return lines.map((s, i) => { const n = make({ points: s.points, closed: false }, i); delete n.widthProfile; return n; });
}
