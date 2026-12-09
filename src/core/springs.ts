// Springy parts (follow-through): a generator (kind 'spring', one per bone) that makes a bone of a
// rig lag behind when the body moves and wobble back, like a tail, hair, an antenna or an ear.
// Plan: docs/plans/physics-and-ik.md §4.7; doc: docs/rigging.md → Springy parts.
//
// Each springy bone is a damped spring on its angle on the artboard, chasing the angle its own
// keys (or its rest) give it there. Its pivot is carried by its parent, so the parent's turning
// moves that target and the bone lags; the pivot's acceleration and Droop (gravity) swing it like
// a pendulum. Springy bones inside springy bones run parents first, each following the result of
// the one above, so a tail whips. Limits apply. The result is Rotation keys over the whole
// animation; *Seamless* runs the animation round until the spring repeats itself, so a loop has no
// jump.

import { registerGenerator } from './generators';
import type { GenOutput } from './generators';
import { samplesToKeys } from './bake';
import type { Sample } from './bake';
import { bonesOf, ownRotation, rigPose } from './rig';
import { matrixAngle, parentMatrix, pathTo, unwrapNear, worldAngle } from './rigSpace';
import { IDENTITY, mulMat } from './drawList';
import type { Mat2D } from './drawList';
import { apply, ownMatrix } from './meshGroup';
import { cacheKeyFor } from './constraints';
import { findNode } from './tree';
import type { Generator, Project, Vec } from './types';

export const SPRING_KIND = 'spring' as const;

export interface SpringSettings {
  /** The bone that is springy. */
  bone: string;
  /** 0 = floppy … 1 = stiff (how fast it springs back). */
  stiffness: number;
  /** 0 = settles without swinging … 1 = keeps wobbling. */
  wobble: number;
  /** 0 … 1: how much gravity pulls it down. */
  droop: number;
  /** The animation loops: the end leads into the start without a jump. */
  seamless: boolean;
}

export const DEFAULT_SPRING: Omit<SpringSettings, 'bone'> = { stiffness: 0.5, wobble: 0.3, droop: 0, seamless: false };

export const springSettings = (g: Generator): SpringSettings => ({ ...DEFAULT_SPRING, ...(g.settings as Partial<SpringSettings>) } as SpringSettings);

/** The project's spring on a bone, if it has one. */
export const springOf = (p: Project, bone: string): Generator | undefined =>
  p.generators?.find((g) => g.kind === SPRING_KIND && springSettings(g).bone === bone);

/** Natural frequency (rad/s) and damping ratio for the settings: 1 Hz floppy … 8 Hz stiff; wobble 0 = critically damped. */
export function springConstants(s: Pick<SpringSettings, 'stiffness' | 'wobble'>): { w: number; zeta: number } {
  const k = Math.max(0, Math.min(1, s.stiffness)), wb = Math.max(0, Math.min(1, s.wobble));
  return { w: 2 * Math.PI * Math.pow(8, k), zeta: 1 - 0.95 * wb };
}

/** Gravity (px/s²) at Droop 1. */
const GRAVITY = 980;
/** Sub-steps are at most this long (s). */
const MAX_STEP = 1 / 240;
/** Seamless: passes round the loop at most, and when the start state counts as repeated. */
const MAX_PASSES = 8;
const SAME_ANGLE = 0.01, SAME_SPEED = 0.05;

const RAD = Math.PI / 180;
/** How much of the pivot's acceleration swings the bone (1 = a free pendulum). */
const PENDULUM = 0.5;

