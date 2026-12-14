import { test } from 'node:test';
import assert from 'node:assert/strict';
import './generator';
import { addGenerator, fromInputView, toInputView } from '../generators';
import { makeShape } from '../shapes';
import { upsertKey } from '../keyframes';
import { resolveProps } from '../interpolate';
import { findNode } from '../tree';
import { worldPivot } from '../rigSpace';
import { defaultBody, PHYSICS_KIND } from './settings';
import type { BodySettings } from './settings';
import type { Generator, Project, SceneNode } from '../types';
import { defaultBase } from '../types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const FLOOR = 400;
const proj = (nodes: SceneNode[], duration = 4): Project => ({ format: 'menagori', version: 1, name: 'p', width: 800, height: 450, fps: 30, duration, background: '#fff', nodes, guides: [{ id: 'floor', axis: 'y', pos: FLOOR, solid: true }] } as Project);
const edit = (p: Project, fn: (d: Project) => void): Project => { const d = structuredClone(p); toInputView(d); fn(d); fromInputView(d); return d; };
const ball = (cx: number, cy: number, r = 20, name = 'ball') => { const b = makeShape('ellipse', { x: cx - r, y: cy - r }, { x: cx + r, y: cy + r }, o, name); b.base.stroke = 'none'; return b; };
const box = (x: number, y: number, w: number, h: number, name = 'box') => { const b = makeShape('rect', { x, y }, { x: x + w, y: y + h }, o, name); b.base.stroke = 'none'; return b; };
function physics(p: Project, bodies: Partial<BodySettings & { id: string }>[], extra: Partial<Generator> = {}): Project {
  return edit(p, (d) => addGenerator(d, {
    id: 'phys', kind: PHYSICS_KIND, label: 'Physics', from: 0, to: d.duration,
    settings: { gravity: 980, gravityAngle: 90, bodies: bodies.map((b) => ({ ...defaultBody(b.id!, 0), squash: 0, ...b })) }, ...extra,
  }));
}
const at = (p: Project, id: string, t: number) => worldPivot(p.nodes, findNode(p.nodes, id)!, t);
/** Peaks (lowest y) of the pivot between the frames where it touches the floor. */
function bounces(p: Project, id: string, r: number) {
  const ys: number[] = [];
  for (let t = 0; t <= p.duration; t += 1 / 240) ys.push(at(p, id, t).y);
  const peaks: number[] = [];
  for (let i = 1; i < ys.length - 1; i++) if (ys[i] < ys[i - 1] && ys[i] <= ys[i + 1] && FLOOR - r - ys[i] > 2) peaks.push(FLOOR - r - ys[i]);
  return { peaks, ys };
}

test('a dropped ball bounces to about bounciness² of its height, then comes to rest on the floor', () => {
  const b = ball(200, 100);
  const p = physics(proj([b], 5), [{ id: b.id, bounciness: 0.6, friction: 0.4 }]);
  const { peaks } = bounces(p, b.id, 20);
  const h0 = FLOOR - 20 - 100;
  assert.ok(peaks.length >= 2, `peaks ${peaks}`);
  assert.ok(Math.abs(peaks[0] / h0 - 0.36) < 0.06, `first bounce ${peaks[0] / h0}`);
  assert.ok(Math.abs(peaks[1] / peaks[0] - 0.36) < 0.08, `second ${peaks[1] / peaks[0]}`);
  // At rest on the floor by the end, and it stays still.
  const e1 = at(p, b.id, 4.5), e2 = at(p, b.id, 5);
  assert.ok(Math.abs(e2.y - (FLOOR - 20)) < 1.5, `rests at ${e2.y}`);
  assert.ok(Math.hypot(e2.x - e1.x, e2.y - e1.y) < 0.5);
});

test('baked keys are few (about one per bounce per axis) and the same on every run', () => {
  const b = ball(200, 100);
  const p = physics(proj([b], 5), [{ id: b.id, bounciness: 0.6, force: 300, direction: 0 }]);
  const n = findNode(p.nodes, b.id)!;
  const { peaks } = bounces(p, b.id, 20);
  const ys = n.tracks.y!.length;
  assert.ok(ys <= 4 * (peaks.length + 1) + 4, `${ys} y keys for ${peaks.length} bounces`);
  assert.ok(n.tracks.x!.length <= 4 * (peaks.length + 1) + 4, `${n.tracks.x!.length} x keys`);
  const again = physics(proj([ball(200, 100)].map((x) => ({ ...x, id: b.id })), 5), [{ id: b.id, bounciness: 0.6, force: 300, direction: 0 }]);
  assert.equal(JSON.stringify(findNode(again.nodes, b.id)!.tracks), JSON.stringify(n.tracks));
});

