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

test('fog and focus by depth: far layers fade into the fog colour, out-of-focus ones blur', async () => {
  const { fogAt, blurAt, lookAt } = await import('./scene');
  const a = asset(), s = newScene();
  s.look = { base: { fog: 0.8, fogNear: 1, fogFar: 5, blur: 12, focus: 1, focusRange: 2 }, tracks: {}, fogColor: '#bae6fd' };
  assert.equal(fogAt(s, 1, 0), 0, 'nothing at the near edge');
  assert.ok(Math.abs(fogAt(s, 3, 0) - 0.4) < 1e-9, 'halfway: half the amount');
  assert.ok(Math.abs(fogAt(s, 9, 0) - 0.8) < 1e-9, 'beyond the far edge: all of it');
  assert.equal(blurAt(s, 1, 0), 0, 'in focus');
  assert.equal(blurAt(s, 2, 0), 6);
  assert.ok(Math.abs(blurAt(s, 0.2, 0) - 4.8) < 1e-9, 'in front of the focus blurs too');
  const far = newInstance(s, a, 'a1'); far.depth = 3;
  const near = newInstance(s, a, 'a1'); near.depth = 1;
  s.instances.push(far, near);
  const items = sceneDrawList(s, 0, new Map([['a1', a]])).items;
  assert.equal(items[0].kind, 'blur');
  const tint = (items[0] as { body: { kind: string; amount: number; color: string }[] }).body[0];
  assert.equal(tint.kind, 'tint');
  assert.ok(Math.abs(tint.amount - 0.4) < 1e-9 && tint.color === '#bae6fd');
  assert.equal(items[1].kind, 'layer', 'in focus and in front of the fog: untouched');
  // Look values take keyframes (pulling focus).
  s.look.tracks.focus = [{ id: 'k', time: 0, value: 1, easing: 'linear' }, { id: 'k2', time: 2, value: 3, easing: 'linear' }];
  assert.equal(lookAt(s, 'focus', 1), 2);
  assert.equal(lookAt(newScene(), 'fogFar', 0), 6, 'defaults');
});

test('shots: the sequence plays them in order, each with its own camera and scene time', async () => {
  const { newShot, sequenceAt, sequenceDuration, sequenceDrawList, shotStarts } = await import('./scene');
  const s = newScene();
  assert.equal(sequenceDuration(s), s.duration, 'no shots: the scene straight through');
  assert.equal(sequenceAt(s, 1.2).t, 1.2);
  const wide = newShot(s, 0, 2, s.camera);
  const close = newShot(s, 1, 2.5, { base: { x: 900, y: 500, zoom: 2, rotation: 0 }, tracks: {} });
  s.shots = [wide, close];
  assert.equal(sequenceDuration(s), 3.5);
  assert.deepEqual(shotStarts(s), [0, 2]);
  const a = sequenceAt(s, 1.5), b = sequenceAt(s, 2.25);
  assert.equal(a.shot, wide); assert.equal(a.t, 1.5);
  assert.equal(b.shot, close); assert.equal(b.t, 1.25, 'the close-up shows the same action again');
  assert.equal(sequenceAt(s, 99).t, 2.5, 'past the end: the last frame');
  // The shot's camera is the one used.
  const ast = asset();
  s.instances.push(newInstance(s, ast, "a"));
  const assets = new Map([["a", ast]]);
  const cam = (T: number) => (sequenceDrawList(s, T, assets).list.items[0] as DrawLayer).scale;
  assert.equal(cam(0.5), 1);
  assert.equal(cam(2.5), 2);
  // A dip: half out of the shot before, half into the next.
  close.transition = 'dip'; close.dip = 0.4;
  assert.equal(sequenceAt(s, 1.0).dip, 0);
  assert.ok(Math.abs(sequenceAt(s, 1.9).dip - 0.5) < 1e-9);
  assert.ok(Math.abs(sequenceAt(s, 2.0).dip - 1) < 1e-9);
  assert.ok(Math.abs(sequenceAt(s, 2.1).dip - 0.5) < 1e-9);
  assert.equal(sequenceDrawList(s, 2.0, assets).list.items[0].kind, 'tint');
});

