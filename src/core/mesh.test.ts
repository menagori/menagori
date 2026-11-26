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
