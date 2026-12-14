import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addGenerator, fromInputView, inputView, makeEditable, registerGenerator, removeGenerator, runGenerators, setGeneratorOff, toInputView } from './generators';
import { upsertKey } from './keyframes';
import { valueAt } from './interpolate';
import { makeShape } from './shapes';
import { cutRange } from './retime';
import { cloneWithNewIds } from './transformGeom';
import { removeNode } from './tree';
import type { Generator, GeneratorKind, Keyframe, Project, SceneNode } from './types';

// A test generator: X becomes the user's X plus `dx`, from `from` on (keys at from and to).
registerGenerator({
  kind: 'test' as GeneratorKind,
  rank: 9,
  writes: (_p, g) => (g.settings.ids as string[]).map((nodeId) => ({ nodeId, prop: 'x' as const })),
  reads: () => [],
  run: (p, g) => (g.settings.ids as string[]).map((nodeId) => {
    const n = find(p.nodes, nodeId)!;
    const own = n.tracks.x;
    const at = (t: number) => (valueAt(own, t, n.base.x) as number) + (g.settings.dx as number);
    runs++;
    const keys: Keyframe[] = [...(own ?? []).filter((k) => k.time < g.from), { id: `gen-${g.id}-0`, time: g.from, value: at(g.from), easing: 'linear' }, { id: `gen-${g.id}-1`, time: g.to, value: at(g.to), easing: 'linear' }];
    return { nodeId, prop: 'x' as const, keys };
  }),
});
let runs = 0;

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const find = (list: SceneNode[], id: string): SceneNode | null => { for (const n of list) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 4, background: '#fff', nodes } as Project);
/** What the store's edit() does. */
const edit = (p: Project, fn: (d: Project) => void): Project => { const d = structuredClone(p); toInputView(d); fn(d); fromInputView(d); return d; };
const gen = (id: string, ids: string[], dx = 100): Generator => ({ id, kind: 'test' as GeneratorKind, label: 'Test', from: 1, to: 2, settings: { ids, dx } });
const xs = (n: SceneNode | null) => n?.tracks.x?.map((k) => [k.time, k.value]);

function setup() {
  const b = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, o, 'b');
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 2, 20, 'linear');
  let p = proj([b]);
  p = edit(p, (d) => addGenerator(d, gen('g1', [b.id])));
  return { p, id: b.id };
}

test('a generator writes its result; the user\'s keys stay underneath', () => {
  const { p, id } = setup();
  const n = find(p.nodes, id)!;
  assert.deepEqual(xs(n), [[0, 0], [1, 110], [2, 120]]);
  assert.deepEqual(n.driven?.x?.input.map((k) => [k.time, k.value]), [[0, 0], [2, 20]]);
  assert.deepEqual(n.driven?.x?.by, ['g1']);
  // The editing UI sees the user's keys; the canvas the result.
  assert.deepEqual(xs(find(inputView(p).nodes, id)), [[0, 0], [2, 20]]);
  assert.equal(inputView(proj([makeShape('rect', { x: 0, y: 0 }, { x: 1, y: 1 }, o, 'r')])).nodes.length, 1);
});

test('editing changes the user\'s keys, and the result is made again', () => {
  const { p, id } = setup();
  const p2 = edit(p, (d) => { upsertKey(find(d.nodes, id)!, 'x', 2, 50); });
  assert.deepEqual(xs(find(p2.nodes, id)), [[0, 0], [1, 125], [2, 150]]);
  assert.deepEqual(find(p2.nodes, id)!.driven!.x!.input.map((k) => [k.time, k.value]), [[0, 0], [2, 50]]);
  // Changing a setting also re-runs it.
  const p3 = edit(p2, (d) => { d.generators![0].settings.dx = 0; });
  assert.deepEqual(xs(find(p3.nodes, id)), [[0, 0], [1, 25], [2, 50]]);
});

test('unchanged inputs use the cache', () => {
  const { p, id } = setup();
  const before = runs;
  const p2 = edit(p, (d) => { d.name = 'renamed'; });
  assert.equal(runs, before);
  assert.deepEqual(xs(find(p2.nodes, id)), xs(find(p.nodes, id)));
});

test('turning off gives the user\'s keys back; on again, the result', () => {
  const { p, id } = setup();
  const off = edit(p, (d) => setGeneratorOff(d, 'g1', true));
  assert.deepEqual(xs(find(off.nodes, id)), [[0, 0], [2, 20]]);
  assert.ok(find(off.nodes, id)!.driven?.x, 'still driven while off');
  const on = edit(off, (d) => setGeneratorOff(d, 'g1', false));
  assert.deepEqual(xs(find(on.nodes, id)), [[0, 0], [1, 110], [2, 120]]);
});

