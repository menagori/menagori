import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerValue, askRequestOf, cleanAsked, cleanAsks, markOf } from './polish/asks';
import { slice } from './polish/shatterScripts';
import { cleanStep } from './motionRecipeFiles';
import { runRecipeOn } from './motionRecipes';
import type { AskRequest, PolishStepRunner } from './motionRecipes';
import { setCustomScripts } from './polish/index';
import type { PolishScript } from './polish/types';
import { pathNode } from './shapes';
import { emptyProject } from './sample';
import { findNode } from './tree';

const EVERY = { add: [[{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }]], sub: [] };

test('asks are checked like settings: known kinds, unique simple keys, at most 8', () => {
  const got = cleanAsks([
    { key: 'from', ask: 'point', label: 'Start', text: 'Click', extra: 1 },
    { key: 'from', ask: 'line', text: 'again' },
    { key: '2bad', ask: 'point', text: 'x' },
    { key: 'cuts', ask: 'line', many: true, optional: true, text: '' },
    { key: 'keep', ask: 'layers', many: true, text: 'Click' },
    { key: 'sound', ask: 'microphone', text: 'x' },
    'junk',
  ]);
  assert.deepEqual(got, [
    { key: 'from', ask: 'point', text: 'Click', label: 'Start' },
    { key: 'cuts', ask: 'line', text: 'Drag across the drawing.', many: true, optional: true },
    { key: 'keep', ask: 'layers', text: 'Click' },
  ]);
  assert.equal(cleanAsks(Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, ask: 'point', text: 'x' }))).length, 8);
  assert.deepEqual(cleanAsks('nope'), []);
});

test('answers: one or many as asked; checked against what was asked; layers only among the targets', () => {
  const pt = { key: 'p', ask: 'point' as const, text: '' }, pts = { ...pt, key: 'ps', many: true };
  const ln = { key: 'l', ask: 'line' as const, text: '' }, lns = { ...ln, key: 'ls', many: true };
  const ly = { key: 'y', ask: 'layers' as const, text: '' };
  assert.deepEqual(answerValue(pt, { point: { x: 1, y: 2 } }), { x: 1, y: 2 });
  assert.deepEqual(answerValue(pts, { point: { x: 1, y: 2 } }), [{ x: 1, y: 2 }]);
  assert.deepEqual(answerValue(lns, { line: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }), [[{ x: 0, y: 0 }, { x: 1, y: 1 }]]);
  assert.equal(answerValue(pt, { skip: true }), undefined);
  assert.equal(answerValue(ly, { point: { x: 1, y: 2 } }), undefined, 'the wrong kind');
  assert.deepEqual(markOf(lns, [[{ x: 0, y: 0 }, { x: 1, y: 1 }]]), { label: 'ls', lines: [[{ x: 0, y: 0 }, { x: 1, y: 1 }]] });
  const req = askRequestOf({ ...pts, label: 'Stars', optional: true }, ['a'], 2, 3, []);
  assert.deepEqual(req, { ask: 'point', text: '', layers: ['a'], many: true, optional: true, label: 'Stars', progress: [2, 3], marks: [] });
  const clean = cleanAsked([pt, pts, ln, lns, ly], {
    p: { x: NaN, y: 1 }, ps: [{ x: 1, y: 1 }, 'x', { x: 2, y: 2 }], l: [{ x: 0, y: 0 }, { x: 1, y: 1 }], ls: 'nope', y: ['a', 'ghost', 'a', 'b'],
  }, new Set(['a', 'b']));
  assert.deepEqual(clean, { ps: [{ x: 1, y: 1 }, { x: 2, y: 2 }], l: [{ x: 0, y: 0 }, { x: 1, y: 1 }], y: ['a', 'b'] });
});

test('Slice asks for its cuts (optional): dragged cuts first, skipped: Angle and Position', () => {
  assert.deepEqual(slice.asks?.map((a) => [a.key, a.ask, a.many, a.optional]), [['cuts', 'line', true, true]]);
  const t = { id: 'b', shape: { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], closed: true }, filled: true, stroked: false, styleKey: 'a', order: 0 };
  const dragged = slice.run({ lasso: EVERY, targets: [t], values: { angle: 0 }, unit: 1, asked: { cuts: [[{ x: -10, y: 30 }, { x: 110, y: 30 }], [{ x: -10, y: 70 }, { x: 110, y: 70 }]] } });
  assert.equal(dragged.added.length, 3);
  const skipped = slice.run({ lasso: EVERY, targets: [t], values: { angle: 0 }, unit: 1, asked: {} });
  assert.equal(skipped.added.length, 2);
});

