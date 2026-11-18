// Shape Pouch: a skin wrapped round the shapes inside a group. Each wrapped shape adds a soft
// field (its signed distance); the fields blend with a smooth minimum, and the skin is where the
// blend crosses the padding. That gives bridges between near shapes, tendrils at low tension, and
// pinching off that always narrows to nothing before it parts (a contour cannot jump).
//   Tension: how far the blending reaches (towards the convex hull at the top).
//   Reach: shapes fade out of the blend near this distance from the anchor and part.
// Pure geometry: outlines in, loops out (the group's coordinates).

export interface Pt { x: number; y: number }

export interface PouchSettings {
  /** Smooth curves, or straight sides. */
  mode: 'blob' | 'polygon';
  /** 'auto': the middle of the wrapped shapes; or a child layer's id (the nucleus). */
  anchor: string;
  /** 0..1: hug each shape (tendrils) … stretch taut round them all. */
  tension: number;
  /** Capture distance from the anchor (units); null = no limit. */
  reach: number | null;
  /** How gradually a shape lets go before Reach (units). */
  letGo: number;
  /** Grows (or, negative, shrinks) the skin. */
  padding: number;
  /** Keep enclosed gaps as holes (else they fill). */
  holes: boolean;
  /** Skin behind the shapes, the shapes clipped to it, or both. */
  use: 'skin' | 'clip' | 'both';
  /** Polygon: how far a straight side may stray from the smooth outline (units). */
  detail: number;
  /** Skin paint. */
  fill: string;
  stroke: string;
  strokeWidth: number;
}

export const POUCH_DEFAULTS: PouchSettings = {
  mode: 'blob', anchor: 'auto', tension: 0.35, reach: null, letGo: 40, padding: 8, holes: false,
  use: 'skin', detail: 8, fill: '#e1f5ee', stroke: '#0f6e56', strokeWidth: 2,
};

/**
 * A wrapped shape, in the group's coordinates: filled outline loops (closed), open lines (strokes
 * without a fill), and how far its stroke reaches past them (half the stroke width).
 */
export interface PouchShape { id: string; loops: Pt[][]; lines?: Pt[][]; grow?: number }

// ---------- distances ----------

interface Prepared { id: string; loops: Pt[][]; lines: Pt[][]; grow: number; x0: number; y0: number; x1: number; y1: number; cx: number; cy: number; size: number; grid?: DistGrid }

function prepare(s: PouchShape): Prepared | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = Math.max(0, s.grow ?? 0);
  for (const l of [...s.loops, ...(s.lines ?? [])]) for (const p of l) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  if (!(x1 >= x0)) return null;
  x0 -= grow; y0 -= grow; x1 += grow; y1 += grow;
  const p: Prepared = { id: s.id, loops: s.loops.filter((l) => l.length >= 2), lines: (s.lines ?? []).filter((l) => l.length >= 2), grow, x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, size: Math.hypot(x1 - x0, y1 - y0) / 2 };
  p.grid = distGrid(p);
  return p;
}

// ---------- distance grids ----------
// Exact distances to an outline cost a pass over all its edges, and a skin needs tens of thousands
// of them. Shapes in an animation mostly move without changing (a ball bouncing, a leg swinging
// by a translation), so a shape's distance is kept on a grid in its own coordinates and reused,
// shifted, in every frame it reappears in. Near the outline the exact distance is still used (the
// grid only answers where it is clearly far), so the skin is exactly as precise as before.

interface DistGrid { h: number; m: number; nx: number; ny: number; v: Float32Array }
const MARGIN = 160;
const grids = new Map<string, { seen: number; g?: DistGrid }>();

function shapeKey(p: Prepared): string {
  const r = (v: number) => Math.round(v * 50);
  let k = `${r(p.grow)}|${r(p.x1 - p.x0)},${r(p.y1 - p.y0)}`;
  for (const l of p.loops) { k += ';'; for (const q of l) k += `${r(q.x - p.x0)},${r(q.y - p.y0)} `; }
  for (const l of p.lines) { k += '/'; for (const q of l) k += `${r(q.x - p.x0)},${r(q.y - p.y0)} `; }
  return k;
}

/** The shape's grid if it has been seen before (built on the second sighting: it pays off then). */
function distGrid(p: Prepared): DistGrid | undefined {
  const pts = p.loops.reduce((a, l) => a + l.length, 0) + p.lines.reduce((a, l) => a + l.length, 0);
  if (pts < 12) return undefined; // cheap anyway
  const key = shapeKey(p);
  let e = grids.get(key);
  if (!e) {
    e = { seen: 0 };
    grids.set(key, e);
    if (grids.size > 96) grids.delete(grids.keys().next().value!);
  } else { grids.delete(key); grids.set(key, e); } // most recent last
  e.seen++;
  if (!e.g && e.seen >= 2) {
    const w = p.x1 - p.x0, hh = p.y1 - p.y0;
    const h = Math.max(1, Math.min(4, Math.max(w, hh) / 60));
    const nx = Math.ceil((w + 2 * MARGIN) / h) + 1, ny = Math.ceil((hh + 2 * MARGIN) / h) + 1;
    const v = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = exactDistance(p, p.x0 - MARGIN + i * h, p.y0 - MARGIN + j * h);
    e.g = { h, m: MARGIN, nx, ny, v };
  }
  return e.g;
}

