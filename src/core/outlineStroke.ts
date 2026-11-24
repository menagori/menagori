// Outline stroke: the area a stroke covers, as one filled, editable path.

import { simplifyToLinesAndArcs } from './lineArcFit';
import type { PathPoint, ShapeValue, StrokeStyle, Vec, WidthPoint } from './types';
import { samplePath, widthAt } from './widthStroke';

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const norm = (v: Vec): Vec => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const left = (t: Vec): Vec => ({ x: t.y, y: -t.x });

/** Points of an arc around c from direction a to direction b (unit vectors), the short way, without the ends. */
function arcBetween(c: Vec, r: number, a: Vec, b: Vec, through?: Vec): Vec[] {
  const a0 = Math.atan2(a.y, a.x);
  let d = Math.atan2(b.y, b.x) - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  if (through) {
    // Go the way that passes `through` (for caps: half a turn, either way is as long).
    let dm = Math.atan2(through.y, through.x) - a0;
    while (dm > Math.PI) dm -= 2 * Math.PI;
    while (dm < -Math.PI) dm += 2 * Math.PI;
    if (Math.sign(dm) !== Math.sign(d) || Math.abs(d) < 1e-6) d = Math.sign(dm || 1) * (2 * Math.PI - Math.abs(d));
  }
  const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 12)));
  const out: Vec[] = [];
  for (let i = 1; i < n; i++) { const t = a0 + (d * i) / n; out.push({ x: c.x + Math.cos(t) * r, y: c.y + Math.sin(t) * r }); }
  return out;
}

/** Cuts out small loops where an offset line folds over itself (the inside of corners and tight bends). */
function removeLoops(poly: Vec[], closed: boolean, window = 80): Vec[] {
  const pts = poly.slice();
  const hit = (a: Vec, b: Vec, c: Vec, d: Vec): Vec | null => {
    const r = sub(b, a), s = sub(d, c), den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den, u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
    return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9 ? { x: a.x + r.x * t, y: a.y + r.y * t } : null;
  };
  for (let i = 0; i < pts.length - 3; i++) {
    const end = Math.min(pts.length - 2, i + window);
    for (let j = end; j >= i + 2; j--) {
      if (closed && i === 0 && j === pts.length - 2) continue;
      const x = hit(pts[i], pts[i + 1], pts[j], pts[j + 1]);
      if (x) { pts.splice(i + 1, j - i, x); break; }
    }
  }
  return pts;
}

/**
 * The outline of a stroke of the given width along a path, as a closed path made of lines and
 * arcs. A closed path gives a ring: its outside edge, then its inside edge the other way round,
 * joined by a seam, so it fills as a ring without needing a hole.
 */
export function outlineStroke(shape: ShapeValue, width: number, style: StrokeStyle = {}, profile?: WidthPoint[]): ShapeValue | null {
  const sides = strokeSides(shape, width, style, profile);
  if (!sides) return null;
  const { L, R, closed, cap } = sides;
  let poly: Vec[];
  if (closed) {
    // Outside edge, seam, inside edge backwards, seam back.
    let k = 0;
    R.forEach((q, i) => { if (Math.hypot(q.x - L[0].x, q.y - L[0].y) < Math.hypot(R[k].x - L[0].x, R[k].y - L[0].y)) k = i; });
    const Rr = [...R.slice(k), ...R.slice(0, k)]; // starts next to where the outside edge starts
    poly = [...L, L[0], Rr[0], ...Rr.slice(1).reverse(), Rr[0]];
  } else poly = [...L, ...cap.end, ...R.slice().reverse(), ...cap.start];
  // Drop repeats, then rebuild from lines and arcs (an offset line is a line, an offset arc an arc).
  const clean = poly.filter((p, i) => i === 0 || Math.hypot(p.x - poly[i - 1].x, p.y - poly[i - 1].y) > 1e-4);
  const points: PathPoint[] = clean.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
  if (points.length < 3) return null;
  return simplifyToLinesAndArcs({ points, closed: true }, Math.max(0.15, Math.min(0.5, width / 30)), false) ?? { points, closed: true };
}

