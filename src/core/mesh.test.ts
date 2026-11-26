import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addOutline, addPoint, area2, boundary, delaunay, edges, faceAt, flip, meshFromOutline, meshFromPolygons, moveVertex, nearestEdge, nearestVertex, removeFace, removeVertex, triangulate } from './mesh';
import type { Mesh, MVec } from './mesh';

const sq: MVec[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const areaOf = (m: Mesh) => m.faces.reduce((s, f) => s + Math.abs(area2(f.v.map((i) => m.verts[i]))) / 2, 0);
/** Every face a proper triangle, no vertex used by nothing, edges shared by at most two faces. */
const sound = (m: Mesh) => {
  for (const f of m.faces) assert.ok(f.v.length >= 3 && new Set(f.v).size === f.v.length && f.v.every((i) => i >= 0 && i < m.verts.length));
  for (const e of edges(m).values()) assert.ok(e.faces.length <= 2, 'an edge between at most two faces');
  assert.equal(new Set(m.faces.flatMap((f) => f.v)).size, m.verts.length, 'no loose vertices');
};

test('ear clipping fills simple polygons, either way round, with dents', () => {
  assert.equal(triangulate(sq).length, 2);
  assert.equal(triangulate([...sq].reverse()).length, 2);
  const L: MVec[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 40, y: 40 }, { x: 40, y: 100 }, { x: 0, y: 100 }];
  const t = triangulate(L);
  assert.equal(t.length, 4);
  assert.equal(t.reduce((s, x) => s + Math.abs(area2(x.map((i) => L[i]))) / 2, 0), 100 * 40 + 40 * 60);
});

test('reading a mesh from triangles: corners on the same spot are one vertex', () => {
  const m = meshFromPolygons([
    { pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10, z: 5 }], id: 'a', fill: '#f00' },
    { pts: [{ x: 10.2, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], id: 'b', fill: '#0f0' },
  ]);
  assert.equal(m.verts.length, 4);
  assert.equal(m.verts[2].z, 5);
  assert.equal(boundary(m).length, 4);
});

test('adding points: inside a triangle, on an edge, outside next to the outline', () => {
  let m = meshFromOutline(sq, '#888');
  m.faces[0].id = 'keep';
  const inFace = addPoint(m, { x: 70, y: 20 }, 2);
  assert.equal(inFace.how, 'split-face');
  sound(inFace.mesh);
  assert.equal(areaOf(inFace.mesh), 10000);
  assert.ok(inFace.mesh.faces.some((f) => f.id === 'keep'), 'a face keeps its layer');
  m = inFace.mesh;
  const onEdge = addPoint(m, { x: 50, y: 0.5 }, 2);
  assert.equal(onEdge.how, 'split-edge');
  assert.equal(onEdge.mesh.verts[onEdge.vertex].y, 0, 'snapped onto the edge');
  sound(onEdge.mesh);
  assert.equal(areaOf(onEdge.mesh), 10000);
  // Outside: nothing is guessed (no triangle grows from a nearby edge).
  assert.equal(addPoint(onEdge.mesh, { x: 130, y: 50 }, 2).how, 'none', 'outside');
  assert.equal(addPoint(onEdge.mesh, { x: 100.5, y: 100 }, 2).how, 'existing');
});

/** Each face as its corners (sorted), by layer id: to see which faces an edit changed. */
const shapes = (m: Mesh) => new Map(m.faces.filter((f) => f.id).map((f) => [f.id!, f.v.map((i) => `${m.verts[i].x},${m.verts[i].y}`).sort().join(' ')]));
/** A long thin pair (not Delaunay: tidying would flip it) next to a square of two triangles. */
const untidy = (): Mesh => ({
  verts: [{ x: 0, y: 0 }, { x: 100, y: -10 }, { x: 200, y: 0 }, { x: 100, y: 10 }, { x: 300, y: 0 }, { x: 300, y: 100 }, { x: 200, y: 100 }],
  faces: [
    { v: [0, 1, 2], fill: '#000', id: 'k1' }, { v: [0, 2, 3], fill: '#000', id: 'k2' },
    { v: [2, 4, 5], fill: '#000', id: 's1' }, { v: [2, 5, 6], fill: '#000', id: 's2' },
  ],
});

