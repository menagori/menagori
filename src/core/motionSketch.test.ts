import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareSamples, sketchKeys, sketchPath, splitHolds, writeSketch } from './motionSketch';
import type { SketchOptions, SketchSample } from './motionSketch';
import { positionAt } from './interpolate';
import { curvedSegments } from './motion';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import type { Keyframe, SceneNode, Vec } from './types';

const O: SketchOptions = { tol: 2, unit: 1, speed: 1, timing: 'drawn', startOnMove: false };
const ID: [number, number, number, number] = [1, 0, 0, 1];

/** Samples every 1/120 s along f(u) (u 0…1) over `dur` seconds, with u(t) = g(t / dur). */
function stroke(f: (u: number) => Vec, dur: number, g: (s: number) => number = (s) => s, t0 = 0): SketchSample[] {
  const out: SketchSample[] = [];
  for (let i = 0; i <= Math.round(dur * 120); i++) {
    const t = i / 120, p = f(g(t / dur));
    out.push({ x: p.x, y: p.y, t: t0 + t });
  }
  return out;
}

function node(): SceneNode {
  return pathNode('m', rectPoints(-5, -5, 10, 10), true, {});
}

/** The node moved by the sketch, where it is at time t. */
function mover(samples: SketchSample[], o = O, start: Vec = { x: 0, y: 0 }, t0 = 0) {
  const path = sketchPath(samples, o);
  const n = node();
  n.base.x = start.x; n.base.y = start.y;
  const keys = sketchKeys(path, samples[0], { start, toParent: ID }, t0);
  writeSketch(n, keys, t0, t0 + (path[path.length - 1]?.t ?? 0));
  return { n, path, keys };
}

const pos = (n: SceneNode, t: number) => positionAt(n, t);

test('a straight stroke at steady speed becomes two keys, and the layer is where the pen was', () => {
  const s = stroke((u) => ({ x: 300 * u, y: 0 }), 1.5);
  const { n, keys } = mover(s);
  assert.equal(keys.x.length, 2);
  assert.equal(keys.x[1].time, 1.5);
  for (const q of s) { const p = pos(n, q.t); assert.ok(Math.abs(p.x - q.x) < 3 && Math.abs(p.y) < 0.5, `${q.t}: ${p.x} ≈ ${q.x}`); }
});

test('the drawn speed is kept: a stroke that speeds up stays with the pen', () => {
  const s = stroke((u) => ({ x: 400 * u, y: 0 }), 2, (v) => v * v * v);
  const { n } = mover(s);
  for (const q of s) { const p = pos(n, q.t); assert.ok(Math.abs(p.x - q.x) < 4.5, `${q.t.toFixed(3)}: ${p.x.toFixed(2)} ≈ ${q.x.toFixed(2)}`); }
});

test('speeding up and slowing down twice splits the stretch rather than losing the timing', () => {
  const g = (v: number) => (v < 0.5 ? 0.5 * (1 - Math.cos(v * 2 * Math.PI)) / 2 : 0.5 + 0.5 * (1 - Math.cos((v - 0.5) * 2 * Math.PI)) / 2);
  const s = stroke((u) => ({ x: 500 * u, y: 0 }), 2, g);
  const { n, keys } = mover(s);
  assert.ok(keys.x.length >= 3, `${keys.x.length} keys`);
  for (const q of s) { const p = pos(n, q.t); assert.ok(Math.abs(p.x - q.x) < 6, `${q.t.toFixed(3)}: ${p.x.toFixed(2)} ≈ ${q.x.toFixed(2)}`); }
});

test('a curved stroke becomes a motion path with handles, and follows the curve', () => {
  const arc = (u: number) => ({ x: 200 * Math.cos(Math.PI * u), y: 200 * Math.sin(Math.PI * u) });
  const s = stroke(arc, 2);
  const { n, keys } = mover(s, O, { x: 200, y: 0 });
  assert.ok(keys.x.length <= 6, `${keys.x.length} keys`);
  assert.ok(curvedSegments(n).length >= 1);
  for (const q of s) {
    const p = pos(n, q.t);
    assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 8, `${q.t.toFixed(3)}: (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) ≈ (${q.x.toFixed(1)}, ${q.y.toFixed(1)})`);
  }
});

test('holding the pen still is a hold: two keys on one spot', () => {
  const a = stroke((u) => ({ x: 100 * u, y: 0 }), 0.5);
  // Still at x = 100 for 0.6 s (a pause shows as one late sample on the same spot), then on.
  const b = stroke((u) => ({ x: 100 + 100 * u, y: 0 }), 0.5, undefined, 1.1).slice(1);
  const s = [...a, { x: 100.5, y: 0.3, t: 1.1 }, ...b];
  const pieces = splitHolds(prepareSamples(s, O), O);
  assert.deepEqual(pieces.map((p) => p.kind), ['move', 'hold', 'move']);
  const { n } = mover(s);
  for (const t of [0.6, 0.8, 1.0]) assert.ok(Math.abs(pos(n, t).x - 100) < 1, `${t}: ${pos(n, t).x}`);
  assert.ok(Math.abs(pos(n, 1.6).x - 200) < 1);
});