test('a box dropped on its corner topples and lands flat', () => {
  const b = box(300, 150, 60, 60);
  b.base.rotation = 30;
  const p = physics(proj([b], 4), [{ id: b.id, bounciness: 0.1, friction: 0.6 }]);
  const r = resolveProps(findNode(p.nodes, b.id)!, 4).rotation;
  const off = ((r % 90) + 90) % 90;
  assert.ok(Math.min(off, 90 - off) < 2, `rotation ${r}`);
  assert.ok(Math.abs(r - 30) > 10, 'it turned');
  assert.ok(Math.abs(at(p, b.id, 4).y - (FLOOR - 30)) < 2, `lies on the floor: ${at(p, b.id, 4).y}`);
});

test('a stack of five boxes stays standing', () => {
  const boxes = [0, 1, 2, 3, 4].map((i) => box(380, FLOOR - 50 * (i + 1), 60, 50, `b${i}`));
  const p = physics(proj(boxes, 3), boxes.map((b) => ({ id: b.id, bounciness: 0, friction: 0.6 })));
  for (const b of boxes) {
    const a = at(p, b.id, 0), z = at(p, b.id, 3);
    assert.ok(Math.hypot(z.x - a.x, z.y - a.y) < 2, `${b.name} moved ${z.x - a.x}, ${z.y - a.y}`);
    assert.ok(Math.abs(resolveProps(findNode(p.nodes, b.id)!, 3).rotation) < 1);
  }
});

test('"when hit": a box waits until the ball hits it; only physical layers collide', () => {
  const b = ball(100, FLOOR - 20);
  const target = box(400, FLOOR - 60, 40, 60, 'target');
  const ghost = box(250, FLOOR - 200, 20, 200, 'not physical');
  const p = physics(proj([b, target, ghost], 3), [
    { id: b.id, force: 600, direction: 0, friction: 0.2 },
    { id: target.id, start: 'hit', friction: 0.4 },
  ]);
  // The non-physical wall in the way changes nothing: the ball rolls on through it.
  assert.ok(at(p, b.id, 0.6).x > 300);
  const t = findNode(p.nodes, target.id)!;
  // Before the hit the box is where it was; afterwards it has moved right.
  const hit = t.tracks.x?.find((k) => k.id.startsWith('gen-'))?.time ?? Infinity;
  assert.ok(hit > 0.3 && hit < 1, `hit at ${hit}`);
  assert.equal(at(p, target.id, hit - 0.05).x, at(p, target.id, 0).x);
  assert.ok(at(p, target.id, 3).x > at(p, target.id, 0).x + 5);
  assert.equal(findNode(p.nodes, ghost.id)!.driven, undefined);
});

test('"hits other layers" off: it passes through other physical layers but still lands on floors', () => {
  const a = ball(200, FLOOR - 20, 20, 'a');
  const c = ball(200, 200, 20, 'c');
  const p = physics(proj([a, c], 2), [{ id: a.id }, { id: c.id, hitsOthers: false, bounciness: 0 }]);
  assert.ok(Math.abs(at(p, c.id, 2).y - (FLOOR - 20)) < 1.5, `fell through to the floor: ${at(p, c.id, 2).y}`);
});

test('start from its motion: a hand-made throw hands over without a jump', () => {
  const b = ball(100, 300);
  upsertKey(b, 'x', 0, 0, 'linear'); upsertKey(b, 'x', 0.5, 150, 'linear');
  upsertKey(b, 'y', 0, 0, 'linear'); upsertKey(b, 'y', 0.5, -150, 'linear');
  const p = physics(proj([b], 2), [{ id: b.id, at: 0.25 }]);
  const n = findNode(p.nodes, b.id)!;
  // Before the start, the own animation exactly; across the start, the same speed (300 px/s right, 300 up).
  assert.ok(Math.abs(resolveProps(n, 0.125).x - 37.5) < 0.01);
  const v = (t: number) => { const a = resolveProps(n, t - 0.01), c = resolveProps(n, t + 0.01); return { x: (c.x - a.x) / 0.02, y: (c.y - a.y) / 0.02 }; };
  const before = v(0.2), after = v(0.3);
  assert.ok(Math.abs(before.x - 300) < 5 && Math.abs(after.x - 300) < 20, `x speed ${before.x} → ${after.x}`);
  assert.ok(Math.abs(after.y - before.y) < 120, `y speed ${before.y} → ${after.y} (gravity adds ~100)`);
  // The user's keys are still there underneath.
  assert.deepEqual(n.driven!.x!.input.map((k) => k.value), [0, 150]);
});

