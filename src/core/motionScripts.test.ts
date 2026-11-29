import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMotionScript } from './motionScripts/run';
import { motionScript, motionValues, MOTION_SCRIPTS } from './motionScripts/index';
import { positionAt, valueAt } from './interpolate';
import { lookupNode } from './tree';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import { emptyProject } from './sample';
import type { Keyframe, Project, SceneNode } from './types';

const k = (time: number, value: number, easing: Keyframe['easing'] = 'linear', extra: Partial<Keyframe> = {}): Keyframe => ({ id: `k${time}-${value}-${Math.random()}`, time, value, easing, ...extra });

function layer(id: string, x: Keyframe[], y?: Keyframe[]): SceneNode {
  const n = pathNode(id, rectPoints(-5, -5, 10, 10), true, {});
  n.id = id;
  n.tracks.x = x;
  if (y) n.tracks.y = y;
  return n;
}

function project(nodes: SceneNode[], duration = 3): Project {
  const p = emptyProject();
  p.mode = 'animated'; p.duration = duration; p.nodes = nodes;
  return p;
}

const run = (p: Project, id: string, ids: string[], start: number, end: number, values: Record<string, number | boolean | string> = {}) => {
  const s = motionScript(id)!;
  return runMotionScript(p, s, ids, { start, end }, motionValues(s, values));
};
const xAt = (p: Project, id: string, t: number) => valueAt(lookupNode(p.nodes, id)!.tracks.x, t, 0) as number;

test('every built-in script has a name, a tip and valid defaults', () => {
  for (const s of MOTION_SCRIPTS) {
    assert.ok(s.name && s.tip.length > 20, s.id);
    for (const st of s.settings) assert.ok(st.tip, `${s.id}.${st.key}`);
  }
});

test('outside the range nothing changes (keys are split exactly at its edges)', () => {
  const p = project([layer('a', [k(0, 0, 'easeInOut'), k(2, 200)])]);
  const r = run(p, 'on-twos', ['a'], 0.5, 1.5);
  for (const t of [0, 0.2, 0.45, 1.55, 1.8, 2]) assert.ok(Math.abs(xAt(r.project, 'a', t) - xAt(p, 'a', t)) < 1e-6, `${t}`);
  assert.deepEqual(r.changed, ['a']);
});

test('On twos: inside the range the layer holds each pose for two frames', () => {
  const p = project([layer('a', [k(0, 0), k(2, 300)])]);
  p.fps = 30;
  const r = run(p, 'on-twos', ['a'], 0, 2);
  const f = (n: number) => xAt(r.project, 'a', Number((n / 30).toFixed(6)));
  assert.equal(f(0), f(1));
  assert.equal(f(2), f(3));
  assert.ok(f(2) > f(1));
});

test('On twos keeps a curved motion path: the poses are on the curve', () => {
  const n = layer('a', [k(0, 0, 'linear', { pathOut: { x: 0, y: -80 } }), k(2, 200, 'linear', { pathIn: { x: 0, y: -80 } })], [k(0, 0), k(2, 0)]);
  const p = project([n]);
  const r = run(p, 'on-twos', ['a'], 0, 2);
  const m = lookupNode(r.project.nodes, 'a')!;
  // At each new pose (every 2 frames) the layer is where it was on the curve.
  for (const t of [0.4, 1.0, 1.6]) {
    const a = positionAt(m, t), b = positionAt(n, t);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.01, `${t}`);
  }
});

test('Stagger: each layer starts a gap later, waiting where it was; the animation grows if needed', () => {
  const p = project(['a', 'b', 'c'].map((id) => layer(id, [k(0.5, 0, 'linear'), k(1.5, 100)])), 1.6);
  const r = run(p, 'stagger', ['a', 'b', 'c'], 0, 1.6, { gap: 0.25 });
  // Layers order: c is on top (last in the project), so it goes first and a last.
  assert.equal(xAt(r.project, 'c', 1.5), 100);
  assert.equal(xAt(r.project, 'b', 0.7), 0);
  assert.ok(Math.abs(xAt(r.project, 'b', 1.25) - 50) < 1e-6);
  assert.equal(xAt(r.project, 'a', 1.95), 95);
  assert.ok(r.project.duration >= 2);
});

