import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hatchLines, hersheyLines, planOrder, travelLength } from './polish/plotScripts';
import { polishScript } from './polish';
import type { PolishTarget } from './polish';
import { DEFAULT_PLOT, penFileName, planPlot, plotDxf, plotPlacement, plotSvg } from './plot/plot';
import { parseProject } from './projectFile';
import { emptyProject } from './sample';
import { pathNode, makeText } from './shapes';
import type { PathPoint, Vec } from './types';

const P = (x: number, y: number): PathPoint => ({ x, y });
const EVERYWHERE = { add: [[{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }]], sub: [] };
const sq = (x: number, y: number, s: number) => [P(x, y), P(x + s, y), P(x + s, y + s), P(x, y + s)];
const target = (id: string, points: PathPoint[], closed: boolean, o: Partial<PolishTarget> = {}): PolishTarget => ({
  id, shape: { points, closed }, filled: false, stroked: true, styleKey: 'k', order: 0, style: { fill: 'none', stroke: '#000000', strokeWidth: 1 }, ...o,
});

test('hatch: parallel lines fill a shape, inside it, spacing apart', () => {
  const lines = hatchLines(sq(0, 0, 100), 10, 0);
  assert.equal(lines.length, 10);
  for (const [a, b] of lines) { assert.equal(a.y, b.y); assert.ok(Math.abs(a.x) < 1e-6 && Math.abs(b.x - 100) < 1e-6); }
  // A concave U shape: two pieces on the rows across its gap.
  const U = [P(0, 0), P(30, 0), P(30, 60), P(70, 60), P(70, 0), P(100, 0), P(100, 100), P(0, 100)];
  assert.equal(hatchLines(U, 10, 0).length, 6 * 2 + 4);
  const r = polishScript('hatch')!.run({ lasso: EVERYWHERE, targets: [target('s', sq(0, 0, 100), true, { filled: true, stroked: false, style: { fill: '#ff0000', stroke: 'none', strokeWidth: 0 } })], values: { spacing: 10, angle: 0 }, unit: 1 });
  assert.equal(r.added.length, 10);
  assert.ok(r.added.every((a) => a.style?.stroke === '#ff0000' && a.group === 'hatch:s'));
  assert.deepEqual(r.restyled, [{ id: 's', style: { fill: 'none', stroke: '#ff0000', strokeWidth: 1 } }]);
});

test('remove hidden lines: a line behind a filled shape is cut where it is covered', () => {
  const line = target('line', [P(0, 50), P(200, 50)], false, { order: 1 });
  const cover = target('cover', sq(80, 30, 40), true, { order: 2, filled: true, occludes: true, style: { fill: '#fff', stroke: 'none', strokeWidth: 0 } });
  const r = polishScript('hidden')!.run({ lasso: EVERYWHERE, targets: [line, cover], values: {}, unit: 1 });
  const left = r.changed.find((c) => c.id === 'line')!.shape.points;
  const right = r.added[0].shape.points;
  assert.ok(Math.abs(left[left.length - 1].x - 80) < 1.5, JSON.stringify(left));
  assert.ok(Math.abs(right[0].x - 120) < 1.5, JSON.stringify(right));
  // In front of the shape: untouched.
  const front = polishScript('hidden')!.run({ lasso: EVERYWHERE, targets: [{ ...line, order: 3 }, cover], values: {}, unit: 1 });
  assert.equal(front.changed.length + front.removed.length, 0);
});

test('plot order: nearest next, entered at the nearer end, less pen-up travel', () => {
  const items = [
    { id: 'far', shape: { points: [P(1000, 0), P(1100, 0)], closed: false } },
    { id: 'near', shape: { points: [P(110, 0), P(10, 0)], closed: false } },
    { id: 'mid', shape: { points: [P(500, 0), P(600, 0)], closed: false } },
  ];
  const plan = planOrder(items, { reverse: true, reloop: true });
  assert.deepEqual(plan.map((p) => p.id), ['near', 'mid', 'far']);
  assert.equal(plan[0].turned, true, 'drawn from its nearer end');
  assert.ok(travelLength(plan.map((p) => p.shape)) < travelLength(items.map((i) => i.shape)));
  // A closed shape starts at its point nearest the pen.
  const ring = planOrder([{ id: 'r', shape: { points: sq(100, 100, 50), closed: true } }], { reverse: true, reloop: true, start: { x: 160, y: 160 } });
  assert.deepEqual([ring[0].shape.points[0].x, ring[0].shape.points[0].y], [150, 150]);
});

