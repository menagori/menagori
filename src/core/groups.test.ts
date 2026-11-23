import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addInto, chainTo, emptyGroup, placeInside } from './groups';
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
