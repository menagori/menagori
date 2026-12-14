import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findLimbs, walkCycle } from './motionScripts/walk';
import { runMotionScript } from './motionScripts/run';
import { motionValues } from './motionScripts/index';
import { valueAt } from './interpolate';
import { lookupNode } from './tree';
import type { Project, SceneNode } from './types';

const load = (): Project => JSON.parse(readFileSync(new URL('../../examples/09-rigged-figure.menagori.json', import.meta.url), 'utf8'));
const idOf = (p: Project, name: string) => { let id = ''; const visit = (ns: SceneNode[]) => { for (const n of ns) { if (n.name === name) id = n.id; if (n.children) visit(n.children); } }; visit(p.nodes); return id; };
/** The figure with its own animation taken off, so only the walk moves it. */
function still(): Project {
  const p = load();
  const strip = (ns: SceneNode[]) => { for (const n of ns) { n.tracks = {}; delete n.effects; if (n.children) strip(n.children); } };
  strip(p.nodes);
  return p;
}
const rotAt = (p: Project, name: string, t: number) => { const n = lookupNode(p.nodes, idOf(p, name))!; return valueAt(n.tracks.rotation ?? [], t, n.base.rotation) as number; };

test('walk cycle finds the legs (lowest) and arms of a rig, back to front by place', () => {
  const p = still();
  const limbs = findLimbs(lookupNode(p.nodes, idOf(p, 'figure'))!, 0);
  const names = (chains: string[][]) => chains.map((c) => c.map((id) => lookupNode(p.nodes, id)!.name));
  assert.deepEqual(names(limbs.legs), [['left leg', 'left shin'], ['right leg', 'right shin']]);
  assert.deepEqual(names(limbs.arms), [['left arm', 'left forearm'], ['right arm', 'right forearm']]);
});

test('walk cycle: legs swing in turn, knees bend on the way forward, it loops over the whole animation', () => {
  const p = still();
  const fig = idOf(p, 'figure');
  const D = p.duration;
  const r = runMotionScript(p, walkCycle, [fig], { start: 0, end: D }, motionValues(walkCycle, { speed: 2, swing: 25 }));
  const q = r.project;
  assert.ok(r.changed.length >= 1, r.result.note);
  const cycles = Math.max(1, Math.round((D * 2) / 2)), cycle = D / cycles;
  // A quarter cycle in: the left leg at its front extreme (−25° facing right), the right at the back.
  assert.ok(Math.abs(rotAt(q, 'left leg', cycle / 4) + 25) < 0.6, `${rotAt(q, 'left leg', cycle / 4)}`);
  assert.ok(Math.abs(rotAt(q, 'right leg', cycle / 4) - 25) < 0.6);
  // Knee bent (back: positive) at passing for the leg swinging forward; straight in its stance.
  assert.ok(rotAt(q, 'left shin', 0) > 30 && Math.abs(rotAt(q, 'right shin', 0)) < 0.5);
  // Arms against the legs on their side.
  assert.ok(Math.sign(rotAt(q, 'left arm', cycle / 4)) === -Math.sign(rotAt(q, 'left leg', cycle / 4)));
  // Seamless: the same at the start and the end.
  for (const n of ['left leg', 'right shin', 'left arm', 'right forearm']) assert.ok(Math.abs(rotAt(q, n, 0) - rotAt(q, n, D)) < 0.5, n);
  // Few keys, not one a frame.
  assert.ok(lookupNode(q.nodes, idOf(q, 'left leg'))!.tracks.rotation!.length < D * p.fps / 2);
  // Bobs: lowest (largest y) as a foot lands, a quarter cycle in.
  const y = (t: number) => valueAt(lookupNode(q.nodes, fig)!.tracks.y ?? [], t, 0) as number;
  assert.ok(y(cycle / 4) > y(0) + 3);
});

test('walk cycle over part of the animation eases in and out, and Moves along walks forward', () => {
  const p = still();
  const fig = idOf(p, 'figure');
  const r = runMotionScript(p, walkCycle, [fig], { start: 0.5, end: 2.5 }, motionValues(walkCycle, { along: true, faces: 'left' }));
  const q = r.project;
  for (const n of ['left leg', 'right shin', 'left arm']) {
    assert.ok(Math.abs(rotAt(q, n, 0.5)) < 1e-6 && Math.abs(rotAt(q, n, 0.2)) < 1e-6, `${n} still before`);
    assert.ok(Math.abs(rotAt(q, n, 2.5)) < 1e-6, `${n} back at the end`);
  }
  const x = (t: number) => valueAt(lookupNode(q.nodes, fig)!.tracks.x ?? [], t, 0) as number;
  assert.ok(x(2.5) < x(0.5) - 50, `walks left: ${x(0.5)} → ${x(2.5)}`);
});

test('walk cycle on something that is not a figure says so and changes nothing', () => {
  const p = still();
  const r = runMotionScript(p, walkCycle, [idOf(p, 'shadow')], { start: 0, end: 1 }, motionValues(walkCycle, {}));
  assert.equal(r.changed.length, 0);
  assert.match(r.result.note ?? '', /Make rig/);
});
