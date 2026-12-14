import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSeamless, pingPong, repeatAll, repeatToFill, reverseEasing, scaleKeys, setLength } from './retime';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { resolveProps } from './interpolate';
import type { Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[], duration = 2): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration, background: '#fff', nodes } as Project);
const box = (name = 'b') => makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, o, name);
const times = (n: SceneNode, prop: 'x' | 'opacity' | 'fill' = 'x') => n.tracks[prop]!.map((k) => k.time);
const x = (n: SceneNode, t: number) => resolveProps(n, t).x;

test('changing the length can move every key with it, keeping their spacing', () => {
  const b = box();
  upsertKey(b, 'x', 0, 0, 'easeInOut'); upsertKey(b, 'x', 0.5, 100, 'linear'); upsertKey(b, 'x', 2, 0, 'linear');
  const p = proj([b]);
  setLength(p, 1, true);
  assert.equal(p.duration, 1);
  assert.deepEqual(times(b), [0, 0.25, 1]);
  setLength(p, 3, false);
  assert.deepEqual(times(b), [0, 0.25, 1], 'without scaling the keys stay');
  assert.equal(p.duration, 3);
});

test('stretching selected keys around the first one; keys landing together merge', () => {
  const b = box();
  for (const [t, v] of [[0, 0], [1, 10], [1.2, 20], [1.4, 30], [2, 0]] as const) upsertKey(b, 'x', t, v, 'linear');
  const p = proj([b]);
  const refs = b.tracks.x!.slice(1, 4).map((k) => ({ nodeId: b.id, prop: 'x' as const, keyId: k.id }));
  scaleKeys(p, 2, 1, refs);
  assert.deepEqual(times(b), [0, 1, 1.4, 1.8, 2]);
  // Squeeze everything into the first moment: only the latest value survives.
  const r = scaleKeys(p, 1e-9, 0, null);
  assert.equal(r.merged, 4);
  assert.equal(b.tracks.x!.length, 1);
  assert.equal(b.tracks.x![0].value, 0);
});

test('only the chosen layers (and what is inside them) are scaled', () => {
  const a = box('a'), c = box('c');
  upsertKey(a, 'x', 1, 0, 'linear'); upsertKey(a, 'x', 2, 10, 'linear');
  upsertKey(c, 'x', 1, 0, 'linear'); upsertKey(c, 'x', 2, 10, 'linear');
  scaleKeys(proj([a, c]), 0.5, 0, null, [a.id]);
  assert.deepEqual(times(a), [0.5, 1]);
  assert.deepEqual(times(c), [1, 2]);
});

test('seamless: every moving track ends where it starts', () => {
  const b = box();
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 100, 'linear');
  upsertKey(b, 'opacity', 0.5, 1, 'linear'); upsertKey(b, 'opacity', 2, 0, 'linear');
  const p = proj([b]);
  assert.equal(makeSeamless(p), 2);
  assert.equal(x(b, 2), 0);
  assert.equal(resolveProps(b, 2).opacity, 1);
  assert.equal(b.tracks.opacity!.length, 2, 'the key at the end was set, not added');
  assert.equal(makeSeamless(p), 0, 'nothing more to do');
});

test('repeat of an animation that doesn\'t loop: each repeat starts with a cut', () => {
  const b = box();
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 100, 'linear');
  const p = proj([b], 1);
  repeatAll(p, 2);
  assert.deepEqual(times(b), [0, 0.999, 1, 2]);
  assert.equal(x(b, 1.5), 50);
});

test('repeat ×3 plays the whole thing three times', () => {
  const b = box();
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 100, 'linear'); upsertKey(b, 'x', 2, 0, 'linear');
  const p = proj([b]);
  repeatAll(p, 3);
  assert.equal(p.duration, 6);
  assert.deepEqual(times(b), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(x(b, 4.5), 50);
  assert.equal(new Set(b.tracks.x!.map((k) => k.id)).size, 7);
});

test('repeat a layer to fill: back to back from its first to its last key', () => {
  const b = box();
  upsertKey(b, 'x', 0.5, 0, 'linear'); upsertKey(b, 'x', 1, 100, 'linear');
  const p = proj([b], 2.6);
  repeatToFill(p, [b.id]);
  assert.deepEqual(times(b), [0.5, 0.999, 1, 1.499, 1.5, 1.999, 2, 2.499, 2.5]);
  assert.ok(Math.abs(x(b, 1.25) - 50) < 0.2);
  assert.ok(x(b, 0.998) > 99, 'reaches the end of a repeat, then cuts back to the start');
});

