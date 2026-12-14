import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './constraints';
import { blendWeight, followProblem, pinChain, spliceWindow } from './constraints';
import { addGenerator, fromInputView, makeEditable, setGeneratorOff, toInputView } from './generators';
import { bonesOf, rigPose } from './rig';
import { worldAngle, worldPivot } from './rigSpace';
import { parseProject } from './projectFile';
import { findNode } from './tree';
import { upsertKey } from './keyframes';
import { valueAt } from './interpolate';
import { makeShape } from './shapes';
import { emptyGroup } from './groups';
import type { Generator, Keyframe, Project, SceneNode, Vec } from './types';

const edit = (p: Project, fn: (d: Project) => void): Project => { const d = structuredClone(p); toInputView(d); fn(d); fromInputView(d); return d; };
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 600, height: 400, fps: 30, duration: 3, background: '#fff', nodes } as Project);
const frames = (p: Project, a: number, b: number) => { const out: number[] = []; for (let f = Math.ceil(a * p.fps - 1e-9); f / p.fps <= b + 1e-9; f++) out.push(f / p.fps); return out; };
const rotAt = (n: SceneNode, t: number, keys?: Keyframe[]) => valueAt(keys ?? n.tracks.rotation, t, n.base.rotation) as number;

function figure() {
  const p = parseProject(readFileSync('examples/09-rigged-figure.menagori.json', 'utf8'));
  const bones = bonesOf(p.nodes);
  const id = (name: string) => [...bones.values()].find((b) => b.node.name === name)!.id;
  return { p, id };
}

test('blend weight: fully on inside, eased either side, off beyond', () => {
  assert.equal(blendWeight(1.5, 1, 2, 0.2), 1);
  assert.equal(blendWeight(0.7, 1, 2, 0.2), 0);
  assert.equal(blendWeight(2.3, 1, 2, 0.2), 0);
  const mid = blendWeight(0.9, 1, 2, 0.2);
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
  assert.equal(blendWeight(0.99, 1, 2, 0), 0);
});

test('splicing keeps the own keys outside the window, split exactly at its edges', () => {
  const n = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, o, 'r');
  upsertKey(n, 'rotation', 0, 0, 'linear'); upsertKey(n, 'rotation', 3, 90, 'linear');
  const baked: Keyframe[] = [{ id: 'b0', time: 1, value: 30, easing: 'linear' }, { id: 'b1', time: 1.5, value: 99, easing: 'linear' }, { id: 'b2', time: 2, value: 60, easing: 'linear' }];
  const out = spliceWindow(n, 'rotation', baked, 1, 2);
  assert.deepEqual(out.map((k) => [k.time, k.value]), [[0, 0], [1, 30], [1.5, 99], [2, 60], [3, 90]]);
  // The window running to the end: nothing after.
  assert.deepEqual(spliceWindow(n, 'rotation', baked, 1, null).map((k) => k.time), [0, 1, 1.5, 2]);
});

test('pin: the foot stays on its spot while the figure moves, and the legs keep their own keys outside', () => {
  const { p: p0, id } = figure();
  const shin = id('left shin'), leg = id('left leg');
  // Move the whole figure sideways a little over the pin, so the leg must work to keep the foot down.
  const fig = findNode(p0.nodes, id('figure'))!;
  fig.tracks.x = [{ id: 'fx0', time: 0, value: fig.base.x, easing: 'linear' }, { id: 'fx1', time: 3, value: fig.base.x + 40, easing: 'linear' }];
  delete fig.tracks.y;
  const from = 1, to = 2;
  const g: Generator = { id: 'pin1', kind: 'pin', label: 'Foot stays on the spot', from, to, settings: { bone: shin, blend: 4 } };
  const p = edit(p0, (d) => addGenerator(d, g));
  assert.deepEqual(pinChain(p, g), [leg, shin]);
  const bones = bonesOf(p.nodes);
  const spot = rigPose(p, bones, from).get(shin)!.tip!;
  for (const t of frames(p, from, to)) {
    const tip = rigPose(p, bones, t).get(shin)!.tip!;
    assert.ok(dist(tip, spot) < 1, `foot at ${t}: ${dist(tip, spot).toFixed(2)} px off`);
  }
  // Outside the window (blend 4 frames) the legs move exactly as their own keys say.
  const input = findNode(p.nodes, leg)!.driven!.rotation!.input;
  for (const t of [0, 0.5, 2.3, 3]) assert.ok(Math.abs(rotAt(findNode(p.nodes, leg)!, t) - rotAt(findNode(p.nodes, leg)!, t, input)) < 0.01, `own keys at ${t}`);
  // A few keys, not one per frame.
  assert.ok(findNode(p.nodes, leg)!.tracks.rotation!.length < 40);
  // Off: the own keys come back exactly.
  const off = edit(p, (d) => setGeneratorOff(d, 'pin1', true));
  assert.deepEqual(findNode(off.nodes, leg)!.tracks.rotation, input);
});

