import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePathData, pencilToPath, pointsBBox, pointsToD, polygonPoints, rectPoints, simplify, starPoints } from './pathPoints';

test('square without radius is straight lines', () => {
  assert.equal(pointsToD(rectPoints(0, 0, 10, 10), true), 'M0 0 L10 0 L10 10 L0 10 L0 0 Z');
});

test('rounded rectangle uses arcs and clamps big radii', () => {
  const d = pointsToD(rectPoints(0, 0, 100, 50, 10), true);
  assert.match(d, /^M10 0 L90 0 A10 10 0 0 1 100 10/);
  assert.equal((d.match(/A/g) ?? []).length, 4);
  // A radius larger than the shape is limited to half the shortest side.
  const big = pointsToD(rectPoints(0, 0, 100, 50, 999), true);
  assert.match(big, /A25 25 0 0 1/);
});

test('open path keeps end points sharp; arrows add heads', () => {
  const d = pointsToD([{ x: 0, y: 0, radius: 5 }, { x: 10, y: 0, radius: 5 }, { x: 10, y: 10, radius: 5 }], false);
  assert.match(d, /^M0 0 L5 0 A5 5 0 0 1 10 5 L10 10$/);
  const arrow = pointsToD([{ x: 0, y: 0 }, { x: 100, y: 0 }], false, 'end', 2);
  assert.match(arrow, /M0 0 L100 0 M92 4\.8 L100 0 L92 -4\.8/);
});

test('handles make cubic curves', () => {
  const d = pointsToD([{ x: 0, y: 0, out: { x: 5, y: -5 } }, { x: 10, y: 0, in: { x: 5, y: 5 } }], false);
  assert.equal(d, 'M0 0 C5 -5 5 5 10 0');
});

test('polygon and star have the right point counts', () => {
  assert.equal(polygonPoints(0, 0, 10, 10, 6).length, 6);
  assert.equal(starPoints(0, 0, 10, 10, 5, 0.5).length, 10);
  const bb = pointsBBox(rectPoints(5, 5, 20, 10));
  assert.deepEqual(bb, { x: 5, y: 5, width: 20, height: 10 });
});

test('pencil: simplify, curves and radius modes, auto-close', () => {
  const line = Array.from({ length: 50 }, (_, i) => ({ x: i, y: 0.1 * Math.sin(i) }));
  assert.equal(simplify(line, 1).length, 2);
  const circle = Array.from({ length: 60 }, (_, i) => ({ x: 50 + 40 * Math.cos((i / 59) * 2 * Math.PI), y: 50 + 40 * Math.sin((i / 59) * 2 * Math.PI) }));
  const curves = pencilToPath(circle, 'curves', 50);
  assert.equal(curves.closed, true);
  assert.ok(curves.points.every((p) => p.in && p.out));
  const rounded = pencilToPath(circle, 'radius', 50);
  assert.ok(rounded.points.every((p) => (p.radius ?? 0) > 0 && !p.in));
});

test('path data import', () => {
  const tri = parsePathData('M60 84 L74 26 L108 70 Z')!;
  assert.equal(tri.closed, true);
  assert.equal(tri.points.length, 3);
  const rel = parsePathData('m10 10 h20 v20 h-20 z')!;
  assert.deepEqual(rel.points.map((p) => [p.x, p.y]), [[10, 10], [30, 10], [30, 30], [10, 30]]);
  const curve = parsePathData('M0 0 C5 -5 5 5 10 0 S20 5 20 0')!;
  assert.deepEqual(curve.points[1].in, { x: 5, y: 5 });
  assert.deepEqual(curve.points[1].out, { x: 15, y: -5 });
  const q = parsePathData('M0 0 Q 15 15 30 0')!;
  assert.deepEqual(q.points[0].out, { x: 10, y: 10 });
  assert.equal(parsePathData('M0 0 A5 5 0 0 1 10 10')!.points.length, 3); // arcs import too (a half circle, two pieces)
  assert.equal(parsePathData('M0 0 L1 1 Z M5 5 L6 6 Z'), null);
  // Round trip: points → d → points gives the same shape.
  const back = parsePathData(pointsToD(curve.points, false))!;
  assert.deepEqual(back.points, curve.points);
});

test('pencil on a grid: snaps to the grid and only uses 0/45/90/135° lines', async () => {
  const { gridPath } = await import('./pathPoints');
  // A wobbly, slightly tilted square, drawn by hand.
  const wobble = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Array.from({ length: 20 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 20 + Math.sin(i) * 2, y: a.y + ((b.y - a.y) * i) / 20 + Math.cos(i) * 2 }));
  const raw = [...wobble({ x: 41, y: 38 }, { x: 203, y: 44 }), ...wobble({ x: 203, y: 44 }, { x: 198, y: 199 }), ...wobble({ x: 198, y: 199 }, { x: 38, y: 202 }), ...wobble({ x: 38, y: 202 }, { x: 42, y: 41 })];
  const { points, closed } = gridPath(raw, 20);
  assert.equal(closed, true);
  assert.deepEqual(points, [{ x: 40, y: 40 }, { x: 200, y: 40 }, { x: 200, y: 200 }, { x: 40, y: 200 }]);
  // A slanted stroke becomes a 45° line.
  const diag = gridPath(Array.from({ length: 30 }, (_, i) => ({ x: 10 + i * 5, y: 12 + i * 4.4 })), 20);
  const [a, b] = diag.points;
  assert.equal(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  for (const p of [...points, ...diag.points]) { assert.equal(p.x % 20, 0); assert.equal(p.y % 20, 0); }
});

