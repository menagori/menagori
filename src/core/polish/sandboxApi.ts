// Helpers for custom polish scripts (the `h` argument of `run(input, h)`). The function is copied
// into the script's sandbox as source text (`sandboxApi.toString()`), so it must not use anything
// from outside its own body: no imports, no module-level names, no classes. Unit-tested in node.

/* eslint-disable @typescript-eslint/no-explicit-any */
export function sandboxApi() {
  type V = { x: number; y: number };
  type P = V & { in?: V; out?: V; radius?: number };
  type S = { points: P[]; closed: boolean };
  type L = { add: V[][]; sub: V[][] };

  const dist = (a: V, b: V) => Math.hypot(a.x - b.x, a.y - b.y);
  const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
  const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
  const scale = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
  const lerp = (a: V, b: V, t: number): V => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const len = (a: V) => Math.hypot(a.x, a.y);
  const norm = (a: V): V => { const l = Math.hypot(a.x, a.y); return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }; };
  const angle = (a: V) => (Math.atan2(a.y, a.x) * 180) / Math.PI;
  /** `p` turned by `deg` degrees around `c` (default the origin). */
  const rotate = (p: V, deg: number, c: V = { x: 0, y: 0 }): V => {
    const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r), dx = p.x - c.x, dy = p.y - c.y;
    return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
  };
  const round = (n: number, places = 2) => { const k = 10 ** places; return Math.round(n * k) / k; };

  const inPolygon = (poly: V[], p: V) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  /** True when `p` is inside the lasso (in an added area and not in a taken-away one). */
  const inside = (lasso: L, p: V) => lasso.add.some((poly) => inPolygon(poly, p)) && !lasso.sub.some((poly) => inPolygon(poly, p));

  const cubicAt = (c: V[], t: number): V => {
    const u = 1 - t;
    return { x: u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x, y: u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y };
  };
  const segment = (pts: P[], i: number): V[] => {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    return [{ x: a.x, y: a.y }, a.out ?? { x: a.x, y: a.y }, b.in ?? { x: b.x, y: b.y }, { x: b.x, y: b.y }];
  };
  /** Points along a shape about `step` apart, following its curves (for a closed shape the last point is the first again). */
  const flatten = (shape: S, step = 2): V[] => {
    const pts = shape.points, out: V[] = [];
    if (!pts.length) return out;
    const segs = shape.closed ? pts.length : pts.length - 1;
    out.push({ x: pts[0].x, y: pts[0].y });
    for (let i = 0; i < segs; i++) {
      const c = segment(pts, i);
      const curved = !!pts[i].out || !!pts[(i + 1) % pts.length].in;
      const l = dist(c[0], c[1]) + dist(c[1], c[2]) + dist(c[2], c[3]);
      const m = curved ? Math.max(1, Math.ceil(l / Math.max(step, 0.01))) : 1;
      for (let j = 1; j <= m; j++) out.push(cubicAt(c, j / m));
    }
    return out;
  };
  const lengthOf = (shape: S) => { const f = flatten(shape, 1); let s = 0; for (let i = 1; i < f.length; i++) s += dist(f[i - 1], f[i]); return s; };
  const bounds = (pts: V[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  };
  /** Fewer points, none moving more than `tol` off the line (Ramer–Douglas–Peucker). */
  const simplify = (pts: V[], tol: number): V[] => {
    if (pts.length < 3) return pts.slice();
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack: [number, number][] = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      let best = -1, bd = tol;
      const A = pts[a], B = pts[b], d = sub(B, A), L = len(d);
      for (let i = a + 1; i < b; i++) {
        const q = sub(pts[i], A);
        const off = L > 1e-12 ? Math.abs(q.x * d.y - q.y * d.x) / L : len(q);
        if (off > bd) { bd = off; best = i; }
      }
      if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  };
  /** Rounder corners by cutting them (Chaikin), `passes` times. Ends of an open line stay. */
  const smooth = (pts: V[], passes = 1, closed = false): V[] => {
    let cur = pts.slice();
    for (let k = 0; k < passes && cur.length > 2; k++) {
      const next: V[] = closed ? [] : [cur[0]];
      const n = closed ? cur.length : cur.length - 1;
      for (let i = 0; i < n; i++) { const a = cur[i], b = cur[(i + 1) % cur.length]; next.push(lerp(a, b, 0.25), lerp(a, b, 0.75)); }
      if (!closed) next.push(cur[cur.length - 1]);
      cur = next;
    }
    return cur;
  };
  /** A shape of straight lines through `pts` (drops the repeated last point of a closed outline). */
  const toShape = (pts: V[], closed = false): S => {
    const list = closed && pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9 ? pts.slice(0, -1) : pts;
    return { points: list.map((p) => ({ x: round(p.x), y: round(p.y) })), closed };
  };
  /** A circle (or an ellipse, with `ry`) round `c`, as a closed shape of 4 curve points. */
  const circle = (c: V, r: number, ry = r): S => {
    const kx = r * 0.5523, ky = ry * 0.5523;
    return { closed: true, points: [
      { x: c.x, y: c.y - ry, in: { x: c.x - kx, y: c.y - ry }, out: { x: c.x + kx, y: c.y - ry } },
      { x: c.x + r, y: c.y, in: { x: c.x + r, y: c.y - ky }, out: { x: c.x + r, y: c.y + ky } },
      { x: c.x, y: c.y + ry, in: { x: c.x + kx, y: c.y + ry }, out: { x: c.x - kx, y: c.y + ry } },
      { x: c.x - r, y: c.y, in: { x: c.x - r, y: c.y + ky }, out: { x: c.x - r, y: c.y - ky } },
    ] };
  };
  /** A rectangle from its top-left corner and size, as a closed shape. */
  const rect = (x: number, y: number, w: number, hgt: number): S => ({ closed: true, points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + hgt }, { x, y: y + hgt }] });
  /** A regular polygon (or a star, with `inner` as a share of the radius) round `c`, first point up. */
  const polygon = (c: V, r: number, sides: number, inner?: number): S => {
    const n = Math.max(3, Math.round(sides)), pts: V[] = [];
    for (let i = 0; i < n * (inner ? 2 : 1); i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / (n * (inner ? 2 : 1)), rr = inner && i % 2 ? r * inner : r;
      pts.push({ x: c.x + Math.cos(a) * rr, y: c.y + Math.sin(a) * rr });
    }
    return { closed: true, points: pts };
  };
  /** An empty result to fill in: `changed`, `removed`, `added`. */
  const result = (): { changed: { id: string; shape: S }[]; removed: string[]; added: any[]; note?: string } => ({ changed: [], removed: [], added: [] });

  // ---------- Making new shapes (patterns, generators) ----------

  type Box = { x: number; y: number; width: number; height: number };
  type T = { id: string; kind?: string; shape: S; parts?: S[]; filled?: boolean; style?: { fill: string; stroke: string; strokeWidth: number } };
  type In = { lasso: L; targets: T[]; area?: Box };

  /** A random number maker that gives the same numbers for the same `seed` (so a preview matches the run): call it for 0 … 1. */
  const random = (seed = 1) => {
    let a = (Math.floor(seed * 9973) ^ 0x9e3779b9) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  /** The point `r` away from `c` in the direction `deg` (0 is right, 90 is down). */
  const polar = (c: V, r: number, deg: number): V => ({ x: c.x + Math.cos((deg * Math.PI) / 180) * r, y: c.y + Math.sin((deg * Math.PI) / 180) * r });
  /** A straight line from `a` to `b`. */
  const line = (a: V, b: V): S => ({ points: [{ x: round(a.x), y: round(a.y) }, { x: round(b.x), y: round(b.y) }], closed: false });
  /** The area of an outline (always positive). */
  const areaOf = (pts: V[]) => { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].y - pts[i].x * pts[j].y; return Math.abs(s) / 2; };
  /** The middle of an outline (its centre of mass; the average point when it has no area). */
  const centroid = (pts: V[]): V => {
    let A = 0, x = 0, y = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const c = pts[j].x * pts[i].y - pts[i].x * pts[j].y; A += c; x += (pts[j].x + pts[i].x) * c; y += (pts[j].y + pts[i].y) * c; }
    if (Math.abs(A) > 1e-9) return { x: x / (3 * A), y: y / (3 * A) };
    let sx = 0, sy = 0;
    for (const p of pts) { sx += p.x; sy += p.y; }
    return pts.length ? { x: sx / pts.length, y: sy / pts.length } : { x: 0, y: 0 };
  };
  /** An outline pulled in by `d` towards its middle (a small one never turns inside out). */
  const shrink = (pts: V[], d: number): V[] => {
    const c = centroid(pts);
    return pts.map((p) => { const v = sub(c, p), l = len(v) || 1; return add(p, scale(v, Math.min(d, l * 0.45) / l)); });
  };
  /** The part of an outline on the near side of the line through `m` facing `n` (cuts a polygon in two). */
  const cutOff = (pts: V[], m: V, n: V): V[] => {
    const res: V[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const da = (a.x - m.x) * n.x + (a.y - m.y) * n.y, db = (b.x - m.x) * n.x + (b.y - m.y) * n.y;
      if (da <= 0) res.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) res.push(lerp(a, b, da / (da - db)));
    }
    return res;
  };
  /** Voronoi cells: for each seed point, the outline of everything in `box` nearer to it than to any other seed (same order as `seeds`). */
  const voronoi = (seeds: V[], box: Box): V[][] => seeds.map((s, i) => {
    let cell: V[] = [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y }, { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }];
    for (let j = 0; j < seeds.length && cell.length; j++) if (j !== i) cell = cutOff(cell, lerp(s, seeds[j], 0.5), sub(seeds[j], s));
    return cell;
  });
  /** Grid points in `box`, `stepX` × `stepY` apart (cell middles), each with its `row` and `col`; `stagger` shifts every other row by half a step. None when it would be over 250,000. */
  const grid = (box: Box, stepX: number, stepY = stepX, stagger = false) => {
    const out: (V & { row: number; col: number })[] = [];
    if (!(stepX > 0) || !(stepY > 0)) return out;
    const rows = Math.floor(box.height / stepY + 1e-9), cols = Math.floor(box.width / stepX + 1e-9);
    if (rows * cols > 250_000) return out;
    for (let row = 0; row < rows; row++) {
      const dx = stagger && row % 2 ? stepX / 2 : 0;
      for (let col = 0; col < cols; col++) { const x = box.x + (col + 0.5) * stepX + dx; if (x < box.x + box.width) out.push({ x, y: box.y + (row + 0.5) * stepY, row, col }); }
    }
    return out;
  };
  /** How many times an outline winds round `p`, with its direction (SVG's nonzero rule: 0 is outside). */
  const winding = (poly: V[], p: V) => {
    let w = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i], c = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
      if (a.y <= p.y) { if (b.y > p.y && c > 0) w++; } else if (b.y <= p.y && c < 0) w--;
    }
    return w;
  };
  /**
   * Inside the shapes: inside an odd number of them (a shape inside another is a hole), each shape
   * filled as drawn (the rings of one with holes or several parts by the nonzero rule).
   */
  const evenOdd = (shapes: V[][][], p: V) => {
    let n = 0;
    for (const rings of shapes) {
      if (rings.length === 1) { if (inPolygon(rings[0], p)) n++; continue; }
      let w = 0;
      for (const r of rings) w += winding(r, p);
      if (w !== 0) n++;
    }
    return n % 2 === 1;
  };
  /**
   * Where to make things: the closed (or filled) shapes the script was given (inside any of them:
   * a shape inside another is a hole), or, when there are none, the lasso (the selection's box,
   * or the artboard). `inside(p)`, the `box` round it, its `middle`, the outlines (`polys`) and
   * the `shapes` used (empty for the lasso), and `ink`: a colour that shows on it (h.ink).
   * `h.region({ ...input, targets: [] })` is the lasso alone.
   */
  const areaShapes = (input: In) => input.targets.filter((t) => t.kind !== 'text' && t.shape.points.length >= 3 && (t.shape.closed || t.filled));
  const region = (input: In) => regionOf(input, areaShapes(input));
  /** One region per shape (h.region for each closed shape alone), or the lasso's when there are none: for a pattern round each shape's middle. */
  const regions = (input: In) => { const shapes = areaShapes(input); return shapes.length ? shapes.map((t) => regionOf(input, [t])) : [regionOf(input, [])]; };
  const regionOf = (input: In, shapes: T[]) => {
    // Every ring of a shape with holes or several parts (closed ones: they make the area).
    const rings = shapes.map((t) => (t.parts ?? [t.shape]).filter((r) => r.closed || !t.parts).map((r) => flatten(r, 2)).filter((r) => r.length >= 3));
    const polys = rings.flat();
    let box: Box = polys.length ? bounds(polys.flat()) : input.area ?? bounds(input.lasso.add.flat());
    // A lasso round everything with no area given (nothing to size a pattern by): an empty region.
    if (!(box.width < 1e5 && box.height < 1e5)) box = { x: 0, y: 0, width: 0, height: 0 };
    const inBox = (p: V) => p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;
    const isIn = polys.length ? (p: V) => evenOdd(rings, p) : (p: V) => inBox(p) && inside(input.lasso, p);
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
      const p = { x: box.x + ((i + 0.5) / 40) * box.width, y: box.y + ((j + 0.5) / 40) * box.height };
      if (isIn(p)) { sx += p.x; sy += p.y; n++; }
    }
    const middle = n ? { x: sx / n, y: sy / n } : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    return { inside: isIn, box, middle, polys, shapes, ink: inkOn(input, shapes[0]) };
  };
  /** `n` random points inside a region (from h.region), using `rnd` (from h.random). Fewer when the region is tiny. */
  const scatter = (reg: { inside(p: V): boolean; box: Box }, n: number, rnd: () => number): V[] => {
    const out: V[] = [];
    for (let k = 0; out.length < n && k < n * 40; k++) {
      const p = { x: reg.box.x + rnd() * reg.box.width, y: reg.box.y + rnd() * reg.box.height };
      if (reg.inside(p)) out.push(p);
    }
    return out;
  };
  /** How far from `c` (inside the region) the region's edge is in the direction `deg`. */
  const edge = (reg: { inside(p: V): boolean; box: Box }, c: V, deg: number, step = 1): number => {
    const max = Math.hypot(reg.box.width, reg.box.height), st = Math.max(step, max / 2000);
    let r = 0;
    while (r < max && reg.inside(polar(c, r + st, deg))) r += st;
    return r;
  };
  /**
   * An outline cut to a region (from h.region): it is cut into short pieces and points outside are
   * pulled towards `toward` (a point inside) until they are on the edge. Good for cells and tiles.
   */
  const clipTo = (reg: { inside(p: V): boolean; box: Box }, pts: V[], toward: V, step?: number): V[] => {
    const st = step ?? Math.max(0.5, Math.hypot(reg.box.width, reg.box.height) / 300);
    const dense: V[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], m = Math.max(1, Math.ceil(dist(a, b) / st));
      for (let j = 0; j < m; j++) dense.push(lerp(a, b, j / m));
    }
    const pulled = dense.map((p) => {
      if (reg.inside(p)) return p;
      let lo = 0, hi = 1;
      for (let k = 0; k < 18; k++) { const mid = (lo + hi) / 2; if (reg.inside(lerp(toward, p, mid))) lo = mid; else hi = mid; }
      return lerp(toward, p, lo);
    });
    return simplify([...pulled, pulled[0]], st * 0.1).slice(0, -1);
  };
  /** A shape's middle and radius when it is a circle (within `tol` of its radius), else null. Ellipses and polygons are not. */
  const circleOf = (shape: S, tol = 0.04): { c: V; r: number } | null => {
    if (!shape.closed || shape.points.length < 3) return null;
    const pts = flatten(shape, 1), b = bounds(pts);
    if (Math.abs(b.width - b.height) > tol * Math.max(b.width, b.height)) return null;
    const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 }, r = (b.width + b.height) / 4;
    if (r <= 0) return null;
    for (const p of pts) if (Math.abs(dist(p, c) - r) > tol * r) return null;
    return { c, r };
  };
  /** The circles among the script's shapes: `{ id, target, c, r }` each. */
  const circles = (input: In) => input.targets.filter((t) => t.kind !== 'text' && !t.parts).map((t) => ({ id: t.id, target: t, at: circleOf(t.shape) })).filter((x) => x.at).map((x) => ({ id: x.id, target: x.target, c: x.at!.c, r: x.at!.r }));
  /** The colour of the first shape (`which`: 'fill' or 'stroke'; the other one when that is none), else black. */
  const colour = (input: In, which: 'fill' | 'stroke' = 'fill'): string => {
    const t = input.targets.find((x) => x.kind !== 'text' && x.style);
    if (!t || !t.style) return '#000000';
    const a = t.style[which], b = t.style[which === 'fill' ? 'stroke' : 'fill'];
    return a && a !== 'none' ? a : b && b !== 'none' ? b : '#000000';
  };
  /** Black or white, whichever shows better on `colour` (a #hex colour; black for anything else). */
  const contrast = (colour: string): string => {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim());
    if (!m) return '#000000';
    const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000000' : '#ffffff';
  };
  /**
   * A colour that shows on the shapes a pattern fills: their outline colour when they have one,
   * else black or white on their fill. With no shapes (the lasso): h.colour(input).
   */
  const ink = (input: In): string => inkOn(input, areaShapes(input)[0]);
  const inkOn = (input: In, t: T | undefined): string => {
    if (!t || !t.style) return colour(input);
    if (t.style.stroke && t.style.stroke !== 'none') return t.style.stroke;
    return t.style.fill && t.style.fill !== 'none' ? contrast(t.style.fill) : '#000000';
  };
  // ---------- Shapes with holes or several parts (pieces) ----------

  /** A filled area: its outside outline (running one way) and its holes (running the other way). */
  type Piece = { outer: V[]; holes: V[][] };
  const signed = (pts: V[]) => { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].y - pts[i].x * pts[j].y; return s / 2; };
  /** The outline running so its area counts as `sign` (+1 outside, -1 hole). */
  const facing = (pts: V[], sign: number) => (signed(pts) * sign < 0 ? pts.slice().reverse() : pts.slice());
  /** Drops the repeated last point of a closed outline. */
  const open = (pts: V[]) => (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9 ? pts.slice(0, -1) : pts);
  const holeAt = (all: V[][], i: number): boolean => {
    // Just inside ring i, next to its longest side: a hole when nothing winds round that spot.
    const poly = all[i], A = signed(poly);
    if (Math.abs(A) < 1e-12) return false;
    let best = 0, bl = -1;
    for (let k = 0; k < poly.length; k++) { const l = dist(poly[k], poly[(k + 1) % poly.length]); if (l > bl) { bl = l; best = k; } }
    const a = poly[best], b = poly[(best + 1) % poly.length], d = norm(sub(b, a));
    const nrm = A > 0 ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x };
    const p = add(lerp(a, b, 0.5), scale(nrm, Math.sqrt(Math.abs(A)) * 1e-3));
    let w = 0;
    for (const r of all) w += winding(r, p);
    return w === 0;
  };
  /**
   * A shape's filled pieces: [{ outer, holes }], as it is drawn (a shape with holes or several
   * parts has `parts`; a ring running the other way is a hole). Outlines are points `step` apart.
   * A filled shape's open parts count as closed, as SVG fills them (icons often leave out the Z);
   * in an unfilled shape they are lines and left out.
   */
  const pieces = (target: { shape: S; parts?: (S & { hole?: boolean })[]; filled?: boolean }, step = 2): Piece[] => {
    const rings = (target.parts ?? [target.shape]).filter((r) => r.closed || !target.parts || target.filled);
    const polys = rings.map((r) => open(flatten(r, step))).filter((r) => r.length >= 3);
    const isHole = polys.map((_, i) => (target.parts ? holeAt(polys, i) : false));
    const out = polys.map((poly, i) => ({ poly, i })).filter((x) => !isHole[x.i]).map((x) => ({ outer: facing(x.poly, 1), holes: [] as V[][], area: Math.abs(signed(x.poly)) }));
    polys.forEach((poly, i) => {
      if (!isHole[i]) return;
      let home: (typeof out)[number] | null = null;
      for (const o of out) if (inPolygon(o.outer, poly[0]) && (!home || o.area < home.area)) home = o;
      home?.holes.push(facing(poly, -1));
    });
    return out.map(({ outer, holes }) => ({ outer, holes }));
  };
  /**
   * The parts of pieces on the near side of a line through `m` (`n` points to the far side): a
   * cut through a hole opens it into a notch; holes the line misses stay with their piece.
   */
  const split = (list: Piece[], m: V, n: V): Piece[] => {
    const res: Piece[] = [];
    for (const pc of list) {
      const rings = [facing(pc.outer, 1), ...pc.holes.map((hh) => facing(hh, -1))];
      const d = rings.map((r) => r.map((p) => (p.x - m.x) * n.x + (p.y - m.y) * n.y));
      if (d.every((r) => r.every((x) => x <= 0))) { res.push({ outer: rings[0], holes: rings.slice(1) }); continue; }
      if (d[0].every((x) => x > 0)) continue;
      // Each ring with its crossings put in; crossings in order along the line pair up (inside stretches).
      type E = { p: V; near: boolean; cross?: boolean; leaving?: boolean; ring: number; at: number };
      const walk: E[][] = rings.map((r, ri) => {
        const out: E[] = [];
        r.forEach((p, i) => {
          const j = (i + 1) % r.length, di = d[ri][i], dj = d[ri][j];
          out.push({ p, near: di <= 0, ring: ri, at: out.length });
          if ((di <= 0) !== (dj <= 0)) out.push({ p: lerp(p, r[j], di / (di - dj)), near: true, cross: true, leaving: di <= 0, ring: ri, at: out.length });
        });
        return out;
      });
      const along = (p: V) => -p.x * n.y + p.y * n.x;
      const cr = walk.flat().filter((e) => e.cross).sort((a, b) => along(a.p) - along(b.p));
      const mate = new Map<E, E>();
      for (let k = 0; k + 1 < cr.length; k += 2) { mate.set(cr[k], cr[k + 1]); mate.set(cr[k + 1], cr[k]); }
      const used = new Set<E>(), loops: V[][] = [], keptHoles: V[][] = [];
      walk.forEach((ring, ri) => {
        // A hole the line misses: whole on one side.
        if (ri > 0 && !ring.some((e) => e.cross)) { if (ring[0].near) keptHoles.push(rings[ri]); return; }
        for (const start of ring) {
          if (used.has(start) || start.cross || !start.near) continue;
          const loop: V[] = [];
          let e = start;
          while (!used.has(e)) {
            used.add(e); loop.push(e.p);
            if (e.cross && e.leaving && mate.has(e)) { e = mate.get(e)!; if (used.has(e)) break; used.add(e); loop.push(e.p); }
            const r = walk[e.ring];
            e = r[(e.at + 1) % r.length];
          }
          if (loop.length >= 3 && Math.abs(signed(loop)) > 1e-9) loops.push(loop);
        }
      });
      const made = loops.map((outer) => ({ outer, holes: [] as V[][] }));
      for (const hh of keptHoles) {
        const home = made.find((x) => inPolygon(x.outer, hh[0]));
        home?.holes.push(hh);
      }
      res.push(...made);
    }
    return res;
  };
  /** The parts of pieces inside a convex outline (a cell, a tile, a wedge), each side moved in by `gap` / 2. */
  const clip = (list: Piece[], convex: V[], gap = 0): Piece[] => {
    const mid = centroid(convex);
    let cur = list;
    for (let i = 0; i < convex.length && cur.length; i++) {
      const a = convex[i], b = convex[(i + 1) % convex.length], e = sub(b, a);
      if (len(e) < 1e-9) continue;
      let nr = norm({ x: e.y, y: -e.x });
      if ((mid.x - a.x) * nr.x + (mid.y - a.y) * nr.y > 0) nr = scale(nr, -1);
      cur = split(cur, add(a, scale(nr, -gap / 2)), nr);
    }
    return cur;
  };
  /** A piece as rings for a result: `{ shape, parts }` (the outside first, then its holes; parts only when it has holes). */
  const pieceShape = (pc: Piece): { shape: S; parts?: S[] } => {
    const outer = toShape(pc.outer, true);
    return pc.holes.length ? { shape: outer, parts: [outer, ...pc.holes.map((hh) => toShape(hh, true))] } : { shape: outer };
  };

  /** Adds a new shape to the result: `style` { fill, stroke, strokeWidth }, `group` puts shapes of the same name in one new group, `from` an id to look like (and sit with). */
  const draw = (out: { added: any[] }, shape: S, style?: { fill?: string; stroke?: string; strokeWidth?: number }, group?: string, from?: string) => {
    out.added.push({ shape, ...(style ? { style } : {}), ...(group ? { group } : {}), ...(from ? { from } : {}) });
  };
  /** Adds a piece (from h.pieces, h.split, h.clip) as a new shape, its holes kept: like h.draw. */
  const drawPiece = (out: { added: any[] }, pc: Piece, style?: { fill?: string; stroke?: string; strokeWidth?: number }, group?: string, from?: string) => {
    out.added.push({ ...pieceShape(pc), ...(style ? { style } : {}), ...(group ? { group } : {}), ...(from ? { from } : {}) });
  };

  return {
    dist, add, sub, scale, lerp, len, norm, angle, rotate, round, polar, inside, flatten, length: lengthOf, bounds, simplify, smooth, toShape,
    circle, rect, polygon, line, area: areaOf, centroid, shrink, cutOff, voronoi, grid, region, regions, scatter, edge, clipTo, circleOf, circles, colour, contrast, ink, random, draw, result,
    pieces, split, clip, pieceShape, drawPiece,
  };
}

export type SandboxApi = ReturnType<typeof sandboxApi>;