test('adding, moving and removing points change nothing away from the point', () => {
  const m = untidy();
  const before = shapes(m);
  const added = addPoint(m, { x: 270, y: 30 }, 1);
  assert.equal(added.how, 'split-face');
  const after = shapes(added.mesh);
  for (const id of ['k1', 'k2', 's2']) assert.equal(after.get(id), before.get(id), `${id} stays`);
  const moved = moveVertex(added.mesh, added.vertex, { x: 260, y: 40 });
  for (const id of ['k1', 'k2', 's2']) assert.equal(shapes(moved).get(id), before.get(id), `${id} stays after a move`);
  // Removing the new point fills its hole again; the thin pair is still not flipped.
  const removed = removeVertex(moved, nearestVertex(moved, { x: 260, y: 40 }, 0.1));
  sound(removed);
  for (const id of ['k1', 'k2', 's2']) assert.equal(shapes(removed).get(id), before.get(id), `${id} stays after removing`);
});

test('tidying asks for it: the whole mesh, or only some faces', () => {
  const m = untidy();
  const all = delaunay(m);
  assert.notEqual(shapes(all).get('k1'), shapes(m).get('k1'), 'the thin pair flips');
  const some = delaunay(m, new Set([2, 3]));
  assert.deepEqual(shapes(some), shapes(m), 'only the square may flip, and it is already tidy');
  const pair = delaunay(m, new Set([0, 1]));
  assert.notEqual(shapes(pair).get('k1'), shapes(m).get('k1'), 'the picked pair flips');
});

test('an outline next to a mesh tidies only its own triangles', () => {
  const m = untidy();
  const more = addOutline(m, [{ x: 0, y: 0 }, { x: 100, y: 10 }, { x: 200, y: 0 }, { x: 100, y: 60 }], '#555', 0.5);
  sound(more);
  for (const id of ['k1', 'k2', 's1', 's2']) assert.equal(shapes(more).get(id), shapes(m).get(id), `${id} stays`);
});

test('flip and Delaunay tidy-up', () => {
  // A long thin pair: the diagonal across the short way is the better one.
  const kite: MVec[] = [{ x: 0, y: 0 }, { x: 100, y: -10 }, { x: 200, y: 0 }, { x: 100, y: 10 }];
  const bad: Mesh = { verts: kite, faces: [{ v: [0, 1, 2], fill: '#000' }, { v: [0, 2, 3], fill: '#000' }] };
  const good = delaunay(bad);
  const e = [...edges(good).values()].find((x) => x.faces.length === 2)!;
  assert.deepEqual([e.a, e.b], [1, 3], 'the short diagonal');
  assert.ok(flip(good, 1, 3), 'flips back');
  // Not convex: no flip.
  const dart: Mesh = { verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 100 }], faces: [{ v: [0, 1, 2], fill: '' }, { v: [0, 2, 3], fill: '' }] };
  assert.equal(flip(dart, 0, 2), null);
});

test('removing: a triangle, an inner point (hole filled), a point on the outline', () => {
  const m = addPoint(meshFromOutline(sq, '#888'), { x: 50, y: 50 }, 2).mesh;
  assert.equal(m.faces.length, 4);
  const c = m.verts.findIndex((v) => v.x === 50 && v.y === 50);
  const filled = removeVertex(m, c);
  sound(filled);
  assert.equal(filled.faces.length, 2);
  assert.equal(areaOf(filled), 10000);
  const edge = removeVertex(m, 0);
  sound(edge);
  assert.ok(areaOf(edge) < 10000);
  const one = removeFace(m, faceAt(m, { x: 50, y: 10 }));
  sound(one);
  assert.equal(one.faces.length, 3);
});

test('an outline drawn next to a mesh joins its corners', () => {
  const m = meshFromOutline(sq, '#888');
  const more = addOutline(m, [{ x: 100, y: 0 }, { x: 200, y: 0 }, { x: 100.4, y: 100 }], '#555', 2);
  assert.equal(more.verts.length, 5, 'two corners shared');
  sound(more);
  assert.ok(nearestEdge(more, { x: 100, y: 50 }, 1)!.faces.length === 2, 'the shared side is inside now');
});

