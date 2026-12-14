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
  // Outline strokes turns rings into bands and Plot order may reorder them: tested on their own below.
  const each = POLISH_SCRIPTS.filter((s) => s.parts === 'each' && s.id !== 'outline' && s.id !== 'order');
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

// ---------- Phase 2: patterns, plotter and cutter scripts ----------

const filledDonut = (id = 'd', order = 1): PolishTarget => ({ ...donut(id), order, style: { fill: '#ff0000', stroke: 'none', strokeWidth: 0 } });

test('Hatch fills: no line crosses the hole of a shape with a hole', () => {
  const { result } = runFolded('hatch', [filledDonut()], { spacing: 5, angle: 0, outline: false });
  assert.ok(result.added.length > 10);
  assert.ok(result.added.every((a) => a.from === 'd'));
  const inHole = (p: { x: number; y: number }) => p.x > 30.5 && p.x < 69.5 && p.y > 30.5 && p.y < 69.5;
  for (const a of result.added) {
    const [p, q] = a.shape.points;
    for (let k = 0; k <= 10; k++) assert.ok(!inHole({ x: p.x + ((q.x - p.x) * k) / 10, y: p.y + ((q.y - p.y) * k) / 10 }), 'a line runs through the hole');
  }
  // Rows through the hole are two lines, the others one.
  assert.equal(result.added.filter((a) => a.shape.points[0].y === 52.5).length, 2);
  assert.equal(result.added.filter((a) => a.shape.points[0].y === 12.5).length, 1);
});

test('hatchLines: nonzero, like the drawing (a ring running the same way is filled, not a hole)', async () => {
  const { hatchLines } = await import('./polish/plotScripts');
  const P = (s: ShapeValue) => s.points.map((q) => ({ x: q.x, y: q.y }));
  assert.equal(hatchLines([P(sq(0, 0, 100)), P(sq(30, 30, 40, true))], 10, 0).filter((l) => l[0].y === 45).length, 2, 'hole');
  assert.equal(hatchLines([P(sq(0, 0, 100)), P(sq(30, 30, 40))], 10, 0).filter((l) => l[0].y === 45).length, 1, 'same way: filled');
});

test('Remove hidden lines: a line shows through the hole of a filled shape in front', () => {
  const line: PolishTarget = { id: 'l', shape: { points: [{ x: -20, y: 50 }, { x: 120, y: 50 }], closed: false }, filled: false, stroked: true, styleKey: 'b', order: 0, style: { fill: 'none', stroke: '#000000', strokeWidth: 1 } };
  const { result } = runFolded('hidden', [line, { ...filledDonut('d', 1), occludes: true }]);
  // Left of the shape, in the hole, right of it: three pieces.
  const pieces = [...result.changed.filter((c) => c.id === 'l').map((c) => c.shape), ...result.added.filter((a) => a.from === 'l').map((a) => a.shape)];
  assert.equal(pieces.length, 3);
  const xs = pieces.map((p) => [p.points[0].x, p.points[p.points.length - 1].x].sort((a, b) => a - b));
  assert.ok(xs.some(([a, b]) => a > 29 && a < 31.5 && b > 68.5 && b < 71), 'the part across the hole stays');
});

test('Remove hidden lines: a line drawing with several parts is cut ring by ring and stays one layer', () => {
  const front: PolishTarget = { id: 'f', shape: sq(40, -10, 20), filled: true, stroked: false, styleKey: 'a', order: 2, occludes: true };
  const rings = [sq(0, 0, 100), sq(30, 30, 40, true)];
  const lines: PolishTarget = { id: 'o', shape: rings[0], parts: toParts(rings), filled: false, stroked: true, styleKey: 'b', order: 1, style: { fill: 'none', stroke: '#000000', strokeWidth: 1 } };
  const { result } = runFolded('hidden', [lines, front]);
  assert.deepEqual(result.added, [], 'no new layers');
  const c = result.changed.find((x) => x.id === 'o')!;
  assert.equal(c.parts?.length, 2, 'the outside ring is opened where it is hidden, the inside one is as it was');
  assert.equal(c.parts![0].closed, false);
  assert.deepEqual(c.parts![1], { points: rings[1].points, closed: true });
});

