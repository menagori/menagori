// Polish scripts that change points and segments inside the lasso: Round corners, Sharpen
// corners, Remove Béziers, Straighten, Clean up.

import type { PathPoint, ShapeValue, Vec } from '../types';
import type { PolishInput, PolishResult, PolishScript } from './types';
import { emptyResult, pathTargets, settingValue } from './types';
import { dist, insideLasso, isCurve, r2, segCount, shapeLength, splitAtLasso } from './geometry';
import { segmentCubic } from '../pathPoints';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Runs `fix` on every target and keeps the outlines it changed. */
function eachShape(input: PolishInput, fix: (shape: ShapeValue) => ShapeValue | null): PolishResult {
  const res = emptyResult();
  for (const t of pathTargets(input)) {
    const next = fix(t.shape);
    if (next && !same(next, t.shape)) res.changed.push({ id: t.id, shape: next });
  }
  return res;
}

/** Turn at a point, in degrees (0 = straight on, 180 = doubling back), from its neighbours. */
function turnAt(prev: Vec, p: Vec, next: Vec): number {
  const a = Math.atan2(p.y - prev.y, p.x - prev.x), b = Math.atan2(next.y - p.y, next.x - p.x);
  let d = Math.abs(b - a);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return (d * 180) / Math.PI;
}

/** How far a segment's handles are from its straight chord (0 for a straight segment). */
function bulge(c: Vec[]): number {
  const [a, , , b] = c;
  const l = dist(a, b);
  if (l < 1e-9) return Math.max(dist(c[1], a), dist(c[2], a));
  const off = (p: Vec) => Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / l;
  return Math.max(off(c[1]), off(c[2]));
}

export const roundCorners: PolishScript = {
  id: 'round',
  parts: 'each',
  name: 'Round corners',
  tip: 'Sharp corners inside the lasso get a rounded corner of the radius you set.',
  settings: [
    { key: 'radius', label: 'Radius', kind: 'number', unit: 'px', min: 1, max: 200, default: 8, tip: 'How round the corners get: small is a soft corner, big a wide curve' },
    { key: 'sharper', label: 'Only sharper than', kind: 'number', unit: '°', min: 1, max: 180, default: 150, tip: 'Corners whose angle is smaller than this get rounded (180 = every corner, 90 = only corners tighter than a right angle)' },
  ],
  run(input) {
    const R = (settingValue(this, input.values, 'radius') as number) * input.unit;
    const limit = settingValue(this, input.values, 'sharper') as number;
    return eachShape(input, (shape) => {
      const pts = shape.points;
      let changed = false;
      const out = pts.map((p, i) => {
        if (!insideLasso(input.lasso, p) || p.in || p.out) return p;
        if (!shape.closed && (i === 0 || i === pts.length - 1)) return p;
        const prev = pts[(i - 1 + pts.length) % pts.length], next = pts[(i + 1) % pts.length];
        const angle = 180 - turnAt(prev, p, next); // the corner's own angle
        if (angle >= limit || angle < 1) return p;
        if (p.radius === r2(R)) return p;
        changed = true;
        return { ...p, radius: r2(R) };
      });
      return changed ? { ...shape, points: out } : null;
    });
  },
};

export const sharpenCorners: PolishScript = {
  id: 'sharpen',
  parts: 'each',
  name: 'Sharpen corners',
  tip: 'Points inside the lasso become sharp corners: no rounding, no curve handles.',
  settings: [],
  run(input) {
    return eachShape(input, (shape) => {
      let changed = false;
      const out = shape.points.map((p) => {
        if (!insideLasso(input.lasso, p) || (!p.radius && !p.in && !p.out)) return p;
        changed = true;
        const q: PathPoint = { ...p };
        delete q.radius; delete q.in; delete q.out;
        return q;
      });
      return changed ? { ...shape, points: out } : null;
    });
  },
};

export const removeBeziers: PolishScript = {
  id: 'nobezier',
  parts: 'each',
  name: 'Remove Béziers',
  tip: 'Curved stretches inside the lasso become straight lines between their points.',
  settings: [
    { key: 'onlyNear', label: 'Only nearly straight', kind: 'toggle', default: false, tip: 'On: only curves that are almost straight already. Off: every curve inside' },
    { key: 'tol', label: 'Within', kind: 'number', unit: 'px', min: 0.5, max: 50, step: 0.5, default: 3, tip: 'With Only nearly straight: how far a curve may bulge and still count' },
  ],
  run(input) {
    const onlyNear = settingValue(this, input.values, 'onlyNear') as boolean;
    const tol = (settingValue(this, input.values, 'tol') as number) * input.unit;
    return eachShape(input, (shape) => {
      const { shape: split, segIn } = splitAtLasso(shape, input.lasso);
      const pts = split.points.map((p) => ({ ...p }));
      let changed = false;
      for (let i = 0; i < segCount(split); i++) {
        if (!segIn[i] || !isCurve(pts, i)) continue;
        if (onlyNear && bulge(segmentCubic(pts, i)) > tol) continue;
        delete pts[i].out;
        delete pts[(i + 1) % pts.length].in;
        changed = true;
      }
      return changed ? { ...split, points: pts } : null;
    });
  },
};

