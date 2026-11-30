// More built-in motion scripts (Phase 3): tidy-ups (Fix pops, Snap to frames, Even speed, Fewer
// keyframes), feel-alive (Anticipation, Arcs, Exaggerate, Moving hold) and many layers (Mirror
// motion, Desync). As in scripts.ts: keys outside the range are kept as they came, with their
// ids; the keys on the range's edges stay where they are unless a script says otherwise.

import { ease } from '../easing';
import { newId } from '../ids';
import { reduceTrack } from '../keyReduce';
import { positionAt } from '../interpolate';
import type { Bezier, Keyframe, PropName, Vec } from '../types';
import { EDGE_EPS } from './run';
import { num, numberTracks, sampler, seeded, str, OVERSHOOT_PROPS } from './scripts';
import type { MotionResult, MotionScript, MotionTarget } from './types';

const inRange = (t: number, start: number, end: number) => t > start - EDGE_EPS && t < end + EDGE_EPS;
const strictlyInside = (t: number, start: number, end: number) => t > start + EDGE_EPS && t < end - EDGE_EPS;
const copy = (keys: Keyframe[]) => keys.map((k) => ({ ...k }));
const r6 = (t: number) => Number(t.toFixed(6));
const hasHandles = (keys: Keyframe[]) => keys.some((k) => k.pathIn || k.pathOut);

/** Slope of an easing at its start (u = 0) and end (u = 1), as progress per time share. */
function easeSlopes(k: Keyframe): { s0: number; s1: number } {
  if (k.easing === 'hold') return { s0: 0, s1: 0 };
  const h = 1e-3;
  return { s0: ease(k.easing, h, k.bezier) / h, s1: (1 - ease(k.easing, 1 - h, k.bezier)) / h };
}

/** A custom easing with these start and end slopes (time handles at 1/3 and 2/3), kept sane. */
function bezierWithSlopes(s0: number, s1: number): Bezier {
  const c = (v: number) => Math.round(Math.max(-20, Math.min(20, v)) * 1000) / 1000;
  return [0.333, c(s0 / 3), 0.667, c(1 - s1 / 3)];
}

// ---------- Fix pops ----------

/**
 * The keys (indexes, never the first or last) where a number track's speed jumps: the speed
 * arriving and the speed leaving (from the easings' slopes) differ by more than `limit` of the
 * faster one. Holds and two keys on one moment are left out.
 */
export function popIndices(keys: Keyframe[], limit: number): number[] {
  const out: number[] = [];
  // Slow moments don't count: at the top of a smooth swing the speed turns round between two
  // keys a frame apart, which is no pop. Speeds under a quarter of the track's fastest are left.
  let fastest = 0;
  for (let i = 1; i < keys.length; i++) {
    const dt = keys[i].time - keys[i - 1].time;
    if (dt > 1e-6 && typeof keys[i].value === 'number') fastest = Math.max(fastest, Math.abs((keys[i].value as number) - (keys[i - 1].value as number)) / dt);
  }
  for (let i = 1; i < keys.length - 1; i++) {
    const a = keys[i - 1], k = keys[i], b = keys[i + 1];
    if (typeof k.value !== 'number' || a.easing === 'hold' || k.easing === 'hold') continue;
    const T1 = k.time - a.time, T2 = b.time - k.time;
    if (T1 < 1e-6 || T2 < 1e-6) continue;
    const D1 = (k.value as number) - (a.value as number), D2 = (b.value as number) - (k.value as number);
    const vIn = (D1 / T1) * easeSlopes(a).s1, vOut = (D2 / T2) * easeSlopes(k).s0;
    const top = Math.max(Math.abs(vIn), Math.abs(vOut));
    if (top > 1e-9 && top >= 0.25 * fastest && Math.abs(vIn - vOut) / top > limit) out.push(i);
  }
  return out;
}