test('Add bridges: a shape with a hole on its own gets bridges', () => {
  const { result } = runFolded('bridges', [filledDonut()], { width: 4, two: true });
  assert.deepEqual(result.removed, ['d']);
  assert.ok(result.added.length >= 1);
  assert.ok(result.added.every((a) => a.from === 'd'));
  assert.match(result.note ?? '', /2 bridges/);
});

test('Add bridges: a line drawing of two rings (an O) gets gaps, and stays one layer', () => {
  const rings = [sq(0, 0, 100), sq(30, 30, 40, true)];
  const o: PolishTarget = { id: 'o', shape: rings[0], parts: toParts(rings), filled: false, stroked: true, styleKey: 'b', order: 0, style: { fill: 'none', stroke: '#000000', strokeWidth: 1 } };
  const { result } = runFolded('bridges', [o], { width: 4, two: true });
  assert.deepEqual(result.added, []);
  const c = result.changed.find((x) => x.id === 'o');
  assert.ok(c?.parts && c.parts.length >= 2, 'opened rings, all in the layer');
  assert.ok(c.parts.some((r) => !r.closed));
});

test('inkPieces: a shape with a hole shows what is behind it through the hole', async () => {
  const { inkPieces } = await import('./bridges');
  const P = (s: ShapeValue) => s.points.map((q) => ({ x: q.x, y: q.y }));
  const back = { id: 'back', ring: P(sq(40, 40, 20)), ink: '#0000ff' };
  const front = { id: 'front', ring: P(sq(0, 0, 100)), rings: [P(sq(0, 0, 100)), P(sq(30, 30, 40, true))], ink: '#ff0000' };
  const inks = inkPieces([back, front]);
  const blue = inks.find((g) => g.ink === '#0000ff');
  assert.ok(blue, 'the shape behind shows through the hole');
  assert.equal(inks.find((g) => g.ink === '#ff0000')!.pieces[0].holes.length, 1);
});

test('Outline strokes on a line drawing of two rings: one filled layer of both bands', () => {
  const rings = [sq(0, 0, 100), sq(30, 30, 40, true)];
  const o: PolishTarget = { id: 'o', shape: rings[0], parts: toParts(rings), filled: false, stroked: true, styleKey: 'b', order: 0, style: { fill: 'none', stroke: '#000000', strokeWidth: 4 } };
  const { result } = runFolded('outline', [o]);
  assert.equal(result.changed.length, 1);
  assert.equal(result.changed[0].parts?.length, 2);
  assert.deepEqual(result.outlined, ['o']);
  // With a fill too: the outlines are one new layer on top, not one per ring.
  const filled = { ...o, filled: true, style: { fill: '#ff0000', stroke: '#000000', strokeWidth: 4 } };
  const r2 = runFolded('outline', [filled]).result;
  assert.equal(r2.added.length, 1);
  assert.equal(r2.added[0].outline, true);
  assert.equal(r2.added[0].parts?.length, 2);
});

test('Plot order: the rings of a layer are put in the order they are drawn', () => {
  // The second ring is near the start (0, 0), the first far away: the plan starts with the near one.
  const rings = [sq(500, 500, 10), sq(0, 0, 10)].map((r) => ({ ...r }));
  const t: PolishTarget = { id: 'o', shape: rings[0], parts: toParts(rings), filled: false, stroked: true, styleKey: 'b', order: 0, style: { fill: 'none', stroke: '#000000', strokeWidth: 1 } };
  const { result } = runFolded('order', [t]);
  assert.deepEqual(result.order, ['o']);
  const c = result.changed.find((x) => x.id === 'o')!;
  assert.equal(c.parts![0].points[0].x < 100, true, 'the near ring first');
});

test('patterns stay out of holes: Dot fill and the region of a shape with a hole', async () => {
  const { sandboxApi } = await import('./polish/sandboxApi');
  const h = sandboxApi();
  const t = filledDonut();
  const reg = h.region({ lasso: EVERYWHERE, targets: [t] });
  assert.equal(reg.inside({ x: 10, y: 10 }), true);
  assert.equal(reg.inside({ x: 50, y: 50 }), false, 'the hole');
  // Two separate shapes, one inside the other: still a hole between them (as before).
  const two = h.region({ lasso: EVERYWHERE, targets: [{ id: 'a', shape: sq(0, 0, 100), filled: true }, { id: 'b', shape: sq(30, 30, 40), filled: true }] });
  assert.equal(two.inside({ x: 50, y: 50 }), false);
  const sun = runFolded('sunflower', [t]).result;
  assert.ok(sun.added.length > 0);
  for (const a of sun.added) {
    const c = h.centroid(h.flatten(a.shape, 1));
    assert.ok(!(c.x > 31 && c.x < 69 && c.y > 31 && c.y < 69), 'a dot in the hole');
  }
});

