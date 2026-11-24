import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centreOn, dropSpot, layersBox } from './placement';
import { emptyGroup } from './groups';
import { pathNode } from './shapes';

const box = (x: number, y: number, w: number, h: number) =>
  pathNode('Box', [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true, { fill: '#000', stroke: 'none', strokeWidth: 0 });

test('placement: the box of layers goes through their groups', () => {
  const g = emptyGroup('G', { x: 0, y: 0 });
  g.base = { ...g.base, x: 100, y: 50, scale: 2 };
  g.children = [box(0, 0, 10, 20)];
  const b = layersBox([g, box(-5, -5, 1, 1)], 0)!;
  assert.deepEqual(b, { x0: -5, y0: -5, x1: 120, y1: 90 });
  assert.equal(layersBox([emptyGroup('Empty', { x: 0, y: 0 })], 0), null);
});

test('placement: centreOn puts the middle of the layers on the point, keys included', () => {
  const a = box(0, 0, 100, 40);
  a.tracks.x = [{ id: 'k', time: 0, value: 0, easing: 'linear' }];
  const b = box(200, 0, 100, 40);
  assert.ok(centreOn([a, b], 0, { x: 500, y: 300 }));
  const got = layersBox([a, b], 0)!;
  assert.deepEqual({ x: (got.x0 + got.x1) / 2, y: (got.y0 + got.y1) / 2 }, { x: 500, y: 300 });
  assert.equal(a.tracks.x![0].value, 350);
  assert.equal(centreOn([emptyGroup('Empty', { x: 0, y: 0 })], 0, { x: 1, y: 1 }), false);
});

test('placement: several dropped files cascade from the drop point', () => {
  assert.deepEqual(dropSpot({ x: 10, y: 20 }, 0), { x: 10, y: 20 });
  assert.deepEqual(dropSpot({ x: 10, y: 20 }, 2), { x: 58, y: 68 });
});
