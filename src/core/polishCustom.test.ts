import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCode, cleanResult, cleanSettings, scriptFromFile, scriptToFile } from './polish/validate';
import { sandboxApi } from './polish/sandboxApi';
import { defaultLayout, fitLayout } from './polish/recipes';

const ids = new Set(['a', 'b']);

test('custom script results: rebuilt from known fields, foreign ids and bad numbers refused', () => {
  const ok = cleanResult({
    changed: [{ id: 'a', shape: { points: [{ x: 1, y: 2, extra: 'x', out: { x: 3, y: 4 } }, { x: 5, y: 5 }, { x: 0, y: 9 }], closed: true }, junk: 1 }],
    removed: ['b'],
    added: [{ from: 'a', shape: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, style: { fill: 'red', stroke: 'javascript:alert(1)', strokeWidth: 2 }, group: 'G' }],
    note: 'done',
    order: ['zzz'],
  }, ids);
  assert.ok(ok.ok);
  if (!ok.ok) return;
  assert.deepEqual(ok.value.changed, [{ id: 'a', shape: { points: [{ x: 1, y: 2, out: { x: 3, y: 4 } }, { x: 5, y: 5 }, { x: 0, y: 9 }], closed: true } }]);
  const dot = cleanResult({ changed: [{ id: 'a', shape: { points: [{ x: 1, y: 1 }, { x: 2, y: 2 }], closed: true } }] }, ids);
  assert.ok(!dot.ok && /3 points/.test(dot.error), 'a closed shape of 2 points is refused');
  assert.deepEqual(ok.value.removed, ['b']);
  assert.deepEqual(ok.value.added[0].style, { fill: 'red', strokeWidth: 2 });
  assert.equal(ok.value.note, 'done');
  assert.equal('order' in ok.value, false);
  assert.ok(cleanResult(null, ids).ok, 'nothing to change');
  const foreign = cleanResult({ removed: ['someone-else'] }, ids);
  assert.ok(!foreign.ok && /removed\[0\]/.test(foreign.error));
  const nan = cleanResult({ changed: [{ id: 'a', shape: { points: [{ x: NaN, y: 1 }, { x: 0, y: 0 }] } }] }, ids);
  assert.ok(!nan.ok && /finite/.test(nan.error));
  const huge = cleanResult({ changed: [{ id: 'a', shape: { points: new Array(200_001).fill({ x: 0, y: 0 }) } }] }, ids);
  assert.ok(!huge.ok && /too many/.test(huge.error));
  assert.ok(!cleanResult(5, ids).ok);
});

test('custom script settings: bad entries left out, defaults kept in range', () => {
  const s = cleanSettings([
    { key: 'tol', label: 'Tolerance', kind: 'number', unit: 'px', min: 0, max: 10, default: 50, tip: 't' },
    { key: 'tol', kind: 'toggle' },
    { key: 'bad key!', kind: 'toggle' },
    { key: 'on', kind: 'toggle', default: true },
    { key: 'mode', kind: 'choice', options: [{ value: 'a', label: 'A' }, 3], default: 'zz' },
    { key: 'x', kind: 'number', min: 5, max: 1 },
  ]);
  assert.deepEqual(s.map((x) => x.key), ['tol', 'on', 'mode']);
  assert.equal((s[0] as { default: number }).default, 10);
  assert.equal((s[2] as { default: string }).default, 'a');
  assert.deepEqual(cleanSettings('nope'), []);
});

test('custom script code and files', () => {
  assert.equal(checkCode('function run(){}'), null);
  assert.match(checkCode('import ("x")')!, /import/);
  const back = scriptFromFile(scriptToFile({ name: 'Mine', tip: 'does it', code: 'function run(){}' }));
  assert.deepEqual(back, { name: 'Mine', tip: 'does it', code: 'function run(){}' });
  assert.equal(scriptFromFile('{"velori-recipe":1}'), null);
});

test('sandbox helpers work on their own (they are copied into the sandbox as text)', () => {
  // Rebuild from source text, as the sandbox does: nothing outside the function may be used.
  const h = new Function(`const __name = (f) => f; return (${sandboxApi.toString()})();`)() as ReturnType<typeof sandboxApi>;
  assert.equal(h.dist({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  const line = Array.from({ length: 11 }, (_, i) => ({ x: i, y: i % 2 ? 0.01 : 0 }));
  assert.deepEqual(h.simplify(line, 0.1), [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  const curve = h.flatten({ points: [{ x: 0, y: 0, out: { x: 0, y: 10 } }, { x: 10, y: 0, in: { x: 10, y: 10 } }], closed: false }, 1);
  assert.ok(curve.length > 10 && curve[curve.length - 1].x === 10);
  assert.ok(h.inside({ add: [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]], sub: [] }, { x: 5, y: 5 }));
  assert.deepEqual(h.toShape([{ x: 0, y: 0 }, { x: 1.234, y: 0 }, { x: 0, y: 0 }], true), { points: [{ x: 0, y: 0 }, { x: 1.23, y: 0 }], closed: true });
  assert.equal(h.smooth([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]).length, 6);
  assert.equal(Math.round(h.length({ points: [{ x: 0, y: 0 }, { x: 3, y: 4 }], closed: false })), 5);
});

test('polish layout: custom scripts go to My scripts', () => {
  const defaults = [{ id: 'tidy', name: 'Tidy up', items: ['a'] }, { id: 'recipes', name: 'My recipes', items: [] }];
  const fit = fitLayout(defaultLayout(defaults), defaults, ['a', 'custom:1'], ['recipe:1']);
  assert.deepEqual(fit.groups.map((g) => [g.id, g.items]), [['tidy', ['a']], ['recipes', ['recipe:1']], ['scripts', ['custom:1']]]);
  assert.equal(fit.groups[2].name, 'My scripts');
});
