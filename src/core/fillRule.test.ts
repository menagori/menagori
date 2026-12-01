import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evenOddAsNonzero } from './fillRule';
import { parseSubpaths } from './pathPoints';
import { ringHoles } from './polish/compound';

const holes = (d: string) => ringHoles(parseSubpaths(d)!);

test('even-odd paths: rings turned so nonzero draws the same holes', () => {
  // An O drawn with both rings the same way: a hole only under even-odd.
  const o = 'M0 0 H100 V100 H0 Z M30 30 H70 V70 H30 Z';
  assert.deepEqual(holes(o), [false, false], 'nonzero alone fills it in');
  assert.deepEqual(holes(evenOddAsNonzero(o)), [false, true]);
  // A target: rings in rings, all the same way, alternate filled and empty.
  const target = 'M0 0 H100 V100 H0 Z M10 10 H90 V90 H10 Z M20 20 H80 V80 H20 Z M30 30 H70 V70 H30 Z';
  assert.deepEqual(holes(evenOddAsNonzero(target)), [false, true, false, true]);
  // The outermost ring keeps its way; reading back gives the same corners.
  const back = parseSubpaths(evenOddAsNonzero(o))!;
  assert.deepEqual(back[0].points.map((p) => [p.x, p.y]), [[0, 0], [100, 0], [100, 100], [0, 100]]);
  assert.deepEqual(new Set(back[1].points.map((p) => `${p.x},${p.y}`)), new Set(['30,30', '70,30', '70,70', '30,70']));
});

test('even-odd paths that already draw the same, or have nothing to turn, are left exactly as they were', () => {
  const ok = 'M0 0 H100 V100 H0 Z M30 30 V70 H70 V30 Z';
  assert.equal(evenOddAsNonzero(ok), ok, 'the hole already runs the other way');
  const apart = 'M0 0 H10 V10 H0 Z M50 0 H60 V10 H50 Z';
  assert.equal(evenOddAsNonzero(apart), apart, 'two parts side by side');
  const one = 'M0 0 L10 0 L5 8 Z';
  assert.equal(evenOddAsNonzero(one), one);
  assert.equal(evenOddAsNonzero('M0 0 L10 10 M20 20 L30 30'), 'M0 0 L10 10 M20 20 L30 30', 'open lines');
  assert.equal(evenOddAsNonzero('nonsense'), 'nonsense');
});

test('even-odd: an outermost ring running the other way round is kept, the hole follows it', () => {
  const o = 'M0 0 V100 H100 V0 Z M30 30 V70 H70 V30 Z';
  assert.deepEqual(holes(evenOddAsNonzero(o)), [false, true]);
  assert.deepEqual(parseSubpaths(evenOddAsNonzero(o))![0].points.map((p) => [p.x, p.y]), [[0, 0], [0, 100], [100, 100], [100, 0]]);
});