test('deleting it restores the keys exactly; Make editable keeps the result as plain keys', () => {
  const { p, id } = setup();
  const del = edit(p, (d) => removeGenerator(d, 'g1'));
  assert.deepEqual(xs(find(del.nodes, id)), [[0, 0], [2, 20]]);
  assert.equal(find(del.nodes, id)!.driven, undefined);
  assert.equal(del.generators, undefined);
  const baked = edit(p, (d) => makeEditable(d, 'g1'));
  assert.deepEqual(xs(find(baked.nodes, id)), [[0, 0], [1, 110], [2, 120]]);
  assert.equal(find(baked.nodes, id)!.driven, undefined);
  assert.equal(baked.generators, undefined);
  // …and they are ordinary keys now: editing them edits them.
  const ed = edit(baked, (d) => { upsertKey(find(d.nodes, id)!, 'x', 1, 0); });
  assert.deepEqual(xs(find(ed.nodes, id)), [[0, 0], [1, 0], [2, 120]]);
});

test('a generator whose layers are all gone goes too', () => {
  const { p, id } = setup();
  const p2 = edit(p, (d) => { removeNode(d.nodes, id); });
  assert.equal(p2.generators, undefined);
});

test('time edits move the user\'s keys and the generator\'s range', () => {
  const { p, id } = setup();
  const p2 = edit(p, (d) => cutRange(d, 0.25, 0.75)); // half a second out, before the range
  const g = p2.generators![0];
  assert.equal(g.from, 0.5); assert.equal(g.to, 1.5);
  // The cut splits the user's keys at its edges (as it always does); the key at 2 s is now at 1.5 s.
  const input = find(p2.nodes, id)!.driven!.x!.input;
  assert.equal(input[0].time, 0); assert.equal(input[input.length - 1].time, 1.5);
  const out = xs(find(p2.nodes, id))!;
  assert.deepEqual(out.slice(-2).map(([t]) => t), [0.5, 1.5]);
  assert.equal(out[out.length - 1][1], 120);
});

test('copies don\'t take the generator along', () => {
  const { p, id } = setup();
  const copy = cloneWithNewIds(find(p.nodes, id)!);
  assert.equal(copy.driven, undefined);
  assert.equal(copy.tracks.x?.length, 3); // copied from the canvas: the result
});

test('a generator of a kind this build doesn\'t know leaves its layers exactly as they are', () => {
  const { p, id } = setup();
  const p2 = structuredClone(p);
  p2.generators![0].kind = 'fromTheFuture' as GeneratorKind;
  const p3 = edit(p2, (d) => { upsertKey(find(d.nodes, id)!, 'y', 0, 5); });
  assert.deepEqual(xs(find(p3.nodes, id)), [[0, 0], [1, 110], [2, 120]]);
  assert.ok(find(p3.nodes, id)!.driven?.x);
  assert.equal(p3.generators?.length, 1);
});

test('two generators on one track run in order, each on the one before', () => {
  const { p, id } = setup();
  const p2 = edit(p, (d) => addGenerator(d, { ...gen('g2', [id], 1000), from: 3, to: 4 }));
  const n = find(p2.nodes, id)!;
  assert.deepEqual(n.driven!.x!.by, ['g1', 'g2']);
  // g2 starts from g1's result (keys before 3 kept) and adds 1000 after.
  assert.deepEqual(xs(n), [[0, 0], [1, 110], [2, 120], [3, 1120], [4, 1120]]);
  // Without generators, runGenerators changes nothing.
  const plain = proj([makeShape('rect', { x: 0, y: 0 }, { x: 1, y: 1 }, o, 'r')]);
  const before = JSON.stringify(plain);
  runGenerators(plain);
  assert.equal(JSON.stringify(plain), before);
});

test('saving and opening a project keeps its generators (and the user\'s keys under the results)', async () => {
  const { parseProject, serializeProject } = await import('./projectFile');
  const { p, id } = setup();
  const back = parseProject(serializeProject(p));
  assert.equal(back.generators?.length, 1);
  assert.deepEqual(back.generators![0], p.generators![0]);
  assert.deepEqual(find(back.nodes, id)!.driven, find(p.nodes, id)!.driven);
});