export const straighten: PolishScript = {
  id: 'straighten',
  parts: 'each',
  name: 'Straighten',
  tip: 'Nearly straight stretches inside the lasso become one straight line; nearly level or upright lines become exactly so.',
  settings: [
    { key: 'tol', label: 'Within', kind: 'number', unit: 'px', min: 0.5, max: 50, step: 0.5, default: 3, tip: 'How far a stretch may wander from a straight line and still be straightened' },
    { key: 'level', label: 'Level and upright', kind: 'toggle', default: true, tip: 'Lines within a few degrees of level or upright are made exactly level or upright' },
  ],
  run(input) {
    const tol = (settingValue(this, input.values, 'tol') as number) * input.unit;
    const level = settingValue(this, input.values, 'level') as boolean;
    return eachShape(input, (shape) => {
      const { shape: split, segIn } = splitAtLasso(shape, input.lasso);
      let pts = split.points.map((p) => ({ ...p }));
      let inside = segIn.slice();
      let changed = false;
      // Nearly straight curves lose their handles.
      for (let i = 0; i < segCount(split); i++) {
        if (inside[i] && isCurve(pts, i) && bulge(segmentCubic(pts, i)) <= tol) { delete pts[i].out; delete pts[(i + 1) % pts.length].in; changed = true; }
      }
      // A point between two straight segments inside, near the line past it, goes.
      for (let again = true; again;) {
        again = false;
        for (let i = 1; i < pts.length - (split.closed ? 0 : 1); i++) {
          const n = pts.length;
          if (n <= (split.closed ? 3 : 2)) break;
          const a = pts[i - 1], p = pts[i], b = pts[(i + 1) % n];
          if (!inside[i - 1] || !inside[i % inside.length] || p.in || p.out || a.out || b.in || p.radius) continue;
          const l = dist(a, b);
          const off = l > 1e-9 ? Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / l : dist(a, p);
          if (off > tol) continue;
          pts = [...pts.slice(0, i), ...pts.slice(i + 1)];
          inside = [...inside.slice(0, i), ...inside.slice(i + 1)];
          changed = again = true;
          break;
        }
      }
      if (level) {
        for (let i = 0; i < segCount({ points: pts, closed: split.closed }); i++) {
          if (!inside[i] || isCurve(pts, i)) continue;
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const ang = Math.abs((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) % 180;
          if ((ang < 4 || ang > 176) && b.y !== a.y) { b.y = a.y; changed = true; }
          else if (Math.abs(ang - 90) < 4 && b.x !== a.x) { b.x = a.x; changed = true; }
        }
      }
      return changed ? { ...split, points: pts } : null;
    });
  },
};

export const cleanUp: PolishScript = {
  id: 'cleanup',
  parts: 'each',
  name: 'Clean up',
  tip: 'Removes tiny stray strokes inside the lasso and points that sit on top of each other.',
  settings: [
    { key: 'min', label: 'Shorter than', kind: 'number', unit: 'px', min: 0.5, max: 100, step: 0.5, default: 4, tip: 'Strokes shorter than this (all inside the lasso) are deleted' },
  ],
  run(input) {
    const min = (settingValue(this, input.values, 'min') as number) * input.unit;
    const res = emptyResult();
    for (const t of pathTargets(input)) {
      const pts = t.shape.points;
      if (pts.every((p) => insideLasso(input.lasso, p)) && (pts.length < 2 || shapeLength(t.shape) < min)) { res.removed.push(t.id); continue; }
      // Points on (almost) the same spot as the one before them: merged.
      const out: PathPoint[] = [];
      for (const p of pts) {
        const last = out[out.length - 1];
        if (last && dist(last, p) < 0.5 * input.unit && insideLasso(input.lasso, p)) {
          out[out.length - 1] = { ...last, ...(p.out ? { out: p.out } : {}) };
          if (!p.out) delete out[out.length - 1].out;
          continue;
        }
        out.push(p);
      }
      // A closed ring that ends on its start: the last point goes, its curve handle (the one the
      // closing curve comes in with) moves to the first point, or the closing curve changes shape.
      while (t.shape.closed && out.length > 1 && dist(out[0], out[out.length - 1]) < 0.5 * input.unit) {
        const last = out.pop()!;
        const first: PathPoint = { ...out[0] };
        if (last.in) first.in = last.in; else delete first.in;
        out[0] = first;
      }
      if (out.length < 2) { res.removed.push(t.id); continue; }
      if (out.length !== pts.length) res.changed.push({ id: t.id, shape: { ...t.shape, points: out } });
    }
    if (res.removed.length) res.note = `Removed ${res.removed.length} tiny stroke${res.removed.length > 1 ? 's' : ''}.`;
    return res;
  },
};