/**
 * The two edges of a stroke of the given width along a path, as polygons: L on the left of the
 * path's direction, R on the right (for a closed path, one is the outline grown by width / 2 and
 * the other the outline shrunk by it). Open paths also get their end caps. Null when there is
 * nothing to outline.
 */
export function strokeSides(shape: ShapeValue, width: number, style: StrokeStyle = {}, profile?: WidthPoint[]): { L: Vec[]; R: Vec[]; closed: boolean; cap: { start: Vec[]; end: Vec[] } } | null {
  const { pts: raw, length, closed } = samplePath(shape, Math.max(0.5, Math.min(2, width / 4)));
  if (raw.length < 2 || length <= 0 || !(width > 0)) return null;
  const pts = raw.map((p) => ({ x: p.x, y: p.y, s: p.s, corner: !!p.corner }));
  if (closed && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6) pts.pop();
  const n = pts.length;
  const hw = (i: number) => (width / 2) * (profile?.length ? Math.max(0, widthAt(profile, pts[i].s / length)) : 1);
  const at = (i: number) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const dirIn = (i: number) => norm(sub(pts[i], at(i - 1)));
  const dirOut = (i: number) => norm(sub(at(i + 1), pts[i]));
  const join = style.join ?? 'miter';

  const side = (sign: 1 | -1): Vec[] => {
    const out: Vec[] = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i], h = hw(i);
      const first = !closed && i === 0, last = !closed && i === n - 1;
      const tin = first ? dirOut(i) : dirIn(i), tout = last ? dirIn(i) : dirOut(i);
      const cross = tin.x * tout.y - tin.y * tout.x, dot = tin.x * tout.x + tin.y * tout.y;
      const isCorner = !first && !last && (pts[i].corner || (closed && i === 0)) && Math.abs(Math.atan2(cross, dot)) > 0.3;
      if (!isCorner) {
        const t = norm({ x: tin.x + tout.x, y: tin.y + tout.y });
        const nn = left(t);
        out.push({ x: p.x + nn.x * h * sign, y: p.y + nn.y * h * sign });
        continue;
      }
      const n1 = { x: left(tin).x * sign, y: left(tin).y * sign }, n2 = { x: left(tout).x * sign, y: left(tout).y * sign };
      const a = { x: p.x + n1.x * h, y: p.y + n1.y * h }, b = { x: p.x + n2.x * h, y: p.y + n2.y * h };
      const outer = n1.x * tout.x + n1.y * tout.y < 0;
      out.push(a);
      if (outer) {
        if (join === 'round') out.push(...arcBetween(p, h, n1, n2));
        else if (join === 'miter') {
          const m = norm({ x: n1.x + n2.x, y: n1.y + n2.y });
          const k = 1 / Math.max(1e-6, m.x * n1.x + m.y * n1.y); // miter length / half width
          if (k <= 4) out.push({ x: p.x + m.x * h * k, y: p.y + m.y * h * k });
        }
      }
      out.push(b);
    }
    if (!closed) return removeLoops(out, false);
    // A ring: also clear a fold that sits across where the list starts.
    const once = removeLoops(out, true);
    const h = Math.floor(once.length / 2);
    return removeLoops([...once.slice(h), ...once.slice(0, h)], true);
  };

  const L = side(1), R = side(-1);
  if (closed) return { L, R, closed, cap: { start: [], end: [] } };
  {
    const cap = (i: number, t: Vec, from: Vec, to: Vec): Vec[] => {
      const p = pts[i], h = hw(i);
      if (h < 1e-6) return [];
      if (style.cap === 'round') return arcBetween(p, h, norm(sub(from, p)), norm(sub(to, p)), t);
      if (style.cap === 'square') return [{ x: from.x + t.x * h, y: from.y + t.y * h }, { x: to.x + t.x * h, y: to.y + t.y * h }];
      return [];
    };
    const tEnd = dirIn(n - 1), tStart = { x: -dirOut(0).x, y: -dirOut(0).y };
    return { L, R, closed, cap: { end: cap(n - 1, tEnd, L[L.length - 1], R[R.length - 1]), start: cap(0, tStart, R[0], L[0]) } };
  }
}
