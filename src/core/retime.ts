// Changing an animation in time as a whole: stretching or squeezing keyframes (their spacing stays
// in proportion), and loop tools: make the end flow back into the start, repeat, ping-pong.
// Everything works on a project in place (call it inside an edit).

import { EASING_BEZIERS, ease } from './easing';
import { splitEase } from './importAnim';
import type { Ease } from './importAnim';
import { valueAt } from './interpolate';
import { bezierPoint, curvedPositionAt, curvedSegments } from './motion';
import { newId } from './ids';
import { remapClips } from './clips';
import { setBaseValue, TIME_EPS } from './keyframes';
import type { KeyRef } from './multiKey';
import { walk } from './tree';
import type { Bezier, EasingName, Keyframe, Project, PropName, PropValue, SceneNode, Vec } from './types';

const t6 = (t: number) => Number(t.toFixed(6));
/** A cut: two keys this close make an (almost) instant jump. */
const JUMP = 0.001;
const clone = <T>(v: T): T => (typeof v === 'object' && v !== null ? JSON.parse(JSON.stringify(v)) : v);

/** Every track of the given layers (and what's inside them), or of the whole project. */
function eachTrack(p: Project, ids: string[] | null, fn: (n: SceneNode, prop: PropName, keys: Keyframe[]) => void): void {
  const visit = (list: SceneNode[], inside: boolean) => list.forEach((n) => {
    const on = inside || !ids || ids.includes(n.id);
    if (on) for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) if (keys?.length) fn(n, prop, keys);
    if (n.children) visit(n.children, on);
  });
  visit(p.nodes, false);
}

/**
 * Sorts a track and resolves keys that ended up on the same moment: the one that was later
 * before wins (it's what the animation showed at that moment). Returns the ids dropped.
 */
function settle(n: SceneNode, prop: PropName, order: Map<string, number>, jump = false): string[] {
  const keys = n.tracks[prop]!;
  keys.sort((a, b) => a.time - b.time || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const out: Keyframe[] = [];
  const dropped: string[] = [];
  for (const k of keys) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.time - k.time) < TIME_EPS) {
      // jump: where one repeat ends and the next starts on a different value, keep both (a cut).
      const before = out[out.length - 2];
      if (jump && JSON.stringify(last.value) !== JSON.stringify(k.value) && (!before || k.time - JUMP - before.time > TIME_EPS)) {
        last.time = t6(k.time - JUMP);
        out.push(k);
        continue;
      }
      dropped.push(last.id); out[out.length - 1] = k;
    } else out.push(k);
  }
  n.tracks[prop] = out;
  return dropped;
}

/** Removes effect references to keys that are gone. */
function pruneEffects(p: Project): void {
  walk(p.nodes, (n) => {
    if (!n.effects) return;
    n.effects = n.effects.map((c) => ({ ...c, keys: c.keys.filter((r) => n.tracks[r.prop]?.some((k) => k.id === r.keyId)) })).filter((c) => c.keys.length);
    if (!n.effects.length) delete n.effects;
  });
}

export interface ScaleResult {
  /** Keys that landed on another key of the same property and were merged into it. */
  merged: number;
  /** The latest key time afterwards. */
  end: number;
}

/**
 * Stretches (factor > 1) or squeezes keys around the moment `from`: a key at t moves to
 * from + (t − from) × factor, so their spacing stays in proportion.
 * refs: only these keys (null = all keys of `ids`, or of the whole project when ids is null).
 */
export function scaleKeys(p: Project, factor: number, from: number, refs: KeyRef[] | null, ids: string[] | null = null): ScaleResult {
  let merged = 0, end = 0;
  if (!(factor > 0) || !Number.isFinite(factor)) return { merged, end };
  const picked = refs ? new Set(refs.map((r) => `${r.nodeId}\u0000${r.prop}\u0000${r.keyId}`)) : null;
  eachTrack(p, refs ? null : ids, (n, prop, keys) => {
    const order = new Map(keys.map((k, i) => [k.id, i]));
    let touched = false;
    for (const k of keys) {
      if (picked && !picked.has(`${n.id}\u0000${prop}\u0000${k.id}`)) continue;
      k.time = Math.max(0, t6(from + (k.time - from) * factor));
      touched = true;
    }
    if (!touched) return;
    merged += settle(n, prop, order).length;
    for (const k of n.tracks[prop]!) end = Math.max(end, k.time);
  });
  if (merged) pruneEffects(p);
  return { merged, end };
}

