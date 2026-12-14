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
  assert.equal(scriptFromFile('{"menagori-recipe":1}'), null);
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

test('path data: every part read, one part as parsePathData', async () => {
  const { parseSubpaths, parsePathData } = await import('./pathPoints');
  const ring = 'M0 0 H10 V10 H0 Z M3 3 h4 v4 h-4 z';
  const parts = parseSubpaths(ring)!;
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[1].points.map((p) => [p.x, p.y]), [[3, 3], [7, 3], [7, 7], [3, 7]]);
  assert.ok(parts.every((p) => p.closed));
  assert.equal(parsePathData(ring), null, 'several parts: not one outline');
  assert.deepEqual(parsePathData('M0 0 L10 0 L10 10 Z'), parseSubpaths('M0 0 L10 0 L10 10 Z')![0]);
  // A relative move after Z starts from the start of the part before.
  assert.deepEqual(parseSubpaths('M5 5 l10 0 l0 10 z m1 1 l2 0')![1].points.map((p) => [p.x, p.y]), [[6, 6], [8, 6]]);
});

test('polish reads imported path data; parts and holes are left out with a note unless asked for', async () => {
  const { emptyProject } = await import('./sample');
  const { defaultBase } = await import('./types');
  const { collectTargets, leftOutNote } = await import('./polish/targets');
  type LeftOut = import('./polish/targets').LeftOut;
  const p = emptyProject();
  const node = (id: string, d: string, transform?: string) => ({ id, name: id, type: 'path' as const, base: defaultBase({ fill: '#000000', stroke: 'none' }), anchor: { x: 0, y: 0 }, geom: { d, ...(transform ? { transform } : {}) }, tracks: {} });
  p.nodes = [node('one', 'M0 0 L10 0 L10 10 Z', 'translate(100 0)'), node('ring', 'M0 0 H10 V10 H0 Z M3 3 h4 v4 h-4 z'), node('far', 'M900 900 H950 V950 Z M910 910 h1 v1 z')];
  const leftOut: LeftOut[] = [];
  const found = collectTargets(p, 0, { leftOut, box: { x0: -5, y0: -5, x1: 200, y1: 200 } });
  assert.deepEqual(found.map((f) => f.target.id), ['one']);
  assert.deepEqual(found[0].target.shape.points.map((q) => [q.x, q.y]), [[100, 0], [110, 0], [110, 10]], 'in artboard coordinates, its transform included');
  assert.deepEqual(leftOut, [{ id: 'ring', why: 'parts' }], 'outside the box: not counted');
  assert.match(leftOutNote(leftOut), /1 shape with holes or several parts: Polish can’t change it yet/);
  assert.equal(leftOutNote([]), '');
});

test('custom scripts can add shapes that copy nothing', async () => {
  const fresh = cleanResult({ added: [{ shape: { points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }], closed: true }, style: { fill: '#ff0000' }, group: 'dots' }] }, new Set());
  assert.ok(fresh.ok);
  if (fresh.ok) assert.deepEqual(fresh.value.added, [{ shape: { points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }], closed: true }, style: { fill: '#ff0000' }, group: 'dots' }]);
  const wrong = cleanResult({ added: [{ from: 'nobody', shape: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } }] }, new Set());
  assert.ok(!wrong.ok && /from/.test(wrong.error), 'a from must still be a target');
  const h = new Function(`const __name = (f) => f; return (${sandboxApi.toString()})();`)() as ReturnType<typeof sandboxApi>;
  const c = h.circle({ x: 10, y: 10 }, 5);
  assert.ok(c.closed && c.points.length === 4 && c.points[0].y === 5 && c.points[1].x === 15);
  assert.deepEqual(h.rect(1, 2, 3, 4).points, [{ x: 1, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 6 }, { x: 1, y: 6 }]);
  assert.equal(h.polygon({ x: 0, y: 0 }, 10, 5, 0.5).points.length, 10, 'a five-pointed star');
  const { applyResult } = await import('./polish/targets');
  const base = { shape: { points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], closed: false }, filled: false, stroked: true, styleKey: '', occludes: false };
  const out = applyResult([{ ...base, id: 'a', order: 1 }, { ...base, id: 'b', order: 7 }], { changed: [], removed: [], added: [{ shape: c, style: { fill: '#000000' } }] }, () => 'n');
  assert.ok(out[2].order > 7, 'in front of everything');
});
