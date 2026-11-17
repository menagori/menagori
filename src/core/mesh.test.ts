import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addOutline, addPoint, area2, boundary, delaunay, edges, faceAt, flip, meshFromOutline, meshFromPolygons, nearestEdge, removeFace, removeVertex, triangulate } from './mesh';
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
  const inFace = addPoint(m, { x: 70, y: 20 }, 2, 50);
  assert.equal(inFace.how, 'split-face');
  sound(inFace.mesh);
  assert.equal(areaOf(inFace.mesh), 10000);
  assert.ok(inFace.mesh.faces.some((f) => f.id === 'keep'), 'a face keeps its layer');
  m = inFace.mesh;
  const onEdge = addPoint(m, { x: 50, y: 0.5 }, 2, 50);
  assert.equal(onEdge.how, 'split-edge');
  assert.equal(onEdge.mesh.verts[onEdge.vertex].y, 0, 'snapped onto the edge');
  sound(onEdge.mesh);
  assert.equal(areaOf(onEdge.mesh), 10000);
  const grow = addPoint(onEdge.mesh, { x: 130, y: 50 }, 2, 80);
  assert.equal(grow.how, 'grow');
  sound(grow.mesh);
  assert.ok(Math.abs(areaOf(grow.mesh) - (10000 + 100 * 30 / 2)) < 1e-6);
  assert.equal(addPoint(grow.mesh, { x: 400, y: 400 }, 2, 80).how, 'none', 'too far');
  assert.equal(addPoint(grow.mesh, { x: 100.5, y: 100 }, 2, 80).how, 'existing');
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
  const m = addPoint(meshFromOutline(sq, '#888'), { x: 50, y: 50 }, 2, 50).mesh;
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
  const fan = addPoint(meshFromOutline(sq, '#777'), { x: 50, y: 50 }, 1, 10, true).mesh;
  const one = mergeFlat(fan);
  sound(one);
  assert.equal(one.faces.length, 1);
  assert.equal(areaOf(one), 10000);
});
