// Pencil "Lines & arcs": turns a freehand stroke into straight lines and circular arcs only,
// like drawing assistants that are found from the stroke itself. Sharp turns become corners.
// All in artboard units; `unit` is one screen pixel in artboard units.

import { arcPoints, circlePoints, intersections, projectOnto } from './assistants';
import type { Assistant, PathPoint, ShapeValue, Vec } from './types';
import { samplePath } from './widthStroke';

const r2 = (n: number) => Math.round(n * 100) / 100;
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Evenly spaced points along a polyline. */
export function resample(pts: Vec[], step: number): Vec[] {
  if (pts.length < 2) return pts.map((p) => ({ ...p }));
  const out: Vec[] = [{ ...pts[0] }];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const l = dist(a, b);
    if (l < 1e-9) continue;
    let s = step - carry;
    while (s <= l) {
      out.push({ x: a.x + ((b.x - a.x) * s) / l, y: a.y + ((b.y - a.y) * s) / l });
      s += step;
    }
    carry = l - (s - step);
  }
  const last = pts[pts.length - 1];
  if (dist(out[out.length - 1], last) > step * 0.3) out.push({ ...last });
  return out;
}

/** Light smoothing against hand jitter; the ends stay put. */
export function smooth(pts: Vec[], passes = 2): Vec[] {
  let cur = pts;
  for (let k = 0; k < passes; k++) {
    cur = cur.map((p, i) => (i === 0 || i === cur.length - 1 ? p : { x: (cur[i - 1].x + 2 * p.x + cur[i + 1].x) / 4, y: (cur[i - 1].y + 2 * p.y + cur[i + 1].y) / 4 }));
  }
  return cur;
}

/** Turning angle at i over `win` samples each side (0 … π). */
function turnAt(pts: Vec[], i: number, win: number): number {
  const a = pts[Math.max(0, i - win)], b = pts[i], c = pts[Math.min(pts.length - 1, i + win)];
  if (a === b || b === c) return 0;
  let d = Math.abs(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x));
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

/**
 * Indices of real corners: a sharp turn within a few pixels. A round turn (a fingertip) turns
 * as much in the end but spread over a longer stretch, so it stays a curve: the turn over the
 * short window must be most of the turn over a three times longer one.
 */
export function cornerIndices(pts: Vec[], win: number, minAngle: number): number[] {
  const n = pts.length;
  const score: number[] = new Array(n).fill(0);
  for (let i = win; i < n - win; i++) {
    const near = turnAt(pts, i, win);
    if (near < minAngle) continue;
    const far = turnAt(pts, i, win * 3);
    if (near >= far * 0.6) score[i] = near;
  }
  const out: number[] = [];
  for (let i = win; i < n - win; i++) {
    if (!score[i]) continue;
    let isMax = true;
    for (let j = Math.max(0, i - win * 2); j <= Math.min(n - 1, i + win * 2); j++) if (score[j] > score[i] || (score[j] === score[i] && j < i)) { isMax = false; break; }
    if (isMax) out.push(i);
  }
  return out;
}

type Fit = Assistant & { err: number; rms: number };

/** Best straight line through the points (total least squares). */
function fitLine(pts: Vec[]): Fit {
  const n = pts.length;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(th), uy = Math.sin(th);
  let err = 0, sq = 0;
  for (const p of pts) { const d = Math.abs(-(p.x - mx) * uy + (p.y - my) * ux); err = Math.max(err, d); sq += d * d; }
  return { id: 'l', kind: 'line', a: { x: mx, y: my }, b: { x: mx + ux, y: my + uy }, err, rms: Math.sqrt(sq / n) };
}