test('Gears are not made from a ring with a hole; the plot export draws every ring', async () => {
  assert.equal(runFolded('gear', [filledDonut()]).result.added.length, 0);
  const { planPlot, DEFAULT_PLOT } = await import('./plot/plot');
  const p = emptyProject();
  p.nodes = [{ ...pathNode('ring', 'M0 0 H100 V100 H0 Z M30 30 v40 h40 v-40 z'), base: defaultBase({ fill: 'none', stroke: '#000000', strokeWidth: 1 }) }];
  const plan = planPlot(p, 0, { ...DEFAULT_PLOT, tidy: { duplicates: false, join: false, cleanUp: false } });
  assert.equal(plan.pens.reduce((n, pen) => n + pen.lines.length, 0), 2, 'both rings are plotted');
  // Hatched: lines stay out of the hole.
  const fill = emptyProject();
  fill.nodes = [pathNode('ring', 'M0 0 H100 V100 H0 Z M30 30 v40 h40 v-40 z')];
  // 100 px at actual size is 26.46 mm: rows 1 mm apart, two lines where they cross the hole (10.6 mm of it).
  const hatched = planPlot(fill, 0, { ...DEFAULT_PLOT, scale: 'actual', hatch: { spacing: 1, angle: 0, cross: false, outline: false }, tidy: { duplicates: false, join: false, cleanUp: false }, order: false });
  const lines = hatched.pens.flatMap((pen) => pen.lines);
  assert.ok(lines.length > 30, `${lines.length} lines`);
  // Where the hole's middle (50, 50) lands on the paper (the artboard is centred on it).
  const k = 25.4 / 96, hx = (hatched.width - fill.width * k) / 2 + 50 * k, hy = (hatched.height - fill.height * k) / 2 + 50 * k;
  const through = (l: { pts: { x: number; y: number }[] }) => Math.abs(l.pts[0].y - hy) < 4 && Math.min(l.pts[0].x, l.pts[1].x) < hx && Math.max(l.pts[0].x, l.pts[1].x) > hx;
  assert.ok(lines.some((l) => Math.abs(l.pts[0].y - hy) < 4), 'rows beside the hole are there');
  assert.ok(!lines.some(through), 'no line runs through the hole');
});

// ---------- Phase 3: custom scripts ----------

/** The helpers as a custom script gets them: rebuilt from their source text, like the sandbox does. */
async function sandboxHelpers() {
  const { sandboxApi } = await import('./polish/sandboxApi');
  return new Function(`const __name = (f) => f; return (${sandboxApi.toString()})();`)() as ReturnType<typeof sandboxApi>;
}
const pieceArea = (h: Awaited<ReturnType<typeof sandboxHelpers>>, list: { outer: { x: number; y: number }[]; holes: { x: number; y: number }[][] }[]) =>
  list.reduce((s, p) => s + h.area(p.outer) - p.holes.reduce((t, q) => t + h.area(q), 0), 0);

test('h.pieces: a shape as drawn, holes with their outside, islands as pieces of their own', async () => {
  const h = await sandboxHelpers();
  const one = h.pieces(donut('d'));
  assert.equal(one.length, 1);
  assert.equal(one[0].holes.length, 1);
  assert.ok(Math.abs(pieceArea(h, one) - (10000 - 1600)) < 1);
  const island = h.pieces({ shape: sq(0, 0, 100), parts: toParts([sq(0, 0, 100), sq(20, 20, 60, true), sq(40, 40, 20)]) });
  assert.deepEqual(island.map((p) => p.holes.length).sort(), [0, 1], 'the ring and the island in its hole');
  assert.equal(h.pieces({ shape: sq(0, 0, 10) }).length, 1, 'a plain shape is one piece');
});