test('single-stroke text: letters become single lines in the text colour, where the text was', () => {
  const lines = hersheyLines('Hi', 'sans', 48, 0, 'start', 100, 200);
  assert.ok(lines.length >= 4);
  const pts = lines.flat();
  assert.ok(pts.every((p) => p.y <= 200 + 1e-6 && p.y >= 200 - 48), 'between the cap top and the baseline');
  assert.ok(Math.min(...pts.map((p) => p.x)) >= 100);
  const mid = hersheyLines('Hi', 'sans', 48, 0, 'middle', 100, 200).flat();
  assert.ok(Math.abs((Math.min(...mid.map((p) => p.x)) + Math.max(...mid.map((p) => p.x))) / 2 - 100) < 6, 'centred');
  const p = emptyProject();
  const text = makeText({ x: 100, y: 200 }, 'Title');
  text.base.fill = '#336699';
  p.nodes.push(text);
  const plan = planPlot(p, 0, { ...DEFAULT_PLOT, scale: 'actual' });
  assert.equal(plan.steps.text, 1);
  assert.deepEqual(plan.pens.map((x) => x.colour), ['#336699']);
});

test('plot: the still illustration becomes hatched, ordered pen layers on the paper', () => {
  const p = parseProject(readFileSync(new URL('../../examples/23-still-illustration.menagori.json', import.meta.url), 'utf8'));
  const r = planPlot(p, 0, DEFAULT_PLOT);
  assert.ok(r.pens.length >= 6, `${r.pens.length} pens`);
  assert.ok(r.steps.hatch >= 10);
  assert.ok(r.stats.travelAfter < r.stats.travelBefore, `${r.stats.travelBefore} → ${r.stats.travelAfter}`);
  // Everything on the paper, inside the margins.
  const all: Vec[] = r.pens.flatMap((pen) => pen.lines.flatMap((l) => l.pts));
  assert.ok(all.every((q) => q.x >= 10 - 0.6 && q.x <= 287 + 0.6 && q.y >= 10 - 0.6 && q.y <= 200 + 0.6));
  const svg = plotSvg(r, 'still');
  assert.ok(svg.includes('width="297mm"') && svg.includes('inkscape:groupmode="layer"') && svg.includes('inkscape:label="1 '));
  const dxf = plotDxf(r);
  assert.ok(dxf.startsWith('0\nSECTION') && dxf.trim().endsWith('EOF'));
  assert.equal((dxf.match(/\nPOLYLINE\n/g) ?? []).length, r.stats.lines);
  assert.ok(!dxf.includes('PAPER'), 'one file: no corner points');
  // Outline only: no hatch lines; nothing: fills without a stroke are left out.
  const outline = planPlot(p, 0, { ...DEFAULT_PLOT, fills: 'outline' });
  assert.ok(outline.stats.lines < r.stats.lines);
  const none = planPlot(p, 0, { ...DEFAULT_PLOT, fills: 'none' });
  assert.equal(none.pens.length, 1, 'only the stroked bird is left');
});

test('plot: tidy-ups count what they fix on the sketch, the project is not changed', () => {
  const p = parseProject(readFileSync(new URL('../../examples/22-sketch-to-polish.menagori.json', import.meta.url), 'utf8'));
  const before = JSON.stringify(p);
  const r = planPlot(p, 0, DEFAULT_PLOT);
  assert.ok(r.steps.duplicates >= 1 && r.steps.join >= 1 && r.steps.cleanUp >= 1, JSON.stringify(r.steps));
  assert.equal(JSON.stringify(p), before);
  // A drawing bigger than the paper at actual size says so.
  const big = emptyProject();
  big.width = 3000; big.height = 2000;
  big.nodes.push(pathNode('l', [P(0, 0), P(3000, 2000)], false, { fill: 'none', stroke: '#000', strokeWidth: 2 }));
  assert.ok(planPlot(big, 0, { ...DEFAULT_PLOT, scale: 'actual' }).notes.length === 1);
});

test('plot: the drawing turned a quarter on the paper, for plotters that take paper one way only', () => {
  // A wide drawing with a line along its top edge, from the left corner to the right.
  const p = emptyProject();
  p.width = 400; p.height = 200;
  p.nodes.push(pathNode('l', [P(0, 0), P(400, 0)], false, { fill: 'none', stroke: '#000', strokeWidth: 2 }));
  const paper = { ...DEFAULT_PLOT, paper: { w: 210, h: 297 }, margin: 10, tidy: { duplicates: false, join: false, cleanUp: false }, order: false };
  // Upright on portrait paper it is scaled down to the width; turned it fills the height.
  const up = plotPlacement(p, { ...paper, turn: 0 }), cw = plotPlacement(p, { ...paper, turn: 90 });
  assert.ok(Math.abs(up.w - 190) < 1e-6 && Math.abs(up.h - 95) < 1e-6);
  assert.ok(Math.abs(cw.w - 138.5) < 1e-6 && Math.abs(cw.h - 277) < 1e-6, `${cw.w} × ${cw.h}`);
  // Clockwise: the top edge becomes the right edge, left corner at the top.
  const line = (turn: 0 | 90 | -90) => planPlot(p, 0, { ...paper, turn }).pens[0].lines[0].pts;
  const [a, b] = line(90);
  assert.ok(Math.abs(a.x - b.x) < 1e-3 && a.x > 150 && a.y < b.y, JSON.stringify([a, b]));
  assert.ok(Math.abs(a.y - 10) < 1e-3 && Math.abs(b.y - 287) < 1e-3);
  // Anticlockwise: the top edge becomes the left edge, left corner at the bottom.
  const [c, d] = line(-90);
  assert.ok(Math.abs(c.x - d.x) < 1e-3 && c.x < 60 && c.y > d.y, JSON.stringify([c, d]));
  // At actual size the turn keeps the size: 400 px = 105.8 mm along the paper's height.
  const actual = plotPlacement(p, { ...paper, scale: 'actual', turn: 90 });
  assert.ok(Math.abs(actual.h - 400 * 25.4 / 96) < 1e-6 && actual.fits);
});