/** Best circle through the points (algebraic fit), or null when they are (nearly) straight. */
function fitCircle(pts: Vec[]): Fit | null {
  const n = pts.length;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= n; my /= n;
  // Solve for x² + y² + D x + E y + F = 0 around the mean.
  let sxx = 0, syy = 0, sxy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0;
  for (const p of pts) {
    const x = p.x - mx, y = p.y - my, z = x * x + y * y;
    sxx += x * x; syy += y * y; sxy += x * y; sx += x; sy += y; sxz += x * z; syz += y * z; sz += z;
  }
  // Cramer's rule on the 3×3 normal equations [sxx sxy sx; sxy syy sy; sx sy n]·[D E F] = -[sxz syz sz].
  const det3 = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const D0 = det3(sxx, sxy, sx, sxy, syy, sy, sx, sy, n);
  if (Math.abs(D0) < 1e-9) return null;
  const b0 = -sxz, b1 = -syz, b2 = -sz;
  const D = det3(b0, sxy, sx, b1, syy, sy, b2, sy, n) / D0;
  const E = det3(sxx, b0, sx, sxy, b1, sy, sx, b2, n) / D0;
  const F = det3(sxx, sxy, b0, sxy, syy, b1, sx, sy, b2) / D0;
  const cx = -D / 2, cy = -E / 2;
  const rr = cx * cx + cy * cy - F;
  if (!(rr > 0)) return null;
  const r = Math.sqrt(rr);
  let err = 0, sq = 0;
  for (const p of pts) { const d = Math.abs(Math.hypot(p.x - mx - cx, p.y - my - cy) - r); err = Math.max(err, d); sq += d * d; }
  const c = { x: cx + mx, y: cy + my };
  return { id: 'c', kind: 'circle', a: c, b: { x: c.x + r, y: c.y }, err, rms: Math.sqrt(sq / n) };
}

interface Piece { fit: Fit; i0: number; i1: number }

/**
 * A line that fits only because the tolerance is wide, while the drawing clearly bends there
 * (an arc follows it far better): not a line. Keeps lines from swallowing fingertips.
 */
function bends(sub: Vec[], line: Fit, tol: number): boolean {
  if (sub.length < 6 || line.err < tol * 0.4) return false;
  const c = fitCircle(sub);
  return !!c && c.rms < line.rms * 0.45;
}

/** The samples i..j, thinned to at most ~48 for speed (ends kept). */
function thin(pts: Vec[], i: number, j: number): Vec[] {
  const len = j - i + 1;
  if (len <= 48) return pts.slice(i, j + 1);
  const k = len / 47;
  const out: Vec[] = [];
  for (let m = 0; m < 47; m++) out.push(pts[i + Math.round(m * k)]);
  out.push(pts[j]);
  return out;
}

/**
 * Splits one run (no corners inside) into the fewest lines and arcs that stay within tol;
 * among equally short splits, the one that follows the drawing closest, lines before arcs.
 */
function fitRun(pts: Vec[], tol: number, maxR: number): Piece[] {
  const n = pts.length;
  const cost: number[] = new Array(n).fill(Infinity);
  const from: (Piece | null)[] = new Array(n).fill(null);
  cost[0] = 0;
  for (let i = 0; i < n - 1; i++) {
    if (cost[i] === Infinity) continue;
    let fails = 0;
    for (let j = i + 1; j < Math.min(n, i + MAX_SPAN); j++) {
      const sub = thin(pts, i, j);
      let fit: Fit | null = null, c = Infinity;
      const line = fitLine(sub);
      if (line.err <= tol && !bends(sub, line, tol)) { fit = line; c = 1 + MISS * (j - i + 1) * (line.rms / tol) ** 2; }
      if (sub.length >= 4 && !(line.err <= tol && line.rms < tol * 0.25)) {
        const circ = fitCircle(sub);
        if (circ && circ.err <= tol && Math.hypot(circ.b.x - circ.a.x, circ.b.y - circ.a.y) <= maxR) {
          // An arc that hardly bends (a small sagitta) is a line drawn unsteadily: it costs more.
          const r = Math.hypot(circ.b.x - circ.a.x, circ.b.y - circ.a.y);
          const chord = dist(sub[0], sub[sub.length - 1]);
          const sag = r - Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2));
          const cc = 1.15 + MISS * (j - i + 1) * (circ.rms / tol) ** 2 + (sag < tol * 2.5 ? 0.6 : 0);
          if (cc < c) { fit = circ; c = cc; }
        }
      }
      if (!fit) {
        if (j === i + 1) { fit = line; c = 1.5; } // two samples always make a line
        else if (++fails > 8) break;
        else continue;
      } else fails = 0;
      if (cost[i] + c < cost[j]) { cost[j] = cost[i] + c; from[j] = { fit, i0: i, i1: j }; }
    }
  }
  const pieces: Piece[] = [];
  for (let j = n - 1; j > 0;) {
    const p = from[j]!;
    pieces.unshift(p);
    j = p.i0;
  }
  // Spans are capped for speed: join neighbours that are really one line or one arc.
  for (let k = 0; k + 1 < pieces.length;) {
    const a = pieces[k], b = pieces[k + 1];
    let merged: Fit | null = null;
    const sub = thin(pts, a.i0, b.i1);
    const l = fitLine(sub);
    if (l.err <= tol && !bends(sub, l, tol)) merged = l;
    else {
      const c = fitCircle(sub);
      if (c && c.err <= tol && Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y) <= maxR) merged = c;
    }
    if (merged) pieces.splice(k, 2, { fit: merged, i0: a.i0, i1: b.i1 });
    else k++;
  }
  return pieces;
}

