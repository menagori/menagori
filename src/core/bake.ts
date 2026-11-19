// Baking: turning sampled motion (a simulation, a solver run at every frame) into a few ordinary
// keyframes. Samples are cut at events (a bounce, a pin starting) where the motion turns
// sharply, and each piece is fitted with keyReduce's curves, so a free flight (a parabola, which
// a cubic fits exactly) costs about one key per bounce.

import { DEFAULT_CLOSENESS, reduceTrack } from './keyReduce';
import type { Keyframe, PropName } from './types';

export interface Sample { t: number; v: number }

export interface BakeOptions {
  fps: number;
  /** Moments where the motion may turn sharply: a key is kept exactly there. */
  events?: number[];
  /** Key ids are `${idPrefix}-${n}`. */
  idPrefix: string;
  /** Closeness in pixels (as Timing → Fewer keyframes); default: looks the same. */
  within?: number;
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const TIME_EPS = 1e-6;

/**
 * Samples (any order; several at one moment keep the last) → keys. The keys go through every
 * event and both ends, and between them stay within the property's closeness of the samples.
 */
export function samplesToKeys(prop: PropName, samples: Sample[], o: BakeOptions): Keyframe[] {
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const pts: Sample[] = [];
  for (const s of sorted) {
    const last = pts[pts.length - 1];
    const p = { t: r4(s.t), v: r4(s.v) };
    if (last && Math.abs(last.t - p.t) < TIME_EPS) pts[pts.length - 1] = p; else pts.push(p);
  }
  if (!pts.length) return [];
  // Cut at events (only those inside the run; each piece shares its end key with the next).
  const cuts = [...new Set((o.events ?? []).map(r4))].filter((e) => e > pts[0].t + TIME_EPS && e < pts[pts.length - 1].t - TIME_EPS).sort((a, b) => a - b);
  const pieces: Sample[][] = [];
  let cur: Sample[] = [];
  let c = 0;
  for (const p of pts) {
    cur.push(p);
    while (c < cuts.length && Math.abs(p.t - cuts[c]) < TIME_EPS) { pieces.push(cur); cur = [p]; c++; }
    while (c < cuts.length && p.t > cuts[c] + TIME_EPS) c++; // an event with no sample on it: no cut
  }
  if (cur.length > 1 || !pieces.length) pieces.push(cur);

  const out: Keyframe[] = [];
  let n = 0;
  for (const piece of pieces) {
    const dense: Keyframe[] = piece.map((p) => ({ id: '', time: p.t, value: p.v, easing: 'linear' }));
    const fitted = (dense.length >= 3 ? reduceTrack(dense, prop, o.fps, { within: o.within ?? DEFAULT_CLOSENESS, any: true }) : null) ?? dense;
    // The piece's first key is the previous piece's last: this piece's easing leaves it.
    if (out.length && Math.abs(out[out.length - 1].time - fitted[0].time) < TIME_EPS) out.pop();
    for (const k of fitted) out.push({ ...k });
  }
  for (const k of out) k.id = `${o.idPrefix}-${n++}`;
  return out;
}