test('look at: the head keeps facing a moving target the way it faced it at the start', () => {
  const head = makeShape('rect', { x: 90, y: 90 }, { x: 110, y: 110 }, o, 'head');
  head.anchor = { x: 100, y: 100 };
  const ball = emptyGroup('ball', { x: 300, y: 100 });
  ball.tracks.y = [{ id: 'y0', time: 0, value: 0, easing: 'linear' }, { id: 'y1', time: 3, value: 250, easing: 'linear' }];
  ball.tracks.x = [{ id: 'x0', time: 0, value: 0, easing: 'linear' }, { id: 'x1', time: 3, value: -350, easing: 'linear' }];
  const p = edit(proj([head, ball]), (d) => addGenerator(d, { id: 'la', kind: 'lookAt', label: 'Keeps facing', from: 0.5, to: 2.5, settings: { layer: head.id, target: ball.id } }));
  const h = findNode(p.nodes, head.id)!, b = findNode(p.nodes, ball.id)!;
  const facing = (t: number) => { const a = worldPivot(p.nodes, h, t), q = worldPivot(p.nodes, b, t); return worldAngle(p.nodes, h, t) - (Math.atan2(q.y - a.y, q.x - a.x) * 180) / Math.PI; };
  const f0 = facing(0.5);
  for (const t of frames(p, 0.5, 2.5)) assert.ok(Math.abs(((facing(t) - f0 + 540) % 360) - 180) < 0.5, `facing at ${t}`);
  // Before the blend it doesn't turn.
  assert.ok(Math.abs(rotAt(h, 0)) < 1e-9);
  // Strength ½: halfway.
  const half = edit(p, (d) => { d.generators![0].settings.strength = 0.5; });
  const turned = rotAt(findNode(p.nodes, head.id)!, 2), halfway = rotAt(findNode(half.nodes, head.id)!, 2);
  assert.ok(Math.abs(halfway - turned / 2) < 0.5, `${halfway} vs ${turned / 2}`);
});

test('look at a spot: a moving head keeps facing a fixed point, and moving the spot turns it', () => {
  const head = makeShape('rect', { x: 90, y: 90 }, { x: 110, y: 110 }, o, 'head');
  head.anchor = { x: 100, y: 100 };
  head.tracks.x = [{ id: 'x0', time: 0, value: 0, easing: 'linear' }, { id: 'x1', time: 3, value: 300, easing: 'linear' }];
  const spot = { x: 250, y: 300 };
  const p = edit(proj([head]), (d) => addGenerator(d, { id: 'la', kind: 'lookAt', label: 'Keeps facing a spot', from: 0, to: 3, settings: { layer: head.id, point: spot, blend: 0 } }));
  const h = findNode(p.nodes, head.id)!;
  const facing = (q: Project, t: number, at: Vec) => { const n = findNode(q.nodes, head.id)!, a = worldPivot(q.nodes, n, t); return worldAngle(q.nodes, n, t) - (Math.atan2(at.y - a.y, at.x - a.x) * 180) / Math.PI; };
  const f0 = facing(p, 0, spot);
  for (const t of frames(p, 0, 3)) assert.ok(Math.abs(((facing(p, t, spot) - f0 + 540) % 360) - 180) < 0.5, `facing at ${t}`);
  assert.ok(Math.abs(rotAt(h, 3)) > 30, 'it turns as it passes the spot');
  const moved = edit(p, (d) => { d.generators![0].settings.point = { x: 250, y: -300 }; });
  assert.ok(Math.abs(rotAt(findNode(moved.nodes, head.id)!, 3) - rotAt(h, 3)) > 10, 'a moved spot turns it differently');
});