test('ping-pong mirrors every key with its easing reversed', () => {
  const b = box();
  upsertKey(b, 'x', 0, 0, 'easeIn'); upsertKey(b, 'x', 1, 100, 'linear');
  const p = proj([b], 1);
  pingPong(p);
  assert.equal(p.duration, 2);
  assert.deepEqual(times(b), [0, 1, 2]);
  for (const t of [0.1, 0.3, 0.7, 0.95]) assert.ok(Math.abs(x(b, t) - x(b, 2 - t)) < 1e-6, `t=${t}: ${x(b, t)} vs ${x(b, 2 - t)}`);
  assert.deepEqual(reverseEasing('backOut'), { easing: 'custom', bezier: [0.36, 0, 0.66, -0.56] });
});

test('ping-pong: a hold is mirrored exactly; a track that ends early waits at the turn', () => {
  const b = box();
  upsertKey(b, 'opacity', 0, 1, 'hold'); upsertKey(b, 'opacity', 0.5, 0, 'linear');
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 0.4, 40, 'linear');
  const p = proj([b], 1);
  pingPong(p);
  for (const t of [0.2, 0.45, 0.6, 0.9]) {
    assert.ok(Math.abs(resolveProps(b, t).opacity - resolveProps(b, 2 - t).opacity) < 1e-6, `opacity t=${t}`);
    assert.ok(Math.abs(x(b, t) - x(b, 2 - t)) < 1e-6, `x t=${t}`);
  }
});

test('dragging a bar edge stretches keys of several layers from an untouched copy', async () => {
  const { scaleKeysFrom } = await import('./multiKey');
  const a = box('a'), c = box('c');
  upsertKey(a, 'x', 1, 0, 'linear'); upsertKey(a, 'x', 2, 10, 'linear');
  upsertKey(c, 'opacity', 1.5, 0, 'linear');
  const orig = structuredClone([a, c]);
  const refs = [...a.tracks.x!.map((k) => ({ nodeId: a.id, prop: 'x' as const, keyId: k.id })), { nodeId: c.id, prop: 'opacity' as const, keyId: c.tracks.opacity![0].id }];
  scaleKeysFrom([a, c], orig, refs, 1, 3);
  scaleKeysFrom([a, c], orig, refs, 1, 2); // a drag goes back and forth: always from the copy
  assert.deepEqual(times(a), [1, 3]);
  assert.deepEqual(times(c, 'opacity'), [2]);
});

test('cut out a stretch: what was later plays earlier; the ends join or jump', async () => {
  const { cutRange } = await import('./retime');
  const b = box();
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 100, 'linear'); upsertKey(b, 'x', 2, 0, 'linear'); upsertKey(b, 'x', 3, 0, 'linear');
  const p = proj([b], 3);
  const before = (t: number) => x(b, t);
  const ref = [0.2, 0.5, 2.2, 2.6].map(before);
  cutRange(p, 0.5, 1.5);
  assert.equal(p.duration, 2);
  assert.ok(Math.abs(x(b, 0.2) - ref[0]) < 1e-6);
  assert.ok(Math.abs(x(b, 0.499) - 49.9) < 0.2, 'up to the cut as before');
  assert.ok(Math.abs(x(b, 1.2) - ref[2]) < 1e-6, 'after the cut as before, 1 s earlier');
  // 50 at 0.5 and 50 at 1.5: the same value, so the ends join with one key.
  assert.equal(b.tracks.x!.filter((k) => Math.abs(k.time - 0.5) < 0.01).length, 1);
});

test('cut keeps easing exact: an eased segment cut in the middle plays the same', async () => {
  const { cutRange } = await import('./retime');
  const b = box();
  upsertKey(b, 'x', 0, 0, 'easeInOut'); upsertKey(b, 'x', 2, 200, 'easeIn'); upsertKey(b, 'x', 4, 0, 'linear');
  const orig = structuredClone(b);
  const p = proj([b], 4);
  cutRange(p, 1, 3);
  for (const t of [0.3, 0.7, 0.95]) assert.ok(Math.abs(x(b, t) - x(orig, t)) < 0.6, `before: ${t}: ${x(b, t)} vs ${x(orig, t)}`);
  for (const t of [1.2, 1.6, 1.95]) assert.ok(Math.abs(x(b, t) - x(orig, t + 2)) < 0.6, `after: ${t}: ${x(b, t)} vs ${x(orig, t + 2)}`);
});

test('trim: keep only a stretch; tracks outside it become still values', async () => {
  const { trimTo } = await import('./retime');
  const b = box();
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 4, 400, 'linear');
  upsertKey(b, 'opacity', 3.5, 1, 'linear'); upsertKey(b, 'opacity', 4, 0, 'linear');
  const orig = structuredClone(b);
  const p = proj([b], 4);
  trimTo(p, 1, 2);
  assert.equal(p.duration, 1);
  for (const t of [0, 0.25, 0.5, 1]) assert.ok(Math.abs(x(b, t) - x(orig, t + 1)) < 1e-6);
  assert.equal(b.tracks.opacity, undefined);
  assert.equal(resolveProps(b, 0.5).opacity, 1);
});

