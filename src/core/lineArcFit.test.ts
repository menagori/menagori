import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitLinesAndArcs, linesArcsTolerance } from './lineArcFit';

// A deterministic wobble standing in for an unsteady hand.
const wob = (i: number, amp: number) => amp * Math.sin(i * 1.7) * Math.cos(i * 0.6);
const curvedSegs = (pts: { in?: unknown; out?: unknown }[]) => pts.filter((p) => p.in || p.out).length;

test('lines & arcs: a shaky straight stroke becomes one straight line', () => {
  const pts = Array.from({ length: 80 }, (_, i) => ({ x: i * 4, y: 100 + i * 1.5 + wob(i, 2) }));
  const r = fitLinesAndArcs([pts], 1, 8);
  assert.equal(r.points.length, 2);
  assert.equal(curvedSegs(r.points), 0);
  assert.equal(r.closed, false);
});

test('lines & arcs: an L keeps a sharp corner at the turn, and its angle (not just 45° steps)', () => {
  const a = Array.from({ length: 40 }, (_, i) => ({ x: i * 5, y: 100 + i * 1.2 + wob(i, 1.5) }));
  const c = a[a.length - 1];
  const b = Array.from({ length: 40 }, (_, i) => ({ x: c.x + i * 1.5 + wob(i + 9, 1.5), y: c.y - i * 5 }));
  const r = fitLinesAndArcs([[...a, ...b.slice(1)]], 1, 8);
  assert.equal(r.points.length, 3, JSON.stringify(r.points));
  const k = r.points[1];
  assert.ok(Math.hypot(k.x - c.x, k.y - c.y) < 6, `corner near the turn (${k.x}, ${k.y})`);
  const slope = (r.points[1].y - r.points[0].y) / (r.points[1].x - r.points[0].x);
  assert.ok(Math.abs(slope - 0.24) < 0.05, `first line keeps its slope (${slope})`);
});

test('lines & arcs: a shaky part-circle becomes a single arc', () => {
  const pts = Array.from({ length: 70 }, (_, i) => { const a = (i / 69) * Math.PI; const r = 100 + wob(i, 2.5); return { x: 300 + r * Math.cos(a), y: 300 + r * Math.sin(a) }; });
  const res = fitLinesAndArcs([pts], 1, 8);
  // A half circle is two quarter Béziers: 3 points, all on the circle.
  assert.equal(res.points.length, 3, JSON.stringify(res.points));
  for (const p of res.points) assert.ok(Math.abs(Math.hypot(p.x - 300, p.y - 300) - 100) < 4);
});

test('lines & arcs: a shaky full lap becomes a closed circle', () => {
  const pts = Array.from({ length: 120 }, (_, i) => { const a = (i / 119) * Math.PI * 2; const r = 80 + wob(i, 2); return { x: 200 + r * Math.cos(a), y: 200 + r * Math.sin(a) }; });
  const res = fitLinesAndArcs([pts], 1, 8);
  assert.equal(res.closed, true);
  assert.equal(res.points.length, 4);
});

test('lines & arcs: a rough square closes with four corners', () => {
  const side = (x0: number, y0: number, dx: number, dy: number, o: number) => Array.from({ length: 30 }, (_, i) => ({ x: x0 + dx * i + wob(i + o, 1.2), y: y0 + dy * i + wob(i + o + 3, 1.2) }));
  const pts = [...side(0, 0, 5, 0, 0), ...side(150, 0, 0, 5, 7), ...side(150, 150, -5, 0, 13), ...side(0, 150, 0, -5, 21), { x: 1, y: 1 }];
  const res = fitLinesAndArcs([pts], 1, 8);
  assert.equal(res.closed, true);
  assert.equal(res.points.length, 4, JSON.stringify(res.points));
  assert.equal(curvedSegs(res.points), 0);
});

test('lines & arcs: a line then an arc', () => {
  const line = Array.from({ length: 40 }, (_, i) => ({ x: i * 5, y: 100 + wob(i, 1.5) }));
  const arc = Array.from({ length: 50 }, (_, i) => { const a = -Math.PI / 2 + (i / 49) * Math.PI; return { x: 195 + 60 * Math.cos(a), y: 160 + 60 * Math.sin(a) + wob(i, 1.5) }; });
  const res = fitLinesAndArcs([[...line, ...arc]], 1, 8);
  assert.ok(res.points.length >= 3 && res.points.length <= 4, JSON.stringify(res.points));
  assert.equal(res.points[1].in, undefined, 'the line part has no handles');
  assert.ok(res.points[res.points.length - 1].in, 'the end is an arc');
});