/** Sets the project length; with `scale`, every key moves with it (same spacing, faster or slower). */
export function setLength(p: Project, seconds: number, scale: boolean): ScaleResult {
  const old = p.duration;
  if (!(seconds > 0)) return { merged: 0, end: 0 };
  p.duration = Math.min(600, seconds);
  if (!scale || !(old > 0)) { remapClips(p, (t) => t); return { merged: 0, end: 0 }; }
  const f = p.duration / old;
  remapClips(p, (t) => t * f);
  return scaleKeys(p, f, 0, null);
}

// ---------- Loops ----------

/** The value a track shows at time 0 (its first key's; a track holds its first value before it). */
const startKey = (keys: Keyframe[]) => keys[0];

/**
 * Makes the animation loop without a jump: every track gets a key at the end with the value it
 * starts with. Tracks of the given layers only, or all (ids null). Returns how many tracks changed.
 */
export function makeSeamless(p: Project, ids: string[] | null = null): number {
  const D = p.duration;
  let changed = 0;
  eachTrack(p, ids, (_n, _prop, keys) => {
    if (keys.length < 2) return; // one key: nothing moves
    const first = startKey(keys);
    const last = keys[keys.length - 1];
    const same = (a: PropValue, b: PropValue) => JSON.stringify(a) === JSON.stringify(b);
    if (Math.abs(last.time - D) < TIME_EPS) {
      if (same(last.value, first.value)) return;
      last.value = clone(first.value);
      if (first.pathIn) last.pathIn = clone(first.pathIn); else delete last.pathIn;
      changed++;
      return;
    }
    if (last.time > D) return;
    if (same(last.value, first.value)) return; // already ends where it starts (and holds after)
    const k: Keyframe = { id: newId('k'), time: t6(D), value: clone(first.value), easing: 'linear' };
    if (first.pathIn) k.pathIn = clone(first.pathIn);
    if (first.morphOffset) k.morphOffset = first.morphOffset;
    if (first.morphByIndex) k.morphByIndex = true;
    keys.push(k);
    changed++;
  });
  return changed;
}

/**
 * A track that holds still at the start or end of a cycle gets keys there, so each repeat holds
 * like the original instead of easing into the next one.
 */
function padCycle(keys: Keyframe[], c0: number, c1: number): void {
  if (keys.length < 2) return; // one key: it never changes
  const first = keys[0], last = keys[keys.length - 1];
  if (first.time > c0 + TIME_EPS) keys.unshift({ ...clone(first), id: newId('k'), time: t6(c0), easing: 'linear', pathIn: undefined, pathOut: undefined });
  if (last.time < c1 - TIME_EPS) keys.push({ ...clone(last), id: newId('k'), time: t6(c1), easing: 'linear', pathIn: undefined, pathOut: undefined });
}

/** Plays the whole animation `times` times in a row (the project gets that much longer). */
export function repeatAll(p: Project, times: number): void {
  const N = Math.max(1, Math.min(50, Math.round(times)));
  const D = p.duration;
  if (N === 1 || !(D > 0)) return;
  eachTrack(p, null, (n, prop, keys) => {
    padCycle(keys, 0, D);
    const cycle = keys.filter((k) => k.time <= D + TIME_EPS);
    const order = new Map<string, number>();
    const all: Keyframe[] = [...keys];
    keys.forEach((k, i) => order.set(k.id, i));
    for (let r = 1; r < N; r++) {
      for (const k of cycle) {
        const c: Keyframe = { ...clone(k), id: newId('k'), time: t6(k.time + r * D) };
        order.set(c.id, r * 1000 + cycle.indexOf(k));
        all.push(c);
      }
    }
    n.tracks[prop] = all;
    settle(n, prop, order, true);
  });
  p.duration = Math.min(600, D * N);
  pruneEffects(p);
}