test('merging flat areas: same-colour neighbours become one polygon, others stay', async () => {
  const { mergeFlat } = await import('./mesh');
  // A strip of four triangles: three red, one blue at the end.
  const m: Mesh = {
    verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }, { x: 200, y: 100 }],
    faces: [
      { v: [0, 1, 4], fill: '#F00', id: 'a', auto: true }, { v: [0, 4, 3], fill: '#f00', id: 'b', auto: true },
      { v: [1, 2, 5], fill: '#f00', id: 'c' }, { v: [1, 5, 4], fill: '#00f', id: 'd' },
    ],
  };
  const r = mergeFlat(m);
  sound(r);
  assert.equal(r.faces.length, 3, 'the left square is one quad; the red and blue on the right stay apart');
  const quad = r.faces.find((f) => f.v.length === 4)!;
  assert.equal(Math.abs(area2(quad.v.map((i) => r.verts[i]))) / 2, 10000);
  assert.ok(quad.id === 'a' || quad.id === 'b');
  assert.equal(areaOf(r), areaOf(m));
  // A fan of one colour round a point: merges into one polygon.
  const fan = addPoint(meshFromOutline(sq, '#777'), { x: 50, y: 50 }, 1).mesh;
  const one = mergeFlat(fan);
  sound(one);
  assert.equal(one.faces.length, 1);
  assert.equal(areaOf(one), 10000);
});

// ---------- lines (Connect mode) ----------

/** A square of two triangles: a = 0,1,2 and b = 0,2,3. */
const square = (): Mesh => ({
  verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
  faces: [{ v: [0, 1, 2], fill: '#a00', id: 'a', auto: true }, { v: [0, 2, 3], fill: '#0a0', id: 'b' }],
});

test('a line from a free spot to an outline side makes one triangle; nothing else changes', async () => {
  const { anchorAt, connect } = await import('./mesh');
  const m = square();
  const side = anchorAt(m, { x: 100, y: 50 }, 2);
  assert.equal(side.kind, 'edge');
  const r = connect(m, { kind: 'free', p: { x: 150, y: 50 } }, side);
  assert.equal(r.how, 'triangle');
  sound(r.mesh);
  assert.equal(r.mesh.faces.length, 3);
  assert.equal(areaOf(r.mesh), 10000 + 2500);
  assert.deepEqual(shapes(r.mesh), shapes(m), 'the old faces are as they were');
  assert.equal(r.mesh.faces[r.faces[0]].fill, '#a00', 'it takes the colour of the face on that side');
  // The other way round: drag a side out.
  const back = connect(m, side, { kind: 'free', p: { x: 150, y: 50 } });
  assert.equal(back.how, 'triangle');
  // On the inner side of the outline: refused.
  assert.equal(connect(m, { kind: 'free', p: { x: 60, y: 50 } }, side).how, 'none');
});

test('a line from a corner to an outline side outside: the triangle between them', async () => {
  const { connect } = await import('./mesh');
  // Two triangles with a dent at (40, 40); from corner 1 across the dent to the side 2–3.
  const dent: Mesh = {
    verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 100 }],
    faces: [{ v: [0, 1, 2], fill: '#00f', id: 'x' }, { v: [0, 2, 3], fill: '#00f', id: 'y' }],
  };
  const r = connect(dent, { kind: 'vertex', v: 1 }, { kind: 'edge', a: 2, b: 3, t: 0.5 });
  assert.equal(r.how, 'triangle');
  sound(r.mesh);
  assert.ok(Math.abs(areaOf(r.mesh) - 5000) < 1e-6);
  // Through the square instead: that is a knife, not a triangle.
  assert.equal(connect(square(), { kind: 'vertex', v: 3 }, { kind: 'edge', a: 1, b: 2, t: 0.5 }).how, 'knife');
});

test('a knife from a corner to the far side cuts only the faces it runs through', async () => {
  const { connect } = await import('./mesh');
  const m = square();
  const r = connect(m, { kind: 'vertex', v: 1 }, { kind: 'edge', a: 2, b: 3, t: 0.5 });
  assert.equal(r.how, 'knife');
  sound(r.mesh);
  assert.equal(r.mesh.faces.length, 4);
  assert.equal(r.mesh.verts.length, 6, 'one point where it crosses the diagonal, one where it ends');
  assert.ok(Math.abs(areaOf(r.mesh) - 10000) < 1e-6);
  assert.ok(r.mesh.faces.some((f) => f.id === 'a') && r.mesh.faces.some((f) => f.id === 'b'), 'each face keeps its layer on one half');
  assert.equal(r.faces.length, 4);
});