test('squash: it flattens on landing, keeps touching the floor, and springs back', () => {
  const b = ball(200, 100, 30);
  const p = physics(proj([b], 3), [{ id: b.id, bounciness: 0.4, squash: 0.5 }]);
  const n = findNode(p.nodes, b.id)!;
  let low = 0, tl = 0;
  for (let t = 0; t < 3; t += 1 / 240) { const s = resolveProps(n, t).stretch ?? 0; if (s < low) { low = s; tl = t; } }
  assert.ok(low < -0.2, `squash ${low}`);
  const q = resolveProps(n, tl);
  assert.ok(Math.abs(((q.stretchAngle! % 180) + 180) % 180 - 90) < 5, `squashed up-down: ${q.stretchAngle}`);
  // The bottom of the squashed ball is on the floor: pivot + r·(1 + s) ≈ floor.
  const bottom = at(p, b.id, tl).y + 30 * (1 + q.stretch!);
  assert.ok(Math.abs(bottom - FLOOR) < 3, `bottom at ${bottom}`);
  assert.ok(Math.abs(resolveProps(n, tl + 0.3).stretch ?? 0) < 0.05, 'springs back');
});

test('a body inside a moving group lands in the right place', () => {
  const b = ball(0, 0);
  const g: SceneNode = { id: 'grp', name: 'g', type: 'group', base: defaultBase({ x: 300, y: 100, rotation: 20, scale: 1.5 }), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [b] };
  upsertKey(g, 'x', 0, 300, 'linear'); upsertKey(g, 'x', 2, 500, 'linear');
  // Without its motion, it falls straight down on the artboard (the group sliding right doesn't drag it along), and lands.
  const p = physics(proj([g], 2), [{ id: b.id, bounciness: 0, fromMotion: false }]);
  const a0 = at(p, b.id, 0), a1 = at(p, b.id, 2);
  assert.ok(Math.abs(a1.x - a0.x) < 1, `x ${a0.x} → ${a1.x}`);
  assert.ok(Math.abs(a1.y - (FLOOR - 30)) < 1.5, `y ${a1.y}`);
  // With its motion (the default), it keeps the group's speed, like a ball dropped from a moving truck.
  const q = physics(proj([structuredClone(g)], 2), [{ id: b.id, bounciness: 0, friction: 0 }]);
  const vx = (at(q, b.id, 0.3).x - at(q, b.id, 0.1).x) / 0.2;
  assert.ok(Math.abs(vx - 100) < 3, `keeps 100 px/s: ${vx}`);
});

test('"never": an obstacle keeps its own keys and pushes physical layers (a ramp, a paddle)', () => {
  // A tilted plank: a ball dropped on it rolls off to the right.
  const ramp = box(150, 250, 300, 16, 'ramp');
  ramp.base.rotation = 20;
  const b = ball(220, 120);
  const p = physics(proj([ramp, b], 3), [{ id: ramp.id, start: 'never' }, { id: b.id, bounciness: 0.2 }]);
  assert.equal(findNode(p.nodes, ramp.id)!.driven, undefined, 'nothing is written on the obstacle');
  assert.ok(at(p, b.id, 3).x > 420, `rolled off to the right: ${at(p, b.id, 3).x}`);
  // A paddle sliding right (its own keys) pushes a waiting ball along.
  const paddle = box(100, FLOOR - 60, 20, 60, 'paddle');
  upsertKey(paddle, 'x', 0, 0, 'linear'); upsertKey(paddle, 'x', 1, 300, 'linear');
  const c = ball(200, FLOOR - 20);
  const q = physics(proj([paddle, c], 2), [{ id: paddle.id, start: 'never' }, { id: c.id, start: 'hit', friction: 0.1 }]);
  assert.deepEqual(findNode(q.nodes, paddle.id)!.tracks.x!.map((k) => k.value), [0, 300]);
  assert.ok(at(q, c.id, 2).x > 420, `pushed: ${at(q, c.id, 2).x}`);
});

