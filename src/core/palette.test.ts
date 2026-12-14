import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replaceColor, usedColors } from './palette';
import { pathNode } from './shapes';
import { upsertKey } from './keyframes';
import { rectPoints } from './pathPoints';
import type { Project, SceneNode } from './types';

const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#FFFFFF', nodes } as Project);

test('lists colours however they are written, and replaces every one', () => {
  const a = pathNode('a', rectPoints(0, 0, 10, 10), true, { fill: '#F00' });
  const b = pathNode('b', rectPoints(0, 0, 10, 10), true, { fill: '#00f' });
  b.base.stroke = '#ff0000';
  upsertKey(b, 'fill', 0, '#00f'); upsertKey(b, 'fill', 1, '#ff0000');
  const g = { ...pathNode('g', [], false, {}), type: 'group' as const, children: [b] };
  const p = proj([a, g]);
  const used = usedColors(p);
  assert.deepEqual(used.find((u) => u.color === '#ff0000'), { color: '#ff0000', uses: 3, layers: 2 });
  assert.ok(used.some((u) => u.color === '#ffffff'));
  // Only inside the group:
  assert.equal(usedColors(p, [g.id]).find((u) => u.color === '#ff0000')!.uses, 2);
  const n = replaceColor(p, '#ff0000', '#22c55e');
  assert.equal(n, 3);
  assert.equal(a.base.fill, '#22c55e');
  assert.equal(b.base.stroke, '#22c55e');
  assert.equal(b.tracks.fill![1].value, '#22c55e');
  assert.equal(b.tracks.fill![0].value, '#00f');
  assert.equal(usedColors(p).some((u) => u.color === '#ff0000'), false);
  // Scoped replace leaves the rest alone.
  replaceColor(p, '#22c55e', '#000000', [g.id]);
  assert.equal(a.base.fill, '#22c55e');
  assert.equal(b.base.stroke, '#000000');
});
