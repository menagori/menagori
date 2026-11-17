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

/** A new mesh filling an outline with triangles (tidied into Delaunay triangles unless `keep`). */
export function meshFromOutline(pts: MVec[], fill: string, keep = false): Mesh {
  const m: Mesh = { verts: pts.map((p) => ({ ...p })), faces: triangulate(pts).map((t) => ({ v: [...t], fill, auto: true })) };
  return keep ? m : delaunay(m);
}

/** Adds faces to a mesh: an outline drawn next to it, its corners joined to the mesh's where they meet. */
export function addOutline(mesh: Mesh, pts: MVec[], fill: string, tol: number, keep = false): Mesh {
  const m = clone(mesh);
  const map = pts.map((p) => { const i = nearestVertex(m, p, tol); if (i >= 0) return i; m.verts.push({ ...p }); return m.verts.length - 1; });
  for (const t of triangulate(pts)) m.faces.push({ v: t.map((i) => map[i]), fill, auto: true });
  return keep ? m : delaunay(m);
}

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

const segCross = (p1: MVec, p2: MVec, q1: MVec, q2: MVec) => {
  const d1 = cross(q1, q2, p1), d2 = cross(q1, q2, p2), d3 = cross(p1, p2, q1), d4 = cross(p1, p2, q2);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
};

/** A triangle from a boundary edge out to p, when p is outside that edge and the triangle overlaps nothing. */
function growFrom(m: Mesh, p: MVec, reach: number): number {
  const fi = (a: number, b: number) => m.faces.findIndex((f) => f.v.some((x, k) => x === a && f.v[(k + 1) % f.v.length] === b));
  let best: { a: number; b: number; d: number } | null = null;
  for (const [a, b] of boundary(m)) {
    const A = m.verts[a], B = m.verts[b];
    const f = m.faces[fi(a, b)];
    const inner = area2(facePts(m, f)) > 0 ? 1 : -1;
    // p must be on the other side of the edge than the face.
    if (Math.sign(cross(A, B, p)) !== -inner || Math.abs(cross(A, B, p)) < 1e-6) continue;
    const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
    const d = Math.sqrt(dist2(mid, p));
    if (d > reach || (best && d >= best.d)) continue;
    // Its new sides must cross no edge, and it must hold no vertex.
    const es = [...edges(m).values()];
    const clash = es.some((e) => [[a, -1], [b, -1]].some(([s]) => e.a !== s && e.b !== s && segCross(m.verts[s], p, m.verts[e.a], m.verts[e.b])))
      || m.verts.some((v, i) => i !== a && i !== b && pointInPolygon(v, [A, B, p]));
    if (!clash) best = { a, b, d };
  }
  if (!best) return -1;
  const f = m.faces[fi(best.a, best.b)];
  m.verts.push({ x: p.x, y: p.y });
  const n = m.verts.length - 1;
  m.faces.push({ v: [best.b, best.a, n], fill: f.fill, ...(f.auto ? { auto: true } : {}) });
  return n;
}

export type AddResult = { mesh: Mesh; vertex: number; how: 'split-face' | 'split-edge' | 'grow' | 'existing' | 'none' };

/**
 * A new point at p: on a point → nothing; on an edge (within tol) → the edge splits; inside a
 * face → the face splits; just outside → a triangle grows from the nearest outline edge
 * (within `reach`). Then the triangles round it are tidied (Delaunay) unless `keep`.
 */
export function addPoint(mesh: Mesh, p: MVec, tol: number, reach: number, keep = false): AddResult {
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
    if (fi >= 0) { v = splitFace(m, fi, p); how = 'split-face'; } else { v = growFrom(m, p, reach); how = 'grow'; }
  }
  if (v < 0) return { mesh, vertex: -1, how: 'none' };
  return { mesh: keep ? m : delaunay(m), vertex: v, how };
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

/** Flips edges until every pair of neighbouring triangles is Delaunay (no thin slivers where avoidable). */
export function delaunay(mesh: Mesh): Mesh {
  let m = mesh;
  for (let pass = 0; pass < 50; pass++) {
    let flipped = false;
    for (const e of edges(m).values()) {
      if (e.faces.length !== 2) continue;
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

export function removeFace(mesh: Mesh, fi: number): Mesh {
  const m = clone(mesh);
  m.faces.splice(fi, 1);
  return prune(m);
}

/**
 * Removes a vertex. Inside the mesh, the hole it leaves is filled again (the first face round it
 * gives its colour); on the outline, its faces just go.
 */
export function removeVertex(mesh: Mesh, v: number, keep = false): Mesh {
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
  if (closed) {
    const first = around[0].f;
    const ids = around.map(({ f }) => f.id).filter(Boolean) as string[];
    // The new faces carry on the old faces' layers (as many as there are).
    triangulate(ring.map((i) => m.verts[i])).forEach((t, k) => m.faces.push({ v: t.map((i) => ring[i]), fill: first.fill, ...(first.auto ? { auto: true } : {}), ...(ids[k] ? { id: ids[k] } : {}) }));
  }
  const out = prune(m);
  return closed && !keep ? delaunay(out) : out;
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
