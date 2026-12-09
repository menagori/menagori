import { test } from 'node:test';
import assert from 'node:assert/strict';
import { motionSandboxApi } from './motionScripts/sandboxApi';
import { cleanMotionResult, fewerInside, toSandboxInput } from './motionScripts/validate';
import { MOTION_SCRIPT_TEMPLATE } from './motionScripts/template';
import { keepChanges, motionInput, writeResult } from './motionScripts/run';
import { ease } from './easing';
import { valueAt } from './interpolate';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { scriptFromFile, scriptToFile } from './polish/validate';
import { lookupNode } from './tree';
import type { EasingName, Keyframe, Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'velori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);

/** Runs a custom motion script the way the sandbox's worker does (the same source text, `kind: 'motion'`). */
async function runInWorker(code: string, input: unknown, type: 'run' | 'describe' = 'run'): Promise<{ ok: boolean; value?: unknown; error?: string; line?: number }> {
  const { workerSource } = await import('../state/scriptSandbox');
  return new Promise((ok) => {
    const self: { postMessage: (m: unknown) => void; onmessage?: (e: { data: unknown }) => void } = { postMessage: (m) => ok(m as { ok: boolean }) };
    new Function('self', workerSource(code, 'motion'))(self);
    self.onmessage!({ data: { type, id: 1, input } });
  });
}

test('the motion helpers ease and sample exactly as the editor plays', () => {
  const h = motionSandboxApi();
  for (const name of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'backOut', 'hold'] as EasingName[]) for (const u of [0, 0.1, 0.37, 0.5, 0.81, 1]) assert.ok(Math.abs(h.ease(name, u) - ease(name, u)) < 1e-12, `${name} at ${u}`);
  assert.ok(Math.abs(h.ease('custom', 0.3, [0.2, 0.7, 0.4, 1]) - ease('custom', 0.3, [0.2, 0.7, 0.4, 1])) < 1e-12);
  const keys: Keyframe[] = [{ id: 'a', time: 0, value: 10, easing: 'easeOut' }, { id: 'b', time: 1, value: 50, easing: 'backOut' }, { id: 'c', time: 2, value: -5, easing: 'linear' }];
  const target = { id: 'n', tracks: { x: keys }, base: { x: 0, y: 7 } };
  for (const t of [-1, 0, 0.25, 0.9, 1.4, 2, 3]) assert.ok(Math.abs(h.sample(target, 'x', t) - (valueAt(keys, t, 0) as number)) < 1e-9);
  assert.equal(h.sample(target, 'y', 1), 7, 'no keys: its resting value');
  assert.deepEqual(h.frames({ range: { start: 0.05, end: 0.15 }, fps: 30 }).map((t) => Math.round(t * 1000)), [50, 67, 100, 133, 150]);
  assert.deepEqual(h.replace(keys, { start: 0, end: 1 }, [{ time: 0.5, value: 99, easing: 'linear' }, { time: 1.5, value: 1, easing: 'linear' }]).map((k) => k.time), [0, 0.5, 1, 2]);
  // noise and random: the same each time for a seed.
  assert.equal(h.noise(3)(1.25), h.noise(3)(1.25));
  assert.ok([0, 0.3, 7.7].every((t) => Math.abs(h.noise(5)(t)) <= 1));
  // follow: a step lags behind, then gets there.
  const f = h.follow([0, ...Array(59).fill(100)], 30, 0.4, 0);
  assert.ok(f[2] < 60 && Math.abs(f[59] - 100) < 1);
});

test('results are checked: only its layers, known properties, sound values', () => {
  const input = { range: { start: 0, end: 1 }, fps: 30, targets: [{ id: 'a' }] };
  const k = (value: unknown, extra = {}) => ({ time: 0.5, value, easing: 'linear', ...extra });
  assert.ok(cleanMotionResult({ set: [{ id: 'a', prop: 'x', keys: [k(3)] }] }, input).ok);
  assert.ok(cleanMotionResult(null, input).ok, 'nothing: no change');
  const bad = (raw: unknown, re: RegExp) => { const r = cleanMotionResult(raw, input); assert.ok(!r.ok && re.test(r.error), JSON.stringify(r)); };
  bad({ set: [{ id: 'b', prop: 'x', keys: [] }] }, /not one of the layers/);
  bad({ set: [{ id: 'a', prop: 'shape', keys: [] }] }, /no property/);
  bad({ set: [{ id: 'a', prop: 'x', keys: [k('12')] }] }, /needs a number/);
  bad({ set: [{ id: 'a', prop: 'x', keys: [k(1e9)] }] }, /needs a number/);
  bad({ set: [{ id: 'a', prop: 'fill', keys: [k('url(evil)')] }] }, /colour/);
  bad({ set: [{ id: 'a', prop: 'x', keys: [k(1, { easing: 'bouncy' })] }] }, /easing must be/);
  bad({ set: [{ id: 'a', prop: 'x', keys: [k(1, { time: -2 })] }] }, /time must be/);
  bad({ set: [{ id: 'a', prop: 'x', keys: Array(5001).fill(k(1)) }] }, /too many keys/);
  bad({ set: [], duration: 1e6 }, /duration/);
  const ok = cleanMotionResult({ set: [{ id: 'a', prop: 'fill', keys: [k(' #F80 ')] }], note: 'Hi', extra: 'dropped' }, input);
  assert.ok(ok.ok && ok.value.set[0].keys[0].value === '#F80' && ok.value.note === 'Hi' && !('extra' in ok.value));
});

