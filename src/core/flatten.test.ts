import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashPolylines, ellipsePath, fillFans, flatten, parsePathD, polylineLength, rectPath, strokeTriangles, trimPolylines } from './flatten';
import type { Vec } from './types';

/** Is p inside any of the triangles? */
const covered = (tris: number[], p: Vec) => {
  for (let i = 0; i < tris.length; i += 6) {
    const [ax, ay, bx, by, cx, cy] = tris.slice(i, i + 6);
    const d1 = (p.x - bx) * (ay - by) - (ax - bx) * (p.y - by);
    const d2 = (p.x - cx) * (by - cy) - (bx - cx) * (p.y - cy);
    const d3 = (p.x - ax) * (cy - ay) - (cx - ax) * (p.y - ay);
    const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
    if (!(neg && pos)) return true;
  }
  return false;
};
/** Winding number of the fans at p (nonzero = filled). */
const winding = (tris: number[], p: Vec) => {
  let w = 0;
  for (let i = 0; i < tris.length; i += 6) {
    const [ax, ay, bx, by, cx, cy] = tris.slice(i, i + 6);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-12) continue;
    if (covered([ax, ay, bx, by, cx, cy], p)) w += Math.sign(area);
  }
  return w;
};

test('path data: every command, relative and absolute, flattened within the tolerance', () => {
  const circle = flatten(ellipsePath(50, 50, 40, 40), 0.05)[0];
  assert.ok(circle.closed);
  for (const p of circle.points) assert.ok(Math.abs(Math.hypot(p.x - 50, p.y - 50) - 40) < 0.06);
  const [a] = flatten(parsePathD('m10 10 h20 v20 l-20 0 z'), 0.1);
  assert.deepEqual(a.points, [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }]);
  // Smooth curves reflect the previous handle; quadratics are exact cubics.
  const s = parsePathD('M0 0C0 10 10 10 10 0S20 -10 20 0Q25 10 30 0T40 0');
  assert.equal(s[0].segs.length, 4);
  assert.deepEqual(s[0].segs[1].b, { x: 10, y: -10 });
  // Arcs with packed flags ("a5 5 0 011 1" style) and two subpaths.
  const two = parsePathD('M0 0a10 10 0 1010 10M50 50l5 5');
  assert.equal(two.length, 2);
  const end = two[0].segs[two[0].segs.length - 1].d;
  assert.ok(Math.abs(end.x - 10) < 1e-9 && Math.abs(end.y - 10) < 1e-9);
});

test('fills follow the nonzero rule: a hole wound the other way stays empty', () => {
  const outer = 'M0 0H100V100H0Z', hole = 'M25 25V75H75V25Z';
  const t = fillFans(flatten(parsePathD(outer + hole), 0.1));
  assert.notEqual(winding(t, { x: 10, y: 10 }), 0);
  assert.equal(winding(t, { x: 50, y: 50 }), 0);
  const r = fillFans(flatten(rectPath(0, 0, 100, 50, 20), 0.05));
  assert.equal(winding(r, { x: 1, y: 1 }), 0, 'rounded corner cut away');
  assert.notEqual(winding(r, { x: 50, y: 25 }), 0);
});

test('strokes: width, caps and joins like SVG', () => {
  const lineD = flatten(parsePathD('M0 0H100'), 0.1);
  const butt = strokeTriangles(lineD, 10, 'butt', 'miter', 0.1);
  assert.ok(covered(butt, { x: 50, y: 4.9 }) && !covered(butt, { x: 50, y: 5.1 }) && !covered(butt, { x: -1, y: 0 }));
  const sq = strokeTriangles(lineD, 10, 'square', 'miter', 0.1);
  assert.ok(covered(sq, { x: -4.9, y: 4.9 }) && !covered(sq, { x: -5.1, y: 0 }));
  const rd = strokeTriangles(lineD, 10, 'round', 'miter', 0.05);
  assert.ok(covered(rd, { x: -4.8, y: 0 }) && !covered(rd, { x: -4, y: 4 }) && covered(rd, { x: 104.8, y: 0 }));
  const L = flatten(parsePathD('M0 0H100V100'), 0.1);
  assert.ok(covered(strokeTriangles(L, 10, 'butt', 'miter', 0.1), { x: 104.5, y: -4.5 }), 'miter fills the corner');
  assert.ok(!covered(strokeTriangles(L, 10, 'butt', 'bevel', 0.1), { x: 104.5, y: -4.5 }), 'bevel cuts it');
  const round = strokeTriangles(L, 10, 'butt', 'round', 0.05);
  assert.ok(covered(round, { x: 103.3, y: -3.3 }) && !covered(round, { x: 104.5, y: -4.5 }));
  // A very sharp turn falls back from miter to bevel (miter limit 4).
  const sharp = flatten(parsePathD('M0 0L100 0L0 5'), 0.1);
  assert.ok(!covered(strokeTriangles(sharp, 10, 'butt', 'miter', 0.1), { x: 130, y: 0 }));
});

test('dashes and draw-on cut the outline like stroke-dasharray', () => {
  const lineD = flatten(parsePathD('M0 0H100'), 0.1);
  const d = dashPolylines(lineD, [10, 5]);
  assert.equal(d.length, 7);
  assert.deepEqual(d[1].points, [{ x: 15, y: 0 }, { x: 25, y: 0 }]);
  assert.deepEqual(dashPolylines(lineD, [10, 5], 5)[0].points, [{ x: 0, y: 0 }, { x: 5, y: 0 }]);
  const sq = flatten(parsePathD('M0 0H10V10H0Z'), 0.1);
  const half = trimPolylines(sq, 0.5);
  assert.equal(half.length, 1);
  assert.ok(Math.abs(polylineLength(half[0]) - 20) < 1e-9);
  assert.deepEqual(half[0].points[half[0].points.length - 1], { x: 10, y: 10 });
});

test('a tiny dash that starts on a corner still gets two whole round caps (a dot, not a wedge)', () => {
  const tris = strokeTriangles([{ points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0.01, y: 0 }], closed: false }], 8, 'round', 'round', 0.05);
  for (const a of [0, 1, 2, 3, 4, 5]) assert.ok(covered(tris, { x: 3.8 * Math.cos(a), y: 3.8 * Math.sin(a) }), `angle ${a}`);
});

test('round caps of tiny dashes at any angle make whole dots', () => {
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2, c = { x: 400 + 70 * Math.cos(a), y: 140 + 70 * Math.sin(a) };
    const pc = { points: [c, { x: c.x - 0.01 * Math.sin(a), y: c.y + 0.01 * Math.cos(a) }], closed: false };
    const t = strokeTriangles([pc], 8, 'round', 'round', 0.05);
    for (const b of [0, 1, 2, 3, 4, 5]) assert.ok(covered(t, { x: c.x + 3.7 * Math.cos(b), y: c.y + 3.7 * Math.sin(b) }), `k=${k} b=${b}`);
  }
});