/** A prepared shape's signed distance: its filled loops, its lines, its stroke. */
function shapeDistance(s: Prepared, x: number, y: number): number {
  const g = s.grid;
  if (g) {
    const gx = (x - s.x0 + g.m) / g.h, gy = (y - s.y0 + g.m) / g.h;
    if (gx >= 0 && gy >= 0 && gx < g.nx - 1 && gy < g.ny - 1) {
      const i = gx | 0, j = gy | 0, fx = gx - i, fy = gy - j, q = j * g.nx + i, V = g.v;
      const d = (V[q] * (1 - fx) + V[q + 1] * fx) * (1 - fy) + (V[q + g.nx] * (1 - fx) + V[q + g.nx + 1] * fx) * fy;
      if (d > 2.5 * g.h || d < -2.5 * g.h) return d;
    }
  }
  return exactDistance(s, x, y);
}


/** The point of a shape's outline (or lines) nearest to (x, y). */
function nearestOn(s: Prepared, x: number, y: number): Pt {
  let best = Infinity, bx = s.cx, by = s.cy;
  for (const l of [...s.loops, ...s.lines]) {
    const closed = s.loops.includes(l), n = l.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = l[i], b = l[(i + 1) % n], ex = b.x - a.x, ey = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1e-12)));
      const px = a.x + ex * t, py = a.y + ey * t, d = Math.hypot(x - px, y - py);
      if (d < best) { best = d; bx = px; by = py; }
    }
  }
  return { x: bx, y: by };
}

/** How thick a shape is where a neck leaves it at A (going away from B): its deepest point along that way. */
function thickness(s: Prepared, A: Pt, B: Pt): number {
  let ux = A.x - B.x, uy = A.y - B.y, ul = Math.hypot(ux, uy);
  if (ul < 1e-6) { ux = s.cx - A.x; uy = s.cy - A.y; ul = Math.hypot(ux, uy); }
  if (ul < 1e-6) return 0;
  ux /= ul; uy /= ul;
  let best = Math.max(0, -shapeDistance(s, A.x, A.y));
  for (let k = 1; k <= 16; k++) { const t = (k / 16) * s.size * 2; best = Math.max(best, -shapeDistance(s, A.x + ux * t, A.y + uy * t)); }
  return best;
}

/**
 * A neck's outline from A to B: width r in the middle, flaring out towards each end to about
 * 0.6 of how thick that shape is there (curved, settling over about that distance), ends buried
 * inside the shapes, round caps. With the hold it all fades (letting go).
 */
function neckOutline(A: Pt, B: Pt, r: number, ta: number, tb: number, hold: number, pad: number): Pt[] {
  let dx = B.x - A.x, dy = B.y - A.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) { dx = 1; dy = 0; } else { dx /= L; dy /= L; }
  const nx = -dy, ny = dx;
  // A neck is never wider than the thinner of the two shapes it joins.
  const tm = Math.min(ta, tb);
  const end = () => ({ A: Math.max(r, (0.6 * tm + pad) * hold), l: Math.max(2, 0.7 * tm) });
  const ea = end(), eb = end();
  const radius = (sAlong: number) => {
    const xa = Math.max(0, sAlong) / ea.l, xb = Math.max(0, L - sAlong) / eb.l;
    return r + (ea.A - r) * Math.exp(-xa * xa) + (eb.A - r) * Math.exp(-xb * xb);
  };
  // Each end is buried inside its shape so the round cap is hidden, but only as deep as the shape
  // (with its padding) can cover: past a thin line the cap would poke out the other side.
  const s0 = -Math.max(0, Math.min(ta, ta + pad - ea.A)), s1 = L + Math.max(0, Math.min(tb, tb + pad - eb.A));
  const N = 28, left: Pt[] = [], right: Pt[] = [];
  for (let k = 0; k <= N; k++) {
    const sa = s0 + ((s1 - s0) * k) / N, rr = radius(sa), px = A.x + dx * sa, py = A.y + dy * sa;
    left.push({ x: px + nx * rr, y: py + ny * rr });
    right.push({ x: px - nx * rr, y: py - ny * rr });
  }
  const cap = (cx: number, cy: number, rr: number, from: number): Pt[] => {
    const pts: Pt[] = [];
    for (let k = 1; k < 8; k++) { const a = from + (Math.PI * k) / 8; pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr }); }
    return pts;
  };
  const ang = Math.atan2(ny, nx);
  const r1 = radius(s1), r0 = radius(s0);
  return [
    ...left,
    // Round end at B (from the +n side round the front to the −n side), back along the −n side,
    // round end at A (from −n round the back to +n).
    ...cap(A.x + dx * s1, A.y + dy * s1, r1, ang + Math.PI).reverse(),
    ...right.reverse(),
    ...cap(A.x + dx * s0, A.y + dy * s0, r0, ang).reverse(),
  ];
}

/** Where a neck between two shapes runs: from the point of `a` nearest to `b` to the point of `b` nearest to that. */
function neckEnds(a: Prepared, b: Prepared): [Pt, Pt] {
  const a0 = nearestOn(a, b.cx, b.cy), B = nearestOn(b, a0.x, a0.y), A = nearestOn(a, B.x, B.y);
  return [A, nearestOn(b, A.x, A.y)];
}

