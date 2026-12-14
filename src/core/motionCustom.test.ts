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
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);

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
  const file = scriptFromFile(readFileSync('examples/scripts/follow-through.menagori-script.json', 'utf8'))!;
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

test('replace: with no keys yet, the edge keys given are kept, so the layer stays put before and after', () => {
  const h = motionSandboxApi();
  const inside = [0, 0.5, 1].map((t, i) => ({ time: t, value: [5, 50, 5][i], easing: 'linear' }));
  assert.deepEqual(h.replace([], { start: 0, end: 1 }, inside).map((k) => k.value), [5, 50, 5]);
  const own = [{ time: 0, value: 1, easing: 'linear' }, { time: 1, value: 2, easing: 'linear' }];
  assert.deepEqual(h.replace(own, { start: 0, end: 1 }, inside).map((k) => k.value), [1, 50, 2]);
});

test('examples: Parallel slices cuts strips along the line, Slide apart slides them along it, every other way, and back', async () => {
  const { readFileSync } = await import('node:fs');
  const { sandboxApi } = await import('./polish/sandboxApi');
  const { cleanResult } = await import('./polish/validate');
  const { pathNode } = await import('./shapes');
  const { layerBoxes } = await import('./contentBox');
  const { worldPivot } = await import('./rigSpace');
  const h = new Function(`const __name = (f) => f; return (${sandboxApi.toString()})();`)();
  const sq = (x: number, y: number, w: number, hh: number, rev = false) => { const p = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + hh }, { x, y: y + hh }]; return { points: rev ? p.reverse() : p, closed: true }; };
  const area = (r: { points: { x: number; y: number }[] }) => Math.abs(r.points.reduce((s, a, i) => { const b = r.points[(i + 1) % r.points.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2);
  // A 200 × 100 box with a hole, cut along a slanted line every 40.
  const slices = scriptFromFile(readFileSync('examples/scripts/parallel-slices.menagori-script.json', 'utf8'))!;
  assert.equal(slices.kind, undefined, 'a polish script');
  const polish = new Function(slices.code + '\nreturn { run, settings, parts, asks };')();
  assert.equal(polish.asks[0].ask, 'line');
  const t = { id: 'box', kind: 'path', shape: sq(100, 100, 200, 100), parts: [sq(100, 100, 200, 100), { ...sq(180, 130, 40, 40, true), hole: true }], filled: true, style: { fill: '#3b82f6', stroke: 'none', strokeWidth: 0 } };
  const line = [{ x: 150, y: 80 }, { x: 170, y: 220 }];
  const clean = cleanResult(JSON.parse(JSON.stringify(polish.run({ targets: [t], values: { spacing: 40, gap: 0, keep: false }, asked: { line }, unit: 1, size: 1 }, h))), new Set(['box']));
  assert.ok(clean.ok);
  if (!clean.ok) return;
  const added = clean.value.added;
  assert.equal(added.length, 6);
  assert.deepEqual(clean.value.removed, ['box']);
  const total = added.reduce((s, a) => s + (a.parts ?? [a.shape]).reduce((u, r, k) => u + (k ? -1 : 1) * area(r), 0), 0);
  assert.ok(Math.abs(total - (20000 - 1600)) < 2, 'the strips add up to the shape');
  // The strips as layers, slid along the line.
  const nodes = added.map((a, i) => { const nd = pathNode(`strip ${i}`, a.shape.points, true, { fill: '#3b82f6', stroke: 'none' }); nd.id = `s${i}`; nd.anchor = { x: 200, y: 150 }; return nd; });
  const p = proj(nodes);
  const slide = scriptFromFile(readFileSync('examples/scripts/slide-apart.menagori-script.json', 'utf8'))!;
  assert.equal(slide.kind, 'motion');
  const input = motionInput(p, nodes.map((x) => x.id), { start: 0, end: 2 }, { distance: 60, hold: 30, swap: false, ax: line[0].x, ay: line[0].y, bx: line[1].x, by: line[1].y });
  const { toSandboxInput: sb } = await import('./motionScripts/validate');
  const reply = await runInWorker(slide.code, sb(input, layerBoxes(p, 0)));
  assert.ok(reply.ok, reply.error);
  const mc = cleanMotionResult(reply.value, input);
  assert.ok(mc.ok);
  if (!mc.ok) return;
  const next = structuredClone(p);
  writeResult(next, keepChanges(p, mc.value).result);
  const d = { x: 20 / Math.hypot(20, 140), y: 140 / Math.hypot(20, 140) }, n = { x: -d.y, y: d.x };
  const moved = (id: string, time: number) => { const a = worldPivot(p.nodes, lookupNode(p.nodes, id)!, time), b = worldPivot(next.nodes, lookupNode(next.nodes, id)!, time); return { x: b.x - a.x, y: b.y - a.y }; };
  const boxes = layerBoxes(p, 0);
  const order = nodes.map((nd) => { const b = boxes.get(nd.id)!; return { id: nd.id, s: ((b.x0 + b.x1) / 2 - 150) * n.x + ((b.y0 + b.y1) / 2 - 80) * n.y }; }).sort((a, b) => a.s - b.s);
  order.forEach(({ id }, i) => {
    const v = moved(id, 1);
    assert.ok(Math.abs(Math.hypot(v.x, v.y) - 60) < 0.5, 'slides 60');
    assert.ok(Math.abs(Math.abs((v.x * d.x + v.y * d.y) / 60) - 1) < 1e-3, 'along the line');
    if (i) { const w = moved(order[i - 1].id, 1); assert.ok(w.x * v.x + w.y * v.y < 0, 'every other way'); }
    for (const time of [0, 2]) assert.ok(Math.hypot(moved(id, time).x, moved(id, time).y) < 1e-6, 'back where it was');
  });
});

test('recipes: a motion step set to Along your line gets the asked line as ax, ay, bx, by', async () => {
  const { runRecipeOn } = await import('./motionRecipes');
  const n = makeShape('rect', { x: 0, y: 0 }, { x: 20, y: 20 }, o, 'box');
  const p = proj([n]);
  let got: Record<string, unknown> = {};
  const motion = async (_p: Project, _sc: unknown, _ids: string[], _r: unknown, values: Record<string, unknown>) => { got = values; return { ok: true as const, result: { set: [{ id: n.id, prop: 'x' as const, keys: [{ id: 'k', time: 0, value: 5, easing: 'linear' as const }] }] }, changed: [n.id] }; };
  const r = await runRecipeOn(p, { id: 'r', name: 'r', steps: [{ kind: 'ask', ask: 'line', text: 'Drag' }, { script: 'smooth', line: 'asked' }] }, { ids: [n.id], start: 0, end: 1 }, async () => ({ error: 'no polish' }), async () => ({ line: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }), motion as never);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual([got.ax, got.ay, got.bx, got.by], [1, 2, 3, 4]);
});

test('examples: Merge every nth counts the slices along a line and merges every other one into one layer', async () => {
  const { readFileSync } = await import('node:fs');
  const { sandboxApi } = await import('./polish/sandboxApi');
  const { cleanResult } = await import('./polish/validate');
  const h = new Function(`const __name = (f) => f; return (${sandboxApi.toString()})();`)();
  const load = (name: string) => new Function(scriptFromFile(readFileSync(`examples/scripts/${name}.menagori-script.json`, 'utf8'))!.code + '\nreturn { run, settings, parts, asks };')();
  const sq = (x: number, y: number, w: number, hh: number, rev = false) => { const p = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + hh }, { x, y: y + hh }]; return { points: rev ? p.reverse() : p, closed: true }; };
  // The strips Parallel slices makes from a box with a hole, cut along a slanted line every 40.
  const cut = [{ x: 150, y: 80 }, { x: 170, y: 220 }];
  const t = { id: 'box', kind: 'path', shape: sq(100, 100, 200, 100), parts: [sq(100, 100, 200, 100), { ...sq(180, 130, 40, 40, true), hole: true }], filled: true, style: { fill: '#3b82f6', stroke: 'none', strokeWidth: 0 } };
  const sliced = cleanResult(JSON.parse(JSON.stringify(load('parallel-slices').run({ targets: [t], values: { spacing: 40, gap: 0, keep: false }, asked: { line: cut }, unit: 1, size: 1 }, h))), new Set(['box']));
  assert.ok(sliced.ok);
  if (!sliced.ok) return;
  const strips = sliced.value.added.map((a, i) => ({ id: `s${i}`, kind: 'path', shape: a.shape, ...(a.parts ? { parts: a.parts } : {}), filled: true, style: t.style }));
  const ids = new Set(strips.map((s) => s.id));
  const mid = (s: (typeof strips)[number]) => { const b = h.bounds((s.parts ?? [s.shape]).flatMap((r: { points: unknown[] }) => r.points)); return b.x + b.width / 2; };
  const byX = strips.slice().sort((p, q) => mid(p) - mid(q)).map((s) => s.id);
  const merge = load('merge-every-nth');
  assert.equal(merge.asks[0].ask, 'line');
  const run = (every: number, line: { x: number; y: number }[], count = 'along') => {
    const r = cleanResult(JSON.parse(JSON.stringify(merge.run({ targets: strips, values: { every, count }, asked: { line }, unit: 1, size: 1 }, h))), ids);
    assert.ok(r.ok);
    return r.ok ? r.value : null!;
  };
  // A helper line dragged left to right across the strips, every 2: two layers, every other strip in each.
  const two = run(2, [{ x: 90, y: 150 }, { x: 320, y: 160 }]);
  assert.deepEqual(two.changed.map((c) => c.id), [byX[0], byX[1]]);
  assert.deepEqual(two.changed.map((c) => c.parts!.length), [3, 3]);
  assert.deepEqual(two.removed.sort(), [byX[2], byX[3], byX[4], byX[5]].sort());
  // Dragged right to left: counted from the other end.
  assert.deepEqual(run(2, [{ x: 320, y: 160 }, { x: 90, y: 150 }]).changed.map((c) => c.id), [byX[5], byX[4]]);
  // Across the cut line (dragged downwards, so square to it points left): counted right to left too.
  assert.deepEqual(run(2, cut, 'across').changed.map((c) => c.id), [byX[5], byX[4]]);
  // Every 3: three layers of two.
  const three = run(3, [{ x: 90, y: 150 }, { x: 320, y: 160 }]);
  assert.deepEqual(three.changed.map((c) => c.parts!.length), [2, 2, 2]);
  assert.equal(three.removed.length, 3);
  // No more shapes than Every: nothing, with why.
  const few = cleanResult(JSON.parse(JSON.stringify(merge.run({ targets: strips.slice(0, 2), values: { every: 2, count: 'along' }, asked: { line: cut }, unit: 1, size: 1 }, h))), ids);
  assert.ok(few.ok && !few.value.changed.length && /more than 2/.test(few.value.note ?? ''));
});

