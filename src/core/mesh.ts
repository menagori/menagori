// Low-poly meshes: a group of triangle paths whose corners coincide (joined points). The mesh
// is not stored anywhere: it is read from the group's paths each time (corners on the same spot
// are one vertex) and written back, so hand-made or edited meshes work the same.
// Edits here are pure: they take a mesh and return a new one. Faces keep the layer id they came
// from while they survive an edit, so colours and animation stay with them.

export interface MVec { x: number; y: number; z?: number }

export interface Face {
  /** Vertex indices, in order round the face (triangles, or polygons from merged areas). */
  v: number[];
  /** The layer this face is (absent: a new face, to be created). */
  id?: string;
  fill: string;
  /** Coloured by the tool (from the reference or the current colour): recoloured when it moves. */
  auto?: boolean;
}

export interface Mesh { verts: MVec[]; faces: Face[] }

const cross = (o: MVec, a: MVec, b: MVec) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const dist2 = (a: MVec, b: MVec) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
export const area2 = (pts: MVec[]) => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a.x * b.y - b.x * a.y; } return s; };

const clone = (m: Mesh): Mesh => ({ verts: m.verts.map((p) => ({ ...p })), faces: m.faces.map((f) => ({ ...f, v: [...f.v] })) });

/** Builds a mesh from polygons (corner lists), merging corners closer than tol. */
export function meshFromPolygons(polys: { pts: MVec[]; id?: string; fill: string; auto?: boolean }[], tol = 0.5): Mesh {
  const verts: MVec[] = [];
  const index = (p: MVec) => {
    for (let i = 0; i < verts.length; i++) if (dist2(verts[i], p) <= tol * tol) { if (verts[i].z === undefined && p.z !== undefined) verts[i].z = p.z; return i; }
    verts.push({ ...p });
    return verts.length - 1;
  };
  const faces: Face[] = [];
  for (const poly of polys) {
    const v = poly.pts.map(index).filter((x, i, a) => a.indexOf(x) === i);
    if (v.length >= 3) faces.push({ v, ...(poly.id ? { id: poly.id } : {}), fill: poly.fill, ...(poly.auto ? { auto: true } : {}) });
  }
  return { verts, faces };
}

/** Ear clipping: triangles (index triples into pts) covering a simple polygon. */
export function triangulate(pts: MVec[]): [number, number, number][] {
  const n = pts.length;
  if (n < 3) return [];
  const ccw = area2(pts) > 0;
  const idx = [...Array(n).keys()];
  const out: [number, number, number][] = [];
  const convex = (a: number, b: number, c: number) => (ccw ? cross(pts[a], pts[b], pts[c]) : -cross(pts[a], pts[b], pts[c])) > 1e-9;
  const inside = (p: MVec, a: number, b: number, c: number) => {
    const d1 = cross(pts[a], pts[b], p), d2 = cross(pts[b], pts[c], p), d3 = cross(pts[c], pts[a], p);
    return ccw ? d1 > 1e-9 && d2 > 1e-9 && d3 > 1e-9 : d1 < -1e-9 && d2 < -1e-9 && d3 < -1e-9;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (!convex(a, b, c)) continue;
      if (idx.some((k) => k !== a && k !== b && k !== c && inside(pts[k], a, b, c))) continue;
      out.push([a, b, c]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) {
      // Only straight or tangled corners left: drop a flat one, or cut anyway.
      const flat = idx.findIndex((b, i) => Math.abs(cross(pts[idx[(i + idx.length - 1) % idx.length]], pts[b], pts[idx[(i + 1) % idx.length]])) <= 1e-9);
      if (flat >= 0) { idx.splice(flat, 1); continue; }
      out.push([idx[idx.length - 1], idx[0], idx[1]]);
      idx.splice(0, 1);
    }
  }
  if (idx.length === 3 && Math.abs(cross(pts[idx[0]], pts[idx[1]], pts[idx[2]])) > 1e-9) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/** A new mesh from an outline: one face, the shape as drawn (cut it with lines, or fillWithTriangles). */
export function meshFromOutline(pts: MVec[], fill: string): Mesh {
  return { verts: pts.map((p) => ({ ...p })), faces: pts.length >= 3 ? [{ v: pts.map((_, i) => i), fill, auto: true }] : [] };
}

/**
 * Adds an outline drawn next to a mesh as one face, its corners joined to the mesh's where they
 * meet. The mesh's own faces stay as they are.
 */
export function addOutline(mesh: Mesh, pts: MVec[], fill: string, tol: number): Mesh {
  const m = clone(mesh);
  const v = pts.map((p) => { const i = nearestVertex(m, p, tol); if (i >= 0) return i; m.verts.push({ ...p }); return m.verts.length - 1; })
    .filter((x, i, a) => x !== a[(i + 1) % a.length]);
  if (new Set(v).size >= 3) m.faces.push({ v, fill, auto: true });
  return m;
}

/**
 * Faces with more than 3 corners become triangles (ear clipping, then tidied within each face
 * only, so the sides you drew stay). The first triangle keeps the face's layer. A face whose
 * triangles would leave out a corner (a crack next door) stays as it is.
 */
export function fillWithTriangles(mesh: Mesh, only?: Set<number>): Mesh {
  let m = clone(mesh);
  const faces: Face[] = [];
  const groups: Set<number>[] = [];
  m.faces.forEach((f, i) => {
    if (f.v.length <= 3 || (only && !only.has(i))) { faces.push(f); return; }
    const tris = triangulate(facePts(m, f));
    if (new Set(tris.flat()).size !== f.v.length) { faces.push(f); return; }
    const g = new Set<number>();
    tris.forEach((t, k) => {
      g.add(faces.length);
      faces.push(k === 0 ? { ...f, v: t.map((j) => f.v[j]) } : { v: t.map((j) => f.v[j]), fill: f.fill, ...(f.auto ? { auto: true } : {}) });
    });
    groups.push(g);
  });
  m.faces = faces;
  for (const g of groups) m = delaunay(m, g);
  return m;
}

const range = (from: number, to: number) => new Set(Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i));

