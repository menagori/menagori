import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addGenerator, fromInputView, inputView, makeEditable, removeGenerator, toInputView } from './generators';
import { LIVE_KIND, clearLiveResults, liveError, liveKey, putLiveResult, seedLive, setLiveRequester } from './liveScripts';
import type { LiveRequest, LiveSet } from './liveScripts';
import { setCustomMotionScripts } from './motionScripts/index';
import type { MotionScript } from './motionScripts/types';
import { cleanMotionResult } from './motionScripts/validate';
import { valueAt } from './interpolate';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { lookupNode } from './tree';
import type { Generator, Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);

/** An edit as the store makes one: on the user's own keys, then the generators write again. */
function edit(p: Project, fn: (d: Project) => void): Project {
  const d = structuredClone(p);
  toInputView(d);
  fn(d);
  fromInputView(d);
  return d;
}
const x = (p: Project, id: string, t: number) => valueAt(lookupNode(p.nodes, id)!.tracks.x ?? [], t, 0) as number;

const live = (script: string, layers: string[], props: string[], values = {}): Generator => ({ id: `live-${script}-${layers.join()}`, kind: LIVE_KIND, label: 'live', from: 0, to: 2, settings: { script, name: script, layers, props, values } });

function boxWithKeys(): SceneNode {
  const n = makeShape('rect', { x: 0, y: 0 }, { x: 20, y: 20 }, o, 'box');
  upsertKey(n, 'x', 0, 0, 'linear'); upsertKey(n, 'x', 2, 200, 'linear');
  return n;
}

test('a built-in script kept live runs again when the keys under it change, and gives them back when removed', () => {
  clearLiveResults();
  const n = boxWithKeys();
  let p = edit(proj([n]), (d) => addGenerator(d, live('on-twos', [n.id], ['x'])));
  // On twos: the value holds for two frames.
  assert.equal(x(p, n.id, 1 / 30), x(p, n.id, 0));
  assert.ok(lookupNode(p.nodes, n.id)!.driven?.x, 'x is written by it');
  assert.equal(inputView(p).nodes[0].tracks.x!.length, 2, 'your own two keys are underneath');
  // Change the hand keys: the result follows.
  p = edit(p, (d) => { lookupNode(d.nodes, n.id)!.tracks.x![1].value = 400; });
  assert.ok(Math.abs(x(p, n.id, 2) - 400) < 1e-6);
  assert.equal(x(p, n.id, 3 / 30), x(p, n.id, 2.5 / 30), 'still on twos');
  // Make editable keeps the steps as keys; remove gives the two keys back.
  const kept = edit(p, (d) => makeEditable(d, live('on-twos', [n.id], ['x']).id));
  assert.ok(!kept.generators?.length && lookupNode(kept.nodes, n.id)!.tracks.x!.length > 2);
  const gone = edit(p, (d) => removeGenerator(d, live('on-twos', [n.id], ['x']).id));
  assert.equal(lookupNode(gone.nodes, n.id)!.tracks.x!.length, 2);
});

const SHIFT = `const settings = [{ key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 500, default: 50 }];
function run(input, h) {
  const out = h.result();
  for (const t of input.targets) h.set(out, t, 'x', h.keys(t, 'x').map((k) => ({ ...k, value: k.value + input.values.amount })));
  return out;
}`;
const custom = (approved = true): MotionScript => ({ id: 'custom-shift', name: 'Shift', tip: '', settings: [{ key: 'amount', label: 'Amount', kind: 'number', unit: '', min: 0, max: 500, default: 50, tip: '' }], run: () => ({ set: [] }), custom: { code: SHIFT, approved } });

/** Runs a request the way the editor's sandbox does: the worker source, then the result checked. */
async function answer(req: LiveRequest): Promise<void> {
  const { workerSource } = await import('../state/scriptSandbox');
  const reply = await new Promise<{ ok: boolean; value?: unknown; error?: string }>((ok) => {
    const self: { postMessage: (m: unknown) => void; onmessage?: (e: { data: unknown }) => void } = { postMessage: (m) => ok(m as { ok: boolean }) };
    new Function('self', workerSource(req.code, 'motion'))(self);
    self.onmessage!({ data: { type: 'run', id: 1, input: req.input } });
  });
  assert.ok(reply.ok, reply.error);
  const clean = cleanMotionResult(reply.value, req.check);
  assert.ok(clean.ok);
  putLiveResult(req.genId, req.key, clean.value.set as LiveSet);
}