test('hold: the ball moves with the hand from the start, and stays where it is let go', () => {
  const hand = emptyGroup('hand', { x: 100, y: 200 });
  hand.tracks.x = [{ id: 'hx0', time: 0, value: 0, easing: 'linear' }, { id: 'hx1', time: 2, value: 200, easing: 'linear' }, { id: 'hx2', time: 3, value: 200, easing: 'linear' }];
  hand.tracks.rotation = [{ id: 'hr0', time: 0, value: 0, easing: 'linear' }, { id: 'hr1', time: 2, value: 90, easing: 'linear' }];
  const ball = makeShape('ellipse', { x: 110, y: 180 }, { x: 130, y: 200 }, o, 'ball');
  ball.anchor = { x: 120, y: 190 };
  const p = edit(proj([hand, ball]), (d) => addGenerator(d, { id: 'h', kind: 'hold', label: 'Moves with', from: 0.5, to: 1.5, settings: { layer: ball.id, target: hand.id } }));
  const H = findNode(p.nodes, hand.id)!, B = findNode(p.nodes, ball.id)!;
  // Distance to the hand's pivot stays as it was at the start, and the ball turns with the hand.
  const d0 = dist(worldPivot(p.nodes, B, 0.5), worldPivot(p.nodes, H, 0.5));
  const a0 = worldAngle(p.nodes, B, 0.5) - worldAngle(p.nodes, H, 0.5);
  for (const t of frames(p, 0.5, 1.5)) {
    assert.ok(Math.abs(dist(worldPivot(p.nodes, B, t), worldPivot(p.nodes, H, t)) - d0) < 0.3, `held at ${t}`);
    assert.ok(Math.abs(worldAngle(p.nodes, B, t) - worldAngle(p.nodes, H, t) - a0) < 0.3, `turned at ${t}`);
  }
  // Before: where it was drawn. After: where it was let go.
  assert.ok(dist(worldPivot(p.nodes, B, 0.2), { x: 120, y: 190 }) < 1e-6);
  const letGo = worldPivot(p.nodes, B, 1.5);
  for (const t of [1.8, 2.5, 3]) assert.ok(dist(worldPivot(p.nodes, B, t), letGo) < 0.3, `stays at ${t}`);
  // Make editable: plain keys, same motion.
  const plain = edit(p, (d) => makeEditable(d, 'h'));
  assert.equal(plain.generators, undefined);
  assert.ok(dist(worldPivot(plain.nodes, findNode(plain.nodes, ball.id)!, 1.2), worldPivot(p.nodes, B, 1.2)) < 1e-6);
});

test('hold with Then throw keeps moving with the hand after the release (physics reads its speed there)', () => {
  const hand = emptyGroup('hand', { x: 100, y: 200 });
  hand.tracks.x = [{ id: 'hx0', time: 0, value: 0, easing: 'linear' }, { id: 'hx1', time: 3, value: 300, easing: 'linear' }];
  const ball = makeShape('ellipse', { x: 110, y: 180 }, { x: 130, y: 200 }, o, 'ball');
  const p = edit(proj([hand, ball]), (d) => addGenerator(d, { id: 'h', kind: 'hold', label: 'Moves with', from: 0, to: 1, settings: { layer: ball.id, target: hand.id, throw: true } }));
  const B = findNode(p.nodes, ball.id)!;
  assert.ok(worldPivot(p.nodes, B, 2).x - worldPivot(p.nodes, B, 1).x > 90);
});

test('follow checks: not itself, not inside, not each other', () => {
  const a = emptyGroup('a', { x: 0, y: 0 }), b = emptyGroup('b', { x: 10, y: 0 });
  const inner = emptyGroup('inner', { x: 0, y: 0 });
  a.children = [inner];
  const p = proj([a, b]);
  assert.ok(followProblem(p, a.id, a.id));
  assert.ok(followProblem(p, a.id, inner.id));
  assert.ok(followProblem(p, inner.id, a.id));
  assert.equal(followProblem(p, a.id, b.id), null);
  p.generators = [{ id: 'h', kind: 'hold', label: '', from: 0, to: 1, settings: { layer: b.id, target: a.id } }];
  assert.ok(followProblem(p, a.id, b.id));
});