/**
 * Repeats each of the given layers' animation (from its first to its last key) back to back
 * until the end of the project. A layer's properties repeat together.
 */
export function repeatToFill(p: Project, ids: string[]): number {
  let made = 0;
  const D = p.duration;
  for (const id of ids) {
    let lo = Infinity, hi = -Infinity;
    eachTrack(p, [id], (_n, _p, keys) => keys.forEach((k) => { lo = Math.min(lo, k.time); hi = Math.max(hi, k.time); }));
    const span = hi - lo;
    if (!(span > TIME_EPS)) continue;
    eachTrack(p, [id], (n, prop, keys) => {
      padCycle(keys, lo, hi);
      const cycle = keys.filter((k) => k.time >= lo - TIME_EPS && k.time <= hi + TIME_EPS);
      const order = new Map(keys.map((k, i) => [k.id, i]));
      for (let r = 1; lo + r * span <= D + TIME_EPS && r < 200; r++) {
        for (const k of cycle) {
          const t = k.time + r * span;
          if (t > D + TIME_EPS) continue;
          const c: Keyframe = { ...clone(k), id: newId('k'), time: t6(t) };
          order.set(c.id, r * 1000 + cycle.indexOf(k));
          keys.push(c);
          made++;
        }
      }
      settle(n, prop, order, true);
    });
  }
  return made;
}

/** The easing of a segment played backwards. */
export function reverseEasing(easing: EasingName, bezier?: Bezier): { easing: EasingName; bezier?: Bezier } {
  switch (easing) {
    case 'easeIn': return { easing: 'easeOut' };
    case 'easeOut': return { easing: 'easeIn' };
    case 'linear': case 'easeInOut': case 'hold': return { easing };  // (a reversed hold needs an extra key: see pingPong)
    default: {
      const b = easing === 'custom' && bezier ? bezier : EASING_BEZIERS[easing as 'backOut'];
      if (!b) return { easing: 'linear' };
      const r: Bezier = [1 - b[2], 1 - b[3], 1 - b[0], 1 - b[1]];
      return { easing: 'custom', bezier: r.map((x) => t6(x)) as Bezier };
    }
  }
}

/** Plays the animation forwards, then backwards (the project gets twice as long). */
export function pingPong(p: Project): void {
  const D = p.duration;
  if (!(D > 0)) return;
  eachTrack(p, null, (n, prop, keys) => {
    const fwd = keys.filter((k) => k.time <= D + TIME_EPS).sort((a, b) => a.time - b.time);
    if (!fwd.length) return;
    const back: Keyframe[] = [];
    // A mirrored key leaves towards the key that came before it, with that segment's easing reversed.
    for (let i = fwd.length - 1; i >= 0; i--) {
      const t = 2 * D - fwd[i].time;
      if (t <= D + TIME_EPS) continue; // the key at the turn is shared
      back.push(...mirrorKey(fwd[i], fwd[i - 1], t, newId('k')));
    }
    // The key at the turn now leaves backwards, towards the one before it.
    const turn = fwd[fwd.length - 1];
    if (Math.abs(turn.time - D) < TIME_EPS && fwd.length > 1) {
      // Only when nothing follows it on the way forwards (it's the last key).
      const prev = fwd[fwd.length - 2];
      const e = reverseEasing(prev.easing, prev.bezier);
      turn.easing = prev.easing === 'hold' ? 'linear' : e.easing;
      if (prev.easing === 'hold') back.push({ ...clone(prev), id: newId('k'), time: t6(D + JUMP), easing: 'hold', bezier: undefined, pathIn: undefined, pathOut: undefined });
      if (e.bezier) turn.bezier = e.bezier; else delete turn.bezier;
      if (turn.pathIn) turn.pathOut = clone(turn.pathIn); else delete turn.pathOut;
    }
    n.tracks[prop] = [...keys, ...back].sort((a, b) => a.time - b.time);
  });
  p.duration = Math.min(600, 2 * D);
}

