import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareUnchanged } from './share';

const layer = (id: string, x = 0) => ({ id, base: { x, y: 0 }, tracks: { x: [{ t: 0, v: x }] }, children: undefined as unknown });

test('share: an edit to one layer leaves the others the same objects', () => {
  const prev = { name: 'p', nodes: [layer('a'), layer('b'), { id: 'g', base: { x: 0, y: 0 }, children: [layer('c'), layer('d')] }] };
  const next = structuredClone(prev);
  (next.nodes[2].children as ReturnType<typeof layer>[])[1].base.x = 5;
  const out = shareUnchanged(prev, next);
  assert.notEqual(out, prev);
  assert.equal(out.nodes[0], prev.nodes[0]);
  assert.equal(out.nodes[1], prev.nodes[1]);
  assert.notEqual(out.nodes[2], prev.nodes[2]);
  const kids = out.nodes[2].children as unknown[];
  const before = prev.nodes[2].children as unknown[];
  assert.equal(kids[0], before[0]);
  assert.notEqual(kids[1], before[1]);
  assert.equal((kids[1] as { tracks: unknown }).tracks, (before[1] as { tracks: unknown }).tracks);
  assert.deepEqual(out, next);
});

test('share: nothing changed gives the same project; adding, removing and reordering keep layers by id', () => {
  const prev = { nodes: [layer('a', 1), layer('b', 2), layer('c', 3)] };
  assert.equal(shareUnchanged(prev, structuredClone(prev)), prev);

  const moved = structuredClone(prev);
  moved.nodes.reverse();
  moved.nodes.splice(1, 1); // b goes
  moved.nodes.push(layer('n', 9));
  const out = shareUnchanged(prev, moved);
  assert.deepEqual(out.nodes.map((n) => n.id), ['c', 'a', 'n']);
  assert.equal(out.nodes[0], prev.nodes[2]);
  assert.equal(out.nodes[1], prev.nodes[0]);
  assert.equal(out.nodes[2], moved.nodes[2]);
  assert.notEqual(out.nodes, prev.nodes);
});

test('share: added or removed keys and plain values count as changes', () => {
  const prev = { a: { x: 1 }, b: [1, 2, 3], c: 'k' } as Record<string, unknown>;
  const extra = { ...structuredClone(prev), d: 1 };
  assert.notEqual(shareUnchanged(prev, extra), prev);
  const fewer = structuredClone(prev);
  delete fewer.c;
  const out = shareUnchanged(prev, fewer);
  assert.notEqual(out, prev);
  assert.equal(out.a, prev.a);
  const arr = structuredClone(prev);
  (arr.b as number[])[2] = 4;
  const o2 = shareUnchanged(prev, arr);
  assert.notEqual(o2.b, prev.b);
  assert.equal(o2.a, prev.a);
});

test('copyLayers: only the named layers are copied, the groups around them are new, the rest shared', async () => {
  const { copyLayers } = await import('./share');
  type L = { id: string; children?: L[] };
  const prev = { name: 'p', nodes: [layer('a'), { id: 'g', base: { x: 0, y: 0 }, children: [layer('c'), { id: 'h', children: [layer('d'), layer('e')] }] }, layer('b')] } as unknown as { name: string; nodes: L[] };
  const next = copyLayers(prev, ['d']);
  type G = { id: string; children: G[]; base?: { x: number } };
  const g = next.nodes[1] as unknown as G, pg = prev.nodes[1] as unknown as G;
  assert.notEqual(next, prev);
  assert.equal(next.nodes[0], prev.nodes[0]);
  assert.equal(next.nodes[2], prev.nodes[2]);
  assert.notEqual(g, pg);
  assert.equal(g.children[0], pg.children[0]);
  assert.notEqual(g.children[1], pg.children[1]);
  assert.notEqual(g.children[1].children[0], pg.children[1].children[0]);
  assert.equal(g.children[1].children[1], pg.children[1].children[1]);
  // The copy is deep: changing it leaves the original alone.
  g.children[1].children[0].base!.x = 9;
  assert.equal(pg.children[1].children[0].base!.x, 0);
  assert.deepEqual(copyLayers(prev, []).nodes, prev.nodes);
  assert.equal(copyLayers(prev, ['zz']).nodes, prev.nodes);
});