function runSpring(project: Project, g: Generator): GenOutput[] {
  const s = springSettings(g);
  const node = findNode(project.nodes, s.bone);
  const bones = bonesOf(project.nodes);
  const b = bones.get(s.bone);
  if (!node || !b || !b.parent) return [];
  const D = project.duration, fps = project.fps;
  if (!(D > 0)) return [];
  // In a loop, time wraps round (so speeds and accelerations at the ends are read across the seam).
  const at = (t: number) => (s.seamless ? ((t % D) + D) % D : Math.max(0, Math.min(D, t)));
  // A mirrored parent turns the bone the other way on the artboard.
  const P0 = parentMatrix(project.nodes, node.id, 0);
  const hand = P0[0] * P0[3] - P0[1] * P0[2] < 0 ? -1 : 1;
  // Its length (pivot to tip) for the pendulum: how strongly the pivot's moves swing it.
  const pose = rigPose(project, bones, 0).get(node.id);
  const len = Math.max(20, pose?.tip ? Math.hypot(pose.tip.x - pose.pivot.x, pose.tip.y - pose.pivot.y) : 40);
  // Which way the bone points (pivot to tip) relative to its x axis: what gravity and the pivot's moves swing.
  const along = pose?.tip ? Math.atan2(pose.tip.y - pose.pivot.y, pose.tip.x - pose.pivot.x) - worldAngle(project.nodes, node, 0) * RAD : 0;
  const { w, zeta } = springConstants(s);
  const gy = GRAVITY * Math.max(0, Math.min(1, s.droop));

  // Its matrix to the artboard, from its path in the tree (found once), remembered per moment:
  // the steps, the speeds and accelerations around them and every pass of a seamless loop read
  // the same moments again.
  const path = pathTo(project.nodes, node.id)!;
  const memo = new Map<number, Mat2D>();
  const world = (t: number): Mat2D => {
    const u = Math.round(at(t) * 1e6) / 1e6;
    let m = memo.get(u);
    if (!m) { m = path.reduce((acc, a) => mulMat(acc, ownMatrix(a, u)), IDENTITY as Mat2D); memo.set(u, m); }
    return m;
  };
  // What its own keys say, on the artboard (radians, unwrapped as it goes), and where its pivot is.
  let lastTarget: number | undefined;
  const target = (t: number) => { const a = unwrapNear(matrixAngle(world(t)), lastTarget); lastTarget = a; return a * RAD; };
  const pivot = (t: number): Vec => apply(world(t), node.anchor);
  const h = MAX_STEP;
  const targetSpeed = (t: number) => { const a = matrixAngle(world(t - h)), c = unwrapNear(matrixAngle(world(t + h)), a); return ((c - a) * RAD) / (2 * h); };
  // The pivot's acceleration, over a frame either side: a key where the motion turns sharply gives a
  // firm push, not an instant kick.
  const ha = 1 / 60;
  const accel = (t: number): Vec => {
    const a = pivot(t - ha), m = pivot(t), c = pivot(t + ha);
    return { x: (a.x - 2 * m.x + c.x) / (ha * ha), y: (a.y - 2 * m.y + c.y) / (ha * ha) };
  };

  // Sample moments: every frame and the end; sub-steps evenly between them.
  const times: number[] = [];
  for (let f = 0; f / fps < D - 1e-9; f++) times.push(f / fps);
  times.push(D);

  const limit = (own: number) => Math.min(node.joint?.max ?? Infinity, Math.max(node.joint?.min ?? -Infinity, own));
  // State: its angle on the artboard and how fast it turns (radians).
  let th = target(0), om = targetSpeed(0);
  let samples: Sample[] = [];
  const passes = s.seamless ? MAX_PASSES : 1;
  for (let pass = 0; pass < passes; pass++) {
    // How far it is from its target, and how fast it turns, as the pass begins.
    const start = { rel: th - target(0), om };
    samples = [];
    let prevOwn: number | undefined;
    const record = (t: number) => {
      const tgt = target(t);
      let own = ownRotation(node, at(t)) + hand * (th - tgt) / RAD;
      const lim = limit(own);
      if (lim !== own) {
        // Against a limit: it stops there (no bouncing through it).
        th = tgt + hand * (lim - ownRotation(node, at(t))) * RAD;
        om = targetSpeed(t);
        own = lim;
      }
      own = prevOwn === undefined ? own : unwrapNear(own, prevOwn);
      prevOwn = own;
      samples.push({ t, v: own });
    };
    record(0);
    for (let i = 1; i < times.length; i++) {
      const t0 = times[i - 1], t1 = times[i];
      const n = Math.max(1, Math.ceil((t1 - t0) / MAX_STEP - 1e-9)), dt = (t1 - t0) / n;
      for (let k = 0; k < n; k++) {
        const t = t0 + k * dt;
        const tgt = target(t), tv = targetSpeed(t), a = accel(t);
        // Pendulum: the pivot's acceleration (backwards) and gravity, across the bone.
        // (Half of a free pendulum's: the joint holds part of the push.)
        const px = -Math.sin(th + along), py = Math.cos(th + along);
        const swing = (PENDULUM * (px * -a.x - py * a.y) + py * gy) / len;
        const alpha = -w * w * (th - tgt) - 2 * zeta * w * (om - tv) + swing;
        om += alpha * dt;
        th += om * dt;
      }
      record(t1);
    }
    if (!s.seamless) break;
    // Seamless: once a pass ends as it began (relative to its target), the loop closes.
    const rel = th - target(D);
    if (Math.abs(rel - start.rel) / RAD < SAME_ANGLE && Math.abs(om - start.om) / RAD < SAME_SPEED) break;
    // Round again: the same offset from its target, the target read afresh from the start.
    lastTarget = undefined;
    th = target(0) + rel;
  }
  if (s.seamless && samples.length > 1) {
    // The end leads into the start: the same value (a loop's last frame is its first).
    const first = samples[0].v, last = samples[samples.length - 1];
    last.v = unwrapNear(first, last.v);
  }
  const keys = samplesToKeys('rotation', samples, { fps, idPrefix: `gen-${g.id}-${node.id}-rotation` });
  return [{ nodeId: node.id, prop: 'rotation', keys }];
}

/** After look at (it follows what it turned), before physics. */
registerGenerator({
  kind: SPRING_KIND,
  rank: 3.5,
  writes: (project, g) => {
    const id = springSettings(g).bone, b = bonesOf(project.nodes).get(id);
    return b && b.parent ? [{ nodeId: id, prop: 'rotation' }] : [];
  },
  reads: () => [],
  cacheKey: (project, g) => cacheKeyFor(project, g, [springSettings(g).bone]),
  run: runSpring,
});

/** The bone and every bone hanging from it (a tail from its base), parents first. */
export function boneAndBelow(project: Project, id: string): string[] {
  const bones = bonesOf(project.nodes);
  const out: string[] = [];
  const visit = (x: string) => { const b = bones.get(x); if (!b) return; out.push(x); b.children.forEach(visit); };
  visit(id);
  return out;
}

/** A layer that can be springy: a bone of a rig that hangs from another one. */
export const canBeSpringy = (project: Project, id: string): boolean => !!bonesOf(project.nodes).get(id)?.parent;