test('recipes: a line a script asks for at its own step is the line later steps take Along your line(s)', async () => {
  const { runRecipeOn } = await import('./motionRecipes');
  const { setCustomScripts } = await import('./polish/index');
  const stub = (id: string, asks: unknown[] = []) => ({ id, name: id, tip: '', settings: [], asks, run: () => ({ changed: [], removed: [], added: [] }), custom: { code: '', approved: true } });
  setCustomScripts([stub('custom:cut', [{ key: 'cut', ask: 'line', text: 'Drag' }]), stub('custom:merge', [{ key: 'count', ask: 'line', text: 'Drag' }])] as never);
  const n = makeShape('rect', { x: 0, y: 0 }, { x: 20, y: 20 }, o, 'box');
  const p = proj([n]);
  const polishGot: Record<string, unknown>[] = [];
  const polish = async (_p: Project, script: string, _v: unknown, ids: string[], _t: number, asked?: Record<string, unknown>) => { polishGot.push({ script, ...asked }); return { made: [], changed: ids }; };
  let asksSeen = 0;
  const ask = async () => { asksSeen++; return { line: [{ x: 1, y: 2 }, { x: 3, y: 4 }] as [Vec2, Vec2] }; };
  let motionGot: Record<string, unknown> = {};
  const motion = async (_p: Project, _sc: unknown, _ids: string[], _r: unknown, values: Record<string, unknown>) => { motionGot = values; return { ok: true as const, result: { set: [{ id: n.id, prop: 'x' as const, keys: [{ id: 'k', time: 0, value: 5, easing: 'linear' as const }] }] }, changed: [n.id] }; };
  const r = await runRecipeOn(p, { id: 'r', name: 'r', steps: [
    { kind: 'polish', script: 'custom:cut' },
    { kind: 'polish', script: 'custom:merge', line: 'asked' },
    { script: 'smooth', line: 'asked' },
  ] }, { ids: [n.id], start: 0, end: 1 }, polish as never, ask as never, motion as never);
  setCustomScripts([]);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(asksSeen, 1, 'asked once, at the first step');
  assert.deepEqual(polishGot[1].count, [{ x: 1, y: 2 }, { x: 3, y: 4 }], 'the merge step got the cut line');
  assert.deepEqual([motionGot.ax, motionGot.ay, motionGot.bx, motionGot.by], [1, 2, 3, 4], 'and the motion step too');
});
type Vec2 = { x: number; y: number };
