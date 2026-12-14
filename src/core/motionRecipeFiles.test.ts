import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MY_RECIPE_PREFIX, cleanMotionRecipe, cleanStep, motionRecipeFromFile, motionRecipeToFile, newRecorder, recordStep } from './motionRecipeFiles';
import { READY_MADE } from './motionRecipes';
import { pathNode } from './shapes';
import { emptyProject } from './sample';
import type { PathPoint, Project, SceneNode } from './types';

let n = 0;
const uid = () => `t${++n}`;

test('steps are rebuilt from known fields; unknown steps and values are dropped', () => {
  assert.deepEqual(cleanStep({ script: 'burst', values: { distance: 300, fade: true, junk: { a: 1 }, style: 'x' }, extra: 1 }), { script: 'burst', values: { distance: 300, fade: true, style: 'x' } });
  assert.deepEqual(cleanStep({ kind: 'polish', script: 'slice', line: 'asked' }), { kind: 'polish', script: 'slice', line: 'asked' });
  assert.deepEqual(cleanStep({ kind: 'select', what: 'made', part: 'lowest', invert: true }), { kind: 'select', what: 'made', part: 'lowest', invert: true });
  assert.deepEqual(cleanStep({ kind: 'select', what: 'made', invert: true }), { kind: 'select', what: 'made' }, 'invert needs a part');
  assert.equal(cleanStep({ kind: 'select', what: 'everything' }), null);
  assert.deepEqual(cleanStep({ kind: 'physics', op: 'body', values: { start: 'never', bounciness: 0.3, evil: 'x', friction: 'high' }, stagger: { by: 'top', over: 99 } }),
    { kind: 'physics', op: 'body', values: { start: 'never', bounciness: 0.3 }, stagger: { by: 'top', over: 60 } });
  assert.deepEqual(cleanStep({ kind: 'physics', op: 'force', preset: 'gather', where: { x: 0.5, y: 1 } }), { kind: 'physics', op: 'force', preset: 'gather', where: { x: 0.5, y: 1 } });
  assert.deepEqual(cleanStep({ kind: 'physics', op: 'world', values: { gravity: 0, floor: true, walls: 'yes', length: 1e5 } }), { kind: 'physics', op: 'world', values: { gravity: 0, floor: true, length: 600 } });
  assert.deepEqual(cleanStep({ kind: 'ask', ask: 'line', many: true, text: 'Cut' }), { kind: 'ask', ask: 'line', text: 'Cut', many: true });
  assert.deepEqual(cleanStep({ kind: 'ask', ask: 'settings', fields: [{ step: 1, key: 'count', label: 'Pieces' }, { step: 'x', key: 'y' }] }), { kind: 'ask', ask: 'settings', fields: [{ step: 1, key: 'count', label: 'Pieces' }] });
  assert.equal(cleanStep({ kind: 'teleport' }), null);
  assert.equal(cleanStep({ kind: 'motion' }), null, 'a motion step needs a script');
});

test('every ready-made recipe survives the check unchanged (so Duplicate keeps it whole)', () => {
  for (const r of READY_MADE) {
    const c = cleanMotionRecipe({ ...r, id: undefined }, uid)!;
    assert.deepEqual(c.steps, r.steps, r.name);
    assert.ok(c.id.startsWith(MY_RECIPE_PREFIX));
  }
});

test('a recipe file carries the steps and the custom scripts it uses, and comes back with a new id', () => {
  const r = { id: `${MY_RECIPE_PREFIX}a`, name: 'Mine', tip: 'Does it', steps: [{ kind: 'polish' as const, script: 'custom:s1' }, { script: 'burst' }] };
  const text = motionRecipeToFile(r, [{ id: 'custom:s1', name: 'Shatter', tip: '', code: 'function run(i, h) { return h.result(); }' }]);
  const back = motionRecipeFromFile(text, uid)!;
  assert.equal(back.recipe.name, 'Mine');
  assert.notEqual(back.recipe.id, r.id);
  assert.deepEqual(back.recipe.steps, r.steps);
  assert.equal(back.scripts.length, 1);
  assert.equal(back.scripts[0].id, 'custom:s1');
  assert.equal(motionRecipeFromFile('{"menagori-script":1}', uid), null);
  assert.equal(motionRecipeFromFile('not json', uid), null);
});

const sq = (x: number, y: number, s: number): PathPoint[] => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
const box = (name: string, x: number, y: number): SceneNode => pathNode(name, sq(x, y, 20), true, { fill: '#000000', stroke: 'none', strokeWidth: 1 });

test('recording: select steps go in where a step worked on other layers than the recipe would', () => {
  const logo = box('logo', 0, 0);
  const pieces = [box('p1', 0, 0), box('p2', 0, 100), box('p3', 0, 200)];
  const p: Project = { ...emptyProject(), nodes: [logo, ...pieces] };
  const ids = pieces.map((x) => x.id);
  let rec = newRecorder();
  // Shatter on the logo makes three pieces; Burst on the pieces: no select needed.
  rec = recordStep(rec, { kind: 'polish', script: 'shatter' }, [logo.id], ids, p, 0).rec;
  rec = recordStep(rec, { script: 'burst' }, ids, [], p, 0).rec;
  assert.deepEqual(rec.steps.map((s) => s.kind ?? 'motion'), ['polish', 'motion']);
  // A floor: no layers, no select.
  rec = recordStep(rec, { kind: 'physics', op: 'world', values: { floor: true } }, [], [], p, 0).rec;
  // Only the lowest piece made solid, then the rest made physical: a part, then all but that part.
  let r = recordStep(rec, { kind: 'physics', op: 'body', values: { start: 'never' } }, [pieces[2].id], [], p, 0);
  assert.deepEqual(r.rec.steps.at(-2), { kind: 'select', what: 'made', part: 'lowest' });
  r = recordStep(r.rec, { kind: 'physics', op: 'body' }, [pieces[0].id, pieces[1].id], [], p, 0);
  assert.deepEqual(r.rec.steps.at(-2), { kind: 'select', what: 'made', part: 'lowest', invert: true });
  assert.equal(r.guessed, false);
  // Back to the logo's own layers: select start. Something else entirely: a guess.
  const back = recordStep(r.rec, { script: 'stagger' }, [logo.id], [], p, 0);
  assert.deepEqual(back.rec.steps.at(-2), { kind: 'select', what: 'start' });
  const other = box('other', 500, 500);
  const guess = recordStep(back.rec, { script: 'stagger' }, [other.id], [], { ...p, nodes: [...p.nodes, other] }, 0);
  assert.equal(guess.guessed, true);
  // A force point is made, but the next step still works on the pieces.
  let f = recordStep(newRecorder(), { kind: 'polish', script: 'shatter' }, [logo.id], ids, p, 0).rec;
  f = recordStep(f, { kind: 'physics', op: 'force', preset: 'burst', where: 'middle' }, ids, ['fp'], p, 0).rec;
  const after = recordStep(f, { kind: 'physics', op: 'body' }, ids, [], p, 0).rec;
  assert.ok(!after.steps.some((s) => s.kind === 'select'), 'no select: the pieces are still the ones worked on');
});
