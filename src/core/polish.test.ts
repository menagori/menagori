import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POLISH_SCRIPTS, polishScript } from './polish';
import type { Lasso, PolishInput, PolishTarget } from './polish';
import { insideRuns, replaceRun, splitAtLasso, sampleShape, shapeLength } from './polish/geometry';
import type { PathPoint, ShapeValue, Vec } from './types';
import { parsePathData, pointsToD, rectPoints } from './pathPoints';

const P = (x: number, y: number, extra: Partial<PathPoint> = {}): PathPoint => ({ x, y, ...extra });
const box = (x0: number, y0: number, x1: number, y1: number): Lasso => ({ add: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]], sub: [] });
const EVERYWHERE = box(-1e4, -1e4, 1e4, 1e4);
let order = 0;
const stroke = (id: string, points: PathPoint[], closed = false, extra: Partial<PolishTarget> = {}): PolishTarget => ({ id, shape: { points, closed }, filled: false, stroked: true, styleKey: 'line', order: order++, ...extra });
const run = (id: string, targets: PolishTarget[], values: Record<string, number | boolean> = {}, lasso = EVERYWHERE) => {
  const input: PolishInput = { lasso, targets, values, unit: 1 };
  return polishScript(id)!.run(input);
};
const near = (a: Vec, b: Vec, eps = 0.05) => Math.hypot(a.x - b.x, a.y - b.y) <= eps;

test('polish: every script has a name, a tip and settings with defaults in range', () => {
  assert.equal(POLISH_SCRIPTS.length, 30);
  for (const s of POLISH_SCRIPTS) {
    assert.ok(s.name && s.tip, s.id);
    for (const st of s.settings) if (st.kind === 'number') assert.ok(st.default >= st.min && st.default <= st.max, `${s.id}.${st.key}`);
    // Nothing to work on: nothing happens (Patterns make shapes on an empty spot: for them, no lasso).
    const r = s.run({ lasso: s.makes ? { add: [], sub: [] } : EVERYWHERE, targets: [], values: {}, unit: 1 });
    assert.deepEqual([r.changed.length, r.removed.length, r.added.length], [0, 0, 0]);
  }
});

test('polish geometry: a path is split exactly at the lasso edge, and only the part inside changes', () => {
  const line: ShapeValue = { points: [P(0, 0), P(100, 0)], closed: false };
  const { shape, segIn } = splitAtLasso(line, box(30, -10, 60, 10));
  assert.deepEqual(shape.points.map((p) => p.x), [0, 30, 60, 100].map((x) => shape.points.find((p) => Math.abs(p.x - x) < 0.05)!.x));
  assert.deepEqual(segIn, [false, true, false]);
  const runs = insideRuns(segIn, false);
  assert.deepEqual(runs, [{ from: 1, to: 1, all: false }]);
  const out = replaceRun(shape, runs[0], [P(30, 0), P(45, 20), P(60, 0)]);
  assert.equal(out.points.length, 5);
  assert.deepEqual([out.points[0], out.points[4]].map((p) => [p.x, p.y]), [[0, 0], [100, 0]]);
});

test('Close corners: two ends that almost meet go to where their lines cross, keeping both directions', () => {
  // An L whose two strokes stop short of the corner at (100, 100).
  const h = stroke('h', [P(0, 100), P(92, 100)]);
  const v = stroke('v', [P(100, 0), P(100, 95)]);
  const r = run('corners', [h, v]);
  const H = r.changed.find((c) => c.id === 'h')!.shape.points;
  const V = r.changed.find((c) => c.id === 'v')!.shape.points;
  assert.ok(near(H[1], { x: 100, y: 100 }) && near(V[1], { x: 100, y: 100 }));
  assert.ok(near(H[0], { x: 0, y: 100 }) && near(V[0], { x: 100, y: 0 }), 'the other ends stay');
  // Join into one path: one stroke through the corner.
  const j = run('corners', [stroke('h', [P(0, 100), P(92, 100)]), stroke('v', [P(100, 0), P(100, 95)])], { join: true });
  assert.deepEqual(j.removed, ['v']);
  assert.equal(j.changed[0].shape.points.length, 3);
});

