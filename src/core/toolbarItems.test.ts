import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolbarItems } from './toolbarItems';

const names = (items: ReturnType<typeof toolbarItems>) => items.map((i) => (i.kind === 'tool' ? i.id : `[more: ${i.tools.join(' ')}]`));

test('kept tools get buttons in the fixed order; the rest go in one More tools button', () => {
  assert.deepEqual(names(toolbarItems(['pencil', 'select', 'lowpoly'], [], ['builder', 'pen', 'pose'])),
    ['select', 'pencil', 'lowpoly', '[more: pen builder pose]']);
});

test('no More button when everything is kept', () => {
  assert.deepEqual(names(toolbarItems(['select', 'pen'], [], [])), ['select', 'pen']);
});

test('your polish tools follow Polish; unknown kept tools come after the known ones', () => {
  assert.deepEqual(names(toolbarItems(['select', 'motion', 'polish', 'newtool'], ['ptool1', 'ptool2'], ['pen'])),
    ['select', 'polish', 'ptool1', 'ptool2', 'motion', 'newtool', '[more: pen]']);
});
