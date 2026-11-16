// Drawing assistants (like Krita's): infinite rulers and circles that freehand strokes snap to.
// All in artboard units. Editor-only: never exported.

import type { Assistant, PathPoint, Vec } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;

export const radiusOf = (a: Assistant): number => Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y);

/** The closest point on the assistant to p. */
export function projectOnto(as: Assistant, p: Vec): Vec {
  if (as.kind === 'line') {
    const dx = as.b.x - as.a.x, dy = as.b.y - as.a.y;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return { ...as.a };
    const t = ((p.x - as.a.x) * dx + (p.y - as.a.y) * dy) / l2;
    return { x: as.a.x + t * dx, y: as.a.y + t * dy };
  }
  const r = radiusOf(as);
  const vx = p.x - as.a.x, vy = p.y - as.a.y;
  const d = Math.hypot(vx, vy);
  if (d < 1e-9) return { ...as.b };
  return { x: as.a.x + (vx / d) * r, y: as.a.y + (vy / d) * r };
}

/** Distance from p to the assistant. */
export const distanceTo = (as: Assistant, p: Vec): number => {
  const q = projectOnto(as, p);
  return Math.hypot(q.x - p.x, q.y - p.y);
};

/** The assistant nearest to p, if one is within maxDist. */
export function nearestAssistant(list: Assistant[], p: Vec, maxDist: number): Assistant | null {
  let best: Assistant | null = null;
  let bestD = maxDist;
  for (const a of list) {
    if (a.kind === 'circle' && radiusOf(a) < 0.5) continue;
    const d = distanceTo(a, p);
    if (d <= bestD) { bestD = d; best = a; }
  }
  return best;
}

/** Bézier points for an arc of a circle from angle a0 to a1 (radians, either direction). */
export function arcPoints(c: Vec, r: number, a0: number, a1: number): PathPoint[] {
  const sweep = a1 - a0;
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-6));
  const step = sweep / n;
  const k = (4 / 3) * Math.tan(step / 4) * r;
  const pts: PathPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + i * step;
    const x = c.x + Math.cos(a) * r, y = c.y + Math.sin(a) * r;
    const tx = -Math.sin(a) * k, ty = Math.cos(a) * k; // tangent, scaled to the handle length
    pts.push({
      x: r2(x), y: r2(y),
      ...(i > 0 ? { in: { x: r2(x - tx), y: r2(y - ty) } } : {}),
      ...(i < n ? { out: { x: r2(x + tx), y: r2(y + ty) } } : {}),
    });
  }
  return pts;
}

/** A whole circle as four Bézier points, closed. */
export function circlePoints(c: Vec, r: number, start = -Math.PI / 2, dir: 1 | -1 = 1): PathPoint[] {
  const pts = arcPoints(c, r, start, start + dir * 2 * Math.PI);
  const last = pts.pop()!; // same place as the first point
  pts[0].in = last.in;
  return pts;
}

/**
 * The exact path for a stroke drawn along an assistant (samples already on it, in drawing order):
 * a straight line from the first to the last place on a ruler; on a circle the arc that was
 * travelled, or the whole circle when the stroke went (almost) all the way round.
 */
export function strokeAlong(as: Assistant, samples: Vec[]): { points: PathPoint[]; closed: boolean } | null {
  if (samples.length < 2) return null;
  if (as.kind === 'line') {
    const a = samples[0], b = samples[samples.length - 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) return null;
    return { points: [{ x: r2(a.x), y: r2(a.y) }, { x: r2(b.x), y: r2(b.y) }], closed: false };
  }
  const c = as.a, r = radiusOf(as);
  const ang = (p: Vec) => Math.atan2(p.y - c.y, p.x - c.x);
  // Unwrap the angle along the stroke to know how far round it went, and which way.
  const a0 = ang(samples[0]);
  let total = 0, prev = a0, lo = 0, hi = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = ang(samples[i]);
    let d = a - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    total += d;
    lo = Math.min(lo, total);
    hi = Math.max(hi, total);
    prev = a;
  }
  if (hi - lo >= 2 * Math.PI * 0.95) return { points: circlePoints(c, r, a0, total >= 0 ? 1 : -1), closed: true };
  if (Math.abs(total) * r < 0.5) return null;
  return { points: arcPoints(c, r, a0, a0 + total), closed: false };
}

// ---------- Switching assistants mid-stroke ----------