test('grid pencil is stable while drawing: fixed corners never move, the end stays near the pointer', async () => {
  const { gridPath } = await import('./pathPoints');
  // An L-ish stroke with hand wobble: right, then down-right diagonal, then down.
  const raw: { x: number; y: number }[] = [];
  for (let i = 0; i <= 40; i++) raw.push({ x: 40 + i * 4, y: 40 + Math.sin(i * 0.9) * 4 });
  for (let i = 1; i <= 30; i++) raw.push({ x: 200 + i * 3, y: 40 + i * 3 + Math.cos(i) * 3 });
  for (let i = 1; i <= 30; i++) raw.push({ x: 290 + Math.sin(i) * 4, y: 130 + i * 4 });
  let fixed: { x: number; y: number }[] = [];
  for (let k = 2; k <= raw.length; k++) {
    const r = gridPath(raw.slice(0, k), 20);
    const corners = r.points.slice(0, -1);
    // Every corner fixed earlier is still there, in the same place.
    assert.deepEqual(corners.slice(0, fixed.length), fixed, `stable at ${k}`);
    fixed = corners.length > fixed.length ? corners : fixed;
    // The end point is the grid point on the guide closest to the pointer.
    const tip = r.points[r.points.length - 1];
    const p = raw[k - 1];
    assert.ok(Math.hypot(tip.x - p.x, tip.y - p.y) < 20 * 1.3, `tip near pointer at ${k}`);
  }
  const final = gridPath(raw, 20).points;
  for (let i = 1; i < final.length; i++) {
    const dx = final[i].x - final[i - 1].x, dy = final[i].y - final[i - 1].y;
    assert.ok(dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy), 'only 0/45/90/135° segments');
  }
  assert.equal(final.length, 4);
});

test('pencil keys: Space places a point, Backspace removes the last one (grid)', async () => {
  const { gridPath } = await import('./pathPoints');
  const line = (a: [number, number], b: [number, number], n = 12) => Array.from({ length: n + 1 }, (_, i) => ({ x: a[0] + ((b[0] - a[0]) * i) / n, y: a[1] + ((b[1] - a[1]) * i) / n }));
  // Right 100, Space, then down 100.
  const ev = [...line([0, 0], [100, 0]), 'corner' as const, ...line([100, 0], [100, 100]).slice(1)];
  assert.deepEqual(gridPath(ev, 20).points, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]);
  // A corner placed with Space in the middle of a straight run is kept as a point.
  const mid = [...line([0, 0], [60, 0]), 'corner' as const, ...line([60, 0], [120, 0]).slice(1)];
  assert.equal(gridPath(mid, 20).points.length, 2, 'straight runs still merge');
  // Backspace removes the corner: the line now goes from the start straight to the pointer's guide.
  const undone = [...ev, 'undo' as const, { x: 100, y: 100 }];
  const r = gridPath(undone, 20);
  assert.deepEqual(r.points[0], { x: 0, y: 0 });
  assert.deepEqual(r.points[r.points.length - 1], { x: 100, y: 100 });
  assert.equal(r.points.length, 2, 'one diagonal from the start to the pointer');
});

test('pencil keys: freehand Space makes a sharp corner, Backspace erases back to it', async () => {
  const { pencilToPath, strokeSegments } = await import('./pathPoints');
  const arc = Array.from({ length: 30 }, (_, i) => ({ x: i * 4, y: Math.sin(i / 5) * 20 }));
  const arc2 = Array.from({ length: 30 }, (_, i) => ({ x: 116 + Math.sin(i / 5) * 20, y: i * 4 }));
  const ev = [...arc, 'corner' as const, ...arc2];
  assert.equal(strokeSegments(ev).length, 2);
  const res = pencilToPath(ev, 'curves', 40);
  const corner = res.points.find((p) => Math.abs(p.x - arc[arc.length - 1].x) < 0.01 && Math.abs(p.y - arc[arc.length - 1].y) < 0.01);
  assert.ok(corner, 'the placed point is kept exactly');
  // A corner: whatever handles it has on each side do not line up.
  const c = corner!;
  if (c.in && c.out) {
    const a = Math.atan2(c.in.y - c.y, c.in.x - c.x), b = Math.atan2(c.out.y - c.y, c.out.x - c.x);
    const d = Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    assert.ok(d > 0.3, `handles not in line (${d.toFixed(2)})`);
  }
  // First Backspace erases the second part, second removes the placed point.
  assert.equal(strokeSegments([...ev, 'undo']).flat().length, arc.length + 1);
  assert.equal(strokeSegments([...ev, 'undo', 'undo']).length, 1);
});
