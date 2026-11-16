// Outlines as straight-line polygons, for renderers that draw triangles (FoxPack's WebGL).
// - parsePathD: any SVG path data (all commands, relative and absolute, arcs) → subpaths of
//   cubic segments; flatten: those, split into lines finer than a tolerance.
// - dashPolylines: a dash pattern applied along polylines (stroke-dasharray / -dashoffset).
// - strokeTriangles: a stroke as triangles (joins: round, miter, bevel; caps: butt, round, square).
//   Triangles may overlap: the renderer covers them once (stencil), so overlaps never double up.

import type { Vec } from './types';

export interface Cubic { a: Vec; b: Vec; c: Vec; d: Vec }
export interface SubPath { start: Vec; segs: Cubic[]; closed: boolean }
export interface Polyline { points: Vec[]; closed: boolean }

const lineCubic = (a: Vec, d: Vec): Cubic => ({ a, b: { x: a.x + (d.x - a.x) / 3, y: a.y + (d.y - a.y) / 3 }, c: { x: a.x + (2 * (d.x - a.x)) / 3, y: a.y + (2 * (d.y - a.y)) / 3 }, d });
/** Marks a straight segment (flattened as one line, whatever the tolerance). */
const LINE = new WeakSet<Cubic>();
const line = (a: Vec, d: Vec) => { const c = lineCubic(a, d); LINE.add(c); return c; };

/** SVG path data → subpaths of cubic segments (arcs and quadratics converted exactly / closely). */
export function parsePathD(d: string): SubPath[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: SubPath[] = [];
  let i = 0, cmd = '', cur: Vec = { x: 0, y: 0 }, start: Vec = { x: 0, y: 0 };
  let sp: SubPath | null = null;
  let lastC: Vec | null = null, lastQ: Vec | null = null;
  const num = () => parseFloat(tokens[i++]);
  const flag = () => {
    // Arc flags may be written without separators ("a5 5 0 011 1").
    const t = tokens[i];
    if (t.length > 1 && (t[0] === '0' || t[0] === '1') && !t.includes('.')) { tokens[i] = t.slice(1); return t[0] === '1'; }
    i++;
    return t === '1' || parseFloat(t) === 1;
  };
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const ensure = () => { if (!sp) { sp = { start: { ...cur }, segs: [], closed: false }; out.push(sp); } return sp; };
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const P = (x: number, y: number): Vec => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
    if (C === 'Z') {
      if (sp) { if (Math.hypot(cur.x - start.x, cur.y - start.y) > 1e-9) sp.segs.push(line(cur, start)); sp.closed = true; }
      cur = { ...start }; sp = null; lastC = lastQ = null;
      continue;
    }
    if (!isNum()) { i++; continue; }
    switch (C) {
      case 'M': {
        const p = P(num(), num());
        cur = p; start = { ...p }; sp = { start: { ...p }, segs: [], closed: false }; out.push(sp);
        cmd = rel ? 'l' : 'L';
        lastC = lastQ = null;
        break;
      }
      case 'L': { const p = P(num(), num()); ensure().segs.push(line(cur, p)); cur = p; lastC = lastQ = null; break; }
      case 'H': { const x = num(); const p = { x: rel ? cur.x + x : x, y: cur.y }; ensure().segs.push(line(cur, p)); cur = p; lastC = lastQ = null; break; }
      case 'V': { const y = num(); const p = { x: cur.x, y: rel ? cur.y + y : y }; ensure().segs.push(line(cur, p)); cur = p; lastC = lastQ = null; break; }
      case 'C': { const b = P(num(), num()), c = P(num(), num()), p = P(num(), num()); ensure().segs.push({ a: cur, b, c, d: p }); lastC = c; lastQ = null; cur = p; break; }
      case 'S': {
        const b = lastC ? { x: 2 * cur.x - lastC.x, y: 2 * cur.y - lastC.y } : { ...cur };
        const c = P(num(), num()), p = P(num(), num());
        ensure().segs.push({ a: cur, b, c, d: p }); lastC = c; lastQ = null; cur = p; break;
      }
      case 'Q': case 'T': {
        const q: Vec = C === 'Q' ? P(num(), num()) : lastQ ? { x: 2 * cur.x - lastQ.x, y: 2 * cur.y - lastQ.y } : { ...cur };
        const p = P(num(), num());
        ensure().segs.push({ a: cur, b: { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) }, c: { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) }, d: p });
        lastQ = q; lastC = null; cur = p; break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag();
        const p = P(num(), num());
        ensure().segs.push(...arcCubics(cur, p, rx, ry, rot, large, sweep));
        cur = p; lastC = lastQ = null; break;
      }
      default: i++;
    }
  }
  return out;
}

