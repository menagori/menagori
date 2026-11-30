// Motion check: looks over the animation for things that usually look wrong or are risky, each
// in plain words with a fix where one script does it (the Motion tool runs it on just that
// layer and stretch of time). Pure: reads the project (its own keys, not physics output).
//
// - pops: a sudden jump in speed at a key (Fix pops)
// - close keys: two keys less than a frame apart (Snap to frames)
// - leaves: a layer goes off the artboard and never comes back (Show only)
// - same stop: three or more layers stop moving on the very same frame (Stagger)
// - alike: layers that move exactly alike (Desync, or Stagger for simple moves)
// - loop jump: with the loop on, layers end somewhere else than they start (Make seamless)
// - flash: something big flashes light / dark more than 3 times a second (a seizure risk,
//   WCAG 2.3.1; Soften flashing calms it)

import { layerBoxes } from './contentBox';
import type { Box } from './contentBox';
import { toInputView } from './generators';
import { resolveProps, valueAt } from './interpolate';
import { popIndices } from './motionScripts/more';
import { walk } from './tree';
import type { Keyframe, Project, PropName, SceneNode } from './types';

export type FindingKind = 'pops' | 'close-keys' | 'leaves' | 'same-stop' | 'alike' | 'loop-jump' | 'flash';

export interface MotionFinding {
  kind: FindingKind;
  /** The layers it is about. */
  ids: string[];
  /** The stretch of time (seconds) it is about; a fix runs on exactly this. */
  start: number;
  end: number;
  /** What was found, in plain words. */
  text: string;
  /** 'warn': a risk (flashing); 'info': worth a look. */
  level: 'warn' | 'info';
  /** A motion script with these settings, or a command; none: only Show. */
  fix?: { label: string; script: string; values?: Record<string, number | boolean | string> } | { label: string; action: 'seamless' };
}

export interface CheckOptions {
  /** The animation plays in a loop (the editor's loop button): ends should meet starts. */
  loops?: boolean;
}

/** A pop counts when the speed changes by more than this share at a key (Fix pops' own default is gentler). */
const POP_LIMIT = 0.6;
const FLASH_STEP = 1 / 60;
/** WCAG: a flash is a pair of opposing changes in relative luminance of 10 % or more… */
const FLASH_DELTA = 0.1;
/** …and more than 3 in any one second is too many. */
const FLASHES_PER_S = 3;
/** Only things at least this share of the artboard count (WCAG's area rule, simply). */
const FLASH_AREA = 0.025;

/** A time on a whole frame (fix ranges start and end on frames, so no key lands between frames). */
const onFrame = (t: number, fps: number, round: (x: number) => number) => Number((round(t * fps + (round === Math.ceil ? -1e-6 : 1e-6)) / fps).toFixed(6));
const num = (keys?: Keyframe[]) => !!keys?.length && typeof keys[0].value === 'number';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sec = (t: number) => `${t.toFixed(2)} s`;

/** Layers with keys of their own (any depth), not hidden. */
function animated(p: Project): SceneNode[] {
  const out: SceneNode[] = [];
  walk(p.nodes, (n) => { if (!n.hidden && Object.values(n.tracks).some((k) => (k?.length ?? 0) >= 2)) out.push(n); });
  return out;
}

const hasHandles = (n: SceneNode) => [...(n.tracks.x ?? []), ...(n.tracks.y ?? [])].some((k) => k.pathIn || k.pathOut);

// ---------- Pops and close keys ----------

/** Keys on (nearly) every frame: baked or smoothed motion, where a speed change between two frames is no pop. */
function dense(keys: Keyframe[], fps: number): boolean {
  if (keys.length < 4) return false;
  const gaps = keys.slice(1).map((k, i) => k.time - keys[i].time).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] <= 2 / fps + 1e-6;
}

