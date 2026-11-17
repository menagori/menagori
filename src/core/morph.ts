// Shape morphing: every outline becomes a list of cubic Bézier segments; all keyframes of a
// track are brought to the same number of segments and lined up, then the segments are blended.

import { ease } from './easing';
import { corners } from './pathPoints';
import type { Keyframe, PathPoint, ShapeValue, Vec } from './types';

/** One cubic segment: start, control 1, control 2, end. */
export type Cubic = [number, number, number, number, number, number, number, number];

const r3 = (n: number) => Math.round(n * 1000) / 1000;

function lineCubic(a: Vec, b: Vec): Cubic {
  return [a.x, a.y, a.x + (b.x - a.x) / 3, a.y + (b.y - a.y) / 3, a.x + ((b.x - a.x) * 2) / 3, a.y + ((b.y - a.y) * 2) / 3, b.x, b.y];
}

/** Circular arc from `from` to `to` around a rounded corner, as one or two cubics. */
function arcCubics(p: PathPoint, from: Vec, to: Vec, r: number): Cubic[] {
  // Centre: equally far (r) from both tangent points, on the inside of the corner.
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const toP = { x: p.x - mid.x, y: p.y - mid.y };
  const lp = Math.hypot(toP.x, toP.y) || 1;
  const half = Math.hypot(to.x - from.x, to.y - from.y) / 2;
  const dist = Math.sqrt(Math.max(0, r * r - half * half));
  const c = { x: mid.x - (toP.x / lp) * dist, y: mid.y - (toP.y / lp) * dist };
  const a0 = Math.atan2(from.y - c.y, from.x - c.x);
  let delta = Math.atan2(to.y - c.y, to.x - c.x) - a0;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  const parts = Math.abs(delta) > Math.PI / 2 + 1e-6 ? 2 : 1;
  const out: Cubic[] = [];
  for (let i = 0; i < parts; i++) {
    const s = a0 + (delta * i) / parts;
    const e = a0 + (delta * (i + 1)) / parts;
    const k = (4 / 3) * Math.tan((e - s) / 4);
    out.push([
      c.x + r * Math.cos(s), c.y + r * Math.sin(s),
      c.x + r * (Math.cos(s) - k * Math.sin(s)), c.y + r * (Math.sin(s) + k * Math.cos(s)),
      c.x + r * (Math.cos(e) + k * Math.sin(e)), c.y + r * (Math.sin(e) - k * Math.cos(e)),
      c.x + r * Math.cos(e), c.y + r * Math.sin(e),
    ]);
  }
  return out;
}

/** An outline as cubic segments (rounded corners become arcs, straight lines become flat cubics). */
export function toCubics(shape: ShapeValue): Cubic[] {
  return toCubicsAnchored(shape).cubics;
}

/**
 * Same as toCubics, plus for every point the index of the cubic where that point's part of the
 * outline begins (its rounded corner if it has one). For open shapes the last point's anchor is
 * the list length (the very end).
 */
export function toCubicsAnchored(shape: ShapeValue): { cubics: Cubic[]; anchors: number[] } {
  const pts = shape.points;
  const n = pts.length;
  if (n < 2) return n === 1 ? { cubics: [lineCubic(pts[0], pts[0])], anchors: [0] } : { cubics: [], anchors: [] };
  const c = corners(pts, shape.closed);
  const out: Cubic[] = [];
  const anchors: number[] = new Array(n);
  const segs = shape.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    if (anchors[i] === undefined) anchors[i] = out.length;
    const A = pts[i], B = pts[j];
    const S = c[i].exit, E = c[j].entry;
    if (A.out || B.in) {
      const c1 = A.out ?? S, c2 = B.in ?? E;
      out.push([S.x, S.y, c1.x, c1.y, c2.x, c2.y, E.x, E.y]);
    } else out.push(lineCubic(S, E));
    const arc = c[j].arc;
    if (arc && (shape.closed || j !== n - 1)) {
      anchors[j] = out.length;
      out.push(...arcCubics(B, c[j].entry, c[j].exit, arc.r));
    }
  }
  if (!shape.closed) anchors[n - 1] = out.length;
  return { cubics: out, anchors };
}