test('Close corners: a lone end is taken onto the nearest line (a T); far ends are left alone', () => {
  const top = stroke('top', [P(0, 0), P(200, 0)]);
  const stem = stroke('stem', [P(100, 100), P(100, 6)]);
  const r = run('corners', [top, stem]);
  const s = r.changed.find((c) => c.id === 'stem')!.shape.points;
  assert.ok(near(s[1], { x: 100, y: 0 }));
  assert.equal(r.changed.find((c) => c.id === 'top'), undefined, 'the top line is not changed');
  const far = run('corners', [top, stroke('stem', [P(100, 100), P(100, 40)])]);
  assert.equal(far.changed.length, 0);
});

test('Meet at one point: three ends go to the point nearest all three lines', () => {
  const a = stroke('a', [P(0, 0), P(48, 49)]);
  const b = stroke('b', [P(100, 0), P(52, 49)]);
  const c = stroke('c', [P(50, 100), P(50, 54)]);
  const r = run('meet', [a, b, c]);
  const ends = ['a', 'b', 'c'].map((id) => r.changed.find((x) => x.id === id)!.shape.points[1]);
  assert.ok(ends.every((e) => near(e, ends[0], 1e-6)), 'all at one point');
  assert.ok(Math.hypot(ends[0].x - 50, ends[0].y - 50) < 2, JSON.stringify(ends[0]));
});

test('Join ends: touching ends of look-alike lines become one path; a line\'s own ends close it', () => {
  const r = run('join', [stroke('a', [P(0, 0), P(50, 0)]), stroke('b', [P(51, 0), P(100, 20)])]);
  assert.deepEqual(r.removed, ['b']);
  assert.deepEqual(r.changed[0].shape.points.map((p) => [p.x, p.y]), [[0, 0], [50.5, 0], [100, 20]]);
  const other = run('join', [stroke('a', [P(0, 0), P(50, 0)]), stroke('b', [P(51, 0), P(100, 20)], false, { styleKey: 'red' })]);
  assert.equal(other.removed.length, 0, 'different looks are not joined');
  const loop = run('join', [stroke('l', [P(0, 0), P(50, 0), P(50, 50), P(1, 1)])]);
  assert.equal(loop.changed[0].shape.closed, true);
  assert.equal(loop.changed[0].shape.points.length, 3);
});

test('Remove duplicates: a stroke drawn twice keeps the longer one; a partly doubled stroke loses only that part', () => {
  const long = stroke('long', [P(0, 0), P(200, 0)]);
  const short = stroke('short', [P(20, 1.5), P(120, 1)]);
  const r = run('dupes', [long, short]);
  assert.deepEqual(r.removed, ['short']);
  assert.equal(r.changed.length, 0);
  // Half of it runs along the long one, half goes off: only the doubled half goes.
  const part = stroke('part', [P(100, 1), P(150, 1), P(150, 80)]);
  const r2 = run('dupes', [stroke('long', [P(0, 0), P(200, 0)]), part]);
  const left = r2.changed.find((c) => c.id === 'part')!.shape;
  assert.ok(shapeLength(left) > 70 && shapeLength(left) < 90, String(shapeLength(left)));
  assert.ok(left.points.every((p) => p.y >= -0.5));
  // Filled shapes and strokes far apart are left alone.
  assert.equal(run('dupes', [long, stroke('far', [P(0, 30), P(200, 30)])]).removed.length, 0);
  assert.equal(run('dupes', [long, stroke('f', [P(20, 1), P(120, 1)], false, { filled: true })]).removed.length, 0);
  // Outside the lasso: nothing.
  assert.equal(run('dupes', [long, short], {}, box(300, -10, 400, 10)).removed.length, 0);
});

test('Remove duplicates: a stroke that goes back over itself loses the second pass', () => {
  const back = stroke('back', [P(0, 0), P(100, 0), P(20, 1)]);
  const r = run('dupes', [back]);
  const s = r.changed.find((c) => c.id === 'back')!.shape;
  assert.ok(shapeLength(s) < 110, String(shapeLength(s)));
});