test('h.split: a cut through a hole opens it, a cut beside it keeps it with its piece', async () => {
  const h = await sandboxHelpers();
  const d = h.pieces(donut('d'));
  const left = h.split(d, { x: 50, y: 0 }, { x: 1, y: 0 });
  assert.equal(left.length, 1);
  assert.equal(left[0].holes.length, 0, 'the hole became a notch');
  assert.ok(Math.abs(pieceArea(h, left) - (5000 - 800)) < 1);
  const right = h.split(d, { x: 20, y: 0 }, { x: -1, y: 0 });
  assert.equal(right.length, 1);
  assert.equal(right[0].holes.length, 1, 'the line misses the hole: it stays');
  assert.ok(Math.abs(pieceArea(h, right) - (8000 - 1600)) < 1);
  // A C cut across its gap: two parts.
  const C = { shape: sq(0, 0, 1), parts: toParts([{ closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 80 }, { x: 100, y: 80 }, { x: 100, y: 100 }, { x: 0, y: 100 }] }]) };
  assert.equal(h.split(h.pieces(C), { x: 50, y: 0 }, { x: -1, y: 0 }).length, 2);
});

test('h.clip: tiles of a shape with a hole add up to it, and a gap takes some away', async () => {
  const h = await sandboxHelpers();
  const d = h.pieces(donut('d'));
  const tiles = [[0, 0], [50, 0], [0, 50], [50, 50]].map(([x, y]) => [{ x: x - 1e-3 * (x ? 0 : 1) - (x ? 0 : 10), y: y - (y ? 0 : 10) }, { x: x + 50 + (x ? 10 : 0), y: y - (y ? 0 : 10) }, { x: x + 50 + (x ? 10 : 0), y: y + 50 + (y ? 10 : 0) }, { x: x - (x ? 0 : 10), y: y + 50 + (y ? 10 : 0) }]);
  const all = tiles.flatMap((t) => h.clip(d, t));
  assert.equal(all.length, 4);
  assert.ok(Math.abs(pieceArea(h, all) - 8400) < 1);
  assert.ok(pieceArea(h, tiles.flatMap((t) => h.clip(d, t, 4))) < 8400 - 100);
});

test('custom script results may carry parts: checked like shapes, shape is the first', async () => {
  const { cleanResult, cleanParts } = await import('./polish/validate');
  const ids = new Set(['d']);
  const rings = [sq(0, 0, 100), sq(30, 30, 40, true)];
  const ok = cleanResult({ changed: [{ id: 'd', shape: sq(9, 9, 9), parts: rings }], added: [{ from: 'd', parts: rings, style: { fill: '#ff0000' } }] }, ids);
  assert.ok(ok.ok);
  if (!ok.ok) return;
  assert.deepEqual(ok.value.changed[0].shape, rings[0], 'shape follows parts');
  assert.equal(ok.value.changed[0].parts?.length, 2);
  assert.equal(ok.value.added[0].parts?.length, 2);
  const one = cleanResult({ changed: [{ id: 'd', parts: [rings[0]] }] }, ids);
  assert.ok(one.ok && one.value.changed[0].parts === undefined, 'one part: a plain shape');
  const bad = cleanResult({ changed: [{ id: 'd', parts: [rings[0], { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], closed: true }] }] }, ids);
  assert.ok(!bad.ok && /parts\[1\]/.test(bad.error));
  const many = cleanResult({ added: [{ parts: Array.from({ length: 501 }, () => sq(0, 0, 1)) }] }, ids);
  assert.ok(!many.ok && /too many parts/.test(many.error));
  assert.ok(!cleanResult({ changed: [{ id: 'd', parts: [] }] }, ids).ok);
  assert.deepEqual([cleanParts('each'), cleanParts('whole'), cleanParts('all'), cleanParts(undefined)], ['each', 'whole', undefined, undefined]);
});