function exactDistance(s: Prepared, x: number, y: number): number {
  let d = s.loops.length ? signedDistance(s.loops, x, y) : Infinity;
  for (const l of s.lines) {
    for (let i = 1; i < l.length; i++) {
      const a = l[i - 1], b = l[i], ex = b.x - a.x, ey = b.y - a.y, wx = x - a.x, wy = y - a.y;
      const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-12)));
      d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t));
    }
  }
  return d - s.grow;
}

/** Signed distance to a shape's outline: negative inside (even–odd over its loops). */
export function signedDistance(loops: Pt[][], x: number, y: number): number {
  let d = Infinity, inside = false;
  for (const l of loops) {
    for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
      const a = l[j], b = l[i];
      const ex = b.x - a.x, ey = b.y - a.y, wx = x - a.x, wy = y - a.y;
      const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-12)));
      const dx = wx - ex * t, dy = wy - ey * t;
      const q = dx * dx + dy * dy;
      if (q < d) d = q;
      if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside ? -Math.sqrt(d) : Math.sqrt(d);
}

/** Polynomial smooth minimum: blends a and b over k (k → 0: plain minimum). */
/**
 * The skin's field from the plain distance d (to the shapes and their necks) and the closing c
 * (see closingField): near the shapes the closing itself, a true round fillet in every inside
 * corner and narrow gap that meets the shapes tangentially; farther out than R, the plain
 * distance (so padding wider than the fillet still works).
 */
function skinValue(d: number, c: number, R: number): number {
  // Outside the open region (d < R) this is min(d, c); inside it c = R, and the extra d − R
  // makes it the plain distance again. One formula, so it is continuous everywhere (choosing
  // between two formulas jumped wherever the grid gave c a hair under R).
  return Math.min(d, c + Math.max(0, d - R));
}

export function smin(a: number, b: number, k: number): number {
  if (k <= 1e-3) return Math.min(a, b);
  // Exponential: no hard cut-off, so necks thin out gradually instead of snapping.
  const kk = k / 4, m = Math.min(a, b);
  return m - kk * Math.log(Math.exp((m - a) / kk) + Math.exp((m - b) / kk));
}

