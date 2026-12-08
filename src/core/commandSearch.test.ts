import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchItems, searchScore } from './commandSearch';

const items = [
  { label: 'Pen', keywords: 'bezier path curves' },
  { label: 'Pencil', keywords: 'freehand draw sketch' },
  { label: 'Style', keywords: 'eyedropper copy look' },
  { label: 'Paste style', keywords: 'look' },
  { label: 'Shape builder', keywords: 'boolean union subtract combine merge' },
  { label: 'Fade in', keywords: 'effect appear entrance' },
];
const labels = (q: string) => searchItems(items, q).map((i) => i.label);

test('every typed word must match the name or the keywords', () => {
  assert.equal(searchScore('pen curve', items[0]) !== null, true);
  assert.equal(searchScore('pen eraser', items[0]), null);
  assert.deepEqual(labels('eyedropper'), ['Style']);
  assert.deepEqual(labels('union'), ['Shape builder']);
});

test('names beat keywords; an exact name comes first', () => {
  assert.deepEqual(labels('pen'), ['Pen', 'Pencil']);
  assert.deepEqual(labels('style'), ['Style', 'Paste style']);
  assert.deepEqual(labels('look'), ['Style', 'Paste style']);
});

test('case and accents do not matter; an empty query keeps the order', () => {
  assert.deepEqual(labels('FADE'), ['Fade in']);
  assert.deepEqual(labels('fadé'), ['Fade in']);
  assert.deepEqual(labels('  '), items.map((i) => i.label));
});
