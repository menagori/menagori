import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instanceTime, newInstance, newScene, parallax, sceneDrawList } from './scene';
import { layerMatrix, mulMat } from './drawList';
import type { DrawLayer } from './drawList';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { makeClip } from './clips';
import type { Project } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const asset = (): Project => {
  const b = makeShape('rect', { x: 0, y: 0 }, { x: 100, y: 100 }, o, 'box');
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 2, 200, 'linear');
  const p = { format: 'keyfox', version: 1, name: 'walker', width: 200, height: 100, fps: 30, duration: 2, background: '#fff', nodes: [b] } as Project;
  p.clips = [makeClip([], 0, 1, 'idle'), makeClip([], 1, 2, 'walk')];
  return p;
};
const ap = (m: number[], x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
/** Where a point of the asset lands in the picture. */
const where = (l: DrawLayer, x: number, y: number) => { const placed = l.body[0] as DrawLayer; return ap(mulMat(layerMatrix(l), layerMatrix(placed)), x, y); };

test('an instance plays its clip from its start, at its speed, looping or holding the end', () => {
  const a = asset(), s = newScene();
  const i = newInstance(s, a, 'a1');
  i.clip = a.clips![1].id; i.start = 1; i.speed = 2;
  assert.equal(instanceTime(i, a, 0.5, undefined), 1, 'before its start: the first frame of the clip');
  assert.ok(Math.abs(instanceTime(i, a, 1.25, undefined) - 1.5) < 1e-9);
  assert.ok(Math.abs(instanceTime(i, a, 1.5, undefined) - 1) < 1e-9, 'looped back to the clip start');
  assert.ok(Math.abs(instanceTime(i, a, 1.75, undefined) - 1.5) < 1e-9);
  i.loop = false;
  assert.equal(instanceTime(i, a, 3, undefined), 2, 'holds the last frame');
  i.loop = true; i.speed = 1; i.step = 8;
  assert.ok(Math.abs(instanceTime(i, a, 1.2, undefined) - (1 + 1 / 8)) < 1e-9, 'steps of 1/8 s');
});

test('placement: the asset centre goes to x, y; at rest the camera shows the scene as it is', () => {
  const a = asset(), s = newScene();
  const i = newInstance(s, a, 'a1'); i.base.scale = 1; i.base.x = 300; i.base.y = 200;
  s.instances.push(i);
  const [l] = sceneDrawList(s, 0, new Map([['a1', a]])).items as DrawLayer[];
  const c = where(l, 100, 50);
  assert.ok(Math.abs(c.x - 300) < 1e-9 && Math.abs(c.y - 200) < 1e-9);
});

test('parallax: moving the camera moves far layers less, near ones more; far layers are drawn first', () => {
  const a = asset(), s = newScene();
  const far = newInstance(s, a, 'a1'), near = newInstance(s, a, 'a1'), main = newInstance(s, a, 'a1');
  far.depth = 4; near.depth = 0.5; main.depth = 1;
  for (const i of [near, main, far]) { i.base.scale = 1; s.instances.push(i); }
  s.camera.base.x += 100; // pan right: things slide left
  const items = sceneDrawList(s, 0, new Map([['a1', a]])).items as DrawLayer[];
  assert.deepEqual(items.map((l) => (l.body[0] as DrawLayer).id), [far.id, main.id, near.id]);
  const shift = (l: DrawLayer) => where(l, 100, 50).x - 960;
  assert.ok(Math.abs(shift(items[1]) + 100) < 1e-9, 'main plane: moves with the camera');
  assert.ok(Math.abs(shift(items[0]) + 25) < 1e-9, 'four times as far: a quarter');
  assert.ok(Math.abs(shift(items[2]) + 200) < 1e-9, 'twice as close: double');
  assert.equal(parallax(2), 0.5);
});

test('camera zoom and turn happen around the middle of the picture; missing assets are skipped', () => {
  const a = asset(), s = newScene();
  const i = newInstance(s, a, 'a1'); i.base.scale = 1; i.base.x = 1060; i.base.y = 540;
  s.instances.push(i, { ...newInstance(s, a, 'gone'), asset: 'gone' });
  upsertKey({ tracks: s.camera.tracks } as never, 'x' as never, 0, 960, 'linear');
  s.camera.base.zoom = 2;
  const items = sceneDrawList(s, 0, new Map([['a1', a]])).items as DrawLayer[];
  assert.equal(items.length, 1);
  const p = where(items[0], 100, 50);
  assert.ok(Math.abs(p.x - 1160) < 1e-9 && Math.abs(p.y - 540) < 1e-9, '100 px right of centre becomes 200');
  s.camera.base.zoom = 1; s.camera.base.rotation = 90;
  const q = where((sceneDrawList(s, 0, new Map([['a1', a]])).items as DrawLayer[])[0], 100, 50);
  assert.ok(Math.abs(q.x - 960) < 1e-9 && Math.abs(q.y - 440) < 1e-9, `turned around the centre: ${JSON.stringify(q)}`);
});
