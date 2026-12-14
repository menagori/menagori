import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEY_TOLERANCE, reduceKeys, reduceTrack } from './keyReduce';
import { valueAt } from './interpolate';
import { parseProject } from './projectFile';
import { animatedSvg } from './svgExport';
import { walk } from './tree';
import type { EasingName, Keyframe, PropName } from './types';

const key = (id: number, time: number, value: number, easing: EasingName = 'linear'): Keyframe => ({ id: `k${id}`, time, value, easing });
/** A track keyed on every frame from f(t). */
const baked = (f: (t: number) => number, seconds: number, fps = 30) =>
  Array.from({ length: seconds * fps + 1 }, (_, i) => key(i, i / fps, f(i / fps)));
/** Largest difference between two tracks, sampled finely. */
const maxErr = (a: Keyframe[], b: Keyframe[], until: number) => {
  let e = 0;
  for (let i = 0; i <= until * 240; i++) e = Math.max(e, Math.abs((valueAt(a, i / 240, 0) as number) - (valueAt(b, i / 240, 0) as number)));
  return e;
};

test('a baked smooth move becomes a few keys that stay within the tolerance', () => {
  const keys = baked((t) => 200 * Math.sin(t * 2) + 40 * t * t, 3);
  const r = reduceTrack(keys, 'x', 30)!;
  assert.ok(r, 'reduced');
  assert.ok(r.length <= 12, `${r.length} keys`);
  assert.ok(maxErr(keys, r, 3) <= KEY_TOLERANCE.x! + 1e-9);
  // Kept keys are original ones: same ids, times and values; the ends stay.
  for (const k of r) assert.deepEqual([k.time, k.value], [keys.find((o) => o.id === k.id)!.time, keys.find((o) => o.id === k.id)!.value]);
  assert.equal(r[0].id, keys[0].id);
  assert.equal(r[r.length - 1].id, keys[keys.length - 1].id);
});

test('a straight baked move becomes two linear keys', () => {
  const r = reduceTrack(baked((t) => -120 + 300 * t, 2), 'x', 30)!;
  assert.equal(r.length, 2);
  assert.equal(r[0].easing, 'linear');
});

test('hand-made keys with named easings are left alone', () => {
  const swing = [0, 0.5, 1, 1.5, 2, 2.5].map((t, i) => key(i, t, i % 2 ? -24 : 24, 'easeInOut'));
  assert.equal(reduceTrack(swing, 'rotation', 30), null);
});

test('holds and jumps stay where they are', () => {
  const keys = baked((t) => 50 * t, 2);
  keys[30] = { ...keys[30], easing: 'hold' }; // holds from 1 s to the next frame, then jumps
  const r = reduceTrack(keys, 'x', 30)!;
  assert.ok(r.length <= 5, `${r.length} keys`);
  const hold = r.find((k) => k.id === 'k30');
  assert.equal(hold?.easing, 'hold');
  assert.ok(r.some((k) => k.id === 'k31'), 'the key the hold jumps to stays');
  assert.ok(maxErr(keys, r, 2) <= KEY_TOLERANCE.x! + 1e-9);
});

test('the walking figure: hundreds of keys become a few dozen, the same within a fifth of a pixel', () => {
  const p = parseProject(readFileSync('examples/15-walking-stick-figure.menagori.json', 'utf8'));
  const before = structuredClone(p);
  const tracks = (q: typeof p) => { const out = new Map<string, Keyframe[]>(); walk(q.nodes, (n) => { for (const [prop, ks] of Object.entries(n.tracks)) out.set(`${n.id}:${prop}`, ks!); }); return out; };
  const svgBefore = animatedSvg(p).length;
  const r = reduceKeys(p, null);
  assert.equal(r.tracks, 2); // the walk across and the bob; the hand-keyed limbs stay
  assert.ok(r.before === 502 && r.after < 100, `${r.before} → ${r.after}`);
  const a = tracks(before), b = tracks(p);
  for (const [id, ks] of a) {
    const prop = id.split(':')[1] as PropName;
    assert.ok(maxErr(ks, b.get(id)!, p.duration) <= KEY_TOLERANCE[prop]! + 1e-9, id);
  }
  assert.ok(animatedSvg(p).length < svgBefore * 0.8, 'the animated SVG gets smaller');
});

test('a bigger closeness keeps fewer keys and stays within it; any motion can be simplified', () => {
  const keys = baked((t) => 200 * Math.sin(t * 2) + 40 * t * t, 3);
  const strict = reduceTrack(keys, 'x', 30)!, loose = reduceTrack(keys, 'x', 30, { within: 3 })!;
  assert.ok(loose.length < strict.length, `${loose.length} < ${strict.length}`);
  assert.ok(maxErr(keys, loose, 3) <= 3 + 1e-9);
  // Turns scale with it: 3 px → 1.5°.
  const turn = reduceTrack(keys.map((k) => ({ ...k, value: (k.value as number) / 4 })), 'rotation', 30, { within: 3 })!;
  assert.ok(maxErr(keys.map((k) => ({ ...k, value: (k.value as number) / 4 })), turn, 3) <= 1.5 + 1e-9);
  // Hand-made keys: left alone by default, simplified when asked for any motion.
  const legs = [0, 0.2, 0.5, 0.7, 1].map((t, i) => key(i, t, [0, 10, 30, 40, 50][i], 'easeInOut'));
  assert.equal(reduceTrack(legs, 'rotation', 30), null);
  const r = reduceTrack(legs, 'rotation', 30, { within: 20, any: true })!;
  assert.ok(r && r.length < legs.length);
  assert.ok(maxErr(legs, r, 1) <= 10 + 1e-9);
});

test('keys next to each other keep their own easing, even with a loose closeness', () => {
  const swing = [0, 0.5, 1, 1.5].map((t, i) => key(i, t, i % 2 ? -24 : 24, 'easeInOut'));
  const r = reduceTrack(swing, 'rotation', 30, { within: 100, any: true });
  // 24 → -24 → 24 → -24 can lose keys only by flattening; whatever stays next to its neighbour keeps easeInOut.
  for (const k of r ?? swing) if (r && r.indexOf(k) < r.length - 1) {
    const next = r[r.indexOf(k) + 1], gap = swing.findIndex((o) => o.id === next.id) - swing.findIndex((o) => o.id === k.id);
    if (gap === 1) assert.equal(k.easing, 'easeInOut');
  }
});