function pops(layers: SceneNode[], fps: number): MotionFinding[] {
  const out: MotionFinding[] = [];
  for (const n of layers) {
    const times: number[] = [], around: number[] = [];
    for (const [prop, keys] of Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]) {
      if (!num(keys) || ((prop === 'x' || prop === 'y') && hasHandles(n)) || dense(keys!, fps)) continue;
      for (const i of popIndices(keys!, POP_LIMIT)) { times.push(keys![i].time); around.push(keys![i - 1].time, keys![i + 1].time); }
    }
    if (!times.length) continue;
    const t0 = Math.min(...times), t1 = Math.max(...times);
    // The fix's range runs from the key before to the key after: its edges are keys, so nothing new is added there.
    out.push({
      kind: 'pops', ids: [n.id], start: Math.min(...around), end: Math.max(...around), level: 'info',
      text: `${n.name}: the speed jumps at ${plural(times.length, 'key')} (${sec(t0)}${times.length > 1 ? ` – ${sec(t1)}` : ''})`,
      fix: { label: 'Fix pops', script: 'fix-pops' },
    });
  }
  return out;
}

function closeKeys(p: Project, layers: SceneNode[]): MotionFinding[] {
  const frame = 1 / p.fps, out: MotionFinding[] = [];
  for (const n of layers) {
    const times: number[] = [], around: number[] = [];
    for (const keys of Object.values(n.tracks)) {
      keys?.forEach((k, i) => {
        const d = i ? k.time - keys[i - 1].time : Infinity;
        if (d > 1e-4 && d < frame - 1e-6) { times.push(k.time); around.push(keys[i - 2]?.time ?? 0, keys[i + 1]?.time ?? p.duration); }
      });
    }
    if (!times.length) continue;
    const t0 = Math.min(...times);
    // From the key before the pair to the key after it, so both keys of the pair can move.
    out.push({
      kind: 'close-keys', ids: [n.id], start: Math.min(...around), end: Math.max(...around), level: 'info',
      text: `${n.name}: ${plural(times.length, 'key')} less than a frame after the one before (at ${sec(t0)}); between frames they can't be seen`,
      fix: { label: 'Snap to frames', script: 'snap-frames', values: { every: 'frame' } },
    });
  }
  return out;
}

// ---------- Off the artboard, stops, alike, loops ----------

/** Moments every tenth of a second, and the end. */
function moments(p: Project, step = 0.1): number[] {
  const out: number[] = [];
  for (let t = 0; t < p.duration - 1e-6; t += step) out.push(Number(t.toFixed(4)));
  out.push(p.duration);
  return out;
}

const meets = (b: Box, p: Project) => b.x1 > 0 && b.y1 > 0 && b.x0 < p.width && b.y0 < p.height;

function leaves(p: Project, boxesAt: (t: number) => Map<string, Box>): MotionFinding[] {
  const tops = p.nodes.filter((n) => !n.hidden && Object.values(n.tracks).some((k) => (k?.length ?? 0) >= 2));
  if (!tops.length) return [];
  const ts = moments(p);
  const out: MotionFinding[] = [];
  for (const n of tops) {
    let lastIn = -1;
    ts.forEach((t) => { const b = boxesAt(t).get(n.id); if (b && meets(b, p)) lastIn = t; });
    const endBox = boxesAt(p.duration).get(n.id);
    if (lastIn < 0 || lastIn >= p.duration || (endBox && meets(endBox, p))) continue;
    out.push({ kind: 'leaves', ids: [n.id], start: lastIn, end: p.duration, level: 'info', text: `${n.name} goes off the artboard at ${sec(lastIn)} and doesn't come back: on purpose?` });
  }
  return out;
}

/** When a layer last changes: the latest key whose value differs from the one before. */
function lastChange(n: SceneNode): number | null {
  let t: number | null = null;
  for (const keys of Object.values(n.tracks)) {
    keys?.forEach((k, i) => { if (i && JSON.stringify(k.value) !== JSON.stringify(keys[i - 1].value)) t = Math.max(t ?? -1, k.time); });
  }
  return t;
}
const firstKey = (n: SceneNode) => Math.min(...Object.values(n.tracks).flatMap((k) => (k ?? []).map((x) => x.time)));

function sameStop(p: Project, layers: SceneNode[]): MotionFinding[] {
  const tops = layers.filter((n) => p.nodes.includes(n));
  const by = new Map<number, SceneNode[]>();
  for (const n of tops) {
    const t = lastChange(n);
    if (t === null || t < 0.05) continue;
    const f = Math.round(t * p.fps);
    by.set(f, [...(by.get(f) ?? []), n]);
  }
  const out: MotionFinding[] = [];
  for (const [f, list] of by) {
    if (list.length < 3) continue;
    out.push({
      kind: 'same-stop', ids: list.map((n) => n.id), start: Math.min(...list.map(firstKey)), end: p.duration, level: 'info',
      text: `${list.length} layers stop on exactly the same frame (${sec(f / p.fps)}): a little staggering feels more natural`,
      fix: { label: 'Stagger', script: 'stagger', values: { gap: 0.06, order: 'left' } },
    });
  }
  return out;
}