test('Remove Béziers, Sharpen and Round corners change only points inside the lasso', () => {
  const curve = stroke('c', [P(0, 0, { out: P(30, -40) }), P(100, 0, { in: P(70, -40), out: P(130, 40) }), P(200, 0, { in: P(170, 40) })]);
  const r = run('nobezier', [curve], {}, box(-10, -100, 90, 100));
  const pts = r.changed[0].shape.points;
  // The first segment, up to the lasso edge at x = 90, is straight now; the rest is still curved.
  assert.ok(!pts[0].out);
  assert.ok(pts.some((p) => p.x > 100 && (p.in || p.out)));
  const zig = stroke('z', [P(0, 0), P(50, 50), P(100, 0), P(150, 50)]);
  const rounded = run('round', [zig], { radius: 10 }, box(25, 25, 75, 75)).changed[0].shape.points;
  assert.equal(rounded[1].radius, 10);
  assert.equal(rounded[2].radius, undefined, 'outside the lasso');
  const sharp = run('sharpen', [stroke('s', rounded)]).changed[0].shape.points;
  assert.ok(sharp.every((p) => !p.radius));
});

/** Farthest a drawn outline gets from the other (both ways), sampling what the renderer draws. */
function drawnGap(a: ShapeValue, b: ShapeValue): number {
  const drawn = (s: ShapeValue) => sampleShape(parsePathData(pointsToD(s.points, s.closed))!, 0.5).map((x) => x.p);
  const A = drawn(a), B = drawn(b);
  const far = (X: Vec[], Y: Vec[]) => Math.max(...X.map((p) => Math.min(...Y.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))));
  return Math.max(far(A, B), far(B, A));
}

test('Radius to arcs and Arcs to radius: look the same, and go back and forth', () => {
  const rect: ShapeValue = { points: rectPoints(0, 0, 200, 100, 20), closed: true };
  const arcs = run('radius2arc', [stroke('r', rect.points, true)]).changed[0].shape;
  assert.equal(arcs.points.length, 8);
  assert.ok(arcs.points.every((p) => !p.radius && (p.in || p.out)));
  assert.ok(drawnGap(rect, arcs) < 0.1, `radius to arcs moved ${drawnGap(rect, arcs)}`);
  const back = run('arc2radius', [stroke('r', arcs.points, true)]).changed[0].shape;
  assert.equal(back.points.length, 4);
  assert.ok(back.points.every((p) => p.radius === 20 && !p.in && !p.out));
  assert.ok(near(back.points[0], { x: 0, y: 0 }));
  assert.ok(drawnGap(rect, back) < 0.1);

  // Corners so big they meet (a stadium), a sharp corner over 120° (two arc pieces), an open path.
  const stadium: ShapeValue = { points: rectPoints(0, 0, 200, 100, 80), closed: true };
  const zig: ShapeValue = { points: [P(0, 0), P(100, 0, { radius: 15 }), P(10, 30, { radius: 6 }), P(120, 60)], closed: false };
  for (const s of [stadium, zig]) {
    const a = run('radius2arc', [stroke('s', s.points, s.closed)]).changed[0].shape;
    assert.ok(a.points.every((p) => !p.radius));
    assert.ok(drawnGap(s, a) < 0.1, `to arcs moved ${drawnGap(s, a)}`);
    const b = run('arc2radius', [stroke('s', a.points, a.closed)]).changed[0].shape;
    assert.equal(b.points.length, s.points.length);
    assert.ok(drawnGap(s, b) < 0.1, `back moved ${drawnGap(s, b)}`);
  }

  // Only inside the lasso; a rounded neighbour that touches a converted corner goes along.
  const part = run('radius2arc', [stroke('r', rect.points, true)], {}, box(-10, -10, 10, 10)).changed[0].shape;
  assert.equal(part.points.length, 5);
  assert.ok(drawnGap(rect, part) < 0.1);
  const meet = run('radius2arc', [stroke('s', stadium.points, true)], {}, box(-10, -10, 10, 10)).changed[0].shape;
  // The corner touching it is converted along; the far ones keep a radius, the size they are drawn at.
  assert.deepEqual(meet.points.filter((p) => p.radius).map((p) => p.radius), [50, 50]);
  assert.ok(drawnGap(stadium, meet) < 0.1);

  // A curve that is not an arc, or an arc that does not meet its lines smoothly, stays.
  const kink = stroke('k', [P(0, 0), P(50, 0, { out: P(80, 0), in: P(30, 0) }), P(100, 50, { in: P(100, 20) }), P(100, 100)]);
  assert.equal(run('arc2radius', [kink]).changed.length, 0);
  const notTangent = stroke('n', [P(0, 10), P(50, 0, { out: P(77.61, 0) }), P(100, 50, { in: P(100, 22.39) }), P(100, 100)]);
  assert.equal(run('arc2radius', [notTangent]).changed.length, 0);
});

