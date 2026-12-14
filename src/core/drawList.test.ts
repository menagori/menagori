import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawList, layerMatrix, transformAttrMatrix } from './drawList';
import type { DrawItem, DrawLayer } from './drawList';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import type { Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);
const ap = (m: number[], x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

test('a layer is its transform and opacity around a shape with the values of that moment', () => {
  const b = makeShape('rect', { x: 0, y: 0 }, { x: 100, y: 50 }, o, 'b');
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 100, 'linear');
  upsertKey(b, 'opacity', 0, 1, 'linear'); upsertKey(b, 'opacity', 1, 0, 'linear');
  const [l] = drawList(proj([b]), 0.5).items as DrawLayer[];
  assert.equal(l.kind, 'layer');
  assert.equal(l.x, 50);
  assert.equal(l.opacity, 0.5);
  assert.equal(l.body[0].kind, 'shape');
});

test('layer matrices turn around the pivot like the SVG transform', () => {
  const l: DrawLayer = { kind: 'layer', id: 'a', x: 10, y: 20, rotation: 90, scale: 2, anchor: { x: 50, y: 25 }, opacity: 1, body: [] };
  const m = layerMatrix(l);
  const piv = ap(m, 50, 25);
  assert.ok(Math.abs(piv.x - 60) < 1e-9 && Math.abs(piv.y - 45) < 1e-9, 'the pivot only moves by x, y');
  const q = ap(m, 51, 25); // one unit right of the pivot → two units down after 90° and ×2
  assert.ok(Math.abs(q.x - 60) < 1e-9 && Math.abs(q.y - 47) < 1e-9, JSON.stringify(q));
  const t = transformAttrMatrix('translate(5 6) scale(2)');
  assert.deepEqual(ap(t, 1, 1), { x: 7, y: 8 });
});

test('echoes are faded earlier copies behind the layer; masks wrap their target; mask layers are not drawn', () => {
  const b = makeShape('ellipse', { x: 0, y: 0 }, { x: 20, y: 20 }, o, 'ball');
  b.smear = { echoes: 2 };
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 300, 'linear');
  const items = drawList(proj([b]), 0.5).items;
  assert.deepEqual(items.map((i) => i.kind), ['fade', 'fade', 'layer']);
  assert.ok((items[0] as { opacity: number }).opacity < (items[1] as { opacity: number }).opacity, 'farther back is fainter');

  const shown = makeShape('rect', { x: 0, y: 0 }, { x: 100, y: 100 }, o, 'shown');
  const mask = makeShape('ellipse', { x: 0, y: 0 }, { x: 50, y: 50 }, o, 'mask');
  shown.mask = { id: mask.id, invert: true };
  const m = drawList(proj([shown, mask]), 0).items;
  assert.equal(m.length, 1);
  const it = m[0] as Extract<DrawItem, { kind: 'masked' }>;
  assert.equal(it.kind, 'masked');
  assert.equal(it.invert, true);
  assert.equal((it.mask[0] as DrawLayer).id, mask.id);
});
