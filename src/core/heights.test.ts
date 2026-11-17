import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearHeights, fbm, generateHeights, heightRange, setHeights } from './heights';
import { pathNode } from './shapes';
import { shapeAt, upsertKey } from './keyframes';
import { morphAt } from './morph';
import type { SceneNode } from './types';

const tri = (name: string, pts: [number, number][]) => pathNode(name, pts.map(([x, y]) => ({ x, y })), true, { fill: '#888' });

test('noise is smooth and repeatable', () => {
  assert.equal(fbm(1.3, 2.7, 4), fbm(1.3, 2.7, 4));
  assert.notEqual(fbm(1.3, 2.7, 4), fbm(1.3, 2.7, 5));
  assert.ok(Math.abs(fbm(1.3, 2.7) - fbm(1.301, 2.7)) < 0.01, 'close points, close heights');
  for (let i = 0; i < 50; i++) assert.ok(Math.abs(fbm(i * 0.37, i * 0.71)) <= 1.5);
});

test('generated heights: joined corners (same spot, even across a moved layer) get the same height', () => {
  const a = tri('a', [[0, 0], [100, 0], [50, 80]]);
  const b = tri('b', [[0, 0], [100, 0], [50, -80]]);
  b.base.x = 100; b.base.y = 0; // b's (0,0) is at artboard (100,0): joined with a's (100,0)
  const nodes: SceneNode[] = [a, b];
  assert.equal(generateHeights(nodes, null, { scale: 50, strength: 40, seed: 3 }), 6);
  assert.equal(a.geom.points![1].z, b.geom.points![0].z);
  const r = heightRange(a)!;
  assert.ok(r[0] < r[1] && Math.abs(r[0]) <= 60 && Math.abs(r[1]) <= 60);
  assert.equal(clearHeights(nodes, [a.id]), 3);
  assert.equal(heightRange(a), null);
  assert.ok(heightRange(b));
});

test('setting a height sets it on every point joined to it, on outline keys when animated', () => {
  const a = tri('a', [[0, 0], [100, 0], [50, 80]]);
  const b = tri('b', [[100, 0], [150, 80], [50, 80]]);
  upsertKey(b, 'shape', 0, structuredClone(shapeAt(b, 0)!), 'linear');
  upsertKey(b, 'shape', 1, structuredClone(shapeAt(b, 0)!), 'linear');
  const n = setHeights([a, b], a.id, [1, 2], 25, 1);
  assert.equal(n, 4, 'two of its own, two joined');
  assert.equal(a.geom.points![1].z, 25);
  assert.equal((b.tracks.shape![1].value as { points: { z?: number }[] }).points[0].z, 25, 'b is keyed: its key at t=1 changed');
  assert.equal((b.tracks.shape![0].value as { points: { z?: number }[] }).points[0].z, undefined, 'not its other key');
  // Morphs blend heights between keys with the same points.
  assert.equal(morphAt(b.tracks.shape!, 0.5).points[0].z, 12.5);
});
