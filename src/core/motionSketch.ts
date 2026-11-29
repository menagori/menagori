// Motion pencil: a stroke drawn with timing (where the pen was, and when) becomes a motion path.
// The path is fitted with the Pencil's curve fit (`curveFit.fitCurves`), so it has few keys with
// handles; the speed you drew is kept by giving each stretch between two keys a custom easing
// (speed along a motion path follows the X key's easing, measured along the curve: core/motion.ts).
// Where one easing can't follow the drawn speed, the stretch is split at the worst point.
// Holding the pen still keeps the layer still (two keys on one spot).
//
// Everything here works in artboard coordinates; `sketchKeys` maps the result into a layer's
// parent coordinates (an affine map keeps Bézier curves exact), so one stroke can move several
// layers in different groups.

import { fitCurves } from './curveFit';
import { reduceTrack } from './keyReduce';
import { ease } from './easing';
import { newId } from './ids';
import { sortKeys } from './interpolate';
import type { Bezier, EasingName, Keyframe, PropName, SceneNode, Vec } from './types';

/**
 * A pointer sample: artboard position, seconds since the press (real time, before Speed); with a
 * pen also its pressure (0…1) and which way it leans (degrees, `tiltAngle`).
 */
export interface SketchSample { x: number; y: number; t: number; p?: number; tilt?: number }

/** As drawn (your speed, pauses kept), Even speed, or Ease in and out (path kept, timing replaced). */
export type SketchTiming = 'drawn' | 'even' | 'ease';

export interface SketchOptions {
  /** How far the path may stray from the stroke (art units): the Pencil's Smoothing. */
  tol: number;
  /** Art units per screen pixel (1 / zoom): holds and small moves feel the same at any zoom. */
  unit: number;
  /** Animation seconds per drawn second (½: you draw in slow motion, it plays twice as fast). */
  speed: number;
  timing: SketchTiming;
  /** Time starts at the first movement, not at the press. */
  startOnMove: boolean;
  /** The path ends where it started when the pen comes back near it. */
  loop?: boolean;
}

/** A point of the fitted path. Handles are absolute (artboard). `easing` leaves this point. */
export interface SketchPoint {
  t: number;
  p: Vec;
  in?: Vec;
  out?: Vec;
  easing: EasingName;
  bezier?: Bezier;
}

/** The pen counts as still while it stays this close (screen px)… */
export const HOLD_PX = 2.5;
/** …for at least this long (drawn seconds). */
export const HOLD_S = 0.12;
/** Movement (screen px) that starts the clock with *Starts when you move*. */
const START_PX = 2;
/** Loop: an end this near its start (screen px) is put on it. */
const LOOP_PX = 24;
/** Two keys at least this far apart in time (seconds). */
const MIN_GAP = 1e-3;
const MAX_SPLITS = 6;
const LUT = 48;

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Vec, b: Vec, u: number): Vec => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Cleans the samples: sorted, repeats dropped, time started at the first move (if asked) and
 * scaled by Speed. Returns samples in animation seconds from 0, or [] when the pen never moved.
 */
export function prepareSamples(raw: SketchSample[], o: SketchOptions): SketchSample[] {
  const pts = raw.filter((s) => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.t));
  if (pts.length < 2) return [];
  let first = 0;
  if (o.startOnMove) {
    const start = pts[0];
    const moved = pts.findIndex((s) => dist(s, start) > START_PX * o.unit);
    if (moved < 0) return [];
    // The clock starts at the last moment the pen was still on its first spot.
    first = 0;
    for (let k = 1; k < moved; k++) if (dist(pts[k], start) < 0.25 * o.unit) first = k;
  }
  const t0 = pts[first].t;
  const out: SketchSample[] = [{ x: pts[0].x, y: pts[0].y, t: 0 }];
  for (let i = first + 1; i < pts.length; i++) {
    const s = pts[i], prev = out[out.length - 1];
    const t = Math.max(prev.t, (s.t - t0) * o.speed);
    if (dist(s, prev) < 0.25 * o.unit) {
      // Not moved: only the time goes on (a pause shows as a sample later on the same spot).
      if (i === pts.length - 1 && t > prev.t) out.push({ x: prev.x, y: prev.y, t });
      continue;
    }
    out.push({ x: s.x, y: s.y, t });
  }
  return out.length >= 2 && out.some((s) => dist(s, out[0]) > 0.5 * o.unit) ? out : [];
}