test('presets: a material or world sets its settings, and is recognised until one is changed', async () => {
  const { MATERIALS, WORLDS, materialOf, worldOf } = await import('./presets');
  const ids = new Set(MATERIALS.map((m) => m.id));
  assert.equal(ids.size, MATERIALS.length, 'unique ids');
  for (const m of MATERIALS) {
    const b = { ...defaultBody('x', 0), ...m.set };
    assert.equal(materialOf(b)?.id, m.id, `${m.label} is recognised`);
    assert.equal(materialOf({ ...b, friction: b.friction + 0.01 }), null, 'changed: Custom');
  }
  for (const w of WORLDS) assert.equal(worldOf(w.set)?.id, w.id);
  assert.equal(worldOf({ gravity: 0, gravityAngle: 45 })?.id, 'space', 'no gravity: any direction is Space');
  assert.equal(worldOf({ gravity: 980, gravityAngle: 450 })?.id, 'earth', 'a full turn more is the same');
  // A new physical layer starts as Plain, in an Earth world.
  assert.equal(materialOf(defaultBody('x', 0))?.id, 'plain');
  assert.equal(worldOf({ gravity: 980, gravityAngle: 90 })?.id, 'earth');
  // A bowling ball knocks a light box further than a rubber ball does.
  const run = (mat: string) => {
    const m = MATERIALS.find((x) => x.id === mat)!;
    const b = ball(100, FLOOR - 20), t = box(300, FLOOR - 40, 40, 40, 'target');
    const p = physics(proj([b, t], 2), [{ id: b.id, force: 500, direction: 0, ...m.set }, { id: t.id, start: 'hit', ...MATERIALS.find((x) => x.id === 'wood')!.set }]);
    return at(p, t.id, 2).x - at(p, t.id, 0).x;
  };
  assert.ok(run('bowling') > run('tennis') + 20, `bowling ${run('bowling')} vs tennis ${run('tennis')}`);
});

test('a big world runs elsewhere: the last result shows until the answer comes, then it is written; small ones run at once', async () => {
  const { PHYSICS_INLINE_MS, clearPhysicsResults, physicsCost, putPhysicsResult, runPhysicsNow, setPhysicsRequester } = await import('./generator');
  const { seedGenerators } = await import('../generators');
  clearPhysicsResults();
  const asked: { genId: string; key: string; project: Project; g: Generator }[] = [];
  setPhysicsRequester((r) => asked.push(r));
  try {
    // One ball: small, at once.
    const b0 = ball(200, 100);
    const small = physics(proj([b0]), [{ id: b0.id }]);
    assert.equal(asked.length, 0);
    assert.ok(at(small, small.nodes[0].id, 2).y > 300, 'fell at once');
    // Sixty balls over 4 s: estimated over the limit, so asked for.
    const balls = Array.from({ length: 60 }, (_, i) => ball(40 + (i % 15) * 48, 40 + Math.floor(i / 15) * 48, 18, `b${i}`));
    const big = physics(proj(balls), balls.map((b) => ({ id: b.id })));
    assert.ok(physicsCost(big, big.generators![0]) > PHYSICS_INLINE_MS);
    assert.equal(asked.length, 1);
    const id = balls[0].id;
    assert.ok(Math.abs(at(big, id, 2).y - at(big, id, 0).y) < 1e-6, 'no result yet: where it was');
    const req = asked.shift()!;
    putPhysicsResult(req.genId, req.key, runPhysicsNow(req.project, req.g));
    let p = edit(big, () => {});
    const y0 = at(big, id, 0).y;
    assert.ok(at(p, id, 2).y > y0 + 150, 'the answer is written');
    assert.equal(asked.length, 0);
    // A change: the last result shows meanwhile (not the bare keys).
    p = edit(p, (d) => { d.guides = [{ id: 'floor', axis: 'y', pos: FLOOR - 50, solid: true }]; });
    assert.equal(asked.length, 1);
    assert.ok(at(p, id, 3).y > y0 + 150, 'the old result meanwhile');
    // Opened again: its keys are its result, so nothing runs.
    clearPhysicsResults();
    asked.length = 0;
    const saved = structuredClone(big);
    putPhysicsResult(req.genId, req.key, runPhysicsNow(req.project, req.g));
    const written = edit(saved, () => {});
    clearPhysicsResults();
    seedGenerators(written);
    edit(written, () => {});
    assert.equal(asked.length, 0, 'seeded: no run');
  } finally { setPhysicsRequester(null); clearPhysicsResults(); }
});