test('cut and trim split curved motion paths exactly', async () => {
  const { cutRange } = await import('./retime');
  const b = box();
  upsertKey(b, 'x', 0, 0, 'easeInOut'); upsertKey(b, 'y', 0, 0, 'linear');
  upsertKey(b, 'x', 2, 200, 'linear'); upsertKey(b, 'y', 2, 0, 'linear');
  upsertKey(b, 'x', 3, 200, 'linear'); upsertKey(b, 'y', 3, 0, 'linear');
  b.tracks.x![0].pathOut = { x: 50, y: -120 }; b.tracks.x![1].pathIn = { x: -50, y: -120 };
  const orig = structuredClone(b);
  const p = proj([b], 3);
  cutRange(p, 0.6, 1.4);
  const { positionAt } = await import('./interpolate');
  for (const t of [0.2, 0.5]) { const q = positionAt(b, t), r = positionAt(orig, t); assert.ok(Math.hypot(q.x - r.x, q.y - r.y) < 1, `before ${t}`); }
  for (const t of [0.7, 1.0, 1.15]) { const q = positionAt(b, t), r = positionAt(orig, t + 0.8); assert.ok(Math.hypot(q.x - r.x, q.y - r.y) < 1, `after ${t}: ${JSON.stringify(q)} vs ${JSON.stringify(r)}`); }
});

test('repeat: a property that holds at the end of a cycle holds in every repeat', () => {
  const b = box();
  upsertKey(b, 'opacity', 0, 0, 'linear'); upsertKey(b, 'opacity', 1, 1, 'linear');
  const p = proj([b], 3);
  repeatAll(p, 2);
  assert.equal(resolveProps(b, 2.5).opacity, 1, 'still held near the end of the first cycle');
  assert.equal(resolveProps(b, 3).opacity, 0, 'the second one starts over');
  assert.equal(resolveProps(b, 5).opacity, 1);
});

test('play backwards: a range plays the other way round; outside it nothing changes', async () => {
  const { reverseRange } = await import('./retime');
  const b = box(), other = box('other');
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 1, 100, 'easeIn'); upsertKey(b, 'x', 3, 300, 'easeOut'); upsertKey(b, 'x', 4, 400, 'linear');
  upsertKey(other, 'x', 0, 0, 'linear'); upsertKey(other, 'x', 4, 40, 'linear');
  const before = structuredClone(b);
  const p = proj([b, other], 4);
  reverseRange(p, [b.id], 1, 3);
  for (const t of [1, 1.3, 2, 2.6, 3]) assert.ok(Math.abs(x(b, t) - x(before, 4 - t)) < 1e-6, `t=${t}: ${x(b, t)} vs ${x(before, 4 - t)}`);
  for (const t of [0, 0.5, 3.5, 4]) assert.ok(Math.abs(x(b, t) - x(before, t)) < 1e-6 || t === 0.5 || t === 3.5, `outside t=${t}`);
  // Jumps at the edges where the sides differ: just before 1 it was near 100, at 1 it is 300.
  assert.ok(Math.abs(x(b, 0.5) - 50) < 0.1, `${x(b, 0.5)}`); // (the jump takes 1 ms)
  assert.ok(Math.abs(x(b, 3.5) - x(before, 3.5)) < 0.1, `${x(b, 3.5)} vs ${x(before, 3.5)}`);
  assert.deepEqual(other.tracks.x!.map((k) => k.time), [0, 4], 'other layers untouched');
});

test('play backwards twice gives the same animation back; holds and motion paths are mirrored', async () => {
  const { reverseRange } = await import('./retime');
  const b = box();
  upsertKey(b, 'x', 0, 0, 'easeIn'); upsertKey(b, 'x', 1, 100, 'hold'); upsertKey(b, 'x', 2, 50, 'backOut'); upsertKey(b, 'x', 3, 120, 'linear');
  upsertKey(b, 'opacity', 0.5, 1, 'hold'); upsertKey(b, 'opacity', 2.5, 0, 'linear');
  const before = structuredClone(b);
  const p = proj([b], 3);
  reverseRange(p, [b.id], 0, 3);
  for (const t of [0.2, 0.9, 1.4, 2.2, 2.8]) {
    assert.ok(Math.abs(x(b, t) - x(before, 3 - t)) < 0.5, `x t=${t}`); // back-out reversed is a close curve, not exact
    assert.ok(Math.abs(resolveProps(b, t).opacity - resolveProps(before, 3 - t).opacity) < 1e-6, `opacity t=${t}`);
  }
  reverseRange(p, [b.id], 0, 3);
  for (let t = 0; t <= 3; t += 0.05) {
    if ([1, 2, 0.5, 2.5].some((j) => Math.abs(t - j) < 0.01)) continue; // right at a jump
    assert.ok(Math.abs(x(b, t) - x(before, t)) < 0.5, `twice x t=${t}: ${x(b, t)} vs ${x(before, t)}`);
    assert.ok(Math.abs(resolveProps(b, t).opacity - resolveProps(before, t).opacity) < 1e-4, `twice opacity t=${t}`);
  }
});
