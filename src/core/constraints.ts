// Constraints: generators (core/generators.ts) that keep a layer tied to something over a time
// range, written as ordinary keys (plan: docs/plans/physics-and-ik.md §4.4; doc: docs/rigging.md
// → Constraints).
//
// - Pin ('pin', *Stays on the spot*): the end of a bone stays where it is on the artboard at
//   `from` while the body moves; the bone's chain is solved by IK at every frame → Rotation keys.
// - Look at ('lookAt', *Keeps facing*): a layer keeps turned towards another layer's pivot (or a
//   point) the way it faces it at `from` → Rotation keys.
// - Hold ('hold', *Moves with*): a layer moves as if it were inside another one (a ball in a
//   hand) from `from`, keeping where it is relative to it then; at `to` it is let go and stays
//   where it was (or, with *Then throw*, physics takes it from there) → x, y, Rotation keys.
//
// Pin and Look at ease in over `blend` frames before `from` and out over as many after `to`, so
// they never pop. Hold needs no easing in (it starts from where the layer is). Outside its
// window, a constraint leaves the layer's own keys exactly as they are (split at the window's
// edges, so the curves there keep their shape).

import { registerGenerator } from './generators';
import type { GenOutput, GenTarget } from './generators';
import { samplesToKeys } from './bake';
import type { Sample } from './bake';
import { bendOf, solveIK } from './ik';
import type { IKChain } from './ik';
import { bonesOf, chainFor, ownRotation, rigPose } from './rig';
import { matrixAngle, parentMatrix, toParentProps, unwrapNear, worldMatrix, worldPivot } from './rigSpace';
import { apply, invert } from './meshGroup';
import { mulMat } from './drawList';
import type { Mat2D } from './drawList';
import { splitNodeAt } from './retime';
import { findNode, walk } from './tree';
import type { Generator, Keyframe, PropName, Project, SceneNode, Vec } from './types';

export type ConstraintKind = 'pin' | 'lookAt' | 'hold';
export const CONSTRAINT_KINDS: ConstraintKind[] = ['pin', 'lookAt', 'hold'];
export const isConstraint = (g: Generator): boolean => (CONSTRAINT_KINDS as string[]).includes(g.kind);

export interface PinSettings {
  /** The bone whose end stays on the spot (a hand, a foot). Its chain turns. */
  bone: string;
  /** Frames to ease in before `from` and out after `to`. */
  blend: number;
}

export interface LookAtSettings {
  /** The layer that turns. */
  layer: string;
  /** What it keeps facing: another layer's pivot… */
  target?: string;
  /** …or a point on the artboard (when there is no target). */
  point?: Vec;
  /** Degrees turned further, on top of how it faces the target at the start. */
  offset: number;
  /** 0 … 1: how much of the turn it makes (½: halfway between its own turn and facing). */
  strength: number;
  blend: number;
}

export interface HoldSettings {
  /** The layer that is held. */
  layer: string;
  /** What holds it (it moves as if inside this layer). */
  target: string;
  /** Then throw: physics takes it over at `to` with the speed it has then (state sets this with the body). */
  throw: boolean;
}

export const DEFAULT_BLEND = 4;

export const pinSettings = (g: Generator): PinSettings => ({ blend: DEFAULT_BLEND, ...(g.settings as Partial<PinSettings>) } as PinSettings);
export const lookAtSettings = (g: Generator): LookAtSettings => ({ offset: 0, strength: 1, blend: DEFAULT_BLEND, ...(g.settings as Partial<LookAtSettings>) } as LookAtSettings);
export const holdSettings = (g: Generator): HoldSettings => ({ throw: false, ...(g.settings as Partial<HoldSettings>) } as HoldSettings);

/** The layer a constraint is on (the pinned bone, the turning or held layer). */
export function constraintLayer(g: Generator): string | undefined {
  if (g.kind === 'pin') return pinSettings(g).bone;
  if (g.kind === 'lookAt' || g.kind === 'hold') return (g.settings as { layer?: string }).layer;
  return undefined;
}

/** The layer a constraint follows (Look at's or Hold's target). */
export function constraintTarget(g: Generator): string | undefined {
  if (g.kind === 'lookAt' || g.kind === 'hold') return (g.settings as { target?: string }).target;
  return undefined;
}

// ---------- Shared ----------

const TIME_EPS = 1e-6;
const D = 180 / Math.PI;
const wrap = (a: number) => ((a + 180) % 360 + 360) % 360 - 180;

/** 0 … 1: fully on inside [from, to], eased (smoothstep) over `b` seconds either side. */
export function blendWeight(t: number, from: number, to: number, b: number): number {
  if (t >= from - TIME_EPS && t <= to + TIME_EPS) return 1;
  if (b <= 0) return 0;
  const u = t < from ? 1 - (from - t) / b : 1 - (t - to) / b;
  if (u <= 0) return 0;
  return u * u * (3 - 2 * u);
}

