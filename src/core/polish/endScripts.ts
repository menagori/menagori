// Polish scripts for line ends inside the lasso: Close corners (ends meet where their lines cross,
// keeping both directions), Meet at one point (a cluster of ends goes to one point), Join ends
// (touching ends become one path).

import type { PathPoint, ShapeValue, Vec } from '../types';
import type { PolishInput, PolishResult, PolishScript, PolishTarget } from './types';
import { emptyResult, pathTargets, settingValue } from './types';
import { dist, endDirection, insideLasso, lineCross, moveEnd, sampleShape } from './geometry';
import { reversePoints } from '../pathPoints';

interface End { t: PolishTarget; atStart: boolean; p: Vec; dir: Vec }

/** Open paths' ends inside the lasso. */
function endsInside(input: PolishInput): End[] {
  const out: End[] = [];
  for (const t of pathTargets(input)) {
    const pts = t.shape.points;
    if (t.shape.closed || pts.length < 2) continue;
    for (const atStart of [true, false]) {
      const p = atStart ? pts[0] : pts[pts.length - 1];
      if (insideLasso(input.lasso, p)) out.push({ t, atStart, p, dir: endDirection(pts, atStart) });
    }
  }
  return out;
}

/** Pairs of ends (from different places) within `gap`, nearest first, each end used once. */
function pairUp(ends: End[], gap: number, ok: (a: End, b: End) => boolean = () => true): [End, End][] {
  const cand: { a: End; b: End; d: number }[] = [];
  for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
    const a = ends[i], b = ends[j];
    if (a.t === b.t && a.atStart === b.atStart) continue;
    const d = dist(a.p, b.p);
    if (d <= gap && ok(a, b)) cand.push({ a, b, d });
  }
  cand.sort((x, y) => x.d - y.d);
  const used = new Set<End>();
  const out: [End, End][] = [];
  for (const { a, b } of cand) {
    if (used.has(a) || used.has(b)) continue;
    used.add(a); used.add(b);
    out.push([a, b]);
  }
  return out;
}

/** Working copies of the outlines being changed. */
class Shapes {
  private map = new Map<string, ShapeValue>();
  constructor(private input: PolishInput) {}
  get(id: string): ShapeValue { return this.map.get(id) ?? this.input.targets.find((t) => t.id === id)!.shape; }
  set(id: string, s: ShapeValue) { this.map.set(id, s); }
  moveEnd(e: End, to: Vec) { const s = this.get(e.t.id); this.set(e.t.id, { ...s, points: moveEnd(s.points, e.atStart, to) }); }
  result(removed: string[] = []): PolishResult {
    const res = emptyResult();
    for (const [id, s] of this.map) if (!removed.includes(id)) res.changed.push({ id, shape: s });
    res.removed = removed;
    return res;
  }
}

/**
 * Two paths made one at a shared point: `a`'s end and `b`'s end are both at `at`. Returns the
 * points of the joined path (a's points first). A path joined to itself is closed instead.
 */
function joinAt(a: ShapeValue, aStart: boolean, b: ShapeValue, bStart: boolean, at: Vec): PathPoint[] {
  const A = aStart ? reversePoints(a.points) : a.points.map((p) => ({ ...p })); // its joined end last
  const B = bStart ? b.points.map((p) => ({ ...p })) : reversePoints(b.points); // its joined end first
  const last = A[A.length - 1], first = B[0];
  const joint: PathPoint = { x: at.x, y: at.y, ...(last.in ? { in: last.in } : {}), ...(first.out ? { out: first.out } : {}) };
  return [...A.slice(0, -1), joint, ...B.slice(1)];
}

/** A path whose two ends are at `at` closed there. */
function closeAt(s: ShapeValue, at: Vec): ShapeValue {
  const pts = s.points.map((p) => ({ ...p }));
  const first = pts[0], last = pts.pop()!;
  pts[0] = { ...first, x: at.x, y: at.y, ...(last.in ? { in: last.in } : {}) };
  return { points: pts, closed: true };
}

