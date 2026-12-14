import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cubicsToD, fromCubics, lerpCubics, morphAt, morphDAt, normalizeTrack, pinStatus, toCubics } from './morph';
import { polygonPoints, rectPoints, starPoints } from './pathPoints';
import { resolveProps } from './interpolate';
import { toggleKeyAt } from './keyframes';
import { animatedSvg, staticSvg } from './svgExport';
import type { Keyframe, SceneNode, ShapeValue } from './types';
import { defaultBase } from './types';

const near = (a: number, b: number, eps = 0.05) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const shapeKey = (time: number, value: ShapeValue, easing: Keyframe['easing'] = 'linear'): Keyframe => ({ id: `k${time}`, time, value, easing });

test('outlines become cubic segments that start and end in the right places', () => {
  const sq = toCubics({ points: rectPoints(0, 0, 100, 100), closed: true });
  assert.equal(sq.length, 4);
  assert.deepEqual(sq[0].slice(0, 2), [0, 0]);
  assert.deepEqual(sq[3].slice(6), [0, 0]);
  // Rounded corners become arcs: radius 10 on each corner -> 4 lines + 4 arcs.
  const rounded = toCubics({ points: rectPoints(0, 0, 100, 100, 10), closed: true });
  assert.equal(rounded.length, 8);
  const arc = rounded[1]; // corner at (100,0): from (90,0) to (100,10)
  near(arc[0], 90); near(arc[1], 0); near(arc[6], 100); near(arc[7], 10);
  // Arc midpoint is on the circle around (90,10) with r = 10
  const t = 0.5, mt = 1 - t;
  const mx = mt ** 3 * arc[0] + 3 * mt * mt * t * arc[2] + 3 * mt * t * t * arc[4] + t ** 3 * arc[6];
  const my = mt ** 3 * arc[1] + 3 * mt * mt * t * arc[3] + 3 * mt * t * t * arc[5] + t ** 3 * arc[7];
  near(Math.hypot(mx - 90, my - 10), 10, 0.02);
});

test('a track is normalised to equal segment counts and lines up', () => {
  const keys = [
    shapeKey(0, { points: rectPoints(0, 0, 100, 100), closed: true }),
    shapeKey(1, { points: starPoints(50, 50, 50, 50, 5, 0.5), closed: true }),
    shapeKey(2, { points: polygonPoints(50, 50, 50, 50, 3), closed: true }),
  ];
  const norm = normalizeTrack(keys);
  assert.equal(norm.closed, true);
  assert.equal(new Set(norm.lists.map((l) => l.length)).size, 1);
  assert.equal(norm.lists[0].length, 10);
  // Same command structure at every key, so SVG can blend them.
  const shapes = norm.lists.map((l) => cubicsToD(l, true).replace(/[-\d.]+/g, '#'));
  assert.equal(new Set(shapes).size, 1);
});

test('morph in between is a blend; on keys it is the key', () => {
  const a: ShapeValue = { points: rectPoints(0, 0, 100, 100), closed: true };
  const b: ShapeValue = { points: rectPoints(50, 50, 100, 100), closed: true };
  const keys = [shapeKey(0, a), shapeKey(1, b)];
  assert.deepEqual(morphAt(keys, 0), a);
  assert.deepEqual(morphAt(keys, 1), b);
  const mid = morphAt(keys, 0.5);
  const xs = mid.points.map((p) => p.x);
  near(Math.min(...xs), 25);
  near(Math.max(...xs), 125);
  assert.match(morphDAt(keys, 0.5), /^M25 25 C/);
  const back = fromCubics(lerpCubics(toCubics(a), toCubics(a), 0), true);
  assert.equal(back.points.length, 4);
  assert.equal(back.points[0].out, undefined, 'straight segments stay corners');
});

test('start point offset rotates where the morph starts', () => {
  const a: ShapeValue = { points: rectPoints(0, 0, 100, 100), closed: true };
  const b: ShapeValue = { points: rectPoints(0, 0, 100, 100), closed: true };
  const k1 = [shapeKey(0, a), { ...shapeKey(1, b), morphOffset: 1 }];
  const norm = normalizeTrack(k1);
  assert.deepEqual(norm.lists[1][0].slice(0, 2), [100, 0]);
});

test('shape keyframes on a layer: key, morph, export', () => {
  const n: SceneNode = { id: 'p', name: 'p', type: 'path', base: defaultBase({ fill: '#f97316' }), anchor: { x: 50, y: 50 }, geom: { points: rectPoints(0, 0, 100, 100), closed: true }, tracks: {} };
  toggleKeyAt(n, 'shape', 0);
  assert.equal(n.tracks.shape?.length, 1);
  n.tracks.shape!.push({ id: 'b', time: 2, value: { points: starPoints(50, 50, 60, 60, 5, 0.45), closed: true }, easing: 'easeInOut' });
  assert.ok(resolveProps(n, 1).shape);
  const project = { format: 'menagori' as const, version: 1 as const, name: 't', width: 200, height: 200, fps: 30, duration: 3, background: '#fff', nodes: [n] };
  assert.match(staticSvg(project, 1), /<path d="M[^"]+ C/);
  const svg = animatedSvg(project);
  assert.match(svg, /<animate attributeName="d" dur="3s" begin="0s" repeatCount="indefinite" calcMode="spline" keyTimes="0;0\.667;1"/);
  assert.match(svg, /keySplines="0\.65 0 0\.35 1;0 0 1 1"/);
  // Removing the last shape key keeps the shape it had.
  const m = structuredClone(n);
  m.tracks.shape = [m.tracks.shape![1]];
  toggleKeyAt(m, 'shape', 2);
  assert.equal(m.tracks.shape, undefined);
  assert.equal(m.geom.points!.length, 10);
});