/**
 * Key k played backwards, now at time t: it leaves towards the key that came before it (prev)
 * with that segment's easing reversed, and its motion path handles swap ends. A hold played
 * backwards jumps at the start of the segment, not the end: an extra key just after t.
 * Without prev it leaves linearly (the caller sets what follows).
 */
function mirrorKey(k: Keyframe, prev: Keyframe | undefined, t: number, id: string): Keyframe[] {
  const e = prev ? reverseEasing(prev.easing, prev.bezier) : { easing: 'linear' as EasingName };
  const c: Keyframe = { ...clone(k), id, time: t6(t), easing: e.easing };
  if (e.bezier) c.bezier = e.bezier; else delete c.bezier;
  const pin = k.pathIn, pout = k.pathOut;
  delete c.pathIn; delete c.pathOut;
  if (pout) c.pathIn = clone(pout);
  if (pin) c.pathOut = clone(pin);
  if (!prev || prev.easing !== 'hold') return [c];
  c.easing = 'linear';
  return [c, { ...clone(prev), id: newId('k'), time: t6(t + JUMP), easing: 'hold', bezier: undefined, pathIn: undefined, pathOut: undefined }];
}

/**
 * Play backwards: the animation of these layers (and what's inside them) from `a` to `b` plays
 * the other way round, in the same time. Keys there move to a + b − t (they keep their ids, so
 * effects stay on them) with their easings reversed, motion paths followed back and holds
 * jumping at the right moment. Every animated track gets keys at a and b first, so what's
 * outside the range doesn't change; where the two sides of an edge differ, the animation jumps
 * there. Returns how many tracks changed.
 */
export function reverseRange(p: Project, ids: string[], a: number, b: number): number {
  if (b - a < TIME_EPS) return 0;
  let changed = 0;
  const seen = new Set<SceneNode>();
  eachTrack(p, ids, (n) => {
    if (seen.has(n)) return;
    seen.add(n);
    splitNodeAt(n, a);
    splitNodeAt(n, b);
    for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) {
      if (!keys?.length) continue;
      // Keys at both edges (before the first key or after the last, the value just holds there).
      for (const t of [a, b]) {
        if (keys.some((k) => Math.abs(k.time - t) < TIME_EPS)) continue;
        const before = [...keys].reverse().find((k) => k.time < t);
        keys.push({ ...clone(before ?? keys[0]), id: newId('k'), time: t6(t), value: clone(valueAt(keys, t, keys[0].value)), easing: before?.easing === 'hold' ? 'hold' : 'linear', bezier: undefined, pathIn: undefined, pathOut: undefined });
        keys.sort((x, y) => x.time - y.time);
      }
      const inside = keys.filter((k) => k.time >= a - TIME_EPS && k.time <= b + TIME_EPS);
      if (inside.length < 2) continue;
      const outside = keys.filter((k) => !inside.includes(k));
      const first = inside[0], last = inside[inside.length - 1];
      // The ends swap. Where they differ, the old values stay just outside the range (a jump
      // there), so the motion before a and after b is exactly as it was.
      const differ = JSON.stringify(first.value) !== JSON.stringify(last.value);
      const out: Keyframe[] = [];
      if (differ && a > TIME_EPS) out.push({ ...clone(first), id: newId('k'), time: t6(a - JUMP), easing: 'linear', bezier: undefined, pathOut: undefined });
      for (let i = inside.length - 1; i >= 0; i--) out.push(...mirrorKey(inside[i], inside[i - 1], a + b - inside[i].time, inside[i].id));
      // The key now at b (the one that was at a) leaves as the old one at b did, or jumps to its value.
      const atB = out.find((k) => k.id === first.id)!;
      const leave = differ ? { ...clone(last), id: newId('k'), time: t6(b + JUMP), pathIn: undefined } : atB;
      if (differ) { atB.easing = 'linear'; delete atB.bezier; delete atB.pathOut; }
      leave.easing = last.easing;
      if (last.bezier) leave.bezier = clone(last.bezier); else delete leave.bezier;
      if (last.pathOut) leave.pathOut = clone(last.pathOut); else delete leave.pathOut;
      if (differ && b < p.duration - TIME_EPS) out.push(leave);
      n.tracks[prop] = [...outside, ...out].sort((x, y) => x.time - y.time);
      changed++;
    }
  });
  return changed;
}

