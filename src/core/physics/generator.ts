// The physics generator: one per project (kind 'physics'). It runs the world (simulate.ts) and
// writes each physical layer's x, y and rotation (and stretch / stretchAngle for squash) from the
// moment physics takes it over. The layer's own keys before that moment are kept, split exactly
// where physics starts, so a hand-made throw hands over without a jump.

import { registerGenerator } from '../generators';
import type { GenOutput, GenTarget } from '../generators';
import { samplesToKeys } from '../bake';
import type { Sample } from '../bake';
import { parentMatrix, toParentProps, unwrapNear } from '../rigSpace';
import { splitNodeAt } from '../retime';
import { invert } from '../meshGroup';
import { findNode } from '../tree';
import { clampStretch } from '../stretch';
import type { Generator, Keyframe, PropName, Project, SceneNode, Vec } from '../types';
import type { PhysicsBackend } from './backend';
import { planckBackend } from './planckBackend';
import { HOME_EASE, PHYSICS_KIND, physicsSettings, physicsStart } from './settings';
import { simulate, STEP } from './simulate';
import type { BodyPose, BodyRun } from './simulate';

/** Impact speed (px/s) that squashes fully (as much as *Squash on hits* says). */
const FULL_SQUASH_DV = 800;
/** How fast a squash springs back (critically damped; ~0.2 s). */
const SQUASH_RECOVER = 25;
/** Speed (px/s) that stretches by *Stretch with speed*. */
const STRETCH_SPEED = 1000;
/**
 * Hits that change the speed by at least this much (px/s) get a key exactly at the moment of the
 * hit. Smaller knocks (a pile settling) are left to the curve fitting, which still keeps every
 * frame within the closeness: cutting at each of them would only add keys.
 */
const SHARP_HIT = 40;
/** Squash smaller than this isn't seen: not written. */
const MIN_SQUASH = 0.02;
/**
 * A squash springing back (or a speed stretch slowing down) below this is written as exactly 0:
 * the spring only approaches 0, and its tail (values like 0.0001) would leave stretch keys that
 * change nothing but sit at the edge of every tolerance (Optimize, the renderers).
 */
const STRETCH_TAIL = 0.002;

let backend: PhysicsBackend = planckBackend;
/** Tests or a WebAssembly engine can swap the backend. */
export function setPhysicsBackend(b: PhysicsBackend): void { backend = b; }

const POSE_PROPS: PropName[] = ['x', 'y', 'rotation'];
const SQUASH_PROPS: PropName[] = ['stretch', 'stretchAngle'];
const usesStretch = (b: { squash: number; speedStretch: number }) => b.squash > 0 || b.speedStretch > 0;

// ---------- Big worlds run in a worker (state/physicsWorker.ts) ----------
//
// A world estimated to take longer than PHYSICS_INLINE_MS runs in a Web Worker when the editor has
// set a requester: `run` asks for it and meanwhile gives the last result it has; the answer is
// kept per input (`putPhysicsResult`) and the editor runs the generators again, which find it.
// Without a requester (tests, the showcases, Node) everything runs inline as before.

/** Worlds estimated to run in less than this (ms) run at once, inside the edit. */
export const PHYSICS_INLINE_MS = 30;

/**
 * About how long a world takes to run (ms), from measurements with planck (docs/physics.md →
 * Performance: 10 s with 20 bodies ≈ 45 ms, 50 ≈ 176 ms, 200 ≈ 0.7 s).
 */
export function physicsCost(project: Project, g: Generator): number {
  const s = physicsSettings(g);
  const n = s.bodies.filter((b) => !!findNode(project.nodes, b.id)).length;
  if (!n) return 0;
  const end = Math.min(g.to, project.duration), seconds = Math.max(0, end - physicsStart(s, end));
  return (seconds / 10) * (2 * n + 0.015 * n * n);
}

export interface PhysicsRequest { genId: string; key: string; project: Project; g: Generator }
let requester: ((r: PhysicsRequest) => void) | null = null;
/** Who runs big worlds elsewhere (the editor's worker). */
export function setPhysicsRequester(fn: ((r: PhysicsRequest) => void) | null): void { requester = fn; }