test('Outline strokes: a stroke becomes the filled shape it covers', () => {
  const look = (stroke: string, width: number, fill = 'none') => ({ style: { fill, stroke, strokeWidth: width }, filled: fill !== 'none', line: { cap: 'butt' as const, join: 'miter' as const } });
  const line = stroke('l', [P(0, 0), P(100, 0)], false, look('#ff0000', 10));
  const r = run('outline', [line]);
  assert.deepEqual(r.outlined, ['l']);
  const o = r.changed[0].shape;
  assert.ok(o.closed);
  const ys = o.points.map((p) => p.y), xs = o.points.map((p) => p.x);
  assert.ok(Math.abs(Math.min(...ys) + 5) < 0.05 && Math.abs(Math.max(...ys) - 5) < 0.05, 'as wide as the stroke');
  assert.ok(Math.abs(Math.min(...xs)) < 0.05 && Math.abs(Math.max(...xs) - 100) < 0.05, 'butt ends stop at the ends');
  assert.deepEqual(r.restyled, [{ id: 'l', style: { fill: '#ff0000', stroke: 'none', strokeWidth: 0 } }]);

  // A filled shape keeps its fill; its outline is a new layer above it.
  const sq = stroke('s', rectPoints(0, 0, 50, 50), true, look('#0000ff', 4, '#ffff00'));
  const f = run('outline', [sq]);
  assert.equal(f.changed.length, 0);
  assert.equal(f.added.length, 1);
  assert.ok(f.added[0].outline && f.added[0].style?.fill === '#0000ff');
  assert.deepEqual(f.restyled, [{ id: 's', style: { stroke: 'none', strokeWidth: 0 } }]);

  // Only strokes wholly inside the lasso; dashed and inside strokes are left alone (and said so).
  assert.equal(run('outline', [line], {}, box(-10, -10, 50, 10)).outlined!.length, 0);
  const dashed = stroke('d', [P(0, 0), P(100, 0)], false, { ...look('#000', 2), line: { cap: 'round', join: 'round', dashed: true } });
  const inner = stroke('i', rectPoints(0, 0, 50, 50), true, { ...look('#000', 2), line: { cap: 'round', join: 'round', align: 'inside' } });
  const skip = run('outline', [dashed, inner]);
  assert.equal(skip.outlined!.length, 0);
  assert.match(skip.note ?? '', /2 dashed/);
  // No stroke: nothing to do.
  assert.equal(run('outline', [stroke('n', [P(0, 0), P(9, 9)], false, look('none', 0, '#000'))]).outlined!.length, 0);
});

test('Straighten, Smooth, Lines & arcs and Clean up', () => {
  // A wobbly, nearly straight line becomes one straight, level line.
  const wobble = stroke('w', Array.from({ length: 12 }, (_, i) => P(i * 20, 100 + (i % 2) * 1.5)));
  const s = run('straighten', [wobble]).changed[0].shape.points;
  assert.equal(s.length, 2);
  assert.equal(s[0].y, s[1].y);
  // Smooth: a jagged stroke gets fewer points, its ends stay.
  const jag = stroke('j', Array.from({ length: 40 }, (_, i) => P(i * 5, 50 + 30 * Math.sin(i / 6) + (i % 2))));
  const sm = run('smooth', [jag]).changed[0].shape.points;
  assert.ok(sm.length < 15, String(sm.length));
  assert.ok(near(sm[0], jag.shape.points[0]) && near(sm[sm.length - 1], jag.shape.points[39]));
  // Lines & arcs on a wobbly straight line: one line.
  const la = run('linesarcs', [stroke('w', wobble.shape.points)]).changed[0].shape.points;
  assert.ok(la.length <= 3, String(la.length));
  // Clean up: a speck goes, doubled points merge.
  const r = run('cleanup', [stroke('speck', [P(0, 0), P(1, 1)]), stroke('dbl', [P(0, 10), P(50, 10), P(50.2, 10), P(100, 10)])]);
  assert.deepEqual(r.removed, ['speck']);
  assert.equal(r.changed[0].shape.points.length, 3);
});