/** An SVG elliptical arc as cubic segments (at most 90° each). */
export function arcCubics(p0: Vec, p1: Vec, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean): Cubic[] {
  if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1e-12) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < 1e-12 || ry < 1e-12) return [line(p0, p1)];
  const phi = (rotDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2, dy = (p0.y - p1.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cx1 = (k * rx * y1) / ry, cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p1.x) / 2, cy = sin * cx1 + cos * cy1 + (p0.y + p1.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / n;
  const kk = (4 / 3) * Math.tan(step / 4);
  const at = (t: number) => ({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos });
  const der = (t: number) => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos });
  const out: Cubic[] = [];
  for (let j = 0; j < n; j++) {
    const ta = t1 + j * step, tb = ta + step;
    const a = j === 0 ? p0 : at(ta), d = j === n - 1 ? p1 : at(tb);
    const da = der(ta), db = der(tb);
    out.push({ a, b: { x: a.x + kk * da.x, y: a.y + kk * da.y }, c: { x: d.x - kk * db.x, y: d.y - kk * db.y }, d });
  }
  return out;
}

/** Subpaths as polylines; curves are split until no piece strays more than `tol` from the curve. */
export function flatten(paths: SubPath[], tol: number): Polyline[] {
  const t = Math.max(1e-4, tol);
  return paths.map((sp) => {
    const pts: Vec[] = [sp.start];
    for (const s of sp.segs) {
      if (LINE.has(s)) { pts.push(s.d); continue; }
      // Wang's bound for the number of pieces of a cubic.
      const ddx = Math.max(Math.abs(s.a.x - 2 * s.b.x + s.c.x), Math.abs(s.b.x - 2 * s.c.x + s.d.x));
      const ddy = Math.max(Math.abs(s.a.y - 2 * s.b.y + s.c.y), Math.abs(s.b.y - 2 * s.c.y + s.d.y));
      const n = Math.min(512, Math.max(1, Math.ceil(Math.sqrt((3 * Math.hypot(ddx, ddy)) / (4 * t)))));
      for (let k = 1; k <= n; k++) {
        const u = k / n, v = 1 - u;
        pts.push({ x: v * v * v * s.a.x + 3 * v * v * u * s.b.x + 3 * v * u * u * s.c.x + u * u * u * s.d.x, y: v * v * v * s.a.y + 3 * v * v * u * s.b.y + 3 * v * u * u * s.c.y + u * u * u * s.d.y });
      }
    }
    return { points: dedupe(pts, sp.closed), closed: sp.closed };
  });
}

function dedupe(pts: Vec[], closed: boolean): Vec[] {
  const out: Vec[] = [];
  for (const p of pts) { const l = out[out.length - 1]; if (!l || Math.hypot(l.x - p.x, l.y - p.y) > 1e-9) out.push(p); }
  if (closed && out.length > 1) { const a = out[0], b = out[out.length - 1]; if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-9) out.pop(); }
  return out;
}

/** Rectangle (with rounded corners like SVG: rx / ry clamped to half the sides) as a subpath. */
export function rectPath(x: number, y: number, w: number, h: number, rx0?: number, ry0?: number): SubPath[] {
  if (!(w > 0) || !(h > 0)) return [];
  let rx = rx0 ?? ry0 ?? 0, ry = ry0 ?? rx0 ?? 0;
  rx = Math.min(Math.max(0, rx), w / 2); ry = Math.min(Math.max(0, ry), h / 2);
  if (rx <= 0 || ry <= 0) return parsePathD(`M${x} ${y}H${x + w}V${y + h}H${x}Z`);
  return parsePathD(`M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`);
}

/** Ellipse as a subpath, starting at the right like SVG (so dashes and draw-on begin there). */
export function ellipsePath(cx: number, cy: number, rx: number, ry: number): SubPath[] {
  if (!(rx > 0) || !(ry > 0)) return [];
  return parsePathD(`M${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy + ry}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy - ry}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`);
}

const segLen = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);
export const polylineLength = (p: Polyline) => { let l = 0; const n = p.points.length; for (let i = 1; i < n; i++) l += segLen(p.points[i - 1], p.points[i]); if (p.closed && n > 1) l += segLen(p.points[n - 1], p.points[0]); return l; };

