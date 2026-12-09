// Rigs: nested groups with pivots at the joints (no separate rig data). A rig is an outermost
// group that has a group inside it; every group in it is a bone.
// - A bone runs from its pivot to its tip: the pivot of its only child bone, or (with no child
//   bones) the farthest point of what it draws itself (a hand, a foot, a head), or for a
//   bone-only group (`node.bone`, core/skin.ts) the tip it keeps.
// - A bone with two or more child bones is a hub (hips, a torso): chains stop there.
// - A chain for IK: from a bone up through its parents while each parent has just this one child
//   bone, isn't a hub and isn't marked `joint.chainStart` (an arm: shoulder → elbow → hand).

import { drawList } from './drawList';
import { applyMat, contentPoints, layerMatrices } from './worldPoints';
import { resolveProps } from './interpolate';
import type { Project, SceneNode, Vec } from './types';

export interface Bone {
  id: string;
  node: SceneNode;
  parent: string | null;
  /** Child bones (groups directly inside). */
  children: string[];
  /** The rig (outermost group) it belongs to. */
  rig: string;
}

const groupsIn = (n: SceneNode) => (n.children ?? []).filter((c) => c.type === 'group' && !c.hidden);

/** The rigs of a project: outermost groups with a group inside. */
export function rigsOf(nodes: SceneNode[]): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (list: SceneNode[]) => {
    for (const n of list) {
      if (n.type !== 'group' || n.hidden) continue;
      if (groupsIn(n).length) out.push(n); else visit(n.children ?? []);
    }
  };
  visit(nodes);
  return out;
}

/** Every bone in the project's rigs, by id. */
export function bonesOf(nodes: SceneNode[]): Map<string, Bone> {
  const out = new Map<string, Bone>();
  for (const rig of rigsOf(nodes)) {
    const visit = (n: SceneNode, parent: string | null) => {
      out.set(n.id, { id: n.id, node: n, parent, children: groupsIn(n).map((c) => c.id), rig: rig.id });
      for (const c of groupsIn(n)) visit(c, n.id);
    };
    visit(rig, null);
  }
  return out;
}

export const isHub = (b: Bone) => b.children.length >= 2;

/** The bones IK turns when the end of `id` is pulled: root first, `id` last. */
export function chainFor(bones: Map<string, Bone>, id: string): string[] {
  const chain = [id];
  let b = bones.get(id);
  while (b && b.parent && !b.node.joint?.chainStart) {
    const p = bones.get(b.parent)!;
    if (isHub(p)) break;
    chain.unshift(p.id);
    b = p;
  }
  return chain;
}

export interface BonePose {
  pivot: Vec;
  /** Where the bone ends (null: a hub). */
  tip: Vec | null;
  /** Its own Rotation value now. */
  rotation: number;
}

/** Every bone's pivot, tip and Rotation at time t, on the artboard (one draw list for all). */
export function rigPose(project: Project, bones: Map<string, Bone>, t: number): Map<string, BonePose> {
  const layers = layerMatrices(drawList(project, t).items);
  const out = new Map<string, BonePose>();
  for (const b of bones.values()) {
    const l = layers.get(b.id);
    if (!l) continue;
    const pivot = applyMat(l.world, b.node.anchor);
    out.set(b.id, { pivot, tip: null, rotation: ownRotation(b.node, t) });
  }
  for (const b of bones.values()) {
    const pose = out.get(b.id), l = layers.get(b.id);
    if (!pose || !l) continue;
    if (b.children.length === 1) pose.tip = out.get(b.children[0])?.pivot ?? null;
    else if (!b.children.length && b.node.bone) pose.tip = applyMat(l.world, b.node.bone.tip); // a bone-only group: where it ends
    else if (!b.children.length) {
      // The farthest point of its own drawing from the pivot.
      const pts = contentPoints(l.item.body, l.world);
      let best: Vec | null = null, d = 1;
      for (const q of pts) { const e = Math.hypot(q.x - pose.pivot.x, q.y - pose.pivot.y); if (e > d) { d = e; best = q; } }
      pose.tip = best;
    }
  }
  return out;
}

/** A group's own Rotation at t (without turning along a motion path). */
export function ownRotation(n: SceneNode, t: number): number {
  return resolveProps({ ...n, autoOrient: false }, t).rotation;
}