test('recipe steps keep their keys and answer maps', () => {
  assert.deepEqual(cleanStep({ kind: 'ask', ask: 'point', key: 'origin', many: true, text: 'Click' }), { kind: 'ask', ask: 'point', text: 'Click', many: true, key: 'origin' });
  assert.deepEqual(cleanStep({ kind: 'ask', ask: 'layers', key: 'bad key', many: true, text: 'x' }), { kind: 'ask', ask: 'layers', text: 'x' });
  assert.deepEqual(cleanStep({ kind: 'polish', script: 'x', asked: { from: 'origin', 'bad key': 'x', to: 7 } }), { kind: 'polish', script: 'x', asked: { from: 'origin' } });
  assert.deepEqual(cleanStep({ kind: 'physics', op: 'force', preset: 'burst', where: { asked: 'origin' } }), { kind: 'physics', op: 'force', preset: 'burst', where: { asked: 'origin' } });
});

test('in a recipe a script asks for itself, takes named answers instead, and a force point can use a named point', async () => {
  // A script that asks two points, "from" and "to", and says what it got.
  let got: unknown = null;
  const script: PolishScript = {
    id: 'custom:two', name: 'Two points', tip: '', settings: [],
    asks: [{ key: 'from', ask: 'point', label: 'From', text: 'a' }, { key: 'to', ask: 'point', label: 'To', text: 'b' }],
    run: () => ({ changed: [], removed: [], added: [] }),
  };
  setCustomScripts([script]);
  const runner: PolishStepRunner = async (_p, _s, _v, ids, _t, asked) => { got = asked; return { made: [], changed: ids }; };
  const logo = pathNode('logo', [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], true, { fill: '#000000', stroke: 'none', strokeWidth: 1 });
  const p = { ...emptyProject(), nodes: [logo], mode: 'animated' as const, duration: 1 };
  const reqs: AskRequest[] = [];
  const ask = async (req: AskRequest) => { reqs.push(req); return req.ask === 'point' ? { point: { x: reqs.length * 10, y: 0 } } : null; };
  // Asked at the step: "1 of 2", "2 of 2", the first answer shown while the second is asked.
  let r = await runRecipeOn(p, { id: 'r', name: 'r', steps: [{ kind: 'polish', script: 'custom:two' }] }, { ids: [logo.id], start: 0, end: 1 }, runner, ask);
  assert.ok(r.ok);
  assert.deepEqual(got, { from: { x: 10, y: 0 }, to: { x: 20, y: 0 } });
  assert.deepEqual(reqs.map((q) => q.ask !== 'settings' && [q.label, q.progress, q.marks?.length]), [['From', [1, 2], 0], ['To', [2, 2], 1]]);
  // A recipe's own ask step (key "start") answers "from"; only "to" is asked; a force point uses "start".
  reqs.length = 0;
  r = await runRecipeOn(p, { id: 'r', name: 'r', steps: [
    { kind: 'ask', ask: 'point', key: 'start', text: 'Where?' },
    { kind: 'polish', script: 'custom:two', asked: { from: 'start' } },
    { kind: 'physics', op: 'force', preset: 'burst', where: { asked: 'start' } },
  ] }, { ids: [logo.id], start: 0, end: 1 }, runner, ask);
  assert.ok(r.ok, r.ok ? '' : r.error);
  assert.equal(reqs.length, 2, 'the ask step, then only "to"');
  assert.deepEqual(got, { from: { x: 10, y: 0 }, to: { x: 20, y: 0 } });
  const fp = p.nodes.find((n) => n.name.startsWith('Force point'))!;
  assert.deepEqual(findNode(p.nodes, fp.id)!.anchor, { x: 10, y: 0 });
  // Without anyone to ask, a script that must ask stops the recipe.
  const none = await runRecipeOn(p, { id: 'r', name: 'r', steps: [{ kind: 'polish', script: 'custom:two' }] }, { ids: [logo.id], start: 0, end: 1 }, runner);
  assert.ok(!none.ok && /answer “From”/.test(none.error));
  setCustomScripts([]);
});

test('a custom script’s asks reach the editor through its worker (describe)', async () => {
  const { workerSource } = await import('../state/scriptSandbox');
  const code = "const asks = [{ key: 'from', ask: 'point', text: 'Click' }];\nfunction run(input, h) { return h.result(); }";
  const reply = await new Promise<{ value: { asks: unknown } }>((ok) => {
    const self: { postMessage: (m: unknown) => void; onmessage?: (e: { data: unknown }) => void } = { postMessage: (m) => ok(m as { value: { asks: unknown } }) };
    new Function('self', workerSource(code))(self);
    self.onmessage!({ data: { type: 'describe', id: 1 } });
  });
  assert.deepEqual(cleanAsks(reply.value.asks), [{ key: 'from', ask: 'point', text: 'Click' }]);
});