/**
 * Dashes along polylines (SVG rules: the pattern restarts on each subpath, an odd-length pattern
 * repeats twice, offset shifts it). Returns the visible pieces as open polylines.
 */
export function dashPolylines(lines: Polyline[], dash: number[], offset = 0): Polyline[] {
  let pat = dash.map((v) => Math.max(0, v));
  if (!pat.length || pat.every((v) => v === 0)) return lines;
  if (pat.length % 2) pat = [...pat, ...pat];
  const total = pat.reduce((a, b) => a + b, 0);
  const out: Polyline[] = [];
  for (const pl of lines) {
    const pts = pl.closed && pl.points.length > 1 ? [...pl.points, pl.points[0]] : pl.points;
    if (pts.length < 2) continue;
    // Where in the pattern the subpath starts.
    let pos = ((offset % total) + total) % total, k = 0;
    while (pos >= pat[k]) { pos -= pat[k]; k = (k + 1) % pat.length; }
    let left = pat[k] - pos, on = k % 2 === 0;
    let piece: Vec[] = on ? [pts[0]] : [];
    for (let i = 1; i < pts.length; i++) {
      let a = pts[i - 1];
      const b = pts[i];
      let L = segLen(a, b);
      while (L > 1e-12) {
        if (left >= L) { left -= L; if (on) piece.push(b); L = 0; break; }
        const u = left / L;
        const m = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
        if (on) { piece.push(m); if (piece.length > 1) out.push({ points: piece, closed: false }); piece = []; } else piece = [m];
        on = !on; k = (k + 1) % pat.length; left = pat[k];
        L -= Math.hypot(m.x - a.x, m.y - a.y); a = m;
        if (on && left === 0) { /* zero-length dash: a dot (caps draw it) */ out.push({ points: [m, m], closed: false }); }
      }
    }
    if (on && piece.length > 1) out.push({ points: piece, closed: false });
  }
  return out;
}

/** The first `len` of each polyline's length (draw-on: SVG's pathLength=1 dasharray "draw 1"). */
export function trimPolylines(lines: Polyline[], fraction: number): Polyline[] {
  const total = lines.reduce((a, p) => a + polylineLength(p), 0);
  if (fraction >= 0.9999) return lines;
  // pathLength applies to the whole path: one dash of draw × total, then a gap of total.
  return dashPolylines(lines, [Math.max(0, fraction) * total, total * 2]);
}

export type Cap = 'butt' | 'round' | 'square';
export type Join = 'miter' | 'round' | 'bevel';

/**
 * A stroke as triangles (x, y pairs, three points each). `tol` sets how finely round joins and
 * caps are made. Overlapping triangles are fine: draw them through a stencil.
 */