/** Pieces of the stroke: moves (sample runs) and holds (the pen still from one time to another). */
type Piece = { kind: 'move'; s: SketchSample[] } | { kind: 'hold'; p: Vec; t0: number; t1: number };

/** Splits samples (animation time) into moves and holds. A hold needs HOLD_S drawn seconds. */
export function splitHolds(s: SketchSample[], o: SketchOptions): Piece[] {
  const R = HOLD_PX * o.unit, minT = HOLD_S * o.speed;
  const pieces: Piece[] = [];
  let run: SketchSample[] = [s[0]];
  let i = 0;
  while (i < s.length - 1) {
    // No samples for a while: the pen stood still (pointers only report moves), however far
    // the next sample is. It held at s[i] until just before the next sample.
    const gap = s[i + 1].t - s[i].t;
    if (gap >= minT && dist(s[i + 1], s[i]) > 0.25 * o.unit) {
      const end = s[i + 1].t - Math.min(gap / 2, o.speed / 60);
      if (run.length >= 2) pieces.push({ kind: 'move', s: run });
      pieces.push({ kind: 'hold', p: { x: s[i].x, y: s[i].y }, t0: s[i].t, t1: end });
      run = [{ x: s[i].x, y: s[i].y, t: end }, s[i + 1]];
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < s.length && dist(s[j + 1], s[i]) <= R) j++;
    if (j > i && s[j].t - s[i].t >= minT) {
      // The pen stopped where the longest wait between two samples starts (it was still
      // coming in before that); it stayed there until s[j].
      let k = i;
      for (let q = i; q < j; q++) if (s[q + 1].t - s[q].t > s[k + 1].t - s[k].t) k = q;
      for (let q = i + 1; q <= k; q++) run.push(s[q]);
      if (run.length >= 2) pieces.push({ kind: 'move', s: run });
      pieces.push({ kind: 'hold', p: { x: s[k].x, y: s[k].y }, t0: s[k].t, t1: s[j].t });
      // The next move starts from the held spot (no jump of up to R), at the hold's end.
      run = [{ x: s[k].x, y: s[k].y, t: s[j].t }];
      i = j;
      continue;
    }
    run.push(s[i + 1]);
    i++;
  }
  if (run.length >= 2 && run.some((q) => dist(q, run[0]) > 0.5 * o.unit)) pieces.push({ kind: 'move', s: run });
  return pieces;
}

/** Cumulative length along the samples. */
function lengths(s: Vec[]): number[] {
  const L = [0];
  for (let i = 1; i < s.length; i++) L.push(L[i - 1] + dist(s[i], s[i - 1]));
  return L;
}

/** Where `p` lies along the polyline (arc length), searching forward from `from`. */
function arcPosition(s: Vec[], L: number[], p: Vec, from: number): number {
  let best = from, bestD = Infinity;
  for (let i = 0; i < s.length - 1; i++) {
    if (L[i + 1] < from - 1e-9) continue;
    const a = s[i], b = s[i + 1], seg = L[i + 1] - L[i];
    let u = seg > 1e-12 ? ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (seg * seg) : 0;
    u = Math.max(0, Math.min(1, u));
    const at = Math.max(from, L[i] + u * seg);
    const d = dist(p, lerp(a, b, u));
    if (d < bestD - 1e-9) { bestD = d; best = at; }
  }
  return best;
}

