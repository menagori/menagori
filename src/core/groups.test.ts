import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addInto, chainTo, emptyGroup, moveBetween, placeInside } from './groups';
import { insideMatrix } from './meshGroup';
import { emptyProject } from './sample';
import { pathNode } from './shapes';
import { staticSvg, animatedSvg } from './svgExport';
import { drawList, layerMatrix, mulMat, IDENTITY } from './drawList';
import type { DrawItem, Mat2D } from './drawList';
import type { Project, Vec } from './types';

/** Where a point of layer `id` (its own coordinates) ends up on the artboard. */
function onArtboard(p: Project, id: string, q: Vec): Vec {
  let found: Vec | null = null;
  const go = (items: DrawItem[], m: Mat2D) => {
    for (const it of items) if (it.kind === 'layer') {
      const mm = mulMat(m, layerMatrix(it));
      if (it.id === id) found = { x: mm[0] * q.x + mm[2] * q.y + mm[4], y: mm[1] * q.x + mm[3] * q.y + mm[5] };
      go(it.body, mm);
    }
  };
  go(drawList(p, 0).items, IDENTITY);
  return found!;
}

test('groups: an empty group draws nothing and exports cleanly', () => {
  const p = emptyProject();
  p.nodes.push(emptyGroup('Group 1', { x: 400, y: 225 }));
  assert.ok(staticSvg(p, 0).includes('</svg>'));
  assert.ok(!staticSvg(p, 0).includes('NaN'));
  const anim = animatedSvg({ ...p, mode: 'animated' });
  assert.ok(anim.includes('</svg>') && !anim.includes('NaN'));
});

test('groups: a new layer put inside a moved, turned and scaled group shows where it was drawn', () => {
  const p = emptyProject();
  const g = emptyGroup('Head', { x: 100, y: 100 });
  g.base = { ...g.base, x: 50, y: -20, rotation: 30, scale: 2 };
  p.nodes.push(g);
  const line = pathNode('Line', [{ x: 300, y: 200 }, { x: 360, y: 240 }], false, { fill: 'none', stroke: '#000', strokeWidth: 3 });
  const wantA = onArtboard({ ...p, nodes: [...p.nodes, line] }, line.id, { x: 300, y: 200 });
  const wantB = onArtboard({ ...p, nodes: [...p.nodes, line] }, line.id, { x: 360, y: 240 });
  addInto(p, g.id, [line], 0);
  assert.equal(p.nodes.length, 1);
  assert.equal(p.nodes[0].children!.length, 1);
  const a = onArtboard(p, line.id, { x: 300, y: 200 });
  const b = onArtboard(p, line.id, { x: 360, y: 240 });
  for (const [got, want] of [[a, wantA], [b, wantB]] as const) {
    assert.ok(Math.hypot(got.x - want.x, got.y - want.y) < 0.05, `${JSON.stringify(got)} ≈ ${JSON.stringify(want)}`);
  }
  // The group's scale is undone on the layer, so its stroke looks as wide as drawn.
  assert.ok(Math.abs(p.nodes[0].children![0].base.scale - 0.5) < 1e-6);
  assert.deepEqual(chainTo(p.nodes, line.id), [g.id, line.id]);
});

test('groups: without a group, new layers go on top of the artboard unchanged', () => {
  const p = emptyProject();
  const line = pathNode('Line', [{ x: 0, y: 0 }, { x: 10, y: 0 }], false, { fill: 'none', stroke: '#000', strokeWidth: 3 });
  addInto(p, null, [line], 0);
  assert.equal(p.nodes[0], line);
  assert.equal(placeInside(line, p, 'nope', 0), line);
});

test('groups: moveBetween keeps a layer in place when it goes from one turned group into another', () => {
  const p = emptyProject();
  const a = emptyGroup('A', { x: 100, y: 100 });
  a.base = { ...a.base, x: 30, y: 10, rotation: 40, scale: 1.5 };
  const b = emptyGroup('B', { x: 200, y: 50 });
  b.base = { ...b.base, x: -60, y: 80, rotation: -25, scale: 0.8 };
  const line = pathNode('Line', [{ x: 120, y: 90 }, { x: 180, y: 140 }], false, { fill: 'none', stroke: '#000', strokeWidth: 3 });
  a.children = [line];
  p.nodes.push(a, b);
  const want = [onArtboard(p, line.id, { x: 120, y: 90 }), onArtboard(p, line.id, { x: 180, y: 140 })];
  const moved = moveBetween(line, insideMatrix(p.nodes, a.id, 0)!, insideMatrix(p.nodes, b.id, 0)!);
  assert.notEqual(moved, line, 'a new node');
  assert.equal(line.base.rotation, 0, 'the original is not changed');
  a.children = [];
  b.children = [moved];
  const got = [onArtboard(p, line.id, { x: 120, y: 90 }), onArtboard(p, line.id, { x: 180, y: 140 })];
  for (let i = 0; i < 2; i++) assert.ok(Math.hypot(got[i].x - want[i].x, got[i].y - want[i].y) < 0.05, `${JSON.stringify(got[i])} ≈ ${JSON.stringify(want[i])}`);
});

test('groups: moveBetween with only a move between the two moves position keys too', () => {
  const line = pathNode('Line', [{ x: 0, y: 0 }, { x: 10, y: 0 }], false, { fill: 'none', stroke: '#000', strokeWidth: 3 });
  line.tracks.x = [{ id: 'k0', time: 0, value: 5, easing: 'linear' }, { id: 'k1', time: 1, value: 50, easing: 'linear' }];
  const moved = moveBetween(line, [1, 0, 0, 1, 20, 30], [1, 0, 0, 1, 0, 0]);
  assert.deepEqual(moved.tracks.x!.map((k) => k.value), [25, 70]);
  assert.equal(moved.base.y, line.base.y + 30);
  assert.deepEqual(line.tracks.x!.map((k) => k.value), [5, 50], 'the original keys are not changed');
  // Same coordinates: the node itself.
  assert.equal(moveBetween(line, IDENTITY, IDENTITY), line);
});