const MAX_SPAN = 110;
/**
 * Cost of straying from the drawing, per sample, against the cost of one more piece. Higher keeps
 * closer to what was drawn (a straight edge stays a line next to a round tip, rather than one
 * looser arc for both).
 */
const MISS = 0.2;

/** Circle through three points, or null when they are in a line. */
function circleThrough(a: Vec, b: Vec, c: Vec): { c: Vec; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { c: { x: ux, y: uy }, r: Math.hypot(a.x - ux, a.y - uy) };
}

/** Bézier points for the arc from p through m to q (a straight line if they are in a line). */
function arcThrough(p: Vec, m: Vec, q: Vec, maxR: number): PathPoint[] {
  const circ = circleThrough(p, m, q);
  if (!circ || circ.r > maxR) return [{ x: r2(p.x), y: r2(p.y) }, { x: r2(q.x), y: r2(q.y) }];
  const ang = (v: Vec) => Math.atan2(v.y - circ.c.y, v.x - circ.c.x);
  const a0 = ang(p), am = ang(m), a1 = ang(q);
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // Go round the way that passes m.
  const ccw = norm(am - a0) <= norm(a1 - a0);
  const sweep = ccw ? norm(a1 - a0) : -norm(a0 - a1);
  const pts = arcPoints(circ.c, circ.r, a0, a0 + sweep);
  pts[0] = { ...pts[0], x: r2(p.x), y: r2(p.y) };
  pts[pts.length - 1] = { ...pts[pts.length - 1], x: r2(q.x), y: r2(q.y) };
  return pts;
}

