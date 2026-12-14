import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curvesFromFile, curvesToFile, effectFromNode, effectsFromFile, effectsToFile, readCurves, userPreset } from './userEffects';
import { applyPreset } from './presets';
import { positionAt, valueAt } from './interpolate';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import type { Keyframe, SceneNode } from './types';

const k = (time: number, value: number | string, easing: Keyframe['easing'] = 'easeOut', extra: Partial<Keyframe> = {}): Keyframe => ({ id: `k${time}${value}`, time, value, easing, ...extra });

function layer(x = 100, y = 100): SceneNode {
  const n = pathNode('n', rectPoints(-10, -10, 20, 20), true, { fill: '#f00' });
  n.base.x = x; n.base.y = y;
  return n;
}

/** A slide in from 60 px to the right, fading in, keyed at 2 s – 2.6 s. */
function slideIn(): SceneNode {
  const n = layer(100, 100);
  n.tracks.x = [k(2, 160), k(2.6, 100, 'linear')];
  n.tracks.opacity = [k(2, 0), k(2.5, 1, 'linear')];
  return n;
}

const at = (n: SceneNode, prop: 'x' | 'y' | 'opacity' | 'scale' | 'rotation', t: number) => valueAt(n.tracks[prop], t, n.base[prop] as number) as number;

test('a saved slide-in slides another layer into its own place, at the playhead', () => {
  const fx = effectFromNode(slideIn(), 'Slide in', 'e1')!;
  assert.equal(fx.length, 0.6);
  const target = layer(400, 50);
  applyPreset(target, userPreset(fx), 1, 5);
  assert.equal(at(target, 'x', 1), 460);
  assert.equal(at(target, 'x', 1.6), 400);
  assert.equal(at(target, 'opacity', 1), 0);
  assert.equal(at(target, 'opacity', 1.5), 1);
  assert.equal(target.effects?.[0].label, 'Slide in');
});

test('Length stretches the timing, Distance the move, Flip turns it round', () => {
  const fx = effectFromNode(slideIn(), 'Slide in', 'e1')!;
  const target = layer(400, 50);
  applyPreset(target, userPreset(fx, { length: 1.2, distance: 50, flip: 'h' }), 0, 5);
  assert.equal(at(target, 'x', 0), 370);
  assert.equal(at(target, 'x', 1.2), 400);
  assert.ok(at(target, 'x', 0.6) > 370 && at(target, 'x', 0.6) < 400);
});

test('size and fading are kept as multiples; Strength scales how much they change', () => {
  const n = layer();
  n.base.scale = 2;
  n.tracks.scale = [k(0, 2), k(0.3, 3), k(0.6, 2)];
  const fx = effectFromNode(n, 'Pulse', 'p')!;
  assert.deepEqual(fx.tracks.scale!.steps.map((s) => s.v), [1, 1.5, 1]);
  const t = layer();
  t.base.scale = 0.5;
  applyPreset(t, userPreset(fx, { strength: 50 }), 0, 3);
  assert.equal(at(t, 'scale', 0.3), 0.5 * 1.25);
});

test('custom curves and motion path handles come along, and Distance bends the curve too', () => {
  const n = layer(0, 0);
  n.tracks.x = [k(0, 0, 'custom', { bezier: [0.2, 0, 0.3, 1], pathOut: { x: 30, y: -60 } }), k(1, 100, 'linear', { pathIn: { x: -30, y: -60 } })];
  n.tracks.y = [k(0, 0, 'custom', { bezier: [0.2, 0, 0.3, 1] }), k(1, 0, 'linear')];
  const fx = effectFromNode(n, 'Hop', 'h')!;
  const t = layer(200, 200);
  applyPreset(t, userPreset(fx, { distance: 200 }), 0, 3);
  assert.deepEqual(t.tracks.x![0].bezier, [0.2, 0, 0.3, 1]);
  assert.deepEqual(t.tracks.x![0].pathOut, { x: 60, y: -120 });
  const mid = positionAt(t, 0.5);
  assert.ok(mid.y < 150, `${mid.y}`);
  assert.deepEqual(positionAt(t, 1), { x: 400, y: 200 });
});

test('only the selected keys are saved when keys are picked', () => {
  const n = slideIn();
  const fx = effectFromNode(n, 'Fade', 'f', [{ prop: 'opacity', keyId: n.tracks.opacity![0].id }, { prop: 'opacity', keyId: n.tracks.opacity![1].id }])!;
  assert.deepEqual(Object.keys(fx.tracks), ['opacity']);
  assert.equal(fx.length, 0.5);
});

test('a layer with no animation saves nothing', () => {
  assert.equal(effectFromNode(layer(), 'x', 'x'), null);
});

test('effect files round-trip and broken parts are left out', () => {
  const fx = effectFromNode(slideIn(), 'Slide in', 'e1')!;
  const back = effectsFromFile(effectsToFile([fx]));
  assert.deepEqual(back, [fx]);
  const broken = JSON.stringify({ format: 'menagori-effect', version: 1, effects: [{ name: 'Odd', tracks: { x: { kind: 'offset', steps: [{ t: 0, v: 1, e: 'linear' }, { t: 'no', v: 2, e: 'linear' }] }, nonsense: { kind: 'offset', steps: [] } } }] });
  const got = effectsFromFile(broken);
  assert.equal(got.length, 1);
  assert.deepEqual(Object.keys(got[0].tracks), ['x']);
  assert.throws(() => effectsFromFile('{"format":"other"}'));
});


test('curves: kept only when sound; files round-trip', () => {
  const ok = { id: 'c', name: 'Snappy', bezier: [0.1, 0.9, 0.2, 1] };
  assert.deepEqual(readCurves([ok, { name: 'bad', bezier: [2, 0, 0, 1] }, { bezier: [0, 0, 1, 1] }]), [ok]);
  assert.deepEqual(curvesFromFile(curvesToFile([ok as never])), [ok]);
});