export const fixPops: MotionScript = {
  id: 'fix-pops',
  name: 'Fix pops',
  tip: 'Finds keys where the speed jumps (a sudden start, stop or change of speed) and smooths the speed through them, so the motion flows',
  settings: [
    { key: 'sharper', label: 'Only jumps over', kind: 'number', unit: '', min: 5, max: 100, default: 35, tip: 'How big a jump in speed counts, as a share (%) of the faster side: low fixes small hitches too, high only real pops' },
  ],
  run({ range: { start, end }, targets, values }) {
    const limit = num(values, 'sharper', 35) / 100;
    const set: MotionResult['set'] = [];
    let fixed = 0;
    for (const t of targets) {
      for (const prop of numberTracks(t, start, end)) {
        const keys = copy(t.tracks[prop]!);
        // Motion path curves: their speed is along the curve, not per track.
        if ((prop === 'x' || prop === 'y') && (hasHandles(keys) || hasHandles(t.tracks[prop === 'x' ? 'y' : 'x'] ?? []))) continue;
        let any = false;
        for (const i of popIndices(keys, limit)) {
          const a = keys[i - 1], k = keys[i], b = keys[i + 1];
          if (!strictlyInside(k.time, start, end)) continue;
          const T1 = k.time - a.time, T2 = b.time - k.time;
          const D1 = (k.value as number) - (a.value as number), D2 = (b.value as number) - (k.value as number);
          // The speed through the key: the average move around it, or 0 where it turns back or rests.
          const v = D1 * D2 > 0 ? (D1 + D2) / (T1 + T2) : 0;
          if (Math.abs(D1) > 1e-9) { a.bezier = bezierWithSlopes(easeSlopes(a).s0, (v * T1) / D1); a.easing = 'custom'; }
          if (Math.abs(D2) > 1e-9) { k.bezier = bezierWithSlopes((v * T2) / D2, easeSlopes(k).s1); k.easing = 'custom'; }
          any = true; fixed++;
        }
        if (any) set.push({ id: t.id, prop, keys });
      }
    }
    return { set, note: fixed ? `Smoothed ${fixed} pop${fixed === 1 ? '' : 's'}` : 'No pops here: the speed doesn’t jump at any key' };
  },
};

// ---------- Snap to frames ----------

export const snapKeys: MotionScript = {
  id: 'snap-frames',
  name: 'Snap to frames',
  tip: 'Moves keys onto whole frames, or onto a beat (every 1/12, 1/8 or 1/4 s), so timing lines up',
  settings: [
    { key: 'every', label: 'Onto', kind: 'choice', default: 'frame', tip: 'Where keys go: the nearest frame, or the nearest beat', options: [
      { value: 'frame', label: 'Frames' },
      { value: '12', label: '1/12 s' },
      { value: '8', label: '1/8 s' },
      { value: '4', label: '1/4 s' },
    ] },
  ],
  run({ range: { start, end }, fps, targets, values }) {
    const every = str(values, 'every', 'frame');
    const step = every === 'frame' ? 1 / fps : 1 / (parseInt(every, 10) || 12);
    const set: MotionResult['set'] = [];
    let moved = 0;
    for (const t of targets) {
      for (const [prop, list] of Object.entries(t.tracks) as [PropName, Keyframe[] | undefined][]) {
        if (!list?.length) continue;
        const keys = copy(list);
        let any = false;
        for (const k of keys) {
          // Keys on the range's edges stay (they hold the motion outside in place).
          if (!strictlyInside(k.time, start, end)) continue;
          const snapped = r6(Math.round(k.time / step) * step);
          if (Math.abs(snapped - k.time) > 1e-6 && snapped > start + EDGE_EPS && snapped < end - EDGE_EPS) { k.time = snapped; any = true; moved++; }
        }
        if (!any) continue;
        // Two keys on one moment: the one that was nearer keeps it.
        const out: Keyframe[] = [];
        for (const k of keys.sort((p, q) => p.time - q.time)) {
          const prev = out[out.length - 1];
          if (prev && Math.abs(prev.time - k.time) < 1e-6) {
            const orig = (x: Keyframe) => Math.abs((list.find((o) => o.id === x.id)?.time ?? x.time) - x.time);
            if (orig(k) < orig(prev)) out[out.length - 1] = k;
            continue;
          }
          out.push(k);
        }
        set.push({ id: t.id, prop, keys: out });
      }
    }
    return { set, note: moved ? `Moved ${moved} key${moved === 1 ? '' : 's'} onto ${every === 'frame' ? 'frames' : `1/${every} s`}` : 'Every key is already in place' };
  },
};

// ---------- Even speed ----------

