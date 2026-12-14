import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stretchToReach } from './reach';
import { solveIK } from './ik';
import { bonesOf, chainFor, rigPose } from './rig';
import { setPropValue } from './keyframes';
import { findNode } from './tree';
import type { Project, SceneNode, Vec } from './types';

const load = (): Project => JSON.parse(readFileSync(new URL('../../examples/09-rigged-figure.menagori.json', import.meta.url), 'utf8'));
const byName = (p: Project, name: string) => { let out: SceneNode | null = null; const v = (ns: SceneNode[]) => { for (const n of ns) { if (n.name === name) out = n; if (n.children) v(n.children); } }; v(p.nodes); return out! as SceneNode; };
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** A Pose tool pull (pullBone without the store): lengths first, then IK, written at t. */
function pull(p: Project, endName: string, target: Vec, t = 0): Project {
  const q = structuredClone(p);
  const bones = bonesOf(q.nodes), end = byName(q, endName).id;
  const ids = chainFor(bones, end), pose = rigPose(q, bones, t);
  const chain = { joints: [...ids.map((i) => pose.get(i)!.pivot), pose.get(ids[ids.length - 1])!.tip!], rotations: ids.map((i) => pose.get(i)!.rotation), limits: ids.map((i) => bones.get(i)!.node.joint) };
  const r = stretchToReach(q, t, ids, chain.joints, target);
  const rs = solveIK(r ? { ...chain, joints: r.joints } : chain, target);
  ids.forEach((id, i) => setPropValue(findNode(q.nodes, id)!, 'rotation', t, rs[i]));
  for (const v of r?.values ?? []) setPropValue(findNode(q.nodes, v.id)!, v.prop, t, v.value);
  return q;
}
const tipOf = (p: Project, name: string) => { const b = bonesOf(p.nodes); return rigPose(p, b, 0).get(byName(p, name).id)!.tip!; };

function still(): Project {
  const p = load();
  const strip = (ns: SceneNode[]) => { for (const n of ns) { n.tracks = {}; delete n.effects; if (n.children) strip(n.children); } };
  strip(p.nodes);
  return p;
}

test('stretch to reach: an arm pulled past its reach grows to get there, and shrinks back when pulled in', () => {
  const p = still();
  byName(p, 'left arm').joint = { reach: 0.3 };
  byName(p, 'left forearm').joint = { reach: 0.3 };
  const shoulder = rigPose(p, bonesOf(p.nodes), 0).get(byName(p, 'left arm').id)!.pivot;
  const tip0 = tipOf(p, 'left forearm');
  const reach = dist(shoulder, tip0);
  // 20 % further than the arm reaches, straight out to the left.
  const far = { x: shoulder.x - reach * 1.2, y: shoulder.y };
  let q = pull(p, 'left forearm', far);
  for (let i = 0; i < 3; i++) q = pull(q, 'left forearm', far); // dragging on: it stays there
  assert.ok(dist(tipOf(q, 'left forearm'), far) < 1.5, `reaches: ${dist(tipOf(q, 'left forearm'), far)}`);
  // The bones grew by their drawings' Stretch; the forearm slid out; nothing else stretched.
  assert.ok((byName(q, 'left upper arm').base.stretch ?? 0) > 0.1);
  assert.equal(byName(q, 'left arm').base.stretch ?? 0, 0, 'the bone group itself never stretches');
  // Too far even for 30 %: as far as it goes, pointing there.
  const tooFar = { x: shoulder.x - reach * 2, y: shoulder.y };
  const r = pull(q, 'left forearm', tooFar);
  assert.ok(Math.abs(dist(shoulder, tipOf(r, 'left forearm')) - reach * 1.3) < 2, `${dist(shoulder, tipOf(r, 'left forearm'))} vs ${reach * 1.3}`);
  // Pulled back within reach: its own length again, exactly where it was.
  const back = pull(r, 'left forearm', tip0);
  assert.ok(Math.abs(byName(back, 'left upper arm').base.stretch ?? 0) < 1e-6);
  assert.ok(Math.abs(byName(back, 'left forearm').base.x - byName(p, 'left forearm').base.x) < 1e-3 && Math.abs(byName(back, 'left forearm').base.y - byName(p, 'left forearm').base.y) < 1e-3);
  assert.ok(dist(tipOf(back, 'left forearm'), tip0) < 0.5);
});

test('without Stretch to reach nothing changes but the turn', () => {
  const p = still();
  const bones = bonesOf(p.nodes), ids = chainFor(bones, byName(p, 'left forearm').id), pose = rigPose(p, bones, 0);
  assert.equal(stretchToReach(p, 0, ids, [...ids.map((i) => pose.get(i)!.pivot), pose.get(ids[1])!.tip!], { x: 0, y: 0 }), null);
});
