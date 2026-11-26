import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insideMatrix, newMeshGroup, readMesh, writeMesh } from './meshGroup';
import { addPoint, fillWithTriangles, meshFromOutline, moveVertex } from './mesh';
import { pathNode } from './shapes';
import { shapeAt, upsertKey } from './keyframes';

const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

test('a mesh written into a group reads back the same; faces keep their layers', () => {
  const g = newMeshGroup('Mesh');
  const deco = pathNode('curvy', [{ x: 0, y: 0, out: { x: 5, y: 5 } }, { x: 9, y: 0 }], false, {});
  g.children!.push(deco);
  const m = fillWithTriangles(meshFromOutline(sq, '#3a7'));
  writeMesh(g, m, 0);
  assert.equal(g.children!.length, 3, 'two faces next to the other layer');
  const back = readMesh(g, 0);
  assert.equal(back.faces.length, 2);
  assert.equal(back.verts.length, 4);
  assert.ok(back.faces.every((f) => f.id && f.auto && f.fill === '#3a7'));
  const ids = back.faces.map((f) => f.id);
  const more = addPoint(back, { x: 30, y: 60 }, 1).mesh;
  writeMesh(g, more, 0);
  assert.ok(ids.every((id) => g.children!.some((c) => c.id === id)), 'old faces still there');
  assert.equal(readMesh(g, 0).faces.length, 4);
  assert.ok(g.children!.includes(deco));
});

test('moved or turned layers and groups: the mesh is in the group’s inside coordinates', () => {
  const g = newMeshGroup('Mesh');
  writeMesh(g, fillWithTriangles(meshFromOutline(sq, '#000')), 0);
  // A face moved by hand (its own x): its corners are read where they are drawn.
  g.children![0].base.x = 10;
  const m = readMesh(g, 0);
  assert.equal(m.verts.length, 6, 'one face now sits apart: none of its corners joined');
  // Writing back puts the points where the mesh says, through the face's own move.
  const v = m.faces[0].v[0];
  writeMesh(g, moveVertex(m, v, { x: 50, y: 50 }), 0);
  assert.ok(readMesh(g, 0).verts.some((p) => p.x === 50 && p.y === 50));
  g.base.x = 200; g.base.rotation = 90;
  const M = insideMatrix([g], g.id, 0)!;
  const at = { x: M[0] * 0 + M[2] * 0 + M[4], y: M[1] * 0 + M[3] * 0 + M[5] };
  assert.ok(Number.isFinite(at.x) && Number.isFinite(at.y));
});

test('in an animated face, the edit goes into its outline key at that moment; hand colours stay', () => {
  const g = newMeshGroup('Mesh');
  writeMesh(g, fillWithTriangles(meshFromOutline(sq, '#000')), 0);
  const f = g.children![0];
  upsertKey(f, 'shape', 0, structuredClone(shapeAt(f, 0)!), 'linear');
  upsertKey(f, 'shape', 1, structuredClone(shapeAt(f, 0)!), 'linear');
  f.base.fill = '#f00'; // coloured by hand: the tool leaves it
  const m = readMesh(g, 1);
  assert.ok(!m.faces.find((x) => x.id === f.id)!.auto, 'coloured by hand');
  const v = m.faces.find((x) => x.id === f.id)!.v[0];
  const moved = moveVertex(m, v, { x: -20, y: -20 });
  moved.faces.forEach((x) => { x.fill = '#00f'; });
  writeMesh(g, moved, 1);
  assert.ok(shapeAt(f, 1)!.points.some((p) => p.x === -20), 'key at 1 changed');
  assert.ok(!shapeAt(f, 0)!.points.some((p) => p.x === -20), 'key at 0 not');
  assert.equal(f.base.fill, '#f00');
  assert.equal(g.children![1].base.fill, '#00f', 'the tool recolours its own faces');
});

test('making a part: its faces move into a subgroup turning at the joint; a cap when it shares an edge', async () => {
  const { makePart, moveJoinedPoints } = await import('./meshGroup');
  const { meshFromPolygons } = await import('./mesh');
  const g = newMeshGroup('Mesh');
  writeMesh(g, meshFromPolygons([
    { pts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], fill: '#a00' },
    { pts: [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], fill: '#a00' },
    { pts: [{ x: 100, y: 100 }, { x: 140, y: 160 }, { x: 110, y: 170 }], fill: '#0a0' },
    { pts: [{ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 60, y: 160 }], fill: '#00a' },
  ]), 0);
  const [, , leg, flap] = g.children!;
  const a = makePart(g, [leg.id], 0, 'Leg')!;
  assert.ok(a.plan.clean);
  assert.deepEqual(a.part.anchor, { x: 100, y: 100 });
  assert.deepEqual(a.part.children!.map((c) => c.id), [leg.id], 'the same layer, moved');
  assert.equal(readMesh(g, 0).faces.length, 3, 'the body mesh no longer has it');
  const b = makePart(g, [flap.id], 0, 'Flap')!;
  assert.ok(!b.plan.clean);
  const capIdx = g.children!.findIndex((c) => c.meshRole === 'cap');
  assert.equal(g.children![capIdx + 1].id, b.part.id, 'the cap right behind the part');
  assert.equal(readMesh(g, 0).faces.length, 2, 'the cap is not a face');
  // Dragging a corner moves the part's corner on the same spot too.
  const n = moveJoinedPoints([g], { x: 100, y: 100 }, { x: 105, y: 95 }, 0, new Set());
  assert.ok(n >= 4, `moved ${n}`);
  assert.ok(shapeAt(leg, 0)!.points.some((p) => p.x === 105 && p.y === 95));
});
