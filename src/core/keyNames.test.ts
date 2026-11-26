import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pcKeys } from './keyNames';

test('key names: Mac symbols written the PC way', () => {
  const cases: [string, string][] = [
    ['⌘Z', 'Ctrl+Z'],
    ['Duplicate (⌘D)', 'Duplicate (Ctrl+D)'],
    ['⇧⌘D repeat', 'Ctrl+Shift+D repeat'],
    ['paste it with ⌥⌘V.', 'paste it with Ctrl+Alt+V.'],
    ['⌥⌘C / ⌥⌘V', 'Ctrl+Alt+C / Ctrl+Alt+V'],
    ['Swap (⇧X)', 'Swap (Shift+X)'],
    ['⇧1 … ⇧5', 'Shift+1 … Shift+5'],
    ['⌘[ backward, ⇧⌘] to the front', 'Ctrl+[ backward, Ctrl+Shift+] to the front'],
    ['Zoom in (⌘+) · out (⌘−)', 'Zoom in (Ctrl+Plus) · out (Ctrl+Minus)'],
    ["grid (⌘')", "grid (Ctrl+')"],
    ['or with ⌘↵', 'or with Ctrl+Enter'],
    ['⌘-click adds one', 'Ctrl-click adds one'],
    ['⌘ / Shift-click', 'Ctrl / Shift-click'],
    ['Pinch or ⌘ + scroll', 'Pinch or Ctrl + scroll'],
    ['⌘/Ctrl turns it off', 'Ctrl turns it off'],
    ['Hold as ⌘ / Ctrl', 'Hold as Ctrl'],
    ['works as with ⌘ (Ctrl on Windows) held', 'works as with Ctrl held'],
    ['Hold as Alt (⌥)', 'Hold as Alt'],
    ['Shift / Alt / ⌘)', 'Shift / Alt / Ctrl)'],
    ['**⌘D**', '**Ctrl+D**'],
    ['nothing to change', 'nothing to change'],
  ];
  for (const [mac, pc] of cases) assert.equal(pcKeys(mac), pc, mac);
  assert.equal(pcKeys('⇧⌘D', true), '⇧⌘D');
});
