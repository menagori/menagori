import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isConvex } from './gl/renderer';

const pl = (pts: [number, number][], closed = true) => [{ points: pts.map(([x, y]) => ({ x, y })), closed }];

test('convex outlines can skip the stencil; others cannot', () => {
  assert.ok(isConvex(pl([[0, 0], [10, 0], [5, 8]])), 'triangle');
  assert.ok(isConvex(pl([[0, 0], [0, 8], [10, 8], [10, 0]])), 'square, either way round');
  assert.ok(isConvex(pl([[0, 0], [10, 0], [10, 8], [0, 8], [0, 0]])), 'closing point repeated');
  assert.ok(isConvex(pl([[0, 0], [5, 0], [10, 0], [10, 8], [0, 8]])), 'a point on a straight edge');
  assert.ok(!isConvex(pl([[0, 0], [10, 0], [5, 3], [10, 8], [0, 8]])), 'dent');
  // A five-pointed star drawn in one line: always turns the same way, but twice round.
  const star: [number, number][] = [0, 2, 4, 1, 3].map((i) => [Math.sin((i * 2 * Math.PI) / 5) * 10, -Math.cos((i * 2 * Math.PI) / 5) * 10]);
  assert.ok(!isConvex(pl(star)));
  assert.ok(!isConvex([...pl([[0, 0], [1, 0], [0, 1]]), ...pl([[5, 5], [6, 5], [5, 6]])]), 'two outlines');
});