test('a particle emitter draws copies of its asset around its position', async () => {
  const { PARTICLE_DEFAULTS } = await import('./particles');
  const s = newScene();
  const ast = asset();
  const inst = newInstance(s, ast, 'a');
  inst.particles = { ...PARTICLE_DEFAULTS, rate: 10, life: 2, prewarm: true, width: 300, height: 0 };
  s.instances.push(inst);
  const cam = sceneDrawList(s, 1, new Map([['a', ast]])).items[0] as DrawLayer;
  const placed = cam.body[0] as DrawLayer;
  assert.equal(placed.id, inst.id);
  assert.equal(placed.body.length, 20);
  assert.equal(placed.x, inst.base.x - 150, 'the emitter area is centred on the position');
  const p0 = placed.body[0] as DrawLayer;
  assert.ok(p0.kind === 'layer' && p0.body.length > 0, 'each particle is a copy of the asset');
});

test('timeline helpers: where an instance ends, moving keys and whole instances', async () => {
  const { instanceEnd, moveKeysAt, shiftInstance } = await import('./scene');
  const s = newScene();
  const ast = asset();
  const i = newInstance(s, ast, 'a');
  assert.equal(instanceEnd(i, ast, 5), 5, 'looping: to the end');
  i.loop = false; i.start = 1; i.speed = 2;
  assert.equal(instanceEnd(i, ast, 5), 2, 'a 2 s asset at double speed from 1 s');
  i.clip = ast.clips![1].id;
  assert.equal(instanceEnd(i, ast, 5), 1.5);
  i.tracks.x = [{ id: 'a', time: 1, value: 0, easing: 'linear' }, { id: 'b', time: 2, value: 10, easing: 'linear' }];
  i.tracks.y = [{ id: 'c', time: 1, value: 0, easing: 'linear' }];
  moveKeysAt(i, 1, 3);
  assert.deepEqual(i.tracks.x.map((k) => k.id), ['b', 'a'], 'kept in time order');
  assert.equal(i.tracks.y[0].time, 3);
  shiftInstance(i, 0.5);
  assert.equal(i.start, 1.5);
  assert.deepEqual(i.tracks.x.map((k) => k.time), [2.5, 3.5]);
});

test('overview: the camera frame on the main plane, and a view that shows it all', async () => {
  const { cameraFrame, overviewCamera, onPicture, cameraAt } = await import('./scene');
  const s = newScene();
  const f = cameraFrame(s, { x: 960, y: 540, zoom: 2, rotation: 0 });
  assert.deepEqual(f[0], { x: 480, y: 270 });
  assert.deepEqual(f[2], { x: 1440, y: 810 });
  const turned = cameraFrame(s, { x: 0, y: 0, zoom: 1, rotation: 90 });
  assert.ok(Math.abs(turned[0].x - 540) < 1e-9 && Math.abs(turned[0].y + 960) < 1e-9);
  // Camera far to the right: the overview pulls back to include both.
  const c = { x: 3000, y: 540, zoom: 1, rotation: 0 };
  const ov = cameraAt(overviewCamera(s, c), 0);
  assert.ok(ov.zoom < 0.5);
  for (const p of [...cameraFrame(s, c), { x: 0, y: 0 }]) {
    const q = onPicture(s, ov, p);
    assert.ok(q.x >= 0 && q.x <= s.width && q.y >= 0 && q.y <= s.height, JSON.stringify(q));
  }
  // The overview really draws the main plane where onPicture says.
  const ast = asset();
  const inst = newInstance(s, ast, 'a');
  s.instances.push(inst);
  const ovCam = overviewCamera(s, c);
  const l = sceneDrawList(s, 0, new Map([['a', ast]]), ovCam).items[0] as DrawLayer;
  const got = where(l, 0, 0), want = onPicture(s, ov, { x: inst.base.x - 100, y: inst.base.y - 50 });
  assert.ok(Math.abs(got.x - want.x) < 1e-6 && Math.abs(got.y - want.y) < 1e-6);
});
