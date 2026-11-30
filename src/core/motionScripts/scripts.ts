// The built-in motion scripts. Each works on the keys inside the range (the runner has put keys
// on both edges) and keeps every key outside it, with its id, as it was.

import { newId } from '../ids';
import { reduceTrack } from '../keyReduce';
import { positionAt, valueAt } from '../interpolate';
import type { Keyframe, PropName, SceneNode } from '../types';
import type { MotionInput, MotionResult, MotionScript, MotionTarget } from './types';
import { EDGE_EPS } from './run';

export type Values = MotionInput['values'];
export const num = (v: Values, key: string, d: number) => (typeof v[key] === 'number' && Number.isFinite(v[key]) ? (v[key] as number) : d);
export const str = (v: Values, key: string, d: string) => (typeof v[key] === 'string' ? (v[key] as string) : d);

/** Number tracks that have at least one key inside the range (colours, outlines and text are left alone). */
export function numberTracks(t: MotionTarget, start: number, end: number, only?: PropName[]): PropName[] {
  return (Object.entries(t.tracks) as [PropName, Keyframe[] | undefined][])
    .filter(([prop, keys]) => (!only || only.includes(prop)) && !!keys?.length && typeof keys[0].value === 'number' && keys.some((k) => k.time > start - EDGE_EPS && k.time < end + EDGE_EPS))
    .map(([prop]) => prop);
}

const before = (keys: Keyframe[], start: number) => keys.filter((k) => k.time <= start + EDGE_EPS);
const after = (keys: Keyframe[], end: number) => keys.filter((k) => k.time >= end - EDGE_EPS);

/** The value of a track at t, read the way the layer moves (X and Y along a curved path). */
export function sampler(node: SceneNode, prop: PropName): (t: number) => number {
  if (prop === 'x' || prop === 'y') return (t) => positionAt(node, t)[prop];
  const keys = node.tracks[prop]!;
  return (t) => valueAt(keys, t, 0) as number;
}

/** Times at every frame from start to end (both included). */
export function frames(start: number, end: number, fps: number): number[] {
  const out = [start];
  for (let f = Math.ceil(start * fps + 1e-6); f / fps < end - 1e-6; f++) out.push(f / fps);
  out.push(end);
  return out;
}