test('Snap to angles: lines turn to the nearest allowed direction and stay joined', () => {
  const dirOf = (a: Vec, b: Vec) => ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 180;
  const offStep = (d: number, step: number) => Math.min(d % step, step - (d % step), Math.abs(180 - d));
  // A wonky zigzag at step 30: every line ends on 0, 30, 60, 90, 120 or 150 and the points stay joined.
  const zig = stroke('z', [P(0, 0), P(50, 27), P(95, 5), P(120, 70), P(190, 66)]);
  const z = run('angles', [zig], { step: 30 }).changed[0].shape.points;
  assert.equal(z.length, 5);
  for (let i = 0; i < 4; i++) assert.ok(offStep(dirOf(z[i], z[i + 1]), 30) < 1e-4, `segment ${i}: ${dirOf(z[i], z[i + 1])}`);
  assert.ok(z.every((p, i) => Math.hypot(p.x - zig.shape.points[i].x, p.y - zig.shape.points[i].y) < 20), 'points move only a little');
  // A skewed quadrilateral at step 90 becomes a rectangle (closed, all four sides).
  const quad = stroke('q', [P(0, 0), P(100, 4), P(103, 60), P(-2, 57)], true);
  const q = run('angles', [quad], { step: 90 }).changed[0].shape.points;
  for (let i = 0; i < 4; i++) assert.ok(offStep(dirOf(q[i], q[(i + 1) % 4]), 90) < 1e-4);
  // Only within: a line 20° off is left alone at 10°.
  assert.equal(run('angles', [stroke('l', [P(0, 0), P(100, 36)])], { step: 90, within: 10 }).changed.length, 0);
  // A triangle can't be level and upright without losing a side: left as it is, and said so.
  const tri = run('angles', [stroke('t', [P(0, 0), P(100, 10), P(40, 90)], true)], { step: 90 });
  assert.equal(tri.changed.length, 0);
  assert.match(tri.note ?? '', /left as it is/);
  // With a lasso, the part outside does not move.
  const long = stroke('m', [P(0, 0), P(100, 0), P(200, 20), P(300, 20)]);
  const m = run('angles', [long], { step: 90 }, box(150, -50, 400, 100)).changed[0].shape.points;
  assert.ok(near(m[0], { x: 0, y: 0 }) && near(m[1], { x: 100, y: 0 }));
  const last = m[m.length - 1], prev = m[m.length - 2];
  assert.ok(Math.abs(last.y - prev.y) < 1e-6, 'the line inside is level');
});

test('Merge points: close points of different shapes go to one spot; a line\'s own points only with Same line too', () => {
  // Two squares whose corners nearly touch, and a line passing by with a middle point near them.
  const a = stroke('a', [P(0, 0), P(50, 0), P(50, 50), P(0, 50)], true);
  const b = stroke('b', [P(53, 52), P(100, 52), P(100, 100), P(53, 100)], true);
  const l = stroke('l', [P(0, 120), P(49, 49), P(0, 200)]);
  const r = run('merge', [a, b, l], { range: 6 });
  const A = r.changed.find((c) => c.id === 'a')!.shape.points, B = r.changed.find((c) => c.id === 'b')!.shape.points, L = r.changed.find((c) => c.id === 'l')!.shape.points;
  assert.ok(near(A[2], B[0], 1e-9) && near(A[2], L[1], 1e-9), 'all three on one spot');
  assert.ok(near(A[2], { x: 152 / 3, y: 151 / 3 }), JSON.stringify(A[2]));
  assert.ok(near(A[0], { x: 0, y: 0 }) && near(B[2], { x: 100, y: 100 }), 'far points stay');
  assert.equal(r.note, 'Merged 1 spot.');
  // Far apart: nothing.
  assert.equal(run('merge', [a, b], { range: 2 }).changed.length, 0);
  // A line's own close points: left alone, unless Same line too (then they become one point).
  const dense = stroke('d', [P(0, 0), P(2, 0), P(4, 0), P(40, 0)]);
  assert.equal(run('merge', [dense], { range: 3 }).changed.length, 0);
  const d = run('merge', [dense], { range: 3, same: true }).changed[0].shape.points;
  assert.ok(d.length < 4 && near(d[d.length - 1], { x: 40, y: 0 }), JSON.stringify(d));
  // Seeded, not chained: a long run of close points is not pulled into one spot.
  const row = Array.from({ length: 20 }, (_, i) => stroke(`p${i}`, [P(i * 4, 0), P(i * 4, 30)]));
  const spots = new Set(run('merge', row, { range: 5 }).changed.map((c) => `${c.shape.points[0].x.toFixed(2)}`));
  assert.ok(spots.size >= 5, String(spots.size));
  // Only inside the lasso.
  const lassoed = run('merge', [a, b, l], { range: 6 }, box(-10, -10, 10, 10));
  assert.equal(lassoed.changed.length, 0);
});

