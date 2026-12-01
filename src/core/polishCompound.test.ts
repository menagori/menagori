import { test } from 'node:test';
import assert from 'node:assert/strict';
import { polishScript } from './polish';
import type { Lasso, PolishResult, PolishTarget } from './polish';
import { foldResult, forScript, keepDirection, reverseRing, ringHoles, ringsGeom, toParts } from './polish/compound';
import { collectTargets, leftOutNote } from './polish/targets';
import type { LeftOut } from './polish/targets';
import { parseSubpaths } from './pathPoints';
import { defaultBase } from './types';
import type { SceneNode, ShapeValue } from './types';
import { emptyProject } from './sample';

const sq = (x: number, y: number, s: number, backwards = false): ShapeValue => {
  const pts = [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
  return { points: backwards ? pts.reverse() : pts, closed: true };
};
const area = (s: ShapeValue) => { let a = 0; const p = s.points; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j].x * p[i].y - p[i].x * p[j].y; return a / 2; };
const box = (x0: number, y0: number, x1: number, y1: number): Lasso => ({ add: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]], sub: [] });
const EVERYWHERE = box(-1e4, -1e4, 1e4, 1e4);
const pathNode = (id: string, d: string): SceneNode => ({ id, name: id, type: 'path', base: defaultBase({ fill: '#000000', stroke: 'none' }), anchor: { x: 0, y: 0 }, geom: { d }, tracks: {} });
const donut = (id: string, extra: Partial<PolishTarget> = {}): PolishTarget => ({ id, shape: sq(0, 0, 100), parts: toParts([sq(0, 0, 100), sq(30, 30, 40, true)]), filled: true, stroked: false, styleKey: 'a', order: 0, ...extra });

/** Runs a script the way the editor does: rings for 'each' scripts, then folded back. */
function runFolded(id: string, targets: PolishTarget[], values: Record<string, number | boolean> = {}, lasso = EVERYWHERE): { result: PolishResult; leftOut: string[] } {
  const script = polishScript(id)!;
  const prep = forScript(script, targets.map((target) => ({ target })));
  const raw = script.run({ lasso, targets: prep.found.map((f) => f.target), values, unit: 1 });
  const byId = new Map(targets.map((t) => [t.id, t]));
  return { result: foldResult(raw, prep.rings, (x) => byId.get(x)?.parts), leftOut: prep.leftOut };
}

test('ringHoles: a ring is a hole where nothing is drawn (nonzero), not just because it is inside', () => {
  assert.deepEqual(ringHoles([sq(0, 0, 100), sq(30, 30, 40, true)]), [false, true], 'runs the other way: a hole');
  assert.deepEqual(ringHoles([sq(0, 0, 100), sq(30, 30, 40)]), [false, false], 'runs the same way: filled in (nonzero)');
  assert.deepEqual(ringHoles([sq(0, 0, 100), sq(20, 20, 60, true), sq(40, 40, 20)]), [false, true, false], 'an island in a hole is not a hole');
  assert.deepEqual(ringHoles([sq(0, 0, 10), sq(50, 0, 10, true)]), [false, false], 'two parts side by side, either way round');
  assert.deepEqual(ringHoles([{ points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], closed: false }]), [false], 'an open ring is never a hole');
});

test('targets: shapes with holes or several parts come with every ring when asked, else they are left out', () => {
  const p = emptyProject();
  p.nodes = [pathNode('ring', 'M0 0 H100 V100 H0 Z M30 30 v40 h40 v-40 z'), pathNode('far', 'M900 900 H950 V950 Z M910 910 h1 v1 z')];
  const leftOut: LeftOut[] = [];
  const found = collectTargets(p, 0, { compound: true, leftOut, box: { x0: -5, y0: -5, x1: 200, y1: 200 } });
  assert.deepEqual(found.map((f) => f.target.id), ['ring'], 'outside the box: not there');
  assert.equal(leftOut.length, 0);
  const tg = found[0].target;
  assert.equal(tg.parts?.length, 2);
  assert.deepEqual(tg.parts!.map((r) => !!r.hole), [false, true]);
  assert.deepEqual(tg.shape.points, tg.parts![0].points, 'shape: the first ring that is not a hole');
  // Not asked (the plot export): left out as before, with a plain note.
  const out: LeftOut[] = [];
  assert.equal(collectTargets(p, 0, { leftOut: out }).length, 0);
  assert.deepEqual(out.map((l) => l.why), ['parts', 'parts']);
  assert.match(leftOutNote(out.slice(0, 1), 'Join ends'), /^Left out 1 shape with holes or several parts: Join ends can’t change it yet\.$/);
});

