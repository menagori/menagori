// Motion paths. Where X and Y both have keyframes at the same two moments, the layer can travel
// along a curve between them: the X keyframes carry the curve's handles (`pathIn` / `pathOut`,
// offsets from the point, in the layer's parent coordinates). Speed along the curve follows the
// X keyframe's easing, measured along the curve's length so it does not speed up in the bends.
// Auto-orient turns the layer to face the direction it travels.

import { ease } from './easing';
import type { Keyframe, SceneNode, Vec } from './types';

const EPS = 1e-6;

export interface Segment {
  t0: number;
  t1: number;
  /** The X keyframe that starts the segment (its easing applies). */
  k0: Keyframe;
  k1: Keyframe;
  p0: Vec;
  c1: Vec;
  c2: Vec;
  p3: Vec;
}

const keyAtTime = (keys: Keyframe[] | undefined, t: number) => keys?.find((k) => Math.abs(k.time - t) < EPS);

/** X and Y are both keyed at these times: the points of the motion path. */
export function pathKeyTimes(node: SceneNode): number[] {
  const xs = node.tracks.x ?? [], ys = node.tracks.y ?? [];
  return xs.filter((k) => keyAtTime(ys, k.time)).map((k) => k.time);
}

/** Has a motion path at all (X and Y keyed together at least twice). */
export const hasMotionPath = (node: SceneNode) => pathKeyTimes(node).length >= 2;

/**
 * The curved segments of a node: consecutive X keys, both also keyed in Y, with nothing else in
 * between, and at least one handle.
 */
export function curvedSegments(node: SceneNode): Segment[] {
  const xs = node.tracks.x ?? [], ys = node.tracks.y ?? [];
  const out: Segment[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const k0 = xs[i], k1 = xs[i + 1];
    if (!k0.pathOut && !k1.pathIn) continue;
    const y0 = keyAtTime(ys, k0.time), y1 = keyAtTime(ys, k1.time);
    if (!y0 || !y1) continue;
    if (ys.some((k) => k.time > k0.time + EPS && k.time < k1.time - EPS)) continue;
    const p0 = { x: k0.value as number, y: y0.value as number };
    const p3 = { x: k1.value as number, y: y1.value as number };
    out.push({
      t0: k0.time, t1: k1.time, k0, k1, p0, p3,
      c1: k0.pathOut ? { x: p0.x + k0.pathOut.x, y: p0.y + k0.pathOut.y } : p0,
      c2: k1.pathIn ? { x: p3.x + k1.pathIn.x, y: p3.y + k1.pathIn.y } : p3,
    });
  }
  return out;
}

export function bezierPoint(s: Segment, u: number): Vec {
  const v = 1 - u;
  const a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
  return { x: a * s.p0.x + b * s.c1.x + c * s.c2.x + d * s.p3.x, y: a * s.p0.y + b * s.c1.y + c * s.c2.y + d * s.p3.y };
}

const LUT_STEPS = 48;
const lutCache = new WeakMap<Keyframe, { sig: string; lens: number[] }>();

/** Curve parameter at fraction `f` of the segment's length. */
function uAtLength(s: Segment, f: number): number {
  const sig = `${s.p0.x},${s.p0.y},${s.c1.x},${s.c1.y},${s.c2.x},${s.c2.y},${s.p3.x},${s.p3.y}`;
  let hit = lutCache.get(s.k0);
  if (!hit || hit.sig !== sig) {
    const lens = [0];
    let prev = s.p0;
    for (let i = 1; i <= LUT_STEPS; i++) {
      const p = bezierPoint(s, i / LUT_STEPS);
      lens.push(lens[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y));
      prev = p;
    }
    hit = { sig, lens };
    lutCache.set(s.k0, hit);
  }
  const lens = hit.lens;
  const total = lens[LUT_STEPS];
  if (total < EPS) return f;
  const want = f * total;
  let i = 1;
  while (i < LUT_STEPS && lens[i] < want) i++;
  const span = lens[i] - lens[i - 1] || 1;
  return (i - 1 + (want - lens[i - 1]) / span) / LUT_STEPS;
}

/** Position on a curved segment at time t, or null when t is not inside one. */
export function curvedPositionAt(node: SceneNode, t: number): Vec | null {
  for (const s of curvedSegments(node)) {
    if (t < s.t0 || t > s.t1) continue;
    const span = s.t1 - s.t0;
    const p = span <= 0 ? 1 : ease(s.k0.easing, (t - s.t0) / span, s.k0.bezier);
    return bezierPoint(s, uAtLength(s, Math.min(1, Math.max(0, p))));
  }
  return null;
}

/**
 * Direction of travel in degrees at time t (for auto-orient), from a position function.
 * When the layer stands still, the direction it last moved (or will move) is used.
 */
export function travelAngle(pos: (t: number) => Vec, t: number, duration: number): number {
  const h = 1 / 240;
  const dir = (a: number, b: number) => { const p = pos(a), q = pos(b); return { x: q.x - p.x, y: q.y - p.y }; };
  let d = dir(Math.max(0, t - h), Math.min(duration, t + h));
  // Standing still: look backwards, then forwards, for the nearest movement.
  for (let step = 1; Math.hypot(d.x, d.y) < 1e-4 && step <= 64; step *= 2) {
    const back = dir(Math.max(0, t - step * h * 4), Math.max(0, t - step * h * 4 + h));
    if (Math.hypot(back.x, back.y) >= 1e-4) { d = back; break; }
    const fwd = dir(Math.min(duration, t + step * h * 4), Math.min(duration, t + step * h * 4 + h));
    if (Math.hypot(fwd.x, fwd.y) >= 1e-4) { d = fwd; break; }
  }
  if (Math.hypot(d.x, d.y) < 1e-4) return 0;
  return (Math.atan2(d.y, d.x) * 180) / Math.PI;
}

/** Smooth handles for the path point at time t, from its neighbours (like a Catmull-Rom curve). */
export function autoHandles(points: { t: number; p: Vec }[], i: number): { pathIn?: Vec; pathOut?: Vec } {
  const prev = points[i - 1], cur = points[i], next = points[i + 1];
  if (!prev && !next) return {};
  const a = prev?.p ?? cur.p, b = next?.p ?? cur.p;
  const tx = (b.x - a.x) / 2, ty = (b.y - a.y) / 2;
  const tl = Math.hypot(tx, ty) || 1;
  const lenIn = prev ? Math.hypot(cur.p.x - prev.p.x, cur.p.y - prev.p.y) / 3 : 0;
  const lenOut = next ? Math.hypot(next.p.x - cur.p.x, next.p.y - cur.p.y) / 3 : 0;
  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    ...(prev ? { pathIn: { x: r((-tx / tl) * lenIn), y: r((-ty / tl) * lenIn) } } : {}),
    ...(next ? { pathOut: { x: r((tx / tl) * lenOut), y: r((ty / tl) * lenOut) } } : {}),
  };
}