export const evenSpeed: MotionScript = {
  id: 'even-speed',
  name: 'Even speed',
  tip: 'Moves along the same path at a steady speed: the position keys inside the range are retimed by distance, start and end stay',
  settings: [],
  run({ range: { start, end }, targets }) {
    const set: MotionResult['set'] = [];
    let n = 0;
    for (const t of targets) {
      const xs = t.tracks.x ?? [], ys = t.tracks.y ?? [];
      const times = [...new Set([...xs, ...ys].map((k) => r6(k.time)))].filter((x) => inRange(x, start, end)).sort((a, b) => a - b);
      if (times.length < 2) continue;
      // Distance travelled up to each key moment (sampled along the real path).
      const pos = (time: number) => positionAt(t.node, time);
      const dist = [0];
      for (let i = 1; i < times.length; i++) {
        let d = 0, prev = pos(times[i - 1]);
        for (let j = 1; j <= 24; j++) { const q = pos(times[i - 1] + ((times[i] - times[i - 1]) * j) / 24); d += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q; }
        dist.push(dist[i - 1] + d);
      }
      const total = dist[dist.length - 1];
      if (total < 1e-6) continue;
      const first = times[0], last = times[times.length - 1];
      const map = new Map(times.map((x, i) => [x, r6(first + ((last - first) * dist[i]) / total)]));
      for (const prop of ['x', 'y'] as const) {
        const list = t.tracks[prop];
        if (!list?.length) continue;
        const keys = copy(list).map((k) => {
          const m = map.get(r6(k.time));
          if (m === undefined) return k;
          const c = { ...k, time: m };
          // Steady within each piece (speed along a curve is measured along its length).
          if (k.time < last - EDGE_EPS) { c.easing = 'linear'; delete c.bezier; }
          return c;
        });
        set.push({ id: t.id, prop, keys });
      }
      n++;
    }
    return { set, note: n ? `Steady speed for ${n} layer${n === 1 ? '' : 's'}` : 'Nothing moves here: Even speed needs position keys inside the range' };
  },
};

// ---------- Fewer keyframes ----------

export const fewerKeys: MotionScript = {
  id: 'fewer-keys',
  name: 'Fewer keyframes',
  tip: 'Keeps only the keys a move needs, with curves in between, so it moves the same (or simpler, with a bigger closeness)',
  settings: [
    { key: 'within', label: 'Closeness', kind: 'number', unit: '', min: 0.05, max: 20, step: 0.05, default: 0.2, tip: 'How far the motion may stray, in pixels (turns, size and fading in step): 0.2 looks the same, more simplifies' },
  ],
  run({ range: { start, end }, fps, targets, values }) {
    const within = num(values, 'within', 0.2);
    const set: MotionResult['set'] = [];
    let saved = 0;
    for (const t of targets) {
      for (const prop of numberTracks(t, start, end)) {
        const list = t.tracks[prop]!;
        if (hasHandles(list)) continue;
        const inside = list.filter((k) => inRange(k.time, start, end));
        if (inside.length < 3) continue;
        const r = reduceTrack(inside, prop, fps, { within, any: true });
        if (!r) continue;
        saved += inside.length - r.length;
        set.push({ id: t.id, prop, keys: [...list.filter((k) => k.time < start - EDGE_EPS), ...r, ...list.filter((k) => k.time > end + EDGE_EPS)] });
      }
    }
    return { set, note: saved ? `${saved} fewer key${saved === 1 ? '' : 's'}` : 'No key can go without changing the motion' };
  },
};

// ---------- Anticipation ----------

/** Moments a layer starts moving: a key in range after which a track changes, having rested before it. */
function startsOf(t: MotionTarget, props: PropName[], start: number, end: number): Set<number> {
  const out = new Set<number>();
  for (const prop of props) {
    const keys = t.tracks[prop]!;
    keys.forEach((k, i) => {
      const next = keys[i + 1], prev = keys[i - 1];
      if (!next || !inRange(k.time, start, end) || k.easing === 'hold') return;
      const moves = Math.abs((next.value as number) - (k.value as number)) > 1e-6;
      const rested = !prev || Math.abs((prev.value as number) - (k.value as number)) < 1e-6 || prev.easing === 'hold';
      if (moves && rested) out.add(r6(k.time));
    });
  }
  return out;
}

