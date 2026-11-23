import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curveTolerance, findCorners, fitCurves } from './curveFit';
import { pencilToPath, pointsToD } from './pathPoints';
import { samplePath } from './widthStroke';
import type { PathPoint, Vec } from './types';

/** Largest distance from any drawn sample to the fitted path. */
function maxDeviation(drawn: Vec[], points: PathPoint[], closed: boolean): number {
  const { pts } = samplePath({ points, closed }, 0.25);
  let worst = 0;
  for (const p of drawn) {
    let best = Infinity;
    for (const q of pts) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
    worst = Math.max(worst, best);
  }
  return worst;
}

// Deterministic wobble, like a hand on a mouse.
const jitter = (i: number, a: number) => a * Math.sin(i * 12.9898) * Math.cos(i * 4.1414);

test('curve fit: a smooth sweep needs few points and stays within the tolerance', () => {
  const drawn = Array.from({ length: 200 }, (_, i) => ({ x: i * 2, y: 80 * Math.sin(i / 40) }));
  const tol = curveTolerance(50);
  const pts = fitCurves(drawn, tol);
  assert.ok(pts.length <= 6, `few points (${pts.length})`);
  assert.ok(maxDeviation(drawn, pts, false) <= tol * 1.05, 'close to what was drawn');
  assert.deepEqual({ x: pts[0].x, y: pts[0].y }, { x: 0, y: 0 });
  // Ends stay exactly where the stroke started and ended.
  const end = drawn[drawn.length - 1];
  assert.ok(Math.hypot(pts[pts.length - 1].x - end.x, pts[pts.length - 1].y - end.y) < 0.01);
});

test('curve fit: low smoothing is faithful, high smoothing is lighter', () => {
  const drawn = Array.from({ length: 300 }, (_, i) => ({ x: i * 1.5, y: 60 * Math.sin(i / 25) + jitter(i, 1.5) }));
  const fine = fitCurves(drawn, curveTolerance(0));
  const smooth = fitCurves(drawn, curveTolerance(100));
  // Within the tolerance, plus the hand's wobble (which is smoothed away).
  assert.ok(maxDeviation(drawn, fine, false) <= curveTolerance(0) + 1.5);
  assert.ok(smooth.length < fine.length, `${smooth.length} < ${fine.length}`);
});

test('curve fit: sharp turns become corners', () => {
  // A "V": down then up.
  const a = Array.from({ length: 60 }, (_, i) => ({ x: i * 2, y: i * 3 }));
  const b = Array.from({ length: 60 }, (_, i) => ({ x: 120 + i * 2, y: 180 - i * 3 }));
  const drawn = [...a, ...b];
  assert.deepEqual(findCorners(drawn, 8, (65 * Math.PI) / 180, false), [60]);
  const pts = fitCurves(drawn, curveTolerance(50));
  const tip = pts.find((p) => Math.hypot(p.x - 120, p.y - 180) < 1.5);
  assert.ok(tip, 'a point at the tip');
  // Its two sides are straight lines: no handles bending them round.
  assert.equal(pts.length, 3);
  assert.ok(!tip!.in && !tip!.out);
});

test('curve fit: a drawn circle closes into a smooth loop of a few points', () => {
  const n = 120;
  const drawn = Array.from({ length: n }, (_, i) => ({ x: 100 + 70 * Math.cos((i / n) * 2 * Math.PI) + jitter(i, 0.8), y: 100 + 70 * Math.sin((i / n) * 2 * Math.PI) + jitter(i + 7, 0.8) }));
  const tol = curveTolerance(50);
  const pts = fitCurves(drawn, tol, { closed: true });
  assert.ok(pts.length >= 2 && pts.length <= 6, `${pts.length} points`);
  assert.ok(pts.every((p) => p.in && p.out), 'smooth all round, the seam too');
  assert.ok(maxDeviation(drawn, pts, true) <= tol * 1.1);
  // The seam is smooth: the start point's handles are in line.
  const p = pts[0];
  const cross = (p.in!.x - p.x) * (p.out!.y - p.y) - (p.in!.y - p.y) * (p.out!.x - p.x);
  assert.ok(Math.abs(cross) / (Math.hypot(p.in!.x - p.x, p.in!.y - p.y) * Math.hypot(p.out!.x - p.x, p.out!.y - p.y)) < 0.05);
});

test('curve fit: a closed shape with corners starts at a corner', () => {
  // A triangle drawn as one stroke.
  const edge = (a: Vec, b: Vec) => Array.from({ length: 40 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 40, y: a.y + ((b.y - a.y) * i) / 40 }));
  const A = { x: 0, y: 0 }, B = { x: 200, y: 0 }, C = { x: 100, y: 170 };
  const drawn = [...edge(A, B), ...edge(B, C), ...edge(C, A)];
  const pts = fitCurves(drawn, curveTolerance(50), { closed: true });
  assert.equal(pts.length, 3);
  for (const c of [A, B, C]) assert.ok(pts.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 2), `corner at ${c.x},${c.y}`);
});

test('pencil: close is a choice — never, forced, or when the ends meet', () => {
  const n = 100;
  // A loop that stops 10 units short of its start.
  const drawn = Array.from({ length: n }, (_, i) => ({ x: 100 + 60 * Math.cos((i / n) * 1.97 * Math.PI), y: 100 + 60 * Math.sin((i / n) * 1.97 * Math.PI) }));
  assert.equal(pencilToPath(drawn, 'curves', 50).closed, true, 'default: within 12 closes');
  assert.equal(pencilToPath(drawn, 'curves', 50, { closeDist: 6 }).closed, false, 'a smaller close distance keeps it open');
  assert.equal(pencilToPath(drawn, 'curves', 50, { closeDist: 0 }).closed, false, '0 never closes');
  assert.equal(pencilToPath(drawn, 'curves', 50, { close: false }).closed, false);
  // Forced closed from far away: an open arc becomes a closed shape.
  const arc = drawn.slice(0, 50);
  const forced = pencilToPath(arc, 'curves', 50, { close: true });
  assert.equal(forced.closed, true);
  assert.ok(pointsToD(forced.points, true).endsWith('Z'));
  // Measured on screen: zoomed out (unit 4), 10 units is only 2.5 pixels, so it closes at 6 px.
  assert.equal(pencilToPath(drawn, 'curves', 50, { closeDist: 6, unit: 4 }).closed, true);
});
