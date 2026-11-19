// Fewer keyframes: tracks keyed frame by frame (baked, imported or generated animation) become
// a few keyframes with curves that stay within a hair of the original.
//
// The kept keys are a subset of the original ones (same times, same values). Between two kept
// keys the value follows a custom cubic-bezier easing. With its time handles at 1/3 and 2/3,
// time runs evenly and the value is an ordinary cubic from one key to the next, so its two inner
// control values are a linear least-squares fit to the original, sampled densely. A stretch is
// accepted only if the rounded curve (3 decimals, as the animated SVG writes it), evaluated with
// the real easing code, stays within the property's tolerance everywhere.

import { ease } from './easing';
import { liveEffects } from './effects';
import { valueAt } from './interpolate';
import { walk } from './tree';
import type { Bezier, Keyframe, PropName, Project, SceneNode } from './types';

/** How far a reduced track may stray from the original by default (in the property's own units): it looks the same. */
export const KEY_TOLERANCE: Partial<Record<PropName, number>> = {
  x: 0.2, y: 0.2, width: 0.2, height: 0.2, dashOffset: 0.2, strokeWidth: 0.05,
  rotation: 0.1, scale: 0.002, opacity: 0.004, fillOpacity: 0.004, draw: 0.001, reveal: 0.0005,
  stretch: 0.002, stretchAngle: 0.1,
};

/** The default closeness, in pixels; KEY_TOLERANCE is for this. Other closeness values scale every property alike. */
export const DEFAULT_CLOSENESS = 0.2;

export interface ReduceOptions {
  /** How far moves may stray, in pixels (turns, scale, opacity… scale with it). Default: looks the same. */
  within?: number;
  /** Rewrite any track that loses a key (default: only tracks with many more keys than they need). */
  any?: boolean;
}

/** By default a track is only rewritten if this removes at least this many keys and this share of them. */
const MIN_SAVED = 3;
const MIN_SHARE = 0.25;
/** Bigger easing values would be fragile (tiny value change, big curve): split instead. */
const MAX_Y = 50;

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** The original track, sampled: every key, a few points inside every segment, every frame. */
function samplesOf(keys: Keyframe[], fps: number): { ts: number[]; vs: number[] } {
  const t0 = keys[0].time, t1 = keys[keys.length - 1].time;
  const set = new Set<number>();
  for (let i = 0; i < keys.length; i++) {
    set.add(keys[i].time);
    if (i < keys.length - 1) {
      const a = keys[i].time, b = keys[i + 1].time;
      for (const f of [0.2, 0.4, 0.6, 0.8]) set.add(a + (b - a) * f);
    }
  }
  for (let f = Math.ceil(t0 * fps); f / fps <= t1; f++) set.add(f / fps);
  const ts = [...set].sort((a, b) => a - b);
  return { ts, vs: ts.map((t) => valueAt(keys, t, 0) as number) };
}

/** First sample index at or after t (samples sorted). */
function lowerBound(ts: number[], t: number): number {
  let lo = 0, hi = ts.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (ts[m] < t - 1e-9) lo = m + 1; else hi = m; }
  return lo;
}

type Fit = { easing: 'linear' } | { easing: 'custom'; bezier: Bezier };

/** The easing that takes a from key `a` to key `b` through the samples lo..hi within tol, or null. */
function fitStretch(a: Keyframe, b: Keyframe, ts: number[], vs: number[], lo: number, hi: number, tol: number): Fit | null {
  const t0 = a.time, T = b.time - a.time;
  const v0 = a.value as number, v1 = b.value as number, d = v1 - v0;
  const within = (f: (u: number) => number) => {
    for (let k = lo; k <= hi; k++) if (Math.abs(f((ts[k] - t0) / T) - vs[k]) > tol) return false;
    return true;
  };
  if (within((u) => v0 + d * u)) return { easing: 'linear' };
  if (Math.abs(d) < 1e-9) return null; // a bump that comes back: a curve scaled by the change can't
  // Least squares for the inner control values c1, c2 of the cubic v0, c1, c2, v1.
  let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
  for (let k = lo; k <= hi; k++) {
    const u = (ts[k] - t0) / T, m = 1 - u;
    const B1 = 3 * m * m * u, B2 = 3 * m * u * u;
    const r = vs[k] - v0 * m * m * m - v1 * u * u * u;
    a11 += B1 * B1; a12 += B1 * B2; a22 += B2 * B2; b1 += B1 * r; b2 += B2 * r;
  }
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-12) return null;
  const c1 = (b1 * a22 - b2 * a12) / det, c2 = (a11 * b2 - a12 * b1) / det;
  const bezier: Bezier = [0.333, round3((c1 - v0) / d), 0.667, round3((c2 - v0) / d)];
  if (Math.abs(bezier[1]) > MAX_Y || Math.abs(bezier[3]) > MAX_Y) return null;
  return within((u) => v0 + d * ease('custom', u, bezier)) ? { easing: 'custom', bezier } : null;
}