const finger = (r: number) => {
  const up = Array.from({ length: 40 }, (_, i) => ({ x: w2(i, 1.2), y: 200 - i * 4 }));
  const tip = Array.from({ length: 20 }, (_, i) => { const a = Math.PI + (i / 19) * Math.PI; return { x: r + r * Math.cos(a) + w2(i + 3, 0.8), y: 40 + r * Math.sin(a) }; });
  const down = Array.from({ length: 40 }, (_, i) => ({ x: 2 * r + w2(i + 7, 1.2), y: 44 + i * 4 }));
  return [...up, ...tip, ...down];
};
const w2 = (i: number, a: number) => a * Math.sin(i * 1.7) * Math.cos(i * 0.6);

/** Furthest any part of the result strays from a reference polyline. */
const strays = (res: { points: { x: number; y: number; in?: { x: number; y: number }; out?: { x: number; y: number } }[]; closed: boolean }, ref: { x: number; y: number }[]) => {
  let worst = 0;
  const pts = res.points;
  const n = res.closed ? pts.length : pts.length - 1;
  for (let k = 0; k < n; k++) {
    const a = pts[k], b = pts[(k + 1) % pts.length];
    const c1 = a.out ?? a, c2 = b.in ?? b;
    for (let s = 0; s <= 20; s++) {
      const t = s / 20, u = 1 - t;
      const x = u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x;
      const y = u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y;
      worst = Math.max(worst, Math.min(...ref.map((q) => Math.hypot(q.x - x, q.y - y))));
    }
  }
  return worst;
};
const ideal = (r: number) => [
  ...Array.from({ length: 161 }, (_, i) => ({ x: 0, y: 200 - i })),
  ...Array.from({ length: 60 }, (_, i) => { const a = Math.PI + (i / 59) * Math.PI; return { x: r + r * Math.cos(a), y: 40 + r * Math.sin(a) }; }),
  ...Array.from({ length: 161 }, (_, i) => ({ x: 2 * r, y: 40 + i })),
];

for (const r of [9, 14, 25]) {
  test(`lines & arcs: a finger keeps straight sides and a round tip (radius ${r})`, () => {
    const res = fitLinesAndArcs([finger(r)], 1, linesArcsTolerance(50));
    const pts = res.points;
    assert.ok(!pts[0].out && !pts[1].in, 'left side is a straight line');
    assert.ok(!pts[pts.length - 1].in && !pts[pts.length - 2].out, 'right side is a straight line');
    assert.ok(pts[1].y < 60 && pts[pts.length - 2].y < 60, 'the straight sides run up to the tip');
    // The tip is round, and close to what was drawn (no square or pointed tip).
    assert.ok(pts.slice(1, -1).some((p) => p.in || p.out), 'the tip is curved');
    const off = strays(res, ideal(r));
    assert.ok(off < 4, `strays ${off.toFixed(1)} from the drawing`);
  });
}

test('lines & arcs: a square started mid-side closes with clean corners, also where it started', () => {
  const side = (x0: number, y0: number, dx: number, dy: number, n: number, o: number) => Array.from({ length: n }, (_, i) => ({ x: x0 + dx * i + w2(i + o, 1.2), y: y0 + dy * i + w2(i + o + 3, 1.2) }));
  // Start at the top-left corner exactly, like a pen loop that ends where it began.
  const pts = [...side(0, 0, 5, 0, 30, 0), ...side(150, 0, 0, 5, 30, 4), ...side(150, 150, -5, 0, 30, 8), ...side(0, 150, 0, -5, 30, 12), { x: 0.5, y: 0.5 }];
  const res = fitLinesAndArcs([pts], 1, linesArcsTolerance(50));
  assert.equal(res.closed, true);
  assert.equal(res.points.filter((p) => p.in || p.out).length, 0, JSON.stringify(res.points));
});