/** The time the pen reached arc length `a` (samples' lengths L, times ts). */
function timeAtArc(L: number[], ts: number[], a: number): number {
  if (a <= L[0]) return ts[0];
  for (let i = 1; i < L.length; i++) {
    if (L[i] >= a - 1e-9) {
      const span = L[i] - L[i - 1];
      return span > 1e-12 ? ts[i - 1] + ((a - L[i - 1]) / span) * (ts[i] - ts[i - 1]) : ts[i];
    }
  }
  return ts[ts.length - 1];
}

/** Inverse of an easing (time fraction at which it reaches progress f), by bisection. */
function invEase(name: EasingName, f: number): number {
  let lo = 0, hi = 1;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (ease(name, m) < f) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

type Bez = [Vec, Vec, Vec, Vec];

function bezAt(b: Bez, u: number): Vec {
  const v = 1 - u, A = v * v * v, B = 3 * v * v * u, C = 3 * v * u * u, D = u * u * u;
  return { x: A * b[0].x + B * b[1].x + C * b[2].x + D * b[3].x, y: A * b[0].y + B * b[1].y + C * b[2].y + D * b[3].y };
}

/** Curve parameter at fraction f of the curve's length (as core/motion.ts measures speed). */
function uAtLength(b: Bez, f: number): number {
  const lens = [0];
  let prev = b[0];
  for (let i = 1; i <= LUT; i++) { const p = bezAt(b, i / LUT); lens.push(lens[i - 1] + dist(p, prev)); prev = p; }
  const want = f * lens[LUT];
  let i = 1;
  while (i < LUT && lens[i] < want) i++;
  const span = lens[i] - lens[i - 1] || 1;
  return (i - 1 + (want - lens[i - 1]) / span) / LUT;
}

/** de Casteljau split of a cubic at u. */
function splitBez(b: Bez, u: number): [Bez, Bez] {
  const p01 = lerp(b[0], b[1], u), p12 = lerp(b[1], b[2], u), p23 = lerp(b[2], b[3], u);
  const a = lerp(p01, p12, u), c = lerp(p12, p23, u), m = lerp(a, c, u);
  return [[b[0], p01, a, m], [m, c, p23, b[3]]];
}

/**
 * The easing that moves along a stretch as the samples did: progress f (share of the length)
 * at time share u. With time handles at 1/3 and 2/3 the easing is a cubic in u, so its two
 * inner values are a linear least-squares fit (as `keyReduce` fits values). Returns the fit and
 * the worst sample (index into us / fs) with its error in progress.
 */
function fitProgress(us: number[], fs: number[]): { easing: EasingName; bezier?: Bezier; worst: number; err: number } {
  const errOf = (f: (u: number) => number) => {
    let worst = -1, err = 0;
    for (let k = 0; k < us.length; k++) { const e = Math.abs(f(us[k]) - fs[k]); if (e > err) { err = e; worst = k; } }
    return { worst, err };
  };
  const lin = errOf((u) => u);
  let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
  for (let k = 0; k < us.length; k++) {
    const u = us[k], m = 1 - u, B1 = 3 * m * m * u, B2 = 3 * m * u * u, r = fs[k] - u * u * u;
    a11 += B1 * B1; a12 += B1 * B2; a22 += B2 * B2; b1 += B1 * r; b2 += B2 * r;
  }
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-12) return { easing: 'linear', ...lin };
  // Kept between -0.5 and 1.5: further out the layer would run backwards along the path.
  const c = (v: number) => r3(Math.max(-0.5, Math.min(1.5, v)));
  const bezier: Bezier = [0.333, c((b1 * a22 - b2 * a12) / det), 0.667, c((a11 * b2 - a12 * b1) / det)];
  const cur = errOf((u) => ease('custom', u, bezier));
  return cur.err < lin.err ? { easing: 'custom', bezier, ...cur } : { easing: 'linear', ...lin };
}