/** Where two neighbouring pieces meet: at their crossing near the shared sample, else between them. */
function joinPoint(a: Fit, b: Fit, s: Vec, tol: number): Vec {
  const xs = intersections(a, b).filter((x) => dist(x, s) < tol * 3).sort((m, n) => dist(m, s) - dist(n, s));
  if (xs[0]) return xs[0];
  const pa = projectOnto(a, s), pb = projectOnto(b, s);
  return { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
}

// ---------- Tidying rules ----------

const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const unitDir = (f: Fit): Vec => { const dx = f.b.x - f.a.x, dy = f.b.y - f.a.y, l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; };
const radius = (f: Fit) => Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
const circleFit = (c: Vec, r: number, err = 0): Fit => ({ id: 'c', kind: 'circle', a: c, b: { x: c.x + r, y: c.y }, err, rms: err });

/** Almost horizontal or vertical lines become exactly so (through the middle of what was drawn). */
function snapToAxis(f: Fit, maxDeg = 7): Fit {
  if (f.kind !== 'line') return f;
  const d = unitDir(f), lim = Math.sin((maxDeg * Math.PI) / 180);
  if (Math.abs(d.y) < lim && d.y !== 0) return { ...f, b: { x: f.a.x + 1, y: f.a.y } };
  if (Math.abs(d.x) < lim && d.x !== 0) return { ...f, b: { x: f.a.x, y: f.a.y + 1 } };
  return f;
}

/** Which way a run of samples turns: 1, -1 or 0. */
function turnDir(s: Vec[]): number {
  const a = s[0], m = s[Math.floor(s.length / 2)], b = s[s.length - 1];
  return Math.sign(cross({ x: m.x - a.x, y: m.y - a.y }, { x: b.x - m.x, y: b.y - m.y }));
}

/**
 * The circle that touches both lines (each line is a tangent), as near to centre c as it can be:
 * its centre is c moved onto the line that is equally far from both. t1 and t2 are where it touches.
 */
function tangentCircle(l1: Fit, l2: Fit, c: Vec): { c: Vec; r: number; t1: Vec; t2: Vec } | null {
  const d1 = unitDir(l1), d2 = unitDir(l2);
  const x = cross(d1, d2);
  let centre: Vec;
  if (Math.abs(x) < 1e-3) {
    // Parallel: the centre lies midway between them.
    const o = projectOnto(l2, l1.a);
    const m = { x: (l1.a.x + o.x) / 2, y: (l1.a.y + o.y) / 2 };
    const t = (c.x - m.x) * d1.x + (c.y - m.y) * d1.y;
    centre = { x: m.x + d1.x * t, y: m.y + d1.y * t };
  } else {
    // Crossing at P: the centre lies on one of the two bisectors, the one nearer to c.
    const w = { x: l2.a.x - l1.a.x, y: l2.a.y - l1.a.y };
    const t = cross(w, d2) / x;
    const P = { x: l1.a.x + d1.x * t, y: l1.a.y + d1.y * t };
    let best: Vec | null = null, bd = Infinity;
    for (const sgn of [1, -1]) {
      const b = { x: d1.x + sgn * d2.x, y: d1.y + sgn * d2.y }, bl = Math.hypot(b.x, b.y);
      if (bl < 1e-6) continue;
      const u = ((c.x - P.x) * b.x + (c.y - P.y) * b.y) / (bl * bl);
      const q = { x: P.x + b.x * u, y: P.y + b.y * u };
      const dd = dist(q, c);
      if (dd < bd) { bd = dd; best = q; }
    }
    if (!best) return null;
    centre = best;
  }
  const t1 = projectOnto(l1, centre), t2 = projectOnto(l2, centre);
  const r = dist(centre, t1);
  return r > 1e-6 ? { c: centre, r, t1, t2 } : null;
}

/**
 * Turns a pencil stroke into lines and arcs. `segments` are the stroke split where points were
 * placed by hand (those stay corners). tolPx: how far (screen pixels) the result may stray from
 * the drawn line; bigger is tidier. close: true / false closes it or keeps it open; a number
 * closes it when its ends are that near (screen pixels; 0 never).
 */
export function fitLinesAndArcs(segments: Vec[][], unit: number, tolPx: number, close: boolean | number = 12, rules = true): { points: PathPoint[]; closed: boolean } {
  const tol = tolPx * unit;
  const step = Math.max(0.3 * unit, tol / 3);
  const maxR = 4000 * unit;
  type Placed = { fit: Fit; samples: Vec[] };
  const placed: Placed[] = [];
  const hard: boolean[] = []; // placed[k] starts at a placed-by-hand corner
  const corner: boolean[] = []; // placed[k] starts at any corner (placed or found)
  for (const seg of segments) {
    const even = resample(seg.filter((p, i) => i === 0 || dist(p, seg[i - 1]) > 1e-6), step);
    const pts = smooth(even);
    if (pts.length < 2) continue;
    // Corners are found on the lightly smoothed stroke, so the smoothing does not round them off.
    const win = Math.max(1, Math.round((8 * unit) / step));
    const cuts = [0, ...cornerIndices(smooth(even, 1), win, (55 * Math.PI) / 180), pts.length - 1];
    for (let c = 0; c + 1 < cuts.length; c++) {
      const run = pts.slice(cuts[c], cuts[c + 1] + 1);
      if (run.length < 2) continue;
      fitRun(run, tol, maxR).forEach((pc, k) => {
        hard.push(c === 0 && k === 0 && placed.length > 0);
        corner.push(k === 0 && placed.length > 0);
        placed.push({ fit: pc.fit, samples: run.slice(pc.i0, pc.i1 + 1) });
      });
    }
  }
  if (!placed.length) return { points: [], closed: false };

  // Rule: almost horizontal or vertical lines are made exactly horizontal or vertical.
  if (rules) for (const p of placed) p.fit = snapToAxis(p.fit);

  // Rule: two arcs bending the same way do not sit next to each other; they become one arc when
  // one arc can stand for both. (Arcs bending opposite ways stay: they make an S.)
  for (let k = 0; rules && k + 1 < placed.length;) {
    const A = placed[k], B = placed[k + 1];
    if (A.fit.kind === 'circle' && B.fit.kind === 'circle' && !corner[k + 1] && turnDir(A.samples) === turnDir(B.samples)) {
      const all = [...A.samples, ...B.samples.slice(1)];
      const f = fitCircle(thin(all, 0, all.length - 1));
      if (f && f.err <= tol * 2.5 && radius(f) <= maxR) {
        placed.splice(k, 2, { fit: f, samples: all });
        hard.splice(k + 1, 1);
        corner.splice(k + 1, 1);
        continue;
      }
    }
    k++;
  }

  const first = placed[0].samples[0];
  const lastPiece = placed[placed.length - 1];
  const last = lastPiece.samples[lastPiece.samples.length - 1];
  let total = 0;
  for (const p of placed) for (let i = 1; i < p.samples.length; i++) total += dist(p.samples[i], p.samples[i - 1]);
  const closed = close === true ? placed.length > 1 || placed[0].fit.kind === 'circle'
    : close === false ? false
    : close > 0 && segments.length === 1 && total > 60 * unit && dist(first, last) < close * unit;

  // One arc all the way round: a circle.
  if (closed && placed.length <= 2 && placed.every((p) => p.fit.kind === 'circle')) {
    const f = placed[0].fit;
    const all = placed.flatMap((p) => p.samples);
    const c = { x: 0, y: 0 };
    // Average the two fits if the stroke came out as two arcs of the same circle.
    for (const p of placed) { c.x += p.fit.a.x / placed.length; c.y += p.fit.a.y / placed.length; }
    const r = placed.reduce((s, p) => s + Math.hypot(p.fit.b.x - p.fit.a.x, p.fit.b.y - p.fit.a.y), 0) / placed.length;
    const turn = (all[1].x - all[0].x) * (all[0].y - c.y) - (all[1].y - all[0].y) * (all[0].x - c.x);
    const start = Math.atan2(all[0].y - f.a.y, all[0].x - f.a.x);
    return { points: circlePoints(c, r, start, turn < 0 ? 1 : -1), closed: true };
  }

  // Rule: where a line runs smoothly into an arc, the line is a tangent of the arc. An arc between
  // two lines touches both (between parallel lines it is a half circle exactly as wide as the gap,
  // so it never bulges outside them).
  const fixed = new Map<number, Vec>(); // join before piece k -> where it must be
  const forward = (p: Placed, t: Vec, fromStart: boolean) => {
    const a = p.samples[0], b = p.samples[p.samples.length - 1];
    const along = { x: b.x - a.x, y: b.y - a.y };
    return fromStart ? (t.x - a.x) * along.x + (t.y - a.y) * along.y > 0 : (b.x - t.x) * along.x + (b.y - t.y) * along.y > 0;
  };
  // A U-turn between two lines with no arc found (a tight tip, perhaps with a short flat line
  // across it): put the touching arc in.
  for (let k = 1; rules && k < placed.length; k++) {
    const A = placed[k - 1];
    let B = placed[k];
    if (corner[k] || A.fit.kind !== 'line' || B.fit.kind !== 'line') continue;
    const C2 = placed[k + 1];
    if (C2 && C2.fit.kind === 'line' && !corner[k + 1]) {
      const m0 = B.samples[0], m1 = B.samples[B.samples.length - 1];
      const gap = dist(projectOnto(A.fit, m0), projectOnto(C2.fit, m0));
      const ua = unitDir(A.fit), uc = unitDir(C2.fit);
      if (Math.abs(cross(ua, uc)) < 0.5 && dist(m0, m1) <= gap * 1.6) {
        // The flat line across the tip goes; the arc takes its place.
        C2.samples = [...B.samples, ...C2.samples.slice(1)];
        placed.splice(k, 1);
        hard.splice(k + 1, 1);
        corner.splice(k + 1, 1);
        B = C2;
      }
    }
    const a0 = A.samples[0], a1 = A.samples[A.samples.length - 1], b1 = B.samples[B.samples.length - 1];
    // Directions of travel along the two fitted lines.
    const da = unitDir(A.fit), db = unitDir(B.fit);
    const sa = Math.sign((a1.x - a0.x) * da.x + (a1.y - a0.y) * da.y) || 1;
    const bq = projectOnto(B.fit, a1);
    const sb = Math.sign((b1.x - bq.x) * db.x + (b1.y - bq.y) * db.y) || 1;
    const t1 = { x: da.x * sa, y: da.y * sa }, t2 = { x: db.x * sb, y: db.y * sb };
    if (t1.x * t2.x + t1.y * t2.y > -0.85) continue;
    let tip = a1, far = -Infinity;
    for (const q of [...A.samples, ...B.samples]) { const v = q.x * t1.x + q.y * t1.y; if (v > far) { far = v; tip = q; } }
    const r0 = dist(projectOnto(A.fit, tip), projectOnto(B.fit, tip)) / 2;
    const tc = tangentCircle(A.fit, B.fit, { x: tip.x - t1.x * r0, y: tip.y - t1.y * r0 });
    if (!tc || !forward(A, tc.t1, true) || !forward(B, tc.t2, false)) continue;
    const top = { x: tc.c.x + t1.x * tc.r, y: tc.c.y + t1.y * tc.r };
    placed.splice(k, 0, { fit: circleFit(tc.c, tc.r), samples: [tc.t1, top, tc.t2] });
    hard.splice(k, 0, false);
    corner.splice(k, 0, false);
    for (const [key, v] of [...fixed].sort((m, n) => n[0] - m[0])) if (key >= k) { fixed.delete(key); fixed.set(key + 1, v); }
    fixed.set(k, tc.t1);
    fixed.set(k + 1, tc.t2);
    k++;
  }
  const n = placed.length;
  for (let k = 0; rules && k < n; k++) {
    const p = placed[k];
    if (p.fit.kind !== 'circle' || fixed.has(k) || fixed.has(k + 1)) continue;
    const pk = k > 0 ? k - 1 : closed && n > 2 ? n - 1 : -1;
    const nk = k + 1 < n ? k + 1 : closed && n > 2 ? 0 : -1;
    const L1 = pk >= 0 && !corner[k] && placed[pk].fit.kind === 'line' ? placed[pk] : null;
    const L2 = nk >= 0 && !(nk > 0 && corner[nk]) && placed[nk].fit.kind === 'line' ? placed[nk] : null;
    const offBy = (c: Vec, r: number) => Math.max(...p.samples.map((q) => Math.abs(dist(q, c) - r)));
    if (L1 && L2 && pk !== nk) {
      const tc = tangentCircle(L1.fit, L2.fit, p.fit.a);
      if (tc && offBy(tc.c, tc.r) <= tol * 2.5 && forward(L1, tc.t1, true) && forward(L2, tc.t2, false)) {
        p.fit = circleFit(tc.c, tc.r, p.fit.err);
        fixed.set(k, tc.t1);
        fixed.set(k + 1 < n ? k + 1 : n, tc.t2);
        continue;
      }
    }
    // One line only (or both did not work out): move the arc sideways until that line touches it.
    for (const [L, before] of [[L1, true], [L2, false]] as [Placed | null, boolean][]) {
      if (!L) continue;
      const d = unitDir(L.fit), nrm = { x: d.y, y: -d.x };
      const sd = cross({ x: p.fit.a.x - L.fit.a.x, y: p.fit.a.y - L.fit.a.y }, d);
      const r = radius(p.fit), shift = Math.sign(sd || 1) * r - sd;
      if (Math.abs(shift) > tol * 1.5) continue;
      const c = { x: p.fit.a.x + nrm.x * shift, y: p.fit.a.y + nrm.y * shift };
      const t = projectOnto(L.fit, c);
      if (!forward(L, t, before)) continue;
      p.fit = circleFit(c, r, p.fit.err);
      fixed.set(before ? k : k + 1, t);
      break;
    }
  }

  // Joins between pieces.
  const joins: Vec[] = [];
  joins.push(closed ? joinPoint(placed[placed.length - 1].fit, placed[0].fit, first, tol) : projectOnto(placed[0].fit, first));
  for (let k = 1; k < placed.length; k++) {
    const s = placed[k].samples[0];
    joins.push(hard[k] ? s : joinPoint(placed[k - 1].fit, placed[k].fit, s, tol));
  }
  joins.push(closed ? joins[0] : projectOnto(placed[placed.length - 1].fit, last));
  for (const [key, v] of fixed) {
    joins[key] = v;
    if (closed && (key === 0 || key === placed.length)) { joins[0] = v; joins[placed.length] = v; }
  }

  // Two lines meeting where the drawing turned smoothly (no corner was found there) get a round
  // fillet that follows the drawing, instead of a sharp corner.
  const starts = joins.slice(0, -1).map((v) => ({ ...v }));
  const ends = joins.slice(1).map((v) => ({ ...v }));
  const fillets: (PathPoint[] | null)[] = new Array(placed.length).fill(null); // fillets[k]: before piece k
  for (let k = 0; k < placed.length; k++) {
    const prevK = k === 0 ? (closed ? placed.length - 1 : -1) : k - 1;
    if (prevK < 0 || prevK === k || corner[k] || (k === 0 && closed && false)) continue;
    const A = placed[prevK], B = placed[k];
    if (A.fit.kind !== 'line' || B.fit.kind !== 'line') continue;
    const P = joins[k];
    const pa = starts[prevK], pb = ends[k];
    const la = dist(pa, P), lb = dist(P, pb);
    if (la < 1e-6 || lb < 1e-6) continue;
    const u1 = { x: (P.x - pa.x) / la, y: (P.y - pa.y) / la }, u2 = { x: (pb.x - P.x) / lb, y: (pb.y - P.y) / lb };
    const turn = Math.acos(Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y)));
    if (turn < (12 * Math.PI) / 180) continue;
    // Where a closed stroke meets its own start, corners cannot be seen in the drawing: a big turn is a corner.
    if (k === 0 && turn > (50 * Math.PI) / 180) continue;
    const half = (Math.PI - turn) / 2; // half the inside angle
    // How far inside the corner the drawing passed.
    let e = Infinity;
    for (const q of [...A.samples.slice(-Math.ceil(A.samples.length / 2)), ...B.samples.slice(0, Math.ceil(B.samples.length / 2))]) e = Math.min(e, dist(q, P));
    if (!(e > 0.3 * unit)) continue;
    let R = (e * Math.sin(half)) / (1 - Math.sin(half));
    let d = R / Math.tan(half);
    const maxD = Math.min(la, lb) * 0.48;
    if (d > maxD) { d = maxD; R = d * Math.tan(half); }
    const t1 = { x: P.x - u1.x * d, y: P.y - u1.y * d }, t2 = { x: P.x + u2.x * d, y: P.y + u2.y * d };
    const bis = { x: u2.x - u1.x, y: u2.y - u1.y }, bl = Math.hypot(bis.x, bis.y) || 1;
    const C = { x: P.x + (bis.x / bl) * (R / Math.sin(half)), y: P.y + (bis.y / bl) * (R / Math.sin(half)) };
    const mid = { x: C.x - (bis.x / bl) * R, y: C.y - (bis.y / bl) * R };
    fillets[k] = arcThrough(t1, mid, t2, maxR);
    ends[prevK] = t1;
    starts[k] = t2;
  }

  const out: PathPoint[] = [];
  const add = (piece: PathPoint[]) => {
    const prev = out[out.length - 1];
    if (prev && dist(prev, piece[0]) < 0.05) {
      out[out.length - 1] = { x: prev.x, y: prev.y, ...(prev.in ? { in: prev.in } : {}), ...(piece[0].out ? { out: piece[0].out } : {}) };
      out.push(...piece.slice(1));
    } else out.push(...piece);
  };
  if (closed && fillets[0]) add(fillets[0].slice(-1)); // a closed path starts after its first fillet
  placed.forEach((p, k) => {
    if (fillets[k] && !(closed && k === 0)) add(fillets[k]!);
    const a = starts[k], b = ends[k];
    let piece: PathPoint[];
    if (p.fit.kind === 'line') piece = [{ x: r2(a.x), y: r2(a.y) }, { x: r2(b.x), y: r2(b.y) }];
    else if (dist(a, b) < radius(p.fit) * 0.5 && p.samples.length >= 5) {
      // (Nearly) all the way round, as in the outside edge of a ring: three points can't tell
      // which way, so the arc is drawn as two halves, through the samples at a quarter and three quarters.
      const s = p.samples, at = (u: number) => projectOnto(p.fit, s[Math.round((s.length - 1) * u)]);
      const mid = at(0.5);
      const h1 = arcThrough(a, at(0.25), mid, maxR), h2 = arcThrough(mid, at(0.75), b, maxR);
      const join: PathPoint = { ...h1[h1.length - 1], ...(h2[0].out ? { out: h2[0].out } : {}) };
      piece = [...h1.slice(0, -1), join, ...h2.slice(1)];
    } else piece = arcThrough(a, projectOnto(p.fit, p.samples[Math.floor(p.samples.length / 2)]), b, maxR);
    add(piece);
  });
  if (closed && fillets[0]) add(fillets[0]); // ... and ends with it
  if (closed && out.length > 2) {
    // The last point is the first one again: keep its incoming handle on the first point.
    const end = out.pop()!;
    if (end.in) out[0] = { ...out[0], in: end.in };
    else delete out[0].in;
    return { points: out, closed: true };
  }
  if (out.length) { delete out[0].in; delete out[out.length - 1].out; }
  return { points: out, closed: false };
}

