import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mirrorDrawing } from './mirror';
import { pathNode } from './shapes';

let k = 0;
const id = () => `m${++k}`;
// A vertical mirror line at x = 100.
const V = { a: { x: 100, y: 0 }, b: { x: 100, y: 200 }, copies: 1 };

test('a drawing away from the line gets a mirrored copy', () => {
  const n = pathNode('n', [{ x: 20, y: 10 }, { x: 60, y: 50 }], false, { stroke: '#000' });
  const out = mirrorDrawing(n, V, id, 4);
  assert.equal(out.length, 2);
  assert.equal(out[0], n);
  assert.deepEqual(out[1].geom.points, [{ x: 180, y: 10 }, { x: 140, y: 50 }]);
  assert.equal(out[1].anchor.x, 200 - n.anchor.x);
  assert.equal(out[1].name, 'n (mirror)');
});

test('one end on the line: joined with its copy into one path', () => {
  const n = pathNode('n', [{ x: 40, y: 50 }, { x: 98, y: 100 }], false, { stroke: '#000' });
  const out = mirrorDrawing(n, V, id, 4);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].geom.points, [{ x: 40, y: 50 }, { x: 100, y: 100 }, { x: 160, y: 50 }]);
  assert.equal(out[0].geom.closed, false);
});

test('both ends on the line: a closed outline (half a heart makes a heart)', () => {
  const n = pathNode('half', [{ x: 101, y: 40 }, { x: 40, y: 20, out: { x: 10, y: 60 } }, { x: 99, y: 150, in: { x: 60, y: 120 } }], false, { stroke: '#000' });
  const out = mirrorDrawing(n, V, id, 4);
  assert.equal(out.length, 1);
  const pts = out[0].geom.points!;
  assert.equal(out[0].geom.closed, true);
  assert.equal(pts.length, 4);
  assert.deepEqual([pts[0].x, pts[2].x], [100, 100]);
  // The mirrored half keeps its curve: the copy of (40, 20)'s outgoing handle comes into (160, 20).
  assert.deepEqual(pts[3].in, { x: 190, y: 60 });
  assert.deepEqual([pts[3].x, pts[3].y], [160, 20]);
});

test('round a centre: that many copies, evenly turned', () => {
  const n = pathNode('n', [{ x: 100, y: 50 }, { x: 100, y: 0 }], false, { stroke: '#000' });
  const out = mirrorDrawing(n, { a: { x: 100, y: 100 }, b: { x: 100, y: 0 }, copies: 4 }, id, 4);
  assert.equal(out.length, 4);
  const firstPoint = out.map((o) => o.geom.points![0]).map((p) => [Math.round(p.x), Math.round(p.y)]);
  assert.deepEqual(firstPoint, [[100, 50], [150, 100], [100, 150], [50, 100]]);
});