/** A layer's motion with where it is taken out: times, changes from the first value, easings. */
function signature(n: SceneNode): string | null {
  const parts: string[] = [];
  for (const [prop, keys] of (Object.entries(n.tracks) as [PropName, Keyframe[] | undefined][]).sort(([a], [b]) => a.localeCompare(b))) {
    if (!keys || keys.length < 2) continue;
    const v0 = keys[0].value;
    const rel = keys.map((k) => [k.time.toFixed(3), typeof k.value === 'number' && typeof v0 === 'number' ? (k.value - v0).toFixed(2) : JSON.stringify(k.value), k.easing, k.bezier?.join(',') ?? '']);
    if (rel.every((r) => r[1] === rel[0][1])) continue;
    parts.push(`${prop}:${JSON.stringify(rel)}`);
  }
  return parts.length ? parts.join('|') : null;
}

function alike(p: Project, layers: SceneNode[]): MotionFinding[] {
  const groups = new Map<string, SceneNode[]>();
  for (const n of layers) { const s = signature(n); if (s) groups.set(s, [...(groups.get(s) ?? []), n]); }
  const out: MotionFinding[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const times = list.flatMap((n) => Object.values(n.tracks).flatMap((k) => (k ?? []).map((x) => x.time)));
    const t0 = Math.min(...times), t1 = Math.max(...times);
    const inner = list.some((n) => Object.values(n.tracks).some((k) => (k?.length ?? 0) >= 3));
    const names = list.slice(0, 3).map((n) => n.name).join(', ') + (list.length > 3 ? '…' : '');
    out.push({
      kind: 'alike', ids: list.map((n) => n.id), start: t0, end: inner ? t1 : p.duration, level: 'info',
      text: `${list.length} layers move exactly alike (${names}): small differences make them feel alive`,
      fix: inner ? { label: 'Desync', script: 'desync' } : { label: 'Stagger', script: 'stagger', values: { gap: 0.08, order: 'random' } },
    });
  }
  return out;
}

function loopJump(p: Project, layers: SceneNode[]): MotionFinding[] {
  const ids: string[] = [];
  for (const n of layers) {
    const a = resolveProps(n, 0) as unknown as Record<string, unknown>, b = resolveProps(n, p.duration) as unknown as Record<string, unknown>;
    const props = Object.keys(n.tracks).filter((k) => (n.tracks[k as PropName]?.length ?? 0) >= 2);
    if (props.some((k) => (typeof a[k] === 'number' ? Math.abs((a[k] as number) - (b[k] as number)) > 0.5 : JSON.stringify(a[k]) !== JSON.stringify(b[k])))) ids.push(n.id);
  }
  if (!ids.length) return [];
  return [{ kind: 'loop-jump', ids, start: 0, end: p.duration, level: 'info', text: `The animation loops, but ${plural(ids.length, 'layer')} end${ids.length === 1 ? 's' : ''} somewhere else than ${ids.length === 1 ? 'it starts' : 'they start'}: ${ids.length === 1 ? 'it jumps' : 'they jump'} at the loop`, fix: { label: 'Make seamless', action: 'seamless' } }];
}

// ---------- Flashing ----------