/** Cubic segments back to editable points with handles. */
export function fromCubics(cubics: Cubic[], closed: boolean): ShapeValue {
  if (!cubics.length) return { points: [], closed };
  const pts: PathPoint[] = cubics.map((c) => ({ x: r3(c[0]), y: r3(c[1]) }));
  if (!closed) pts.push({ x: r3(cubics[cubics.length - 1][6]), y: r3(cubics[cubics.length - 1][7]) });
  cubics.forEach((c, i) => {
    const a = pts[i];
    const b = pts[closed ? (i + 1) % pts.length : i + 1];
    const straight = Math.abs((c[2] - c[0]) * (c[7] - c[1]) - (c[3] - c[1]) * (c[6] - c[0])) < 1e-3 && Math.abs((c[4] - c[0]) * (c[7] - c[1]) - (c[5] - c[1]) * (c[6] - c[0])) < 1e-3;
    if (straight) return;
    a.out = { x: r3(c[2]), y: r3(c[3]) };
    b.in = { x: r3(c[4]), y: r3(c[5]) };
  });
  return { points: pts, closed };
}

const segLen = (c: Cubic) =>
  Math.hypot(c[2] - c[0], c[3] - c[1]) + Math.hypot(c[4] - c[2], c[5] - c[3]) + Math.hypot(c[6] - c[4], c[7] - c[5]);

function split(c: Cubic, t = 0.5): [Cubic, Cubic] {
  const l = (a: number, b: number) => a + (b - a) * t;
  const [x0, y0, x1, y1, x2, y2, x3, y3] = c;
  const x01 = l(x0, x1), y01 = l(y0, y1), x12 = l(x1, x2), y12 = l(y1, y2), x23 = l(x2, x3), y23 = l(y2, y3);
  const xa = l(x01, x12), ya = l(y01, y12), xb = l(x12, x23), yb = l(y12, y23);
  const xm = l(xa, xb), ym = l(ya, yb);
  return [[x0, y0, x01, y01, xa, ya, xm, ym], [xm, ym, xb, yb, x23, y23, x3, y3]];
}

/** Adds segments (splitting the longest) until there are `count`. */
function subdivideTo(cubics: Cubic[], count: number): Cubic[] {
  const out = cubics.slice();
  while (out.length < count) {
    let best = 0;
    for (let i = 1; i < out.length; i++) if (segLen(out[i]) > segLen(out[best])) best = i;
    out.splice(best, 1, ...split(out[best]));
  }
  return out;
}

function reverse(cubics: Cubic[]): Cubic[] {
  return cubics.slice().reverse().map((c) => [c[6], c[7], c[4], c[5], c[2], c[3], c[0], c[1]] as Cubic);
}

const area = (cubics: Cubic[]) => cubics.reduce((s, c) => s + (c[0] * c[7] - c[6] * c[1]), 0) / 2;

/** Turns (and if needed flips) a closed outline so its segments line up with `ref` as closely as possible. */
function alignTo(cubics: Cubic[], ref: Cubic[]): Cubic[] {
  let list = cubics;
  if (Math.sign(area(list)) !== Math.sign(area(ref)) && area(list) !== 0) list = reverse(list);
  const n = list.length;
  let best = 0, bestCost = Infinity;
  for (let s = 0; s < n; s++) {
    let cost = 0;
    for (let i = 0; i < n && cost < bestCost; i++) {
      const a = list[(i + s) % n], b = ref[i];
      cost += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
    }
    if (cost < bestCost) { bestCost = cost; best = s; }
  }
  return [...list.slice(best), ...list.slice(0, best)];
}

const rotate = (list: Cubic[], k: number) => {
  const n = list.length;
  const s = ((k % n) + n) % n;
  return [...list.slice(s), ...list.slice(0, s)];
};

export interface NormalizedTrack {
  closed: boolean;
  /** One list per keyframe, all the same length and lined up. */
  lists: Cubic[][];
}

const cache = new WeakMap<Keyframe[], NormalizedTrack>();

export interface PinStatus {
  /** Letters used on any key of the track. */
  letters: string[];
  /** True when the pins are used for matching. */
  active: boolean;
  /** Why pins are ignored, when some are set but cannot be used. */
  problem?: string;
}

