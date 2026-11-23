// Drawing assistants (like Krita's): infinite rulers, circles, parallel rulers, concentric
// circles and vanishing points that strokes snap to. One assistant is active at a time (keys 1–9, 0 for none).
// All in artboard units. Editor-only: never exported.
//
// Rulers and circles are fixed: a stroke follows the one that is there. Parallel, concentric
// and vanishing-point assistants are "families": a stroke follows the line (or circle) of the
// family that goes through where it starts, see guideFor().

import type { Assistant, PathPoint, Vec } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Rulers and circles sit in one place; parallel, concentric and vanishing-point assistants apply anywhere. */
export const isFixed = (as: Assistant): boolean => as.kind === 'line' || as.kind === 'circle';
/** Draws (and projects) as a straight line: a ruler, a parallel assistant's direction line, a vanishing point's horizon. */
export const isStraight = (as: Assistant): boolean => as.kind === 'line' || as.kind === 'parallel' || as.kind === 'vanishing';

/**
 * The exact line or circle a stroke starting at `anchor` follows: a ruler or circle itself; for a
 * parallel assistant the line through `anchor` in its direction; for a concentric one the circle
 * round its centre through `anchor`; for a vanishing point the line from it through `anchor`.
 * Keeps the assistant's id. Null when it gives no guide (a ruler with no length, a circle with no
 * size, or a stroke starting on the concentric centre or the vanishing point).
 */
export function guideFor(as: Assistant, anchor: Vec): Assistant | null {
  const dx = as.b.x - as.a.x, dy = as.b.y - as.a.y;
  if (as.kind === 'line') return Math.hypot(dx, dy) < 1e-6 ? null : as;
  if (as.kind === 'circle') return radiusOf(as) < 0.5 ? null : as;
  if (as.kind === 'parallel') {
    if (Math.hypot(dx, dy) < 1e-6) return null;
    return { id: as.id, kind: 'line', a: { ...anchor }, b: { x: anchor.x + dx, y: anchor.y + dy } };
  }
  if (as.kind === 'vanishing') {
    if (Math.hypot(anchor.x - as.a.x, anchor.y - as.a.y) < 0.5) return null;
    return { id: as.id, kind: 'line', a: { ...as.a }, b: { ...anchor } };
  }
  if (Math.hypot(anchor.x - as.a.x, anchor.y - as.a.y) < 0.5) return null;
  return { id: as.id, kind: 'circle', a: { ...as.a }, b: { ...anchor } };
}

export const radiusOf = (a: Assistant): number => Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y);

