import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bakeBend, bendAngleAt, bendKeyTimes, bendPivot, bendPoint, bendWeight } from './bend';
import { pathNode } from './shapes';
import { shapeAt } from './keyframes';
import { defaultBase } from './types';
import type { SceneNode } from './types';

const joint = [{ x: 0, y: 100 }, { x: 100, y: 100 }];

test('weights: nothing at the joint, all of it a zone away', () => {
  assert.equal(bendWeight({ x: 50, y: 100 }, joint, 60), 0);
  assert.equal(bendWeight({ x: 0, y: 100 }, joint, 60), 0);
  assert.equal(bendWeight({ x: 50, y: 160 }, joint, 60), 1);
  assert.equal(bendWeight({ x: 50, y: 130 }, joint, 60), 0.5);
});

test('bending keeps the joint and turns the far end fully', () => {
  const h = { x: 50, y: 100 };
  assert.deepEqual(bendPoint({ x: 100, y: 100 }, h, joint, 60, 90), { x: 100, y: 100 });
  const far = bendPoint({ x: 50, y: 200 }, h, joint, 60, 90);
  assert.ok(Math.abs(far.x - -50) < 1e-9 && Math.abs(far.y - 100) < 1e-9, JSON.stringify(far));
});

test('angle over time, and in-between keys for long bends', () => {
  const b = { joint, zone: 60, keys: [{ time: 0, angle: 0, easing: 'linear' as const }, { time: 1, angle: 60, easing: 'linear' as const }] };
  assert.equal(bendAngleAt(b, 0.5), 30);
  assert.equal(bendAngleAt(b, 5), 60);
  assert.equal(bendKeyTimes(b).length, 7, '60° in 10° steps');
});

test('baking writes outline keys from the rest outline; clearing removes them', () => {
  const f = pathNode('leg', [{ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 50, y: 200 }], true, {});
  const part: SceneNode = { id: 'p', name: 'Part 1', type: 'group', base: defaultBase(), anchor: { x: 50, y: 100 }, geom: {}, tracks: {}, children: [f] };
  part.bend = { joint, zone: 60, keys: [{ time: 0, angle: 0, easing: 'linear' }, { time: 1, angle: 90, easing: 'linear' }] };
  bakeBend(part);
  assert.equal(f.tracks.shape!.length, 10, '0, 10° steps, 90');
  const end = shapeAt(f, 1)!.points;
  assert.deepEqual(end.slice(0, 2).map((p) => [p.x, p.y]), [[0, 100], [100, 100]], 'the joint stays');
  // Turning clockwise (tip to the left): round the joint's left end, the inside of the bend.
  assert.deepEqual([end[2].x, end[2].y], [-100, 150], 'the tip turned 90° round the inner end');
  assert.deepEqual(f.geom.points!.map((p) => [p.x, p.y]), [[0, 100], [100, 100], [50, 200]], 'the rest outline is untouched');
  part.bend.keys = [];
  bakeBend(part);
  assert.equal(f.tracks.shape, undefined);
});

test('an edge joint bends round its inner end: the part never crosses back over the joint', () => {
  const centre = { x: 50, y: 160 };
  assert.deepEqual(bendPivot(joint, { x: 50, y: 100 }, 60, centre), { x: 0, y: 100 }, 'tip to the left: left end');
  assert.deepEqual(bendPivot(joint, { x: 50, y: 100 }, -60, centre), { x: 100, y: 100 }, 'tip to the right: right end');
  assert.deepEqual(bendPivot([{ x: 5, y: 5 }], { x: 5, y: 5 }, 60, centre), { x: 5, y: 5 }, 'one corner: the hinge');
  // Every point of a tail below the joint stays below it at 80°.
  for (let y = 110; y <= 220; y += 10) for (let x = 0; x <= 100; x += 10) {
    const q = bendPoint({ x, y }, bendPivot(joint, { x: 50, y: 100 }, 80, centre), joint, 60, 80);
    assert.ok(q.y >= 100 - 1e-6, `(${x},${y}) → ${q.x.toFixed(1)},${q.y.toFixed(1)}`);
  }
});
