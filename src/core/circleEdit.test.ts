import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circlesOf, moveCircle, resizeCircle } from './circleEdit';
import { arcHandles, segmentArc } from './arcEdit';
import type { PathPoint, ShapeValue } from './types';

const near = (a: number, b: number, tol = 0.05) => Math.abs(a - b) <= tol;

/** An L with a rounded inside turn drawn as an arc: (0,100) → (0,20) ⌒ (20,0) → (100,0). */
function elbow(): ShapeValue {
  const h = arcHandles({ x: 0, y: 20 }, { x: 20, y: 0 }, Math.PI / 2)!;
  const pts: PathPoint[] = [{ x: 0, y: 100 }, { x: 0, y: 20, out: h.out }, { x: 20, y: 0, in: h.in }, { x: 100, y: 0 }];
  return { points: pts, closed: false };
}

test('rounded corners: found with their circle; resize sets the radius (up to what fits); move moves the corner', () => {
  const sq: ShapeValue = { points: [{ x: 0, y: 0, radius: 10 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], closed: true };
  const [c] = circlesOf(sq);
  assert.equal(c.kind, 'corner');
  assert.ok(near(c.center.x, 10) && near(c.center.y, 10) && near(c.r, 10), JSON.stringify(c));
  assert.equal(resizeCircle(sq, c, 30).points[0].radius, 30);
  assert.equal(resizeCircle(sq, c, 500).points[0].radius, 50); // half the side is the most that fits
  const moved = moveCircle(sq, c, { x: 5, y: 3 });
  const c2 = circlesOf(moved)[0];
  assert.ok(near(c2.center.x, 15, 0.1) && near(c2.center.y, 13, 0.1), JSON.stringify(c2.center));
});

test('an arc between two lines grows staying tangent to both (its ends slide along them)', () => {
  const s = elbow();
  const [a] = circlesOf(s);
  assert.equal(a.kind, 'arc');
  assert.ok(near(a.center.x, 20) && near(a.center.y, 20) && near(a.r, 20), JSON.stringify(a));
  const big = resizeCircle(s, a, 40);
  assert.deepEqual([big.points[1].x, big.points[1].y, big.points[2].x, big.points[2].y], [0, 40, 40, 0]);
  const info = segmentArc(big.points, 1)!;
  assert.ok(near(info.center!.x, 40) && near(info.center!.y, 40) && near(info.r, 40), JSON.stringify(info));
  // The lines are still lines, from the same far points.
  assert.deepEqual([big.points[0], big.points[3]], [{ x: 0, y: 100 }, { x: 100, y: 0 }]);
});

test('an arc with a sharp corner at one end keeps that end where it is', () => {
  const s = elbow();
  s.points.push({ x: 100, y: 50 }); // a corner after the line: irrelevant to the arc
  // Make the arc's end at (20, 0) a corner: the next line turns away from it.
  s.points[3] = { x: 20, y: 80 };
  const [a] = circlesOf(s);
  const out = resizeCircle(s, a, 30);
  assert.deepEqual([out.points[2].x, out.points[2].y], [20, 0]);
  assert.equal(out.points[1].x, 0); // slid along its line
  const info = segmentArc(out.points, 1)!;
  assert.ok(near(info.r, 30, 0.1), JSON.stringify(info));
});

test('moving an arc moves its points; the lines next to it stay joined', () => {
  const s = elbow();
  const [a] = circlesOf(s);
  const m = moveCircle(s, a, { x: 10, y: 5 });
  assert.deepEqual([m.points[1].x, m.points[1].y, m.points[2].x, m.points[2].y], [10, 25, 30, 5]);
  assert.deepEqual(m.points[0], s.points[0]);
  assert.ok(near(circlesOf(m)[0].center.x, 30) && near(circlesOf(m)[0].center.y, 25));
});

test('a circle made of arcs is one circle: resizing keeps its centre, moving moves it all', () => {
  const pts: PathPoint[] = [];
  const N = 4, cx = 50, cy = 50, r = 20;
  for (let k = 0; k < N; k++) pts.push({ x: cx + r * Math.cos((k * Math.PI) / 2), y: cy + r * Math.sin((k * Math.PI) / 2) });
  for (let k = 0; k < N; k++) { const h = arcHandles(pts[k], pts[(k + 1) % N], Math.PI / 2)!; pts[k].out = h.out; pts[(k + 1) % N].in = h.in; }
  const s: ShapeValue = { points: pts, closed: true };
  const items = circlesOf(s);
  assert.equal(items.length, 1);
  const c = items[0];
  assert.ok(c.kind === 'arc' && c.whole);
  const big = circlesOf(resizeCircle(s, c, 35))[0];
  assert.ok(near(big.center.x, 50) && near(big.center.y, 50) && near(big.r, 35), JSON.stringify(big));
  const moved = circlesOf(moveCircle(s, c, { x: -10, y: 0 }))[0];
  assert.ok(near(moved.center.x, 40) && near(moved.r, 20));
});