test('rules: an almost horizontal and an almost vertical line become exactly so', () => {
  const h = fitLinesAndArcs([Array.from({ length: 60 }, (_, i) => ({ x: i * 5, y: 100 + i * 0.3 + w2(i, 1.5) }))], 1, linesArcsTolerance(50));
  assert.equal(h.points.length, 2);
  assert.equal(h.points[0].y, h.points[1].y);
  const v = fitLinesAndArcs([Array.from({ length: 60 }, (_, i) => ({ x: 50 - i * 0.25 + w2(i, 1.5), y: i * 5 }))], 1, linesArcsTolerance(50));
  assert.equal(v.points[0].x, v.points[1].x);
  // A clearly slanted line keeps its angle.
  const s = fitLinesAndArcs([Array.from({ length: 60 }, (_, i) => ({ x: i * 5, y: 100 + i * 1.2 }))], 1, linesArcsTolerance(50));
  assert.ok(Math.abs(s.points[1].y - s.points[0].y) > 60);
});

for (const r of [9, 14, 25, 40]) {
  test(`rules: the arc between two parallel lines touches both and stays between them (radius ${r})`, () => {
    const res = fitLinesAndArcs([finger(r)], 1, linesArcsTolerance(50));
    const pts = res.points;
    const xl = pts[0].x, xr = pts[pts.length - 1].x;
    assert.equal(pts[1].x, xl, 'left side is vertical');
    assert.equal(pts[pts.length - 2].x, xr, 'right side is vertical');
    assert.ok(Math.abs(xr - xl - 2 * r) < 3, `sides ${xr - xl} apart`);
    // Tangent: the arc leaves the left line straight up and arrives at the right one straight down.
    assert.ok(pts[1].out && Math.abs(pts[1].out.x - xl) < 0.05 && pts[1].out.y < pts[1].y, JSON.stringify(pts[1]));
    const e = pts[pts.length - 2];
    assert.ok(e.in && Math.abs(e.in.x - xr) < 0.05 && e.in.y < e.y, JSON.stringify(e));
    // Never outside the lines, and as wide as the gap: a half circle.
    for (const p of pts) assert.ok(p.x >= xl - 0.05 && p.x <= xr + 0.05, `x ${p.x}`);
    const top = Math.min(...pts.map((p) => p.y));
    assert.ok(Math.abs(pts[1].y - top - (xr - xl) / 2) < 0.6, 'half circle');
  });
}

test('rules: two arcs bending the same way become one arc', () => {
  // A quarter of radius 100 running smoothly into a quarter of radius 108.
  const a = Array.from({ length: 50 }, (_, i) => { const t = Math.PI + (i / 49) * (Math.PI / 2); return { x: 200 + 100 * Math.cos(t), y: 200 + 100 * Math.sin(t) }; });
  const b = Array.from({ length: 50 }, (_, i) => { const t = -Math.PI / 2 + (i / 49) * (Math.PI / 2); return { x: 200 + 108 * Math.cos(t), y: 208 + 108 * Math.sin(t) }; });
  const res = fitLinesAndArcs([[...a, ...b.slice(1)]], 1, linesArcsTolerance(50));
  // One arc: every point is on one circle.
  const [p, m, q] = [res.points[0], res.points[Math.floor(res.points.length / 2)], res.points[res.points.length - 1]];
  const d = 2 * (p.x * (m.y - q.y) + m.x * (q.y - p.y) + q.x * (p.y - m.y));
  const cx = ((p.x ** 2 + p.y ** 2) * (m.y - q.y) + (m.x ** 2 + m.y ** 2) * (q.y - p.y) + (q.x ** 2 + q.y ** 2) * (p.y - m.y)) / d;
  const cy = ((p.x ** 2 + p.y ** 2) * (q.x - m.x) + (m.x ** 2 + m.y ** 2) * (p.x - q.x) + (q.x ** 2 + q.y ** 2) * (m.x - p.x)) / d;
  const rr = Math.hypot(p.x - cx, p.y - cy);
  assert.ok(res.points.length <= 3, JSON.stringify(res.points));
  for (const z of res.points) assert.ok(Math.abs(Math.hypot(z.x - cx, z.y - cy) - rr) < 0.5);
});

test('rules: arcs bending opposite ways stay two arcs (an S)', () => {
  const a = Array.from({ length: 50 }, (_, i) => { const t = Math.PI - (i / 49) * Math.PI; return { x: 100 + 60 * Math.cos(t), y: 200 - 60 * Math.sin(t) }; });
  const b = Array.from({ length: 50 }, (_, i) => { const t = Math.PI + (i / 49) * Math.PI; return { x: 220 + 60 * Math.cos(t), y: 200 - 60 * Math.sin(t) }; });
  const ref = [...a, ...b.slice(1)];
  const res = fitLinesAndArcs([ref], 1, linesArcsTolerance(50));
  assert.ok(strays(res, ref) < 3, `strays ${strays(res, ref)}`);
  assert.ok(res.points.some((p) => p.y < 160) && res.points.some((p) => p.y > 240));
});

