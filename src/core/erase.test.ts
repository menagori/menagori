import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eraseAlong, eraseFill, eraseLine } from './erase';
import { ringArea } from './arrangement';
import { pathNode } from './shapes';
import { emptyGroup } from './groups';
import { shapeAt } from './keyframes';
import type { SceneNode, Vec } from './types';

let k = 0;
const id = () => `n${++k}`;
const area = (pieces: Vec[][][]) => pieces.reduce((t, rings) => t + Math.abs(ringArea(rings[0])) - rings.slice(1).reduce((h, r) => h + Math.abs(ringArea(r)), 0), 0);

test('rubbing across the middle of a line leaves two pieces, each exactly where it was', () => {
  const pieces = eraseLine({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false }, [{ x: 50, y: -20 }, { x: 50, y: 20 }], 5)!;
  assert.equal(pieces.length, 2);
  const [a, b] = pieces;
  assert.deepEqual(a.points[0], { x: 0, y: 0 });
  assert.ok(Math.abs(a.points[a.points.length - 1].x - 45) < 0.6, JSON.stringify(a));
  assert.ok(Math.abs(b.points[0].x - 55) < 0.6, JSON.stringify(b));
  assert.deepEqual(b.points[b.points.length - 1], { x: 100, y: 0 });
});

test('a sweep that misses changes nothing; one along the whole line removes it', () => {
  assert.equal(eraseLine({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false }, [{ x: 50, y: 30 }], 5), null);
  assert.deepEqual(eraseLine({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false }, [{ x: -10, y: 0 }, { x: 110, y: 0 }], 5), []);
});

test('curves keep their curves away from the cut', () => {
  const s = { points: [{ x: 0, y: 0, out: { x: 0, y: -50 } }, { x: 100, y: 0, in: { x: 100, y: -50 }, out: { x: 100, y: 50 } }, { x: 200, y: 0, in: { x: 200, y: 50 } }], closed: false };
  const pieces = eraseLine(s, [{ x: 200, y: 0 }], 15)!;
  assert.equal(pieces.length, 1);
  assert.deepEqual(pieces[0].points[0], s.points[0]);
  assert.deepEqual(pieces[0].points[1].in, { x: 100, y: -50 });
});

test('a closed outline with no fill opens up where it is rubbed (one piece, going round)', () => {
  const sq = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], closed: true };
  const pieces = eraseLine(sq, [{ x: 50, y: 100 }], 5)!;
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].closed, false);
});

test('filled shapes: a bite, a cut in two, a hole, all gone', () => {
  const sq = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], closed: true };
  const bite = eraseFill(sq, [{ x: 100, y: 50 }], 10)!;
  assert.equal(bite.length, 1);
  assert.ok(Math.abs(area(bite) - (10000 - Math.PI * 100 / 2)) < 30, String(area(bite)));
  const two = eraseFill(sq, [{ x: 50, y: -20 }, { x: 50, y: 120 }], 5)!;
  assert.equal(two.length, 2);
  const hole = eraseFill(sq, [{ x: 50, y: 50 }], 10)!;
  assert.equal(hole.length, 1);
  assert.equal(hole[0].length, 2);
  assert.deepEqual(eraseFill(sq, [{ x: -50, y: 50 }, { x: 150, y: 50 }], 80), []);
  assert.equal(eraseFill(sq, [{ x: 300, y: 300 }], 10), null);
});

test('eraseAlong: works in layers inside groups and in their own coordinates; leaves locked and hidden ones', () => {
  const line = pathNode('line', [{ x: 0, y: 0 }, { x: 100, y: 0 }], false, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  line.base.x = 100; line.base.y = 100; // drawn at (100…200, 100) on the artboard
  const locked = { ...pathNode('locked', [{ x: 100, y: 100 }, { x: 200, y: 100 }], false, { fill: 'none', stroke: '#000', strokeWidth: 2 }), locked: true };
  const box = pathNode('box', [{ x: 300, y: 300 }, { x: 400, y: 300 }, { x: 400, y: 400 }, { x: 300, y: 400 }], true, { fill: '#f00', stroke: 'none' });
  const g: SceneNode = { ...emptyGroup('g', { x: 0, y: 0 }), children: [line, locked] };
  const root = [g, box];
  const r = eraseAlong(root, [{ x: 150, y: 80 }, { x: 150, y: 120 }], 5, 0, id);
  assert.equal(r.changed, 1);
  assert.equal(r.added.length, 1);
  assert.equal(g.children!.length, 3); // two pieces of the line, and the locked one untouched
  assert.equal(g.children![2], locked);
  const first = shapeAt(g.children![0], 0)!;
  // The eraser (5) meets the 2 px stroke 1 px sooner: cut near 50 − 6 = 44.
  assert.ok(Math.abs(first.points[first.points.length - 1].x - 44) < 1, JSON.stringify(first.points));
  // Rubbing the box away completely removes it.
  eraseAlong(root, [{ x: 280, y: 350 }, { x: 420, y: 350 }], 80, 0, id);
  assert.equal(root.length, 1);
});

test('eraseAlong inside an entered group leaves everything outside it alone', () => {
  const a = pathNode('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }], false, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  const b = pathNode('b', [{ x: 0, y: 0 }, { x: 100, y: 0 }], false, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  const g: SceneNode = { ...emptyGroup('g', { x: 0, y: 0 }), children: [a] };
  const root = [g, b];
  const r = eraseAlong(root, [{ x: 50, y: 0 }], 5, 0, id, g.id);
  assert.equal(r.changed, 1);
  assert.equal(root[1], b);
});