export const anticipation: MotionScript = {
  id: 'anticipation',
  name: 'Anticipation',
  tip: 'Before something starts to move, it first moves a little the other way, like winding up before a throw',
  settings: [
    { key: 'amount', label: 'Amount', kind: 'number', unit: '', min: 1, max: 50, default: 10, tip: 'How far back, as a share (%) of the move that follows' },
    { key: 'length', label: 'Length', kind: 'number', unit: '', min: 0.05, max: 1.5, step: 0.05, default: 0.25, tip: 'Seconds of winding up (at most 40 % of the move; the move itself gets that much shorter)' },
  ],
  run({ range: { start, end }, targets, values }) {
    const amount = num(values, 'amount', 10) / 100, length = num(values, 'length', 0.25);
    const set: MotionResult['set'] = [];
    let count = 0;
    for (const t of targets) {
      const props = numberTracks(t, start, end, OVERSHOOT_PROPS);
      const starts = startsOf(t, props, start, end);
      if (!starts.size) continue;
      for (const prop of props) {
        const keys = t.tracks[prop]!;
        const out: Keyframe[] = [];
        keys.forEach((k, i) => {
          const next = keys[i + 1];
          if (!next || !starts.has(r6(k.time))) { out.push({ ...k }); return; }
          const len = Math.min(length, (next.time - k.time) * 0.4);
          if (len < 0.02) { out.push({ ...k }); return; }
          const change = (next.value as number) - (k.value as number);
          const back = Math.abs(change) > 1e-6 ? -change * amount : 0;
          // The rest, then the wind-up (eases in and out), then the original move from there.
          const rest: Keyframe = { ...k, easing: 'easeInOut' };
          delete rest.pathOut; delete rest.bezier;
          const wind: Keyframe = { ...k, id: newId('k'), time: r6(k.time + len), value: (k.value as number) + back };
          delete wind.pathIn;
          out.push(rest, wind);
          if (prop === props[0]) count++;
        });
        set.push({ id: t.id, prop, keys: out });
      }
    }
    return { set, note: count ? `Anticipation before ${count} move${count === 1 ? '' : 's'}` : 'No moves start here: it needs something at rest that then moves' };
  },
};

// ---------- Arcs ----------

export const arcs: MotionScript = {
  id: 'arcs',
  name: 'Arcs',
  tip: 'Straight moves get a gentle curve, the way real things travel',
  settings: [
    { key: 'bend', label: 'Bend', kind: 'number', unit: '', min: 1, max: 50, default: 12, tip: 'How far the middle of the curve is from the straight line, as a share (%) of its length' },
    { key: 'side', label: 'Which way', kind: 'choice', default: 'up', tip: 'Which side the curves bulge to', options: [
      { value: 'up', label: 'Up' },
      { value: 'down', label: 'Down' },
      { value: 'alternate', label: 'Back and forth' },
    ] },
  ],
  run({ range: { start, end }, targets, values }) {
    const bend = num(values, 'bend', 12) / 100, side = str(values, 'side', 'up');
    const set: MotionResult['set'] = [];
    let curved = 0;
    for (const t of targets) {
      const xs = t.tracks.x, ys = t.tracks.y;
      if (!xs?.length || !ys?.length) continue;
      const x = copy(xs);
      let any = false, flip = 1;
      for (let i = 0; i < x.length - 1; i++) {
        const a = x[i], b = x[i + 1];
        if (!inRange(a.time, start, end) || !inRange(b.time, start, end) || a.pathOut || b.pathIn || a.easing === 'hold') continue;
        const ya = ys.find((k) => Math.abs(k.time - a.time) < 1e-6), yb = ys.find((k) => Math.abs(k.time - b.time) < 1e-6);
        if (!ya || !yb || ys.some((k) => k.time > a.time + 1e-6 && k.time < b.time - 1e-6)) continue;
        const p0: Vec = { x: a.value as number, y: ya.value as number }, p3: Vec = { x: b.value as number, y: yb.value as number };
        const dx = p3.x - p0.x, dy = p3.y - p0.y, len = Math.hypot(dx, dy);
        if (len < 1) continue;
        let n: Vec = { x: -dy / len, y: dx / len };
        // Up: the bulge points up on the artboard (y smaller); a vertical move bends right.
        if (n.y > 0 || (Math.abs(n.y) < 1e-9 && n.x < 0)) n = { x: -n.x, y: -n.y };
        const sgn = side === 'down' ? -1 : side === 'alternate' ? flip : 1;
        flip = -flip;
        const h = (bend * len) / 0.75 * sgn;
        a.pathOut = { x: Math.round((dx / 3 + n.x * h) * 100) / 100, y: Math.round((dy / 3 + n.y * h) * 100) / 100 };
        b.pathIn = { x: Math.round((-dx / 3 + n.x * h) * 100) / 100, y: Math.round((-dy / 3 + n.y * h) * 100) / 100 };
        any = true; curved++;
      }
      if (any) set.push({ id: t.id, prop: 'x', keys: x });
    }
    return { set, note: curved ? `${curved} move${curved === 1 ? '' : 's'} curved` : 'No straight moves here: Arcs needs X and Y keyed together at both ends of a move' };
  },
};