// ---------- Cutting and trimming ----------

const reversed = (e: Ease): Ease => (e.easing === 'custom' && e.bezier ? { easing: 'custom', bezier: [1 - e.bezier[2], 1 - e.bezier[3], 1 - e.bezier[0], 1 - e.bezier[1]] } : e);

/**
 * A named easing over part of a segment (time fractions u0…u1) as a curve. menagori's named
 * easings are cubics, so with the curve's x handles at ⅓ and ⅔ the part is matched exactly
 * (a least-squares fit where a part spans the middle of ease in-out).
 */
function fitPart(e: Ease, u0: number, u1: number): Ease {
  const f0 = ease(e.easing, u0, e.bezier), f1 = ease(e.easing, u1, e.bezier);
  if (Math.abs(f1 - f0) < 1e-9) return { easing: 'linear' };
  let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
  for (let i = 1; i < 32; i++) {
    const t = i / 32;
    const y = (ease(e.easing, u0 + (u1 - u0) * t, e.bezier) - f0) / (f1 - f0) - t * t * t;
    const p = 3 * (1 - t) * (1 - t) * t, q = 3 * (1 - t) * t * t;
    a11 += p * p; a12 += p * q; a22 += q * q; b1 += p * y; b2 += q * y;
  }
  const det = a11 * a22 - a12 * a12;
  const y1 = (b1 * a22 - b2 * a12) / det, y2 = (a11 * b2 - a12 * b1) / det;
  return { easing: 'custom', bezier: [1 / 3, y1, 2 / 3, y2] };
}

/** The easing of the part of a segment before time fraction u. */
function headEase(e: Ease, u: number): Ease {
  if (e.easing === 'hold' || e.easing === 'linear') return e;
  if (e.easing === 'easeInOut' && Math.abs(u - 0.5) < 1e-9) return { easing: 'easeIn' };
  if (e.easing === 'custom') return e.bezier ? splitEase(e, u).ease : { easing: 'linear' };
  return fitPart(e, 0, u);
}

/** The easing of the part of a segment after time fraction u. */
function tailEase(e: Ease, u: number): Ease {
  if (e.easing === 'hold' || e.easing === 'linear') return e;
  if (e.easing === 'easeInOut' && Math.abs(u - 0.5) < 1e-9) return { easing: 'easeOut' };
  if (e.easing === 'custom') return e.bezier ? reversed(splitEase(reversed(e), 1 - u).ease) : { easing: 'linear' };
  return fitPart(e, u, 1);
}
const setEase = (k: Keyframe, e: Ease) => { k.easing = e.easing; if (e.bezier) k.bezier = e.bezier.map(t6) as Bezier; else delete k.bezier; };

/**
 * Puts a keyframe on every track of the node at time t (where t falls between two keys), so the
 * animation plays exactly as before: easings are split, and so are motion path curves.
 */
export function splitNodeAt(n: SceneNode, t: number): void {
  // Ease in-out is two cubics (in, then out): split it at its middle first, so every part is exact.
  for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) {
    if (!keys || keys.length < 2 || prop === 'y') continue;
    const i = keys.findIndex((k, j) => j < keys.length - 1 && t > k.time + TIME_EPS && t < keys[j + 1].time - TIME_EPS);
    if (i < 0 || keys[i].easing !== 'easeInOut') continue;
    const mid = (keys[i].time + keys[i + 1].time) / 2;
    if (Math.abs(mid - t) < TIME_EPS) continue;
    const onPath = prop === 'x' && curvedSegments(n).some((s) => s.k0 === keys[i]);
    splitTracksAt(n, mid, onPath ? ['x', 'y'] : [prop]);
  }
  splitTracksAt(n, t, null);
}