/** The pencil's Tidiness slider (0…100) as a tolerance in screen pixels. */
export const linesArcsTolerance = (slider: number): number => 1.5 + (Math.max(0, Math.min(100, slider)) / 100) * 10;

/**
 * Simplify: rebuilds an existing path from straight lines and circular arcs only, with the same
 * rules as the pencil's Lines & arcs. Its sharp corners stay corners. `tol` is how far (in the
 * path's own units) the result may stray from the original. Null when nothing sensible comes out.
 */
export function simplifyToLinesAndArcs(shape: ShapeValue, tol: number, rules = true): ShapeValue | null {
  const { pts, closed } = samplePath(shape, Math.max(0.25, tol / 4));
  if (pts.length < 2) return null;
  const turn = (a: Vec, b: Vec, c: Vec) => { let d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };
  // Only real corners count (a clear turn that is still there a few samples either side); small kinks are smoothed over.
  let line: (Vec & { corner?: boolean })[] = pts.map((p, i) => ({
    x: p.x, y: p.y,
    corner: !!p.corner && turn(pts[Math.max(0, i - 3)], p, pts[Math.min(pts.length - 1, i + 3)]) > 0.87,
  }));
  if (closed) {
    if (dist(line[0], line[line.length - 1]) > 1e-6) line.push({ x: line[0].x, y: line[0].y });
    // Is the start itself a corner? Otherwise start at a corner, so no seam is left in a smooth stretch.
    const n = line.length;
    if (n > 3 && turn(line[n - 2], line[0], line[1]) <= 0.87) {
      const i = line.findIndex((p) => p.corner);
      if (i > 0) line = [...line.slice(i), ...line.slice(1, i + 1)];
    }
    line[0].corner = false;
    line[line.length - 1].corner = false;
  }
  // Corners split the outline: each stretch between two corners is fitted on its own.
  const segments: Vec[][] = [[]];
  line.forEach((p, i) => {
    segments[segments.length - 1].push({ x: p.x, y: p.y });
    if (p.corner && i > 0 && i < line.length - 1) segments.push([{ x: p.x, y: p.y }]);
  });
  const res = fitLinesAndArcs(segments, 1, tol, closed, rules);
  if (res.points.length < 2 || (closed && !res.closed)) return null;
  return { points: res.points, closed: res.closed };
}