test('plot: a file per pen holds only that pen, with its number, on the same paper', () => {
  const p = parseProject(readFileSync(new URL('../../examples/23-still-illustration.menagori.json', import.meta.url), 'utf8'));
  const r = planPlot(p, 0, DEFAULT_PLOT);
  assert.ok(r.pens.length >= 2);
  let lines = 0;
  r.pens.forEach((pen, i) => {
    const dxf = plotDxf(r, i);
    lines += (dxf.match(/\nPOLYLINE\n/g) ?? []).length;
    assert.equal((dxf.match(/\nPOLYLINE\n/g) ?? []).length, pen.lines.length);
    assert.ok(dxf.includes(`\nPEN${i + 1}\n`) && !dxf.includes(`\nPEN${i === 0 ? 2 : 1}\n`));
    // The paper's corners, so every file is the same size even where the header is ignored.
    assert.ok(dxf.includes(`POINT\n8\nPAPER\n10\n0\n20\n0\n`) && dxf.includes(`POINT\n8\nPAPER\n10\n${r.width}\n20\n${r.height}\n`));
    const svg = plotSvg(r, 'still', i);
    assert.equal((svg.match(/inkscape:groupmode="layer"/g) ?? []).length, 1);
    assert.ok(svg.includes(`inkscape:label="${i + 1} ${pen.colour}"`) && svg.includes('width="297mm"'));
    assert.match(penFileName(r, i), new RegExp(`^pen${i + 1}-[0-9a-f]+$`));
  });
  assert.equal(lines, r.stats.lines);
});

test('plot: with a pen per colour, lines of different colours on each other are both kept', () => {
  const p = emptyProject();
  p.nodes.push(pathNode('a', [P(100, 100), P(500, 100)], false, { fill: 'none', stroke: '#000000', strokeWidth: 2 }));
  p.nodes.push(pathNode('b', [P(100, 100), P(500, 100)], false, { fill: 'none', stroke: '#ff0000', strokeWidth: 2 }));
  p.nodes.push(pathNode('c', [P(100, 100), P(500, 100)], false, { fill: 'none', stroke: '#ff0000', strokeWidth: 2 }));
  const r = planPlot(p, 0, DEFAULT_PLOT);
  assert.deepEqual(r.pens.map((pen) => [pen.colour, pen.lines.length]).sort(), [['#000000', 1], ['#ff0000', 1]]);
  assert.equal(r.steps.duplicates, 1, 'only the second red line is a double');
  // One pen: all three are the same line.
  assert.equal(planPlot(p, 0, { ...DEFAULT_PLOT, pens: 'one' }).stats.lines, 1);
});

test('rings whose data ends "… C … P L P Z" keep their closing curve (clean-up, plot)', () => {
  // A circle as imported SVG data, with a line of no length back to its start, plus a hole so it is compound.
  const d = 'M300 200 C300 144.77 255.23 100 200 100 C144.77 100 100 144.77 100 200 C100 255.23 144.77 300 200 300 C255.23 300 300 255.23 300 200 L300 200 Z M150 190 L250 190 L250 210 L150 210 Z';
  const p = emptyProject();
  const n = pathNode('c', [P(0, 0), P(1, 1)], true, { fill: 'none', stroke: '#000000', strokeWidth: 2 });
  n.geom = { d };
  p.nodes.push(n);
  const r = planPlot(p, 0, { ...DEFAULT_PLOT, fills: 'none' });
  const ring = r.pens[0].lines.reduce((a, b) => (b.pts.length > a.pts.length ? b : a));
  // Every point of the circle's polyline lies on the circle (in mm: centre and radius from its extremes).
  const xs = ring.pts.map((q) => q.x), ys = ring.pts.map((q) => q.y);
  const c = { x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 };
  const rad = (Math.max(...xs) - Math.min(...xs)) / 2;
  for (const q of ring.pts) assert.ok(Math.abs(Math.hypot(q.x - c.x, q.y - c.y) - rad) < rad * 0.01, `(${q.x}, ${q.y}) off the circle`);
  assert.ok(Math.abs((Math.max(...ys) - Math.min(...ys)) / 2 - rad) < rad * 0.01, 'as tall as wide');
});
