import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFillAreas, fillLinesFromScene, fillPlacement, fillShape, gapBridges } from './fillArea';
import type { FillLine } from './fillArea';
import { ringArea } from './arrangement';
import { sceneLinesWithIds } from './extendTrim';
import { emptyProject } from './sample';
import { pathNode } from './shapes';
import type { SceneNode, Vec } from './types';

const V = (x: number, y: number): Vec => ({ x, y });
const box = (id: string, x0: number, y0: number, x1: number, y1: number): FillLine => ({ id, closed: true, pts: [V(x0, y0), V(x1, y0), V(x1, y1), V(x0, y1)] });
const line = (id: string, ...pts: Vec[]): FillLine => ({ id, closed: false, pts });
const circle = (id: string, cx: number, cy: number, r: number, n = 64): FillLine => ({
  id, closed: true, pts: Array.from({ length: n }, (_, i) => V(cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI))),
});
const board = { width: 400, height: 300 };
/** The filled area of a shape (outsides minus holes). */
const areaOf = (rings: Vec[][]) => rings.reduce((s, r) => s + ringArea(r), 0);
const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol, `${a} is not near ${b}`);

test('a closed square fills; the shape follows it and knows its layer', () => {
  const areas = buildFillAreas([box('sq', 0, 0, 100, 100)], { gap: 4, skip: 6, artboard: board });
  const i = areas.at(V(50, 50));
  assert.ok(i >= 0);
  const s = fillShape(areas, [i], { tuck: 0 })!;
  near(areaOf(s.rings), 10000, 1);
  assert.deepEqual(s.ids, ['sq']);
  assert.equal(s.edge, false);
  assert.equal(s.parts.length, 1);
});

test('tuck grows the shape a hair so it slides under its neighbours', () => {
  const areas = buildFillAreas([box('sq', 0, 0, 100, 100)], { gap: 4, skip: 6, artboard: board });
  const s = fillShape(areas, [areas.at(V(50, 50))], { tuck: 0.5 })!;
  near(areaOf(s.rings), 101 * 101, 2);
});

test('a 3 px gap is closed with Close gaps 4, and runs out to the artboard edge with 2', () => {
  // Away from the artboard's edge (it would close the gap itself).
  const open = line('l', V(53, 50), V(150, 50), V(150, 150), V(50, 150), V(50, 50));
  const shut = buildFillAreas([open], { gap: 4, skip: 6, artboard: board });
  assert.equal(shut.bridges.length, 1);
  near(areaOf(fillShape(shut, [shut.at(V(100, 100))], { tuck: 0 })!.rings), 10000, 10);
  const leaky = buildFillAreas([open], { gap: 2, skip: 6, artboard: board });
  const s = fillShape(leaky, [leaky.at(V(100, 100))], { tuck: 0 })!;
  assert.equal(s.edge, true);
  near(areaOf(s.rings), 400 * 300, 1);
});

test('a T whose stem stops short: the stem carried on closes it', () => {
  const lines = [box('b', 0, 0, 100, 100), line('stem', V(50, 0), V(50, 97))];
  const areas = buildFillAreas(lines, { gap: 4, skip: 6, artboard: board });
  const left = areas.at(V(25, 50)), right = areas.at(V(75, 50));
  assert.notEqual(left, right);
  near(areaOf(fillShape(areas, [left], { tuck: 0 })!.rings), 5000, 5);
  // The bridge runs straight down from the stem's end.
  assert.equal(areas.bridges.length, 1);
  near(areas.bridges[0].b.x, 50, 1e-6);
  const loose = buildFillAreas(lines, { gap: 2, skip: 6, artboard: board });
  assert.equal(loose.at(V(25, 50)), loose.at(V(75, 50)));
});

test('two ends that nearly meet are joined end to end', () => {
  const b = gapBridges([line('a', V(0, 0), V(50, 0)), line('b', V(53, 1), V(100, 50))], 4);
  assert.equal(b.length, 1);
  assert.deepEqual([b[0].a, b[0].b], [V(50, 0), V(53, 1)]);
});

test('an end that already touches gets no bridge; Close gaps 0 bridges nothing real', () => {
  assert.equal(gapBridges([box('b', 0, 0, 100, 100), line('s', V(50, 0), V(50, 100))], 4).length, 0);
  assert.equal(gapBridges([box('b', 0, 0, 100, 100), line('s', V(50, 0), V(50, 97))], 0).length, 0);
});

