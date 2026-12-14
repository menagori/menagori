// Custom motion scripts: what goes into the sandbox (plain data) and what comes back. Nothing a
// script returns is trusted: `cleanMotionResult` rebuilds a MotionResult from known fields only,
// or refuses the whole result naming the entry (like core/polish/validate.ts for polish).
// See docs/motion-scripts.md → Custom motion scripts.

import { EASINGS } from '../easing';
import { reduceTrack, DEFAULT_CLOSENESS } from '../keyReduce';
import { COLOR_PROPS, NUMERIC_PROPS } from '../types';
import type { Bezier, EasingName, Keyframe, PropName } from '../types';
import type { MotionInput, MotionResult } from './types';

/** Keys per track, tracks per result, keys in all. */
const MAX_KEYS = 5000, MAX_TRACKS = 1000, MAX_ALL_KEYS = 200_000;
const MAX_VALUE = 1e7, MAX_TIME = 3600;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const EASING_IDS = new Set<string>(EASINGS.map((e) => e.id));
/** Colours a key may hold: #rgb … #rrggbbaa, rgb() / rgba(), or none. */
const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\)|none)$/i;

/** The input as the sandbox gets it: plain data, no layer trees. */
export interface SandboxMotionInput {
  range: { start: number; end: number };
  fps: number;
  duration: number;
  values: Record<string, number | boolean | string>;
  targets: { id: string; name: string; type: string; order: number; at: { x: number; y: number }; parent: number[]; anchor: { x: number; y: number }; base: Record<string, unknown>; tracks: Record<string, Keyframe[]>; box?: { x: number; y: number; width: number; height: number } }[];
}

/**
 * A motion input as plain data for the sandbox (each layer's own tracks, split at the range's
 * edges; no children, outlines or images). `boxes`: where each layer's drawing is on the artboard
 * at the range's start (core/contentBox.ts `layerBoxes`), so a script can tell layers apart by
 * place (pieces of one shape share its pivot).
 */
export function toSandboxInput(input: MotionInput, boxes?: Map<string, { x0: number; y0: number; x1: number; y1: number }>): SandboxMotionInput {
  const plain = (keys: Keyframe[]) => keys.map((k) => ({ id: k.id, time: k.time, value: k.value, easing: k.easing, ...(k.bezier ? { bezier: k.bezier } : {}), ...(k.pathIn ? { pathIn: k.pathIn } : {}), ...(k.pathOut ? { pathOut: k.pathOut } : {}) }));
  return {
    range: { ...input.range }, fps: input.fps, duration: input.duration, values: { ...input.values },
    targets: input.targets.map((t) => {
      const tracks: Record<string, Keyframe[]> = {};
      for (const [prop, keys] of Object.entries(t.tracks) as [PropName, Keyframe[] | undefined][]) if (keys?.length && prop !== 'shape' && prop !== 'pathData') tracks[prop] = plain(keys);
      const base: Record<string, unknown> = {};
      for (const p of [...NUMERIC_PROPS, ...COLOR_PROPS]) { const v = (t.node.base as unknown as Record<string, unknown>)[p]; if (typeof v === 'number' || typeof v === 'string') base[p] = v; }
      const b = boxes?.get(t.id);
      return { id: t.id, name: t.name, type: t.node.type, order: t.order, at: { ...t.at }, parent: [...t.parent], anchor: { ...t.node.anchor }, base, tracks, ...(b ? { box: { x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 } } : {}) };
    }),
  };
}

type Out<T> = { ok: true; value: T } | { ok: false; error: string };

/** What a script may set: numbers, and colours as colour text. Outlines and path data are left to built-in scripts. */
const NUMERIC = new Set<string>(NUMERIC_PROPS), COLOURS = new Set<string>(COLOR_PROPS);

