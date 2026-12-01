// Shapes with several parts or holes (path data with several rings, `geom.d`) in polish scripts.
// Targets for them carry every ring in `parts` (core/polish/targets.ts). A script says how it
// takes them (`PolishScript.parts`):
// - 'each': every ring becomes a target of its own (id `layer~i`); the result is folded back
//   into one change per layer (`foldResult`): changed rings replace theirs, removed rings go,
//   rings keep the direction they had (so holes stay holes), a layer with no ring left goes.
// - 'whole': the target as it is, with `parts`.
// - not set: such targets are left out (and said so in the toast).
// See docs/plans/compound-shapes-in-polish.md.

import { sandboxApi } from './sandboxApi';
import type { PolishPart, PolishResult, PolishScript, PolishTarget } from './types';
import { pointsToD } from '../pathPoints';
import type { Geometry, PathPoint, ShapeValue, Vec } from '../types';

const h = sandboxApi();

/** Signed area of a closed outline (its sign tells which way it runs). */
function signedArea(pts: Vec[]): number {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return s / 2;
}

/** How many times the outlines wind round `p` (each counted with its direction): SVG's nonzero rule. */
function windingAt(polys: Vec[][], p: Vec): number {
  let w = 0;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i];
      if (a.y <= p.y) {
        if (b.y > p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) > 0) w++;
      } else if (b.y <= p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) < 0) w--;
    }
  }
  return w;
}

/** A point just inside an outline, next to its longest side (null for an outline with no area). */
function justInside(poly: Vec[]): Vec | null {
  const A = signedArea(poly);
  if (Math.abs(A) < 1e-9) return null;
  const eps = Math.sqrt(Math.abs(A)) * 1e-3;
  const sides = poly.map((a, i) => ({ a, b: poly[(i + 1) % poly.length] })).sort((u, v) => h.dist(v.a, v.b) - h.dist(u.a, u.b));
  for (const { a, b } of sides.slice(0, 4)) {
    const d = h.norm(h.sub(b, a));
    // Inside is to the left of a side for a positive area, to the right for a negative one.
    const n = A > 0 ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x };
    const p = h.add(h.lerp(a, b, 0.5), h.scale(n, eps));
    if (windingAt([poly], p) !== 0) return p;
  }
  return null;
}

/** Which rings are holes, as drawn (nonzero): just inside a hole the winding of all rings is 0. Open rings are not holes. */
export function ringHoles(parts: ShapeValue[]): boolean[] {
  const polys = parts.map((s) => (s.closed ? h.flatten(s, 2).slice(0, -1) : []));
  return parts.map((s, i) => {
    if (!s.closed || polys[i].length < 3) return false;
    const p = justInside(polys[i]);
    return !!p && windingAt(polys, p) === 0;
  });
}

/** Rings with their hole marks. */
export const toParts = (rings: ShapeValue[]): PolishPart[] => {
  const holes = ringHoles(rings);
  return rings.map((r, i) => (holes[i] ? { ...r, hole: true } : r));
};

/** The same outline run the other way (curve handles swapped, so it looks the same). */
export function reverseRing(s: ShapeValue): ShapeValue {
  const points = s.points.slice().reverse().map((p) => {
    const q: PathPoint = { ...p };
    delete q.in; delete q.out;
    if (p.out) q.in = p.out;
    if (p.in) q.out = p.in;
    return q;
  });
  return { points, closed: s.closed };
}

/** `now` running the same way as `was` (a closed ring that turned round is turned back, so a hole stays a hole). */
export function keepDirection(was: ShapeValue, now: ShapeValue): ShapeValue {
  if (!was.closed || !now.closed) return now;
  const a = signedArea(h.flatten(was, 2)), b = signedArea(h.flatten(now, 2));
  return a * b < 0 ? reverseRing(now) : now;
}

/** Where a ring target came from. */
export interface RingOf { of: string; index: number }

/**
 * The targets a script gets: shapes with several parts or holes split into their rings
 * ('each'), kept whole ('whole') or left out (not set; `leftOut` lists their ids).
 * `rings` tells where each ring target came from, for `foldResult`.
 */
export function forScript<F extends { target: PolishTarget }>(script: Pick<PolishScript, 'parts'>, found: F[]): { found: F[]; rings: Map<string, RingOf>; leftOut: string[] } {
  const rings = new Map<string, RingOf>();
  const leftOut: string[] = [];
  const out: F[] = [];
  for (const f of found) {
    const parts = f.target.parts;
    if (!parts) { out.push(f); continue; }
    if (script.parts === 'whole') { out.push(f); continue; }
    if (script.parts !== 'each') { leftOut.push(f.target.id); continue; }
    parts.forEach((part, index) => {
      const id = `${f.target.id}~${index}`;
      rings.set(id, { of: f.target.id, index });
      const target: PolishTarget = { ...f.target, id, shape: { points: part.points, closed: part.closed }, occludes: f.target.filled && part.closed && !part.hole };
      delete target.parts;
      out.push({ ...f, target });
    });
  }
  return { found: out, rings, leftOut };
}

/**
 * A result on ring targets (from `forScript`) as a result on the layers: one `changed` entry
 * per layer with all its rings (`parts`; just `shape` when one is left), removed when none is.
 * `partsOf(id)`: the layer's rings as the script got them.
 */
