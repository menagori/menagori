import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, clipboardLayers, cloneWithNewIds, conjugate, flipNode, followAnchor, inv, layersFromClipboardText, layersToClipboardText, mul, scaleAbout, transformGeometry } from './transformGeom';
import type { Mat } from './transformGeom';
import { makeShape, pathNode } from './shapes';
import { parseSubpaths, rectPoints } from './pathPoints';
import { toggleKeyAt, setPropValue } from './keyframes';
import type { SceneNode } from './types';

const near = (a: number, b: number, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const opts = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };

/** Where a local point of the node lands on the artboard (no parents). */
function screen(n: SceneNode, q: { x: number; y: number }) {
  const r = (n.base.rotation * Math.PI) / 180, s = n.base.scale, a = n.anchor;
  const dx = q.x - a.x, dy = q.y - a.y;
  return { x: n.base.x + a.x + s * (Math.cos(r) * dx - Math.sin(r) * dy), y: n.base.y + a.y + s * (Math.sin(r) * dx + Math.cos(r) * dy) };
}

test('matrix helpers', () => {
  const m: Mat = [2, 0.5, -1, 3, 10, -4];
  const p = { x: 3, y: 7 };
  const back = apply(inv(m), apply(m, p));
  near(back.x, 3); near(back.y, 7);
  const s = scaleAbout(2, 3, 10, 10);
  assert.deepEqual(apply(s, { x: 10, y: 10 }), { x: 10, y: 10 });
  assert.deepEqual(apply(mul(s, inv(s)), p), p);
});

test('resizing a rectangle keeps corner radius and stroke, scales the outline', () => {
  const n = pathNode('r', rectPoints(0, 0, 100, 50, 8), true, { strokeWidth: 3 });
  assert.ok(transformGeometry(n, scaleAbout(2, 1, 0, 0)));
  assert.deepEqual(n.geom.points!.map((p) => [p.x, p.y]), [[0, 0], [200, 0], [200, 50], [0, 50]]);
  assert.ok(n.geom.points!.every((p) => p.radius === 8));
  assert.equal(n.base.strokeWidth, 3);
});

test('ellipses stay ellipses when the change is axis-aligned, become paths when skewed', () => {
  const e = makeShape('ellipse', { x: 0, y: 0 }, { x: 100, y: 60 }, opts, 'e');
  transformGeometry(e, scaleAbout(0.5, 2, 0, 0));
  assert.equal(e.type, 'ellipse');
  assert.deepEqual([e.geom.cx, e.geom.cy, e.geom.rx, e.geom.ry], [25, 60, 25, 60]);
  transformGeometry(e, [1, 0.3, 0, 1, 0, 0]);
  assert.equal(e.type, 'path');
  assert.equal(e.geom.points!.length, 4);
});

test('every shape keyframe of a morph is resized', () => {
  const n = pathNode('r', rectPoints(0, 0, 10, 10), true, {});
  toggleKeyAt(n, 'shape', 0);
  toggleKeyAt(n, 'shape', 1);
  transformGeometry(n, scaleAbout(3, 3, 0, 0));
  for (const k of n.tracks.shape!) near((k.value as { points: { x: number }[] }).points[1].x, 30);
});

test('the pivot follows the outline without anything moving on screen', () => {
  const n = pathNode('r', rectPoints(0, 0, 100, 100), true, {});
  n.base.rotation = 30; n.base.scale = 1.5; n.base.x = 40; n.base.y = -20;
  const m = scaleAbout(2, 1, 0, 0);
  const before = screen(n, apply(m, { x: 100, y: 100 })); // where the resized corner should land
  transformGeometry(n, m);
  followAnchor(n, m);
  near(n.anchor.x, 100); near(n.anchor.y, 50);
  const after = screen(n, n.geom.points![2]);
  near(after.x, before.x); near(after.y, before.y);
});