test('a knife across three triangles: a point at each crossing, the fourth triangle untouched', async () => {
  const { connect } = await import('./mesh');
  const fan: Mesh = {
    verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 50, y: 50 }],
    faces: [{ v: [0, 1, 4], fill: '#000', id: 'bottom' }, { v: [1, 2, 4], fill: '#000', id: 'right' }, { v: [2, 3, 4], fill: '#000', id: 'top' }, { v: [3, 0, 4], fill: '#000', id: 'left' }],
  };
  const r = connect(fan, { kind: 'edge', a: 0, b: 3, t: 0.25 }, { kind: 'edge', a: 1, b: 2, t: 0.25 });
  assert.equal(r.how, 'knife');
  sound(r.mesh);
  assert.equal(r.mesh.verts.length, 9);
  assert.equal(r.mesh.faces.length, 7);
  assert.ok(Math.abs(areaOf(r.mesh) - 10000) < 1e-6);
  assert.equal(shapes(r.mesh).get('top'), shapes(fan).get('top'));
  assert.equal(r.faces.length, 6);
});

test('a line between two corners of a quad splits it in two', async () => {
  const { connect } = await import('./mesh');
  const quad: Mesh = { verts: square().verts, faces: [{ v: [0, 1, 2, 3], fill: '#000', id: 'q' }] };
  const r = connect(quad, { kind: 'vertex', v: 0 }, { kind: 'vertex', v: 2 });
  assert.equal(r.how, 'knife');
  sound(r.mesh);
  assert.deepEqual(r.mesh.faces.map((f) => f.v.length), [3, 3]);
  assert.equal(r.mesh.verts.length, 4);
});

test('a line between two outline points fills the gap; too far round is refused', async () => {
  const { connect, meshFromOutline } = await import('./mesh');
  // Two triangles with a dent at (40, 40) between corners 1 and 3.
  const dent: Mesh = {
    verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 100 }],
    faces: [{ v: [0, 1, 2], fill: '#00f', id: 'x' }, { v: [0, 2, 3], fill: '#00f', id: 'y' }],
  };
  const r = connect(dent, { kind: 'vertex', v: 1 }, { kind: 'vertex', v: 3 });
  assert.equal(r.how, 'triangle');
  sound(r.mesh);
  assert.ok(Math.abs(areaOf(r.mesh) - 5000) < 1e-6, 'the dent is filled: half of the 100 square');
  assert.deepEqual(shapes(r.mesh).get('x'), shapes(dent).get('x'));
  // A U: its two tips are 14 corners apart along the inside, more the other way round.
  const inner = [{ x: 80, y: 100 }, { x: 80, y: 80 }, { x: 79, y: 60 }, { x: 80, y: 40 }, { x: 79, y: 21 }, { x: 60, y: 20 }, { x: 40, y: 21 }, { x: 21, y: 20 }, { x: 20, y: 40 }, { x: 21, y: 60 }, { x: 20, y: 80 }, { x: 20, y: 100 }];
  const u = meshFromOutline([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, ...inner, { x: 0, y: 100 }], '#000');
  const tip = (p: MVec) => nearestVertex(u, p, 0.1);
  const far = connect(u, { kind: 'vertex', v: tip({ x: 80, y: 100 }) }, { kind: 'vertex', v: tip({ x: 20, y: 100 }) });
  assert.equal(far.how, 'none');
  assert.match(far.reason!, /Too far round/);
  // A U with a plain square gap: one quad fills it.
  const small = meshFromOutline([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 80, y: 100 }, { x: 80, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 100 }, { x: 0, y: 100 }], '#000');
  const q = connect(small, { kind: 'vertex', v: nearestVertex(small, { x: 80, y: 100 }, 0.1) }, { kind: 'vertex', v: nearestVertex(small, { x: 20, y: 100 }, 0.1) });
  assert.equal(q.how, 'fill');
  sound(q.mesh);
  assert.equal(q.mesh.faces[q.faces[0]].v.length, 4);
  assert.ok(Math.abs(areaOf(q.mesh) - 10000) < 1e-6);
});