test('polish: a 500-stroke sketch runs in reasonable time', () => {
  const targets: PolishTarget[] = [];
  for (let i = 0; i < 500; i++) {
    const x = (i % 25) * 30, y = Math.floor(i / 25) * 30;
    targets.push(stroke(`s${i}`, Array.from({ length: 12 }, (_, k) => P(x + k * 2, y + Math.sin(k + i) * 3))));
  }
  for (const id of ['dupes', 'corners', 'smooth']) {
    const t0 = performance.now();
    run(id, targets);
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `${id}: ${ms.toFixed(0)} ms`);
  }
  assert.ok(sampleShape(targets[0].shape, 1).length > 10);
});

import { readFileSync } from 'node:fs';
import { parseProject } from './projectFile';
import { drawList } from './drawList';
import { applyMat, layerMatrices } from './worldPoints';
import { walk } from './tree';

test('polish: the sketch example has something for every script to fix', () => {
  const p = parseProject(readFileSync(new URL('../../examples/22-sketch-to-polish.menagori.json', import.meta.url), 'utf8'));
  assert.equal(p.mode, 'still');
  const mats = layerMatrices(drawList(p, 0).items);
  const targets: PolishTarget[] = [];
  walk(p.nodes, (n) => {
    if (n.type !== 'path' || !n.geom.points) return;
    const m = mats.get(n.id)!.world;
    const map = (q: Vec) => applyMat(m, q);
    targets.push({
      id: n.id, filled: n.base.fill !== 'none', stroked: true, styleKey: `${n.base.stroke}|${n.base.strokeWidth}`, order: targets.length,
      shape: { closed: !!n.geom.closed, points: n.geom.points.map((q) => ({ ...q, ...map(q), ...(q.in ? { in: map(q.in) } : {}), ...(q.out ? { out: map(q.out) } : {}) })) },
    });
  });
  const name = (id: string | undefined) => p.nodes.find((n) => n.id === id)?.name;
  const changes = (id: string, values = {}) => { const r = polishScript(id)!.run({ lasso: EVERYWHERE, targets, values, unit: 1 }); return [...r.changed.map((c) => c.id), ...r.removed, ...r.added.map((a) => a.from)].map(name); };
  assert.ok(changes('corners').includes('wall left') && changes('corners').includes('door top'));
  assert.ok(changes('meet').includes('roof left'));
  assert.deepEqual(changes('dupes'), ['ridge again']);
  assert.ok(changes('cleanup').includes('speck'));
  assert.ok(changes('join').includes('ground right'));
  assert.ok(changes('straighten').includes('sill'));
  assert.ok(changes('sharpen').includes('window'));
  assert.ok(changes('nobezier').includes('window'));
});

test('polish: the scripts showcase has a before and after for every script', async () => {
  const { scriptsShowcase } = await import('../showcases/makeScriptsShowcase');
  const p = scriptsShowcase();
  const cells = p.nodes.filter((n) => n.type === 'group');
  assert.deepEqual(cells.map((c) => c.name), POLISH_SCRIPTS.map((s) => s.name));
  for (const c of cells) {
    const [before, after] = ['before', 'after'].map((k) => c.children!.find((n) => n.type === 'group' && n.name === k)!);
    assert.ok(before.children!.length && after.children!.length, c.name);
  }
});