// ---- Morph pins ----

const pinned = (pts: ShapeValue['points'], pins: Record<number, string>, closed = true): ShapeValue => ({
  points: pts.map((p, i) => (pins[i] ? { ...p, pin: pins[i] } : { ...p })),
  closed,
});
const startsAt = (list: number[][], x: number, y: number) => list.findIndex((c) => Math.abs(c[0] - x) < 0.01 && Math.abs(c[1] - y) < 0.01);

test('pinned points land on their partners', () => {
  // Square corners 0..3: (0,0) (100,0) (100,100) (0,100). Pentagon around (300,50).
  const sq = pinned(rectPoints(0, 0, 100, 100), { 0: 'A', 2: 'B' });
  const pentPts = polygonPoints(300, 50, 50, 50, 5);
  const pent = pinned(pentPts, { 1: 'A', 4: 'B' });
  const keys = [shapeKey(0, sq), shapeKey(1, pent)];
  const { lists } = normalizeTrack(keys);
  assert.equal(lists[0].length, lists[1].length);
  const ia = startsAt(lists[0], 0, 0), ib = startsAt(lists[0], 100, 100);
  assert.ok(ia >= 0 && ib >= 0);
  // The same index on the pentagon is the partner point.
  near(lists[1][ia][0], pentPts[1].x); near(lists[1][ia][1], pentPts[1].y);
  near(lists[1][ib][0], pentPts[4].x); near(lists[1][ib][1], pentPts[4].y);
  // Halfway, pin A sits halfway between its two points.
  const mid = morphAt(keys, 0.5);
  assert.ok(mid.points.some((p) => Math.abs(p.x - (0 + pentPts[1].x) / 2) < 0.05 && Math.abs(p.y - (0 + pentPts[1].y) / 2) < 0.05));
});

test('pins in the opposite direction walk the second outline backwards', () => {
  const sq = pinned(rectPoints(0, 0, 100, 100), { 0: 'A', 1: 'B', 2: 'C' });
  const sq2 = pinned(rectPoints(200, 0, 100, 100), { 2: 'A', 1: 'B', 0: 'C' });
  const { lists } = normalizeTrack([shapeKey(0, sq), shapeKey(1, sq2)]);
  const ia = startsAt(lists[0], 0, 0), ic = startsAt(lists[0], 100, 100);
  near(lists[1][ia][0], 300); near(lists[1][ia][1], 100);
  near(lists[1][ic][0], 200); near(lists[1][ic][1], 0);
});

test('pin status reports missing letters and order problems, and falls back', () => {
  const a = pinned(rectPoints(0, 0, 100, 100), { 0: 'A', 1: 'B' });
  assert.equal(pinStatus([a, pinned(rectPoints(0, 0, 50, 50), { 0: 'A' })]).problem, 'Key 2 has no pin B');
  const cross = pinStatus([
    pinned(rectPoints(0, 0, 100, 100), { 0: 'A', 1: 'B', 2: 'C', 3: 'D' }),
    pinned(rectPoints(0, 0, 100, 100), { 0: 'A', 1: 'C', 2: 'B', 3: 'D' }),
  ]);
  assert.equal(cross.active, false);
  assert.match(cross.problem!, /different order/);
  assert.equal(pinStatus([a, pinned(rectPoints(0, 0, 50, 50), { 3: 'A', 2: 'B' })]).active, true);
  // Fallback still gives equal lengths.
  const { lists } = normalizeTrack([shapeKey(0, a), shapeKey(1, { points: starPoints(0, 0, 50, 50, 5, 0.4), closed: true })]);
  assert.equal(lists[0].length, lists[1].length);
});

test('pins on rounded corners and open paths', () => {
  const r = pinned(rectPoints(0, 0, 100, 100, 10), { 0: 'A', 2: 'B' });
  const s = pinned(starPoints(300, 50, 50, 50, 5, 0.4), { 0: 'A', 5: 'B' });
  const { lists } = normalizeTrack([shapeKey(0, r), shapeKey(1, s)]);
  assert.equal(lists[0].length, lists[1].length);
  const line1 = pinned([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }], { 1: 'A' }, false);
  const line2 = pinned([{ x: 0, y: 50 }, { x: 10, y: 50 }, { x: 20, y: 50 }, { x: 100, y: 50 }], { 2: 'A' }, false);
  const o = normalizeTrack([shapeKey(0, line1), shapeKey(1, line2)]);
  const i = startsAt(o.lists[0], 50, 0);
  near(o.lists[1][i][0], 20); near(o.lists[1][i][1], 50);
});
