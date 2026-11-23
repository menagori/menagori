import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extendEnd, sceneLines, shortenEnd } from './extendTrim';
import type { Obstacles } from './extendTrim';
import type { Mat2D } from './drawList';
import { IDENTITY } from './drawList';
import { emptyProject } from './sample';
import { pathNode } from './shapes';
import type { Assistant, PathPoint, Vec } from './types';

const P = (x: number, y: number): PathPoint => ({ x, y });
const wall = (x: number): Vec[] => [{ x, y: -1000 }, { x, y: 1000 }];
const none: Obstacles = { lines: [], assistants: [] };

test('extend: a straight end grows to the next line, without adding a point', () => {
  const res = extendEnd([P(0, 0), P(10, 0)], false, IDENTITY, { ...none, lines: [wall(50), wall(80)] })!;
  assert.deepEqual(res.points, [P(0, 0), P(50, 0)]);
  // Again: it is on the first wall now, so it goes on to the next one.
  const again = extendEnd(res.points, false, IDENTITY, { ...none, lines: [wall(50), wall(80)] })!;
  assert.deepEqual(again.points[1], P(80, 0));
});

test('extend: from the start, backwards', () => {
  const res = extendEnd([P(10, 0), P(20, 0)], true, IDENTITY, { ...none, lines: [wall(-30), wall(50)] })!;
  assert.deepEqual(res.points, [P(-30, 0), P(20, 0)]);
});

test('extend: to the artboard edge when nothing is in the way; null when nothing at all', () => {
  const res = extendEnd([P(10, 10), P(20, 20)], false, IDENTITY, { ...none, bounds: { width: 100, height: 60 } })!;
  assert.deepEqual(res.points[1], P(60, 60));
  assert.equal(extendEnd([P(10, 10), P(20, 20)], false, IDENTITY, none), null);
});

test('extend: a curved end gets a straight piece along its end direction', () => {
  const pts: PathPoint[] = [{ x: 0, y: 0, out: { x: 0, y: 20 } }, { x: 20, y: 20, in: { x: 10, y: 20 } }];
  const res = extendEnd(pts, false, IDENTITY, { ...none, lines: [wall(60)] })!;
  assert.equal(res.points.length, 3);
  assert.deepEqual(res.points[2], P(60, 20));
  assert.deepEqual(res.points[0], pts[0], 'the rest of the path is untouched');
});

test('extend: stops at an assistant ruler or circle', () => {
  const ruler: Assistant = { id: 'r', kind: 'line', a: { x: 40, y: 0 }, b: { x: 40, y: 10 } };
  assert.deepEqual(extendEnd([P(0, 0), P(10, 0)], false, IDENTITY, { ...none, assistants: [ruler] })!.points[1], P(40, 0));
  const ring: Assistant = { id: 'c', kind: 'circle', a: { x: 100, y: 0 }, b: { x: 130, y: 0 } };
  assert.deepEqual(extendEnd([P(0, 0), P(10, 0)], false, IDENTITY, { ...none, assistants: [ring] })!.points[1], P(70, 0));
  // From inside the circle it goes to the far side.
  assert.deepEqual(extendEnd([P(90, 0), P(100, 0)], false, IDENTITY, { ...none, assistants: [ring] })!.points[1], P(130, 0));
  // Parallel and concentric ones are not in one place: not hit.
  const par: Assistant = { id: 'p', kind: 'parallel', a: { x: 40, y: 0 }, b: { x: 40, y: 10 } };
  assert.equal(extendEnd([P(0, 0), P(10, 0)], false, IDENTITY, { ...none, assistants: [par] }), null);
});

test('extend: works through the layer matrix and writes back in the path\'s own coordinates', () => {
  const m: Mat2D = [2, 0, 0, 2, 100, 0]; // scaled ×2, moved 100 right
  const res = extendEnd([P(0, 0), P(10, 0)], false, m, { ...none, lines: [wall(200)] })!;
  assert.deepEqual(res.points[1], P(50, 0)); // 100 + 2·50 = 200
  assert.deepEqual(res.to, { x: 200, y: 0 });
});

test('extend: meets the path itself', () => {
  // A hook: the end, going up, meets the path's first stretch.
  const pts = [P(0, 0), P(100, 0), P(100, 50), P(50, 50), P(50, 20)];
  const res = extendEnd(pts, false, IDENTITY, none)!;
  assert.deepEqual(res.points[4], P(50, 0));
});

