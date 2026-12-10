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

test('two ends facing each other are joined, even with a line a bit nearer (not each to that line)', () => {
  // An A: its legs' tops stop 10 px apart, with a little stroke 8 px above them.
  const left = line('l', V(100, 200), V(145, 100));
  const right = line('r', V(155, 100), V(200, 200));
  const bit = line('x', V(100, 92), V(200, 92));
  const b = gapBridges([left, right, bit], 12);
  const pair = b.find((x) => (near2(x.a, V(145, 100)) && near2(x.b, V(155, 100))) || (near2(x.a, V(155, 100)) && near2(x.b, V(145, 100))));
  assert.ok(pair, JSON.stringify(b));
});
const near2 = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01;

test('a circle drawn with a small gap closes on itself, however big Close gaps is', () => {
  const c = circle('c', 150, 150, 7, 48);
  const open: FillLine = { ...c, closed: false, pts: c.pts.slice(0, 47) }; // a ~1 px gap
  for (const gap of [4, 12, 20]) {
    const areas = buildFillAreas([box('b', 0, 0, 300, 300), open], { gap, skip: 0, artboard: board });
    const s = fillShape(areas, [areas.at(V(10, 10))])!;
    assert.equal(s.parts.length, 2, `Close gaps ${gap}: the circle is a hole`);
  }
  // A short tick does not close on itself.
  assert.equal(gapBridges([line('t', V(10, 10), V(13, 10))], 4).length, 0);
});

test('a bay cut off by a bridge goes with the area it opens onto; a hole with a narrow gap does not', () => {
  // A branch growing from a box's side, its tip 8 px from the side: the wedge between them is a bay.
  const branch = line('h', V(10, 150), V(18, 90));
  // A narrow upright (a candy cane) drawn with a hair-thin gap.
  const cane = line('k', V(200, 100), V(206, 100), V(206, 200), V(200, 200), V(200, 100.5));
  const areas = buildFillAreas([box('b', 10, 10, 290, 290), branch, cane], { gap: 10, skip: 0, artboard: board });
  const i = areas.at(V(150, 50));
  const bay = areas.at(V(12, 120));
  assert.notEqual(bay, i, 'the bay is an area of its own');
  assert.ok(areas.expand([i]).includes(bay), 'picking the big area picks the bay');
  assert.ok(areas.expand([bay]).includes(i), 'and the other way round');
  const s = fillShape(areas, [i], { tuck: 0 })!;
  assert.ok(s.rings.some((r) => r.some((p) => p.x === 10 && p.y > 140)), 'the shape covers the bay, down the side to the branch');
  assert.ok(!areas.bridges.some((b) => b.a.x === 18), 'no gap mark across the bay\'s mouth');
  // The narrow upright (a candy cane) with a hair-thin gap stays a hole.
  const cn = areas.at(V(203, 150));
  assert.notEqual(cn, i);
  assert.ok(!areas.expand([i]).includes(cn));
});

test('the fitted outline stays on the area (no curves bulging past the lines)', () => {
  // A jagged outline (a fir tree's edge): small teeth, long straight runs.
  const pts: Vec[] = [];
  for (let k = 0; k <= 40; k++) pts.push(V(20 + k * 6, k % 2 ? 40 : 46), V(23 + k * 6, k % 3 ? 30 : 44));
  pts.push(V(260, 200), V(20, 200));
  const areas = buildFillAreas([{ id: 'z', closed: true, pts }], { gap: 4, skip: 0, artboard: board });
  const r = areas.regions[areas.at(V(140, 150))];
  const s = fillShape(areas, [areas.at(V(140, 150))], { tuck: 0 })!;
  const ring = r.rings[0];
  const segD = (q: Vec, a: Vec, b: Vec) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
  };
  let worst = 0;
  for (const part of s.parts) for (let k = 0; k < part.length; k++) {
    const a = part[k], b = part[(k + 1) % part.length];
    const c1 = a.out ?? a, c2 = b.in ?? b;
    for (let j = 0; j <= 10; j++) {
      const t = j / 10, u = 1 - t;
      const q = V(u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y);
      let d = Infinity;
      for (let i = 0; i < ring.length; i++) d = Math.min(d, segD(q, ring[i], ring[(i + 1) % ring.length]));
      worst = Math.max(worst, d);
    }
  }
  assert.ok(worst <= 0.3, `strays ${worst.toFixed(2)} px from the area`);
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