test('rules: an arc between two slanted lines touches both', () => {
  // Down-right at 45°, a round turn, then up-right at 45° (a V with a round bottom).
  const c = { x: 200, y: 200 }, R = 50, k = Math.SQRT1_2;
  const t1 = { x: c.x - R * k, y: c.y + R * k }, t2 = { x: c.x + R * k, y: c.y + R * k };
  const l1 = Array.from({ length: 40 }, (_, i) => ({ x: t1.x - (39 - i) * 3, y: t1.y - (39 - i) * 3 + w2(i, 1) }));
  const arc = Array.from({ length: 30 }, (_, i) => { const t = (3 * Math.PI) / 4 - (i / 29) * (Math.PI / 2); return { x: c.x + (R + 3) * Math.cos(t), y: c.y + (R + 3) * Math.sin(t) }; });
  const l2 = Array.from({ length: 40 }, (_, i) => ({ x: t2.x + i * 3, y: t2.y - i * 3 + w2(i + 4, 1) }));
  const res = fitLinesAndArcs([[...l1, ...arc, ...l2]], 1, linesArcsTolerance(50));
  const pts = res.points;
  const i = pts.findIndex((p) => p.out);
  assert.ok(i >= 1, JSON.stringify(pts));
  // The handle leaving the first line continues the line's direction.
  const a = pts[i - 1], b = pts[i], h = b.out!;
  const d1 = { x: b.x - a.x, y: b.y - a.y }, d2 = { x: h.x - b.x, y: h.y - b.y };
  const sin = (d1.x * d2.y - d1.y * d2.x) / (Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y));
  assert.ok(Math.abs(sin) < 0.02, `not tangent: ${sin}`);
});

import { simplifyToLinesAndArcs } from './lineArcFit';
import { polygonPoints, rectPoints } from './pathPoints';

test('simplify: a wobbly many-point outline becomes a few lines and arcs', () => {
  // A wobbly U drawn by hand, as a path with very many points.
  const raw = [
    ...Array.from({ length: 40 }, (_, i) => ({ x: 100 + i * 5 + w2(i, 1.2), y: 100 + w2(i + 3, 1.2) })),
    ...Array.from({ length: 30 }, (_, i) => { const t = -Math.PI / 2 + (i / 29) * Math.PI; return { x: 300 + 50 * Math.cos(t), y: 150 + 50 * Math.sin(t) + w2(i, 1) }; }),
    ...Array.from({ length: 40 }, (_, i) => ({ x: 300 - i * 5 + w2(i + 5, 1.2), y: 200 + w2(i, 1.2) })),
  ];
  const before = { points: raw.map((p) => ({ x: p.x, y: p.y })) }; // one point per sample: 110 points
  const after = simplifyToLinesAndArcs({ points: before.points, closed: false }, 6)!;
  assert.ok(after.points.length <= 5 && after.points.length < before.points.length, `${before.points.length} -> ${after.points.length}`);
  assert.equal(after.points[0].y, after.points[1].y, 'top is horizontal');
  assert.ok(strays(after, raw) < 6);
});

test('simplify: clean shapes stay as they are, closed and with their corners', () => {
  const sq = simplifyToLinesAndArcs({ points: rectPoints(10, 20, 200, 100, 0), closed: true }, 6)!;
  assert.equal(sq.closed, true);
  assert.equal(sq.points.length, 4);
  assert.equal(sq.points.filter((p) => p.in || p.out).length, 0);
  for (const p of sq.points) assert.ok([10, 210].includes(Math.round(p.x)) && [20, 120].includes(Math.round(p.y)), JSON.stringify(p));
  const tri = simplifyToLinesAndArcs({ points: polygonPoints(100, 100, 80, 80, 3, 0), closed: true }, 6)!;
  assert.equal(tri.points.length, 3);
  // A rounded rectangle: four lines and four quarter arcs.
  const rr = simplifyToLinesAndArcs({ points: rectPoints(0, 0, 200, 100, 20), closed: true }, 4)!;
  assert.equal(rr.closed, true);
  assert.equal(rr.points.length, 8, JSON.stringify(rr.points));
});
