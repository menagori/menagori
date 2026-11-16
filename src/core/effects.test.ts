import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPreset, PRESETS, presetById } from './presets';
import { resolveProps } from './interpolate';
import { sampleProject } from './sample';
import type { SceneNode } from './types';
import { defaultBase } from './types';

const shape = (over: Partial<SceneNode['base']> = {}): SceneNode => ({ id: 's', name: 's', type: 'path', base: defaultBase({ fill: '#f97316', ...over }), anchor: { x: 0, y: 0 }, geom: { d: 'M0 0 L10 0' }, tracks: {} });
const text = (): SceneNode => ({ id: 't', name: 't', type: 'text', base: defaultBase({ fill: '#000000' }), anchor: { x: 0, y: 0 }, geom: { text: 'Hello', x: 0, y: 0 }, tracks: {} });

test('every preset makes keyframes on a fitting layer and ends where it should', () => {
  for (const p of PRESETS) {
    const n = p.textOnly ? text() : shape();
    const clips = applyPreset(n, p, 0.5, 3);
    assert.equal(clips.length, 1, p.id);
    for (const keys of Object.values(n.tracks)) {
      for (const kf of keys ?? []) assert.ok(kf.time >= 0 && kf.time <= 3, `${p.id} key inside timeline`);
      for (let i = 1; i < (keys ?? []).length; i++) assert.ok(keys![i].time > keys![i - 1].time, `${p.id} keys strictly increasing`);
    }
  }
});

test('entrances end on the layer’s own values; loops last until the end', () => {
  const n = shape({ x: 100, y: 50 });
  applyPreset(n, presetById('slideLeft')!, 0, 3);
  assert.equal(resolveProps(n, 0.6).x, 100);
  const f = shape({ y: 50 });
  applyPreset(f, presetById('float')!, 0.5, 3);
  const ys = f.tracks.y!;
  assert.equal(ys[0].time, 0.5);
  assert.ok(ys[ys.length - 1].time >= 2.4);
  assert.equal(ys[ys.length - 1].value, 50, 'loop rests on the original value');
  const sp = shape();
  applyPreset(sp, presetById('spin')!, 0, 3);
  assert.equal(resolveProps(sp, 2).rotation, 360);
});

test('one-shot effects near the end move earlier instead of being cut', () => {
  const n = shape();
  applyPreset(n, presetById('drawOn')!, 2.5, 3);
  assert.deepEqual(n.tracks.draw!.map((k) => k.time), [1.8, 3]);
});

test('fill reveal adds an outline when there is none and fades the fill in', () => {
  const n = shape({ stroke: 'none' });
  applyPreset(n, presetById('fillReveal')!, 0, 3);
  assert.equal(n.base.stroke, '#f97316');
  assert.equal(resolveProps(n, 0.3).fillOpacity, 0);
  assert.equal(resolveProps(n, 1.3).fillOpacity, 1);
});

test('text presets: only on text; typewriter reveals over time', () => {
  assert.equal(applyPreset(shape(), presetById('typewriter')!, 0, 3).length, 0);
  const t = text();
  applyPreset(t, presetById('typewriter')!, 0, 3);
  assert.equal(t.geom.revealMode, 'type');
  assert.equal(resolveProps(t, 0).reveal, 0);
  assert.equal(resolveProps(t, 2).reveal, 1);
});

test('per-shape presets on a group go to every shape inside, staggered', () => {
  const p = sampleProject();
  const logo = p.nodes[0];
  const clips = applyPreset(logo, presetById('drawOn')!, 0, 3, 0.1);
  assert.equal(clips.length, 5);
  const head = logo.children![2];
  assert.ok(head.tracks.draw!.some((k) => k.time === 0.2), 'third shape starts 0.2s later');
  assert.equal(logo.tracks.draw, undefined);
});

test('older projects without the new properties still resolve', () => {
  const n = shape();
  delete (n.base as Partial<SceneNode['base']>).fillOpacity;
  delete (n.base as Partial<SceneNode['base']>).reveal;
  const r = resolveProps(n, 0);
  assert.equal(r.fillOpacity, 1);
  assert.equal(r.reveal, 1);
});