/** One move: fitted points with times and easings (the last point has no easing of its own yet). */
function fitMove(s: SketchSample[], o: SketchOptions): SketchPoint[] {
  const L = lengths(s), ts = s.map((q) => q.t), total = L[L.length - 1];
  if (total < 1e-9) return [];
  const fitted = fitCurves(s, o.tol, { unit: o.unit });
  if (fitted.length < 2) return [];
  // Each fitted point: where it lies along the stroke, so when the pen was there.
  let from = 0;
  const arcs = fitted.map((p, i) => {
    if (i === 0) return 0;
    if (i === fitted.length - 1) return total;
    from = arcPosition(s, L, p, from);
    return from;
  });
  const timeTol = Math.max(o.tol, 2 * o.unit);
  const out: SketchPoint[] = [];
  for (let i = 0; i < fitted.length - 1; i++) {
    const A = fitted[i], B = fitted[i + 1];
    const bez: Bez = [{ x: A.x, y: A.y }, A.out ?? { x: A.x, y: A.y }, B.in ?? { x: B.x, y: B.y }, { x: B.x, y: B.y }];
    fitSpan(bez, arcs[i], arcs[i + 1], !!(A.out || B.in), 0);
  }
  return out;

  /** Fits the timing of one curve (arc a0…a1 of the stroke); splits it where one easing won't do. */
  function fitSpan(bez: Bez, a0: number, a1: number, curved: boolean, depth: number): void {
    const t0 = timeAtArc(L, ts, a0), t1 = timeAtArc(L, ts, a1);
    const us: number[] = [], fs: number[] = [], as: number[] = [];
    for (let k = 0; k < s.length; k++) {
      if (L[k] <= a0 + 1e-9 || L[k] >= a1 - 1e-9 || t1 - t0 < 1e-9) continue;
      us.push((ts[k] - t0) / (t1 - t0)); fs.push((L[k] - a0) / (a1 - a0)); as.push(L[k]);
    }
    const fit = us.length ? fitProgress(us, fs) : { easing: 'linear' as EasingName, worst: -1, err: 0 };
    const tooFar = fit.err * (a1 - a0) > timeTol;
    if (tooFar && depth < MAX_SPLITS && fit.worst >= 0) {
      const f = fs[fit.worst];
      const ts0 = timeAtArc(L, ts, as[fit.worst]);
      if (f > 0.01 && f < 0.99 && ts0 - t0 > MIN_GAP && t1 - ts0 > MIN_GAP) {
        const [b1, b2] = curved ? splitBez(bez, uAtLength(bez, f)) : [[bez[0], bez[0], lerp(bez[0], bez[3], f), lerp(bez[0], bez[3], f)], [lerp(bez[0], bez[3], f), lerp(bez[0], bez[3], f), bez[3], bez[3]]] as [Bez, Bez];
        fitSpan(b1, a0, as[fit.worst], curved, depth + 1);
        fitSpan(b2, as[fit.worst], a1, curved, depth + 1);
        return;
      }
    }
    const prev = out[out.length - 1];
    const startsHere = !prev || Math.abs(prev.t - t0) > 1e-9 || dist(prev.p, bez[0]) > 1e-6;
    if (startsHere) out.push({ t: t0, p: bez[0], easing: 'linear' });
    const pt = out[out.length - 1];
    pt.easing = fit.easing;
    if (fit.bezier) pt.bezier = fit.bezier; else delete pt.bezier;
    if (curved) pt.out = bez[1];
    // The end point; the next span finds it as its start and sets its easing and way out.
    out.push({ t: t1, p: bez[3], ...(curved ? { in: bez[2] } : {}), easing: 'linear' });
  }
}

/** Times redistributed along the stroke: steady speed, or easing in and out, total time kept. */
function retimeSamples(s: SketchSample[], timing: SketchTiming): SketchSample[] {
  const L = lengths(s), total = L[L.length - 1], T0 = s[0].t, T = s[s.length - 1].t - T0;
  if (total < 1e-9) return s;
  return s.map((q, i) => ({ ...q, t: T0 + T * (timing === 'ease' ? invEase('easeInOut', L[i] / total) : L[i] / total) }));
}

