// Posing rigs (the Pose tool) and joint settings. Every change writes ordinary Rotation (and
// position) values at the playhead: keyed when the property is animated, or always with
// "Key every joint" on.

import { edit, getState, setUi, showToast } from './store';
import { drawList } from '../core/drawList';
import { applyMat, contentOutlines, layerMatrices } from '../core/worldPoints';
import { invert } from '../core/meshGroup';
import { buildRig, planRig } from '../core/autoRig';
import type { RigPart } from '../core/autoRig';
import { setPropValue, upsertKey } from '../core/keyframes';
import { findNode } from '../core/tree';
import { bendOf, solveIK } from '../core/ik';
import type { IKChain } from '../core/ik';
import { bonesOf, chainFor, rigPose } from '../core/rig';
import { positionAt } from '../core/interpolate';
import { stretchToReach } from '../core/reach';
import type { ReachValue } from '../core/reach';
import type { JointSettings, SceneNode, Vec } from '../core/types';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Writes Rotation values for bones at the playhead (and any other pose values with them: Stretch to reach). */
export function setBoneRotations(ids: string[], rotations: number[], history = true, more: ReachValue[] = []): void {
  const t = getState().time, all = !!getState().toolOptions.poseKeyAll;
  const values: ReachValue[] = [...ids.map((id, i) => ({ id, prop: 'rotation' as const, value: rotations[i] })), ...more];
  edit((p) => {
    for (const v of values) {
      const n = findNode(p.nodes, v.id);
      if (!n) continue;
      const value = v.prop === 'stretch' ? Math.round(v.value * 1e5) / 1e5 : r3(v.value);
      if (all) upsertKey(n, v.prop, t, value); else setPropValue(n, v.prop, t, value);
    }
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
  // Stretch to reach: bones that may grow get the length the pull needs first, then IK turns them.
  const s = getState();
  const r = stretchToReach(s.project, s.time, c.ids, c.chain.joints, target);
  setBoneRotations(c.ids, solveIK(r ? { ...c.chain, joints: r.joints } : c.chain, target), history, r?.values ?? []);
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
    for (const k of Object.keys(j) as (keyof JointSettings)[]) if (j[k] === undefined || j[k] === false || ((k === 'stiffness' || k === 'reach') && !j[k])) delete j[k];
    if (j.min !== undefined && j.max !== undefined && j.min > j.max) [j.min, j.max] = [j.max, j.min];
    if (Object.keys(j).length) n.joint = j; else delete n.joint;
  }, { history });
}

// ---------- Auto rig ----------

/** The group holding `id` (null: the top level), or undefined when not found. */
function parentOf(nodes: SceneNode[], id: string, parent: SceneNode | null = null): SceneNode | null | undefined {
  for (const n of nodes) {
    if (n.id === id) return parent;
    if (n.children) { const r = parentOf(n.children, id, n); if (r !== undefined) return r; }
  }
  return undefined;
}

/**
 * Make rig: the selected parts (side by side in one group, or at the top) become a rig: nested
 * groups with pivots at the joints, found where the parts overlap or touch. One undo step; the
 * Pose tool comes up to try it.
 */
export function makeRig(ids = getState().selectedIds): void {
  const s = getState();
  if (ids.length < 2) { showToast('Select the parts of a figure (two or more: body, head, arms, legs…), then Make rig.'); return; }
  const parents = ids.map((id) => parentOf(s.project.nodes, id));
  if (parents.some((p) => p === undefined) || new Set(parents.map((p) => p?.id ?? '')).size > 1) {
    showToast('The parts must sit side by side in the same group (or all at the top level).');
    return;
  }
  const parent = parents[0] ?? null;
  const layers = layerMatrices(drawList(s.project, s.time).items);
  const parts: RigPart[] = ids.flatMap((id) => { const l = layers.get(id); return l ? [{ id, outlines: contentOutlines(l.item.body, l.world) }] : []; });
  const plan = planRig(parts);
  if (!plan.links.length) { showToast('These parts don’t touch or overlap, so menagori can’t tell where the joints are. Move them so each part overlaps the one it hangs from.'); return; }
  const P = parent ? layers.get(parent.id)?.world ?? null : null;
  const Pi = P ? invert(P) : null;
  const toLocal = (p: Vec) => (Pi ? applyMat(Pi, p) : p);
  // The root turns round its middle.
  const pts = parts.find((p) => p.id === plan.root)!.outlines.flatMap((o) => o.points);
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const centre = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  let rootId = '';
  edit((p) => {
    const list = parent ? findNode(p.nodes, parent.id)?.children : p.nodes;
    if (list) rootId = buildRig(list, plan, toLocal, centre);
  });
  if (!rootId) return;
  setUi({ selectedId: rootId, selectedIds: [rootId], tool: 'pose' });
  const name = (id: string) => findNode(s.project.nodes, id)?.name ?? id;
  const loose = plan.loose.map(name);
  showToast(`Rig made: ${plan.links.length + 1} bones, ${name(plan.root)} is the root.${loose.length ? ` Not joined to the rest (they don't touch it): ${loose.join(', ')}.` : ''} Drag a hand or foot to try it; ⌘Z undoes.`);
}