/** Every frame from a to b, plus a, b and the extra moments, sorted. */
function moments(a: number, b: number, fps: number, extra: number[]): number[] {
  const set = new Set<number>([a, b, ...extra.filter((e) => e >= a - TIME_EPS && e <= b + TIME_EPS)]);
  for (let f = Math.ceil(a * fps - 1e-9); f / fps <= b + 1e-9; f++) set.add(f / fps);
  return [...set].map((t) => Math.round(t * 1e6) / 1e6).sort((x, y) => x - y).filter((t, i, s) => i === 0 || t - s[i - 1] > TIME_EPS);
}

/**
 * The layer's own keys for `prop` outside [a, b] (split exactly at a and b so the curves there
 * keep their shape), with `baked` in between. `b` null: baked to the end (nothing after).
 * `onAtStart`: the constraint is still on at a (the animation's start cut its easing in), so the
 * baked value there wins over the own one.
 */
export function spliceWindow(node: SceneNode, prop: PropName, baked: Keyframe[], a: number, b: number | null, onAtStart = false): Keyframe[] {
  if (!baked.length) return (node.tracks[prop] ?? []).map((k) => ({ ...k }));
  const own: SceneNode = structuredClone({ ...node, children: undefined, tracks: { [prop]: node.tracks[prop] } });
  if (own.tracks[prop]?.length) { splitNodeAt(own, a); if (b !== null) splitNodeAt(own, b); }
  const keys = own.tracks[prop] ?? [];
  const before = keys.filter((k) => k.time <= a + TIME_EPS).map((k) => ({ ...k }));
  const after = b === null ? [] : keys.filter((k) => k.time >= b - TIME_EPS).map((k) => ({ ...k }));
  let mid = baked.map((k) => ({ ...k }));
  if (onAtStart && before.length && Math.abs(before[before.length - 1].time - a) < TIME_EPS) before.pop();
  const last = before[before.length - 1];
  if (last && Math.abs(last.time - a) < TIME_EPS && Math.abs(mid[0].time - a) < TIME_EPS) {
    // Same moment: keep the own key (its incoming curve), leave with the baked easing.
    last.easing = mid[0].easing;
    if (mid[0].bezier) last.bezier = mid[0].bezier; else delete last.bezier;
    delete last.pathOut;
    mid = mid.slice(1);
  }
  if (after.length && mid.length && Math.abs(after[0].time - mid[mid.length - 1].time) < TIME_EPS) mid = mid.slice(0, -1);
  return [...before, ...mid.filter((k) => k.time > (before[before.length - 1]?.time ?? -Infinity) + TIME_EPS && (!after.length || k.time < after[0].time - TIME_EPS)), ...after];
}

/** Bakes samples for each prop and splices them into the layer's own keys. */
function write(project: Project, g: Generator, node: SceneNode, samples: Partial<Record<PropName, Sample[]>>, a: number, b: number | null, events: number[], onAtStart = false): GenOutput[] {
  const out: GenOutput[] = [];
  for (const [prop, s] of Object.entries(samples) as [PropName, Sample[]][]) {
    const baked = samplesToKeys(prop, s, { fps: project.fps, events, idPrefix: `gen-${g.id}-${node.id}-${prop}` });
    out.push({ nodeId: node.id, prop, keys: spliceWindow(node, prop, baked, a, b, onAtStart) });
  }
  return out;
}

/**
 * The window a blended constraint writes: [from − blend, to + blend] inside the animation. Where
 * the animation's start or end cuts the easing short, the constraint is still on at that edge:
 * `end` is then null (nothing of the own keys after it) and `onAtStart` true.
 */
function windowOf(project: Project, g: Generator, blendFrames: number) {
  const b = Math.max(0, blendFrames) / project.fps;
  const from = Math.max(0, Math.min(g.from, project.duration)), to = Math.max(from, Math.min(g.to, project.duration));
  const a = Math.max(0, from - b), z = Math.min(project.duration, to + b);
  return { from, to, b, a, z, end: blendWeight(z, from, to, b) > 1e-9 ? null : z, onAtStart: blendWeight(a, from, to, b) > 1e-9 };
}

/** Cache key: the generator, and every layer it writes or reads (whole, with what is inside) and their parents. */
export function cacheKeyFor(project: Project, g: Generator, ids: string[]): string {
  const parts: unknown[] = [g, project.fps, project.duration];
  const seen = new Set<string>();
  for (const id of ids) {
    const path = pathTo(project.nodes, id);
    if (!path) continue;
    for (const [i, n] of path.entries()) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      parts.push(i === path.length - 1 ? n : [n.id, n.base, n.anchor, n.tracks, n.geom.transform]);
    }
  }
  return JSON.stringify(parts);
}

