import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outlineStroke } from './outlineStroke';
import { rectPoints } from './pathPoints';
import { arcPoints } from './assistants';

/** Area of a path (Bézier segments sampled), signed. */
function area(pts: { x: number; y: number; in?: { x: number; y: number }; out?: { x: number; y: number } }[]): number {
  const poly: { x: number; y: number }[] = [];
  pts.forEach((a, k) => {
    const b = pts[(k + 1) % pts.length], c1 = a.out ?? a, c2 = b.in ?? b;
    for (let s = 0; s < 24; s++) {
      const t = s / 24, u = 1 - t;
      poly.push({ x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y });
    }
  });
  let s = 0;
  poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; s += p.x * q.y - q.x * p.y; });
  return Math.abs(s / 2);
}

test('outline stroke: a straight line becomes a rectangle', () => {
  const o = outlineStroke({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false }, 10, { cap: 'butt' })!;
  assert.equal(o.closed, true);
  assert.equal(o.points.length, 4, JSON.stringify(o.points));
  assert.ok(Math.abs(area(o.points) - 1000) < 2);
});

test('outline stroke: round caps add half circles', () => {
  const o = outlineStroke({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false }, 10, { cap: 'round' })!;
  assert.ok(Math.abs(area(o.points) - (1000 + Math.PI * 25)) < 4, String(area(o.points)));
});

test('outline stroke: an L with a mitre corner', () => {
  const o = outlineStroke({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], closed: false }, 10, { cap: 'butt', join: 'miter' })!;
  // Two 100 x 10 bars sharing a 10 x 10 corner square (which the mitre completes).
  assert.ok(Math.abs(area(o.points) - 2000) < 6, String(area(o.points)));
  assert.equal(o.points.filter((p) => p.in || p.out).length, 0);
});

test('outline stroke: a closed square becomes a ring', () => {
  const o = outlineStroke({ points: rectPoints(0, 0, 100, 100, 0), closed: true }, 10, { join: 'miter' })!;
  // Outer 110 x 110 minus inner 90 x 90.
  assert.ok(Math.abs(area(o.points) - (110 * 110 - 90 * 90)) < 12, String(area(o.points)));
});

test('outline stroke: an arc gives an arc-shaped band', () => {
  const o = outlineStroke({ points: arcPoints({ x: 0, y: 0 }, 100, 0, Math.PI / 2), closed: false }, 20, { cap: 'butt' })!;
  // Quarter ring between radius 90 and 110.
  assert.ok(Math.abs(area(o.points) - (Math.PI / 4) * (110 * 110 - 90 * 90)) < 15, String(area(o.points)));
  assert.ok(o.points.length <= 6, JSON.stringify(o.points.length));
});

test('a stroked circle outlines to a ring (its outside edge all the way round is not lost)', () => {
  const cx = 100, cy = 100, r = 50, k = r * 0.5523;
  const circle = [
    { x: cx + r, y: cy, in: { x: cx + r, y: cy - k }, out: { x: cx + r, y: cy + k } },
    { x: cx, y: cy + r, in: { x: cx + k, y: cy + r }, out: { x: cx - k, y: cy + r } },
    { x: cx - r, y: cy, in: { x: cx - r, y: cy + k }, out: { x: cx - r, y: cy - k } },
    { x: cx, y: cy - r, in: { x: cx - k, y: cy - r }, out: { x: cx + k, y: cy - r } },
  ];
  for (const w of [1, 3, 10]) {
    const res = outlineStroke({ points: circle, closed: true }, w, { join: 'miter' })!;
    assert.ok(res, `width ${w}`);
    // A ring's area: π((r + w/2)² − (r − w/2)²) = 2πrw.
    const want = 2 * Math.PI * r * w;
    assert.ok(Math.abs(Math.abs(area(res.points)) - want) < want * 0.05, `width ${w}: area ${Math.abs(area(res.points))} ≈ ${want}`);
    const xs = res.points.map((p) => p.x);
    assert.ok(Math.max(...xs) > cx + r && Math.min(...xs) < cx - r, `width ${w}: spans the circle`);
  }
});