function convexHull(pts: Pt[]): Pt[] {
  const P = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (P.length < 3) return P;
  const cr = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Pt[] = [], up: Pt[] = [];
  for (const p of P) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of [...P].reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// ---------- the field ----------

export interface PouchField {
  /** Field value at a point: ≤ 0 inside the skin. */
  at: (x: number, y: number) => number;
  /** Where to look (the skin is inside this box). */
  box: { x0: number; y0: number; x1: number; y1: number };
  anchor: Pt;
  /** How much each shape is held (1 = in, 0 = let go), by id. */
  held: Map<string, number>;
}

/**
 * The closing of the set {plain ≤ 0} by a disc of radius R, as a field: R − (distance to where a
 * disc of radius R fits clear of the shapes). Worked out on a grid (exact distance transform) and
 * interpolated; callers clamp it with `plain` so it never reaches inside a shape.
 */
function closingField(plain: (x: number, y: number) => number, S: Prepared[], R: number, only?: Prepared[]): ((x: number, y: number) => number) | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of S) { x0 = Math.min(x0, s.x0); y0 = Math.min(y0, s.y0); x1 = Math.max(x1, s.x1); y1 = Math.max(y1, s.y1); }
  const h = Math.max(1, Math.min(8, Math.hypot(x1 - x0, y1 - y0) / Number((globalThis as { KF_HDIV?: number }).KF_HDIV ?? 80)));
  // Only round these shapes (a neck being measured): the rest of the grid is not needed.
  if (only) { x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity; for (const s of only) { x0 = Math.min(x0, s.x0); y0 = Math.min(y0, s.y0); x1 = Math.max(x1, s.x1); y1 = Math.max(y1, s.y1); } }
  // A fillet smaller than a few cells: the plain shapes are close enough (and the grid could not hold it).
  if (R < 3 * h) return null;
  const pad = R + 3 * h;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const nx = Math.ceil((x1 - x0) / h) + 1, ny = Math.ceil((y1 - y0) / h) + 1;
  // Where the disc fits (plain ≥ R) is found by splitting squares only where its edge runs
  // (plain is a distance, Lipschitz 1, so a square's centre value bounds the whole square).
  // Cells near that edge are seeds, each carrying the point of the edge itself (stepped along
  // the slope of plain by the gap left), so distances are measured to the true edge between
  // cells, not to whole cells: the result is smooth even on a coarse grid (no ripples).
  const seed = new Uint8Array(nx * ny), inE = new Uint8Array(nx * ny), bx = new Float64Array(nx * ny), by = new Float64Array(nx * ny);
  const band = 1.25 * h, e = 0.25 * h;
  const setSeed = (q: number, x: number, y: number) => { seed[q] = 1; bx[q] = x; by[q] = y; };
  const deep = (q: number, x: number, y: number) => { setSeed(q, x, y); inE[q] = 1; };
  const cell = (i: number, j: number) => {
    const x = x0 + i * h, y = y0 + j * h, g = plain(x, y), q = j * nx + i;
    if (g >= R + band) { deep(q, x, y); return; }
    if (g <= R - band) return;
    const gx = plain(x + e, y) - g, gy = plain(x, y + e) - g, gl = Math.hypot(gx, gy);
    // Already where the disc fits: it is its own nearest point (distance 0), but its edge point
    // still serves the cells outside.
    if (g >= R) inE[q] = 1;
    if (gl < 1e-9) { if (g >= R) setSeed(q, x, y); return; }
    // One step along plain's slope lands near the edge; a second step from there (with the slope
    // where it landed) puts it on the edge even where the edge curves.
    let px = x + ((R - g) * gx) / gl, py = y + ((R - g) * gy) / gl;
    const g2 = plain(px, py), hx = plain(px + e, py) - g2, hy = plain(px, py + e) - g2, hl = Math.hypot(hx, hy);
    if (hl > 1e-9 && Math.abs(R - g2) < band) { px += ((R - g2) * hx) / hl; py += ((R - g2) * hy) / hl; }
    setSeed(q, px, py);
  };
  const fill = (i0: number, j0: number, size: number) => {
    if (i0 >= nx || j0 >= ny) return;
    const i1 = Math.min(nx, i0 + size), j1 = Math.min(ny, j0 + size);
    if (size > 1) {
      const v = plain(x0 + ((i0 + i1 - 1) / 2) * h, y0 + ((j0 + j1 - 1) / 2) * h), rad = (size * h) * 0.71;
      if (v - rad >= R + band) { for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) deep(j * nx + i, x0 + i * h, y0 + j * h); return; }
      if (v + rad <= R - band) return;
      const hs = size >> 1;
      fill(i0, j0, hs); fill(i0 + hs, j0, hs); fill(i0, j0 + hs, hs); fill(i0 + hs, j0 + hs, hs);
      return;
    }
    cell(i0, j0);
  };
  const B = 16;
  for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) fill(i, j, B);
  // Nearest seed of every cell (distance transform keeping which seed: rows, then columns).
  const INF = 1e20, rowSeed = new Int32Array(nx * ny).fill(-1);
  for (let j = 0; j < ny; j++) {
    let last = -1;
    for (let i = 0; i < nx; i++) { if (seed[j * nx + i]) last = i; rowSeed[j * nx + i] = last; }
    last = -1;
    for (let i = nx - 1; i >= 0; i--) { if (seed[j * nx + i]) last = i; const cur = rowSeed[j * nx + i]; if (last >= 0 && (cur < 0 || last - i < i - cur)) rowSeed[j * nx + i] = last; }
  }
  const near = new Int32Array(nx * ny).fill(-1);
  const f = new Float64Array(ny), v = new Int32Array(ny), z = new Float64Array(ny + 1);
  for (let i = 0; i < nx; i++) {
    for (let q = 0; q < ny; q++) { const s = rowSeed[q * nx + i]; f[q] = s < 0 ? INF : (s - i) * (s - i); }
    let kk = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < ny; q++) {
      let sx = ((f[q] + q * q) - (f[v[kk]] + v[kk] * v[kk])) / (2 * q - 2 * v[kk]);
      while (sx <= z[kk]) { kk--; sx = ((f[q] + q * q) - (f[v[kk]] + v[kk] * v[kk])) / (2 * q - 2 * v[kk]); }
      kk++; v[kk] = q; z[kk] = sx; z[kk + 1] = Infinity;
    }
    kk = 0;
    for (let q = 0; q < ny; q++) { while (z[kk + 1] < q) kk++; const r = v[kk], s = rowSeed[r * nx + i]; near[q * nx + i] = s < 0 ? -1 : r * nx + s; }
  }
  // Nearest by cell is not quite nearest by edge point: also try the seeds found for the cells
  // around (cheap, and it removes the last ripples where the nearest seed changes).
  const C = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * h, y = y0 + j * h;
    if (inE[j * nx + i]) { C[j * nx + i] = R; continue; }
    let best = Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const sq = near[jj * nx + ii];
      if (sq >= 0) best = Math.min(best, Math.hypot(x - bx[sq], y - by[sq]));
    }
    C[j * nx + i] = best === Infinity ? -INF : R - best;
  }
  return (x: number, y: number) => {
    const gx = (x - x0) / h, gy = (y - y0) / h;
    if (gx < 0 || gy < 0 || gx >= nx - 1 || gy >= ny - 1) return R;
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, q = j * nx + i;
    return (C[q] * (1 - fx) + C[q + 1] * fx) * (1 - fy) + (C[q + nx] * (1 - fx) + C[q + nx + 1] * fx) * fy;
  };
}