/** sRGB relative luminance (0…1) of a #rgb / #rrggbb colour, or null. */
export function luminance(color: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const ch = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/**
 * How many flashes (pairs of opposing changes of at least FLASH_DELTA) a luminance series makes in
 * its busiest second, and when that second starts.
 */
export function busiestFlashes(lum: number[], step: number): { flashes: number; at: number; first: number; last: number } {
  const turns: number[] = [];
  let ref = lum[0], dir = 0;
  lum.forEach((v, i) => {
    const d = v - ref;
    if (Math.abs(d) >= FLASH_DELTA && Math.sign(d) !== dir) { if (dir !== 0) turns.push(i * step); dir = Math.sign(d); ref = v; }
    else if ((dir > 0 && v > ref) || (dir < 0 && v < ref)) ref = v;
  });
  let best = { flashes: 0, at: 0, first: turns[0] ?? 0, last: turns[turns.length - 1] ?? 0 };
  for (let i = 0, j = 0; i < turns.length; i++) {
    while (turns[i] - turns[j] > 1) j++;
    const f = (i - j + 1) / 2;
    if (f > best.flashes) best = { ...best, flashes: f, at: turns[j] };
  }
  return best;
}

function flashes(p: Project, boxesAt: (t: number) => Map<string, Box>): MotionFinding[] {
  const bg = luminance(p.background) ?? 1;
  const art = p.width * p.height;
  const steps = Math.min(3600, Math.round(p.duration / FLASH_STEP));
  const out: MotionFinding[] = [];
  const visit = (nodes: SceneNode[], parents: SceneNode[]) => {
    for (const n of nodes) {
      if (n.hidden) continue;
      if (n.children?.length) { visit(n.children, [...parents, n]); continue; }
      const chain = [...parents, n];
      // Only what changes its look over time: opacity, fading or colour keys on it or a group it is in.
      if (!chain.some((c) => ['opacity', 'fillOpacity', 'fill', 'stroke'].some((k) => (c.tracks[k as PropName]?.length ?? 0) >= 2))) continue;
      const lum: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = i * FLASH_STEP;
        const own = resolveProps(n, t);
        const a = chain.reduce((s, c) => s * (c === n ? own.opacity : (valueAt(c.tracks.opacity, t, c.base.opacity) as number)), 1) * (own.fill !== 'none' ? own.fillOpacity : 1);
        const l = luminance(own.fill !== 'none' ? own.fill : own.stroke);
        lum.push(l === null ? bg : bg * (1 - a) + l * a);
      }
      const busy = busiestFlashes(lum, FLASH_STEP);
      if (busy.flashes <= FLASHES_PER_S) continue;
      const b = boxesAt(Math.min(p.duration, busy.at + 0.5)).get(n.id) ?? boxesAt(busy.at).get(n.id);
      if (!b || ((b.x1 - b.x0) * (b.y1 - b.y0)) / art < FLASH_AREA) continue;
      out.push({
        // The fix covers all of its flashing, from the first change to the last (and a little more).
        kind: 'flash', ids: [n.id], start: onFrame(Math.max(0, busy.first - 0.2), p.fps, Math.floor), end: onFrame(Math.min(p.duration, busy.last + 0.2), p.fps, Math.ceil), level: 'warn',
        text: `${n.name} flashes ${Math.floor(busy.flashes)} times a second around ${sec(busy.at)}. Fast flashing can cause seizures: keep it to 3 a second or fewer, or make it softer`,
        fix: { label: 'Soften', script: 'soften-flashing' },
      });
    }
  };
  visit(p.nodes, []);
  return out;
}

/** Only the flashing check (the Export window warns with it). */
export function flashFindings(project: Project): MotionFinding[] {
  if (project.mode === 'still' || project.duration <= 0) return [];
  const cache = new Map<number, Map<string, Box>>();
  return flashes(project, (t) => { let m = cache.get(t); if (!m) { m = layerBoxes(project, t); cache.set(t, m); } return m; });
}

/** Everything the check finds, risks first. */
export function checkMotion(project: Project, opts: CheckOptions = {}): MotionFinding[] {
  if (project.mode === 'still') return [];
  // The user's own keys (physics output is made by physics; its bounces are meant to pop).
  const p = structuredClone(project);
  toInputView(p);
  const layers = animated(p);
  if (!layers.length) return [];
  const cache = new Map<number, Map<string, Box>>();
  const boxesAt = (t: number) => { let m = cache.get(t); if (!m) { m = layerBoxes(project, t); cache.set(t, m); } return m; };
  const all = [
    ...flashes(p, boxesAt),
    ...pops(layers, p.fps),
    ...closeKeys(p, layers),
    ...sameStop(p, layers),
    ...alike(p, layers),
    ...(opts.loops ? loopJump(p, layers) : []),
    ...leaves(p, boxesAt),
  ];
  return all;
}