/**
 * The stroke as a timed path (artboard). `points[0].t` is 0; times are animation seconds after
 * the start. Empty when the pen never moved.
 */
export function sketchPath(raw: SketchSample[], o: SketchOptions): SketchPoint[] {
  let s = prepareSamples(raw, o);
  if (!s.length) return [];
  if (o.timing !== 'drawn') s = retimeSamples(s, o.timing);
  const pieces: Piece[] = o.timing === 'drawn' ? splitHolds(s, o) : [{ kind: 'move', s }];
  const pts: SketchPoint[] = [];
  const add = (q: SketchPoint) => {
    const prev = pts[pts.length - 1];
    // (The curve fit rounds to 2 decimals: a fitted end and a held spot may differ by that.)
    if (prev && dist(prev.p, q.p) < 0.02 && Math.abs(prev.t - q.t) < 1e-6) {
      // The same point: keep the earlier one's way in and this one's way out.
      Object.assign(prev, { easing: q.easing, ...(q.bezier ? { bezier: q.bezier } : {}), ...(q.out ? { out: q.out } : {}) });
      if (!q.bezier) delete prev.bezier;
      return;
    }
    if (prev && q.t - prev.t < MIN_GAP) q = { ...q, t: prev.t + MIN_GAP };
    pts.push(q);
  };
  for (const piece of pieces) {
    if (piece.kind === 'hold') {
      add({ t: piece.t0, p: piece.p, easing: 'linear' });
      const h = pts[pts.length - 1];
      h.easing = 'linear'; delete h.bezier; delete h.out;
      add({ t: piece.t1, p: piece.p, easing: 'linear' });
      continue;
    }
    for (const q of fitMove(piece.s, o)) add({ ...q });
  }
  // A hold at the very start (the pen pressed, then still) is just waiting: start there.
  while (pts.length > 1 && pts[0].t === 0 && dist(pts[0].p, pts[1].p) < 1e-6 && !pts[0].out && pts[1].t > 0 && o.startOnMove) {
    const drop = pts[1].t;
    pts.shift();
    for (const q of pts) q.t -= drop;
  }
  const last = pts[pts.length - 1];
  if (last) { delete last.out; last.easing = 'linear'; delete last.bezier; }
  if (o.loop && pts.length > 2 && dist(last.p, pts[0].p) <= LOOP_PX * o.unit) {
    const d = { x: pts[0].p.x - last.p.x, y: pts[0].p.y - last.p.y };
    last.p = { ...pts[0].p };
    if (last.in) last.in = { x: last.in.x + d.x, y: last.in.y + d.y };
  }
  return pts;
}

/** A layer the path moves: where it is, and how artboard moves turn into its parent's coordinates. */
export interface SketchTarget {
  /** The layer's X / Y at the start (parent coordinates). */
  start: Vec;
  /** Artboard → parent, linear part only [a, b, c, d] (x' = a·x + c·y, y' = b·x + d·y). */
  toParent: [number, number, number, number];
}

/**
 * X and Y keys for one layer: it keeps its offset from where the pen began (`origin`, artboard)
 * and starts at animation time `t0`. X keys carry the motion path's handles.
 */
export function sketchKeys(path: SketchPoint[], origin: Vec, target: SketchTarget, t0: number): { x: Keyframe[]; y: Keyframe[] } {
  const [a, b, c, d] = target.toParent;
  const map = (p: Vec): Vec => {
    const dx = p.x - origin.x, dy = p.y - origin.y;
    return { x: target.start.x + a * dx + c * dy, y: target.start.y + b * dx + d * dy };
  };
  const vec = (h: Vec, p: Vec): Vec => {
    const dx = h.x - p.x, dy = h.y - p.y;
    return { x: r2(a * dx + c * dy), y: r2(b * dx + d * dy) };
  };
  const x: Keyframe[] = [], y: Keyframe[] = [];
  for (const q of path) {
    const P = map(q.p), time = Number((t0 + q.t).toFixed(4));
    const shared = { easing: q.easing, ...(q.bezier ? { bezier: [...q.bezier] as Bezier } : {}) };
    const kx: Keyframe = { id: newId('k'), time, value: r2(P.x), ...shared };
    if (q.in && dist(q.in, q.p) > 1e-6) kx.pathIn = vec(q.in, q.p);
    if (q.out && dist(q.out, q.p) > 1e-6) kx.pathOut = vec(q.out, q.p);
    x.push(kx);
    y.push({ id: newId('k'), time, value: r2(P.y), ...shared });
  }
  return { x, y };
}