/** Can this track be reduced at all? Numbers only; no motion path curves; no effect bar owns its keys. */
function reducible(node: SceneNode, prop: PropName, keys: Keyframe[] | undefined): keys is Keyframe[] {
  if (!keys || keys.length < 3 || KEY_TOLERANCE[prop] === undefined) return false;
  if (keys.some((k) => typeof k.value !== 'number' || k.pathIn || k.pathOut)) return false;
  const owned = new Set(liveEffects(node).flatMap((c) => c.keys.filter((r) => r.prop === prop).map((r) => r.keyId)));
  return !keys.some((k) => owned.has(k.id));
}

/**
 * The reduced track (new keyframe objects; kept keys keep their ids), or null when it would not
 * save enough. Holds and jumps (two keys at one moment) stay exactly as they are.
 */
export function reduceTrack(keys: Keyframe[], prop: PropName, fps: number, opts: ReduceOptions = {}): Keyframe[] | null {
  const base = KEY_TOLERANCE[prop];
  if (base === undefined || keys.length < 3) return null;
  const tol = base * Math.max(0, opts.within ?? DEFAULT_CLOSENESS) / DEFAULT_CLOSENESS;
  const { ts, vs } = samplesOf(keys, fps);
  const out: Keyframe[] = [];
  const keep = (k: Keyframe, fit: Fit | null) => {
    const c: Keyframe = { ...k };
    if (fit) { c.easing = fit.easing; if (fit.easing === 'custom') c.bezier = fit.bezier; else delete c.bezier; }
    out.push(c);
  };
  const fixed = (i: number) => keys[i].easing === 'hold' || keys[i + 1].time - keys[i].time < 1e-9;
  let i = 0;
  while (i < keys.length - 1) {
    if (fixed(i)) { keep(keys[i], null); i++; continue; }
    // Reach as far as possible from key i; a failed stretch doesn't rule out a longer one, so
    // look a few keys past the first failure before settling.
    let best = i + 1, bestFit: Fit | null = null, misses = 0;
    const lo = lowerBound(ts, keys[i].time);
    for (let j = i + 1; j < keys.length && misses < 6; j++) {
      if (j > i + 1 && fixed(j - 1)) break;
      const hi = lowerBound(ts, keys[j].time);
      const fit = fitStretch(keys[i], keys[j], ts, vs, lo, Math.min(hi, ts.length - 1), tol);
      if (fit) { best = j; bestFit = fit; misses = 0; } else misses++;
    }
    // Next-door keys keep their own easing: nothing would be saved by changing it.
    keep(keys[i], best === i + 1 ? null : bestFit);
    i = best;
  }
  keep(keys[keys.length - 1], null);
  const saved = keys.length - out.length;
  if (opts.any) return saved > 0 ? out : null;
  return saved >= MIN_SAVED && saved >= keys.length * MIN_SHARE ? out : null;
}

/** The tracks of one layer (not what's inside it) that would get fewer keys, with their new keys. */
export function nodeReduction(node: SceneNode, fps: number, opts: ReduceOptions = {}): { prop: PropName; keys: Keyframe[] }[] {
  const out: { prop: PropName; keys: Keyframe[] }[] = [];
  for (const [prop, keys] of Object.entries(node.tracks) as [PropName, Keyframe[]][]) {
    if (!reducible(node, prop, keys)) continue;
    const r = reduceTrack(keys, prop, fps, opts);
    if (r) out.push({ prop, keys: r });
  }
  return out;
}

export interface ReduceReport { tracks: number; before: number; after: number }

/** What reduceKeys would do to these layers (and everything inside them), without changing them. */
export function reducePlan(project: Project, ids: string[] | null, opts: ReduceOptions = {}): { node: SceneNode; prop: PropName; keys: Keyframe[] }[] {
  const plan: { node: SceneNode; prop: PropName; keys: Keyframe[] }[] = [];
  const visit = (n: SceneNode) => { for (const t of nodeReduction(n, project.fps, opts)) plan.push({ node: n, ...t }); };
  if (ids === null) walk(project.nodes, visit);
  else {
    const wanted = new Set(ids);
    const deep = (list: SceneNode[], inside: boolean) => list.forEach((n) => {
      const hit = inside || wanted.has(n.id);
      if (hit) visit(n);
      if (n.children) deep(n.children, hit);
    });
    deep(project.nodes, false);
  }
  return plan;
}

/** Reduces the keys of these layers (null: the whole project), in place. */
export function reduceKeys(project: Project, ids: string[] | null, opts: ReduceOptions = {}): ReduceReport {
  const r: ReduceReport = { tracks: 0, before: 0, after: 0 };
  for (const { node, prop, keys } of reducePlan(project, ids, opts)) {
    r.tracks++; r.before += node.tracks[prop]!.length; r.after += keys.length;
    node.tracks[prop] = keys;
  }
  return r;
}