test('a dot inside is filled over below Skip small bits, and is a hole above it', () => {
  const lines = [box('b', 0, 0, 100, 100), circle('dot', 50, 50, 2)];
  const skipped = buildFillAreas(lines, { gap: 4, skip: 6, artboard: board });
  const s = fillShape(skipped, [skipped.at(V(20, 20))], { tuck: 0 })!;
  assert.equal(s.rings.length, 1);
  near(areaOf(s.rings), 10000, 1);
  const kept = buildFillAreas(lines, { gap: 4, skip: 3, artboard: board });
  const h = fillShape(kept, [kept.at(V(20, 20))], { tuck: 0 })!;
  assert.equal(h.rings.length, 2);
  near(areaOf(h.rings), 10000 - Math.PI * 4, 0.2);
});

test('a click inside a small circle fills the circle; a stroke from outside into it fills the big area only', () => {
  const areas = buildFillAreas([box('b', 0, 0, 100, 100), circle('eye', 50, 50, 2)], { gap: 4, skip: 6, artboard: board });
  const eye = fillShape(areas, [areas.at(V(50, 50))], { tuck: 0 })!;
  near(areaOf(eye.rings), Math.PI * 4, 0.3);
  assert.deepEqual(eye.ids, ['eye']);
  const picked = [areas.at(V(20, 20)), ...areas.along(V(20, 20), V(50, 50))];
  assert.equal(new Set(picked).size, 2);
  const s = fillShape(areas, picked, { tuck: 0 })!;
  assert.equal(s.rings.length, 1);
  near(areaOf(s.rings), 10000, 1);
});

test('small round holes are never lost (a circle can fit to two points)', () => {
  // Same-size circles that only differ in where their outline starts: each must stay a hole.
  for (let k = 0; k < 12; k++) {
    const c = circle('c', 150, 150, 6, 48);
    const turn = k * 4;
    const ring = { ...c, pts: [...c.pts.slice(turn), ...c.pts.slice(0, turn)] };
    const areas = buildFillAreas([box('b', 0, 0, 300, 300), ring], { gap: 4, skip: 6 / 2, artboard: board });
    const s = fillShape(areas, [areas.at(V(10, 10))])!;
    assert.equal(s.parts.length, 2, `start ${turn}: ${s.parts.length} parts`);
    assert.equal(s.parts.length, s.rings.length);
  }
});

test('rings inside rings give holes', () => {
  const areas = buildFillAreas([box('o', 0, 0, 100, 100), box('i', 30, 30, 70, 70)], { gap: 4, skip: 6, artboard: board });
  const s = fillShape(areas, [areas.at(V(10, 10))], { tuck: 0 })!;
  assert.equal(s.rings.length, 2);
  near(areaOf(s.rings), 10000 - 1600, 1);
  // Inside the hole is an area of its own.
  near(areaOf(fillShape(areas, [areas.at(V(50, 50))], { tuck: 0 })!.rings), 1600, 1);
});

test('open space fills to the artboard edge, around the drawing', () => {
  const areas = buildFillAreas([box('sq', 100, 100, 200, 200)], { gap: 4, skip: 6, artboard: board });
  const s = fillShape(areas, [areas.at(V(10, 10))], { tuck: 0 })!;
  assert.equal(s.edge, true);
  near(areaOf(s.rings), 400 * 300 - 10000, 1);
  // Outside the artboard and every line: nothing.
  assert.equal(areas.at(V(-10, -10)), -1);
});

test('a stroke across three areas gives one shape without the lines between them', () => {
  const lines = [box('b', 0, 0, 300, 100), line('v1', V(100, 0), V(100, 100)), line('v2', V(200, 0), V(200, 100))];
  const areas = buildFillAreas(lines, { gap: 4, skip: 6, artboard: board });
  const start = areas.at(V(50, 50));
  const picked = [start, ...areas.along(V(50, 50), V(250, 50))];
  assert.equal(new Set(picked).size, 3);
  const s = fillShape(areas, picked, { tuck: 0 })!;
  assert.equal(s.rings.length, 1);
  near(areaOf(s.rings), 30000, 1);
  assert.deepEqual(new Set(s.ids), new Set(['b', 'v1', 'v2']));
});