const results = new Map<string, { key: string; out: GenOutput[] }[]>();
let seq = 0;
const seqOf = new Map<string, number>();
const KEEP = 4;
/** A worker's answer for these inputs (then run the generators again). */
export function putPhysicsResult(genId: string, key: string, out: GenOutput[]): void {
  const list = (results.get(genId) ?? []).filter((e) => e.key !== key);
  list.push({ key, out });
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  results.set(genId, list);
  seqOf.set(genId, ++seq);
}
export const physicsHas = (genId: string, key: string): boolean => !!results.get(genId)?.some((e) => e.key === key);
const lastOut = (genId: string): GenOutput[] => { const l = results.get(genId); return l?.length ? l[l.length - 1].out : []; };
/** Forgets the worker's answers (tests). */
export function clearPhysicsResults(): void { results.clear(); seqOf.clear(); }

/** Runs a world now (the worker calls this too). */
export function runPhysicsNow(project: Project, g: Generator): GenOutput[] {
  const runs = simulate(project, g, backend);
  const out: GenOutput[] = [];
  for (const r of runs) out.push(...bodyKeys(project, g, r));
  return out;
}

const elsewhere = (project: Project, g: Generator) => !!requester && physicsCost(project, g) > PHYSICS_INLINE_MS;

/** What shapes a world's result (its settings, guides, bodies, force points and their parents). */
function inputKey(project: Project, g: Generator): string {
  const parts: unknown[] = [g, project.fps, project.duration, (project.guides ?? []).filter((x) => x.solid)];
  const s = physicsSettings(g);
  for (const b of [...s.bodies, ...s.forces]) {
    const n = findNode(project.nodes, b.id);
    if (!n) continue;
    parts.push(n);
    for (let a = parentOf(project.nodes, n.id); a; a = parentOf(project.nodes, a.id)) parts.push([a.id, a.base, a.anchor, a.tracks, a.geom.transform]);
  }
  return JSON.stringify(parts);
}

registerGenerator({
  kind: PHYSICS_KIND,
  rank: 4,
  writes(project, g) {
    const out: GenTarget[] = [];
    for (const b of physicsSettings(g).bodies) {
      // Obstacles keep their own keys: nothing is written on them.
      if (!findNode(project.nodes, b.id) || b.start === 'never') continue;
      for (const prop of [...POSE_PROPS, ...(usesStretch(b) ? SQUASH_PROPS : [])]) out.push({ nodeId: b.id, prop });
    }
    return out;
  },
  reads: () => [],
  cacheKey(project, g) {
    // Everything that shapes the result: settings, solid guides, the bodies (and what's inside
    // them: their shape), the force points, and the layers around them (their motion moves the
    // bodies' keys and the forces). A big world whose answer isn't back yet says which result
    // is shown meanwhile, so the next one is picked up when it comes.
    const key = inputKey(project, g);
    return elsewhere(project, g) && !physicsHas(g.id, key) ? `${key}#waiting${seqOf.get(g.id) ?? 0}` : key;
  },
  run(project, g) {
    if (!elsewhere(project, g)) return runPhysicsNow(project, g);
    const key = inputKey(project, g);
    const hit = results.get(g.id)?.find((e) => e.key === key);
    if (hit) return hit.out;
    // A copy: the project given is the edit's draft, changed after this.
    requester!({ genId: g.id, key, project: structuredClone(project), g: structuredClone(g) });
    return lastOut(g.id).filter((o) => !!findNode(project.nodes, o.nodeId));
  },
  seed(project, g, view) {
    // The keys a big world wrote are its result for the inputs they have.
    if (!elsewhere(view, g)) return;
    const key = inputKey(view, g);
    if (physicsHas(g.id, key)) return;
    const out: GenOutput[] = [];
    for (const b of physicsSettings(g).bodies) {
      const n = findNode(project.nodes, b.id);
      if (!n || b.start === 'never') continue;
      for (const prop of [...POSE_PROPS, ...(usesStretch(b) ? SQUASH_PROPS : [])]) out.push({ nodeId: b.id, prop, keys: (n.tracks[prop] ?? []).map((k) => ({ ...k })) });
    }
    putPhysicsResult(g.id, key, out);
  },
});

function parentOf(nodes: SceneNode[], id: string, parent: SceneNode | null = null): SceneNode | null {
  for (const n of nodes) {
    if (n.id === id) return parent;
    if (n.children) { const r = parentOf(n.children, id, n); if (r !== null) return r; }
  }
  return null;
}

