// Snap to angles: straight lines inside the lasso turn to the nearest allowed direction (every
// `step` degrees from level: 90 = level and upright, 45 adds diagonals, 30 = 0°, 30°, 60° …).
//
// Each snapped segment a→b gets one constraint, n·(b − a) = 0 (n = the normal of its new
// direction). The points move as little as possible (least squares) so that every constraint
// holds at once, so joined lines stay joined and a shape keeps its corners. Points on a segment
// outside the lasso stay where they are, so the rest of the path does not change.

import type { PathPoint, Vec } from '../types';
import type { PolishScript } from './types';
import { emptyResult, pathTargets, settingValue } from './types';
import { dist, isCurve, segCount, splitAtLasso } from './geometry';

/**
 * Solves M x = rhs for a symmetric positive definite sparse M (rows as maps column → value),
 * by Gaussian elimination in row order. Rows along a path only touch their neighbours, so the
 * fill-in stays small (a closed path adds one column).
 */
function solveSparse(rows: Map<number, number>[], rhs: number[]): number[] {
  const m = rows.length;
  for (let i = 0; i < m; i++) {
    const ri = rows[i];
    const piv = ri.get(i)!;
    for (const [j, vij] of ri) {
      if (j <= i) continue;
      const f = vij / piv; // M is symmetric: row j's entry in column i is this one
      const rj = rows[j];
      for (const [c, v] of ri) if (c > i) rj.set(c, (rj.get(c) ?? 0) - f * v);
      rhs[j] -= f * rhs[i];
    }
  }
  const x = new Array<number>(m).fill(0);
  for (let i = m - 1; i >= 0; i--) {
    let s = rhs[i];
    for (const [c, v] of rows[i]) if (c > i) s -= v * x[c];
    x[i] = s / rows[i].get(i)!;
  }
  return x;
}

/** The nearest allowed direction (degrees, 0 ≤ a < 180, lines have no way round) and how far off it is. */
export function snapDirection(angle: number, step: number): { to: number; off: number } {
  const a = ((angle % 180) + 180) % 180;
  const to = Math.round(a / step) * step;
  // With a step that does not divide 180, the last direction before 180 and level (180 = 0) compete.
  const best = Math.abs(180 - a) < Math.abs(to - a) ? 180 : to;
  return { to: best % 180, off: Math.abs(best - a) };
}

export const snapAngles: PolishScript = {
  id: 'angles',
  parts: 'each',
  name: 'Snap to angles',
  tip: 'Straight lines inside the lasso turn to the nearest allowed direction; joined lines stay joined.',
  settings: [
    { key: 'step', label: 'Every', kind: 'number', unit: '°', min: 1, max: 90, default: 45, tip: 'The directions lines may take, counted from level: 90 = only level and upright, 45 adds the diagonals, 30 = 0°, 30°, 60°, 90°, 120°, 150°' },
    { key: 'within', label: 'Only within', kind: 'number', unit: '°', min: 1, max: 45, default: 45, tip: 'Lines further than this from an allowed direction are left as they are (45 = every line, small = only lines that are nearly there)' },
  ],
  run(input) {
    const step = settingValue(this, input.values, 'step') as number;
    const within = settingValue(this, input.values, 'within') as number;
    const res = emptyResult();
    let lines = 0, refused = 0;
    for (const t of pathTargets(input)) {
      const { shape: split, segIn } = splitAtLasso(t.shape, input.lasso);
      const pts = split.points, n = pts.length, segs = segCount(split);
      if (segs < 1) continue;
      // A point on a segment outside the lasso stays put.
      const free = pts.map(() => true);
      for (let i = 0; i < segs; i++) if (!segIn[i]) { free[i] = false; free[(i + 1) % n] = false; }
      // One constraint per straight segment to snap.
      const rows: { a: number; b: number; nx: number; ny: number; off: number }[] = [];
      for (let i = 0; i < segs; i++) {
        const a = i, b = (i + 1) % n;
        if (!segIn[i] || isCurve(pts, i) || (!free[a] && !free[b])) continue;
        const len = dist(pts[a], pts[b]);
        if (len < 1e-9) continue;
        const { to, off } = snapDirection((Math.atan2(pts[b].y - pts[a].y, pts[b].x - pts[a].x) * 180) / Math.PI, step);
        if (off > within + 1e-9) continue;
        const r = (to * Math.PI) / 180;
        rows.push({ a, b, nx: -Math.sin(r), ny: Math.cos(r), off });
      }
      if (!rows.some((r) => r.off > 1e-7)) continue;
      // Least squares: the point moves δ = Aᵀλ with (A Aᵀ) λ = −(A p) (A p = how far off each line is now).
      const at: { row: number; sign: number }[][] = pts.map(() => []);
      rows.forEach((r, k) => { if (free[r.a]) at[r.a].push({ row: k, sign: -1 }); if (free[r.b]) at[r.b].push({ row: k, sign: 1 }); });
      const M = rows.map((_, k) => new Map<number, number>([[k, 1e-9]]));
      for (const list of at) {
        for (const u of list) for (const v of list) {
          const ru = rows[u.row], rv = rows[v.row];
          M[u.row].set(v.row, (M[u.row].get(v.row) ?? 0) + u.sign * v.sign * (ru.nx * rv.nx + ru.ny * rv.ny));
        }
      }
      const rhs = rows.map((r) => -(r.nx * (pts[r.b].x - pts[r.a].x) + r.ny * (pts[r.b].y - pts[r.a].y)));
      const lambda = solveSparse(M, rhs);
      const moved: PathPoint[] = pts.map((p, i) => {
        let dx = 0, dy = 0;
        for (const { row, sign } of at[i]) { dx += sign * lambda[row] * rows[row].nx; dy += sign * lambda[row] * rows[row].ny; }
        if (!dx && !dy) return p;
        const shift = (h: Vec): Vec => ({ x: h.x + dx, y: h.y + dy });
        return { ...p, x: p.x + dx, y: p.y + dy, ...(p.in ? { in: shift(p.in) } : {}), ...(p.out ? { out: shift(p.out) } : {}) };
      });
      // A shape that can only take these directions by losing a side (a triangle with level and
      // upright lines) or turning one round is left as it was.
      let ok = true;
      for (let i = 0; i < segs && ok; i++) {
        const a0 = pts[i], b0 = pts[(i + 1) % n], a1 = moved[i], b1 = moved[(i + 1) % n];
        const l0 = dist(a0, b0);
        if (l0 < 1e-9) continue;
        const dot = (b1.x - a1.x) * (b0.x - a0.x) + (b1.y - a1.y) * (b0.y - a0.y);
        if (dist(a1, b1) < 0.25 * l0 || dot <= 0) ok = false;
      }
      if (!ok) { refused++; continue; }
      lines += rows.filter((r) => r.off > 1e-7).length;
      res.changed.push({ id: t.id, shape: { ...split, points: moved } });
    }
    const parts: string[] = [];
    if (lines) parts.push(`Turned ${lines} line${lines > 1 ? 's' : ''}.`);
    if (refused) parts.push(`${refused} shape${refused > 1 ? 's' : ''} left as ${refused > 1 ? 'they are' : 'it is'}: ${refused > 1 ? 'they' : 'it'} would lose a side with these directions.`);
    if (parts.length) res.note = parts.join(' ');
    return res;
  },
};