/** The pouch's field for these shapes. `released`: let-go shapes keep a droplet ('skin') or vanish ('clip'). */
export function pouchField(shapes: PouchShape[], o: PouchSettings): PouchField | null {
  const S = shapes.map(prepare).filter((x): x is Prepared => !!x);
  if (!S.length) return null;
  const nucleus = o.anchor !== 'auto' ? S.find((s) => s.id === o.anchor) : undefined;
  const anchor = nucleus ? { x: nucleus.cx, y: nucleus.cy } : { x: S.reduce((a, s) => a + s.cx, 0) / S.length, y: S.reduce((a, s) => a + s.cy, 0) / S.length };
  const held = new Map<string, number>();
  const w = S.map((s) => {
    let v = 1;
    if (s !== nucleus && o.reach !== null) {
      const d = Math.hypot(s.cx - anchor.x, s.cy - anchor.y), from = o.reach - Math.max(0, o.letGo);
      if (d >= o.reach) v = 0;
      else if (d > from) { const u = (d - from) / Math.max(1e-6, o.letGo); v = 1 - u * u * (3 - 2 * u); }
    }
    held.set(s.id, v);
    return v;
  });
  const t = Math.max(0, Math.min(1, o.tension));
  // Blending widens up to 60 %; above that the skin morphs into the shrink-wrap (convex hull).
  const k = 2 + 75 * Math.min(1, t / 0.6);
  const vanish = o.use !== 'skin';
  // Fillet radius: inside corners and gaps narrower than about this round off (the closing below).
  const R = k * 0.4;
  // Shrink-wrap: towards the convex hull of the shapes (pulled in by how much each is held).
  const sh = Math.max(0, Math.min(1, (t - 0.6) / 0.4));
  let hull: Pt[] | null = null;
  if (sh > 0) {
    const pts: Pt[] = [];
    S.forEach((s, i) => { if (w[i] > 0) for (const l of [...s.loops, ...s.lines]) for (const p of l) pts.push({ x: anchor.x + (p.x - anchor.x) * w[i], y: anchor.y + (p.y - anchor.y) * w[i] }); });
    hull = pts.length >= 3 ? convexHull(pts) : null;
  }
  // Distances to the shapes, two ways. `own`: each shape as it is (released ones keep their
  // droplet; with Clip they fade away). `held`: as the closing sees them: a shape letting go
  // recedes from it (by up to 2R) as its hold drops, so its fillets fade out smoothly and a
  // released shape is never pulled back in.
  let lastOwn = Infinity;
  const distances = (shapes: Prepared[], ws: number[], x: number, y: number): number => {
    let held = Infinity, own = Infinity;
    for (let i = 0; i < shapes.length; i++) {
      const s = shapes[i], wi = ws[i];
      if (vanish && wi <= 0) continue;
      const gv = vanish ? (1 - wi) * (s.size + o.padding + 14) : 0, gc = gv + (1 - wi) * 2 * R;
      const box = Math.hypot(Math.max(s.x0 - x, 0, x - s.x1), Math.max(s.y0 - y, 0, y - s.y1));
      // Outside its box, the box distance bounds the shape's distance from below (inside it, the
      // shape may be closer, even negative: never skip then).
      if (box > 0 && box + gv >= own && box + gc >= held) continue;
      const d = shapeDistance(s, x, y);
      own = Math.min(own, d + gv);
      if (wi > 0) held = Math.min(held, d + gc);
    }
    lastOwn = own;
    return held;
  };
  // Bridges: every held shape stays joined to the anchor (the nucleus, or the middle point) by its
  // own neck, like legs growing out of a body: thin tendrils at low tension. Reach is the capture
  // radius. A shape letting go keeps its neck as wide as it was when it started letting go,
  // thinning with the hold to nothing at Reach: necks always thin steadily and part at zero width.
  const tendril = 1 + 6 * t;
  // The hub: the nucleus, or with Auto the shape the middle point falls in (the body). Every other
  // held shape grows its own neck to the hub's centre. With no body at the middle (a ring of
  // shapes round an empty centre) shapes chain to their nearest held neighbour instead.
  let hub = nucleus ? S.indexOf(nucleus) : -1;
  if (hub < 0) {
    let bd = 0;
    S.forEach((q, j) => { if (w[j] > 0) { const d = -shapeDistance(q, anchor.x, anchor.y); if (d > bd && shapeDistance(q, q.cx, q.cy) < 0) { bd = d; hub = j; } } });
  }
  const parent = new Array<number>(S.length).fill(-1);
  if (hub >= 0) S.forEach((_, i) => { if (i !== hub) parent[i] = hub; });
  else {
    const inTree = S.map(() => false);
    const start0 = S.reduce((b, s, i) => (Math.hypot(s.cx - anchor.x, s.cy - anchor.y) < Math.hypot(S[b].cx - anchor.x, S[b].cy - anchor.y) ? i : b), 0);
    inTree[start0] = true;
    for (let n = 1; n < S.length; n++) {
      let bi = -1, bj = -1, bd = Infinity;
      S.forEach((s, i) => { if (inTree[i] || w[i] <= 0) return; S.forEach((p, j) => { if (!inTree[j]) return; const d = Math.hypot(s.cx - p.cx, s.cy - p.cy); if (d < bd) { bd = d; bi = i; bj = j; } }); });
      if (bi < 0) break;
      inTree[bi] = true; parent[bi] = bj;
    }
  }
  const bridges = S.map((s, i) => {
    const pj = parent[i];
    if (w[i] <= 0 || pj < 0) return null;
    // The neck joins the closest points of the two shapes: always on the shapes themselves
    // (a box's centre can lie outside a bent shape, and a neck from there stuck out past it).
    const [A, B] = neckEnds(s, S[pj]);
    let r = tendril;
    if (w[i] < 1 && o.reach !== null) {
      // The neck when it started letting go: the shape put back at the start of the band, fully held.
      const dist = Math.hypot(s.cx - anchor.x, s.cy - anchor.y) || 1e-9;
      const ux = (anchor.x - s.cx) / dist, uy = (anchor.y - s.cy) / dist;
      const back = dist - Math.max(0, o.reach - o.letGo);
      const moved: Prepared = { ...s, loops: s.loops.map((l) => l.map((q) => ({ x: q.x + ux * back, y: q.y + uy * back }))), lines: s.lines.map((l) => l.map((q) => ({ x: q.x + ux * back, y: q.y + uy * back }))), x0: s.x0 + ux * back, x1: s.x1 + ux * back, y0: s.y0 + uy * back, y1: s.y1 + uy * back, cx: s.cx + ux * back, cy: s.cy + uy * back };
      const full = w.map((v, j) => (j === i ? 1 : v));
      // Held inside the closing like the real skin, so the bridge starts exactly as wide as the neck was.
      const Sm = S.map((q, j) => (j === i ? moved : q));
      const plainM = (x: number, y: number) => distances(Sm, full, x, y);
      const closeM = S.length > 1 && R > 1 ? closingField(plainM, Sm, R, [moved, S[pj]]) : null;
      const F = (x: number, y: number) => { const d = plainM(x, y), own = lastOwn; return Math.min(closeM ? skinValue(d, closeM(x, y), R) : d, own) - o.padding; };
      // Its narrowest point along its neck (between the closest points), then its width across there.
      const [MA, MB] = neckEnds(moved, S[pj]);
      const vx = MB.x - MA.x, vy = MB.y - MA.y, vl = Math.hypot(vx, vy) || 1e-9, nx = -vy / vl, ny = vx / vl;
      let sx = MA.x, sy = MA.y, top = -Infinity;
      for (let q = 0; q <= 40; q++) {
        const x = MA.x + vx * (q / 40), y = MA.y + vy * (q / 40);
        const v = F(x, y);
        if (v > top) { top = v; sx = x; sy = y; }
      }
      if (top < 0) {
        let half = 0;
        for (const sgn of [1, -1]) {
          let lo = 0, hi = 1;
          while (F(sx + nx * sgn * hi, sy + ny * sgn * hi) <= 0 && hi < 1e5) hi *= 2;
          for (let it = 0; it < 24; it++) { const m = (lo + hi) / 2; if (F(sx + nx * sgn * m, sy + ny * sgn * m) <= 0) lo = m; else hi = m; }
          half += lo / 2;
        }
        // Never wider than its ends (or it would bulge past the smaller).
        r = Math.max(r, Math.min(half, 0.9 * Math.min(s.size, S[pj].size) + o.padding));
      }
      r *= w[i];
    }
    // A neck, not a tube: thick where it leaves each shape, curving in to its own width in the
    // middle (the way a drop pulls away). It is kept as an outline, so its distance is exact like
    // any shape's (no slope corrections that could make the field jump).
    const hold = w[i] < 1 ? w[i] : 1;
    const outline = neckOutline(A, B, r, thickness(s, A, B), thickness(S[pj], B, A), hold, Math.max(0, o.padding));
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const q of outline) { bx0 = Math.min(bx0, q.x); by0 = Math.min(by0, q.y); bx1 = Math.max(bx1, q.x); by1 = Math.max(by1, q.y); }
    return { r, hold, outline, bx0, by0, bx1, by1 };
  });
  type Bridge = { r: number; hold: number; outline: Pt[]; bx0: number; by0: number; bx1: number; by1: number };
  /** Lower bound of a neck's distance (its box), for skipping. */
  const neckBox = (b: Bridge, x: number, y: number) => Math.hypot(Math.max(b.bx0 - x, 0, x - b.bx1), Math.max(b.by0 - y, 0, y - b.by1));
  // Padding is already in its width: add it back, since the whole field gets it taken off.
  const capsule = (b: Bridge, x: number, y: number) => signedDistance([b.outline], x, y) + o.padding;

  // their outer edges (more where shapes overlap). So the skin is held inside the shapes' closing:
  // everything a disc of radius R cannot reach without touching a shape. That keeps every dip and
  // gap narrower than 2R open to the blend, but lays the skin exactly on edges that bulge outward,
  // so Padding 0 touches them. (On a grid, then interpolated; never inside the shapes.)
  const plain = (x: number, y: number): number => {
    let F = distances(S, w, x, y), own = lastOwn;
    // A neck is part of the skin as it is; for the closing it fades with its shape's hold (even a
    // hair-thin neck would otherwise hold a web of fillets until the very moment it parts).
    for (const b of bridges) if (b) {
      const fade = (1 - b.hold) * 2 * R, nb = neckBox(b, x, y), lb = nb + o.padding;
      if (nb > 0 && lb >= own && lb + fade >= F) continue;
      const cv = capsule(b, x, y);
      own = Math.min(own, cv); F = Math.min(F, cv + fade);
    }
    lastOwn = own;
    return F;
  };
  const closing = S.length > 1 && R > 1 ? closingField(plain, S, R) : null;
  const at = (x: number, y: number): number => {
    const d = plain(x, y), own = lastOwn;
    let F = Math.min(closing ? skinValue(d, closing(x, y), R) : d, own);
    if (hull) F = F + (Math.min(F, signedDistance([hull], x, y)) - F) * sh;
    return F - o.padding;
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  S.forEach((s) => { x0 = Math.min(x0, s.x0); y0 = Math.min(y0, s.y0); x1 = Math.max(x1, s.x1); y1 = Math.max(y1, s.y1); });
  const m = Math.max(0, o.padding) + k * 0.5 + 4;
  return { at, box: { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m }, anchor, held };
}