test('a fast stroke does not jump over a narrow area', () => {
  const lines = [box('b', 0, 0, 300, 100), line('v1', V(100, 0), V(100, 100)), line('v2', V(100.5, 0), V(100.5, 100))];
  const areas = buildFillAreas(lines, { gap: 0, skip: 0, artboard: board });
  const narrow = areas.at(V(100.25, 50));
  assert.ok(narrow >= 0);
  assert.ok(areas.along(V(50, 50), V(250, 50)).includes(narrow));
});

test('curves come back as a few smooth points', () => {
  const areas = buildFillAreas([circle('c', 150, 150, 50, 256)], { gap: 4, skip: 6, artboard: board });
  const s = fillShape(areas, [areas.at(V(150, 150))], { tuck: 0 })!;
  assert.ok(s.parts[0].length <= 12, `${s.parts[0].length} points`);
  assert.ok(s.parts[0].some((p) => p.in || p.out));
  near(areaOf(s.rings), Math.PI * 2500, 5);
});

test('scene lines: layers with their ids, transforms applied, a filled open line counts as closed', () => {
  const p = emptyProject();
  const sq = pathNode('Square', [V(0, 0), V(100, 0), V(100, 100), V(0, 100)], true, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  sq.base.x += 50;
  const cup = pathNode('Cup', [V(200, 0), V(200, 100), V(300, 100), V(300, 0)], false, { fill: '#f00', stroke: 'none', strokeWidth: 0 });
  p.nodes.push(sq, cup);
  const lines = fillLinesFromScene(sceneLinesWithIds(p, 0, null));
  assert.deepEqual(lines.map((l) => [l.id, l.closed]), [[sq.id, true], [cup.id, true]]);
  const areas = buildFillAreas(lines, { gap: 4, skip: 6, artboard: { width: p.width, height: p.height } });
  // The square moved 50 to the right.
  const i = areas.at(V(140, 50));
  assert.deepEqual(areas.regions[i].ids, [sq.id]);
  assert.equal(areas.at(V(25, 50)), areas.at(V(5, 400 - 5)));
  assert.deepEqual(areas.regions[areas.at(V(250, 50))].ids, [cup.id]);
});

test('placement: in the deepest group of its lines, below the lowest of them, never above the scope', () => {
  const n = (id: string, children?: SceneNode[]) => ({ id, children } as SceneNode);
  const roots = [n('c'), n('G', [n('x'), n('a'), n('H', [n('b')])]), n('d')];
  assert.deepEqual(fillPlacement(roots, ['a', 'b'], null), { parentId: 'G', index: 1 });
  assert.deepEqual(fillPlacement(roots, ['b'], null), { parentId: 'H', index: 0 });
  assert.deepEqual(fillPlacement(roots, ['d', 'b'], null), { parentId: null, index: 1 });
  assert.deepEqual(fillPlacement(roots, [], 'G'), { parentId: 'G', index: 0 });
  assert.deepEqual(fillPlacement(roots, ['d'], 'G'), { parentId: 'G', index: 0 });
});

test('big line art: building the areas stays fast, picking is instant', () => {
  // 50 wavy lines across and 50 down, 100 segments each: 10 000 segments, 2 500 areas.
  const lines: FillLine[] = [];
  for (let k = 0; k < 50; k++) {
    lines.push(line(`h${k}`, ...Array.from({ length: 101 }, (_, i) => V(i * 8, 4 + k * 16 + 3 * Math.sin(i / 3 + k)))));
    lines.push(line(`v${k}`, ...Array.from({ length: 101 }, (_, i) => V(4 + k * 16 + 3 * Math.sin(i / 4 + k), i * 8))));
  }
  const t0 = performance.now();
  const areas = buildFillAreas(lines, { gap: 4, skip: 6, artboard: { width: 800, height: 800 } });
  const built = performance.now() - t0;
  const t1 = performance.now();
  for (let k = 0; k < 100; k++) areas.at(V(10 + k * 7, 10 + k * 7));
  const picked = (performance.now() - t1) / 100;
  console.log(`fill areas: ${areas.regions.length} areas built in ${built.toFixed(0)} ms, a pick ${picked.toFixed(2)} ms`);
  assert.ok(areas.regions.length > 2400);
  assert.ok(built < 500, `built in ${built} ms`);
  assert.ok(picked < 5, `a pick took ${picked} ms`);
});