function pathTo(nodes: SceneNode[], id: string): SceneNode[] | null {
  for (const n of nodes) {
    if (n.id === id) return [n];
    if (n.children) { const r = pathTo(n.children, id); if (r) return [n, ...r]; }
  }
  return null;
}

/** +1, or −1 when the parent is mirrored (turning the layer one way turns it the other on the artboard). */
const handedness = (nodes: SceneNode[], id: string, t: number) => { const P = parentMatrix(nodes, id, t); return P[0] * P[3] - P[1] * P[2] < 0 ? -1 : 1; };

const clampTo = (r: number, n: SceneNode) => Math.min(n.joint?.max ?? Infinity, Math.max(n.joint?.min ?? -Infinity, r));

// ---------- Pin ----------

/** The bones a pin turns (root first, the pinned bone last), or [] when it isn't a bone any more. */
export function pinChain(project: Project, g: Generator): string[] {
  const bones = bonesOf(project.nodes);
  const id = pinSettings(g).bone;
  return bones.has(id) && bones.get(id)!.children.length < 2 ? chainFor(bones, id) : [];
}

function runPin(project: Project, g: Generator): GenOutput[] {
  const s = pinSettings(g);
  const ids = pinChain(project, g);
  if (!ids.length) return [];
  const nodes = ids.map((id) => findNode(project.nodes, id)!);
  const end = nodes[nodes.length - 1];
  const { from, to, b, a, z, end: zEnd, onAtStart } = windowOf(project, g, s.blend);
  // Where the bone's end is at `from` (the spot), and that end in the bone's own coordinates.
  const bones = bonesOf(project.nodes);
  const pose0 = rigPose(project, bones, from);
  const spot = pose0.get(end.id)?.tip;
  if (!spot) return [];
  const tipLocal = apply(invert(worldMatrix(project.nodes, end.id, from)), spot);
  const chainAt = (t: number): IKChain => ({
    joints: [...nodes.map((n) => worldPivot(project.nodes, n, t)), apply(worldMatrix(project.nodes, end.id, t), tipLocal)],
    rotations: nodes.map((n) => ownRotation(n, t)),
    limits: nodes.map((n) => n.joint),
    stiffness: nodes.map((n) => n.joint?.stiffness),
  });
  // The side the middle joint bends to at the start is kept (no knee flipping mid-step).
  const c0 = chainAt(from);
  const bend = nodes.length >= 2 ? bendOf(c0.joints.slice(-3)) || undefined : undefined;
  const samples: Sample[][] = nodes.map(() => []);
  let prev: number[] | null = null;
  for (const t of moments(a, z, project.fps, [from, to])) {
    const c = chainAt(t);
    const w = blendWeight(t, from, to, b);
    const rs = w > 0 ? solveIK(c, spot, { bend }) : c.rotations;
    const out = rs.map((r, i) => { const base = c.rotations[i]; const v = unwrapNear(r, base); return base + w * (v - base); });
    out.forEach((v, i) => samples[i].push({ t, v: prev ? unwrapNear(v, prev[i]) : v }));
    prev = samples.map((sm) => sm[sm.length - 1].v);
  }
  return nodes.flatMap((n, i) => write(project, g, n, { rotation: samples[i] }, a, zEnd, [from, to], onAtStart));
}

// ---------- Look at ----------

function runLookAt(project: Project, g: Generator): GenOutput[] {
  const s = lookAtSettings(g);
  const node = findNode(project.nodes, s.layer);
  const target = s.target ? findNode(project.nodes, s.target) : null;
  if (!node || (!target && !s.point) || (s.target && !target)) return [];
  const { from, to, b, a, z, end: zEnd, onAtStart } = windowOf(project, g, s.blend);
  const pivotAt = (t: number) => worldPivot(project.nodes, node, t);
  const aimAt = (t: number): Vec => (target ? worldPivot(project.nodes, target, t) : s.point!);
  const dirAt = (t: number, last: number | null): number | null => {
    const p = pivotAt(t), q = aimAt(t);
    if (Math.hypot(q.x - p.x, q.y - p.y) < 1) return last; // on top of it: keep the last way
    return Math.atan2(q.y - p.y, q.x - p.x) * D;
  };
  // How it faces the target at the start is kept (offset adds to it).
  const dir0 = dirAt(from, 0) ?? 0;
  const keep = wrap(matrixAngle(worldMatrix(project.nodes, node.id, from)) - dir0) + s.offset;
  const strength = Math.max(0, Math.min(1, s.strength));
  const samples: Sample[] = [];
  let dir: number | null = dir0, prev: number | null = null;
  for (const t of moments(a, z, project.fps, [from, to])) {
    const own = ownRotation(node, t);
    dir = dirAt(t, dir);
    const w = blendWeight(t, from, to, b) * strength;
    let v = own;
    if (w > 0 && dir !== null) {
      const turn = wrap(dir + keep - matrixAngle(worldMatrix(project.nodes, node.id, t))) * handedness(project.nodes, node.id, t);
      v = own + w * (clampTo(own + turn, node) - own);
    }
    v = prev === null ? v : unwrapNear(v, prev);
    samples.push({ t, v });
    prev = v;
  }
  return write(project, g, node, { rotation: samples }, a, zEnd, [from, to], onAtStart);
}

