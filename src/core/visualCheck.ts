// "No visible change" check: compares two versions of a project frame by frame.
// This file holds the parts that don't need a browser: which moments to look at, and how to
// compare two drawn frames (ignoring the soft, anti-aliased edge pixels that differ by a hair).

import type { Project, SceneNode } from './types';

/** Key times of every layer, recursively. */
function keyTimes(nodes: SceneNode[], out: Set<number>): void {
  for (const n of nodes) {
    for (const keys of Object.values(n.tracks)) for (const k of keys ?? []) out.add(Math.round(k.time * 1e4) / 1e4);
    if (n.children) keyTimes(n.children, out);
  }
}

/**
 * The moments to compare: every keyframe of either version, the middle of each stretch between
 * them (where easing shows most), and an even spread over the whole animation. At most `max`.
 */
export function checkTimes(a: Project, b: Project, max = 48, spread = 24): number[] {
  const D = Math.max(a.duration, b.duration);
  const end = Math.max(0, D - 1 / Math.max(1, a.fps) / 2);
  const keys = new Set<number>();
  keyTimes(a.nodes, keys);
  keyTimes(b.nodes, keys);
  const sorted = [...keys].filter((t) => t >= 0 && t <= D).sort((x, y) => x - y);
  const set = new Set<number>();
  const add = (t: number) => set.add(Math.round(Math.min(end, Math.max(0, t)) * 1e4) / 1e4);
  sorted.forEach((t, i) => { add(t); if (i < sorted.length - 1) add((t + sorted[i + 1]) / 2); });
  for (let i = 0; i <= spread; i++) add((end * i) / spread);
  let times = [...set].sort((x, y) => x - y);
  if (times.length > max) {
    // Keep an even selection (always the first and the last).
    const step = (times.length - 1) / (max - 1);
    times = Array.from({ length: max }, (_, i) => times[Math.round(i * step)]);
  }
  return times;
}

export interface FrameDiff {
  /** Pixels that clearly changed (not just an edge that moved by a hair). */
  changed: number;
  /** changed / all pixels */
  ratio: number;
  /** Largest colour difference of a changed pixel (0–255). */
  maxDiff: number;
  /** Per pixel: 1 where it changed (for the difference view). */
  mask: Uint8Array;
}

/**
 * Compares two RGBA frames of the same size. A pixel counts as changed when a channel differs
 * by more than `threshold` and at least one neighbour does too, so lone anti-aliasing pixels
 * along an edge that moved a fraction of a pixel are not counted.
 */
export function diffFrames(a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, h: number, threshold = 48): FrameDiff {
  const cand = new Uint8Array(w * h);
  const val = new Uint8Array(w * h);
  for (let i = 0, p = 0; p < w * h; p++, i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
    val[p] = d;
    if (d > threshold) cand[p] = 1;
  }
  const mask = new Uint8Array(w * h);
  let changed = 0, maxDiff = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!cand[p]) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if ((dx || dy) && xx >= 0 && xx < w && cand[yy * w + xx]) { near = true; break; }
        }
      }
      if (!near) continue;
      mask[p] = 1;
      changed++;
      if (val[p] > maxDiff) maxDiff = val[p];
    }
  }
  return { changed, ratio: changed / (w * h), maxDiff, mask };
}

export interface CheckFrame { t: number; changed: number; ratio: number }

export type Verdict = 'same' | 'tiny' | 'differs';

/** Same: nothing changed. Tiny: a few pixels somewhere (under 0.05% of the picture in every frame). */
export function verdictOf(frames: CheckFrame[]): Verdict {
  const worst = Math.max(0, ...frames.map((f) => f.ratio));
  if (frames.every((f) => f.changed === 0)) return 'same';
  return worst < 0.0005 ? 'tiny' : 'differs';
}

/** People-readable summary. */
export function describeCheck(frames: CheckFrame[]): string {
  const v = verdictOf(frames);
  const n = frames.length;
  if (v === 'same') return `Looks the same (${n} frames checked)`;
  const diff = frames.filter((f) => f.changed > 0);
  const worst = diff.reduce((a, f) => (f.ratio > a.ratio ? f : a), diff[0]);
  const pct = worst.ratio * 100;
  const share = pct < 0.01 ? 'under 0.01%' : pct < 1 ? `${pct.toFixed(2)}%` : `${pct.toFixed(1)}%`;
  if (v === 'tiny') return `Practically the same: a few pixels differ in ${diff.length} of ${n} frames (at most ${share} of the picture)`;
  return `Changes in ${diff.length} of ${n} frames, most at ${worst.t.toFixed(2)} s (${share} of the picture)`;
}