/**
 * Puts recorded X / Y keys on a node: its X / Y keys from `from` to `to` (inclusive) go, the new
 * ones go in. Keys before and after stay. Mutates the node.
 */
export function writeSketch(node: SceneNode, keys: { x: Keyframe[]; y: Keyframe[] }, from: number, to: number): void {
  const eps = 1e-4;
  for (const prop of ['x', 'y'] as const) {
    const kept = (node.tracks[prop] ?? []).filter((k) => k.time < from - eps || k.time > to + eps);
    // A key just before the range loses its handle towards it (that curve led to keys now gone).
    const before = kept.filter((k) => k.time < from - eps).pop();
    if (before?.pathOut) { const nk = { ...before }; delete nk.pathOut; kept[kept.indexOf(before)] = nk; }
    const after = kept.find((k) => k.time > to + eps);
    if (after?.pathIn) { const nk = { ...after }; delete nk.pathIn; kept[kept.indexOf(after)] = nk; }
    node.tracks[prop] = sortKeys([...kept, ...keys[prop]]);
  }
}

/** For the live preview while drawing: the raw samples as plain keys (no fit), one per `step` seconds at most. */
export function rawPath(raw: SketchSample[], o: SketchOptions, step = 1 / 60): SketchPoint[] {
  const s = prepareSamples(raw, o);
  const out: SketchPoint[] = [];
  for (const q of s) {
    const prev = out[out.length - 1];
    if (prev && q.t - prev.t < step && q !== s[s.length - 1]) continue;
    out.push({ t: prev && q.t - prev.t < MIN_GAP ? prev.t + MIN_GAP : q.t, p: { x: q.x, y: q.y }, easing: 'linear' });
  }
  return out;
}

// ---------- Values over time: pen pressure, tilt, and Record a value ----------

/** A number recorded over drawn time (seconds since the press, before Speed). */
export interface ValueSample { t: number; v: number }

/**
 * The drawn time at which the clock starts: the press, or with *Start on move* the last moment
 * the pen was still on its first spot. Null when it never moved. The path and every recorded
 * value use this, so they line up.
 */
export function clockStart(raw: SketchSample[], o: SketchOptions): number | null {
  const pts = raw.filter((s) => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.t));
  if (pts.length < 2) return null;
  const start = pts[0];
  const moved = pts.findIndex((s) => dist(s, start) > START_PX * o.unit);
  if (moved < 0) return null;
  if (!o.startOnMove) return pts[0].t;
  let first = 0;
  for (let k = 1; k < moved; k++) if (dist(pts[k], start) < 0.25 * o.unit) first = k;
  return pts[first].t;
}

/** How closely recorded values are kept, from Smoothing (0…100): a Fewer keyframes closeness. */
export const valueCloseness = (smoothing: number) => 0.2 + (Math.max(0, Math.min(100, smoothing)) / 100) * 2;

/**
 * Keys for a value recorded over time, starting at animation time `t0` on the path's clock
 * (`start` from `clockStart`, × Speed). Dense keys (at most one per 1/60 s); with `reduce` they
 * become a few keys with fitted curves (`keyReduce.reduceTrack`, closeness `within`).
 */