function key(v: unknown, prop: PropName, where: string, n: number): Out<Keyframe> {
  if (!isObj(v)) return { ok: false, error: `${where}: a key must be { time, value, easing }` };
  if (!num(v.time) || v.time < 0 || v.time > MAX_TIME) return { ok: false, error: `${where}: time must be seconds from 0 to ${MAX_TIME}` };
  let value: number | string;
  if (NUMERIC.has(prop)) {
    if (!num(v.value) || Math.abs(v.value) > MAX_VALUE) return { ok: false, error: `${where}: ${prop} needs a number` };
    value = v.value;
  } else {
    if (typeof v.value !== 'string' || !COLOUR.test(v.value.trim())) return { ok: false, error: `${where}: ${prop} needs a colour such as '#ff8800'` };
    value = v.value.trim();
  }
  const easing = typeof v.easing === 'string' && EASING_IDS.has(v.easing) ? (v.easing as EasingName) : v.easing === undefined ? 'easeInOut' : null;
  if (!easing) return { ok: false, error: `${where}: easing must be one of ${[...EASING_IDS].join(', ')}` };
  const out: Keyframe = { id: typeof v.id === 'string' && v.id.length <= 60 ? v.id : `m${n}`, time: v.time, value, easing };
  if (easing === 'custom') {
    const b = v.bezier;
    if (!Array.isArray(b) || b.length !== 4 || !b.every(num)) return { ok: false, error: `${where}: a custom easing needs bezier: [x1, y1, x2, y2]` };
    out.bezier = [Math.min(1, Math.max(0, b[0])), b[1], Math.min(1, Math.max(0, b[2])), b[3]] as Bezier;
  }
  // Curved motion path handles, on X only (where menagori keeps them), carried as they came.
  if (prop === 'x') for (const h of ['pathIn', 'pathOut'] as const) {
    const p = v[h];
    if (isObj(p) && num(p.x) && num(p.y) && Math.abs(p.x) < MAX_VALUE && Math.abs(p.y) < MAX_VALUE) out[h] = { x: p.x, y: p.y };
  }
  return { ok: true, value: out };
}

/**
 * A result from the sandbox, checked against the input it was given: only its targets, known
 * properties, finite values in range, at most 5,000 keys a track and 200,000 in all. Tracks marked
 * `fewer` keep only the keys needed inside the range (`fewerInside`).
 */
export function cleanMotionResult(raw: unknown, input: { range: { start: number; end: number }; fps: number; targets: { id: string }[] }): Out<MotionResult> {
  if (raw === null || raw === undefined) return { ok: true, value: { set: [] } };
  if (!isObj(raw)) return { ok: false, error: 'run() must return a result (h.result()).' };
  const ids = new Set(input.targets.map((t) => t.id));
  const list = raw.set === undefined ? [] : raw.set;
  if (!Array.isArray(list)) return { ok: false, error: 'set must be a list of { id, prop, keys }.' };
  if (list.length > MAX_TRACKS) return { ok: false, error: `Too many tracks (at most ${MAX_TRACKS}).` };
  const set: MotionResult['set'] = [];
  let all = 0;
  for (const [i, e] of list.entries()) {
    const where = `set[${i}]`;
    if (!isObj(e) || typeof e.id !== 'string' || typeof e.prop !== 'string' || !Array.isArray(e.keys)) return { ok: false, error: `${where}: must be { id, prop, keys }` };
    if (!ids.has(e.id)) return { ok: false, error: `${where}: ${e.id} is not one of the layers it was given` };
    const prop = e.prop as PropName;
    if (!NUMERIC.has(prop) && !COLOURS.has(prop)) return { ok: false, error: `${where}: menagori has no property “${e.prop}” a script can set (${[...NUMERIC, ...COLOURS].join(', ')})` };
    if (e.keys.length > MAX_KEYS) return { ok: false, error: `${where}: too many keys (at most ${MAX_KEYS.toLocaleString('en')} a track)` };
    all += e.keys.length;
    if (all > MAX_ALL_KEYS) return { ok: false, error: `Too many keys (at most ${MAX_ALL_KEYS.toLocaleString('en')} in all)` };
    const keys: Keyframe[] = [];
    for (const [j, k] of e.keys.entries()) {
      const r = key(k, prop, `${where}.keys[${j}]`, j);
      if (!r.ok) return r;
      keys.push(r.value);
    }
    keys.sort((a, b) => a.time - b.time);
    set.push({ id: e.id, prop, keys: e.fewer === true ? fewerInside(keys, prop, input.fps, input.range) : keys });
  }
  const out: MotionResult = { set };
  if (raw.duration !== undefined && raw.duration !== null) {
    if (!num(raw.duration) || raw.duration <= 0 || raw.duration > MAX_TIME) return { ok: false, error: `duration must be seconds up to ${MAX_TIME}` };
    out.duration = raw.duration;
  }
  if (typeof raw.note === 'string' && raw.note.trim()) out.note = raw.note.trim().slice(0, 300);
  return { ok: true, value: out };
}

/**
 * Only the keys needed to look the same (Fewer keyframes' closeness), inside the range: keys
 * outside it and on its edges stay as they are.
 */
export function fewerInside(keys: Keyframe[], prop: PropName, fps: number, range: { start: number; end: number }): Keyframe[] {
  const eps = 1e-4;
  const before = keys.filter((k) => k.time < range.start - eps), after = keys.filter((k) => k.time > range.end + eps);
  const inside = keys.filter((k) => k.time >= range.start - eps && k.time <= range.end + eps);
  const fewer = inside.length >= 3 ? reduceTrack(inside, prop, fps, { within: DEFAULT_CLOSENESS, any: true }) : null;
  return [...before, ...(fewer ?? inside), ...after];
}