/** The pose at time t (between steps: straight between them). */
function poseAt(poses: BodyPose[], start: number, t: number): BodyPose {
  const f = (t - start) / STEP, i = Math.max(0, Math.min(poses.length - 1, Math.floor(f)));
  const a = poses[i], b = poses[Math.min(poses.length - 1, i + 1)], u = Math.max(0, Math.min(1, f - i));
  return { t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, angle: a.angle + (b.angle - a.angle) * u, vx: a.vx + (b.vx - a.vx) * u, vy: a.vy + (b.vy - a.vy) * u };
}

/**
 * Go home with *Lands exactly*: over the last HOME_EASE s before the end (of the run, in its own
 * time), the pose is eased onto the place it went home to, so hits on the way can't leave it a
 * little off.
 */
function landHome(r: BodyRun, p: BodyPose, end: number): BodyPose {
  const b = r.settings;
  if (!(b.home > 0) || !b.homeExact || b.homeAt >= end) return p;
  const from = Math.max(b.homeAt, end - HOME_EASE), span = end - from;
  if (span <= 1e-9 || p.t <= from) return p;
  const u = Math.min(1, (p.t - from) / span), k = u * u * (3 - 2 * u);
  const angle0 = unwrapNear(r.angle0, p.angle);
  return { ...p, x: p.x + (r.origin.x - p.x) * k, y: p.y + (r.origin.y - p.y) * k, angle: p.angle + (angle0 - p.angle) * k, vx: p.vx * (1 - k), vy: p.vy * (1 - k) };
}

/** Squash or stretch on the artboard at t: amount and axis (unit vector), plus how far to move the pivot. */
function squashAt(r: BodyRun, p: BodyPose): { s: number; axis: Vec; shift: Vec } {
  const b = r.settings;
  let s = 0, axis: Vec = { x: 1, y: 0 }, shift: Vec = { x: 0, y: 0 };
  for (const im of r.impacts) {
    const tau = p.t - im.t;
    if (tau < -1e-9 || tau > 0.6) continue;
    const amp = -Math.min(0.8, b.squash * Math.min(1, im.dv / FULL_SQUASH_DV));
    if (-amp < MIN_SQUASH) continue;
    const v = amp * (1 + SQUASH_RECOVER * tau) * Math.exp(-SQUASH_RECOVER * Math.max(0, tau));
    if (Math.abs(v) < STRETCH_TAIL) continue;
    if (Math.abs(v) > Math.abs(s)) {
      s = v; axis = im.normal;
      // Squashed round the pivot, the side touching the surface comes away from it: move the
      // pivot towards the surface by as much, so it keeps touching.
      const h = support(r, p, im.normal);
      shift = { x: im.normal.x * -v * h, y: im.normal.y * -v * h };
    }
  }
  if (b.speedStretch > 0) {
    const speed = Math.hypot(p.vx, p.vy), sv = Math.min(1.5, (b.speedStretch * speed) / STRETCH_SPEED);
    if (sv >= STRETCH_TAIL && sv > Math.abs(s) && speed > 1e-6) { s = sv; axis = { x: p.vx / speed, y: p.vy / speed }; shift = { x: 0, y: 0 }; }
  }
  return { s: clampStretch(s), axis, shift };
}

/** How far the body reaches from its pivot in direction n, at this pose. */
function support(r: BodyRun, p: BodyPose, n: Vec): number {
  const turn = ((p.angle - r.angle0) * Math.PI) / 180, c = Math.cos(turn), si = Math.sin(turn);
  const rel = (q: Vec) => { const dx = q.x - r.origin.x, dy = q.y - r.origin.y; return { x: dx * c - dy * si, y: dx * si + dy * c }; };
  if (r.shape.kind === 'circle') { const q = rel(r.shape.centre); return Math.max(0, q.x * n.x + q.y * n.y + r.shape.radius); }
  return Math.max(0, ...r.shape.points.map((q) => { const v = rel(q); return v.x * n.x + v.y * n.y; }));
}