export function valueKeys(raw: ValueSample[], start: number, speed: number, t0: number, prop: PropName, fps: number, reduce: { within: number } | null): Keyframe[] {
  const s = raw.filter((q) => Number.isFinite(q.v) && Number.isFinite(q.t));
  if (!s.length) return [];
  // The value when the clock started, then every sample after it.
  let i = 0;
  while (i + 1 < s.length && s[i + 1].t <= start) i++;
  const pts: { t: number; v: number }[] = [{ t: 0, v: s[i].v }];
  let lastAt = 0, lastV = s[i].v;
  for (let k = i + 1; k < s.length; k++) {
    const at = (s[k].t - start) * speed;
    // No samples for a while: the pen stood still, so the value held (as for the path).
    if (at - lastAt >= HOLD_S * speed) {
      const prev = pts[pts.length - 1], hold = at - Math.min((at - lastAt) / 2, speed / 60);
      if (prev.t < lastAt - 1e-9) pts.push({ t: lastAt, v: lastV });
      pts.push({ t: Math.max(hold, pts[pts.length - 1].t + MIN_GAP), v: lastV });
    }
    lastAt = at; lastV = s[k].v;
    const prev = pts[pts.length - 1];
    if (at - prev.t < 1 / 60 && k < s.length - 1) continue;
    pts.push({ t: Math.max(at, prev.t + MIN_GAP), v: s[k].v });
  }
  const keys: Keyframe[] = pts.map((q) => ({ id: newId('k'), time: Number((t0 + q.t).toFixed(4)), value: Math.round(q.v * 10000) / 10000, easing: 'linear' }));
  if (keys.length === 1) keys.push({ ...keys[0], id: newId('k'), time: keys[0].time + MIN_GAP });
  if (!reduce) return keys;
  return reduceTrack(keys, prop, fps, { within: reduce.within, any: true }) ?? keys;
}

/** Whether recorded keys change anything (a mouse's pressure, a pen held upright: no). */
export const keysVary = (keys: Keyframe[], eps: number) => keys.some((k) => Math.abs((k.value as number) - (keys[0].value as number)) > eps);

/** Puts recorded keys of one property on a node: its keys from `from` to `to` go, the new ones go in. */
export function writeTrack(node: SceneNode, prop: PropName, keys: Keyframe[], from: number, to: number): void {
  const eps = 1e-4;
  const kept = (node.tracks[prop] ?? []).filter((k) => k.time < from - eps || k.time > to + eps);
  node.tracks[prop] = sortKeys([...kept, ...keys]);
}

/**
 * Pen pressure as a property value, from the layer's own value `base`: a medium press (0.5)
 * keeps it; Size goes from half (no pressure) to one and a half times (full); Opacity from
 * nothing to twice the base (at most 1).
 */
export function pressureValue(prop: 'scale' | 'opacity', p: number, base: number): number {
  const q = Math.max(0, Math.min(1, p));
  return prop === 'scale' ? base * (0.5 + q) : Math.min(1, base * 2 * q);
}

/** Which way a pen leans (degrees, 0 = to the right, 90 = towards you), or null when upright or unknown. */
export function tiltAngle(tiltX: number | undefined, tiltY: number | undefined): number | null {
  if (!tiltX && !tiltY) return null;
  if (Math.hypot(tiltX ?? 0, tiltY ?? 0) < 5) return null;
  return (Math.atan2(tiltY ?? 0, tiltX ?? 0) * 180) / Math.PI;
}

/**
 * Tilt angles as Rotation values: the layer turns as much as the pen's lean turned since the
 * first sample that had one, continuing across ±180° rather than jumping back. Samples without
 * a lean keep the last turn.
 */
export function tiltTurns(samples: SketchSample[], base: number): ValueSample[] {
  const out: ValueSample[] = [];
  let first: number | null = null, prev: number | null = null, turn = 0;
  for (const s of samples) {
    if (s.tilt !== undefined && s.tilt !== null) {
      if (first === null) { first = s.tilt; prev = s.tilt; }
      let d = s.tilt - prev!;
      while (d > 180) d -= 360;
      while (d < -180) d += 360;
      turn += d;
      prev = s.tilt;
    }
    out.push({ t: s.t, v: base + turn });
  }
  return out;
}
