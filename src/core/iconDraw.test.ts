import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanIconPath, iconPathToStrokes, strokesToIconPath } from './iconDraw';

test('drawn icon: strokes become straight-line path data on the 24 grid, and back', () => {
  // A wobbly near-straight stroke loses its wobble; a tap becomes a dot; points outside are clamped.
  const wobble = Array.from({ length: 20 }, (_, i) => ({ x: 2 + i, y: 12 + (i % 2 ? 0.1 : -0.1) }));
  const d = strokesToIconPath([wobble, [{ x: 5, y: 5 }], [{ x: -3, y: 4 }, { x: 30, y: 4 }]]);
  assert.equal(d, 'M2 12L21 12M5 5L5 5M0 4L24 4');
  assert.equal(cleanIconPath(d), d);
  assert.deepEqual(iconPathToStrokes(d), [[{ x: 2, y: 12 }, { x: 21, y: 12 }], [{ x: 5, y: 5 }, { x: 5, y: 5 }], [{ x: 0, y: 4 }, { x: 24, y: 4 }]]);
  assert.equal(strokesToIconPath([]), '');
});

test('drawn icon: only plain moves and lines inside the grid are kept', () => {
  assert.equal(cleanIconPath('M1 1L2 2 3 3'), 'M1 1L2 2 3 3');
  for (const bad of ['', 'M1 1', 'M1 1C2 2 3 3 4 4', 'M1 1L99 2', 'M1 1L2 2"/><script>', 3, null, 'x'.repeat(5000)]) assert.equal(cleanIconPath(bad), null);
});