/** Where two assistants cross (0, 1 or 2 points). */
export function intersections(A: Assistant, B: Assistant): Vec[] {
  if (A.kind === 'line' && B.kind === 'line') {
    const d1 = { x: A.b.x - A.a.x, y: A.b.y - A.a.y }, d2 = { x: B.b.x - B.a.x, y: B.b.y - B.a.y };
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-9) return [];
    const t = ((B.a.x - A.a.x) * d2.y - (B.a.y - A.a.y) * d2.x) / den;
    return [{ x: A.a.x + t * d1.x, y: A.a.y + t * d1.y }];
  }
  if (A.kind === 'circle' && B.kind === 'line') return intersections(B, A);
  if (A.kind === 'line' && B.kind === 'circle') {
    const r = radiusOf(B);
    const f = projectOnto(A, B.a); // foot of the perpendicular from the centre
    const h2 = r * r - ((f.x - B.a.x) ** 2 + (f.y - B.a.y) ** 2);
    if (h2 < 0) return [];
    const dx = A.b.x - A.a.x, dy = A.b.y - A.a.y, l = Math.hypot(dx, dy) || 1;
    const h = Math.sqrt(h2);
    return [{ x: f.x + (dx / l) * h, y: f.y + (dy / l) * h }, { x: f.x - (dx / l) * h, y: f.y - (dy / l) * h }];
  }
  // Two circles.
  const r0 = radiusOf(A), r1 = radiusOf(B);
  const dx = B.a.x - A.a.x, dy = B.a.y - A.a.y, d = Math.hypot(dx, dy);
  if (d < 1e-9 || d > r0 + r1 || d < Math.abs(r0 - r1)) return [];
  const a = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r0 * r0 - a * a));
  const mx = A.a.x + (a * dx) / d, my = A.a.y + (a * dy) / d;
  return [{ x: mx + (h * -dy) / d, y: my + (h * dx) / d }, { x: mx - (h * -dy) / d, y: my - (h * dx) / d }];
}

/** A stroke sample: where it lands, which assistant it is on (null: drawn freely), its pen pressure. */
export type AssistedPoint = Vec & {
  as?: string | null;
  p?: number;
  /** On an assistant: where the pen really was, and how far off (screen pixels). */
  raw?: Vec;
  off?: number;
};

export interface AssistTracker {
  /** The assistant the stroke follows right now (null: free). */
  readonly current: Assistant | null;
  /** Feeds one pointer position (artboard units); returns the samples to add to the stroke. */
  push(q: Vec, free?: boolean): AssistedPoint[];
}

/**
 * Follows a pencil stroke across assistants. It starts on the one nearest the first point;
 * moving the pen away from it lets go (drawing freely from there), and running along another one
 * for a little while picks that one up. A hand-over between two assistants happens exactly where
 * they cross, when they do nearby. `unit` is one screen pixel in artboard units.
 */
export function assistTracker(list: Assistant[], start: Vec, unit: number, startFree = false): AssistTracker {
  const usable = list.filter((a) => !(a.kind === 'circle' && radiusOf(a) < 0.5));
  const START = 60 * unit, RELEASE = 26 * unit, CATCH = 9 * unit, CATCH_TRAVEL = 20 * unit;
  let cur: Assistant | null = startFree ? null : nearestAssistant(usable, start, START);
  let lastOn: Vec | null = null;
  let cand: { id: string; travel: number; last: Vec } | null = null;
  const tag = (v: Vec, as: Assistant | null): AssistedPoint => ({ x: v.x, y: v.y, as: as ? as.id : null });

  return {
    get current() { return cur; },
    push(q, free = false) {
      if (cur) {
        const d = distanceTo(cur, q);
        const others = usable.filter((a) => a.id !== cur!.id);
        const other = free ? null : nearestAssistant(others, q, CATCH);
        if (other && d > CATCH * 1.3) {
          // Over to another assistant: at their crossing if there is one close by.
          const xs = intersections(cur, other).filter((x) => Math.hypot(x.x - q.x, x.y - q.y) < RELEASE * 3);
          const x = xs.sort((m, n) => Math.hypot(m.x - q.x, m.y - q.y) - Math.hypot(n.x - q.x, n.y - q.y))[0];
          const from = cur;
          cur = other;
          cand = null;
          if (x) { lastOn = x; return [tag(x, from), tag(x, other), tag(projectOnto(other, q), other)]; }
          // No crossing nearby: a short free link from the last place on the old one.
          const p = projectOnto(other, q);
          const prev = lastOn;
          lastOn = p;
          return [...(prev ? [tag(prev, null)] : []), tag(p, null), tag(p, other)];
        }
        if (free || d > RELEASE) {
          // Let go: carry on freely from the last place on the assistant.
          const from = lastOn;
          cur = null;
          cand = null;
          return from ? [tag(from, null), tag(q, null)] : [tag(q, null)];
        }
        const p = projectOnto(cur, q);
        lastOn = p;
        return [{ ...tag(p, cur), raw: { x: q.x, y: q.y }, off: d / unit }];
      }
      // Free: pick up an assistant after running along it for a little while.
      const out: AssistedPoint[] = [tag(q, null)];
      const near = free ? null : nearestAssistant(usable, q, CATCH);
      if (!near) { cand = null; return out; }
      // Travel counted along the assistant, so crossing it on the way somewhere else does not catch.
      if (cand && cand.id === near.id) {
        const a = projectOnto(near, cand.last), b = projectOnto(near, q);
        cand.travel += Math.hypot(b.x - a.x, b.y - a.y);
      }
      else cand = { id: near.id, travel: 0, last: q };
      cand.last = q;
      if (cand.travel >= CATCH_TRAVEL) {
        const p = projectOnto(near, q);
        cur = near;
        cand = null;
        lastOn = p;
        out.push(tag(p, null), tag(p, near));
      }
      return out;
    },
  };
}