test('Shatter (the worked example): a shape with a hole breaks into pieces that add up to it; a piece keeps a hole wholly inside it', async () => {
  const { readFileSync } = await import('node:fs');
  const { cleanResult } = await import('./polish/validate');
  const h = await sandboxHelpers();
  const code = readFileSync(new URL('../../examples/scripts/shatter.menagori-script.json', import.meta.url), 'utf8');
  const script = new Function(JSON.parse(code).code + '\nreturn { run, settings, parts };')();
  assert.equal(script.parts, 'whole');
  const values = (v: Record<string, unknown>) => ({ ...Object.fromEntries(script.settings.map((s: { key: string; default: unknown }) => [s.key, s.default])), ...v });
  // A hole near the top-left corner: four tiles cut at 50, so the hole is wholly in one of them.
  const t: PolishTarget = { id: 'd', shape: sq(0, 0, 100), parts: toParts([sq(0, 0, 100), sq(10, 10, 20, true)]), filled: true, stroked: false, styleKey: 'a', order: 0, style: { fill: '#ff0000', stroke: 'none', strokeWidth: 0 } };
  for (const style of ['tiles', 'shards', 'cracked', 'slices']) {
    const raw = script.run({ lasso: EVERYWHERE, targets: [t], values: values({ style, count: 4 }), unit: 1 }, h);
    const clean = cleanResult(JSON.parse(JSON.stringify(raw)), new Set(['d']));
    assert.ok(clean.ok, `${style}: a valid result`);
    if (!clean.ok) return;
    const area = clean.value.added.reduce((s, a) => s + (a.parts ?? [a.shape]).reduce((u, r, k) => u + (k ? -1 : 1) * Math.abs(area2(r)), 0), 0);
    assert.ok(Math.abs(area - 9600) < 30, `${style}: pieces add up (${area.toFixed(1)})`);
    assert.deepEqual(clean.value.removed, ['d']);
    if (style === 'tiles') assert.equal(clean.value.added.filter((a) => a.parts?.length === 2).length, 1, 'the tile with the hole keeps it');
  }
});
const area2 = (s: ShapeValue) => { let a = 0; const p = s.points; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j].x * p[i].y - p[i].x * p[j].y; return a / 2; };

test('h.pieces: a filled shape\'s open parts count as closed (icons leave out the Z); unfilled, they are lines', async () => {
  const h = await sandboxHelpers();
  const open = (s: ShapeValue): ShapeValue => ({ ...s, closed: false });
  const parts = toParts([open(sq(0, 0, 10)), open(sq(20, 0, 10)), sq(40, 0, 10)]);
  const filled = h.pieces({ shape: parts[0], parts, filled: true });
  assert.equal(filled.length, 3);
  assert.ok(Math.abs(pieceArea(h, filled) - 300) < 1);
  assert.equal(h.pieces({ shape: parts[0], parts, filled: false }).length, 1, 'only the closed part is an area');
});

test('Slice cuts every part of an icon whose parts are not closed (volume-off)', () => {
  // Material Design Icons' volume-off: four parts, only the last ends with Z.
  const d = 'M12,4L9.91,6.09L12,8.18M4.27,3L3,4.27L7.73,9H3V15H7L12,20V13.27L16.25,17.53C15.58,18.04 14.83,18.46 14,18.7V20.77C15.38,20.45 16.63,19.82 17.68,18.96L19.73,21L21,19.73L12,10.73M19,12C19,12.94 18.8,13.82 18.46,14.64L19.97,16.15C20.62,14.91 21,13.5 21,12C21,7.72 18,4.14 14,3.23V5.29C16.89,6.15 19,8.83 19,12M16.5,12C16.5,10.23 15.5,8.71 14,7.97V10.18L16.45,12.63C16.5,12.43 16.5,12.21 16.5,12Z';
  const rings = parseSubpaths(d)!;
  assert.deepEqual(rings.map((r) => r.closed), [false, false, false, true]);
  const t: PolishTarget = { id: 'icon', shape: rings[0], parts: toParts(rings), filled: true, stroked: false, styleKey: 'a', order: 0 };
  const { result } = runFolded('slice', [t], { angle: 0, position: 0, gap: 0 });
  assert.deepEqual(result.removed, ['icon']);
  // Every part is there, cut or whole: the pieces span the icon from x 3 to 21.
  const xs = result.added.flatMap((a) => (a.parts ?? [a.shape]).flatMap((r) => r.points.map((p) => p.x)));
  assert.ok(Math.min(...xs) < 3.1 && Math.max(...xs) > 20.9, `${Math.min(...xs)} … ${Math.max(...xs)}`);
  assert.ok(result.added.length >= 4, `${result.added.length} pieces`);
});