test('a custom live script runs in the sandbox: the last result shows until the answer comes, then it is written', async () => {
  clearLiveResults();
  setCustomMotionScripts([custom()]);
  const asked: LiveRequest[] = [];
  setLiveRequester((r) => asked.push(r));
  try {
    const n = boxWithKeys();
    const g = live('custom-shift', [n.id], ['x'], { amount: 30 });
    let p = edit(proj([n]), (d) => addGenerator(d, g));
    assert.equal(asked.length, 1, 'asked for a run');
    assert.equal(x(p, n.id, 1), 100, 'no result yet: its own keys');
    await answer(asked.shift()!);
    p = edit(p, () => {});
    assert.equal(x(p, n.id, 1), 130, 'the answer is written');
    assert.equal(asked.length, 0, 'nothing more to run');
    // A change under it: the old result shows (not the bare keys) until the new answer.
    p = edit(p, (d) => { lookupNode(d.nodes, n.id)!.tracks.x![1].value = 400; });
    assert.equal(asked.length, 1);
    assert.equal(x(p, n.id, 2), 230, 'the last result meanwhile');
    await answer(asked.shift()!);
    p = edit(p, () => {});
    assert.equal(x(p, n.id, 2), 430);
    // Its settings are part of what it reads.
    p = edit(p, (d) => { const gg = d.generators![0]; gg.settings = { ...gg.settings, values: { amount: 0 } }; });
    await answer(asked.shift()!);
    p = edit(p, () => {});
    assert.equal(x(p, n.id, 2), 400);
    // Undo to an earlier project: its keys are the result for its inputs, so nothing runs.
    const before = asked.length;
    const reopened = structuredClone(p);
    clearLiveResults();
    seedLive(reopened);
    const again = edit(reopened, () => {});
    assert.equal(asked.length, before, 'seeded: no run');
    assert.equal(x(again, n.id, 2), 400);
  } finally { setLiveRequester(null); setCustomMotionScripts([]); }
});

test('a live script whose script is missing or not trusted leaves its keys as they are', () => {
  clearLiveResults();
  setCustomMotionScripts([custom()]);
  const n = boxWithKeys();
  const g = live('custom-shift', [n.id], ['x'], { amount: 30 });
  // As saved: the result written, the hand keys underneath.
  let p = edit(proj([n]), (d) => addGenerator(d, g));
  const node = lookupNode(p.nodes, n.id)!;
  node.tracks.x = node.tracks.x!.map((k) => ({ ...k, value: (k.value as number) + 30 }));
  putLiveResult(g.id, liveKey(inputView(p), g), [{ id: n.id, prop: 'x', keys: node.tracks.x }]);
  for (const scripts of [[], [custom(false)]]) {
    setCustomMotionScripts(scripts);
    const q = edit(p, (d) => { lookupNode(d.nodes, n.id)!.tracks.y = [{ id: 'y', time: 0, value: 5, easing: 'linear' }]; });
    assert.equal(x(q, n.id, 1), 130, 'kept as it was');
    // Make editable keeps those keys.
    const kept = edit(q, (d) => makeEditable(d, g.id));
    assert.equal(x(kept, n.id, 1), 130);
    assert.ok(!kept.generators?.length && !lookupNode(kept.nodes, n.id)!.driven);
  }
  setCustomMotionScripts([]);
  p = edit(p, () => {});
});

test('a script that fails keeps its last result and says why', () => {
  clearLiveResults();
  setCustomMotionScripts([{ ...custom(), custom: { code: 'import("x")', approved: true } }]);
  try {
    const n = boxWithKeys();
    const g = live('custom-shift', [n.id], ['x']);
    edit(proj([n]), (d) => addGenerator(d, g));
    assert.ok(liveError(g.id)?.error, 'the code check refused it');
  } finally { setCustomMotionScripts([]); }
});

test('a live walk cycle on a figure writes its bones too, and follows a change to a bone\'s own keys', async () => {
  clearLiveResults();
  const { readFileSync } = await import('node:fs');
  const p0: Project = JSON.parse(readFileSync(new URL('../../examples/09-rigged-figure.menagori.json', import.meta.url), 'utf8'));
  const strip = (ns: SceneNode[]) => { for (const n of ns) { n.tracks = {}; delete n.effects; if (n.children) strip(n.children); } };
  strip(p0.nodes);
  const fig = p0.nodes.find((n) => n.name === 'figure')!;
  const leg = fig.children!.find((n) => n.name === 'left leg')!;
  const g: Generator = { id: 'walk', kind: LIVE_KIND, label: 'Walk cycle (live)', from: 0, to: p0.duration, settings: { script: 'walk-cycle', name: 'Walk cycle', layers: [fig.id], props: ['y'], more: [{ id: leg.id, prop: 'rotation' }], values: {} } };
  let p = edit(p0, (d) => addGenerator(d, g));
  const rot = (q: Project, t: number) => valueAt(lookupNode(q.nodes, leg.id)!.tracks.rotation ?? [], t, 0) as number;
  const swing = rot(p, 0.25);
  assert.ok(Math.abs(swing) > 10, `the leg swings: ${swing}`);
  // The leg's own keys: turned 10° more all through; the walk is added on top.
  p = edit(p, (d) => { lookupNode(d.nodes, leg.id)!.tracks.rotation = [{ id: 'r0', time: 0, value: 10, easing: 'linear' }]; });
  assert.ok(Math.abs(rot(p, 0.25) - (swing + 10)) < 0.5, `${rot(p, 0.25)}`);
  assert.equal(inputView(p).nodes.find((n) => n.id === fig.id)!.children!.find((n) => n.id === leg.id)!.tracks.rotation!.length, 1, 'your own key underneath');
});
