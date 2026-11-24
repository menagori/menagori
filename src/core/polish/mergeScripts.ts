// Merge points: points inside the lasso that are close together (any points, not only line ends:
// corners, middle points, closed shapes) all go to one spot, the middle of their group.
//
// Groups are seeded, not chained: the point with the most neighbours within Range starts a group
// and takes every free point within Range of it, so a group is never wider than 2 × Range (a
// chain of close points would otherwise pull a whole dense line into one spot). With *Same line
// too* off, a group takes at most one point of each path, so a line's own points never meet.
// Points of one path that end up side by side on the same spot become one point.

import type { PathPoint, Vec } from '../types';
import type { PolishScript } from './types';
import { emptyResult, pathTargets, settingValue } from './types';
import { insideLasso } from './geometry';

interface Pt { t: number; i: number; p: Vec }

export const mergePoints: PolishScript = {
  id: 'merge',
  name: 'Merge points',
  tip: 'Points close together inside the lasso all move to one spot: corners that almost touch, shapes that should share a point.',
  settings: [
    { key: 'range', label: 'Range', kind: 'number', unit: 'px', min: 0.5, max: 100, step: 0.5, default: 6, tip: 'Points this close to each other move together (small = only points that nearly touch, big = points further apart too)' },
    { key: 'same', label: 'Same line too', kind: 'toggle', default: false, tip: 'On: points of one line close together merge too (a dense line gets fewer points). Off: only points of different lines meet' },
  ],
  run(input) {
    const R = (settingValue(this, input.values, 'range') as number) * input.unit;
    const same = settingValue(this, input.values, 'same') as boolean;
    const targets = pathTargets(input);
    const pts: Pt[] = [];
    targets.forEach((t, ti) => t.shape.points.forEach((p, i) => { if (insideLasso(input.lasso, p)) pts.push({ t: ti, i, p }); }));
    // A grid of cell R: neighbours are in the 3 × 3 cells around.
    const key = (x: number, y: number) => `${Math.floor(x / R)},${Math.floor(y / R)}`;
    const grid = new Map<string, number[]>();
    pts.forEach((q, k) => { const g = key(q.p.x, q.p.y); grid.set(g, [...(grid.get(g) ?? []), k]); });
    const near = (k: number): number[] => {
      const { x, y } = pts[k].p, cx = Math.floor(x / R), cy = Math.floor(y / R), out: number[] = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (j === k || Math.hypot(pts[j].p.x - x, pts[j].p.y - y) > R) continue;
          if (!same && pts[j].t === pts[k].t) continue;
          out.push(j);
        }
      }
      return out;
    };
    const neighbours = pts.map((_, k) => near(k));
    // Densest first (ties: drawing order), so a crowded spot is one group.
    const seeds = pts.map((_, k) => k).sort((a, b) => neighbours[b].length - neighbours[a].length || a - b);
    const used = new Array<boolean>(pts.length).fill(false);
    const moveTo = new Map<string, Vec>(); // "target,index" → where it goes
    let groups = 0;
    for (const s of seeds) {
      if (used[s] || !neighbours[s].length) continue;
      const seed = pts[s].p;
      const group = [s];
      const paths = new Set([pts[s].t]);
      // Nearest first, so with one point per path each path gives its closest.
      const cand = neighbours[s].filter((j) => !used[j]).sort((a, b) => Math.hypot(pts[a].p.x - seed.x, pts[a].p.y - seed.y) - Math.hypot(pts[b].p.x - seed.x, pts[b].p.y - seed.y));
      for (const j of cand) {
        if (!same && paths.has(pts[j].t)) continue;
        group.push(j); paths.add(pts[j].t);
      }
      if (group.length < 2) continue;
      for (const k of group) used[k] = true;
      const c = { x: group.reduce((a, k) => a + pts[k].p.x, 0) / group.length, y: group.reduce((a, k) => a + pts[k].p.y, 0) / group.length };
      if (group.every((k) => pts[k].p.x === c.x && pts[k].p.y === c.y)) continue;
      for (const k of group) moveTo.set(`${pts[k].t},${pts[k].i}`, c);
      groups++;
    }
    const res = emptyResult();
    targets.forEach((t, ti) => {
      const shape = t.shape;
      let moved = false;
      const out: (PathPoint & { at?: Vec })[] = shape.points.map((p, i) => {
        const to = moveTo.get(`${ti},${i}`);
        if (!to) return p;
        moved = true;
        const dx = to.x - p.x, dy = to.y - p.y;
        const shift = (h: Vec): Vec => ({ x: h.x + dx, y: h.y + dy });
        return { ...p, x: to.x, y: to.y, ...(p.in ? { in: shift(p.in) } : {}), ...(p.out ? { out: shift(p.out) } : {}), at: to };
      });
      if (!moved) return;
      // Neighbours on one spot (both merged there): one point, the first's way in, the last's way out.
      const merged: PathPoint[] = [];
      for (const p of out) {
        const last = merged[merged.length - 1] as (PathPoint & { at?: Vec }) | undefined;
        if (last && p.at && last.at === p.at) {
          const q: PathPoint & { at?: Vec } = { ...last };
          delete q.out; if (p.out) q.out = p.out;
          delete q.radius;
          merged[merged.length - 1] = q;
          continue;
        }
        merged.push(p);
      }
      if (shape.closed && merged.length > 1) {
        const first = merged[0] as PathPoint & { at?: Vec }, last = merged[merged.length - 1] as PathPoint & { at?: Vec };
        if (first.at && first.at === last.at) {
          const q: PathPoint = { ...first };
          delete q.in; if (last.in) q.in = last.in;
          delete q.radius;
          merged[0] = q;
          merged.pop();
        }
      }
      const points = merged.map((p) => { const q = { ...p } as PathPoint & { at?: Vec }; delete q.at; return q as PathPoint; });
      if (points.length < 2) res.removed.push(t.id);
      else res.changed.push({ id: t.id, shape: { ...shape, points } });
    });
    if (groups) res.note = `Merged ${groups} spot${groups > 1 ? 's' : ''}.`;
    return res;
  },
};
