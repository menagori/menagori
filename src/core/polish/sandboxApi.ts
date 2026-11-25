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
  const result = () => ({ changed: [] as { id: string; shape: S }[], removed: [] as string[], added: [] as any[] });

  return { dist, add, sub, scale, lerp, len, norm, angle, rotate, round, inside, flatten, length: lengthOf, bounds, simplify, smooth, toShape, circle, rect, polygon, result };
}

export type SandboxApi = ReturnType<typeof sandboxApi>;
