import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cubicBezier, ease, EASING_BEZIERS } from './easing';
import { assignLanes, clipRange, clipRefs, liveEffects, looseKeyRange, removeEffect, stretchKeys } from './effects';
import { copyKeys, pasteKeys } from './clipboard';
import { applyPreset, PRESETS } from './presets';
import { sampleProject } from './sample';
import { upsertKey } from './keyframes';
import { valueAt } from './interpolate';
import type { SceneNode } from './types';
import { defaultBase } from './types';

const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const node = (): SceneNode => ({ id: 'n', name: 'n', type: 'rect', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {} });

test('cubic-bezier matches CSS-like curves', () => {
  near(cubicBezier([0, 0, 1, 1], 0.3), 0.3);
  near(cubicBezier(EASING_BEZIERS.easeInOut, 0.5), 0.5, 0.02);
  assert.ok(cubicBezier(EASING_BEZIERS.easeOut, 0.2) > 0.4);
  assert.ok(cubicBezier([0.3, 1.8, 0.6, 1], 0.6) > 1, 'overshoot');
  near(ease('custom', 0.5, [0, 0, 1, 1]), 0.5);
  const v = valueAt([{ id: 'a', time: 0, value: 0, easing: 'custom', bezier: [0, 0, 1, 1] }, { id: 'b', time: 1, value: 10, easing: 'linear' }], 0.25, 0);
  near(v as number, 2.5);
});

test('presets create effect clips; clips follow their keys', () => {
  const n = node();
  const [clip] = applyPreset(n, PRESETS.find((p) => p.id === 'slideUp')!, 0.5, 3);
  assert.equal(liveEffects(n).length, 1);
  assert.deepEqual(clipRange(n, clip), [0.5, 1.1]);
  assert.equal(clipRefs(n, clip).length, 4);
  upsertKey(n, 'rotation', 2, 45);
  assert.deepEqual(looseKeyRange(n), [2, 2]);
  removeEffect(n, clip.id);
  assert.equal(liveEffects(n).length, 0);
  assert.equal(n.tracks.y, undefined);
  assert.equal(n.tracks.rotation?.length, 1);
});

test('stretching keeps the anchor and scales the rest', () => {
  const n = node();
  const [clip] = applyPreset(n, PRESETS.find((p) => p.id === 'drawOn')!, 1, 3);
  const target = structuredClone(n);
  stretchKeys(target, n, clipRefs(n, clip), 1, 0.5);
  assert.deepEqual(target.tracks.draw!.map((k) => k.time), [1, 1.6]);
});

test('lanes separate overlapping bars', () => {
  assert.deepEqual(assignLanes([[0, 1], [0.5, 2], [1.5, 3], [2.1, 2.5]]), [0, 1, 0, 1]);
});

test('copy and paste keyframes at the playhead', () => {
  const p = sampleProject();
  const head = p.nodes[0].children![2];
  const refs = clipRefs(head, head.effects![0]);
  const copied = copyKeys(p.nodes, refs);
  assert.deepEqual(copied.map((c) => c.offset), [0, 1.2]);
  const target = p.nodes[1]; // wordmark
  const pasted = pasteKeys(p.nodes, copied, 1.5, 3, target.id);
  assert.equal(pasted.length, 2);
  assert.deepEqual(target.tracks.draw!.map((k) => k.time), [1.5, 2.7]);
  // Clamped to the end of the animation
  const late = pasteKeys(p.nodes, copied, 2.5, 3);
  assert.deepEqual(head.tracks.draw!.map((k) => k.time), [0, 1.2, 2.5, 3]);
  assert.equal(late.length, 2);
});

test('sample project shows effect bars', () => {
  const p = sampleProject();
  assert.equal(liveEffects(p.nodes[1])[0].label, 'Slide up');
  assert.equal(liveEffects(p.nodes[0].children![0])[0].label, 'Fade in');
});
