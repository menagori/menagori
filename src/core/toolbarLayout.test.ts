import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolbarLayout } from './toolbarLayout';

const W = 32; // a 30 px button and its 2 px gap

test('everything fits: one row, nothing folded', () => {
  assert.deepEqual(toolbarLayout(25 * W + 4, W, 25, 5), { group: false, perRow: null });
});

test('too narrow: the polish tools fold into one button first', () => {
  assert.deepEqual(toolbarLayout(22 * W, W, 25, 5), { group: true, perRow: null });
});

test('still too narrow: two rows of equal length (the polish tools stay folded)', () => {
  assert.deepEqual(toolbarLayout(15 * W, W, 25, 5), { group: true, perRow: 11 });
});

test('one polish tool (or none) is never folded: it wraps straight away', () => {
  assert.deepEqual(toolbarLayout(15 * W, W, 20, 1), { group: false, perRow: 10 });
});

test('very narrow: as many rows as it takes', () => {
  const l = toolbarLayout(6 * W + 4, W, 21, 0); // room for 6 a row: 4 rows, 6 + 5 + 5 + 5
  assert.equal(l.perRow, 6);
});
