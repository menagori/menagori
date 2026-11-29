import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sandboxApi } from './polish/sandboxApi';
import { PATTERN_SCRIPTS, dotFill, gears, maze, stainedGlass, starburst, sunflower } from './polish/patternScripts';
import { DEFAULT_GROUPS, POLISH_SCRIPTS } from './polish';
import type { PolishInput, PolishTarget } from './polish';
import type { ShapeValue } from './types';

const h = sandboxApi();
const square = (x: number, y: number, s: number): ShapeValue => h.rect(x, y, s, s);
const target = (id: string, shape: ShapeValue, fill = '#cc3300'): PolishTarget => ({ id, shape, style: { fill, stroke: 'none', strokeWidth: 1 }, filled: true, stroked: false, styleKey: fill, order: 0 });
const lassoOf = (x: number, y: number, s: number) => ({ add: [[{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]], sub: [] });
const input = (targets: PolishTarget[], values: Record<string, number | boolean | string> = {}, lasso = lassoOf(0, 0, 200)): PolishInput => ({
  lasso, targets, values, unit: 1, size: 1, area: h.bounds(lasso.add.flat()),
});
/** Settings with their defaults, as the editor passes them. */
const withDefaults = (s: (typeof PATTERN_SCRIPTS)[number], values: Record<string, number | boolean | string> = {}) => ({ ...Object.fromEntries(s.settings.map((x) => [x.key, x.default])), ...values });
const middleOf = (sh: ShapeValue) => h.centroid(sh.points);

test('patterns are built-in scripts in their own group', () => {
  for (const s of PATTERN_SCRIPTS) assert.ok(POLISH_SCRIPTS.includes(s), s.id);
  assert.deepEqual(DEFAULT_GROUPS.find((g) => g.id === 'patterns')?.items, ['dots', 'maze', 'sunflower', 'starburst', 'glass', 'gear']);
  assert.equal(new Set(POLISH_SCRIPTS.map((s) => s.id)).size, POLISH_SCRIPTS.length, 'ids are unique');
});

test('Dot fill: dots in the lasso, in the first shape’s colour, the same each run', () => {
  const run = () => dotFill.run(input([], withDefaults(dotFill, { jitter: true }), lassoOf(0, 0, 100)));
  const r = run();
  assert.ok(r.added.length > 20);
  for (const a of r.added) assert.ok(h.inside(lassoOf(-3, -3, 106), middleOf(a.shape)));
  assert.equal(r.added[0].style?.fill, '#000000', 'black with nothing there');
  assert.deepEqual(run(), r, 'the same Variation gives the same dots');
  const red = dotFill.run(input([target('a', square(10, 10, 20))], withDefaults(dotFill), lassoOf(0, 0, 100)));
  assert.equal(red.added[0].style?.fill, '#cc3300');
});

test('Maze, Sunflower, Starburst, Stained glass: inside the selected shapes, not the whole lasso', () => {
  const shape = square(50, 50, 80);
  const inShape = (p: { x: number; y: number }) => p.x >= 49 && p.x <= 131 && p.y >= 49 && p.y <= 131;
  for (const s of [maze, sunflower, starburst, stainedGlass]) {
    const r = s.run(input([target('a', shape)], withDefaults(s)));
    assert.ok(r.added.length > 3, `${s.id} made something`);
    // Dots sit with their middle inside (an edge dot may stick out by its radius); other shapes stay inside.
    for (const a of r.added) for (const p of s === sunflower ? [middleOf(a.shape)] : a.shape.points) assert.ok(inShape(p), `${s.id}: ${p.x},${p.y} in the shape`);
    assert.deepEqual(s.run(input([target('a', shape)], withDefaults(s))), r, `${s.id} is the same each run`);
    assert.deepEqual(r.removed, []);
  }
});

test('patterns fill the lasso when there are no shapes, and leave holes in a shape with one inside', () => {
  const r = sunflower.run(input([], withDefaults(sunflower), lassoOf(0, 0, 100)));
  assert.ok(r.added.length > 20);
  const ring = [target('outer', square(0, 0, 200)), target('hole', square(60, 60, 80))];
  const m = maze.run(input(ring, withDefaults(maze)));
  for (const a of m.added) {
    const mid = h.lerp(a.shape.points[0], a.shape.points[1], 0.5);
    assert.ok(!(mid.x > 62 && mid.x < 138 && mid.y > 62 && mid.y < 138), 'no walls inside the hole');
  }
});

test('Gears: one gear per circle (not on squares or ellipses), in its place', () => {
  const targets = [
    target('c1', h.circle({ x: 50, y: 50 }, 40)), target('c2', h.circle({ x: 150, y: 50 }, 35)), target('c3', h.circle({ x: 100, y: 150 }, 45)),
    target('sq', square(0, 120, 40)), target('el', h.circle({ x: 170, y: 170 }, 20, 10)),
  ];
  const r = gears.run(input(targets, withDefaults(gears)));
  assert.deepEqual(r.removed, ['c1', 'c2', 'c3']);
  const outlines = r.added.filter((a) => a.shape.points.length > 8);
  assert.equal(outlines.length, 3);
  for (const a of outlines) {
    const c = targets.find((t) => t.id === a.from)!;
    const at = h.circleOf(c.shape)!;
    const far = Math.max(...a.shape.points.map((p) => h.dist(p, at.c)));
    assert.ok(Math.abs(far - at.r) < 0.5, 'the teeth reach the circle');
  }
  assert.equal(r.added.filter((a) => a.style?.fill === '#ffffff').length, 3, 'a hole in each');
  const kept = gears.run(input(targets, withDefaults(gears, { keep: true, bore: 0 })));
  assert.deepEqual(kept.removed, []);
  assert.equal(kept.added.length, 3);
  const none = gears.run(input([target('sq', square(0, 0, 40))], withDefaults(gears)));
  assert.equal(none.added.length, 0);
  assert.match(none.note ?? '', /No circles/);
});

test('patterns fill in their defaults (the editor passes only the settings that were changed)', () => {
  const circles = [target('c1', h.circle({ x: 60, y: 60 }, 50)), target('c2', h.circle({ x: 160, y: 60 }, 40))];
  const g = gears.run(input(circles));
  assert.equal(g.removed.length, 2);
  for (const a of g.added) assert.ok(a.shape.points.length >= 4 && a.shape.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  for (const s of PATTERN_SCRIPTS.filter((x) => x !== gears)) {
    const r = s.run(input([target('a', square(20, 20, 150))]));
    assert.ok(r.added.length > 3 && r.added.every((a) => a.shape.points.every((p) => Number.isFinite(p.x))), s.id);
  }
});

test('helpers: the copy custom scripts get has the same names and works', () => {
  const copy = new Function(`const __name = (f) => f; return (${sandboxApi.toString()})();`)() as ReturnType<typeof sandboxApi>;
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(h).sort());
  const cells = copy.voronoi([{ x: 25, y: 50 }, { x: 75, y: 50 }], { x: 0, y: 0, width: 100, height: 100 });
  assert.equal(Math.round(copy.area(cells[0])), 5000);
  const reg = copy.region({ lasso: lassoOf(0, 0, 100), targets: [], area: { x: 0, y: 0, width: 100, height: 100 } });
  assert.ok(Math.abs(reg.middle.x - 50) < 1 && Math.abs(copy.edge(reg, reg.middle, 0) - 50) < 1.5);
  const a = copy.random(3), b = copy.random(3);
  assert.equal(a(), b());
  assert.equal(copy.grid({ x: 0, y: 0, width: 100, height: 100 }, 10).length, 100);
  assert.ok(copy.circleOf(copy.circle({ x: 0, y: 0 }, 10)));
  assert.equal(copy.circleOf(copy.polygon({ x: 0, y: 0 }, 10, 6)), null);
});