test('fewer: keys on every frame become a few inside the range; the rest stays', () => {
  const keys: Keyframe[] = [{ id: 'o', time: 0, value: 5, easing: 'easeInOut' }];
  for (let f = 15; f <= 45; f++) keys.push({ id: `f${f}`, time: f / 30, value: 100 * Math.sin(((f - 15) / 30) * Math.PI), easing: 'linear' });
  keys.push({ id: 'z', time: 2, value: 9, easing: 'linear' });
  const out = fewerInside(keys, 'x', 30, { start: 0.5, end: 1.5 });
  assert.ok(out.length < 12, `${out.length}`);
  assert.deepEqual([out[0].id, out[out.length - 1].id], ['o', 'z']);
  for (let f = 15; f <= 45; f++) assert.ok(Math.abs((valueAt(out, f / 30, 0) as number) - (valueAt(keys, f / 30, 0) as number)) < 0.3);
});

test('the template (Shake) runs in the worker, shakes inside the range and leaves the edges and the rest as they were', async () => {
  const n = makeShape('rect', { x: 0, y: 0 }, { x: 20, y: 20 }, o, 'box');
  upsertKey(n, 'x', 0, 0, 'linear'); upsertKey(n, 'x', 2, 200, 'linear');
  const p = proj([n]);
  const described = await runInWorker(MOTION_SCRIPT_TEMPLATE, null, 'describe');
  assert.ok(described.ok && (described.value as { settings: unknown[] }).settings.length === 3);
  const input = motionInput(p, [n.id], { start: 0.5, end: 1.5 }, { amount: 10, speed: 8, fade: true });
  const reply = await runInWorker(MOTION_SCRIPT_TEMPLATE, toSandboxInput(input));
  assert.ok(reply.ok, reply.error);
  const clean = cleanMotionResult(reply.value, input);
  assert.ok(clean.ok);
  const { result, changed } = keepChanges(p, clean.value);
  assert.deepEqual(changed, [n.id]);
  const next = structuredClone(p);
  writeResult(next, result);
  const x = (q: Project, t: number) => valueAt(lookupNode(q.nodes, n.id)!.tracks.x, t, 0) as number;
  for (const t of [0, 0.25, 0.5, 1.5, 1.8, 2]) assert.ok(Math.abs(x(next, t) - x(p, t)) < 0.05, `as it was at ${t}`);
  assert.ok([0.7, 0.8, 0.9, 1, 1.1].some((t) => Math.abs(x(next, t) - x(p, t)) > 1), 'shakes inside');
  assert.ok((lookupNode(next.nodes, n.id)!.tracks.x!.length) < 31, 'fewer keys than frames');
});

test('errors come back with the script\'s own line; script files say they are motion scripts', async () => {
  const r = await runInWorker('const settings = [];\nfunction run(input, h) {\n  return h.nope();\n}', { range: { start: 0, end: 1 }, targets: [] });
  assert.ok(!r.ok && /nope/.test(r.error ?? ''));
  const file = scriptToFile({ name: 'Shake', tip: 't', code: 'x', kind: 'motion' });
  assert.equal(scriptFromFile(file)?.kind, 'motion');
  assert.equal(scriptFromFile(scriptToFile({ name: 'Dots', tip: '', code: 'x' }))?.kind, undefined);
});

test('examples/scripts/follow-through: turns lag behind, more down the list, and land back on their own by the end', async () => {
  const { readFileSync } = await import('node:fs');
  const file = scriptFromFile(readFileSync('examples/scripts/follow-through.velori-script.json', 'utf8'))!;
  assert.equal(file.kind, 'motion');
  const mk = (name: string) => { const n = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 40 }, o, name); upsertKey(n, 'rotation', 0, 0, 'easeInOut'); upsertKey(n, 'rotation', 0.6, 60, 'easeInOut'); upsertKey(n, 'rotation', 2, 60, 'linear'); return n; };
  const a = mk('a'), b = mk('b');
  const p = proj([b, a]); // a is on top (order 0)
  const input = motionInput(p, [a.id, b.id], { start: 0, end: 2 }, { lag: 50, wobble: 0, move: false });
  const reply = await runInWorker(file.code, toSandboxInput(input));
  assert.ok(reply.ok, reply.error);
  const clean = cleanMotionResult(reply.value, input);
  assert.ok(clean.ok);
  const next = structuredClone(p);
  writeResult(next, keepChanges(p, clean.value).result);
  const r = (n: SceneNode, t: number, q = next) => valueAt(lookupNode(q.nodes, n.id)!.tracks.rotation, t, 0) as number;
  assert.ok(r(a, 0.3) < r(a, 0.3, p) - 3, 'lags while it turns');
  assert.ok(r(b, 0.3) < r(a, 0.3), 'the one below lags more');
  for (const n of [a, b]) for (const t of [0, 2]) assert.ok(Math.abs(r(n, t) - r(n, t, p)) < 0.05, `own value at ${t}`);
});
