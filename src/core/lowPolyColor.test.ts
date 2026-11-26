import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageColor, edgeMap, palette, snapToEdge, toHex } from './lowPolyColor';

/** 100 × 100: left half red, right half blue. */
const img = () => {
  const w = 100, h = 100, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; data.set(x < 50 ? [255, 0, 0, 255] : [0, 0, 255, 255], i); }
  return { width: w, height: h, data };
};

test('the average colour under a face', () => {
  const im = img();
  assert.equal(toHex(averageColor(im, [{ x: 5, y: 5 }, { x: 40, y: 5 }, { x: 5, y: 40 }])!), '#ff0000');
  const both = averageColor(im, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }])!;
  assert.ok(Math.abs(both[0] - 127) < 20 && Math.abs(both[2] - 127) < 20, 'half and half');
  assert.equal(averageColor(im, [{ x: 200, y: 200 }, { x: 300, y: 200 }, { x: 200, y: 300 }]), null, 'off the picture');
  assert.ok(averageColor(im, [{ x: 60, y: 10 }, { x: 60.4, y: 90 }, { x: 60.2, y: 10 }]), 'a sliver still gets a colour');
});

test('the average colour under a concave face counts only what is inside it', () => {
  // An L: a red column with a thin foot reaching into the blue. A fan from its first corner would
  // also count the blue between the column and the foot's end.
  const c = averageColor(img(), [{ x: 5, y: 5 }, { x: 45, y: 5 }, { x: 45, y: 90 }, { x: 95, y: 90 }, { x: 95, y: 95 }, { x: 5, y: 95 }])!;
  assert.ok(c[0] > 210 && c[2] < 45, `mostly red (${c.map(Math.round)})`);
});

test('palette: few colours stand for many, the same every time', () => {
  const cols: [number, number, number][] = [[250, 0, 0], [240, 10, 5], [0, 0, 250], [10, 5, 240], [0, 250, 0]];
  const p = palette(cols, 3);
  assert.deepEqual(p[0], p[1]);
  assert.deepEqual(p[2], p[3]);
  assert.notDeepEqual(p[0], p[2]);
  assert.deepEqual(palette(cols, 3), p);
  assert.deepEqual(palette(cols, 0), cols);
});

test('points snap onto the edge in the picture, not without one', () => {
  const im = img();
  const e = edgeMap(im);
  const s = snapToEdge(e, 100, 100, { x: 44, y: 30 }, 8);
  assert.ok(s.x >= 49 && s.x <= 50, `snapped to x ${s.x}`);
  assert.deepEqual(snapToEdge(e, 100, 100, { x: 20, y: 30 }, 8), { x: 20, y: 30 }, 'nothing near: stays');
  // Two colours just as bright: still an edge.
  const w = 40, data = new Uint8ClampedArray(w * w * 4);
  for (let i = 0; i < w * w; i++) data.set((i % w) < 20 ? [200, 100, 0, 255] : [0, 120, 180, 255], i * 4);
  const s2 = snapToEdge(edgeMap({ width: w, height: w, data }), w, w, { x: 15, y: 20 }, 8);
  assert.ok(s2.x >= 19 && s2.x <= 20, `colour edge at x ${s2.x}`);
});