test('forScript: rings for "each", whole for "whole", left out otherwise', () => {
  const plain: PolishTarget = { id: 'p', shape: sq(200, 0, 10), filled: true, stroked: false, styleKey: 'a', order: 1 };
  const found = [{ target: donut('d') }, { target: plain }];
  const each = forScript({ parts: 'each' }, found);
  assert.deepEqual(each.found.map((f) => f.target.id), ['d~0', 'd~1', 'p']);
  assert.ok(each.found.every((f) => !f.target.parts), 'a ring target is a plain outline');
  assert.equal(each.found[1].target.occludes, false, 'a hole hides nothing');
  assert.deepEqual(each.rings.get('d~1'), { of: 'd', index: 1 });
  assert.deepEqual(forScript({ parts: 'whole' }, found).found.map((f) => f.target.id), ['d', 'p']);
  const none = forScript({}, found);
  assert.deepEqual(none.found.map((f) => f.target.id), ['p']);
  assert.deepEqual(none.leftOut, ['d']);
});

test('Round corners on a shape with a hole: both rings rounded, the hole still a hole, one change for the layer', () => {
  const { result } = runFolded('round', [donut('d')], { radius: 5, sharper: 180 });
  assert.equal(result.changed.length, 1);
  const c = result.changed[0];
  assert.equal(c.id, 'd');
  assert.equal(c.parts?.length, 2);
  assert.ok(c.parts!.every((r) => r.points.some((q) => q.radius)), 'both rings got rounded corners');
  assert.ok(area(c.parts![0]) * area(c.parts![1]) < 0, 'the rings still run opposite ways');
  assert.deepEqual(ringHoles(c.parts!), [false, true]);
});

test('a lasso round the hole changes only the hole', () => {
  const { result } = runFolded('round', [donut('d')], { radius: 5, sharper: 180 }, box(20, 20, 80, 80));
  const c = result.changed[0];
  assert.deepEqual(c.parts![0], { points: sq(0, 0, 100).points, closed: true }, 'the outside is as it was');
  assert.ok(c.parts![1].points.every((q) => q.radius), 'the hole is rounded');
});

test('foldResult: removed rings go, a layer with no ring left goes, one ring left is a plain shape, turned rings are turned back', () => {
  const rings = new Map([['d~0', { of: 'd', index: 0 }], ['d~1', { of: 'd', index: 1 }]]);
  const parts = donut('d').parts!;
  const partsOf = () => parts;
  const one = foldResult({ changed: [], removed: ['d~1'], added: [] }, rings, partsOf);
  assert.deepEqual(one.changed, [{ id: 'd', shape: { points: parts[0].points, closed: true } }], 'the hole removed: a plain square');
  assert.equal(one.changed[0].parts, undefined);
  const gone = foldResult({ changed: [], removed: ['d~0', 'd~1'], added: [] }, rings, partsOf);
  assert.deepEqual([gone.changed, gone.removed], [[], ['d']]);
  // A script that hands back the hole running the other way: it is turned back.
  const turned = foldResult({ changed: [{ id: 'd~1', shape: reverseRing(parts[1]) }], removed: [], added: [] }, rings, partsOf);
  assert.ok(area(turned.changed[0].parts![1]) < 0 === area(parts[1]) < 0);
  // Pieces made from a ring belong to the layer; plain ids pass through.
  const added = foldResult({ changed: [{ id: 'x', shape: sq(0, 0, 1) }], removed: ['y'], added: [{ from: 'd~1', shape: sq(0, 0, 2) }], restyled: [{ id: 'd~0', style: { fill: 'red' } }, { id: 'd~1', style: { stroke: 'blue' } }] }, rings, partsOf);
  assert.equal(added.added[0].from, 'd');
  assert.deepEqual(added.changed, [{ id: 'x', shape: sq(0, 0, 1) }]);
  assert.deepEqual(added.removed, ['y']);
  assert.deepEqual(added.restyled, [{ id: 'd', style: { fill: 'red', stroke: 'blue' } }]);
});

