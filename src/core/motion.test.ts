import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoHandles, curvedSegments, hasMotionPath, pathKeyTimes } from './motion';
import { bakeMotion, positionAt, resolveProps } from './interpolate';
import { animatedSvg } from './svgExport';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import { setPropValue, toggleKeyAt } from './keyframes';
import { emptyProject } from './sample';
import type { SceneNode } from './types';

const near = (a: number, b: number, eps = 0.5) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

/** A square that moves from (0,0) at 0s to (200,0) at 2s, X and Y keyed together, linear. */
function mover(): SceneNode {
  const n = pathNode('m', rectPoints(-5, -5, 10, 10), true, {});
  for (const p of ['x', 'y'] as const) { toggleKeyAt(n, p, 0); }
  setPropValue(n, 'x', 2, 200);
  toggleKeyAt(n, 'y', 2);
  for (const p of ['x', 'y'] as const) n.tracks[p] = n.tracks[p]!.map((k) => ({ ...k, easing: 'linear' }));
  return n;
}

test('path points are where X and Y are keyed together', () => {
  const n = mover();
  assert.deepEqual(pathKeyTimes(n), [0, 2]);
  assert.ok(hasMotionPath(n));
  assert.equal(curvedSegments(n).length, 0);
});

test('handles bend the route, and the layer still starts and ends on its keys', () => {
  const n = mover();
  n.tracks.x![0].pathOut = { x: 0, y: -150 };
  n.tracks.x![1].pathIn = { x: 0, y: -150 };
  assert.equal(curvedSegments(n).length, 1);
  const mid = positionAt(n, 1);
  near(mid.x, 100); // symmetric curve: halfway in time is halfway along
  near(mid.y, -112.5); // top of the arch: 0.75 · -150
  const r = resolveProps(n, 1);
  near(r.x, 100); near(r.y, -112.5);
  near(positionAt(n, 0).x, 0); near(positionAt(n, 2).x, 200);
  near(positionAt(n, 2).y, 0);
});

test('speed along the curve is even (by length, not by curve parameter)', () => {
  const n = mover();
  n.tracks.x![0].pathOut = { x: 190, y: -100 }; // lopsided curve
  const pts = [0, 0.5, 1, 1.5, 2].map((t) => positionAt(n, t));
  const d = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  const avg = d.reduce((a, b) => a + b) / d.length;
  for (const x of d) assert.ok(Math.abs(x - avg) / avg < 0.06, `even steps: ${d.map((v) => v.toFixed(1))}`);
});

test('a Y key in between keeps that stretch straight', () => {
  const n = mover();
  n.tracks.x![0].pathOut = { x: 0, y: -150 };
  setPropValue(n, 'y', 1, 30);
  assert.equal(curvedSegments(n).length, 0);
  near(positionAt(n, 1).y, 30);
});

test('auto-orient faces the direction of travel', () => {
  const n = mover();
  n.autoOrient = true;
  near(resolveProps(n, 1).rotation, 0, 0.01); // moving right
  n.tracks.x![0].pathOut = { x: 0, y: -150 };
  n.tracks.x![1].pathIn = { x: 0, y: -150 };
  near(resolveProps(n, 0.01).rotation, -90, 3); // starts upwards
  near(resolveProps(n, 1.99).rotation, 90, 3); // lands downwards
  near(resolveProps(n, 2.5).rotation, 90, 3); // keeps its last heading after stopping
});

test('auto handles make a smooth curve through the neighbours', () => {
  const pts = [{ t: 0, p: { x: 0, y: 0 } }, { t: 1, p: { x: 100, y: 100 } }, { t: 2, p: { x: 200, y: 0 } }];
  const h = autoHandles(pts, 1);
  near(h.pathIn!.y, 0, 0.01); near(h.pathOut!.y, 0, 0.01); // tangent is horizontal at the peak
  assert.ok(h.pathIn!.x < 0 && h.pathOut!.x > 0);
});

test('curved motion and auto-orient: per-frame keyframes, or one animateMotion in the SVG', () => {
  const n = mover();
  n.tracks.x![0].pathOut = { x: 0, y: -150 };
  n.autoOrient = true;
  const baked = bakeMotion(n, 30, 3);
  assert.equal(baked.tracks.x!.length, 91);
  near(baked.tracks.y![30].value as number, positionAt(n, 1).y, 0.01);
  assert.equal(baked.autoOrient, false);
  // Rotation does not jump by 360° between frames.
  const rs = baked.tracks.rotation!.map((k) => k.value as number);
  for (let i = 1; i < rs.length; i++) assert.ok(Math.abs(rs[i] - rs[i - 1]) < 180);
  const p = emptyProject(); p.nodes = [n];
  const svg = animatedSvg(p);
  // Exported as one native motion path (no per-frame moves).
  assert.match(svg, /<animateMotion [^>]*rotate="auto"[^>]*calcMode="spline"[^>]*path="M[^"]*C/);
  // An overshooting easing can't be a key spline: back to per-frame moves.
  n.tracks.x![0].easing = 'backOut';
  assert.doesNotMatch(animatedSvg(p), /animateMotion/);
  assert.equal(bakeMotion(mover(), 30, 3).tracks.x!.length, 2); // nothing to bake: untouched
});
