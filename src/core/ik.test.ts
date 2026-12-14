import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bendOf, forward, solveIK } from './ik';
import type { IKChain } from './ik';
import { bonesOf, chainFor, isHub, rigPose, rigsOf } from './rig';
import { parseProject } from './projectFile';
import { findNode } from './tree';
import type { Vec } from './types';

const near = (a: Vec, b: Vec, eps: number, msg = '') => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < eps, `${msg} ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
/** A chain of bones of these lengths from (0, 0), each turned by its rotation relative to the one before. */
function chain(lengths: number[], rotations: number[]): IKChain {
  const joints: Vec[] = [{ x: 0, y: 0 }];
  let a = 0;
  lengths.forEach((l, i) => { a += rotations[i]; const p = joints[i]; joints.push({ x: p.x + l * Math.cos((a * Math.PI) / 180), y: p.y + l * Math.sin((a * Math.PI) / 180) }); });
  return { joints, rotations };
}

test('two bones reach the target exactly and keep the side the elbow bends to', () => {
  for (const bend of [20, -20]) {
    const c = chain([100, 80], [10, bend]);
    const before = bendOf(c.joints);
    for (const target of [{ x: 120, y: 60 }, { x: 40, y: -90 }, { x: -60, y: 100 }]) {
      const rs = solveIK(c, target);
      const j = forward(c, rs);
      near(j[2], target, 0.1, 'reaches');
      assert.equal(bendOf(j), before, 'same bend side');
    }
  }
});

test('flip bend: the same reach with the elbow the other way', () => {
  const c = chain([100, 80], [10, 30]);
  const target = forward(c, c.rotations)[2];
  const rs = solveIK(c, target, { bend: -bendOf(c.joints) as 1 | -1 });
  const j = forward(c, rs);
  near(j[2], target, 0.1);
  assert.equal(bendOf(j), -bendOf(c.joints));
});

test('out of reach: the chain straightens and points at the target', () => {
  const c = chain([100, 80], [10, 40]);
  const j = forward(c, solveIK(c, { x: 0, y: 500 }));
  near(j[2], { x: 0, y: 180 }, 0.5);
});

test('longer chains (FABRIK) reach, and turns stay near their old values (no full spins)', () => {
  const c = chain([60, 50, 40, 30], [0, 15, 15, 15]);
  const target = { x: 90, y: 110 };
  const rs = solveIK(c, target);
  near(forward(c, rs)[4], target, 0.1);
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(rs[i] - c.rotations[i]) <= 180);
});

test('angle limits are never broken; the end gets as close as they allow', () => {
  // An elbow that bends only one way (0 … 150): asked to bend the other way, it stays straight.
  const c: IKChain = { ...chain([100, 100], [0, 30]), limits: [undefined, { min: 0, max: 150 }] };
  for (const target of [{ x: 150, y: -60 }, { x: 120, y: 80 }, { x: 0, y: 150 }, { x: 60, y: -10 }]) {
    const rs = solveIK(c, target);
    assert.ok(rs[1] >= -1e-9 && rs[1] <= 150 + 1e-9, `elbow ${rs[1]}`);
  }
  // Reachable within the limits: reached.
  const t = { x: 120, y: 80 };
  near(forward(c, solveIK(c, t))[2], t, 0.5);
  // Four bones each limited to ±20: never more.
  const d: IKChain = { ...chain([50, 50, 50, 50], [0, 0, 0, 0]), limits: [{ min: -20, max: 20 }, { min: -20, max: 20 }, { min: -20, max: 20 }, { min: -20, max: 20 }] };
  const rs = solveIK(d, { x: 0, y: 150 });
  for (const r of rs) assert.ok(Math.abs(r) <= 20 + 1e-9, `${r}`);
});

test('stiffness: a stiff joint turns less than a loose one for the same pull', () => {
  const base = chain([80, 80, 80], [0, 0, 0]);
  const loose = solveIK({ ...base, stiffness: [0, 0, 0.01] }, { x: 150, y: 120 });
  const stiff = solveIK({ ...base, stiffness: [0.9, 0, 0] }, { x: 150, y: 120 });
  assert.ok(Math.abs(stiff[0]) < Math.abs(loose[0]), `root ${stiff[0]} vs ${loose[0]}`);
});

test('rigs: nested groups are bones; hubs stop chains; tips are child pivots or drawing ends', () => {
  const p = parseProject(readFileSync('examples/09-rigged-figure.menagori.json', 'utf8'));
  const rigs = rigsOf(p.nodes);
  assert.deepEqual(rigs.map((r) => r.name), ['figure']);
  const bones = bonesOf(p.nodes);
  const id = (name: string) => [...bones.values()].find((b) => b.node.name === name)!.id;
  assert.ok(isHub(bones.get(id('figure'))!));
  assert.deepEqual(chainFor(bones, id('left forearm')).map((x) => bones.get(x)!.node.name), ['left arm', 'left forearm']);
  assert.deepEqual(chainFor(bones, id('head')).map((x) => bones.get(x)!.node.name), ['head']);
  const pose = rigPose(p, bones, 0);
  // The arm ends where the forearm turns; the forearm (no child bones) ends at its drawing's far end.
  near(pose.get(id('left arm'))!.tip!, pose.get(id('left forearm'))!.pivot, 1e-6);
  const f = pose.get(id('left forearm'))!;
  assert.ok(f.tip && Math.hypot(f.tip.x - f.pivot.x, f.tip.y - f.pivot.y) > 30);
  assert.equal(pose.get(id('figure'))!.tip, null, 'a hub has no tip');
});

test('posing a real rig: the solved rotations put the hand on the target', () => {
  const p = parseProject(readFileSync('examples/09-rigged-figure.menagori.json', 'utf8'));
  const bones = bonesOf(p.nodes);
  const t = 0.4;
  const ids = chainFor(bones, [...bones.values()].find((b) => b.node.name === 'right forearm')!.id);
  const pose = rigPose(p, bones, t);
  const c: IKChain = { joints: [...ids.map((i) => pose.get(i)!.pivot), pose.get(ids[ids.length - 1])!.tip!], rotations: ids.map((i) => pose.get(i)!.rotation) };
  const target = { x: c.joints[0].x + 60, y: c.joints[0].y - 70 };
  const rs = solveIK(c, target);
  // Write them as plain values (no keys), as the Pose tool does on an unanimated rig.
  for (const [i, idn] of ids.entries()) { const n = findNode(p.nodes, idn)!; delete n.tracks.rotation; n.base.rotation = rs[i]; }
  // The hand's far end lands on the target. (The tip is the farthest drawn point from the pivot,
  // which moves with the forearm, so the same point is compared.)
  const after = rigPose(p, bones, t);
  near(after.get(ids[ids.length - 1])!.tip!, target, 1, 'hand on target');
});