// ---------- Exaggerate ----------

export const exaggerate: MotionScript = {
  id: 'exaggerate',
  name: 'Exaggerate',
  tip: 'Makes every move bigger (or, below 100 %, calmer), measured from where things are at the start of the range',
  settings: [
    { key: 'amount', label: 'Amount', kind: 'number', unit: '', min: 0, max: 300, step: 5, default: 130, tip: 'How big the moves get (%): 100 changes nothing, 150 is half as much again, 50 halves them' },
  ],
  run({ range: { start, end }, targets, values }) {
    const k0 = num(values, 'amount', 130) / 100;
    const set: MotionResult['set'] = [];
    let tracks = 0;
    for (const t of targets) {
      for (const prop of numberTracks(t, start, end)) {
        const list = t.tracks[prop]!;
        const rest = sampler(t.node, prop)(start);
        const keys = copy(list).map((k) => {
          if (!strictlyInside(k.time, start, end)) return k;
          let v = rest + ((k.value as number) - rest) * k0;
          if (prop === 'opacity' || prop === 'fillOpacity' || prop === 'draw' || prop === 'reveal') v = Math.max(0, Math.min(1, v));
          if (prop === 'scale') v = Math.max(0, v);
          const c = { ...k, value: Math.round(v * 10000) / 10000 };
          if (c.pathIn) c.pathIn = { x: c.pathIn.x * k0, y: c.pathIn.y * k0 };
          if (c.pathOut) c.pathOut = { x: c.pathOut.x * k0, y: c.pathOut.y * k0 };
          return c;
        });
        set.push({ id: t.id, prop, keys });
        tracks++;
      }
    }
    return { set, note: tracks ? `Moves ${k0 >= 1 ? 'bigger' : 'calmer'} (${Math.round(k0 * 100)} %)` : 'Nothing moves inside the range' };
  },
};

// ---------- Moving hold ----------

export const movingHold: MotionScript = {
  id: 'moving-hold',
  name: 'Moving hold',
  tip: 'Where something holds still, it keeps drifting a tiny bit the way it was going, so it never looks frozen',
  settings: [
    { key: 'amount', label: 'Drift', kind: 'number', unit: '', min: 1, max: 20, default: 4, tip: 'How far it drifts during a hold, as a share (%) of the move before it' },
    { key: 'shortest', label: 'Holds from', kind: 'number', unit: '', min: 0.1, max: 3, step: 0.1, default: 0.4, tip: 'Only holds at least this many seconds long' },
  ],
  run({ range: { start, end }, targets, values }) {
    const drift = num(values, 'amount', 4) / 100, shortest = num(values, 'shortest', 0.4);
    const set: MotionResult['set'] = [];
    let holds = 0;
    for (const t of targets) {
      const props = numberTracks(t, start, end, OVERSHOOT_PROPS);
      for (const prop of props) {
        const keys = copy(t.tracks[prop]!);
        let any = false;
        for (let i = 1; i < keys.length - 1; i++) {
          const prev = keys[i - 1], a = keys[i], b = keys[i + 1];
          if (!inRange(a.time, start, end) || b.time > end + EDGE_EPS) continue;
          const still = Math.abs((b.value as number) - (a.value as number)) < 1e-6;
          if (!still || b.time - a.time < shortest) continue;
          const came = (a.value as number) - (prev.value as number);
          if (Math.abs(came) < 1e-6 || prev.easing === 'hold') continue;
          // The hold's end key drifts on the way it came, slowing down.
          b.value = (a.value as number) + came * drift;
          a.easing = 'easeOut'; delete a.bezier;
          delete a.pathOut; delete b.pathIn;
          any = true;
          if (prop === props[0]) holds++;
        }
        if (any) set.push({ id: t.id, prop, keys });
      }
    }
    return { set, note: holds ? `${holds} hold${holds === 1 ? '' : 's'} drift now` : 'No holds here: it needs a move, then a rest of at least the set length' };
  },
};

