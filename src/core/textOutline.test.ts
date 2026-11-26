import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outlineGeom, traceRaster } from './textOutline';
import type { PathPoint } from './types';

/** A raster with a filled square ring (an "O" with square corners): outside 10…50, hole 22…38. */
function ring(): { alpha: Uint8ClampedArray; w: number; h: number } {
  const w = 60, h = 60, alpha = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inOuter = x >= 10 && x < 50 && y >= 10 && y < 50;
    const inHole = x >= 22 && x < 38 && y >= 22 && y < 38;
    if (inOuter && !inHole) alpha[y * w + x] = 255;
  }
  return { alpha, w, h };
}

const area = (l: PathPoint[]) => l.reduce((s, a, i) => { const b = l[(i + 1) % l.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;

test('traceRaster: a letter with a hole gives its outline and the hole, turning opposite ways', () => {
  const loops = traceRaster({ ...ring(), x0: 100, y0: 200, scale: 2 });
  assert.equal(loops.length, 2);
  const [a, b] = loops.map(area).sort((p, q) => Math.abs(q) - Math.abs(p));
  // Outside 40 px = 20 units square, hole 16 px = 8 units (edges at half a pixel).
  assert.ok(Math.abs(Math.abs(a) - 400) < 25, `outer area ${a}`);
  assert.ok(Math.abs(Math.abs(b) - 64) < 10, `hole area ${b}`);
  assert.ok(Math.sign(a) !== Math.sign(b), 'hole runs against the outline');
  // In art units: the outline sits at 100 + 10 / 2 … 100 + 50 / 2.
  const xs = loops.flat().map((p) => p.x);
  assert.ok(Math.abs(Math.min(...xs) - 105) < 0.6 && Math.abs(Math.max(...xs) - 125) < 0.6, `x ${Math.min(...xs)} … ${Math.max(...xs)}`);
});

test('traceRaster: specks are left out; an empty raster gives nothing', () => {
  const w = 20, h = 20, alpha = new Uint8ClampedArray(w * h);
  assert.deepEqual(traceRaster({ alpha, w, h, x0: 0, y0: 0, scale: 1 }), []);
  alpha[5 * w + 5] = 140;
  assert.deepEqual(traceRaster({ alpha, w, h, x0: 0, y0: 0, scale: 1 }), []);
});

test('traceRaster: a round letter becomes a few curves, not a staircase', () => {
  const w = 120, h = 120, alpha = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x + 0.5 - 60, y + 0.5 - 60);
    alpha[y * w + x] = Math.round(255 * Math.min(1, Math.max(0, 40.5 - d)));
  }
  const loops = traceRaster({ alpha, w, h, x0: 0, y0: 0, scale: 1 });
  assert.equal(loops.length, 1);
  assert.ok(loops[0].length <= 16, `${loops[0].length} points`);
  assert.ok(loops[0].some((p) => p.in || p.out), 'has curve handles');
  for (const p of loops[0]) assert.ok(Math.abs(Math.hypot(p.x - 60, p.y - 60) - 40) < 1, `point at ${p.x}, ${p.y}`);
});

test('traceRaster: a small dot (the dot of an i) is kept', () => {
  const w = 60, h = 60, alpha = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = Math.round(255 * Math.min(1, Math.max(0, 12.5 - Math.hypot(x + 0.5 - 30, y + 0.5 - 30))));
  const loops = traceRaster({ alpha, w, h, x0: 0, y0: 0, scale: 1 });
  assert.equal(loops.length, 1);
  assert.ok(loops[0].length >= 2);
});

test('outlineGeom: one loop keeps editable points, several become one compound outline', () => {
  const sq: PathPoint[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.deepEqual(outlineGeom([sq]), { points: sq, closed: true });
  const g = outlineGeom([sq, sq.map((p) => ({ x: p.x + 20, y: p.y }))])!;
  assert.equal((g.d!.match(/M/g) ?? []).length, 2);
  assert.equal(outlineGeom([]), null);
});