test('a screen-space change becomes the right local change through the layer transform', () => {
  const n = pathNode('r', rectPoints(0, 0, 100, 100), true, {});
  n.base.rotation = 90;
  const r = Math.PI / 2;
  const a = n.anchor;
  // local -> artboard for this node
  const C: Mat = mul([1, 0, 0, 1, n.base.x + a.x, n.base.y + a.y], mul([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0], [1, 0, 0, 1, -a.x, -a.y]));
  const M = scaleAbout(2, 1, 0, 0); // twice as wide on screen
  const L = conjugate(M, C);
  // Rotated by 90°, screen width is the layer's local height.
  near(L[0], 1); near(L[3], 2);
});

test('clones get new ids everywhere and effect clips follow their keys', () => {
  const n = pathNode('r', rectPoints(0, 0, 10, 10), true, {});
  setPropValue(n, 'x', 0, 0); toggleKeyAt(n, 'x', 0); setPropValue(n, 'x', 1, 50);
  n.effects = [{ id: 'fx1', presetId: 'slide', label: 'Slide', keys: n.tracks.x!.map((k) => ({ prop: 'x' as const, keyId: k.id })) }];
  const g: SceneNode = { ...pathNode('g', rectPoints(0, 0, 1, 1), true, {}), type: 'group', children: [n] };
  const c = cloneWithNewIds(g);
  assert.notEqual(c.id, g.id);
  const cn = c.children![0];
  assert.notEqual(cn.id, n.id);
  assert.notEqual(cn.tracks.x![0].id, n.tracks.x![0].id);
  assert.deepEqual(cn.effects![0].keys.map((r) => r.keyId), cn.tracks.x!.map((k) => k.id));
  assert.equal(n.tracks.x![0].id, g.children![0].tracks.x![0].id); // original untouched
});

test('layers survive the clipboard text round trip; other text is ignored', () => {
  const n = pathNode('r', rectPoints(0, 0, 10, 10), true, {});
  const back = layersFromClipboardText(layersToClipboardText([n]));
  assert.deepEqual(back, JSON.parse(JSON.stringify([n])));
  assert.equal(layersFromClipboardText('hello'), null);
  assert.equal(layersFromClipboardText('{"menagori-layers":1,"nodes":[{"id":1}]}'), null);
});

test('pivot: moving it keeps the layer in place, rotated and scaled, keyframes included', async () => {
  const { movePivot, parentToLocal, pivotInParent } = await import('./transformGeom');
  const { pathNode } = await import('./shapes');
  const n = pathNode('arm', [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 100 }, { x: 0, y: 100 }], true, {});
  n.anchor = { x: 10, y: 50 };
  n.base.x = 30; n.base.y = 40; n.base.rotation = 35; n.base.scale = 1.5;
  n.tracks.x = [{ id: 'k1', time: 0, value: 30, easing: 'linear' }, { id: 'k2', time: 1, value: 80, easing: 'linear' }];
  // Where a point of the shape lands on the artboard.
  const place = (q: { x: number; y: number }, x: number) => {
    const a = n.anchor, r = (n.base.rotation * Math.PI) / 180, s = n.base.scale;
    const dx = q.x - a.x, dy = q.y - a.y;
    return { x: x + a.x + s * (Math.cos(r) * dx - Math.sin(r) * dy), y: n.base.y + a.y + s * (Math.sin(r) * dx + Math.cos(r) * dy) };
  };
  const before = place({ x: 20, y: 100 }, n.base.x);
  // Move the pivot to the top of the arm (the shoulder), given in artboard coordinates.
  const shoulderOnArtboard = place({ x: 10, y: 0 }, n.base.x);
  const local = parentToLocal(n, shoulderOnArtboard, n.base.x, n.base.y, 35, 1.5);
  assert.ok(Math.abs(local.x - 10) < 1e-6 && Math.abs(local.y) < 1e-6);
  const shift = n.base.x;
  movePivot(n, local, 35, 1.5);
  const after = place({ x: 20, y: 100 }, n.base.x);
  assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 0.01, 'the layer did not move');
  const p = pivotInParent(n, n.base.x, n.base.y);
  assert.ok(Math.hypot(p.x - shoulderOnArtboard.x, p.y - shoulderOnArtboard.y) < 0.01, 'the pivot is at the shoulder');
  // Position keys moved by the same amount as the base position.
  assert.ok(Math.abs((n.tracks.x![1].value as number) - (80 + n.base.x - shift)) < 1e-6);
});