// ---------- the outline ----------

/**
 * The skin's outline loops: marching squares over the field on a grid of `step` units, holes
 * filled unless kept, loops turned so holes run against their outline (fills with nonzero).
 */
export function pouchLoops(f: PouchField, holes: boolean, step: number): Pt[][] {
  const { x0, y0, x1, y1 } = f.box;
  const nx = Math.max(3, Math.ceil((x1 - x0) / step) + 3), ny = Math.max(3, Math.ceil((y1 - y0) / step) + 3);
  const ox = x0 - step, oy = y0 - step;
  const v = new Float64Array(nx * ny);
  // Coarse first (every 4th point): the field changes by at most one unit per unit moved, so a
  // point whose coarse neighbour is clearly farther from the outline than from it is surely on
  // the same side. Only the band near the outline is worked out exactly.
  const C = 4, cnx = Math.ceil((nx - 1) / C) + 1, cny = Math.ceil((ny - 1) / C) + 1;
  const coarse = new Float64Array(cnx * cny);
  for (let cj = 0; cj < cny; cj++) for (let ci = 0; ci < cnx; ci++) coarse[cj * cnx + ci] = f.at(ox + ci * C * step, oy + cj * C * step);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let val: number;
    if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) val = 1;
    else {
      const ci = Math.min(cnx - 1, Math.round(i / C)), cj = Math.min(cny - 1, Math.round(j / C));
      const cv = coarse[cj * cnx + ci], gap = Math.hypot(ci * C - i, cj * C - j) * step;
      // Margin: interpolated grids can change a little faster than one per unit moved.
      val = Math.abs(cv) > 2 * (gap + 2 * step) ? cv : f.at(ox + i * step, oy + j * step);
    }
    if (val === 0) val = -1e-9;
    v[j * nx + i] = val;
  }
  if (!holes) {
    // Gaps the outside cannot reach become inside.
    const seen = new Uint8Array(nx * ny), q: number[] = [];
    for (let i = 0; i < nx; i++) q.push(i, (ny - 1) * nx + i);
    for (let j = 0; j < ny; j++) q.push(j * nx, j * nx + nx - 1);
    while (q.length) {
      const c = q.pop()!;
      if (seen[c] || v[c] <= 0) continue;
      seen[c] = 1;
      const i = c % nx, j = (c / nx) | 0;
      if (i > 0) q.push(c - 1);
      if (i < nx - 1) q.push(c + 1);
      if (j > 0) q.push(c - nx);
      if (j < ny - 1) q.push(c + nx);
    }
    for (let c = 0; c < nx * ny; c++) if (!seen[c] && v[c] > 0) v[c] = -1e-6;
  }
  // Segments with edge keys; inside (≤ 0) on the left of each segment's direction.
  const P = (ia: number, ib: number, ax: number, ay: number, bx: number, by: number): Pt => {
    const t = v[ia] / (v[ia] - v[ib]);
    return { x: ox + (ax + (bx - ax) * t) * step, y: oy + (ay + (by - ay) * t) * step };
  };
  const next = new Map<string, { key: string; p: Pt }>();
  const pointOf = new Map<string, Pt>();
  const add = (k1: string, p1: Pt, k2: string, p2: Pt) => { next.set(k1, { key: k2, p: p2 }); pointOf.set(k1, p1); };
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx + 1, d = a + nx;
    const n = (v[a] <= 0 ? 1 : 0) | (v[b] <= 0 ? 2 : 0) | (v[c] <= 0 ? 4 : 0) | (v[d] <= 0 ? 8 : 0);
    if (n === 0 || n === 15) continue;
    const T = () => P(a, b, i, j, i + 1, j), R = () => P(b, c, i + 1, j, i + 1, j + 1), B = () => P(d, c, i, j + 1, i + 1, j + 1), L = () => P(a, d, i, j, i, j + 1);
    const kT = `h${i},${j}`, kR = `v${i + 1},${j}`, kB = `h${i},${j + 1}`, kL = `v${i},${j}`;
    const seg = (k1: string, f1: () => Pt, k2: string, f2: () => Pt) => add(k1, f1(), k2, f2());
    // Each case: from the edge where we enter (outside → inside on the left) to where we leave.
    switch (n) {
      case 1: seg(kL, L, kT, T); break;
      case 2: seg(kT, T, kR, R); break;
      case 3: seg(kL, L, kR, R); break;
      case 4: seg(kR, R, kB, B); break;
      case 5: seg(kL, L, kB, B); seg(kR, R, kT, T); break;
      case 6: seg(kT, T, kB, B); break;
      case 7: seg(kL, L, kB, B); break;
      case 8: seg(kB, B, kL, L); break;
      case 9: seg(kB, B, kT, T); break;
      case 10: seg(kT, T, kL, L); seg(kB, B, kR, R); break;
      case 11: seg(kB, B, kR, R); break;
      case 12: seg(kR, R, kL, L); break;
      case 13: seg(kR, R, kT, T); break;
      case 14: seg(kT, T, kL, L); break;
    }
  }
  const loops: Pt[][] = [];
  const done = new Set<string>();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const loop: Pt[] = [];
    let k: string | undefined = start;
    while (k !== undefined && !done.has(k)) { done.add(k); loop.push(pointOf.get(k)!); k = next.get(k)?.key; }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