function splitTracksAt(n: SceneNode, t: number, only: PropName[] | null): void {
  // Positions on curved motion path segments, worked out before anything changes.
  const seg = curvedSegments(n).find((s) => t > s.t0 + TIME_EPS && t < s.t1 - TIME_EPS);
  const pos = seg ? curvedPositionAt(n, t) : null;
  for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) {
    if (!keys || keys.length < 2 || (only && !only.includes(prop))) continue;
    const i = keys.findIndex((k, j) => j < keys.length - 1 && t > k.time + TIME_EPS && t < keys[j + 1].time - TIME_EPS);
    if (i < 0) continue;
    const a = keys[i], b = keys[i + 1];
    const u = (t - a.time) / (b.time - a.time);
    const progress = ease(a.easing, u, a.bezier); // (before the easing is split below)
    const value = seg && pos && (prop === 'x' || prop === 'y') ? pos[prop] : valueAt(keys, t, a.value);
    const head = headEase(a, u);
    const tail = tailEase(a, u);
    const m: Keyframe = { id: newId('k'), time: t6(t), value: clone(value), easing: 'linear' };
    setEase(m, tail);
    setEase(a, head);
    if (a.morphByIndex) m.morphByIndex = true;
    // Motion path: split the curve where the layer is at t (speed follows the curve's length).
    if (prop === 'x' && seg && pos) {
      const s = curveParamAt(seg, progress);
      const L = (q: Vec, r: Vec) => ({ x: q.x + (r.x - q.x) * s, y: q.y + (r.y - q.y) * s });
      const p01 = L(seg.p0, seg.c1), p12 = L(seg.c1, seg.c2), p23 = L(seg.c2, seg.p3);
      const q0 = L(p01, p12), q1 = L(p12, p23);
      a.pathOut = { x: p01.x - seg.p0.x, y: p01.y - seg.p0.y };
      m.pathIn = { x: q0.x - pos.x, y: q0.y - pos.y };
      m.pathOut = { x: q1.x - pos.x, y: q1.y - pos.y };
      b.pathIn = { x: p23.x - seg.p3.x, y: p23.y - seg.p3.y };
    }
    keys.splice(i + 1, 0, m);
  }
}

/** Curve parameter at a fraction of a segment's length. */
function curveParamAt(s: ReturnType<typeof curvedSegments>[number], f: number): number {
  const N = 96;
  const lens = [0];
  let prev = bezierPoint(s, 0);
  for (let i = 1; i <= N; i++) { const q = bezierPoint(s, i / N); lens.push(lens[i - 1] + Math.hypot(q.x - prev.x, q.y - prev.y)); prev = q; }
  const want = f * lens[N];
  if (lens[N] < 1e-9) return f;
  let i = 1;
  while (i < N && lens[i] < want) i++;
  return (i - 1 + (want - lens[i - 1]) / ((lens[i] - lens[i - 1]) || 1)) / N;
}

function splitAllAt(p: Project, t: number): void {
  walk(p.nodes, (n) => splitNodeAt(n, t));
}

/**
 * Cuts the time from `a` to `b` out of the animation: what was at b now plays at a, and
 * everything later moves earlier. Where the two ends don't match, the animation jumps there.
 */