const pinsOf = (s: ShapeValue) => s.points.map((p, i) => (p.pin ? { pin: p.pin, i } : null)).filter(Boolean) as { pin: string; i: number }[];

/** Whether the pins on a set of shape keyframes line up (same letters on every key, same order). */
export function pinStatus(shapes: ShapeValue[]): PinStatus {
  const sets = shapes.map(pinsOf);
  const letters = [...new Set(sets.flat().map((p) => p.pin))].sort();
  if (!letters.length) return { letters, active: false };
  if (shapes.length < 2) return { letters, active: false, problem: 'Add a second shape key to use pins' };
  for (let k = 0; k < sets.length; k++) {
    const mine = new Set(sets[k].map((p) => p.pin));
    const missing = letters.filter((l) => !mine.has(l));
    if (missing.length) return { letters, active: false, problem: `Key ${k + 1} has no pin ${missing.join(', ')}` };
  }
  const closed = shapes.some((s) => s.closed);
  const order0 = sets[0].map((p) => p.pin);
  for (let k = 1; k < sets.length; k++) {
    const order = sets[k].map((p) => p.pin);
    if (!sameOrder(order0, order, closed) && !sameOrder(order0, order.slice().reverse(), closed))
      return { letters, active: false, problem: `Pins on key ${k + 1} go round in a different order` };
  }
  return { letters, active: true };
}

/** a and b list the same letters in the same order (cyclically for closed outlines). */
function sameOrder(a: string[], b: string[], cyclic: boolean): boolean {
  if (a.length !== b.length) return false;
  if (!cyclic) return a.every((l, i) => l === b[i]);
  const s = b.indexOf(a[0]);
  return a.every((l, i) => l === b[(s + i) % b.length]);
}

/** The cubics from anchor `from` up to anchor `to` (cyclic for closed lists). */
function span(list: Cubic[], from: number, to: number, cyclic: boolean): Cubic[] {
  if (!cyclic) return list.slice(from, to);
  const n = list.length;
  const out: Cubic[] = [];
  const len = (((to - from) % n) + n) % n;
  for (let i = 0; i < len; i++) out.push(list[(from + i) % n]);
  return out;
}

/** Matches outlines span by span between pins. Returns null when the pins cannot be used. */
function pinnedLists(shapes: ShapeValue[], closed: boolean): Cubic[][] | null {
  if (!pinStatus(shapes).active) return null;
  const order = pinsOf(shapes[0]).map((p) => p.pin);
  const per = shapes.map((s) => {
    const { cubics, anchors } = toCubicsAnchored(closed && !s.closed ? { ...s, closed: true } : s);
    let list = cubics;
    const at = new Map<string, number>();
    for (const p of pinsOf(s)) at.set(p.pin, anchors[p.i]);
    const mine = pinsOf(s).map((p) => p.pin);
    if (!sameOrder(order, mine, closed)) {
      // Pins run the other way round on this shape: walk it backwards.
      const m = list.length;
      list = reverse(list);
      for (const [l, a] of at) at.set(l, closed ? (m - a) % m : m - a);
    }
    return { list, anchors: order.map((l) => at.get(l)!) };
  });
  // Spans between consecutive pins (plus the two open ends for open outlines). Each span
  // remembers where it starts so an empty one can collapse to that spot.
  const spans = per.map(({ list, anchors }) => {
    const m = list.length;
    const pointAt = (i: number): Vec => (m === 0 ? { x: 0, y: 0 } : i >= m ? { x: list[m - 1][6], y: list[m - 1][7] } : { x: list[i % m][0], y: list[i % m][1] });
    if (closed) {
      if (anchors.length === 1) return [{ cubics: [...list.slice(anchors[0]), ...list.slice(0, anchors[0])], at: pointAt(anchors[0]) }];
      return anchors.map((a, i) => ({ cubics: span(list, a, anchors[(i + 1) % anchors.length], true), at: pointAt(a) }));
    }
    const bounds = [0, ...anchors, m];
    return bounds.slice(0, -1).map((a, i) => ({ cubics: list.slice(a, bounds[i + 1]), at: pointAt(a) }));
  });
  const count = spans[0].length;
  return spans.map((mine) => {
    const out: Cubic[] = [];
    for (let s = 0; s < count; s++) {
      const want = Math.max(...spans.map((sp) => sp[s].cubics.length));
      if (want === 0) continue;
      const { cubics, at } = mine[s];
      out.push(...subdivideTo(cubics.length ? cubics : [lineCubic(at, at)], want));
    }
    return out;
  });
}

