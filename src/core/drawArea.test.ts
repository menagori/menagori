import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipFill, clipLine, clipToArea, inArea } from './drawArea';
import { eraseAlong } from './erase';
import { ringArea } from './arrangement';
import { pathNode } from './shapes';
import type { DrawArea, Vec } from './types';

const sq = (x: number, y: number, s: number): Vec[] => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
// A 100 square at (100, 100) with a 20 square hole in the middle.
const area: DrawArea = { add: [sq(100, 100, 100)], sub: [sq(140, 140, 20)] };
let k = 0;
const id = () => `a${++k}`;
const area2 = (pieces: Vec[][][]) => pieces.reduce((t, rings) => t + Math.abs(ringArea(rings[0])) - rings.slice(1).reduce((h, r) => h + Math.abs(ringArea(r)), 0), 0);

test('inside, in a cut-out, outside; Outside turns it round', () => {
  assert.equal(inArea(area, { x: 110, y: 110 }), true);
  assert.equal(inArea(area, { x: 150, y: 150 }), false);
  assert.equal(inArea(area, { x: 50, y: 50 }), false);
  assert.equal(inArea({ ...area, outside: true }, { x: 50, y: 50 }), true);
});

test('a line across the area keeps only the part inside, cut at the edge', () => {
  const pieces = clipLine({ points: [{ x: 0, y: 120 }, { x: 300, y: 120 }], closed: false }, area)!;
  assert.equal(pieces.length, 1);
  const p = pieces[0].points;
  assert.ok(Math.abs(p[0].x - 100) < 0.6 && Math.abs(p[p.length - 1].x - 200) < 0.6, JSON.stringify(p));
  // All inside: unchanged; all outside: nothing.
  assert.equal(clipLine({ points: [{ x: 110, y: 110 }, { x: 130, y: 110 }], closed: false }, area), null);
  assert.deepEqual(clipLine({ points: [{ x: 0, y: 0 }, { x: 50, y: 0 }], closed: false }, area), []);
  // Through the hole: two pieces.
  assert.equal(clipLine({ points: [{ x: 0, y: 150 }, { x: 300, y: 150 }], closed: false }, area)!.length, 2);
});

test('a filled shape is cut to the area (the hole too)', () => {
  const big = { points: sq(50, 50, 200).map((p) => ({ ...p })), closed: true };
  const pieces = clipFill(big, area)!;
  assert.ok(Math.abs(area2(pieces) - (10000 - 400)) < 5, String(area2(pieces)));
  assert.equal(clipFill({ points: sq(110, 110, 10).map((p) => ({ ...p })), closed: true }, area), null);
});

test('clipToArea: a new rectangle half outside comes out as the half inside; a stroke outside goes', () => {
  const rect = pathNode('rect', sq(150, 160, 100).map((p) => ({ ...p })), true, { fill: '#f00', stroke: 'none' });
  const out = clipToArea(rect, { add: [sq(100, 100, 100)], sub: [] }, id);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, rect.id);
  const xs = out[0].geom.points!.map((p) => p.x), ys = out[0].geom.points!.map((p) => p.y);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [150, 200, 160, 200]);
  const far = pathNode('far', [{ x: 0, y: 0 }, { x: 20, y: 0 }], false, { stroke: '#000' });
  assert.deepEqual(clipToArea(far, area, id), []);
});

test('Erase with an area rubs out only inside it', () => {
  const line = pathNode('line', [{ x: 0, y: 120 }, { x: 300, y: 120 }], false, { fill: 'none', stroke: '#000', strokeWidth: 0 });
  const root = [line];
  // The sweep runs the whole length of the line, but only the part in the area goes.
  eraseAlong(root, [{ x: -10, y: 120 }, { x: 310, y: 120 }], 5, 0, id, null, { add: [sq(100, 100, 100)], sub: [] });
  assert.equal(root.length, 2);
  const ends = root.map((n) => n.geom.points!.map((p) => p.x));
  // The cut falls between two checked spots (about 1 apart).
  [[0, 100], [200, 300]].forEach((want, i) => want.forEach((x, j) => assert.ok(Math.abs(ends[i][j] - x) <= 1.5, JSON.stringify(ends))));
});