test('shorten: cuts back to the nearest crossing, then the one before', () => {
  const lines = [wall(30), wall(60)];
  const res = shortenEnd([P(0, 0), P(100, 0)], false, IDENTITY, { ...none, lines })!;
  assert.deepEqual(res.points, [P(0, 0), P(60, 0)]);
  const again = shortenEnd(res.points, false, IDENTITY, { ...none, lines })!;
  assert.deepEqual(again.points, [P(0, 0), P(30, 0)]);
  assert.equal(shortenEnd(again.points, false, IDENTITY, { ...none, lines }), null);
});

test('shorten: from the start', () => {
  const res = shortenEnd([P(0, 0), P(100, 0)], true, IDENTITY, { ...none, lines: [wall(30), wall(60)] })!;
  assert.deepEqual(res.points, [P(30, 0), P(100, 0)]);
});

test('shorten: drops whole segments past the crossing and splits a curve exactly', () => {
  const pts: PathPoint[] = [P(0, 0), P(40, 0), { x: 80, y: 0, out: { x: 100, y: 0 } }, { x: 100, y: 40, in: { x: 100, y: 20 } }, P(100, 100)];
  // A ruler at y=20 crosses the curve from (80,0) to (100,40).
  const ruler: Assistant = { id: 'r', kind: 'line', a: { x: 0, y: 20 }, b: { x: 10, y: 20 } };
  const res = shortenEnd(pts, false, IDENTITY, { ...none, assistants: [ruler] })!;
  assert.equal(res.points.length, 4);
  const end = res.points[3];
  assert.ok(Math.abs(end.y - 20) < 0.02, `cut on the ruler: ${JSON.stringify(end)}`);
  assert.equal(end.out, undefined);
  assert.deepEqual(res.points.slice(0, 2), [P(0, 0), P(40, 0)]);
});

test('shorten: a crossing of the path with itself counts', () => {
  // A loop: the last stretch goes down across the first one at (50, 0).
  const pts = [P(0, 0), P(100, 0), P(100, -50), P(50, -50), P(50, 50)];
  const res = shortenEnd(pts, false, IDENTITY, none)!;
  assert.deepEqual(res.points[4], P(50, 0));
});

test('sceneLines: other layers on the artboard, not the path itself and not hidden ones', () => {
  const p = emptyProject();
  const a = pathNode('a', [P(0, 0), P(10, 0)], false, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  const b = pathNode('b', [P(50, -10), P(50, 10)], false, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  b.base.x = 20; // moved: its line is at x = 70 on the artboard
  const c = pathNode('c', [P(0, 50), P(10, 50)], false, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  c.hidden = true;
  p.nodes = [a, b, c];
  const lines = sceneLines(p, 0, a.id);
  assert.equal(lines.length, 1);
  const res = extendEnd(a.geom.points!, false, IDENTITY, { lines, assistants: [] })!;
  assert.equal(res.points[1].x, 70);
});

test('shorten: a T junction whose stem stops a hair short still counts (touch)', () => {
  const top = [P(0, 50.3), P(200, 50.3)];
  // The stem ends 0.01 below the top line (rounding, a layer transform…): no exact crossing.
  const stem: Vec[] = [{ x: 100, y: 200 }, { x: 100, y: 50.31 }];
  const res = shortenEnd(top, false, IDENTITY, { ...none, lines: [stem] })!;
  assert.ok(res, 'cut at the junction');
  assert.deepEqual(res.points, [P(0, 50.3), P(100, 50.3)]);
  // Further away than `touch`: not a junction.
  assert.equal(shortenEnd(top, false, IDENTITY, { ...none, lines: [[{ x: 100, y: 200 }, { x: 100, y: 52 }]], touch: 1 }), null);
  // With a bigger touch (as the UI passes when zoomed out) it is.
  assert.ok(shortenEnd(top, false, IDENTITY, { ...none, lines: [[{ x: 100, y: 200 }, { x: 100, y: 51 }]], touch: 1 }));
});

test('extend: an end already touching a line grows on to the next thing', () => {
  const stem = [P(100, 200), P(100, 50.31)];
  const res = extendEnd(stem, false, IDENTITY, { ...none, lines: [[{ x: 0, y: 50.3 }, { x: 200, y: 50.3 }], [{ x: 0, y: 10 }, { x: 200, y: 10 }]] })!;
  assert.deepEqual(res.points[1], P(100, 10));
});
