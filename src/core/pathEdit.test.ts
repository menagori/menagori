import { test } from 'node:test';
import assert from 'node:assert/strict';
import { continuePath, insertPointAt, nearestOnSegments, reversePoints, segmentCubic } from './pathPoints';
import { joinProfiles } from './widthStroke';

test('path edit: a point added on a straight segment sits on it', () => {
  const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  const hit = nearestOnSegments(pts, false, (v) => v, 40, 3, 8)!;
  assert.equal(hit.seg, 0);
  const out = insertPointAt(pts, hit.seg, hit.t);
  assert.equal(out.length, 4);
  assert.ok(Math.abs(out[1].x - 40) < 0.5 && out[1].y === 0);
});

test('path edit: splitting a curve keeps its shape', () => {
  const pts = [{ x: 0, y: 0, out: { x: 0, y: 100 } }, { x: 100, y: 0, in: { x: 100, y: 100 } }];
  const out = insertPointAt(pts, 0, 0.5);
  assert.equal(out.length, 3);
  assert.deepEqual([out[1].x, out[1].y], [50, 75]);
  // Halves meet smoothly: handles of the new point are opposite.
  const p = out[1];
  assert.ok(Math.abs((p.in!.y - p.y) + (p.out!.y - p.y)) < 1e-6);
  assert.deepEqual(segmentCubic(out, 0)[1], { x: 0, y: 50 });
});

test('path edit: nothing is hit far from the path; closed paths include the closing segment', () => {
  const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  assert.equal(nearestOnSegments(sq, true, (v) => v, 50, 50, 8), null);
  assert.equal(nearestOnSegments(sq, true, (v) => v, 1, 50, 8)?.seg, 3);
  assert.equal(nearestOnSegments(sq, false, (v) => v, 1, 50, 8), null);
});

test('path edit: continuing from either end', () => {
  const base = [{ x: 0, y: 0 }, { x: 100, y: 0, in: { x: 80, y: -10 } }];
  const atEnd = continuePath(base, [{ x: 100, y: 0 }, { x: 100, y: 100 }], false);
  assert.deepEqual(atEnd.map((p) => [p.x, p.y]), [[0, 0], [100, 0], [100, 100]]);
  assert.deepEqual(atEnd[1].in, { x: 80, y: -10 });
  const atStart = continuePath(base, [{ x: 0, y: 0 }, { x: -50, y: 0 }], true);
  assert.deepEqual(atStart.map((p) => [p.x, p.y]), [[-50, 0], [0, 0], [100, 0]]);
  assert.deepEqual(reversePoints(reversePoints(base)), base);
});

test('path edit: width profiles share the joined length', () => {
  const j = joinProfiles([{ at: 0, w: 0 }, { at: 1, w: 2 }], 100, null, 100, false)!;
  assert.deepEqual(j.map((p) => [p.at, p.w]), [[0, 0], [0.5, 2], [0.5, 1], [1, 1]]);
  assert.equal(joinProfiles(undefined, 100, null, 50, false), undefined);
});

import { replaceSection, replaceToEnd } from './pathPoints';

test('redraw: part of an open line is replaced by a detour', () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  // Redraw from x=20 to x=80 with a bump upwards.
  const at = (x: number) => nearestOnSegments(line, false, (v) => v, x, 0, 1)!;
  const r = replaceSection(line, false, at(20), at(80), [{ x: 20, y: 0 }, { x: 50, y: -30 }, { x: 80, y: 0 }]);
  assert.deepEqual(r.points.map((p) => [Math.round(p.x), Math.round(p.y)]), [[0, 0], [20, 0], [50, -30], [80, 0], [100, 0]]);
  // Drawn the other way round, same result.
  const r2 = replaceSection(line, false, at(80), at(20), [{ x: 80, y: 0 }, { x: 50, y: -30 }, { x: 20, y: 0 }]);
  assert.deepEqual(r2.points.map((p) => [Math.round(p.x), Math.round(p.y)]), [[0, 0], [20, 0], [50, -30], [80, 0], [100, 0]]);
});

test('redraw: on a closed square, the side nearest the new line is replaced', () => {
  const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  // From the middle of the top side to the middle of the right side, cutting the corner.
  const add = [{ x: 50, y: 0 }, { x: 100, y: 50 }];
  const score = (st: { x: number; y: number }[]) => Math.min(...st.map((p) => Math.hypot(p.x - 75, p.y - 25)));
  const r = replaceSection(sq, true, nearestOnSegments(sq, true, (v) => v, 50, 0, 1)!, nearestOnSegments(sq, true, (v) => v, 100, 50, 1)!, add, score);
  assert.equal(r.closed, true);
  const xy = r.points.map((p) => [Math.round(p.x), Math.round(p.y)]);
  assert.equal(xy.length, 5);
  assert.ok(!xy.some(([x, y]) => x === 100 && y === 0), 'the cut corner is gone');
  assert.ok(xy.some(([x, y]) => x === 0 && y === 0) && xy.some(([x, y]) => x === 0 && y === 100));
});

test('redraw: from the middle to the end', () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  const fwd = replaceToEnd(line, nearestOnSegments(line, false, (v) => v, 50, 0, 1)!, [{ x: 50, y: 0 }, { x: 80, y: 40 }], true);
  assert.deepEqual(fwd.map((p) => [p.x, p.y]), [[0, 0], [50, 0], [80, 40]]);
  const back = replaceToEnd(line, nearestOnSegments(line, false, (v) => v, 50, 0, 1)!, [{ x: 50, y: 0 }, { x: 20, y: 40 }], false);
  assert.deepEqual(back.map((p) => [p.x, p.y]), [[20, 40], [50, 0], [100, 0]]);
});
