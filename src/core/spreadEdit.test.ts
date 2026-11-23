import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spreadEdit, spreadShape } from './spreadEdit';
import { emptyProject } from './sample';
import { pathNode } from './shapes';
import { insertPointAt } from './pathPoints';
import { withShapeAt, upsertKey } from './keyframes';
import { setPropValue } from './keyframes';
import type { Keyframe, PathPoint, Project, SceneNode, ShapeValue } from './types';

const key = (id: string, time: number, value: Keyframe['value']): Keyframe => ({ id, time, value, easing: 'linear' });
const P = (x: number, y: number, extra: Partial<PathPoint> = {}): PathPoint => ({ x, y, ...extra });

function project(n: SceneNode): Project {
  const p = emptyProject();
  p.mode = 'animated';
  p.nodes.push(n);
  return p;
}
const box = () => pathNode('Box', [P(0, 0), P(100, 0), P(100, 100), P(0, 100)], true, { fill: '#f00', stroke: 'none', strokeWidth: 0 });

test('whole animation: a number changed at the playhead changes every key by the same amount', () => {
  const n = box();
  n.tracks.x = [key('a', 0, 10), key('b', 1, 200), key('c', 2, 50)];
  n.tracks.opacity = [key('o1', 0, 0.2), key('o2', 2, 0.9)];
  const before = project(n);
  const after = structuredClone(before);
  const m = after.nodes[0];
  // Moved 30 to the right at t = 0.5 (no key there: the tool adds one) and made 0.3 more opaque.
  upsertKey(m, 'x', 0.5, 105 + 30, 'linear');
  upsertKey(m, 'opacity', 0.5, 0.375 + 0.3, 'linear');
  const r = spreadEdit(before, after, 0.5);
  assert.deepEqual(r.touched, [n.id]);
  assert.deepEqual(r.project.nodes[0].tracks.x!.map((k) => k.value), [40, 230, 80]);
  assert.deepEqual(r.project.nodes[0].tracks.x!.map((k) => k.id), ['a', 'b', 'c'], 'no key added');
  // Opacity is kept between 0 and 1.
  assert.deepEqual(r.project.nodes[0].tracks.opacity!.map((k) => Number((k.value as number).toFixed(3))), [0.5, 1]);
});

test('whole animation: a colour is set on every key', () => {
  const n = box();
  n.tracks.fill = [key('a', 0, '#ff0000'), key('b', 1, '#00ff00')];
  const before = project(n);
  const after = structuredClone(before);
  after.nodes[0].tracks.fill![1].value = '#0000ff';
  const r = spreadEdit(before, after, 1);
  assert.deepEqual(r.project.nodes[0].tracks.fill!.map((k) => k.value), ['#0000ff', '#0000ff']);
});

test('timeline edits are kept as they are (deleting, moving, adding a key without a change)', () => {
  const n = box();
  n.tracks.x = [key('a', 0, 10), key('b', 1, 200)];
  const before = project(n);
  // Deleted a key.
  const del = structuredClone(before);
  del.nodes[0].tracks.x = [key('a', 0, 10)];
  assert.deepEqual(spreadEdit(before, del, 1).project.nodes[0].tracks.x, del.nodes[0].tracks.x);
  // Added a key with the value there (the ◇ button): a key, not a change.
  const add = structuredClone(before);
  upsertKey(add.nodes[0], 'x', 0.5, 105, 'linear');
  const r = spreadEdit(before, add, 0.5);
  assert.equal(r.project.nodes[0].tracks.x!.length, 3);
  assert.deepEqual(r.touched, []);
  // Moved a key in time.
  const moved = structuredClone(before);
  moved.nodes[0].tracks.x![1].time = 1.5;
  assert.deepEqual(spreadEdit(before, moved, 1).project.nodes[0].tracks.x, moved.nodes[0].tracks.x);
  // Not animated: an ordinary edit, left alone.
  const plain = structuredClone(before);
  setPropValue(plain.nodes[0], 'rotation', 1, 30);
  assert.equal(spreadEdit(before, plain, 1).project.nodes[0].base.rotation, 30);
});