// ---------- Mirror motion ----------

export const mirrorMotion: MotionScript = {
  id: 'mirror',
  name: 'Mirror motion',
  tip: 'The top layer’s motion is copied to the other layers, flipped if you like and later by a set time (going round the range), as for a pair of legs',
  settings: [
    { key: 'flip', label: 'Flip', kind: 'choice', default: 'none', tip: 'Turn the copied moves round: left and right swap, or up and down (turning follows)', options: [
      { value: 'none', label: 'No' },
      { value: 'h', label: 'Left ↔ right' },
      { value: 'v', label: 'Up ↔ down' },
    ] },
    { key: 'later', label: 'Later by', kind: 'number', unit: '', min: 0, max: 10, step: 0.05, default: 0, tip: 'Seconds later than the top layer; the copy goes round the range, so half the range gives the opposite step of a walk' },
  ],
  run({ range: { start, end }, targets, values }) {
    const flip = str(values, 'flip', 'none'), span = end - start;
    const later = span > 0 ? ((num(values, 'later', 0) % span) + span) % span : 0;
    if (targets.length < 2) return { set: [], note: 'Select the layer to copy (on top) and the ones to copy it to' };
    const [src, ...rest] = targets;
    const props = numberTracks(src, start, end);
    const set: MotionResult['set'] = [];
    // Where the copy is at time t of the range: the source `later` earlier, going round.
    const srcTime = (t: number) => start + ((((t - start - later) % span) + span) % span);
    const sign = (prop: PropName) => (flip === 'h' && (prop === 'x' || prop === 'rotation')) || (flip === 'v' && (prop === 'y' || prop === 'rotation')) ? -1 : 1;
    for (const t of rest) {
      for (const prop of props) {
        const at = sampler(src.node, prop), s0 = at(start);
        const mine = sampler(t.node, prop)(start);
        const v = (time: number) => mine + (at(srcTime(time)) - s0) * sign(prop);
        // The source's keys (the end one is the start one, going round), moved later, plus both edges.
        const srcKeys = src.tracks[prop]!.filter((k) => k.time > start - EDGE_EPS && k.time < end - EDGE_EPS);
        const shifted = (k: Keyframe) => r6(start + ((k.time - start + later) % span));
        const moments = [start, end, ...srcKeys.map(shifted)];
        // Where the copy goes round (the source's end meets its start), keys on both sides of it.
        if (later > 0) moments.push(r6(Math.max(start, start + later - 1e-3)), r6(start + later));
        const inside: Keyframe[] = [...new Set(moments)].sort((a, b) => a - b).map((time) => {
          const sk = srcKeys.find((k) => Math.abs(shifted(k) - time) < 1e-6);
          return { id: newId('k'), time, value: Math.round(v(time) * 10000) / 10000, easing: sk ? sk.easing : 'linear', ...(sk?.bezier ? { bezier: sk.bezier } : {}) };
        });
        const own = t.tracks[prop] ?? [];
        set.push({ id: t.id, prop, keys: [...own.filter((k) => k.time < start - EDGE_EPS), ...inside, ...own.filter((k) => k.time > end + EDGE_EPS)] });
      }
    }
    return { set, note: `${rest.length} layer${rest.length === 1 ? '' : 's'} copy ${src.name}${later ? `, ${later.toFixed(2)} s later` : ''}${flip !== 'none' ? ', flipped' : ''}` };
  },
};

// ---------- Desync ----------

