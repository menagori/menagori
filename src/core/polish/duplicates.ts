// Remove duplicates: strokes drawn twice in (almost) the same place, often seen as one thick line.
// Strokes only (paths without a fill). Where two strokes run together for at least Length, within
// Distance of each other, the shorter one's doubled stretch is cut out (all of it when it is all
// doubled); the longer stroke stays as it is (equal length: the one in front stays). A stroke that
// goes back over itself loses the second pass. Only what is inside the lasso counts.

import type { PathPoint, ShapeValue, Vec } from '../types';
import type { PolishScript, PolishTarget } from './types';
import { emptyResult, settingValue } from './types';
import { insideLasso, sampleShape } from './geometry';
import type { Sample } from './geometry';
import { insertPointAt } from '../pathPoints';

/** A closed outline as an open one going once round (the start point repeated at the end). */
function unroll(s: ShapeValue): PathPoint[] {
  if (!s.closed) return s.points.map((p) => ({ ...p }));
  const first = s.points[0];
  const end: PathPoint = { x: first.x, y: first.y, ...(first.in ? { in: first.in } : {}) };
  const start: PathPoint = { ...first };
  delete start.in;
  return [start, ...s.points.slice(1).map((p) => ({ ...p })), end];
}

/** The part of an open outline between two places (segment, t), as its own points. */
function piece(pts: PathPoint[], a: { seg: number; t: number }, b: { seg: number; t: number }): PathPoint[] {
  let work = pts;
  // b first (later on the path), then a; same segment: a is re-measured on what is left.
  let ib: number;
  if (b.t >= 1 - 1e-6) ib = b.seg + 1;
  else if (b.t <= 1e-6) ib = b.seg;
  else { work = insertPointAt(work, b.seg, b.t); ib = b.seg + 1; }
  let ia: number;
  const at = a.seg === b.seg && b.t > 1e-6 && b.t < 1 - 1e-6 ? a.t / b.t : a.t;
  if (at >= 1 - 1e-6) ia = a.seg + 1;
  else if (at <= 1e-6) ia = a.seg;
  else { work = insertPointAt(work, a.seg, at); ia = a.seg + 1; ib++; }
  const out = work.slice(ia, ib + 1).map((p) => ({ ...p }));
  if (out.length) { delete out[0].in; delete out[out.length - 1].out; }
  return out;
}

export const removeDuplicates: PolishScript = {
  id: 'dupes',
  name: 'Remove duplicates',
  tip: 'Strokes drawn twice in almost the same place (they look like one thick line): the shorter one, or just its doubled part, is removed.',
  settings: [
    { key: 'distance', label: 'Distance', kind: 'number', unit: 'px', min: 0.5, max: 30, step: 0.5, default: 3, tip: 'How close two strokes must run to count as the same line' },
    { key: 'length', label: 'Length', kind: 'number', unit: 'px', min: 1, max: 200, default: 10, tip: 'How long they must run together before the doubled part is removed' },
  ],
  run(input) {
    const D = (settingValue(this, input.values, 'distance') as number) * input.unit;
    const L = (settingValue(this, input.values, 'length') as number) * input.unit;
    const step = Math.max(D / 2, 0.25 * input.unit);
    const strokes = input.targets.filter((t) => t.stroked && !t.filled && t.shape.points.length >= 2);
    const lines = strokes.map((t) => {
      const pts = unroll(t.shape);
      const samples = sampleShape({ points: pts, closed: false }, step);
      return { t, pts, samples, length: samples.length ? samples[samples.length - 1].s : 0 };
    });
    // Grid of short pieces of every stroke, for finding near neighbours quickly.
    const cell = Math.max(D * 2, 1e-6);
    const grid = new Map<string, { k: number; i: number }[]>();
    const keyOf = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    lines.forEach((l, k) => {
      for (let i = 0; i + 1 < l.samples.length; i++) {
        const a = l.samples[i].p, b = l.samples[i + 1].p;
        const cells = new Set([keyOf(a.x, a.y), keyOf(b.x, b.y), keyOf((a.x + b.x) / 2, (a.y + b.y) / 2)]);
        for (const c of cells) { const list = grid.get(c) ?? []; list.push({ k, i }); grid.set(c, list); }
      }
    });
    const segDist = (p: Vec, a: Vec, b: Vec) => {
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const u = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
      return Math.hypot(a.x + u * dx - p.x, a.y + u * dy - p.y);
    };
    /** Which stroke wins when two run together: the longer one; equal ones, the one in front. */
    const keeps = (other: { t: PolishTarget; length: number }, me: { t: PolishTarget; length: number }) =>
      other.length > me.length + 1e-6 || (Math.abs(other.length - me.length) <= 1e-6 && other.t.order > me.t.order);

    const res = emptyResult();
    let cut = 0;
    lines.forEach((me, k) => {
      const S = me.samples;
      if (S.length < 2) return;
      const doubled = S.map((s) => {
        if (!insideLasso(input.lasso, s.p)) return false;
        const gx = Math.floor(s.p.x / cell), gy = Math.floor(s.p.y / cell);
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
          for (const { k: ok, i } of grid.get(`${gx + ox},${gy + oy}`) ?? []) {
            const other = lines[ok];
            if (ok === k) {
              // Itself: only an earlier pass, far enough back along the line not to be this stretch.
              if (other.samples[i + 1].s >= s.s - Math.max(L, D * 4)) continue;
            } else if (!keeps(other, me)) continue;
            if (segDist(s.p, other.samples[i].p, other.samples[i + 1].p) <= D) return true;
          }
        }
        return false;
      });
      // Doubled stretches long enough to remove.
      const ranges: [Sample, Sample][] = [];
      for (let i = 0; i < S.length;) {
        if (!doubled[i]) { i++; continue; }
        let j = i;
        while (j + 1 < S.length && doubled[j + 1]) j++;
        if (S[j].s - S[i].s >= L) ranges.push([S[i], S[j]]);
        i = j + 1;
      }
      if (!ranges.length) return;
      const total = me.length;
      const covered = ranges.reduce((t, [a, b]) => t + (b.s - a.s), 0);
      if (covered >= total - Math.max(L / 2, D * 2)) { res.removed.push(me.t.id); cut++; return; }
      // What is left: the stretches between the removed ones, each its own path.
      const keepParts: [Sample, Sample][] = [];
      let from = S[0];
      for (const [a, b] of ranges) { if (a.s - from.s >= D) keepParts.push([from, a]); from = b; }
      if (S[S.length - 1].s - from.s >= D) keepParts.push([from, S[S.length - 1]]);
      // A closed outline whose start was kept: its last and first parts are one stretch.
      let pieces = keepParts.map(([a, b]) => piece(me.pts, a, b));
      if (me.t.shape.closed && pieces.length > 1 && keepParts[0][0] === S[0] && keepParts[keepParts.length - 1][1] === S[S.length - 1]) {
        const last = pieces.pop()!;
        pieces[0] = [...last.slice(0, -1), { ...last[last.length - 1], ...(pieces[0][0].out ? { out: pieces[0][0].out } : {}) }, ...pieces[0].slice(1)];
      }
      pieces = pieces.filter((p) => p.length >= 2);
      if (!pieces.length) { res.removed.push(me.t.id); cut++; return; }
      res.changed.push({ id: me.t.id, shape: { points: pieces[0], closed: false } });
      for (const p of pieces.slice(1)) res.added.push({ from: me.t.id, shape: { points: p, closed: false } });
      cut++;
    });
    if (cut) res.note = `Removed doubled lines from ${cut} stroke${cut > 1 ? 's' : ''}.`;
    return res;
  },
};
