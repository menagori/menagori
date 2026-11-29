import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_QUICK_MENU, MAX_FIXED, MAX_RECENT, pushRecentTool, quickMenuIds, readQuickMenu, toggleFixed } from './quickMenu';

const TOOLS = ['select', 'direct', 'pen', 'pencil', 'erase', 'shape', 'text', 'polish', 'motion'];
const all = () => true;

test('the ring is the fixed items, then the last used tools that are not fixed', () => {
  const p = { fixed: ['select', 'play'], recent: 3 };
  assert.deepEqual(quickMenuIds(p, ['pencil', 'select', 'polish', 'pen', 'text'], TOOLS, all), ['select', 'play', 'pencil', 'polish', 'pen']);
});

test('before enough tools were used, the toolbar order fills the ring', () => {
  assert.deepEqual(quickMenuIds({ fixed: ['play'], recent: 3 }, ['motion'], TOOLS, all), ['play', 'motion', 'select', 'direct']);
});

test('items that do not exist now (Play in a still, a hidden tool) are left out', () => {
  const p = { fixed: ['select', 'play', 'fit'], recent: 2 };
  const ids = quickMenuIds(p, ['pose', 'pencil', 'pen'], TOOLS, (id) => id !== 'play');
  assert.deepEqual(ids, ['select', 'fit', 'pencil', 'pen']);
});

test('no recent tools: only the fixed items', () => {
  assert.deepEqual(quickMenuIds({ fixed: ['undo', 'redo'], recent: 0 }, ['pen'], TOOLS, all), ['undo', 'redo']);
});

test('fixing is limited, unfixing always works', () => {
  let p = { fixed: [] as string[], recent: 5 };
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) p = toggleFixed(p, id);
  assert.equal(p.fixed.length, MAX_FIXED);
  p = toggleFixed(p, 'c');
  assert.deepEqual(p.fixed, ['a', 'b', 'd', 'e', 'f']);
});

test('recent tools: newest first, no repeats', () => {
  let r: string[] = [];
  for (const id of ['pen', 'pencil', 'pen', 'select']) r = pushRecentTool(r, id);
  assert.deepEqual(r, ['select', 'pen', 'pencil']);
});

test('stored settings are made safe', () => {
  assert.deepEqual(readQuickMenu(null), DEFAULT_QUICK_MENU);
  assert.deepEqual(readQuickMenu({ fixed: ['pen', 'pen', 3, 'fit'], recent: 99 }), { fixed: ['pen', 'fit'], recent: MAX_RECENT });
  assert.deepEqual(readQuickMenu({ fixed: 'x', recent: -2 }), { fixed: DEFAULT_QUICK_MENU.fixed, recent: 0 });
});