// ---------- Hold ----------

function runHold(project: Project, g: Generator): GenOutput[] {
  const s = holdSettings(g);
  const node = findNode(project.nodes, s.layer), target = findNode(project.nodes, s.target);
  if (!node || !target) return [];
  const from = Math.max(0, Math.min(g.from, project.duration)), to = Math.max(from, Math.min(g.to, project.duration));
  // Where it sits inside the target at the start.
  const rel: Mat2D = mulMat(invert(worldMatrix(project.nodes, target.id, from)), worldMatrix(project.nodes, node.id, from));
  // After `to`: let go where it is (or, thrown, it keeps moving with the hand: physics takes over
  // at `to` and reads its speed there from both sides).
  const held = (t: number) => mulMat(worldMatrix(project.nodes, target.id, s.throw ? t : Math.min(t, to)), rel);
  const samples: Record<'x' | 'y' | 'rotation', Sample[]> = { x: [], y: [], rotation: [] };
  let rot: number | undefined;
  for (const t of moments(from, project.duration, project.fps, [to])) {
    const M = held(t);
    const q = toParentProps(project.nodes, node, t, apply(M, node.anchor), matrixAngle(M), rot ?? ownRotation(node, from));
    rot = q.rotation;
    samples.x.push({ t, v: q.x }); samples.y.push({ t, v: q.y }); samples.rotation.push({ t, v: q.rotation });
  }
  return write(project, g, node, samples, from, null, [from, to]);
}

// ---------- Registration ----------

/** Hold → pin → look at → (spring) → physics: what others follow runs first. */
registerGenerator({
  kind: 'hold', rank: 1,
  writes: (project, g) => { const id = holdSettings(g).layer; return findNode(project.nodes, id) && findNode(project.nodes, holdSettings(g).target) ? (['x', 'y', 'rotation'] as PropName[]).map((prop) => ({ nodeId: id, prop })) : []; },
  reads: (_p, g) => [holdSettings(g).target],
  cacheKey: (project, g) => cacheKeyFor(project, g, [holdSettings(g).layer, holdSettings(g).target]),
  run: runHold,
});

registerGenerator({
  kind: 'pin', rank: 2,
  writes: (project, g): GenTarget[] => pinChain(project, g).map((nodeId) => ({ nodeId, prop: 'rotation' })),
  reads: () => [],
  cacheKey: (project, g) => cacheKeyFor(project, g, pinChain(project, g)),
  run: runPin,
});

registerGenerator({
  kind: 'lookAt', rank: 3,
  writes: (project, g) => { const s = lookAtSettings(g); return findNode(project.nodes, s.layer) && (s.target ? findNode(project.nodes, s.target) : s.point) ? [{ nodeId: s.layer, prop: 'rotation' as PropName }] : []; },
  reads: (_p, g) => { const t = lookAtSettings(g).target; return t ? [t] : []; },
  cacheKey: (project, g) => cacheKeyFor(project, g, [lookAtSettings(g).layer, ...(lookAtSettings(g).target ? [lookAtSettings(g).target!] : [])]),
  run: runLookAt,
});

// ---------- Checks the editor makes before adding one ----------

/** a is b or inside it. */
export function isWithin(nodes: SceneNode[], a: string, b: string): boolean {
  if (a === b) return true;
  const outer = findNode(nodes, b);
  let found = false;
  if (outer?.children) walk(outer.children, (n) => { if (n.id === a) found = true; });
  return found;
}

/**
 * Why `layer` can't follow `target` (Look at, Hold), or null. A layer can't follow itself, a layer
 * inside it, or one of its own groups; and two layers can't follow each other.
 */
export function followProblem(project: Project, layer: string, target: string): string | null {
  if (isWithin(project.nodes, target, layer)) return 'It can’t follow itself or something inside it.';
  if (isWithin(project.nodes, layer, target)) return 'It’s already inside that layer, so it moves with it anyway.';
  for (const g of project.generators ?? []) {
    if (!isConstraint(g)) continue;
    const l = constraintLayer(g), t = constraintTarget(g);
    if (l && t && isWithin(project.nodes, l, target) && isWithin(project.nodes, t, layer)) return 'These two follow each other, so neither can move first.';
  }
  return null;
}