test('whole animation: a point moved at the playhead moves in every shape key', () => {
  const n = box();
  const k1: ShapeValue = { points: [P(0, 0), P(100, 0), P(100, 100), P(0, 100)], closed: true };
  const k2: ShapeValue = { points: [P(0, 0), P(150, 0, { out: P(160, 20) }), P(100, 150), P(0, 100)], closed: true };
  n.tracks.shape = [key('s1', 0, k1), key('s2', 1, k2)];
  const before = project(n);
  const after = structuredClone(before);
  withShapeAt(after.nodes[0], 1, (s) => { s.points[2] = { ...s.points[2], x: s.points[2].x + 10, y: s.points[2].y - 5 }; });
  const r = spreadEdit(before, after, 1);
  const keys = r.project.nodes[0].tracks.shape!;
  assert.equal(keys.length, 2);
  assert.deepEqual([(keys[0].value as ShapeValue).points[2].x, (keys[0].value as ShapeValue).points[2].y], [110, 95]);
  assert.deepEqual([(keys[1].value as ShapeValue).points[2].x, (keys[1].value as ShapeValue).points[2].y], [110, 145]);
  // Other points and handles are untouched.
  assert.deepEqual((keys[1].value as ShapeValue).points[1], k2.points[1]);
});

test('whole animation: a point added on a segment is added in every key, keeping each key\'s shape', () => {
  const k1: ShapeValue = { points: [P(0, 0), P(100, 0), P(100, 100), P(0, 100)], closed: true };
  const k2: ShapeValue = { points: [P(0, 0), P(200, 0), P(200, 100), P(0, 100)], closed: true };
  const keys = [key('s1', 0, k1), key('s2', 1, k2)];
  // At t = 0 a point was added halfway along the top edge.
  const va: ShapeValue = { points: insertPointAt(k1.points, 0, 0.5), closed: true };
  const out = spreadShape(keys, k1, va)!;
  assert.ok(out);
  const b = (out[1].value as ShapeValue).points;
  assert.equal(b.length, 5);
  assert.deepEqual([b[1].x, b[1].y], [100, 0], 'halfway along the longer edge of the other key');
  // Then moved up: same in the other key.
  const moved: ShapeValue = { points: va.points.map((p, i) => (i === 1 ? { ...p, y: -20 } : p)), closed: true };
  const out2 = spreadShape(keys, k1, moved)!;
  assert.deepEqual([(out2[1].value as ShapeValue).points[1].x, (out2[1].value as ShapeValue).points[1].y], [100, -20]);
});

test('whole animation: a point removed or a path continued is done in every key', () => {
  const k1: ShapeValue = { points: [P(0, 0), P(50, 0), P(100, 0)], closed: false };
  const k2: ShapeValue = { points: [P(0, 50), P(50, 60), P(100, 50)], closed: false };
  const keys = [key('s1', 0, k1), key('s2', 1, k2)];
  const removed = spreadShape(keys, k1, { points: [P(0, 0), P(100, 0)], closed: false })!;
  assert.deepEqual((removed[1].value as ShapeValue).points, [P(0, 50), P(100, 50)]);
  // Continued past the end: the new point keeps its place relative to the end in every key.
  const longer = spreadShape(keys, k1, { points: [...k1.points, P(130, 10)], closed: false })!;
  assert.deepEqual((longer[1].value as ShapeValue).points[3], P(130, 60));
  // Nothing in common: cannot be carried over.
  assert.equal(spreadShape(keys, k1, { points: [P(500, 500), P(600, 600)], closed: false }), null);
});

test('whole animation: a track the edit started becomes a change of the fixed value, not a key', () => {
  const n = box();
  n.tracks.y = [key('a', 0, 0), key('b', 1, 100)];
  const before = project(n);
  // Moving the layer keys X and Y at the playhead (X was not animated).
  const after = structuredClone(before);
  upsertKey(after.nodes[0], 'x', 0.5, 40, 'linear');
  upsertKey(after.nodes[0], 'y', 0.5, 50 + 10, 'linear');
  const r = spreadEdit(before, after, 0.5);
  const m = r.project.nodes[0];
  assert.equal(m.tracks.x, undefined);
  assert.equal(m.base.x, 40);
  assert.deepEqual(m.tracks.y!.map((k) => k.value), [10, 110]);
  // The ◇ button on a still property (a first key with the value it has): kept.
  const keyed = structuredClone(before);
  upsertKey(keyed.nodes[0], 'rotation', 0.5, 0, 'linear');
  assert.equal(spreadEdit(before, keyed, 0.5).project.nodes[0].tracks.rotation!.length, 1);
});