test('keepDirection and reverseRing: same look, handles swapped', () => {
  const curved: ShapeValue = { closed: true, points: [{ x: 0, y: 0, out: { x: 5, y: -5 } }, { x: 10, y: 0, in: { x: 8, y: -3 } }, { x: 5, y: 10 }] };
  const back = reverseRing(curved);
  assert.deepEqual(back.points.map((q) => [q.x, q.y]), [[5, 10], [10, 0], [0, 0]]);
  assert.deepEqual(back.points[1].out, { x: 8, y: -3 });
  assert.deepEqual(back.points[2].in, { x: 5, y: -5 });
  assert.deepEqual(reverseRing(back), curved);
  assert.deepEqual(keepDirection(curved, back).points.map((q) => [q.x, q.y]), curved.points.map((q) => [q.x, q.y]));
});

test('Clean up drops a tiny hole of a compound shape and keeps the rest', () => {
  const t = { ...donut('d'), parts: toParts([sq(0, 0, 100), sq(30, 30, 40, true), sq(80, 80, 0.5, true)]) };
  const { result } = runFolded('cleanup', [t], { min: 4 });
  assert.equal(result.changed.length, 1);
  assert.equal(result.changed[0].parts?.length, 2);
});

test('scripts that do not take compound shapes leave them out', () => {
  const { result, leftOut } = runFolded('join', [donut('d')]);
  assert.deepEqual(leftOut, ['d']);
  assert.deepEqual([result.changed.length, result.removed.length, result.added.length], [0, 0, 0]);
});

test('ringsGeom: several rings are one compound path that reads back the same; one ring is points', () => {
  const rings = [sq(0, 0, 100), sq(30, 30, 40, true)];
  const g = ringsGeom({ d: 'M0 0', transform: 'translate(5 5)' }, rings);
  assert.equal(g.points, undefined);
  assert.equal(g.transform, 'translate(5 5)', 'an imported layer keeps its transform');
  const back = parseSubpaths(g.d!)!;
  assert.deepEqual(back.map((r) => r.points.map((q) => [q.x, q.y])), rings.map((r) => r.points.map((q) => [q.x, q.y])));
  assert.deepEqual(ringHoles(back), [false, true]);
  const single = ringsGeom({ d: 'M0 0' }, [rings[0]]);
  assert.deepEqual([single.d, single.points, single.closed], [undefined, rings[0].points, true]);
  // Rounded corners are written as arcs.
  const rounded = ringsGeom({}, [{ closed: true, points: sq(0, 0, 100).points.map((q) => ({ ...q, radius: 10 })) }, sq(30, 30, 40, true)]);
  assert.match(rounded.d!, /A10 10/);
});

test('every script that takes rings keeps holes as holes (a round donut and a figure eight)', async () => {
  const { POLISH_SCRIPTS } = await import('./polish');
  const { sandboxApi } = await import('./polish/sandboxApi');
  const h = sandboxApi();
  const ring = (cx: number, cy: number, r: number, back = false): ShapeValue => (back ? reverseRing(h.circle({ x: cx, y: cy }, r)) : h.circle({ x: cx, y: cy }, r));
  const shapes: Record<string, ShapeValue[]> = {
    donut: [ring(100, 100, 80), ring(100, 100, 30, true)],
    eight: [{ closed: true, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 120 }, { x: 0, y: 120 }] }, sq(15, 15, 30, true), sq(15, 75, 30, true)],
  };
  const each = POLISH_SCRIPTS.filter((s) => s.parts === 'each');
  assert.equal(each.length, 11);
  for (const s of each) for (const [name, rings] of Object.entries(shapes)) {
    const t: PolishTarget = { id: 'c', shape: rings[0], parts: toParts(rings), filled: true, stroked: true, styleKey: 'a', order: 0 };
    const { result } = runFolded(s.id, [t]);
    assert.deepEqual(result.removed, [], `${s.id} on ${name}: the layer stays`);
    for (const c of result.changed) {
      const got = c.parts ?? [c.shape];
      assert.equal(got.length, rings.length, `${s.id} on ${name}: every ring kept`);
      assert.deepEqual(ringHoles(got), ringHoles(rings), `${s.id} on ${name}: holes stay holes`);
    }
  }
});