// ---------- finding things ----------

export const facePts = (m: Mesh, f: Face) => f.v.map((i) => m.verts[i]);

export function pointInPolygon(p: MVec, pts: MVec[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The face under p (the last drawn, on top), or -1. */
export function faceAt(m: Mesh, p: MVec): number {
  for (let i = m.faces.length - 1; i >= 0; i--) if (pointInPolygon(p, facePts(m, m.faces[i]))) return i;
  return -1;
}

export function nearestVertex(m: Mesh, p: MVec, tol: number): number {
  let best = -1, bd = tol * tol;
  m.verts.forEach((v, i) => { const d = dist2(v, p); if (d <= bd && m.faces.some((f) => f.v.includes(i))) { bd = d; best = i; } });
  return best;
}

/** Every edge once (a < b), with the faces using it. */
export function edges(m: Mesh): Map<string, { a: number; b: number; faces: number[] }> {
  const out = new Map<string, { a: number; b: number; faces: number[] }>();
  m.faces.forEach((f, fi) => f.v.forEach((a, k) => {
    const b = f.v[(k + 1) % f.v.length];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    const e = out.get(key);
    if (e) e.faces.push(fi); else out.set(key, { a: Math.min(a, b), b: Math.max(a, b), faces: [fi] });
  }));
  return out;
}

/** The edge nearest p within tol: its ends, where along it (0..1), and how far. */
export function nearestEdge(m: Mesh, p: MVec, tol: number): { a: number; b: number; t: number; d: number; faces: number[] } | null {
  let best: { a: number; b: number; t: number; d: number; faces: number[] } | null = null;
  for (const e of edges(m).values()) {
    const A = m.verts[e.a], B = m.verts[e.b];
    const l2 = dist2(A, B) || 1e-12;
    const t = Math.max(0, Math.min(1, ((p.x - A.x) * (B.x - A.x) + (p.y - A.y) * (B.y - A.y)) / l2));
    const d = Math.sqrt(dist2(p, { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t }));
    if (d <= tol && (!best || d < best.d)) best = { a: e.a, b: e.b, t, d, faces: e.faces };
  }
  return best;
}

// ---------- edits ----------

/** Removes vertices no face uses (renumbering the rest). */
export function prune(m: Mesh): Mesh {
  const used = new Set(m.faces.flatMap((f) => f.v));
  const map = new Map<number, number>();
  const verts: MVec[] = [];
  m.verts.forEach((v, i) => { if (used.has(i)) { map.set(i, verts.length); verts.push(v); } });
  return { verts, faces: m.faces.map((f) => ({ ...f, v: f.v.map((i) => map.get(i)!) })) };
}

/** Splits face fi with a new vertex at p: a fan of triangles round it (the first keeps the face's layer). */
function splitFace(m: Mesh, fi: number, p: MVec): number {
  const f = m.faces[fi];
  m.verts.push({ x: p.x, y: p.y, ...(p.z !== undefined ? { z: p.z } : {}) });
  const n = m.verts.length - 1;
  const tris = f.v.map((a, k) => ({ v: [a, f.v[(k + 1) % f.v.length], n], fill: f.fill, ...(f.auto ? { auto: true } : {}) } as Face));
  tris[0].id = f.id;
  m.faces.splice(fi, 1, ...tris);
  return n;
}

/** Splits the edge a–b at p: each face along it gets the new vertex in its outline, triangles are fanned. */
function splitEdge(m: Mesh, a: number, b: number, p: MVec): number {
  const z = m.verts[a].z !== undefined || m.verts[b].z !== undefined ? ((m.verts[a].z ?? 0) + (m.verts[b].z ?? 0)) / 2 : undefined;
  m.verts.push({ x: p.x, y: p.y, ...(z !== undefined ? { z } : {}) });
  const n = m.verts.length - 1;
  const out: Face[] = [];
  for (const f of m.faces) {
    const k = f.v.findIndex((x, i) => { const y = f.v[(i + 1) % f.v.length]; return (x === a && y === b) || (x === b && y === a); });
    if (k < 0) { out.push(f); continue; }
    const v = [...f.v.slice(0, k + 1), n, ...f.v.slice(k + 1)];
    if (v.length === 4) {
      // A triangle becomes two: the corner opposite the edge to the new point.
      const opp = v[(v.indexOf(n) + 2) % 4];
      const i = v.indexOf(n);
      out.push({ ...f, v: [v[(i + 3) % 4], n, opp] }, { v: [n, v[(i + 1) % 4], opp], fill: f.fill, ...(f.auto ? { auto: true } : {}) });
    } else out.push({ ...f, v });
  }
  m.faces = out;
  return n;
}

/** Edges used by one face only (the mesh's outline), in that face's direction. */
export function boundary(m: Mesh): [number, number][] {
  const count = edges(m);
  const out: [number, number][] = [];
  for (const f of m.faces) f.v.forEach((a, k) => { const b = f.v[(k + 1) % f.v.length]; if (count.get(a < b ? `${a},${b}` : `${b},${a}`)!.faces.length === 1) out.push([a, b]); });
  return out;
}

/** Every corner of the polygon can be seen from p (p in its kernel): a fan from p covers it without overlaps. */
export function seesAll(pts: MVec[], p: MVec): boolean {
  const s = area2(pts) > 0 ? 1 : -1;
  return pts.every((a, k) => s * cross(a, pts[(k + 1) % pts.length], p) > 1e-9);
}

export type AddResult = { mesh: Mesh; vertex: number; how: 'split-face' | 'split-edge' | 'existing' | 'blocked' | 'none' };

/**
 * A new point at p: on a point → nothing; on an edge (within tol) → the edge splits; inside a
 * face → the face splits into a fan round it, when every corner can be seen from p (`blocked`
 * otherwise: a concave face to cut first); outside the mesh → nothing (`none`). No other edge
 * changes: the mesh is never tidied by itself.
 */
export function addPoint(mesh: Mesh, p: MVec, tol: number): AddResult {
  const hit = nearestVertex(mesh, p, tol);
  if (hit >= 0) return { mesh, vertex: hit, how: 'existing' };
  const m = clone(mesh);
  let v: number, how: AddResult['how'];
  const e = nearestEdge(m, p, tol);
  if (e && e.t > 0.02 && e.t < 0.98) {
    const A = m.verts[e.a], B = m.verts[e.b];
    v = splitEdge(m, e.a, e.b, { x: A.x + (B.x - A.x) * e.t, y: A.y + (B.y - A.y) * e.t }); how = 'split-edge';
  } else {
    const fi = faceAt(m, p);
    if (fi < 0) return { mesh, vertex: -1, how: 'none' };
    // A fan from p must reach every corner of the face, else its triangles would overlap.
    if (!seesAll(facePts(m, m.faces[fi]), p)) return { mesh, vertex: -1, how: 'blocked' };
    v = splitFace(m, fi, p); how = 'split-face';
  }
  return { mesh: m, vertex: v, how };
}

/** The two triangles on edge a–b become the other two (when the four corners make a convex shape). */
export function flip(mesh: Mesh, a: number, b: number): Mesh | null {
  const e = edges(mesh).get(a < b ? `${a},${b}` : `${b},${a}`);
  if (!e || e.faces.length !== 2) return null;
  const [f1, f2] = e.faces.map((i) => mesh.faces[i]);
  if (f1.v.length !== 3 || f2.v.length !== 3) return null;
  const c = f1.v.find((x) => x !== a && x !== b)!, d = f2.v.find((x) => x !== a && x !== b)!;
  const P = mesh.verts;
  // Convex: c and d on opposite sides of a–b, and a and b on opposite sides of c–d.
  if (Math.sign(cross(P[a], P[b], P[c])) === Math.sign(cross(P[a], P[b], P[d]))) return null;
  if (Math.sign(cross(P[c], P[d], P[a])) === Math.sign(cross(P[c], P[d], P[b])) || Math.abs(cross(P[c], P[d], P[a])) < 1e-9 || Math.abs(cross(P[c], P[d], P[b])) < 1e-9) return null;
  const m = clone(mesh);
  m.faces[e.faces[0]] = { ...f1, v: [c, d, a] };
  m.faces[e.faces[1]] = { ...f2, v: [d, c, b] };
  return m;
}

/** d inside the circle through a, b, c (the Delaunay test). */
function inCircle(a: MVec, b: MVec, c: MVec, d: MVec): boolean {
  const ax = a.x - d.x, ay = a.y - d.y, bx = b.x - d.x, by = b.y - d.y, cx = c.x - d.x, cy = c.y - d.y;
  const det = (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
  return cross(a, b, c) > 0 ? det > 1e-6 : det < -1e-6;
}

/**
 * Flips edges until every pair of neighbouring triangles is Delaunay (no thin slivers where
 * avoidable). With `only` (face indices), only edges between two of those faces may flip, so
 * nothing else changes (a flip keeps both faces at their index).
 */
export function delaunay(mesh: Mesh, only?: Set<number>): Mesh {
  let m = mesh;
  for (let pass = 0; pass < 50; pass++) {
    let flipped = false;
    for (const e of edges(m).values()) {
      if (e.faces.length !== 2) continue;
      if (only && !(only.has(e.faces[0]) && only.has(e.faces[1]))) continue;
      const [f1, f2] = e.faces.map((i) => m.faces[i]);
      if (f1.v.length !== 3 || f2.v.length !== 3) continue;
      const c = f1.v.find((x) => x !== e.a && x !== e.b)!, d = f2.v.find((x) => x !== e.a && x !== e.b)!;
      if (!inCircle(m.verts[e.a], m.verts[e.b], m.verts[c], m.verts[d])) continue;
      const next = flip(m, e.a, e.b);
      if (next) { m = next; flipped = true; break; }
    }
    if (!flipped) break;
  }
  return m;
}

export function moveVertex(mesh: Mesh, v: number, p: MVec): Mesh {
  const m = clone(mesh);
  m.verts[v] = { ...m.verts[v], x: p.x, y: p.y };
  return m;
}

/** Moves both ends of the edge a–b by d (Move mode: dragging a side). */
export function moveEdge(mesh: Mesh, a: number, b: number, d: MVec): Mesh {
  const m = clone(mesh);
  for (const v of [a, b]) m.verts[v] = { ...m.verts[v], x: m.verts[v].x + d.x, y: m.verts[v].y + d.y };
  return m;
}

// ---------- lines: a triangle, a knife cut or a fill ----------

/** Where a line starts or ends: on a point, on a side (t along it), or anywhere else. */
export type Anchor = { kind: 'vertex'; v: number } | { kind: 'edge'; a: number; b: number; t: number } | { kind: 'free'; p: MVec };

export interface ConnectResult {
  mesh: Mesh;
  how: 'triangle' | 'knife' | 'fill' | 'none';
  /** Why nothing happens (how = none), in a few plain words. */
  reason?: string;
  /** The faces made or cut (indices into mesh.faces), for the preview. */
  faces: number[];
}

/** What is under p: a point, else a side (not right at its ends), else nothing. */
export function anchorAt(m: Mesh, p: MVec, tol: number): Anchor {
  const v = nearestVertex(m, p, tol);
  if (v >= 0) return { kind: 'vertex', v };
  const e = nearestEdge(m, p, tol);
  if (e && e.t > 0.02 && e.t < 0.98) return { kind: 'edge', a: e.a, b: e.b, t: e.t };
  return { kind: 'free', p: { x: p.x, y: p.y } };
}

export function anchorPos(m: Mesh, A: Anchor): MVec {
  if (A.kind === 'vertex') return m.verts[A.v];
  if (A.kind === 'free') return A.p;
  const P = m.verts[A.a], Q = m.verts[A.b];
  return { x: P.x + (Q.x - P.x) * A.t, y: P.y + (Q.y - P.y) * A.t };
}

const segCross = (p1: MVec, p2: MVec, q1: MVec, q2: MVec) => {
  const d1 = cross(q1, q2, p1), d2 = cross(q1, q2, p2), d3 = cross(p1, p2, q1), d4 = cross(p1, p2, q2);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
};

/** A new vertex at p on the edge a–b, put into every face along it (no face is split). */
function insertOnEdge(m: Mesh, a: number, b: number, p: MVec): number {
  const A = m.verts[a], B = m.verts[b];
  const z = A.z !== undefined || B.z !== undefined ? ((A.z ?? 0) + (B.z ?? 0)) / 2 : undefined;
  m.verts.push({ x: p.x, y: p.y, ...(z !== undefined ? { z } : {}) });
  const n = m.verts.length - 1;
  for (const f of m.faces) {
    const k = f.v.findIndex((x, i) => { const y = f.v[(i + 1) % f.v.length]; return (x === a && y === b) || (x === b && y === a); });
    if (k >= 0) f.v.splice(k + 1, 0, n);
  }
  return n;
}

/** Points and sides the segment P–Q runs through, in order along it (s from 0 to 1, ends left out). */
function lineEvents(m: Mesh, P: MVec, Q: MVec, ends: Set<number>): { s: number; v?: number; e?: { a: number; b: number } }[] {
  const dx = Q.x - P.x, dy = Q.y - P.y, l2 = dx * dx + dy * dy, len = Math.sqrt(l2);
  const eps = 1e-6, near = 1e-6 * Math.max(1, len);
  const out: { s: number; v?: number; e?: { a: number; b: number } }[] = [];
  const used = new Set(m.faces.flatMap((f) => f.v));
  const on = new Set<number>();
  for (const i of used) {
    if (ends.has(i)) continue;
    const V = m.verts[i];
    const s = ((V.x - P.x) * dx + (V.y - P.y) * dy) / l2;
    if (s <= eps || s >= 1 - eps) continue;
    if (Math.abs(cross(P, Q, V)) / len <= near) { out.push({ s, v: i }); on.add(i); }
  }
  for (const e of edges(m).values()) {
    if (on.has(e.a) || on.has(e.b)) continue;
    const A = m.verts[e.a], B = m.verts[e.b];
    const ex = B.x - A.x, ey = B.y - A.y, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const s = ((A.x - P.x) * ey - (A.y - P.y) * ex) / den, u = ((A.x - P.x) * dy - (A.y - P.y) * dx) / den;
    if (s > eps && s < 1 - eps && u > eps && u < 1 - eps) out.push({ s, e: { a: e.a, b: e.b } });
  }
  return out.sort((x, y) => x.s - y.s);
}

/** A face with these corners would sit outside the mesh: no corner inside it, no side across an edge, not on a face. */
function fitsOutside(m: Mesh, ring: MVec[], idx: number[]): boolean {
  if (Math.abs(area2(ring)) < 1e-9) return false;
  const used = new Set(m.faces.flatMap((f) => f.v));
  for (const i of used) if (!idx.includes(i) && pointInPolygon(m.verts[i], ring)) return false;
  const es = [...edges(m).values()];
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k], q = ring[(k + 1) % ring.length];
    if (es.some((e) => segCross(p, q, m.verts[e.a], m.verts[e.b]))) return false;
  }
  const t = triangulate(ring)[0];
  if (!t) return false;
  const c = { x: (ring[t[0]].x + ring[t[1]].x + ring[t[2]].x) / 3, y: (ring[t[0]].y + ring[t[1]].y + ring[t[2]].y) / 3 };
  return faceAt(m, c) < 0;
}

/** The most corners a fill may have: more is a long way round the outline, almost always a slip. */
export const FILL_MAX = 8;

const refuse = (mesh: Mesh, reason: string): ConnectResult => ({ mesh, how: 'none', reason, faces: [] });

/**
 * A line from `from` to `to`, as drawn in Connect mode. Only what the line touches changes:
 *  - inside the mesh it is a **knife**: a point where it crosses each side, and every face it
 *    runs through split in two along it (the bigger half keeps the layer);
 *  - outside, from a point or a free spot to an outline side: a **triangle** on that side;
 *  - outside, from one outline point to another: a **fill** of the gap between the line and the
 *    outline, the way round that stays outside the mesh (at most FILL_MAX corners).
 * Anything else is refused with a reason; the mesh is then returned unchanged.
 */
export function connect(mesh: Mesh, from: Anchor, to: Anchor): ConnectResult {
  const P = anchorPos(mesh, from), Q = anchorPos(mesh, to);
  if (dist2(P, Q) < 1e-12) return refuse(mesh, 'Draw a longer line');
  const ends = new Set([from, to].flatMap((A) => (A.kind === 'vertex' ? [A.v] : [])));
  const evs = lineEvents(mesh, P, Q, ends);
  // Each stretch between the points and sides it crosses is inside the mesh, outside, or along a side.
  const cuts = [0, ...evs.map((e) => e.s), 1];
  const len = Math.sqrt(dist2(P, Q));
  const parts = cuts.slice(1).map((s, i) => {
    const t = (cuts[i] + s) / 2, M = { x: P.x + (Q.x - P.x) * t, y: P.y + (Q.y - P.y) * t };
    if (nearestEdge(mesh, M, 1e-6 * Math.max(1, len))) return 'along';
    return faceAt(mesh, M) >= 0 ? 'in' : 'out';
  });
  if (parts.every((x) => x === 'along')) return refuse(mesh, 'These points are already joined');
  const inside = parts.includes('in'), outside = parts.includes('out');
  if (inside && outside) return refuse(mesh, 'This crosses the outline: end it inside or outside');
  if (inside) return knife(mesh, from, to, P, Q, evs);
  if (evs.length) return refuse(mesh, 'This runs into the mesh: end on the first point or side');
  return outsideLine(mesh, from, to);
}

function knife(mesh: Mesh, from: Anchor, to: Anchor, P: MVec, Q: MVec, evs: { s: number; v?: number; e?: { a: number; b: number } }[]): ConnectResult {
  if (from.kind === 'free' || to.kind === 'free') return refuse(mesh, 'End on a point or a side');
  const m = clone(mesh);
  const place = (A: Anchor) => (A.kind === 'vertex' ? A.v : A.kind === 'edge' ? insertOnEdge(m, A.a, A.b, anchorPos(mesh, A)) : -1);
  const way = [place(from)];
  for (const ev of evs) way.push(ev.v ?? insertOnEdge(m, ev.e!.a, ev.e!.b, { x: P.x + (Q.x - P.x) * ev.s, y: P.y + (Q.y - P.y) * ev.s }));
  way.push(place(to));
  const touched = new Set<Face>();
  for (let i = 0; i + 1 < way.length; i++) {
    const x = way[i], y = way[i + 1];
    const adjacent = (f: Face) => f.v.some((a, k) => { const b = f.v[(k + 1) % f.v.length]; return (a === x && b === y) || (a === y && b === x); });
    if (m.faces.some(adjacent)) continue;
    const mid = { x: (m.verts[x].x + m.verts[y].x) / 2, y: (m.verts[x].y + m.verts[y].y) / 2 };
    const fi = m.faces.findIndex((f) => f.v.includes(x) && f.v.includes(y) && pointInPolygon(mid, facePts(m, f)));
    if (fi < 0) return refuse(mesh, 'This line cannot cut here');
    const f = m.faces[fi];
    const k1 = f.v.indexOf(x), k2 = f.v.indexOf(y), n = f.v.length;
    const half = (from: number, to: number) => { const out = [f.v[from]]; for (let k = from; k !== to;) { k = (k + 1) % n; out.push(f.v[k]); } return out; };
    const h1 = half(k1, k2), h2 = half(k2, k1);
    const big = Math.abs(area2(h1.map((i) => m.verts[i]))) >= Math.abs(area2(h2.map((i) => m.verts[i])));
    const keep: Face = { ...f, v: big ? h1 : h2 };
    const other: Face = { v: big ? h2 : h1, fill: f.fill, ...(f.auto ? { auto: true } : {}) };
    touched.delete(f);
    m.faces[fi] = keep;
    m.faces.push(other);
    touched.add(keep).add(other);
  }
  if (!touched.size) return refuse(mesh, 'These points are already joined');
  return { mesh: m, how: 'knife', faces: m.faces.flatMap((f, i) => (touched.has(f) ? [i] : [])) };
}

function outsideLine(mesh: Mesh, from: Anchor, to: Anchor): ConnectResult {
  const isOutline = (a: number, b: number) => edges(mesh).get(a < b ? `${a},${b}` : `${b},${a}`)?.faces.length === 1;
  /** The face running a → b (its direction), whose colour a new neighbour takes. */
  const faceOn = (a: number, b: number) => mesh.faces.find((f) => f.v.some((x, k) => x === a && f.v[(k + 1) % f.v.length] === b));
  const add = (v: number[], like: Face | undefined, extra: MVec[] = [], how: ConnectResult['how'] = 'triangle'): ConnectResult => {
    const m = clone(mesh);
    for (const p of extra) m.verts.push({ x: p.x, y: p.y });
    m.faces.push({ v, fill: like?.fill ?? '#888888', ...(like?.auto ? { auto: true } : {}) });
    return { mesh: m, how, faces: [m.faces.length - 1] };
  };
  const [e, o] = from.kind === 'edge' ? [from, to] : [to, from];
  if (e.kind === 'edge') {
    if (!isOutline(e.a, e.b)) return refuse(mesh, 'End on a point or a side');
    // In the outline's direction a → b, the new face runs b → a.
    const [a, b] = faceOn(e.a, e.b) ? [e.a, e.b] : [e.b, e.a];
    const like = faceOn(a, b);
    if (o.kind === 'edge') {
      // Two sides meeting at a corner: the triangle between them.
      const shared = [o.a, o.b].find((x) => x === a || x === b);
      if (shared === undefined || !isOutline(o.a, o.b)) return refuse(mesh, 'End on a point');
      const far = o.a === shared ? o.b : o.a;
      const ring = [b, a, far];
      return fitsOutside(mesh, ring.map((i) => mesh.verts[i]), ring) ? add(ring, like) : refuse(mesh, 'There is no room for a triangle here');
    }
    const X = anchorPos(mesh, o);
    const idx = o.kind === 'vertex' ? [b, a, o.v] : [b, a];
    if (o.kind === 'vertex' && (o.v === a || o.v === b)) return refuse(mesh, 'These points are already joined');
    if (!fitsOutside(mesh, [mesh.verts[b], mesh.verts[a], X], idx)) return refuse(mesh, 'There is no room for a triangle here');
    return o.kind === 'vertex' ? add([b, a, o.v], like) : add([b, a, mesh.verts.length], like, [X]);
  }
  if (from.kind === 'free' && to.kind === 'free') return refuse(mesh, 'Start or end on a side');
  if (from.kind === 'free' || to.kind === 'free') return refuse(mesh, 'End on a side: a new point needs a side to join');
  return fill(mesh, (from as { v: number }).v, (to as { v: number }).v, faceOn);
}

/** The gap between the line u–w and the outline: the way round that stays outside the mesh (at most FILL_MAX corners). */
function fill(mesh: Mesh, u: number, w: number, faceOn: (a: number, b: number) => Face | undefined): ConnectResult {
  // Outline neighbours, either way round (faces need not all run the same way).
  const nb = new Map<number, number[]>();
  for (const [a, b] of boundary(mesh)) { nb.set(a, [...(nb.get(a) ?? []), b]); nb.set(b, [...(nb.get(b) ?? []), a]); }
  const walk = (first: number): number[] | null => {
    const out = [u, first];
    for (let prev = u, cur = first; cur !== w;) {
      const nx = (nb.get(cur) ?? []).filter((x) => x !== prev);
      // A corner where the outline touches itself: which way it goes is a guess, so stop.
      if (nx.length !== 1 || out.length > mesh.verts.length) return null;
      prev = cur; cur = nx[0];
      out.push(cur);
    }
    return out;
  };
  const ways = (nb.get(u) ?? []).map(walk).filter((c): c is number[] => !!c).sort((x, y) => x.length - y.length);
  if (!ways.length) return refuse(mesh, 'These points are not on one outline');
  // The way round that leaves the face outside the mesh (the other one would cover it).
  const c = ways.find((c) => fitsOutside(mesh, c.map((i) => mesh.verts[i]), c));
  if (!c) return refuse(mesh, 'There is no gap here to fill');
  if (c.length > FILL_MAX) return refuse(mesh, 'Too far round: draw it in steps');
  const m = clone(mesh);
  const like = faceOn(c[0], c[1]) ?? faceOn(c[1], c[0]);
  m.faces.push({ v: [...c].reverse(), fill: like?.fill ?? '#888888', ...(like?.auto ? { auto: true } : {}) });
  return { mesh: m, how: c.length === 3 ? 'triangle' : 'fill', faces: [m.faces.length - 1] };
}

export function removeFace(mesh: Mesh, fi: number): Mesh {
  const m = clone(mesh);
  m.faces.splice(fi, 1);
  return prune(m);
}

/**
 * Removes a vertex. Inside the mesh, the hole it leaves is filled again (the first face round it
 * gives its colour) and only those new faces are tidied; on the outline, its faces just go.
 */
export function removeVertex(mesh: Mesh, v: number): Mesh {
  const around = mesh.faces.map((f, i) => ({ f, i })).filter(({ f }) => f.v.includes(v));
  const m = clone(mesh);
  m.faces = m.faces.filter((f) => !f.v.includes(v));
  // The ring round v: each face gives the edge opposite v (in its direction); chain them.
  const next = new Map<number, number>();
  for (const { f } of around) {
    const k = f.v.indexOf(v);
    const rest = [...f.v.slice(k + 1), ...f.v.slice(0, k)];
    for (let i = 0; i < rest.length - 1; i++) next.set(rest[i], rest[i + 1]);
  }
  const start = around.length ? around[0].f.v[(around[0].f.v.indexOf(v) + 1) % around[0].f.v.length] : -1;
  const ring: number[] = [];
  let cur = start;
  while (cur !== undefined && cur >= 0 && !ring.includes(cur) && ring.length <= next.size) { ring.push(cur); cur = next.get(cur)!; }
  const closed = ring.length === next.size && cur === start && ring.length >= 3;
  const kept = m.faces.length;
  if (closed) {
    const first = around[0].f;
    const ids = around.map(({ f }) => f.id).filter(Boolean) as string[];
    // The new faces carry on the old faces' layers (as many as there are).
    triangulate(ring.map((i) => m.verts[i])).forEach((t, k) => m.faces.push({ v: t.map((i) => ring[i]), fill: first.fill, ...(first.auto ? { auto: true } : {}), ...(ids[k] ? { id: ids[k] } : {}) }));
  }
  // prune keeps faces in order: the refilled ones are still last.
  const out = prune(m);
  return closed ? delaunay(out, range(kept, out.faces.length)) : out;
}

/**
 * Neighbouring faces of the same colour become one polygon (fewer paths, no hairline between
 * them). Two faces merge when they share one unbroken chain of edges and the result is a simple
 * outline; corners inside the chain go (only when no other face uses them, so nothing cracks).
 * The merged face keeps the first one's layer.
 */
export function mergeFlat(mesh: Mesh): Mesh {
  let m = clone(mesh);
  const ccw = (f: Face): number[] => (area2(f.v.map((i) => m.verts[i])) >= 0 ? [...f.v] : [...f.v].reverse());
  /** Where the shared corners run, one after another, in a face: [start, length], or null when broken. */
  const run = (v: number[], S: Set<number>): [number, number] | null => {
    const n = v.length, k = v.filter((x) => S.has(x)).length;
    for (let s0 = 0; s0 < n; s0++) {
      if (!S.has(v[s0]) || S.has(v[(s0 + n - 1) % n])) continue;
      for (let j = 0; j < k; j++) if (!S.has(v[(s0 + j) % n])) return null;
      return [s0, k];
    }
    return null;
  };
  for (let guard = 0; guard < 10000; guard++) {
    let merged = false;
    for (const e of edges(m).values()) {
      if (e.faces.length !== 2) continue;
      const [i, j] = e.faces;
      const f = m.faces[i], g = m.faces[j];
      if (f.fill.toLowerCase() !== g.fill.toLowerCase()) continue;
      const S = new Set(f.v.filter((v) => g.v.includes(v)));
      const a1 = ccw(f), b1 = ccw(g);
      const ra = run(a1, S), rb = run(b1, S);
      if (!ra || !rb) continue;
      const x = a1[ra[0]], y = a1[(ra[0] + ra[1] - 1) % a1.length];
      // In the other face the chain runs back, y → x.
      if (b1[rb[0]] !== y || b1[(rb[0] + rb[1] - 1) % b1.length] !== x) continue;
      // Corners inside the chain disappear: only if nothing else uses them.
      const inner = Array.from({ length: ra[1] - 2 }, (_, n) => a1[(ra[0] + 1 + n) % a1.length]);
      if (inner.some((v) => m.faces.some((h, n) => n !== i && n !== j && h.v.includes(v)))) continue;
      const out: number[] = [];
      // a from y round to x, then b's own corners from after x to before y.
      for (let n = 0; n <= a1.length - ra[1] + 1; n++) out.push(a1[(ra[0] + ra[1] - 1 + n) % a1.length]);
      for (let n = 1; n < b1.length - rb[1] + 1; n++) out.push(b1[(rb[0] + rb[1] - 1 + n) % b1.length]);
      if (out.length < 3 || new Set(out).size !== out.length) continue;
      const face: Face = { v: out, ...(f.id ? { id: f.id } : g.id ? { id: g.id } : {}), fill: f.fill, ...(f.auto && g.auto ? { auto: true } : {}) };
      m = prune({ verts: m.verts, faces: m.faces.filter((_, n) => n !== i && n !== j).concat(face) });
      merged = true;
      break;
    }
    if (!merged) break;
  }
  return m;
}
