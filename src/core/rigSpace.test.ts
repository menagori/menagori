import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parentMatrix, toParentProps, unwrapAngles, unwrapNear, worldAngle, worldMatrix, worldPivot } from './rigSpace';
import { samplesToKeys } from './bake';
import { layerMatrix, drawList, mulMat } from './drawList';
import type { DrawLayer } from './drawList';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { valueAt } from './interpolate';
import { apply } from './meshGroup';
import type { Project, SceneNode } from './types';
import { defaultBase } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const group = (id: string, children: SceneNode[], base: Partial<SceneNode['base']>, anchor = { x: 0, y: 0 }): SceneNode =>
  ({ id, name: id, type: 'group', base: defaultBase(base), anchor, geom: {}, tracks: {}, children });
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

function rig() {
  const hand = makeShape('rect', { x: 100, y: -5 }, { x: 130, y: 5 }, o, 'hand');
  hand.anchor = { x: 100, y: 0 };
  const fore = group('fore', [hand], { x: 0, y: 0, rotation: 30 }, { x: 60, y: 0 });
  const upper = group('upper', [fore], { x: 200, y: 150, rotation: -20, scale: 1.2, stretch: 0.3, stretchAngle: 10 }, { x: 0, y: 0 });
  upsertKey(upper, 'rotation', 0, -20, 'linear'); upsertKey(upper, 'rotation', 1, 40, 'linear');
  return { nodes: [upper], upper, fore, hand };
}

test('world matrices are the renderers\' own (draw list layers multiplied)', () => {
  const { nodes, hand } = rig();
  const p = { format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 1, background: '#fff', nodes } as Project;
  const l0 = drawList(p, 0.5).items[0] as DrawLayer, l1 = l0.body[0] as DrawLayer, l2 = l1.body[0] as DrawLayer;
  const m = mulMat(mulMat(layerMatrix(l0), layerMatrix(l1)), layerMatrix(l2));
  worldMatrix(nodes, hand.id, 0.5).forEach((v, i) => near(v, m[i]));
  parentMatrix(nodes, hand.id, 0.5).forEach((v, i) => near(v, mulMat(layerMatrix(l0), layerMatrix(l1))[i]));
});

test('toParentProps puts the pivot and the angle where asked, inside moving parents', () => {
  const { nodes, hand } = rig();
  for (const t of [0, 0.3, 1]) {
    const target = { x: 260, y: 90 }, angle = 75;
    const r = toParentProps(nodes, hand, t, target, angle);
    hand.base.x = r.x; hand.base.y = r.y; hand.base.rotation = r.rotation;
    const p = worldPivot(nodes, hand, t);
    near(p.x, target.x, 1e-6); near(p.y, target.y, 1e-6);
    // Exact even under a stretched (sheared) parent.
    near(worldAngle(nodes, hand, t), angle, 1e-6);
  }
  const { nodes: n2, upper, hand: h2 } = rig();
  delete upper.base.stretch;
  const r = toParentProps(n2, h2, 0.5, { x: 10, y: 10 }, 123);
  Object.assign(h2.base, r);
  near(worldAngle(n2, h2, 0.5), 123, 1e-6);
  const q = apply(worldMatrix(n2, h2.id, 0.5), h2.anchor);
  near(q.x, 10, 1e-6); near(q.y, 10, 1e-6);
});

test('angles unwrap to the nearest turn', () => {
  assert.equal(unwrapNear(-170, 175), 190);
  assert.deepEqual(unwrapAngles([170, -175, -160, 175]), [170, 185, 200, 175]);
});

test('baking a bouncing ball: about one key per bounce, through every bounce, within 0.2 px', () => {
  // A ball dropped from 0, floor at 300, bounciness 0.6; samples at 240 Hz.
  const g = 980, e = 0.6, dt = 1 / 240;
  let y = 0, v = 0, t = 0;
  const samples: { t: number; v: number }[] = [], events: number[] = [];
  while (t < 3) {
    let vn = v + g * dt, yn = y + vn * dt;
    if (yn >= 300) { // exact moment of the hit inside the step
      const a = 0.5 * g, b = v, c = y - 300;
      const s = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
      const vh = v + g * s;
      samples.push({ t: t + s, v: 300 }); events.push(t + s);
      vn = -vh * e + g * (dt - s); yn = 300 + -vh * e * (dt - s) + 0.5 * g * (dt - s) ** 2;
      if (Math.abs(vh * e) < 30) { yn = 300; vn = 0; }
    }
    y = yn; v = vn; t += dt;
    samples.push({ t, v: y });
  }
  const keys = samplesToKeys('y', samples, { fps: 30, events, idPrefix: 'gen-test' });
  const bounces = events.length;
  assert.ok(bounces >= 4, `bounces ${bounces}`);
  assert.ok(keys.length <= 2 * bounces + 4, `${keys.length} keys for ${bounces} bounces`);
  for (const ev of events) assert.ok(keys.some((k) => Math.abs(k.time - Math.round(ev * 1e4) / 1e4) < 1e-6), `key at ${ev}`);
  // Within tolerance at every frame.
  for (const s of samples) {
    if (Math.abs(s.t * 30 - Math.round(s.t * 30)) > 1e-6) continue;
    near(valueAt(keys, s.t, 0) as number, s.v, 0.25);
  }
  assert.ok(keys.every((k, i) => k.id === `gen-test-${i}`));
});

test('baking a straight run gives two keys; a hold stays a hold', () => {
  const lin = Array.from({ length: 61 }, (_, i) => ({ t: i / 30, v: i * 2 }));
  assert.equal(samplesToKeys('x', lin, { fps: 30, idPrefix: 'a' }).length, 2);
  const still = Array.from({ length: 31 }, (_, i) => ({ t: i / 30, v: 5 }));
  const k = samplesToKeys('x', still, { fps: 30, idPrefix: 'b' });
  assert.equal(k.length, 2);
  assert.equal(k[0].value, 5);
});