/** Simple seeded random numbers (0…1), so a preview is what Run makes. */
export function seeded(seed: number): () => number {
  let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

// ---------- Smooth motion ----------

export const smoothMotion: MotionScript = {
  id: 'smooth',
  name: 'Smooth motion',
  tip: 'Takes the shake out of hand-made motion (many keys, the Motion pencil, the Pose tool): every track inside the range is smoothed and kept with a few keys',
  settings: [
    { key: 'smoothing', label: 'Smoothing', kind: 'number', unit: '', min: 0, max: 100, default: 50, tip: 'How much to smooth: low takes out only jitter, high irons out whole wobbles' },
  ],
  run({ range: { start, end }, fps, targets, values }) {
    const sigma = 0.01 + (Math.max(0, Math.min(100, num(values, 'smoothing', 50))) / 100) * 0.15;
    const set: MotionResult['set'] = [];
    let tracks = 0;
    for (const t of targets) {
      for (const prop of numberTracks(t, start, end)) {
        const keys = t.tracks[prop]!;
        if (keys.filter((k) => k.time > start - EDGE_EPS && k.time < end + EDGE_EPS).length < 3) continue;
        const at = sampler(t.node, prop);
        // On frames (finer would leave keys between frames, which can't be seen).
        const ts = frames(start, end, fps);
        const raw = ts.map(at);
        // Gaussian smoothing over time; the two ends stay exactly where they were.
        const sm = ts.map((ti, i) => {
          if (i === 0 || i === ts.length - 1) return raw[i];
          let w = 0, s = 0;
          for (let j = 0; j < ts.length; j++) {
            const d = (ts[j] - ti) / sigma;
            if (d < -3 || d > 3) continue;
            const g = Math.exp(-0.5 * d * d);
            w += g; s += g * raw[j];
          }
          // Near the ends pull towards the fixed end values so the curve meets them smoothly.
          const edge = Math.min(ti - start, end - ti) / (3 * sigma);
          const v = s / w;
          return edge >= 1 ? v : raw[i] + (v - raw[i]) * edge;
        });
        const dense: Keyframe[] = ts.map((ti, i) => ({ id: newId('k'), time: ti, value: sm[i], easing: 'linear' }));
        const reduced = reduceTrack(dense, prop, fps, { within: 0.5, any: true }) ?? dense;
        const first = keys.find((k) => Math.abs(k.time - start) < EDGE_EPS);
        const last = keys.find((k) => Math.abs(k.time - end) < EDGE_EPS);
        // The edge keys keep their ids (an effect bar may own them); the last keeps its way out.
        if (first) reduced[0] = { ...reduced[0], id: first.id };
        if (last) reduced[reduced.length - 1] = { ...last, value: reduced[reduced.length - 1].value };
        const out = [...before(keys, start).filter((k) => k.time < start - EDGE_EPS), ...reduced.map((k, i) => { const c = { ...k }; delete c.pathIn; if (i < reduced.length - 1 || !last) delete c.pathOut; return c; }), ...after(keys, end).filter((k) => k.time > end + EDGE_EPS)];
        set.push({ id: t.id, prop, keys: out });
        tracks++;
      }
    }
    return { set, note: tracks ? `Smoothed ${tracks} track${tracks === 1 ? '' : 's'}` : 'Nothing to smooth here: it needs a few keys inside the range' };
  },
};

// ---------- Stagger ----------

export const stagger: MotionScript = {
  id: 'stagger',
  name: 'Stagger',
  tip: 'Starts each layer a little after the one before, so they move one after another instead of all at once',
  settings: [
    { key: 'gap', label: 'Gap', kind: 'number', unit: '', min: 0, max: 5, step: 0.05, default: 0.1, tip: 'Seconds between one layer and the next' },
    { key: 'order', label: 'Order', kind: 'choice', default: 'layers', tip: 'Which layer goes first', options: [
      { value: 'layers', label: 'Layers order' },
      { value: 'left', label: 'Left to right' },
      { value: 'top', label: 'Top to bottom' },
      { value: 'out', label: 'From the middle out' },
      { value: 'random', label: 'Random' },
    ] },
    { key: 'seed', label: 'Variation', kind: 'number', unit: '', min: 1, max: 999, default: 1, tip: 'Random order only: try another number for another order' },
  ],
  run({ range: { start, end }, targets, values }) {
    const gap = Math.max(0, num(values, 'gap', 0.1));
    const order = str(values, 'order', 'layers');
    let list = [...targets];
    if (order === 'left') list.sort((a, b) => a.at.x - b.at.x || a.order - b.order);
    else if (order === 'top') list.sort((a, b) => a.at.y - b.at.y || a.order - b.order);
    else if (order === 'out') {
      const cx = list.reduce((s, t) => s + t.at.x, 0) / (list.length || 1), cy = list.reduce((s, t) => s + t.at.y, 0) / (list.length || 1);
      list.sort((a, b) => Math.hypot(a.at.x - cx, a.at.y - cy) - Math.hypot(b.at.x - cx, b.at.y - cy) || a.order - b.order);
    } else if (order === 'random') {
      const r = seeded(num(values, 'seed', 1));
      list = list.map((t) => ({ t, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.t);
    }
    const set: MotionResult['set'] = [];
    let latest = 0, moved = 0;
    list.forEach((t, i) => {
      const delay = i * gap;
      if (delay <= 0) return;
      let any = false;
      for (const [prop, keys] of Object.entries(t.tracks) as [PropName, Keyframe[] | undefined][]) {
        if (!keys?.length || !keys.some((k) => k.time > start - EDGE_EPS && k.time < end + EDGE_EPS)) continue;
        // Everything from the range's start on moves later; the layer waits where it was.
        const at = keys.find((k) => Math.abs(k.time - start) < EDGE_EPS);
        const stay = keys.filter((k) => k.time < start - EDGE_EPS);
        const wait: Keyframe[] = at ? [{ ...at, id: newId('k'), easing: 'linear', ...(at.pathIn ? { pathIn: at.pathIn } : {}) }] : [];
        if (wait[0]) delete wait[0].pathOut;
        const later = keys.filter((k) => k.time > start - EDGE_EPS).map((k) => {
          const c = { ...k, time: k.time + delay };
          if (at && k.id === at.id) delete c.pathIn;
          return c;
        });
        set.push({ id: t.id, prop, keys: [...stay, ...wait, ...later] });
        latest = Math.max(latest, ...later.map((k) => k.time));
        any = true;
      }
      if (any) moved++;
    });
    return { set, duration: latest, note: moved ? `${moved + 1} layers one after another, ${gap} s apart` : 'Select two or more animated layers to stagger' };
  },
};

// ---------- Overshoot ----------

export const OVERSHOOT_PROPS: PropName[] = ['x', 'y', 'rotation', 'scale'];

export const overshoot: MotionScript = {
  id: 'overshoot',
  name: 'Overshoot',
  tip: 'Where something stops, it goes a little past and springs back, so the stop feels alive',
  settings: [
    { key: 'amount', label: 'Amount', kind: 'number', unit: '', min: 1, max: 60, default: 12, tip: 'How far past the stop, as a share (%) of the move that led there' },
    { key: 'bounces', label: 'Bounces', kind: 'number', unit: '', min: 1, max: 4, default: 1, tip: 'How many times it swings back and forth before it settles' },
    { key: 'settle', label: 'Settle', kind: 'number', unit: '', min: 0.05, max: 2, step: 0.05, default: 0.35, tip: 'Seconds it takes to come to rest' },
  ],
  run({ range: { start, end }, targets, values }) {
    const amount = num(values, 'amount', 12) / 100, bounces = Math.round(num(values, 'bounces', 1)), settle = num(values, 'settle', 0.35);
    const set: MotionResult['set'] = [];
    let stops = 0;
    for (const t of targets) {
      // Stops are found per layer at moments, so X and Y overshoot together (one motion path).
      const props = numberTracks(t, start, end, OVERSHOOT_PROPS);
      const stopTimes = new Map<number, Keyframe[]>();
      for (const prop of props) {
        const keys = t.tracks[prop]!;
        keys.forEach((k, i) => {
          if (i === 0 || k.time < start - EDGE_EPS || k.time > end + EDGE_EPS) return;
          const prev = keys[i - 1], next = keys[i + 1];
          const moved = Math.abs((k.value as number) - (prev.value as number)) > 1e-6 && prev.easing !== 'hold';
          const rests = !next || Math.abs((next.value as number) - (k.value as number)) < 1e-6 || k.easing === 'hold';
          if (moved && rests) stopTimes.set(Number(k.time.toFixed(6)), keys);
        });
      }
      if (!stopTimes.size) continue;
      for (const prop of props) {
        const keys = t.tracks[prop]!;
        const out: Keyframe[] = [];
        keys.forEach((k, i) => {
          out.push(k);
          if (!stopTimes.has(Number(k.time.toFixed(6))) || i === 0) return;
          const prev = keys[i - 1], next = keys[i + 1];
          const room = next ? next.time - k.time : Infinity;
          const len = Math.min(settle, room * 0.9);
          if (len < 0.03) return;
          const v = k.value as number, change = v - (prev.value as number);
          // A track that didn't move into this stop still gets keys at the same moments (holding).
          const swing = Math.abs(change) > 1e-6 && prev.easing !== 'hold' ? change * amount : 0;
          // Arrive on time and carry on past the stop, then swing back, smaller each time
          // (`bounces` swings, evenly spaced), and come to rest at `len`.
          const carry: Keyframe = { ...k, easing: 'easeOut' };
          delete carry.pathOut;
          out[out.length - 1] = carry;
          let amp = swing;
          for (let b = 0; b < bounces; b++) {
            out.push({ id: newId('k'), time: Number((k.time + (len * (b + 1)) / (bounces + 1)).toFixed(6)), value: v + amp, easing: 'easeInOut' });
            amp *= -0.4;
          }
          const rest: Keyframe = { ...k, id: newId('k'), time: Number((k.time + len).toFixed(6)), easing: k.easing === 'hold' ? 'hold' : 'linear', value: v };
          delete rest.pathIn;
          out.push(rest);
          if (prop === props[0]) stops++;
        });
        // Keys from overshoot that landed on the next key's moment would make a jump: keep the later.
        const clean = out.filter((k, j) => !(out[j + 1] && Math.abs(out[j + 1].time - k.time) < 1e-6));
        set.push({ id: t.id, prop, keys: clean });
      }
    }
    return { set, note: stops ? `Overshoot added at ${stops} stop${stops === 1 ? '' : 's'}` : 'No stops found: it needs something that moves and then stays still' };
  },
};

// ---------- On twos / threes ----------

export const onTwos: MotionScript = {
  id: 'on-twos',
  name: 'On twos',
  tip: 'Moves in little jumps, a new pose every 2 or 3 frames, like hand-drawn animation',
  settings: [
    { key: 'every', label: 'Every', kind: 'choice', default: '2', tip: 'A new pose every this many frames', options: [
      { value: '2', label: '2 frames' },
      { value: '3', label: '3 frames' },
      { value: '4', label: '4 frames' },
    ] },
  ],
  run({ range: { start, end }, fps, targets, values }) {
    const every = Math.max(2, parseInt(str(values, 'every', '2'), 10) || 2);
    const step = every / fps;
    const set: MotionResult['set'] = [];
    let tracks = 0;
    for (const t of targets) {
      for (const prop of numberTracks(t, start, end)) {
        const keys = t.tracks[prop]!;
        const at = sampler(t.node, prop);
        const steps: Keyframe[] = [];
        // (Each step from the start, not added up, so the times stay on frames: 6 decimals, like the playhead.)
        for (let i = 0, time = start; time < end - EDGE_EPS; i++, time = start + i * step) steps.push({ id: newId('k'), time: Number(time.toFixed(6)), value: at(time), easing: 'hold' });
        const last = keys.find((k) => Math.abs(k.time - end) < EDGE_EPS);
        const first = keys.find((k) => Math.abs(k.time - start) < EDGE_EPS);
        if (first && steps[0]) steps[0].id = first.id;
        // Copies: the layer's own keys are still read for the next track (X then Y along a curve).
        const out = [...keys.filter((k) => k.time < start - EDGE_EPS), ...steps, ...(last ? [last] : []), ...keys.filter((k) => k.time > end + EDGE_EPS)].map((k) => ({ ...k }));
        // Steps are straight jumps; the key on the end keeps its way out (the curve after the range).
        for (const k of out) {
          if (k.time >= start - EDGE_EPS && k.time < end - EDGE_EPS) { delete k.pathIn; delete k.pathOut; } else if (Math.abs(k.time - end) < EDGE_EPS) delete k.pathIn;
        }
        set.push({ id: t.id, prop, keys: out });
        tracks++;
      }
    }
    return { set, note: tracks ? `On ${every}s: a new pose every ${every} frames` : 'Nothing moves inside the range' };
  },
};