test('no samples for a while is a pause too, even if the next one is further away', () => {
  const a = stroke((u) => ({ x: 100 * u, y: 0 }), 0.5);
  const b = stroke((u) => ({ x: 108 + 92 * u, y: 0 }), 0.4, undefined, 1.0);
  const s = [...a, ...b];
  assert.deepEqual(splitHolds(prepareSamples(s, O), O).map((p) => p.kind), ['move', 'hold', 'move']);
  const { n } = mover(s);
  for (const t of [0.6, 0.8, 0.95]) assert.ok(Math.abs(pos(n, t).x - 100) < 1, `${t}: ${pos(n, t).x}`);
});

test('Starts when you move: waiting before the first move is not recorded', () => {
  const s = [{ x: 0, y: 0, t: 0 }, { x: 0.2, y: 0, t: 0.4 }, ...stroke((u) => ({ x: 100 * u, y: 0 }), 1, undefined, 0.5).slice(1)];
  const path = sketchPath(s, { ...O, startOnMove: true });
  assert.ok(path[path.length - 1].t < 1.05, `ends at ${path[path.length - 1].t}`);
  const late = sketchPath(s, O);
  assert.ok(late[late.length - 1].t > 1.4);
});

test('Speed ½×: drawn in slow motion, it plays twice as fast', () => {
  const s = stroke((u) => ({ x: 200 * u, y: 0 }), 2);
  const path = sketchPath(s, { ...O, speed: 0.5 });
  assert.ok(Math.abs(path[path.length - 1].t - 1) < 1e-6);
});

test('Even speed keeps the path and the total time, not the drawn speed', () => {
  const s = stroke((u) => ({ x: 300 * u, y: 0 }), 1, (v) => v * v);
  const path = sketchPath(s, { ...O, timing: 'even' });
  const n = node();
  writeSketch(n, sketchKeys(path, s[0], { start: { x: 0, y: 0 }, toParent: ID }, 0), 0, 1);
  assert.ok(Math.abs(pos(n, 0.5).x - 150) < 3, `${pos(n, 0.5).x}`);
});

test('the layer keeps its offset from the press, mapped into its parent (scaled by 2 here)', () => {
  const s = stroke((u) => ({ x: 50 + 100 * u, y: 50 }), 1);
  const path = sketchPath(s, O);
  const keys = sketchKeys(path, s[0], { start: { x: 10, y: 20 }, toParent: [0.5, 0, 0, 0.5] }, 2);
  assert.equal(keys.x[0].value, 10);
  assert.equal(keys.x[keys.x.length - 1].value, 60);
  assert.equal(keys.y[0].value, 20);
  assert.equal(keys.x[0].time, 2);
});

test('drawing again replaces only the recorded stretch; keys before and after stay', () => {
  const n = node();
  const k = (time: number, value: number): Keyframe => ({ id: `k${time}`, time, value, easing: 'linear' });
  n.tracks.x = [k(0, 0), k(1, 10), k(2, 20), k(4, 40)];
  n.tracks.y = [k(0, 0), k(1, 0), k(2, 0), k(4, 0)];
  const s = stroke((u) => ({ x: 100 * u, y: 0 }), 1);
  writeSketch(n, sketchKeys(sketchPath(s, O), s[0], { start: { x: 10, y: 0 }, toParent: ID }, 1), 1, 2);
  const times = n.tracks.x!.map((q) => q.time);
  assert.deepEqual(times, [0, 1, 2, 4]);
  assert.equal(n.tracks.x![2].value, 110);
  assert.equal(n.tracks.x![3].value, 40);
});

test('Loop: an end that comes back near the start is put on it', () => {
  const circle = (u: number) => ({ x: 100 * Math.cos(2 * Math.PI * u * 0.97), y: 100 * Math.sin(2 * Math.PI * u * 0.97) });
  const s = stroke(circle, 2);
  const path = sketchPath(s, { ...O, loop: true });
  assert.deepEqual(path[path.length - 1].p, path[0].p);
});

test('a press without moving makes nothing', () => {
  assert.deepEqual(sketchPath([{ x: 5, y: 5, t: 0 }, { x: 5.1, y: 5, t: 0.5 }], O), []);
});

test('keys are in time order, never two at one moment', () => {
  const s = stroke((u) => ({ x: 300 * u, y: 80 * Math.sin(u * 9) }), 1.2, (v) => v * v);
  const { keys } = mover(s);
  for (let i = 1; i < keys.x.length; i++) assert.ok(keys.x[i].time > keys.x[i - 1].time);
});