// ---------- smoothing and simplifying ----------

const area = (l: Pt[]) => l.reduce((s, a, i) => { const b = l[(i + 1) % l.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
export const loopArea = area;

function chaikin(l: Pt[], n: number): Pt[] {
  for (let r = 0; r < n; r++) {
    const o: Pt[] = [];
    for (let i = 0; i < l.length; i++) {
      const a = l[i], b = l[(i + 1) % l.length];
      o.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    l = o;
  }
  return l;
}

/** Douglas–Peucker on a closed loop (split at its two farthest points). */
export function simplifyLoop(l: Pt[], eps: number): Pt[] {
  if (l.length < 4) return l;
  let a = 0, b = 0, best = -1;
  const stride = Math.max(1, Math.floor(l.length / 32));
  for (let i = 0; i < l.length; i += stride) for (let j = i + 1; j < l.length; j += stride) { const d = Math.hypot(l[i].x - l[j].x, l[i].y - l[j].y); if (d > best) { best = d; a = i; b = j; } }
  const rec = (P: Pt[]): Pt[] => {
    if (P.length < 3) return P;
    const A = P[0], B = P[P.length - 1], ex = B.x - A.x, ey = B.y - A.y, len = Math.hypot(ex, ey) || 1e-9;
    let m = -1, k = 0;
    for (let i = 1; i < P.length - 1; i++) { const d = Math.abs((P[i].x - A.x) * ey - (P[i].y - A.y) * ex) / len; if (d > m) { m = d; k = i; } }
    if (m <= eps) return [A, B];
    return rec(P.slice(0, k + 1)).slice(0, -1).concat(rec(P.slice(k)));
  };
  const out = rec(l.slice(a, b + 1)).slice(0, -1).concat(rec([...l.slice(b), ...l.slice(0, a + 1)]).slice(0, -1));
  return out.length >= 3 ? out : l;
}

/** The skin as SVG path data: smooth curves (Catmull–Rom as cubics) or straight sides. */
export function pouchPathD(loops: Pt[][], mode: PouchSettings['mode'], detail: number, step: number, dec = 2): string {
  const f = (x: number) => { const r = Number(x.toFixed(dec)); return Object.is(r, -0) ? '0' : String(r); };
  let d = '';
  for (const raw of loops) {
    if (Math.abs(area(raw)) < step * step * 0.5) continue;
    if (mode === 'polygon') {
      const l = simplifyLoop(raw, Math.max(0.5, detail));
      if (l.length < 3) continue;
      d += `M${f(l[0].x)} ${f(l[0].y)}` + l.slice(1).map((p) => `L${f(p.x)} ${f(p.y)}`).join('') + 'Z';
    } else {
      const l = simplifyLoop(chaikin(raw, 2), step * 0.15);
      const n = l.length;
      if (n < 3) continue;
      d += `M${f(l[0].x)} ${f(l[0].y)}`;
      // Tangents as in Catmull–Rom, but each handle a third of its own segment: where a long
      // straight side meets a tight corner the curve no longer overshoots (no little hooks).
      const T = l.map((_, i) => { const a = l[(i - 1 + n) % n], b = l[(i + 1) % n], tx = b.x - a.x, ty = b.y - a.y, tl = Math.hypot(tx, ty) || 1; return { x: tx / tl, y: ty / tl }; });
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, p1 = l[i], p2 = l[j], h = Math.hypot(p2.x - p1.x, p2.y - p1.y) / 3;
        d += `C${f(p1.x + T[i].x * h)} ${f(p1.y + T[i].y * h)} ${f(p2.x - T[j].x * h)} ${f(p2.y - T[j].y * h)} ${f(p2.x)} ${f(p2.y)}`;
      }
      d += 'Z';
    }
  }
  return d;
}

/** Grid size for a pouch: fine enough for detail, bounded in cost (about 40k cells at most). */
export function pouchStep(f: PouchField, quality = 1): number {
  const { x0, y0, x1, y1 } = f.box;
  const span = Math.max(x1 - x0, y1 - y0, 1);
  return Math.max(span / (200 * quality), Math.sqrt(((x1 - x0) * (y1 - y0)) / (40000 * quality * quality)), 0.5);
}

/** Everything at once: the skin's path data for these shapes (empty when there is nothing to wrap). */
export function pouchSkin(shapes: PouchShape[], o: PouchSettings, quality = 1): { d: string; loops: Pt[][]; field: PouchField } | null {
  const f = pouchField(shapes, o);
  if (!f) return null;
  const step = pouchStep(f, quality);
  const loops = pouchLoops(f, o.holes, step);
  return { d: pouchPathD(loops, o.mode, o.detail, step), loops, field: f };
}
