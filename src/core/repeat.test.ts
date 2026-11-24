import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRepeat, repeatPlacements } from './repeat';
import { pathNode } from './shapes';
import { layerMatrices } from './worldPoints';
import { drawList } from './drawList';
import { emptyProject } from './sample';
import type { SceneNode } from './types';

const box = { x: 0, y: 0, w: 20, h: 10 };
let k = 0;
const gid = () => `g${++k}`;

test('grid: columns and rows, the gap between them', () => {
  const p = repeatPlacements({ kind: 'grid', cols: 3, rows: 2, gapX: 5, gapY: 2 }, box);
  assert.equal(p.length, 5);
  assert.deepEqual(p.map((q) => [q.dx, q.dy]), [[25, 0], [50, 0], [0, 12], [25, 12], [50, 12]]);
});

test('round a centre: evenly spread, turned or just moved', () => {
  const turned = repeatPlacements({ kind: 'round', count: 4, radius: 100, sweep: 360, turn: true }, box);
  assert.deepEqual(turned.map((q) => q.turn), [90, 180, 270]);
  assert.deepEqual(turned[0].about, { x: 10, y: 105 });
  const moved = repeatPlacements({ kind: 'round', count: 4, radius: 100, sweep: 360, turn: false }, box);
  assert.deepEqual([moved[0].dx, moved[0].dy, moved[0].turn], [100, 100, 0]);
  // A half circle with 3 copies: start, middle and end.
  assert.deepEqual(repeatPlacements({ kind: 'round', count: 3, radius: 50, sweep: 180, turn: true }, box).map((q) => q.turn), [90, 180]);
});

test('along a path: equal steps from its start to its end, turned with it', () => {
  const p = repeatPlacements({ kind: 'path', count: 3, turn: true }, box, { pts: [{ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 200 }], closed: false });
  assert.equal(p.length, 3);
  assert.deepEqual(p.map((q) => [q.dx, q.dy, q.turn]), [[-10, 95, 0], [90, 95, 0], [90, 195, 90]]);
});

test('the repeat group: originals and copies; turned copies are wrapped; delays shift each copy', () => {
  const sq = pathNode('sq', [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }], true, { fill: '#f00' });
  sq.tracks.opacity = [{ id: 'a', time: 0, value: 0, easing: 'linear' }, { id: 'b', time: 1, value: 1, easing: 'linear' }];
  const g = buildRepeat([sq], repeatPlacements({ kind: 'round', count: 3, radius: 100, sweep: 360, turn: true }, box), 0.25, gid);
  assert.equal(g.children!.length, 3);
  assert.equal(g.children![0], sq);
  const copy = g.children![2];
  assert.equal(copy.type, 'group');
  assert.equal(copy.base.rotation, 240);
  const inner = copy.children![0] as SceneNode;
  assert.notEqual(inner.id, sq.id);
  assert.deepEqual(inner.tracks.opacity!.map((q) => q.time), [0.5, 1.5]);
  // Drawn where expected: the turned copy's pivot point stays at the centre below.
  const p = emptyProject();
  p.nodes = [g];
  const m = layerMatrices(drawList(p, 0).items).get(copy.id)!.world;
  const q = { x: m[0] * 10 + m[2] * 5 + m[4], y: m[1] * 10 + m[3] * 5 + m[5] };
  // The selection's middle (10, 5) turned by 240° round (10, 105).
  const r = (240 * Math.PI) / 180;
  assert.ok(Math.abs(q.x - (10 + 100 * Math.sin(r))) < 1e-6 && Math.abs(q.y - (105 - 100 * Math.cos(r))) < 1e-6, JSON.stringify(q));
});

test('along a path every copy lands on its own spot (copies are not moved twice)', () => {
  const sq = pathNode('sq', [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }], true, { fill: '#f00' });
  const pl = repeatPlacements({ kind: 'path', count: 3, turn: false }, box, { pts: [{ x: 0, y: 100 }, { x: 200, y: 100 }], closed: false });
  const g = buildRepeat([sq], pl, 0, gid, true);
  assert.deepEqual(g.children!.map((c) => [c.base.x, c.base.y]), [[-10, 95], [90, 95], [190, 95]]);
});