export const closeCorners: PolishScript = {
  id: 'corners',
  parts: 'each',
  name: 'Close corners',
  tip: 'Line ends that almost meet are extended or trimmed to where their lines cross, without changing either line’s direction. A lone end is taken onto the nearest line (a T).',
  settings: [
    { key: 'gap', label: 'Gap', kind: 'number', unit: 'px', min: 1, max: 100, default: 12, tip: 'How far apart two ends (or an end and a line) may be and still be closed' },
    { key: 'join', label: 'Join into one path', kind: 'toggle', default: false, tip: 'On: two lines that meet become one path (a line meeting itself is closed). Off: they only touch' },
  ],
  run(input) {
    const gap = (settingValue(this, input.values, 'gap') as number) * input.unit;
    const join = settingValue(this, input.values, 'join') as boolean;
    const ends = endsInside(input);
    const shapes = new Shapes(input);
    const done = new Set<End>();
    const removed: string[] = [];
    const joined = new Set<string>();
    let corners = 0, tees = 0;
    for (const [a, b] of pairUp(ends, gap)) {
      const x = lineCross(a.p, a.dir, b.p, b.dir);
      // The crossing must be near (ends move along their own lines, forward or back).
      if (!x || Math.abs(x.s) > gap * 2 || Math.abs(x.u) > gap * 2) continue;
      done.add(a); done.add(b);
      corners++;
      if (join && !joined.has(a.t.id) && !joined.has(b.t.id)) {
        if (a.t === b.t) { shapes.moveEnd(a, x.at); shapes.moveEnd(b, x.at); shapes.set(a.t.id, closeAt(shapes.get(a.t.id), x.at)); joined.add(a.t.id); continue; }
        shapes.set(a.t.id, { points: joinAt(shapes.get(a.t.id), a.atStart, shapes.get(b.t.id), b.atStart, x.at), closed: false });
        removed.push(b.t.id);
        joined.add(a.t.id); joined.add(b.t.id);
        continue;
      }
      shapes.moveEnd(a, x.at);
      shapes.moveEnd(b, x.at);
    }
    // Ends left over: onto the nearest line along their own direction (a T).
    const lines = pathTargets(input).map((t) => ({ t, pts: sampleShape(t.shape, Math.max(input.unit, 1)).map((s) => s.p) }));
    for (const e of ends) {
      if (done.has(e) || joined.has(e.t.id)) continue;
      let best: { at: Vec; s: number } | null = null;
      for (const { t, pts } of lines) {
        for (let i = 0; i + 1 < pts.length; i++) {
          const p = pts[i], q = pts[i + 1];
          // Not the end's own last bit of line.
          if (t === e.t && Math.min(dist(p, e.p), dist(q, e.p)) < gap) continue;
          const seg = { x: q.x - p.x, y: q.y - p.y };
          const c = lineCross(e.p, e.dir, p, seg);
          if (!c || c.u < 0 || c.u > 1 || Math.abs(c.s) > gap || c.s < -gap / 2) continue;
          if (!best || Math.abs(c.s) < Math.abs(best.s)) best = { at: c.at, s: c.s };
        }
      }
      if (best && Math.abs(best.s) > 1e-3) { shapes.moveEnd(e, best.at); tees++; }
    }
    const res = shapes.result(removed);
    if (corners || tees) res.note = [corners ? `${corners} corner${corners > 1 ? 's' : ''} closed` : '', tees ? `${tees} end${tees > 1 ? 's' : ''} taken onto a line` : ''].filter(Boolean).join(', ') + '.';
    return res;
  },
};

export const meetAtPoint: PolishScript = {
  id: 'meet',
  name: 'Meet at one point',
  tip: 'Line ends close together all go to one point, the one nearest to all their lines. The lines’ last stretches turn a little to get there.',
  settings: [
    { key: 'gap', label: 'Gap', kind: 'number', unit: 'px', min: 1, max: 100, default: 12, tip: 'Ends this close to each other meet' },
  ],
  run(input) {
    const gap = (settingValue(this, input.values, 'gap') as number) * input.unit;
    const ends = endsInside(input);
    // Groups of ends linked by being within the gap.
    const parent = ends.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
      if (ends[i].t === ends[j].t && ends[i].atStart === ends[j].atStart) continue;
      if (dist(ends[i].p, ends[j].p) <= gap) parent[find(i)] = find(j);
    }
    const groups = new Map<number, End[]>();
    ends.forEach((e, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), e]); });
    const shapes = new Shapes(input);
    let met = 0;
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const c = { x: g.reduce((s, e) => s + e.p.x, 0) / g.length, y: g.reduce((s, e) => s + e.p.y, 0) / g.length };
      // The point nearest to all the lines (least squares); the centre when they are nearly parallel.
      let a = 0, b = 0, d = 0, bx = 0, by = 0;
      for (const e of g) {
        const nx = -e.dir.y, ny = e.dir.x; // distance to a line = along its normal
        a += nx * nx; b += nx * ny; d += ny * ny;
        const k = nx * e.p.x + ny * e.p.y;
        bx += nx * k; by += ny * k;
      }
      const det = a * d - b * b;
      let at = c;
      if (det > 1e-3) {
        const p = { x: (d * bx - b * by) / det, y: (a * by - b * bx) / det };
        if (dist(p, c) <= gap * 2) at = p;
      }
      for (const e of g) shapes.moveEnd(e, at);
      met++;
    }
    const res = shapes.result();
    if (met) res.note = `${met} meeting point${met > 1 ? 's' : ''}.`;
    return res;
  },
};

export const joinEnds: PolishScript = {
  id: 'join',
  name: 'Join ends',
  tip: 'Ends that touch become one path (only lines that look the same). A line whose two ends touch is closed.',
  settings: [
    { key: 'gap', label: 'Gap', kind: 'number', unit: 'px', min: 0.5, max: 50, step: 0.5, default: 2, tip: 'How close two ends must be to be joined' },
  ],
  run(input) {
    const gap = (settingValue(this, input.values, 'gap') as number) * input.unit;
    const ends = endsInside(input);
    const shapes = new Shapes(input);
    const removed: string[] = [];
    const joined = new Set<string>();
    let n = 0;
    for (const [a, b] of pairUp(ends, gap, (x, y) => x.t === y.t || x.t.styleKey === y.t.styleKey)) {
      if (joined.has(a.t.id) || joined.has(b.t.id)) continue;
      const at = { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 };
      if (a.t === b.t) {
        if (a.t.shape.points.length < 3) continue;
        shapes.set(a.t.id, closeAt(shapes.get(a.t.id), at));
      } else {
        shapes.set(a.t.id, { points: joinAt(shapes.get(a.t.id), a.atStart, shapes.get(b.t.id), b.atStart, at), closed: false });
        removed.push(b.t.id);
        joined.add(b.t.id);
      }
      joined.add(a.t.id);
      n++;
    }
    const res = shapes.result(removed);
    if (n) res.note = `${n} join${n > 1 ? 's' : ''}. Run again to join more (each path joins once per run).`;
    return res;
  },
};
