import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShape } from './shapes';
import { resolveProps } from './interpolate';
import { setPropValue, toggleKeyAt, upsertKey } from './keyframes';
import { animatedSvg, staticSvg } from './svgExport';
import { transformGeometry } from './transformGeom';
import { ensureEditablePoints } from './shapes';
import type { Project, SceneNode } from './types';

const opts = { cornerRadius: 8, sides: 6, starPoints: 5, innerRatio: 0.5 };
/** An imported-style <rect> (drawn rectangles are paths, tested below). */
const bar = (): SceneNode => {
  const n = makeShape('ellipse', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'bar');
  n.type = 'rect';
  n.geom = { x: 100, y: 100, width: 200, height: 40, rx: 8, ry: 8 };
  n.anchor = { x: 100, y: 120 }; // pivot on the left edge
  return n;
};
const project = (nodes: SceneNode[]): Project => ({ name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: 'transparent', nodes } as unknown as Project);

test('width and height come from the outline and can be keyed', () => {
  const n = bar();
  const p = resolveProps(n, 0);
  assert.equal(p.width, 200);
  assert.equal(p.height, 40);
  toggleKeyAt(n, 'width', 0);
  assert.equal(n.tracks.width![0].value, 200);
  upsertKey(n, 'width', 1, 0, 'linear');
  assert.equal(resolveProps(n, 0.5).width, 100);
});

test('a static size change grows around the pivot', () => {
  const n = bar();
  setPropValue(n, 'width', 0, 300);
  assert.equal(n.geom.x, 100); // pivot on the left: grows to the right
  assert.equal(n.geom.width, 300);
  n.anchor = { x: 250, y: 120 }; // pivot in the middle
  setPropValue(n, 'width', 0, 100);
  assert.equal(n.geom.x, 200);
  assert.equal(n.geom.width, 100);
  // Ellipse: pivot at its centre (the default).
  const e = makeShape('ellipse', { x: 0, y: 0 }, { x: 100, y: 60 }, opts, 'e');
  setPropValue(e, 'height', 0, 100);
  assert.equal(e.geom.cy, 30);
  assert.equal(e.geom.ry, 50);
});

test('exports: SMIL on the rect geometry, position following the size; frames drawn at size', () => {
  const n = bar();
  upsertKey(n, 'width', 0, 0, 'easeOut');
  upsertKey(n, 'width', 1, 200, 'linear');
  const svg = animatedSvg(project([n]));
  assert.match(svg, /<animate attributeName="width"[^>]*values="0;200;200"/);
  assert.match(svg, /<animate attributeName="x"[^>]*values="100;100;100"/);
  assert.match(svg, /rx="8"/); // corner radius kept
  const mid = staticSvg(project([n]), 0.5);
  const w = Number(mid.match(/<rect[^>]*width="([\d.]+)"[^>]*rx=/)![1]);
  assert.ok(w > 100 && w < 200, `eased width ${w}`);
  // Centred pivot: x moves by half the change.
  const c = makeShape('ellipse', { x: 0, y: 0 }, { x: 100, y: 100 }, opts, 'c');
  upsertKey(c, 'width', 0, 100, 'linear');
  upsertKey(c, 'width', 1, 20, 'linear');
  const s2 = animatedSvg(project([c]));
  assert.match(s2, /attributeName="cx"[^>]*values="50;50;50"/);
  assert.match(s2, /attributeName="rx"[^>]*values="50;10;10"/);
});

test('resizing scales the size keyframes; animated size stays a rectangle', () => {
  const n = bar();
  upsertKey(n, 'width', 0, 0, 'linear');
  upsertKey(n, 'width', 1, 200, 'linear');
  assert.ok(transformGeometry(n, [0.5, 0, 0, 2, 0, 0]));
  assert.deepEqual(n.tracks.width!.map((k) => k.value), [0, 100]);
  assert.equal(n.geom.height, 80);
  assert.equal(ensureEditablePoints(n), false);
  assert.equal(n.type, 'rect');
});

test('drawn rectangles (paths): stretched around the pivot, corner radius kept, d animated', () => {
  const n = makeShape('rect', { x: 100, y: 100 }, { x: 300, y: 140 }, opts, 'bar');
  n.anchor = { x: 100, y: 120 };
  assert.equal(resolveProps(n, 0).width, 200);
  upsertKey(n, 'width', 0, 50, 'easeOut');
  upsertKey(n, 'width', 1, 200, 'linear');
  const mid = staticSvg(project([n]), 0);
  const xs = [...mid.matchAll(/[ML](\d+(?:\.\d+)?) /g)].map((m) => Number(m[1]));
  assert.ok(Math.max(...xs) <= 150.01 && Math.min(...xs) >= 100, String(xs));
  assert.ok(n.geom.points!.every((p) => p.radius === 8));
  const svg = animatedSvg(project([n]));
  assert.match(svg, /<animate attributeName="d"[^>]*calcMode="spline"/);
  // Width and height on different keyframe times: written per frame.
  upsertKey(n, 'height', 0.5, 10, 'linear');
  upsertKey(n, 'height', 1.5, 40, 'linear');
  assert.match(animatedSvg(project([n])), /<animate attributeName="d"[^>]*calcMode="discrete"/);
  // No morphing while the size is animated.
  assert.equal(n.tracks.shape, undefined);
});

test('setting a size of zero keeps the outline, so it can grow back', () => {
  const n = makeShape('rect', { x: 100, y: 100 }, { x: 300, y: 140 }, opts, 'bar');
  n.anchor = { x: 100, y: 120 };
  setPropValue(n, 'width', 0, 0);
  assert.equal(resolveProps(n, 0).width, 0);
  assert.equal(Math.max(...n.geom.points!.map((p) => p.x)), 300); // outline untouched
  toggleKeyAt(n, 'width', 0);
  upsertKey(n, 'width', 1, 400, 'linear');
  const xs = (t: number) => { const m = [...staticSvg(project([n]), t).matchAll(/[ML](\d+(?:\.\d+)?) /g)].map((q) => Number(q[1])); return [Math.min(...m), Math.max(...m)]; };
  assert.deepEqual(xs(0), [100, 100]);
  assert.deepEqual(xs(1), [100, 500]);
  setPropValue(n, 'width', 1, 250);
  assert.deepEqual(xs(1), [100, 350]);
});
