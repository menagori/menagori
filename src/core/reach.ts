// Stretch to reach (docs/rigging.md → Stretch to reach): when a hand is pulled further than the
// arm reaches, bones whose joint allows it (`joint.reach`, 0–0.5: how much longer it may get)
// grow along their own length instead of stopping short.
//
// A bone is a group, and stretching the group would stretch the bones inside it too (a bent shin
// inside a stretched thigh would shear). So the group itself never stretches: its own drawings
// (the layers directly in it that aren't bones) get Stretch along the bone round its pivot, and
// the next bone in the chain slides out along it by the extra length. Everything is ordinary
// values (Stretch, Stretch direction, X, Y), written at the playhead like the pose's Rotation.
//
// The rest length is worked out from what is there (a bone already stretched by this counts as
// that much longer), so pulling the hand back in shrinks the bones back to their own length.

import { resolveProps } from './interpolate';
import { invert } from './meshGroup';
import { worldMatrix } from './rigSpace';
import { stretchLinear } from './stretch';
import { findNode } from './tree';
import { applyMat } from './worldPoints';
import type { Project, PropName, SceneNode, Vec } from './types';

/** The most a joint lets its bone grow (0.5 = half again as long). */
export const REACH_MAX = 0.5;

export interface ReachValue { id: string; prop: PropName; value: number }

type M2 = [number, number, number, number];
const mul = (m: M2, v: Vec): Vec => ({ x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y });
const inv2 = (m: M2): M2 => { const d = m[0] * m[3] - m[1] * m[2] || 1e-12; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d]; };
const deg = (v: Vec) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
/** Two directions the same (a stretch along the bone, either way round). */
const sameLine = (a: number, b: number) => { const d = (((a - b) % 180) + 180) % 180; return d < 0.5 || d > 179.5; };

const drawings = (bone: SceneNode) => (bone.children ?? []).filter((c) => c.type !== 'group');
const nextBone = (bone: SceneNode, id: string | undefined) => (id ? (bone.children ?? []).find((c) => c.id === id) : undefined);

/** How much a joint lets its bone grow (0: not at all). */
export const reachOf = (n: SceneNode | undefined): number => Math.max(0, Math.min(REACH_MAX, n?.joint?.reach ?? 0));

/**
 * Stretch to reach for a chain (bone ids, root first; `joints`: its pivots and end on the artboard
 * at t, as IK gets them). Returns the chain's joints with each bone at the length it should have
 * for `target` (the IK then turns them), and the values that make the bones that long; null when
 * no bone in it may stretch.
 */
export function stretchToReach(project: Project, t: number, ids: string[], joints: Vec[], target: Vec): { joints: Vec[]; values: ReachValue[] } | null {
  const nodes = ids.map((id) => findNode(project.nodes, id));
  if (nodes.some((n) => !n) || !nodes.some((n) => reachOf(n!) > 0)) return null;
  // Bone-only groups (smooth bends) end at a point of their own, which a stretch can't move.
  if (nodes[nodes.length - 1]!.bone) return null;

  // Each bone in its own coordinates: pivot, direction, length now and how much of that is stretch.
  const bones = nodes.map((n, i) => {
    const node = n!;
    const m = worldMatrix(project.nodes, node.id, t), back = invert(m);
    const p = node.anchor, tip = applyMat(back, joints[i + 1]);
    const v = { x: tip.x - p.x, y: tip.y - p.y }, len = Math.hypot(v.x, v.y) || 1e-9;
    const u = { x: v.x / len, y: v.y / len }, angle = deg(u);
    // A drawing stretched along the bone by this (its Stretch on the bone's line) tells how much longer it is now.
    let now = 1;
    for (const d of drawings(node)) {
      const q = resolveProps(d, t);
      if (q.stretch && sameLine(q.stretchAngle ?? 0, angle)) { now = 1 + q.stretch; break; }
    }
    // Lengths on the artboard (for the target) and in its own coordinates.
    const worldLen = Math.hypot(joints[i + 1].x - joints[i].x, joints[i + 1].y - joints[i].y);
    return { node, p, u, angle, now, rest: len / now, worldRest: worldLen / now, reach: reachOf(node) };
  });

  // How far it has to reach, and how much longer the stretchy bones get (sharing it by how much each may grow).
  const total = bones.reduce((a, b) => a + b.worldRest, 0);
  const dist = Math.hypot(target.x - joints[0].x, target.y - joints[0].y);
  const room = bones.reduce((a, b) => a + b.reach * b.worldRest, 0);
  const share = room > 0 ? Math.max(0, Math.min(1, (dist - total) / room)) : 0;
  const want = bones.map((b) => 1 + b.reach * share);

  const values: ReachValue[] = [];
  const out: Vec[] = [joints[0]];
  bones.forEach((b, i) => {
    const f = want[i];
    // The chain as IK should see it: each bone along its direction now, at its new length.
    const dir = { x: joints[i + 1].x - joints[i].x, y: joints[i + 1].y - joints[i].y }, dl = Math.hypot(dir.x, dir.y) || 1;
    const prev = out[i];
    out.push({ x: prev.x + (dir.x / dl) * b.worldRest * f, y: prev.y + (dir.y / dl) * b.worldRest * f });
    if (Math.abs(f - b.now) < 1e-6) return;
    // Its drawings: stretched along the bone round its pivot. A layer's pivot that isn't on the
    // bone's is made up for by moving it (x stays what it would be unstretched).
    for (const d of drawings(b.node)) {
      const q = resolveProps(d, t);
      const ours = !q.stretch || sameLine(q.stretchAngle ?? 0, b.angle);
      if (!ours) continue; // the layer's own squash: left alone
      const sNow = stretchLinear(q.stretch, q.stretchAngle) as M2, sNew = stretchLinear(f - 1, b.angle) as M2;
      const aMinusP = { x: d.anchor.x - b.p.x, y: d.anchor.y - b.p.y };
      // x = S·x_rest + (S − I)(A − P), so x_rest = S⁻¹(x − (S − I)(A − P)).
      const sNowAP = mul(sNow, aMinusP), cNow = { x: sNowAP.x - aMinusP.x, y: sNowAP.y - aMinusP.y };
      const rest = mul(inv2(sNow), { x: q.x - cNow.x, y: q.y - cNow.y });
      const sNewAP = mul(sNew, aMinusP), sNewRest = mul(sNew, rest);
      const x = sNewRest.x + sNewAP.x - aMinusP.x, y = sNewRest.y + sNewAP.y - aMinusP.y;
      values.push({ id: d.id, prop: 'stretch', value: f - 1 }, { id: d.id, prop: 'stretchAngle', value: b.angle });
      if (Math.abs(x - q.x) > 1e-6 || Math.abs(y - q.y) > 1e-6) values.push({ id: d.id, prop: 'x', value: x }, { id: d.id, prop: 'y', value: y });
    }
    // The next bone slides out along this one by the extra length.
    const next = nextBone(b.node, ids[i + 1]);
    if (next) {
      const q = resolveProps(next, t), dl2 = (f - b.now) * b.rest;
      values.push({ id: next.id, prop: 'x', value: q.x + b.u.x * dl2 }, { id: next.id, prop: 'y', value: q.y + b.u.y * dl2 });
    }
  });
  return { joints: out, values };
}