test('Stagger order: left to right follows where the layers are, not the Layers order', () => {
  const a = layer('a', [k(0, 0), k(1, 10)]), b = layer('b', [k(0, 0), k(1, 10)]);
  a.base.x = 300; a.anchor = { x: 0, y: 0 }; b.anchor = { x: 0, y: 0 };
  a.tracks.x = [k(0, 300), k(1, 310)];
  const r = run(project([a, b]), 'stagger', ['a', 'b'], 0, 1, { gap: 0.5, order: 'left' });
  assert.equal(xAt(r.project, 'b', 1), 10);
  assert.equal(xAt(r.project, 'a', 1), 305);
});

test('Overshoot: arrives on time, goes past the stop, then rests exactly on it', () => {
  const p = project([layer('a', [k(0, 0, 'easeOut'), k(1, 100), k(2.5, 100)])]);
  const r = run(p, 'overshoot', ['a'], 0, 3, { amount: 20, settle: 0.4 });
  assert.equal(xAt(r.project, 'a', 1), 100);
  const peak = Math.max(...[1.05, 1.1, 1.15, 1.2, 1.25].map((t) => xAt(r.project, 'a', t)));
  assert.ok(peak > 115 && peak <= 120.001, `${peak}`);
  assert.equal(xAt(r.project, 'a', 1.4), 100);
  assert.equal(xAt(r.project, 'a', 2), 100);
});

test('Overshoot leaves tracks that do not stop alone, and other kinds of tracks untouched', () => {
  const n = layer('a', [k(0, 0), k(1, 50), k(2, 100)]);
  n.tracks.fill = [{ id: 'f1', time: 0, value: '#ff0000', easing: 'linear' }, { id: 'f2', time: 1, value: '#0000ff', easing: 'linear' }];
  const p = project([n]);
  const r = run(p, 'overshoot', ['a'], 0, 1.5);
  assert.deepEqual(lookupNode(r.project.nodes, 'a')!.tracks.fill, n.tracks.fill);
  assert.deepEqual(r.changed, []);
});

test('Smooth motion: a shaky track gets few keys, close to the smooth move, ends kept', () => {
  const keys: Keyframe[] = [];
  for (let i = 0; i <= 60; i++) keys.push(k(i / 30, 100 * (i / 60) + (i % 2 ? 3 : -3) * (i > 0 && i < 60 ? 1 : 0)));
  const p = project([layer('a', keys)], 2);
  const r = run(p, 'smooth', ['a'], 0, 2, { smoothing: 60 });
  const out = lookupNode(r.project.nodes, 'a')!.tracks.x!;
  assert.ok(out.length < 15, `${out.length} keys`);
  assert.equal(xAt(r.project, 'a', 0), 0);
  assert.equal(xAt(r.project, 'a', 2), 100);
  for (const t of [0.5, 1, 1.5]) assert.ok(Math.abs(xAt(r.project, 'a', t) - 50 * t) < 2.5, `${t}: ${xAt(r.project, 'a', t)}`);
});

test('a key outside the range keeps its id (effect bars stay on their keys)', () => {
  const p = project([layer('a', [{ ...k(0, 0), id: 'first' }, k(1, 50), k(1.5, 60), { ...k(3, 100), id: 'last' }])]);
  const r = run(p, 'on-twos', ['a'], 0.5, 2);
  const ids = lookupNode(r.project.nodes, 'a')!.tracks.x!.map((q) => q.id);
  assert.ok(ids.includes('first') && ids.includes('last'));
});

test('a curve after the range keeps its shape (the end key keeps its way out)', () => {
  const n = layer('a', [k(0, 0), k(1, 100, 'linear', { pathOut: { x: 0, y: -60 } }), k(2, 200, 'linear', { pathIn: { x: 0, y: -60 } })], [k(0, 0), k(1, 0), k(2, 0)]);
  for (const id of ['on-twos', 'smooth']) {
    const r = run(project([structuredClone(n)]), id, ['a'], 0, 1);
    const m = lookupNode(r.project.nodes, 'a')!;
    for (const t of [1.25, 1.5, 1.75]) { const a = positionAt(m, t), b = positionAt(n, t); assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6, `${id} ${t}`); }
  }
});

test('Stagger in Layers order: the top layer (the last in the project) goes first', () => {
  const p = project(['a', 'b'].map((id) => layer(id, [k(0, 0), k(1, 10)])));
  const r = run(p, 'stagger', ['a', 'b'], 0, 1, { gap: 0.5 });
  assert.equal(xAt(r.project, 'b', 1), 10);
  assert.equal(xAt(r.project, 'a', 1), 5);
});
