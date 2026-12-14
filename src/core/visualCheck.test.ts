import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTimes, describeCheck, diffFrames, verdictOf } from './visualCheck';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import type { Project } from './types';

const opts = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const frame = (w: number, h: number, fill: (x: number, y: number) => number) => {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = fill(x, y); const i = (y * w + x) * 4; a[i] = a[i + 1] = a[i + 2] = v; a[i + 3] = 255; }
  return a;
};

test('lone edge pixels are ignored, a real change is counted', () => {
  const w = 40, h = 30;
  const a = frame(w, h, (x) => (x < 20 ? 0 : 255));
  // The edge moved by a hair: one column of soft pixels differs, scattered.
  const b = frame(w, h, (x, y) => (x < 20 ? 0 : x === 20 && y % 3 === 0 ? 180 : 255));
  assert.equal(diffFrames(a, b, w, h).changed, 0);
  // A block changed colour.
  const c = frame(w, h, (x, y) => (x >= 30 && y >= 10 && y < 20 ? 0 : x < 20 ? 0 : 255));
  const d = diffFrames(a, c, w, h);
  assert.equal(d.changed, 100);
  assert.equal(d.maxDiff, 255);
});

test('moments: keyframes, the middles between them, and an even spread', () => {
  const n = makeShape('ellipse', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'e');
  upsertKey(n, 'opacity', 0.5, 0); upsertKey(n, 'opacity', 1.5, 1);
  const p = { format: 'menagori', version: 1, name: 'p', width: 100, height: 100, fps: 30, duration: 3, background: '#fff', nodes: [n] } as Project;
  const t = checkTimes(p, p);
  for (const want of [0, 0.5, 1, 1.5]) assert.ok(t.includes(want), `has ${want}`);
  assert.ok(t[t.length - 1] < 3 && t[t.length - 1] > 2.9);
  assert.ok(checkTimes(p, p, 10).length === 10);
});

test('verdicts and wording', () => {
  assert.equal(verdictOf([{ t: 0, changed: 0, ratio: 0 }]), 'same');
  assert.equal(verdictOf([{ t: 0, changed: 3, ratio: 0.0001 }]), 'tiny');
  assert.equal(verdictOf([{ t: 0, changed: 0, ratio: 0 }, { t: 1.2, changed: 500, ratio: 0.01 }]), 'differs');
  assert.match(describeCheck([{ t: 0, changed: 0, ratio: 0 }, { t: 1.2, changed: 500, ratio: 0.01 }]), /1 of 2 frames, most at 1\.20 s \(1\.0% of the picture\)/);
});