export const desync: MotionScript = {
  id: 'desync',
  name: 'Desync',
  tip: 'Gives each layer slightly different timing and size of move, so a row of the same thing stops moving in lockstep',
  settings: [
    { key: 'timing', label: 'Timing', kind: 'number', unit: '', min: 0, max: 1, step: 0.01, default: 0.12, tip: 'Up to how many seconds earlier or later a layer’s keys move (the range’s ends stay)' },
    { key: 'amount', label: 'Amount', kind: 'number', unit: '', min: 0, max: 50, default: 10, tip: 'Up to how much (%) bigger or smaller each layer’s moves get' },
    { key: 'seed', label: 'Variation', kind: 'number', unit: '', min: 1, max: 999, default: 1, tip: 'Another number gives another mix' },
  ],
  run({ range: { start, end }, targets, values }) {
    const span = end - start;
    const timing = Math.min(num(values, 'timing', 0.12), (0.3 * span) / Math.PI), amount = num(values, 'amount', 10) / 100;
    const rand = seeded(num(values, 'seed', 1) * 7919);
    const set: MotionResult['set'] = [];
    let n = 0;
    for (const t of targets) {
      const dt = (rand() * 2 - 1) * timing, scale = 1 + (rand() * 2 - 1) * amount;
      // A smooth time warp that is zero at both ends (keys can't cross: |dt| π / span < 1).
      const warp = (time: number) => r6(time + dt * Math.sin((Math.PI * (time - start)) / span));
      let any = false;
      for (const prop of numberTracks(t, start, end)) {
        const rest = sampler(t.node, prop)(start);
        const keys = copy(t.tracks[prop]!).map((k) => {
          if (!strictlyInside(k.time, start, end)) return k;
          const c = { ...k, time: warp(k.time) };
          if (prop !== 'opacity' && prop !== 'fillOpacity') c.value = Math.round((rest + ((k.value as number) - rest) * scale) * 10000) / 10000;
          if (c.pathIn) c.pathIn = { x: c.pathIn.x * scale, y: c.pathIn.y * scale };
          if (c.pathOut) c.pathOut = { x: c.pathOut.x * scale, y: c.pathOut.y * scale };
          return c;
        });
        set.push({ id: t.id, prop, keys });
        any = true;
      }
      if (any) n++;
    }
    return { set, note: n > 1 ? `${n} layers out of step` : 'Desync needs two or more animated layers' };
  },
};


// ---------- Soften flashing ----------

const FLASH_PROPS: PropName[] = ['opacity', 'fillOpacity'];

export const softenFlashing: MotionScript = {
  id: 'soften-flashing',
  name: 'Soften flashing',
  tip: 'Calms fast flashing (a seizure risk): opacity that flips faster than about 3 times a second is averaged out into a gentle change',
  settings: [],
  run({ range: { start, end }, fps, targets }) {
    // A Gaussian this wide leaves under a tenth of a full on / off swing at 3 flashes a second.
    const sigma = 0.12, blend = 0.1;
    const set: MotionResult['set'] = [];
    let tracks = 0;
    for (const t of targets) {
      for (const prop of numberTracks(t, start, end, FLASH_PROPS)) {
        const keys = t.tracks[prop]!;
        const at = sampler(t.node, prop);
        const ts: number[] = [start];
        for (let f = Math.ceil(start * fps + 1e-6); f / fps < end - 1e-6; f++) ts.push(f / fps);
        ts.push(end);
        // Read a little past the range too, so the average near the edges is fair.
        const sm = ts.map((ti) => {
          let w = 0, s = 0;
          for (let d = -3 * sigma; d <= 3 * sigma + 1e-9; d += 1 / (2 * fps)) { const g = Math.exp(-0.5 * (d / sigma) ** 2); w += g; s += g * at(ti + d); }
          return s / w;
        });
        // The two ends stay exactly (the motion outside joins on), reached within a tenth of a second.
        const out: Keyframe[] = ts.map((ti, i) => {
          // Eased in and out of the blend, so joining the motion outside makes no jump in speed.
          const u = Math.min(1, Math.min(ti - start, end - ti) / blend), edge = u * u * (3 - 2 * u);
          const v = at(ti) + (sm[i] - at(ti)) * edge;
          return { id: newId('k'), time: r6(ti), value: Math.round(v * 1000) / 1000, easing: 'linear' };
        });
        const first = keys.find((k) => Math.abs(k.time - start) < EDGE_EPS), last = keys.find((k) => Math.abs(k.time - end) < EDGE_EPS);
        if (first) out[0] = { ...out[0], id: first.id };
        if (last) out[out.length - 1] = { ...last };
        set.push({ id: t.id, prop, keys: [...keys.filter((k) => k.time < start - EDGE_EPS), ...out, ...keys.filter((k) => k.time > end + EDGE_EPS)] });
        tracks++;
      }
    }
    return { set, note: tracks ? 'Flashing softened' : 'Nothing fades in or out here: Soften flashing works on Opacity' };
  },
};