test('hold then throw: physics takes the ball at the release with the hand\'s speed', async () => {
  await import('./physics/generator');
  const { defaultBody, DEFAULT_PHYSICS } = await import('./physics/settings');
  const hand = emptyGroup('hand', { x: 100, y: 200 });
  hand.tracks.x = [{ id: 'hx0', time: 0, value: 0, easing: 'linear' }, { id: 'hx1', time: 3, value: 600, easing: 'linear' }];
  const ball = makeShape('ellipse', { x: 110, y: 180 }, { x: 130, y: 200 }, o, 'ball');
  const p = edit(proj([hand, ball]), (d) => {
    addGenerator(d, { id: 'h', kind: 'hold', label: 'Moves with', from: 0, to: 1, settings: { layer: ball.id, target: hand.id, throw: true } });
    addGenerator(d, { id: 'ph', kind: 'physics', label: 'Physics', from: 1, to: 3, settings: { ...DEFAULT_PHYSICS, bodies: [{ ...defaultBody(ball.id, 1), fromMotion: true }], forces: [] } });
  });
  const B = findNode(p.nodes, ball.id)!;
  const x = (t: number) => worldPivot(p.nodes, B, t).x, y = (t: number) => worldPivot(p.nodes, B, t).y;
  // Held: 200 px/s with the hand. Thrown: keeps about that speed sideways, and falls.
  assert.ok(Math.abs(x(1) - x(0.5) - 100) < 1);
  const vx = (x(1.2) - x(1)) / 0.2;
  assert.ok(vx > 170 && vx < 210, `speed after the throw ${vx}`);
  assert.ok(y(1.4) > y(1) + 20, 'falls');
});

test('example 35: every pinned foot stays on its spot through its step', () => {
  const p = parseProject(readFileSync('examples/35-constraints.menagori.json', 'utf8'));
  const bones = bonesOf(p.nodes);
  const pins = (p.generators ?? []).filter((g) => g.kind === 'pin');
  assert.ok(pins.length >= 8);
  for (const g of pins) {
    const bone = g.settings.bone as string;
    const spot = rigPose(p, bones, g.from).get(bone)!.tip!;
    for (const t of frames(p, g.from, g.to)) assert.ok(dist(rigPose(p, bones, t).get(bone)!.tip!, spot) < 1, `${bone} at ${t}`);
  }
  // The ball is thrown: it goes higher than the hand after the release.
  const ball = p.nodes.find((n) => n.name === 'ball')!;
  const hold = p.generators!.find((g) => g.kind === 'hold')!;
  assert.ok(worldPivot(p.nodes, ball, hold.to + 0.4).y < worldPivot(p.nodes, ball, hold.to).y - 60);
});

test('a constraint running into the end or the start of the animation stays on there', () => {
  const n = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, o, 'r');
  upsertKey(n, 'rotation', 0, 0, 'linear'); upsertKey(n, 'rotation', 3, 90, 'linear');
  const baked: Keyframe[] = [{ id: 'b0', time: 0, value: 40, easing: 'linear' }, { id: 'b1', time: 3, value: 50, easing: 'linear' }];
  assert.deepEqual(spliceWindow(n, 'rotation', baked, 0, null, true).map((k) => [k.time, k.value]), [[0, 40], [3, 50]]);
  // Look at from 0.05 s (inside its easing) to the end: on at both ends.
  const head = makeShape('rect', { x: 90, y: 90 }, { x: 110, y: 110 }, o, 'head');
  head.anchor = { x: 100, y: 100 };
  const ball = emptyGroup('ball', { x: 300, y: 100 });
  ball.tracks.y = [{ id: 'y0', time: 0, value: 0, easing: 'linear' }, { id: 'y1', time: 3, value: 250, easing: 'linear' }];
  const p = edit(proj([head, ball]), (d) => addGenerator(d, { id: 'la', kind: 'lookAt', label: '', from: 0.05, to: 3, settings: { layer: head.id, target: ball.id, blend: 4 } }));
  const h = findNode(p.nodes, head.id)!;
  const b = worldPivot(p.nodes, findNode(p.nodes, ball.id)!, 3);
  const b0 = worldPivot(p.nodes, findNode(p.nodes, ball.id)!, 0.05);
  // It keeps the angle it had to the ball at the start (it faced 0°).
  const want = ((Math.atan2(b.y - 100, b.x - 100) - Math.atan2(b0.y - 100, b0.x - 100)) * 180) / Math.PI;
  assert.ok(Math.abs(rotAt(h, 3) - want) < 0.5, `${rotAt(h, 3)} vs ${want}`);
});