export function foldResult(r: PolishResult, rings: Map<string, RingOf>, partsOf: (id: string) => ShapeValue[] | undefined): PolishResult {
  if (!rings.size) return r;
  const layer = (id: string) => rings.get(id)?.of ?? id;
  const once = (ids: string[]) => [...new Set(ids.map(layer))];
  const edits = new Map<string, { set: Map<number, ShapeValue>; drop: Set<number> }>();
  const editOf = (id: string) => {
    let e = edits.get(id);
    if (!e) { e = { set: new Map(), drop: new Set() }; edits.set(id, e); }
    return e;
  };
  const out: PolishResult = { ...r, changed: [], removed: [], added: mergeOutlines(r.added, rings) };
  for (const c of r.changed) {
    const ring = rings.get(c.id);
    if (ring) editOf(ring.of).set.set(ring.index, c.shape);
    else out.changed.push(c);
  }
  for (const id of r.removed) {
    const ring = rings.get(id);
    if (ring) editOf(ring.of).drop.add(ring.index);
    else out.removed.push(id);
  }
  if (r.restyled) {
    const by = new Map<string, NonNullable<PolishResult['restyled']>[number]>();
    for (const x of r.restyled) { const id = layer(x.id); by.set(id, { id, style: { ...(by.get(id)?.style ?? {}), ...x.style } }); }
    out.restyled = [...by.values()];
  }
  if (r.outlined) out.outlined = once(r.outlined);
  // Plot order: the layers in the order of their first ring; inside a layer, its rings in the
  // order they were planned (a change of the layer when that differs from the data's order).
  const rank = new Map<string, number>();
  if (r.order) {
    out.order = once(r.order);
    r.order.forEach((id, k) => { const ring = rings.get(id); if (ring) { rank.set(id, k); editOf(ring.of); } });
  }
  for (const [id, e] of edits) {
    const was = partsOf(id);
    if (!was) continue;
    const kept: { i: number; shape: ShapeValue }[] = [];
    was.forEach((ring, i) => {
      if (e.drop.has(i)) return;
      const now = e.set.get(i);
      kept.push({ i, shape: now ? keepDirection(ring, now) : { points: ring.points, closed: ring.closed } });
    });
    const at = (i: number) => rank.get(`${id}~${i}`) ?? Infinity;
    const sorted = kept.slice().sort((a, b) => at(a.i) - at(b.i) || a.i - b.i);
    const moved = sorted.some((k, n) => k !== kept[n]);
    if (!e.set.size && !e.drop.size && !moved) continue;
    const next = sorted.map((k) => k.shape);
    if (!next.length) out.removed.push(id);
    else out.changed.push(next.length === 1 ? { id, shape: next[0] } : { id, shape: next[0], parts: next });
  }
  return out;
}

/**
 * Added entries from rings belong to their layer; stroke outlines made from the rings of one
 * layer (Outline strokes) become one compound outline, not a layer per ring.
 */
function mergeOutlines(added: PolishResult['added'], rings: Map<string, RingOf>): PolishResult['added'] {
  const out: PolishResult['added'] = [];
  const outlineOf = new Map<string, PolishResult['added'][number]>();
  for (const a of added) {
    const ring = a.from ? rings.get(a.from) : undefined;
    if (!ring) { out.push(a); continue; }
    if (!a.outline) { out.push({ ...a, from: ring.of }); continue; }
    const was = outlineOf.get(ring.of);
    if (!was) { const first = { ...a, from: ring.of, parts: a.parts ?? [a.shape] }; outlineOf.set(ring.of, first); out.push(first); continue; }
    was.parts = [...was.parts!, ...(a.parts ?? [a.shape])];
  }
  for (const a of outlineOf.values()) if (a.parts!.length === 1) delete a.parts;
  return out;
}

/** A target's rings: its `parts`, or its one outline. */
export const ringsOf = (t: PolishTarget): ShapeValue[] => t.parts ?? [t.shape];

/**
 * For 'whole' scripts that cut rings (Remove hidden lines, Add bridges' lines): what is left of
 * each ring of a target with parts (null: that ring is as it was) written as one change of the
 * layer: all pieces stay in it. True when anything changed.
 */
export function ringsResult(res: PolishResult, t: PolishTarget, cut: (ShapeValue[] | null)[]): boolean {
  if (cut.every((c) => !c)) return false;
  const rings = ringsOf(t);
  const next = cut.flatMap((c, k) => c ?? [{ points: rings[k].points, closed: rings[k].closed }]);
  if (!next.length) res.removed.push(t.id);
  else res.changed.push(next.length === 1 ? { id: t.id, shape: next[0] } : { id: t.id, shape: next[0], parts: next });
  return true;
}

/**
 * A path's geometry with these rings (in its own coordinates): one ring is a plain path with
 * points; several are one compound path (path data), each ring as given (so holes stay holes).
 * An imported layer keeps its transform.
 */
export function ringsGeom(geom: Geometry, rings: ShapeValue[]): Geometry {
  const transform = geom.transform ? { transform: geom.transform } : {};
  if (rings.length === 1) return { ...transform, points: rings[0].points, closed: rings[0].closed };
  return { ...transform, d: rings.map((r) => pointsToD(r.points, r.closed)).join(' ') };
}
