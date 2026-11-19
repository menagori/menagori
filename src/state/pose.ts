// Posing rigs (the Pose tool) and joint settings. Every change writes ordinary Rotation (and
// position) values at the playhead: keyed when the property is animated, or always with
// "Key every joint" on.

import { edit, getState } from './store';
import { setPropValue, upsertKey } from '../core/keyframes';
import { findNode } from '../core/tree';
import { bendOf, solveIK } from '../core/ik';
import type { IKChain } from '../core/ik';
import { bonesOf, chainFor, rigPose } from '../core/rig';
import { positionAt } from '../core/interpolate';
import type { JointSettings, Vec } from '../core/types';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Writes Rotation values for bones at the playhead. */
export function setBoneRotations(ids: string[], rotations: number[], history = true): void {
  const t = getState().time, all = !!getState().toolOptions.poseKeyAll;
  edit((p) => {
    ids.forEach((id, i) => {
      const n = findNode(p.nodes, id);
      if (!n) return;
      if (all) upsertKey(n, 'rotation', t, r3(rotations[i])); else setPropValue(n, 'rotation', t, r3(rotations[i]));
    });
  }, { history });
}

/** The chain IK turns for the end of `boneId`, as it is now. */
export function chainNow(boneId: string): { ids: string[]; chain: IKChain } | null {
  const s = getState();
  const bones = bonesOf(s.project.nodes);
  if (!bones.has(boneId)) return null;
  const ids = chainFor(bones, boneId);
  const pose = rigPose(s.project, bones, s.time);
  const tip = pose.get(ids[ids.length - 1])?.tip;
  if (!tip || ids.some((i) => !pose.has(i))) return null;
  return {
    ids,
    chain: {
      joints: [...ids.map((i) => pose.get(i)!.pivot), tip],
      rotations: ids.map((i) => pose.get(i)!.rotation),
      limits: ids.map((i) => bones.get(i)!.node.joint),
      stiffness: ids.map((i) => bones.get(i)!.node.joint?.stiffness),
    },
  };
}

/** Pulls the end of `boneId` towards `target` (artboard): the chain turns to reach it. */
export function pullBone(boneId: string, target: Vec, history = true): void {
  const c = chainNow(boneId);
  if (!c) return;
  setBoneRotations(c.ids, solveIK(c.chain, target), history);
}

/** Turns one bone so it points at `target` (no IK; Shift in the Pose tool). */
export function aimBone(boneId: string, target: Vec, snap = false, history = true): void {
  const s = getState();
  const bones = bonesOf(s.project.nodes);
  const pose = rigPose(s.project, bones, s.time).get(boneId);
  if (!pose?.tip) return;
  const now = Math.atan2(pose.tip.y - pose.pivot.y, pose.tip.x - pose.pivot.x), want = Math.atan2(target.y - pose.pivot.y, target.x - pose.pivot.x);
  let r = pose.rotation + ((((want - now) * 180) / Math.PI + 540) % 360) - 180;
  if (snap) r = Math.round(r / 15) * 15;
  setBoneRotations([boneId], [r], history);
}

/**
 * Flip bend: the bone's limb bends its middle joint the other way, its end staying where it is.
 * 'limit' when a joint's limits don't allow the other way (an elbow or knee bends one way only).
 */
export function flipBend(boneId: string): 'done' | 'straight' | 'limit' | 'none' {
  const c = chainNow(boneId);
  if (!c || c.ids.length < 2) return 'none';
  const limits = c.chain.limits?.slice(-2);
  const two: IKChain = { joints: c.chain.joints.slice(-3), rotations: c.chain.rotations.slice(-2) };
  const end = c.chain.joints[c.chain.joints.length - 1];
  const b = bendOf(two.joints);
  if (!b) return 'straight';
  const rs = solveIK(two, end, { bend: (-b) as 1 | -1 });
  if (rs.some((r, i) => (limits?.[i]?.min !== undefined && r < limits[i]!.min! - 1e-6) || (limits?.[i]?.max !== undefined && r > limits[i]!.max! + 1e-6))) return 'limit';
  setBoneRotations(c.ids.slice(-2), rs);
  return 'done';
}

/** Moves a whole rig (its outermost group) by (dx, dy) on the artboard, from where it was at the gesture's start. */
export function moveRig(rootId: string, from: Vec, dx: number, dy: number, history = true): void {
  const t = getState().time;
  edit((p) => {
    const n = findNode(p.nodes, rootId);
    if (!n) return;
    const x = r3(from.x + dx), y = r3(from.y + dy);
    if (n.tracks.x?.length || n.tracks.y?.length || getState().toolOptions.poseKeyAll) { upsertKey(n, 'x', t, x); upsertKey(n, 'y', t, y); }
    else { n.base.x = x; n.base.y = y; }
  }, { history });
}
export const rigPosition = (rootId: string): Vec | null => { const n = findNode(getState().project.nodes, rootId); return n ? positionAt(n, getState().time) : null; };

/** Changes a bone's joint settings (null: none). */
export function setJoint(id: string, patch: Partial<JointSettings> | null, history = true): void {
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (!n) return;
    if (patch === null) { delete n.joint; return; }
    const j: JointSettings = { ...n.joint, ...patch };
    for (const k of Object.keys(j) as (keyof JointSettings)[]) if (j[k] === undefined || j[k] === false || (k === 'stiffness' && !j[k])) delete j[k];
    if (j.min !== undefined && j.max !== undefined && j.min > j.max) [j.min, j.max] = [j.max, j.min];
    if (Object.keys(j).length) n.joint = j; else delete n.joint;
  }, { history });
}
