import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addGroup, defaultLayout, fitLayout, fitRecent, matchesSearch, openGroupIds, pushRecent, moveGroup, moveItem, nudgeItem, recipeFromFile, recipeToFile, removeGroup, renameGroup, setHidden } from './polish/recipes';
import type { PolishGroup, PolishRecipe } from './polish/recipes';

const DEFAULTS: PolishGroup[] = [
  { id: 'tidy', name: 'Tidy up', items: ['a', 'b'] },
  { id: 'lines', name: 'Lines', items: ['c'] },
  { id: 'recipes', name: 'My recipes', items: [] },
];

test('polish layout: fitting drops what is gone and adds what is new to its home group', () => {
  const stored = { groups: [{ id: 'tidy', name: 'Mine', items: ['b', 'gone', 'a', 'a'] }, { id: 'x', name: 'Extra', items: ['recipe:1'] }], hidden: ['gone', 'c'] };
  const fit = fitLayout(stored, DEFAULTS, ['a', 'b', 'c', 'd'], ['recipe:1', 'recipe:2']);
  assert.deepEqual(fit.groups.map((g) => [g.id, g.name, g.items]), [
    ['tidy', 'Mine', ['b', 'a']],
    ['x', 'Extra', ['recipe:1']],
    ['lines', 'Lines', ['c']],
    ['recipes', 'My recipes', ['d', 'recipe:2']],
  ]);
  assert.deepEqual(fit.hidden, ['c']);
  // A fresh layout fits to itself.
  const fresh = fitLayout(defaultLayout(DEFAULTS), DEFAULTS, ['a', 'b', 'c'], []);
  assert.deepEqual(fresh.groups.map((g) => g.items), [['a', 'b'], ['c'], []]);
});

test('polish layout: moving, nudging across groups, hiding, groups', () => {
  let l = defaultLayout(DEFAULTS);
  l = moveItem(l, 'c', 'tidy', 0);
  assert.deepEqual(l.groups[0].items, ['c', 'a', 'b']);
  l = nudgeItem(l, 'b', 1); // last of Tidy up: to the top of the next group
  assert.deepEqual([l.groups[0].items, l.groups[1].items], [['c', 'a'], ['b']]);
  l = nudgeItem(l, 'b', -1);
  assert.deepEqual(l.groups[0].items, ['c', 'a', 'b']);
  l = setHidden(l, 'a', true);
  assert.deepEqual(l.hidden, ['a']);
  l = setHidden(l, 'a', false);
  assert.deepEqual(l.hidden, []);
  l = renameGroup(addGroup(l, 'New', 'g1'), 'g1', 'Favourites');
  assert.equal(l.groups[3].name, 'Favourites');
  l = moveGroup(l, 'g1', -1);
  assert.equal(l.groups[2].id, 'g1');
  l = moveItem(l, 'a', 'g1');
  l = removeGroup(l, 'g1');
  assert.ok(l.groups[1].items.includes('a'), 'its items go to the group before it');
  assert.equal(renameGroup(l, 'tidy', '   ').groups[0].name, 'Tidy up', 'an empty name keeps the old one');
});

test('recipe files: round trip, unknown scripts left out, junk refused', () => {
  const r: PolishRecipe = { id: 'recipe:1', name: 'Clean sketch', steps: [{ script: 'a', values: { tol: 3, keep: true } }, { script: 'zzz', values: {} }] };
  const back = recipeFromFile(recipeToFile(r), ['a', 'b'], 'recipe:9')!;
  assert.equal(back.recipe.id, 'recipe:9');
  assert.equal(back.recipe.name, 'Clean sketch');
  assert.deepEqual(back.recipe.steps, [{ script: 'a', values: { tol: 3, keep: true } }]);
  assert.deepEqual(back.unknown, ['zzz']);
  assert.equal(recipeFromFile('{"menagori-layers":1}', ['a'], 'x'), null);
  assert.equal(recipeFromFile('not json', ['a'], 'x'), null);
  const odd = recipeFromFile(JSON.stringify({ 'menagori-recipe': 1, steps: [{ script: 'a', values: { f: () => 1, o: { x: 1 } } }] }), ['a'], 'x')!;
  assert.deepEqual(odd.recipe.steps[0].values, {});
  assert.equal(odd.recipe.name, 'Imported recipe');
});

test('recently used: newest first, no repeats, at most five; gone ids drop out', () => {
  let r: string[] = [];
  for (const id of ['a', 'b', 'recipe:1', 'c', 'd', 'e']) r = pushRecent(r, id);
  assert.deepEqual(r, ['e', 'd', 'c', 'recipe:1', 'b']);
  r = pushRecent(r, 'c');
  assert.deepEqual(r, ['c', 'e', 'd', 'recipe:1', 'b']);
  assert.deepEqual(fitRecent(['c', 'gone', 'c', 'recipe:1'], ['c', 'recipe:1']), ['c', 'recipe:1']);
});

test('menu groups: closed by default when Recent shows, else the first one open; the user’s choice wins', () => {
  assert.deepEqual([...openGroupIds(null, ['tidy', 'lines'], true)], []);
  assert.deepEqual([...openGroupIds(null, ['tidy', 'lines'], false)], ['tidy']);
  assert.deepEqual([...openGroupIds(['lines'], ['tidy', 'lines'], false)], ['lines']);
  assert.deepEqual([...openGroupIds([], ['tidy'], false)], []);
});

test('menu search: every word, in the name or the group, any case, accents ignored', () => {
  assert.ok(matchesSearch('close', 'Close corners'));
  assert.ok(matchesSearch('COR clo', 'Close corners'));
  assert.ok(matchesSearch('plot', 'Hatch fills', 'For plotters'));
  assert.ok(matchesSearch('bezier', 'Remove Béziers'));
  assert.ok(!matchesSearch('smooth corners', 'Close corners'));
  assert.ok(matchesSearch('  ', 'Anything'));
});