/**
 * Builds the path for a stroke whose samples are tagged with the assistant they were on:
 * runs on an assistant become exact lines and arcs, free runs are smoothed like any pencil
 * stroke, and the joins are sharp corners. `segments` are split where points were placed.
 */
export function assistedPath(
  segments: AssistedPoint[][],
  list: Assistant[],
  freeRun: (pts: Vec[]) => PathPoint[],
): { points: PathPoint[]; closed: boolean } | null {
  // Split into runs of the same assistant.
  const runs: { as: Assistant | null; pts: AssistedPoint[] }[] = [];
  for (const seg of segments) {
    let run: { as: Assistant | null; pts: AssistedPoint[] } | null = null;
    for (const p of seg) {
      const as = p.as ? list.find((a) => a.id === p.as) ?? null : null;
      if (!run || (run.as?.id ?? null) !== (as?.id ?? null)) {
        run = { as, pts: [] };
        runs.push(run);
      }
      run.pts.push(p);
    }
  }
  // Letting go: the pen drifts off before the stroke lets go, so the part where it already
  // drifted (more than a few pixels off) is drawn where the pen really went.
  for (let i = 0; i + 1 < runs.length; i++) {
    const r = runs[i], f = runs[i + 1];
    if (!r.as || f.as) continue;
    let k = r.pts.length - 1;
    while (k > 0 && (r.pts[k].off ?? 0) > 4) k--;
    if (k === r.pts.length - 1) continue;
    const moved = r.pts.slice(k + 1).map((q) => ({ x: q.raw?.x ?? q.x, y: q.raw?.y ?? q.y, as: null, p: q.p }));
    r.pts = r.pts.slice(0, k + 1);
    const keep = r.pts[k];
    f.pts = [{ x: keep.x, y: keep.y, as: null, p: keep.p }, ...moved, ...f.pts.slice(1)];
  }
  const pieces: PathPoint[][] = [];
  let single: { closed: boolean } | null = null;
  for (const r of runs) {
    if (r.as) {
      const res = strokeAlong(r.as, r.pts);
      if (!res) continue;
      if (res.closed) {
        if (runs.length === 1) single = { closed: true };
        else { const pts = res.points; pieces.push([...pts, { ...pts[0] }]); continue; }
      }
      pieces.push(res.points);
    } else {
      const pts = r.pts.filter((p, i) => i === 0 || Math.hypot(p.x - r.pts[i - 1].x, p.y - r.pts[i - 1].y) > 0.3);
      if (pts.length < 2) continue;
      pieces.push(pts.length === 2 ? pts.map((p) => ({ x: r2(p.x), y: r2(p.y) })) : freeRun(pts));
    }
  }
  if (!pieces.length) return null;
  if (single) return { points: pieces[0], closed: true };
  // Join the pieces; a shared end point keeps the incoming handle of one and the outgoing of the next.
  const out: PathPoint[] = [];
  for (const piece of pieces) {
    const first = piece[0];
    const last = out[out.length - 1];
    if (last && Math.hypot(last.x - first.x, last.y - first.y) < 0.6) {
      const merged: PathPoint = { x: last.x, y: last.y, ...(last.in ? { in: last.in } : {}), ...(first.out ? { out: first.out } : {}) };
      out[out.length - 1] = merged;
      out.push(...piece.slice(1).map((p) => ({ ...p })));
    } else {
      out.push(...piece.map((p) => ({ ...p })));
    }
  }
  // Make the first and last free of dangling handles.
  if (out.length) { delete out[0].in; delete out[out.length - 1].out; }
  return out.length >= 2 ? { points: out, closed: false } : null;
}