/** Brings every shape keyframe of a track to the same segment count, lined up key to key. */
export function normalizeTrack(keys: Keyframe[]): NormalizedTrack {
  const hit = cache.get(keys);
  if (hit) return hit;
  const shapes = keys.map((k) => k.value as ShapeValue);
  const closed = shapes.some((s) => s.closed);
  const pinned = pinnedLists(shapes, closed);
  if (pinned) {
    const res = { closed, lists: pinned };
    cache.set(keys, res);
    return res;
  }
  let lists = shapes.map((s) => toCubics(closed && !s.closed ? { ...s, closed: true } : s));
  const count = Math.max(1, ...lists.map((l) => l.length));
  lists = lists.map((l) => (l.length ? subdivideTo(l, count) : l));
  if (closed) {
    for (let i = 1; i < lists.length; i++) if (!keys[i].morphByIndex) lists[i] = alignTo(lists[i], lists[i - 1]);
    lists = lists.map((l, i) => (keys[i].morphOffset ? rotate(l, keys[i].morphOffset!) : l));
  }
  const res = { closed, lists };
  cache.set(keys, res);
  return res;
}

export function lerpCubics(a: Cubic[], b: Cubic[], p: number): Cubic[] {
  return a.map((c, i) => c.map((v, k) => v + (b[i][k] - v) * p) as Cubic);
}

export function cubicsToD(cubics: Cubic[], closed: boolean): string {
  if (!cubics.length) return '';
  const f = (n: number) => String(Number(n.toFixed(2)));
  let d = `M${f(cubics[0][0])} ${f(cubics[0][1])}`;
  for (const c of cubics) d += ` C${f(c[2])} ${f(c[3])} ${f(c[4])} ${f(c[5])} ${f(c[6])} ${f(c[7])}`;
  return closed ? `${d} Z` : d;
}

/** The outline at time t of a shape track (between keys it is a blend; on and outside keys it is the key itself). */
export function morphAt(keys: Keyframe[], t: number): ShapeValue {
  if (t <= keys[0].time || keys.length === 1) return keys[0].value as ShapeValue;
  const last = keys[keys.length - 1];
  if (t >= last.time) return last.value as ShapeValue;
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1].time) i++;
  const a = keys[i], b = keys[i + 1];
  const span = b.time - a.time;
  const p = span <= 0 ? 1 : ease(a.easing, (t - a.time) / span, a.bezier);
  const norm = normalizeTrack(keys);
  const out = fromCubics(lerpCubics(norm.lists[i], norm.lists[i + 1], p), norm.closed);
  // Heights (for lighting) blend point by point when both outlines have the same points.
  const A = (a.value as ShapeValue).points, B = (b.value as ShapeValue).points;
  if (A.length === B.length && out.points.length === A.length && (A.some((q) => q.z !== undefined) || B.some((q) => q.z !== undefined))) {
    out.points.forEach((q, j) => { q.z = (A[j].z ?? 0) + ((B[j].z ?? 0) - (A[j].z ?? 0)) * p; });
  }
  return out;
}

/** Blended outline as path data (used for drawing in-between frames exactly as exported). */
export function morphDAt(keys: Keyframe[], t: number): string {
  const norm = normalizeTrack(keys);
  if (t <= keys[0].time || keys.length === 1) return cubicsToD(norm.lists[0], norm.closed);
  const lastI = keys.length - 1;
  if (t >= keys[lastI].time) return cubicsToD(norm.lists[lastI], norm.closed);
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1].time) i++;
  const a = keys[i], b = keys[i + 1];
  const span = b.time - a.time;
  const p = span <= 0 ? 1 : ease(a.easing, (t - a.time) / span, a.bezier);
  return cubicsToD(lerpCubics(norm.lists[i], norm.lists[i + 1], p), norm.closed);
}