function bodyKeys(project: Project, g: Generator, r: BodyRun): GenOutput[] {
  if (r.start === null || !r.poses.length) return [];
  const node = findNode(project.nodes, r.id)!;
  const end = Math.min(g.to, project.duration);
  const fps = project.fps;
  const settings = physicsSettings(g);
  // Backwards: the whole world's window [w0, end] is mirrored (t → w0 + end − t), the same for
  // every layer, so hits still line up. Before its own start a layer is where physics took it
  // over (poseAt holds the first pose).
  const back = settings.backwards;
  const w0 = back ? Math.min(r.start, physicsStart(settings, end)) : r.start;
  const start = back ? w0 : r.start;
  const mirror = (t: number) => (back ? w0 + end - t : t);
  // Sample moments (in output time): every frame from the start, every event, and the end.
  const events = [...r.events, ...r.impacts.filter((i) => i.dv >= SHARP_HIT).map((i) => i.t)].filter((e) => e >= r.start! && e <= end).map(mirror);
  const times = new Set<number>([start, end, ...events]);
  for (let f = Math.ceil(start * fps - 1e-9); f / fps <= end + 1e-9; f++) times.add(f / fps);
  const ts = [...times].sort((a, b) => a - b);

  const stretchy = r.settings.squash > 0 || r.settings.speedStretch > 0;
  const samples: Record<string, Sample[]> = { x: [], y: [], rotation: [], stretch: [], stretchAngle: [] };
  let rot: number | undefined, sAngle: number | undefined;
  for (const t of ts) {
    // The pose physics had at the mirrored moment (squash and stretch too), shown at t.
    const p = landHome(r, poseAt(r.poses, r.start, mirror(t)), end);
    const sq = stretchy ? squashAt(r, p) : null;
    const pivot = sq ? { x: p.x + sq.shift.x, y: p.y + sq.shift.y } : { x: p.x, y: p.y };
    const q = toParentProps(project.nodes, node, t, pivot, p.angle, rot);
    rot = q.rotation;
    samples.x.push({ t, v: q.x }); samples.y.push({ t, v: q.y }); samples.rotation.push({ t, v: q.rotation });
    if (sq) {
      // The axis in the parent's coordinates; an axis has no front, so it unwraps by half turns.
      const Pi = invert(parentMatrix(project.nodes, node.id, t));
      const lx = Pi[0] * sq.axis.x + Pi[2] * sq.axis.y, ly = Pi[1] * sq.axis.x + Pi[3] * sq.axis.y;
      let a = (Math.atan2(ly, lx) * 180) / Math.PI;
      if (Math.abs(sq.s) < 1e-4 && sAngle !== undefined) a = sAngle; // no stretch: keep the direction still
      else if (sAngle !== undefined) a += Math.round((sAngle - a) / 180) * 180;
      sAngle = a;
      samples.stretch.push({ t, v: sq.s }); samples.stretchAngle.push({ t, v: a });
    }
  }

  // The layer's own keys up to the start (split exactly there), then the baked ones.
  const own: SceneNode = structuredClone({ ...node, children: undefined });
  splitNodeAt(own, start);
  const out: GenOutput[] = [];
  for (const prop of [...POSE_PROPS, ...(stretchy ? SQUASH_PROPS : [])]) {
    const baked = samplesToKeys(prop, samples[prop], { fps, events, idPrefix: `gen-${g.id}-${r.id}-${prop}` });
    const before = (own.tracks[prop] ?? []).filter((k) => k.time <= start + 1e-6);
    out.push({ nodeId: r.id, prop, keys: splice(before, baked, start) });
  }
  return out;
}

/** Own keys up to `start`, then the baked ones; the key at the start leaves with the baked easing. */
function splice(before: Keyframe[], baked: Keyframe[], start: number): Keyframe[] {
  if (!before.length) return baked;
  const keys = before.map((k) => ({ ...k }));
  const last = keys[keys.length - 1];
  // Played backwards, physics starts somewhere else than the layer was: jump there (the own key 1 ms before).
  if (Math.abs(last.time - start) < 1e-6 && baked.length && Math.abs(baked[0].time - start) < 1e-6 && JSON.stringify(last.value) !== JSON.stringify(baked[0].value)) {
    const prev = keys[keys.length - 2];
    if (!prev || prev.time < start - 2e-3) { last.time = start - 1e-3; return [...keys, ...baked]; }
    return [...keys.slice(0, -1), ...baked];
  }
  if (Math.abs(last.time - start) < 1e-6 && baked.length && Math.abs(baked[0].time - start) < 1e-6) {
    // Same moment: keep the own key (its incoming curve), leave with the baked easing.
    last.easing = baked[0].easing;
    if (baked[0].bezier) last.bezier = baked[0].bezier; else delete last.bezier;
    delete last.pathOut;
    return [...keys, ...baked.slice(1)];
  }
  return [...keys, ...baked.filter((k) => k.time > last.time + 1e-6)];
}

/** For tests and the Make editable of one layer: the keys physics writes for a body, as last run. */
export const _internal = { bodyKeys, squashAt, poseAt };
