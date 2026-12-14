import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linesD, trailNodesAt, trailFrames, linesSource } from './smear';
import { makeShape, pathNode } from './shapes';
import { upsertKey } from './keyframes';
import { rectPoints } from './pathPoints';
import { animatedSvg, staticSvg } from './svgExport';
import type { MotionLines, Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);
/** Sub-paths as point lists. */
const lines = (d: string) => d.split('M').filter(Boolean).map((s) => { const nums = (s.match(/-?\d+(\.\d+)?/g) ?? []).map(Number); const pts = []; for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] }); return pts; });
const mover = (ml: MotionLines) => {
  const n = makeShape('ellipse', { x: 0, y: 100 }, { x: 40, y: 140 }, o, 'ball');
  n.smear = { lines: ml };
  upsertKey(n, 'x', 0, 0, 'linear'); upsertKey(n, 'y', 0, 0, 'linear');
  upsertKey(n, 'x', 1, 300, 'linear'); upsertKey(n, 'y', 1, 0, 'linear');
  return n;
};

test('a move gives straight, parallel lines behind the shape, as long as the way it came', () => {
  const n = mover({ count: 3, length: 3, jitter: 0, vary: 0, gap: 0 });
  const ls = lines(linesD(n, [], 0.5, 30)!);
  assert.equal(ls.length, 3);
  for (const l of ls) {
    assert.equal(l.length, 2, 'straight lines are two points');
    assert.ok(Math.abs(l[0].y - l[1].y) < 0.01, 'horizontal');
    assert.ok(Math.max(l[0].x, l[1].x) <= 20.5, 'start on the trailing (left) side');
    assert.ok(Math.abs(Math.abs(l[0].x - l[1].x) - 30) < 0.5, `30 px long: ${Math.abs(l[0].x - l[1].x)}`);
  }
  const ys = ls.map((l) => l[0].y).sort((a, b) => a - b);
  assert.ok(ys[0] < 115 && ys[2] > 125, `spread across the ball: ${ys}`);
  // Standing still: nothing.
  assert.equal(linesD(n, [], 1.5, 30), null);
});

test('spread bunches lines in the middle; gap and min speed; vary keeps them repeatable', () => {
  const ys = (ml: MotionLines) => lines(linesD(mover(ml), [], 0.5, 30)!).map((l) => l[0].y);
  const wide = ys({ count: 3, length: 3, jitter: 0, spread: 1 }), narrow = ys({ count: 3, length: 3, jitter: 0, spread: 0.3 });
  const range = (v: number[]) => Math.max(...v) - Math.min(...v);
  assert.ok(range(narrow) < range(wide) * 0.6, `${range(narrow)} vs ${range(wide)}`);
  const withGap = lines(linesD(mover({ count: 1, length: 3, gap: 10, vary: 0 }), [], 0.5, 30)!)[0];
  assert.ok(Math.abs(Math.abs(withGap[0].x - withGap[1].x) - 20) < 0.5);
  assert.equal(linesD(mover({ count: 3, length: 3, min: 40 }), [], 0.5, 30), null, 'too slow for 40 px lines');
  const a = linesD(mover({ count: 5, length: 3, vary: 0.6, seed: 4 }), [], 0.5, 30);
  assert.equal(a, linesD(mover({ count: 5, length: 3, vary: 0.6, seed: 4 }), [], 0.5, 30));
  assert.notEqual(a, linesD(mover({ count: 5, length: 3, vary: 0.6, seed: 5 }), [], 0.5, 30));
});

test('a turn gives arcs around the pivot', () => {
  const bar = pathNode('bar', rectPoints(0, -5, 100, 10), true, { fill: '#000' });
  bar.anchor = { x: 0, y: 0 }; bar.smear = { lines: { count: 2, length: 4, jitter: 0, vary: 0, gap: 0 } };
  upsertKey(bar, 'rotation', 0, 0, 'linear'); upsertKey(bar, 'rotation', 1, 180, 'linear');
  const ls = lines(linesD(bar, [], 0.5, 30)!);
  assert.ok(ls.length >= 1);
  for (const l of ls) {
    assert.ok(l.length >= 3, 'curved: more than two points');
    const r = l.map((p) => Math.hypot(p.x, p.y));
    assert.ok(Math.max(...r) - Math.min(...r) < 1, `same distance from the pivot all along: ${r}`);
  }
});

test('turning in place (a spinning wheel) still gets lines, pushed out by offset', () => {
  const w = makeShape('ellipse', { x: -50, y: -50 }, { x: 50, y: 50 }, o, 'wheel');
  w.anchor = { x: 0, y: 0 }; w.smear = { lines: { count: 3, length: 4, offset: 10, gap: 0, vary: 0 } };
  upsertKey(w, 'rotation', 0, 0, 'linear'); upsertKey(w, 'rotation', 1, 360, 'linear');
  const ls = lines(linesD(w, [], 0.5, 30)!);
  assert.equal(ls.length, 3);
  for (const l of ls) for (const p of l) assert.ok(Math.abs(Math.hypot(p.x, p.y) - 60) < 1.5, `r ≈ 60: ${Math.hypot(p.x, p.y)}`);
});

test('drawn as an extra layer behind (or in front of) the shape, in its colour; exported per frame', () => {
  const n = mover({ count: 3, length: 3 });
  n.base.fill = '#ff0000';
  const at = trailNodesAt([n], 0.5, 30);
  assert.equal(at.length, 2);
  assert.ok(linesSource.get(at[0]) === n && at[1] === n);
  assert.equal(at[0].base.stroke, '#ff0000');
  assert.equal(at[0].base.fill, 'none');
  n.smear!.lines!.front = true;
  assert.ok(linesSource.has(trailNodesAt([n], 0.5, 30)[1]));
  assert.equal(trailNodesAt([n], 1.5, 30).length, 1, 'still: no extra layer');
  const fr = trailFrames([n], 30, 2);
  assert.equal(fr.length, 2);
  assert.equal(fr[1].geom.dFrames!.length, 61);
  const svg = animatedSvg(proj([n]));
  assert.match(svg, /calcMode="discrete"/);
  assert.match(svg, /stroke-linecap="round"/);
  assert.ok(svg.length < 12000, `small: ${svg.length}`);
  assert.match(staticSvg(proj([n]), 0.5), /stroke="#ff0000"/i);
});

test('lines never break the picture', () => {
  const n = mover({ count: 40, length: 1e6, spread: NaN as unknown as number, width: -1, gap: Infinity });
  assert.doesNotThrow(() => trailNodesAt([n], 0.5, 30));
  n.autoOrient = true;
  assert.doesNotThrow(() => { for (let t = 0; t < 2; t += 0.1) linesD(n, [], t, 30); });
});