test('clipboard text carries each layer\'s parent matrix (and reads text without one)', () => {
  const n = pathNode('L', [{ x: 0, y: 0 }, { x: 1, y: 1 }], false, { fill: 'none', stroke: '#000', strokeWidth: 1 });
  const m: [number, number, number, number, number, number] = [0, 1, -1, 0, 10, 20];
  const back = clipboardLayers(layersToClipboardText([n], [m]));
  assert.deepEqual(back?.parents, [m]);
  assert.equal(back?.nodes[0].id, n.id);
  assert.equal(clipboardLayers(layersToClipboardText([n]))?.parents, undefined);
  // A wrong count or a bad matrix is ignored (the layers still paste).
  const bad = JSON.stringify({ 'menagori-layers': 1, nodes: [n], parents: [[1, 2, 3]] });
  assert.equal(clipboardLayers(bad)?.parents, undefined);
  assert.equal(clipboardLayers(bad)?.nodes.length, 1);
});

// A path of several parts (an icon with open parts, like volume-off from Material Design Icons).
const VOLUME_OFF = 'M12,4L9.91,6.09L12,8.18M4.27,3L3,4.27L7.73,9H3V15H7L12,20V13.27L16.25,17.53C15.58,18.04 14.83,18.46 14,18.7V20.77C15.38,20.45 16.63,19.82 17.68,18.96L19.73,21L21,19.73L12,10.73M19,12C19,12.94 18.8,13.82 18.46,14.64L19.97,16.15C20.62,14.91 21,13.5 21,12C21,7.72 18,4.14 14,3.23V5.29C16.89,6.15 19,8.83 19,12M16.5,12C16.5,10.23 15.5,8.71 14,7.97V10.18L16.45,12.63C16.5,12.43 16.5,12.21 16.5,12Z';

test('resizing a path of several parts moves every part and keeps it path data', () => {
  const n = pathNode('icon', [], true, {});
  delete n.geom.points; delete n.geom.closed;
  n.geom.d = VOLUME_OFF;
  assert.ok(transformGeometry(n, scaleAbout(10, 5, 0, 0)));
  assert.equal(n.geom.points, undefined);
  const parts = parseSubpaths(n.geom.d!)!;
  assert.equal(parts.length, 4);
  assert.deepEqual([parts[0].points[0].x, parts[0].points[0].y], [120, 20]);
  // Curve handles move too, and open parts stay open.
  assert.ok(parts.some((p) => p.points.some((q) => q.in && q.out)));
  assert.deepEqual(parts.map((p) => p.closed), [false, false, false, true]);
});

test('flipping a path of several parts, and its animated outline keys', () => {
  const n = pathNode('ring', [], true, {});
  delete n.geom.points; delete n.geom.closed;
  n.geom.d = 'M0 0 L10 0 L10 10 L0 10 Z M2 2 L2 8 L8 8 L8 2 Z';
  n.anchor = { x: 5, y: 5 };
  n.tracks.pathData = [{ id: 'k1', time: 0, value: n.geom.d, easing: 'linear' }, { id: 'k2', time: 1, value: 'M0 0 L20 0 L20 10 L0 10 Z M2 2 L2 8 L8 8 L8 2 Z', easing: 'linear' }];
  flipNode(n, 'h', 5);
  const first = parseSubpaths(n.geom.d!)!;
  assert.deepEqual(first[0].points.map((p) => p.x), [10, 0, 0, 10]);
  const key = parseSubpaths(String(n.tracks.pathData![1].value))!;
  assert.deepEqual(key[0].points.map((p) => p.x), [10, -10, -10, 10]);
});
