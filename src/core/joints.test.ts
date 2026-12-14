import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSeams, keyShapesTogether, movePoints, SEAM_WIDTH } from './joints';
import { pathNode } from './shapes';
import { shapeAt, upsertKey } from './keyframes';
import { staticSvg } from './svgExport';
import type { Project } from './types';

const tri = (name: string, pts: [number, number][]) => pathNode(name, pts.map(([x, y]) => ({ x, y })), true, { fill: '#888' });

test('moving points keeps handles with them; arcs stay round', () => {
  const a = tri('a', [[0, 0], [100, 0], [50, 80]]);
  a.geom.points![2].in = { x: 40, y: 80 };
  const orig = shapeAt(a, 0)!;
  movePoints(a, 0, orig, [{ index: 2, dx: 10, dy: -5 }]);
  assert.deepEqual([a.geom.points![2].x, a.geom.points![2].y], [60, 75]);
  assert.deepEqual(a.geom.points![2].in, { x: 50, y: 75 });
});

test('joined shapes animate together: a static one gets an outline key when its neighbour has them', () => {
  const a = tri('a', [[0, 0], [100, 0], [50, 80]]), b = tri('b', [[100, 0], [150, 80], [50, 80]]);
  upsertKey(a, 'shape', 0, structuredClone(shapeAt(a, 0)!), 'easeInOut');
  upsertKey(a, 'shape', 1, structuredClone(shapeAt(a, 0)!), 'easeInOut');
  assert.deepEqual(keyShapesTogether([a, b], 1), [b.id]);
  movePoints(a, 1, shapeAt(a, 1)!, [{ index: 2, dx: 0, dy: 20 }]);
  movePoints(b, 1, shapeAt(b, 1)!, [{ index: 2, dx: 0, dy: 20 }]);
  for (const t of [0, 0.5, 1]) assert.deepEqual(shapeAt(a, t)!.points[2], shapeAt(b, t)!.points[2], `t=${t}`);
  assert.deepEqual(keyShapesTogether([tri('c', [[0, 0], [1, 0], [0, 1]])], 0), [], 'none animated: nothing to do');
});

test('seams: filled shapes without an outline get a hairline in their own colour', () => {
  const a = tri('a', [[0, 0], [100, 0], [50, 80]]);
  const stroked = tri('s', [[0, 0], [10, 0], [5, 8]]); stroked.base.stroke = '#000'; stroked.base.strokeWidth = 2;
  const faint = tri('f', [[0, 0], [10, 0], [5, 8]]); faint.base.fillOpacity = 0.5;
  const [a2, s2, f2] = closeSeams([a, stroked, faint]);
  assert.equal(a2.base.stroke, '#888'); assert.equal(a2.base.strokeWidth, SEAM_WIDTH);
  assert.equal(s2, stroked); assert.equal(f2, faint);
  const p = { format: 'menagori', version: 1, name: 'p', width: 200, height: 100, fps: 30, duration: 1, background: '#fff', nodes: [a], seams: true } as Project;
  assert.match(staticSvg(p, 0), /stroke="#888" stroke-width="0.6"/);
  assert.equal(a.base.stroke, 'none', 'the project itself is unchanged');
});