export function strokeTriangles(lines: Polyline[], width: number, cap: Cap, join: Join, tol: number, miterLimit = 4): number[] {
  const out: number[] = [];
  const hw = width / 2;
  if (!(hw > 0)) return out;
  const tri = (a: Vec, b: Vec, c: Vec) => out.push(a.x, a.y, b.x, b.y, c.x, c.y);
  // Steps for a round piece: chord error below tol.
  const stepAngle = Math.max(0.05, 2 * Math.acos(Math.max(-1, Math.min(1, 1 - Math.min(tol, hw) / hw))));
  /** A pie slice from angle a0 to a1; `shortest`: the shorter way round (joins), else exactly as given (caps). */
  const fan = (c: Vec, a0: number, a1: number, shortest = true) => {
    let d = a1 - a0;
    if (shortest) {
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
    }
    const n = Math.max(1, Math.ceil(Math.abs(d) / stepAngle));
    for (let k = 0; k < n; k++) {
      const u0 = a0 + (d * k) / n, u1 = a0 + (d * (k + 1)) / n;
      tri(c, { x: c.x + hw * Math.cos(u0), y: c.y + hw * Math.sin(u0) }, { x: c.x + hw * Math.cos(u1), y: c.y + hw * Math.sin(u1) });
    }
  };
  const dot = (c: Vec) => {
    if (cap === 'round') { fan(c, 0, Math.PI, false); fan(c, Math.PI, 2 * Math.PI, false); }
    else if (cap === 'square') { const a = { x: c.x - hw, y: c.y - hw }, b = { x: c.x + hw, y: c.y - hw }, d = { x: c.x + hw, y: c.y + hw }, e = { x: c.x - hw, y: c.y + hw }; tri(a, b, d); tri(a, d, e); }
  };
  for (const pl of lines) {
    // Repeated points have no direction: drop them (a tiny dash may start or end on a corner).
    const pts = dedupe(pl.points, pl.closed);
    if (pts.length === 0) continue;
    if (pts.length === 1) { if (!pl.closed) dot(pts[0]); continue; }
    const closed = pl.closed && pts.length > 2;
    const P = closed ? [...pts, pts[0]] : pts;
    const n = P.length;
    const dirs: Vec[] = [];
    for (let i = 1; i < n; i++) { const l = segLen(P[i - 1], P[i]) || 1; dirs.push({ x: (P[i].x - P[i - 1].x) / l, y: (P[i].y - P[i - 1].y) / l }); }
    // Segments.
    for (let i = 1; i < n; i++) {
      const a = P[i - 1], b = P[i], d = dirs[i - 1];
      const nx = -d.y * hw, ny = d.x * hw;
      const a1 = { x: a.x + nx, y: a.y + ny }, a2 = { x: a.x - nx, y: a.y - ny }, b1 = { x: b.x + nx, y: b.y + ny }, b2 = { x: b.x - nx, y: b.y - ny };
      tri(a1, b1, b2); tri(a1, b2, a2);
    }
    // Joins (between consecutive segments; for a closed line also where it closes).
    const joinAt = (p: Vec, d0: Vec, d1: Vec) => {
      const cross = d0.x * d1.y - d0.y * d1.x;
      const dot0 = d0.x * d1.x + d0.y * d1.y;
      if (Math.abs(cross) < 1e-9 && dot0 > 0) return; // straight on
      // The outer side turns away from the bend.
      const s = cross > 0 ? -1 : 1;
      const n0 = { x: -d0.y * hw * s, y: d0.x * hw * s }, n1 = { x: -d1.y * hw * s, y: d1.x * hw * s };
      const o0 = { x: p.x + n0.x, y: p.y + n0.y }, o1 = { x: p.x + n1.x, y: p.y + n1.y };
      if (join === 'round') { fan(p, Math.atan2(n0.y, n0.x), Math.atan2(n1.y, n1.x)); return; }
      tri(p, o0, o1);
      if (join === 'miter') {
        const cosHalf = Math.sqrt(Math.max(0, (1 + dot0) / 2));
        if (cosHalf > 1e-6 && 1 / cosHalf <= miterLimit) {
          const mx = n0.x + n1.x, my = n0.y + n1.y, ml = Math.hypot(mx, my) || 1;
          const len = hw / cosHalf;
          tri(o0, { x: p.x + (mx / ml) * len, y: p.y + (my / ml) * len }, o1);
        }
      }
    };
    for (let i = 1; i < n - 1; i++) joinAt(P[i], dirs[i - 1], dirs[i]);
    if (closed) joinAt(P[0], dirs[dirs.length - 1], dirs[0]);
    else {
      // Caps.
      const capAt = (p: Vec, d: Vec, startEnd: -1 | 1) => {
        if (cap === 'butt') return;
        const nx = -d.y * hw, ny = d.x * hw;
        // Round: the half circle beyond the end (the normal turned towards -d at the start, +d at the end).
        if (cap === 'round') { const a = Math.atan2(ny, nx); fan(p, a, a - Math.PI * startEnd, false); return; }
        const ex = d.x * hw * startEnd, ey = d.y * hw * startEnd;
        const a1 = { x: p.x + nx, y: p.y + ny }, a2 = { x: p.x - nx, y: p.y - ny };
        const b1 = { x: a1.x + ex, y: a1.y + ey }, b2 = { x: a2.x + ex, y: a2.y + ey };
        tri(a1, b1, b2); tri(a1, b2, a2);
      };
      capAt(P[0], dirs[0], -1);
      capAt(P[n - 1], dirs[dirs.length - 1], 1);
    }
  }
  return out;
}

/** A polygon fan per subpath (for stencil filling: windings add up like SVG's nonzero rule). */
export function fillFans(lines: Polyline[]): number[] {
  const out: number[] = [];
  for (const pl of lines) {
    const p = pl.points;
    if (p.length < 3) continue;
    for (let i = 1; i < p.length - 1; i++) out.push(p[0].x, p[0].y, p[i].x, p[i].y, p[i + 1].x, p[i + 1].y);
  }
  return out;
}