test('lines that cannot connect are refused with a reason, the mesh unchanged', async () => {
  const { connect } = await import('./mesh');
  const m = square();
  const cases: [Parameters<typeof connect>[1], Parameters<typeof connect>[2], RegExp][] = [
    [{ kind: 'vertex', v: 0 }, { kind: 'vertex', v: 1 }, /already joined/],
    [{ kind: 'vertex', v: 0 }, { kind: 'free', p: { x: 150, y: 50 } }, /crosses the outline/],
    [{ kind: 'vertex', v: 1 }, { kind: 'free', p: { x: 150, y: -50 } }, /End on a side/],
    [{ kind: 'vertex', v: 0 }, { kind: 'free', p: { x: 50, y: 20 } }, /End on a point or a side/],
  ];
  for (const [a, b, why] of cases) {
    const r = connect(m, a, b);
    assert.equal(r.how, 'none');
    assert.match(r.reason!, why);
    assert.equal(r.mesh, m);
  }
});

test('moving a side moves both its ends; faces away from it stay', async () => {
  const { moveEdge } = await import('./mesh');
  const m = untidy();
  const r = moveEdge(m, 4, 5, { x: 20, y: 0 });
  assert.deepEqual([r.verts[4].x, r.verts[5].x], [320, 320]);
  assert.equal(shapes(r).get('k1'), shapes(m).get('k1'));
});

// ---------- outlines as one shape ----------

/** An L of 6 corners. */
const ell: MVec[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 60 }, { x: 100, y: 60 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

test('an outline becomes one shape, as drawn', async () => {
  const m = meshFromOutline(ell, '#123');
  assert.equal(m.faces.length, 1);
  assert.equal(m.faces[0].v.length, 6);
  // Next to a mesh: one more face, its corners joined where they meet.
  const more = addOutline(square(), [{ x: 100, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 100.3, y: 100 }], '#555', 1);
  assert.equal(more.faces.length, 3);
  assert.equal(more.verts.length, 6);
  sound(more);
});

test('Fill with triangles: polygons become triangles; drawn sides and other faces stay', async () => {
  const { fillWithTriangles } = await import('./mesh');
  const m = meshFromOutline(ell, '#123');
  m.faces[0].id = 'L';
  const t = fillWithTriangles(m);
  sound(t);
  assert.equal(t.faces.length, 4);
  assert.ok(t.faces.every((f) => f.v.length === 3));
  assert.equal(areaOf(t), areaOf(m));
  assert.equal(t.faces.filter((f) => f.id === 'L').length, 1, 'one triangle keeps the layer');
  // Two quads side by side: tidying stays inside each, so the shared side is kept.
  const two: Mesh = {
    verts: [{ x: 0, y: 0 }, { x: 100, y: -5 }, { x: 100, y: 105 }, { x: 0, y: 100 }, { x: 200, y: 0 }, { x: 200, y: 100 }],
    faces: [{ v: [0, 1, 2, 3], fill: '#000', id: 'p' }, { v: [1, 4, 5, 2], fill: '#000', id: 'q' }],
  };
  const both = fillWithTriangles(two);
  sound(both);
  assert.ok(nearestEdge(both, { x: 100, y: 50 }, 0.1), 'the side between them is still there');
  // Only some faces.
  const one = fillWithTriangles(two, new Set([1]));
  assert.deepEqual(one.faces.map((f) => f.v.length).sort(), [3, 3, 4]);
});

test('a click inside a concave shape splits it only where a fan reaches every corner', () => {
  const m = meshFromOutline(ell, '#123');
  // In the foot of the L, the top of the column can't be seen: cut it first.
  assert.equal(addPoint(m, { x: 90, y: 80 }, 1).how, 'blocked');
  // In the corner where column and foot meet, every corner can be seen.
  const r = addPoint(m, { x: 20, y: 80 }, 1);
  assert.equal(r.how, 'split-face');
  sound(r.mesh);
  assert.equal(r.mesh.faces.length, 6);
  assert.equal(areaOf(r.mesh), areaOf(m));
});