/** The closest point on the assistant to p. */
export function projectOnto(as: Assistant, p: Vec): Vec {
  if (isStraight(as)) {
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
    if (!isStraight(a) && radiusOf(a) < 0.5) continue;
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
  if (isStraight(as)) {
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

// ---------- Following an assistant while drawing ----------

/** Where two assistants cross (0, 1 or 2 points); parallel ones as their line, concentric as their circle. */
export function intersections(A: Assistant, B: Assistant): Vec[] {
  const sa = isStraight(A), sb = isStraight(B);
  if (sa && sb) {
    const d1 = { x: A.b.x - A.a.x, y: A.b.y - A.a.y }, d2 = { x: B.b.x - B.a.x, y: B.b.y - B.a.y };
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-9) return [];
    const t = ((B.a.x - A.a.x) * d2.y - (B.a.y - A.a.y) * d2.x) / den;
    return [{ x: A.a.x + t * d1.x, y: A.a.y + t * d1.y }];
  }
  if (!sa && sb) return intersections(B, A);
  if (sa && !sb) {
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
  /** The exact line or circle this stroke follows now (see guideFor); null when there is none. */
  readonly guide: Assistant | null;
  /** Every guide the stroke has followed (for assistedPath: samples are tagged with their ids). */
  readonly guides: Assistant[];
  /** True while the stroke is on the guide (false: drawing freely). */
  readonly on: boolean;
  /**
   * Feeds one pointer position (artboard units); returns the samples to add to the stroke.
   * `active`: the assistant that is active now (keys 1–9 / 0 mid-stroke); when it differs from
   * the one being followed, the stroke switches to it right here. Leave it out to keep the current one.
   */
  push(q: Vec, free?: boolean, active?: Assistant | null): AssistedPoint[];
}

/**
 * Follows a pencil stroke along the active assistant. A ruler or circle is picked up when the
 * stroke starts near it; moving the pen away lets go (drawing freely from there), and running
 * along it again for a little while picks it up again. Parallel and concentric assistants hold
 * the stroke on the line or circle through its start. Holding ⌘/Ctrl (`free`) always draws
 * freely. The active assistant can change mid-stroke (push's `active`): the stroke turns onto the
 * new one where the pen is, with a sharp corner (at the crossing, for two rulers or circles that
 * cross nearby). `unit` is one screen pixel in artboard units.
 */
export function assistTracker(active: Assistant | null, start: Vec, unit: number, startFree = false): AssistTracker {
  const START = 60 * unit, CATCH = 9 * unit, CATCH_TRAVEL = 20 * unit;
  const guides: Assistant[] = [];
  let made = 0;
  let guide: Assistant | null = null;
  let fixed = false;
  let release = Infinity;
  let on = false;
  let lastOn: Vec | null = null;
  let travel = 0;
  let last: Vec | null = null;
  const tag = (v: Vec, as: Assistant | null): AssistedPoint => ({ x: v.x, y: v.y, as: as ? as.id : null });

  /** Follows `as` from `anchor` on (parallel / concentric: the line or circle through it). */
  const follow = (as: Assistant | null, anchor: Vec) => {
    active = as;
    fixed = !!as && isFixed(as);
    release = fixed ? 26 * unit : Infinity;
    let g = as ? guideFor(as, anchor) : null;
    // Each parallel / concentric guide is its own line or circle: the same assistant picked again
    // in one stroke gets a new id, so its samples are not mixed up with the earlier guide's.
    if (g && !fixed && guides.some((x) => x.id === g!.id)) g = { ...g, id: `${g.id}~${++made}` };
    if (g && !guides.some((x) => x.id === g!.id)) guides.push(g);
    guide = g;
    travel = 0;
    last = null;
  };

  follow(active, start);
  on = !!guide && !startFree && (!fixed || distanceTo(guide!, start) <= START);

  /** The active assistant changed at q: turn onto the new one here. */
  const switchTo = (as: Assistant | null, q: Vec, free: boolean): AssistedPoint[] => {
    const prev = on ? guide : null;
    const corner = prev ? lastOn : null;
    // Rulers and circles that cross near the pen: the corner goes exactly on the crossing.
    if (prev && as && isFixed(as) && !free) {
      const g = guideFor(as, q);
      const xs = g ? intersections(prev, g).filter((x) => Math.hypot(x.x - q.x, x.y - q.y) < 26 * unit * 3) : [];
      const x = xs.sort((m, n) => Math.hypot(m.x - q.x, m.y - q.y) - Math.hypot(n.x - q.x, n.y - q.y))[0];
      if (x) {
        follow(as, q);
        on = true;
        const p = projectOnto(guide!, q);
        lastOn = p;
        return [tag(x, prev), tag(x, guide), tag(p, guide)];
      }
    }
    const anchor = corner ?? q;
    follow(as, anchor);
    const lead: AssistedPoint[] = corner ? [tag(corner, null)] : [];
    if (!guide || free) { on = false; return [...lead, tag(q, null)]; }
    if (!fixed) {
      // Parallel / concentric: on at once, through the corner (or the pen when drawing freely).
      on = true;
      const p = projectOnto(guide, q);
      lastOn = p;
      return [tag(anchor, guide), { ...tag(p, guide), raw: { x: q.x, y: q.y }, off: distanceTo(guide, q) / unit }];
    }
    // A ruler or circle: on when the pen is near it, else free until running along it.
    if (distanceTo(guide, q) <= START) {
      on = true;
      const p = projectOnto(guide, q);
      lastOn = p;
      return [...(corner ? [tag(corner, null)] : [tag(q, null)]), tag(p, null), tag(p, guide)];
    }
    on = false;
    return [...lead, tag(q, null)];
  };

  return {
    get guide() { return guide; },
    get guides() { return guides; },
    get on() { return on; },
    push(q, free = false, now) {
      if (now !== undefined && (now?.id ?? null) !== (active?.id ?? null)) return switchTo(now, q, free);
      if (!guide) return [tag(q, null)];
      if (on) {
        const d = distanceTo(guide, q);
        if (free || d > release) {
          // Let go: carry on freely from the last place on the assistant.
          const from = lastOn;
          on = false;
          travel = 0;
          last = null;
          return from ? [tag(from, null), tag(q, null)] : [tag(q, null)];
        }
        const p = projectOnto(guide, q);
        lastOn = p;
        return [{ ...tag(p, guide), raw: { x: q.x, y: q.y }, off: d / unit }];
      }
      // Free: pick it up again after running along it for a little while.
      const out: AssistedPoint[] = [tag(q, null)];
      if (free || distanceTo(guide, q) > CATCH) { travel = 0; last = null; return out; }
      // Travel counted along the assistant, so crossing it on the way somewhere else does not catch.
      if (last) {
        const a = projectOnto(guide, last), b = projectOnto(guide, q);
        travel += Math.hypot(b.x - a.x, b.y - a.y);
      }
      last = q;
      if (travel >= CATCH_TRAVEL) {
        const p = projectOnto(guide, q);
        on = true;
        travel = 0;
        last = null;
        lastOn = p;
        out.push(tag(p, null), tag(p, guide));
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

// ---------- Grid and assistant together: the stroke's ends on the grid ----------

/**
 * The place nearest p where a guide (a ruler-like line or a circle) crosses a grid line
 * (x or y a multiple of g), so a point moved there stays exactly on the guide. Null when the
 * guide crosses no grid line within about two cells of p.
 */
export function gridCrossingOn(guide: Assistant, p: Vec, g: number): Vec | null {
  if (!(g > 0)) return null;
  const cands: Vec[] = [];
  const ks = (v: number) => { const k = Math.floor(v / g); return [k - 2, k - 1, k, k + 1, k + 2, k + 3].map((n) => n * g); };
  if (isStraight(guide)) {
    const a = guide.a, dx = guide.b.x - a.x, dy = guide.b.y - a.y;
    if (Math.abs(dx) > 1e-9) for (const x of ks(p.x)) { const t = (x - a.x) / dx; cands.push({ x, y: a.y + t * dy }); }
    if (Math.abs(dy) > 1e-9) for (const y of ks(p.y)) { const t = (y - a.y) / dy; cands.push({ x: a.x + t * dx, y }); }
  } else {
    const c = guide.a, r = radiusOf(guide);
    for (const x of ks(p.x)) { const h = r * r - (x - c.x) ** 2; if (h >= 0) { const s = Math.sqrt(h); cands.push({ x, y: c.y + s }, { x, y: c.y - s }); } }
    for (const y of ks(p.y)) { const h = r * r - (y - c.y) ** 2; if (h >= 0) { const s = Math.sqrt(h); cands.push({ x: c.x + s, y }, { x: c.x - s, y }); } }
  }
  let best: Vec | null = null, bestD = g * 2;
  for (const q of cands) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bestD) { bestD = d; best = q; } }
  return best;
}

/**
 * Snap to grid and an assistant together: only the stroke's first and last samples go to the
 * grid. An end on a guide slides along it to where it crosses a grid line (so the line or arc
 * stays exact); a free end goes to the nearest grid point. `start` forces the first sample
 * (a parallel / concentric stroke that was started on a grid point). Returns new segments.
 */
export function snapStrokeEnds(segments: AssistedPoint[][], guides: Assistant[], g: number, start?: Vec): AssistedPoint[][] {
  const segs = segments.map((s) => s.map((p) => ({ ...p })));
  const nonEmpty = segs.filter((s) => s.length);
  if (!nonEmpty.length || !(g > 0)) return segs;
  const place = (p: AssistedPoint) => {
    const guide = p.as ? guides.find((x) => x.id === p.as) : undefined;
    const q = guide ? gridCrossingOn(guide, p, g) : { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g };
    if (q) { p.x = q.x; p.y = q.y; delete p.raw; p.off = 0; }
  };
  const first = nonEmpty[0][0];
  if (start) { first.x = start.x; first.y = start.y; } else place(first);
  const lastSeg = nonEmpty[nonEmpty.length - 1];
  const last = lastSeg[lastSeg.length - 1];
  if (last !== first) place(last);
  return segs;
}