export function cutRange(p: Project, a: number, b: number): void {
  const D = p.duration;
  a = Math.max(0, Math.min(D, a)); b = Math.max(0, Math.min(D, b));
  if (b - a < TIME_EPS) return;
  if (b >= D - TIME_EPS) { trimEnd(p, a); return; }
  if (a <= TIME_EPS) { trimStart(p, b); return; }
  splitAllAt(p, a);
  splitAllAt(p, b);
  const gap = b - a;
  walk(p.nodes, (n) => {
    for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) {
      if (!keys?.length) continue;
      const order = new Map(keys.map((k, i) => [k.id, i]));
      // What shows at a and at b (a track holds its first and last values outside its keys).
      const atB = keys.filter((k) => k.time <= b + TIME_EPS).pop();
      let kept = keys.filter((k) => k.time <= a + TIME_EPS || k.time >= b - TIME_EPS);
      // A track that starts inside the cut: what it showed at b carries on from a.
      if (!keys.some((k) => Math.abs(k.time - b) < TIME_EPS) && atB && atB.time > a + TIME_EPS) kept.push({ ...atB, time: b });
      kept = kept.map((k) => (k.time >= b - TIME_EPS ? { ...k, time: t6(k.time - gap) } : k));
      // Where the two ends meet: the same value joins smoothly (one key); different values jump.
      const atCut = kept.filter((k) => Math.abs(k.time - a) < TIME_EPS);
      if (atCut.length === 2) {
        const [inK, outK] = atCut;
        if (JSON.stringify(inK.value) === JSON.stringify(outK.value)) {
          if (inK.pathIn) outK.pathIn = inK.pathIn; else delete outK.pathIn;
          kept = kept.filter((k) => k !== inK);
        } else { delete inK.pathOut; delete outK.pathIn; }
      }
      n.tracks[prop] = kept;
      settle(n, prop, order, true);
      if (n.tracks[prop]!.length === 0) delete n.tracks[prop];
    }
  });
  p.duration = t6(D - gap);
  remapClips(p, (t) => (t <= a ? t : t >= b ? t - gap : a));
  pruneEffects(p);
}

/** Keeps only the animation up to t (the project ends there). */
export function trimEnd(p: Project, t: number): void {
  if (!(t > TIME_EPS) || t >= p.duration) return;
  splitAllAt(p, t);
  walk(p.nodes, (n) => {
    for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) {
      if (!keys?.length) continue;
      let kept = keys.filter((k) => k.time <= t + TIME_EPS);
      // A cut right at the new end (a key a moment before): the end shows what came before the cut.
      const n2 = kept.length;
      if (n2 >= 2 && Math.abs(kept[n2 - 1].time - t) < TIME_EPS && t - kept[n2 - 2].time <= 2 * JUMP) kept = kept.slice(0, -1);
      // A track that only starts after t would show its first value: keep that, as the base.
      if (!kept.length) { setBaseValue(n, prop, keys[0].value); delete n.tracks[prop]; continue; }
      const last = kept[kept.length - 1];
      delete last.pathOut;
      n.tracks[prop] = kept;
    }
  });
  p.duration = t6(t);
  remapClips(p, (x) => x);
  pruneEffects(p);
}

/** Cuts off the animation before t: what played at t now plays at the start. */
export function trimStart(p: Project, t: number): void {
  if (!(t > TIME_EPS) || t >= p.duration) return;
  splitAllAt(p, t);
  walk(p.nodes, (n) => {
    for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) {
      if (!keys?.length) continue;
      const shown = keys.filter((k) => k.time <= t + TIME_EPS).pop();
      let kept = keys.filter((k) => k.time >= t - TIME_EPS);
      if (!kept.length) { setBaseValue(n, prop, keys[keys.length - 1].value); delete n.tracks[prop]; continue; }
      if (shown && Math.abs(kept[0].time - t) > TIME_EPS) kept = [{ ...shown, time: t, pathIn: undefined }, ...kept];
      delete kept[0].pathIn;
      n.tracks[prop] = kept.map((k) => ({ ...k, time: t6(Math.max(0, k.time - t)) }));
    }
  });
  p.duration = t6(p.duration - t);
  remapClips(p, (x) => x - t);
  pruneEffects(p);
}

/** Keeps only the animation from a to b. */
export function trimTo(p: Project, a: number, b: number): void {
  if (b - a < TIME_EPS) return;
  trimEnd(p, b);
  trimStart(p, a);
}

