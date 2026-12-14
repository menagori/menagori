import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawList, layerMatrix, transformAttrMatrix } from './drawList';
import type { DrawLayer } from './drawList';
import { layerAffine, layerTransformSvg, maxAxisScale, stretchCss, stretchLinear, stretchSvg } from './stretch';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { animatedSvg, staticSvg } from './svgExport';
import { movePivot, parentToLocal } from './transformGeom';
import { resolveProps } from './interpolate';
import type { Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);
const close = (a: number[], b: number[], eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`));
const ap = (m: number[], x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

test('stretch keeps the area and stretches along its direction only', () => {
  const m = stretchLinear(0.5, 30);
  assert.ok(Math.abs(m[0] * m[3] - m[1] * m[2] - 1) < 1e-12);
  const r = (30 * Math.PI) / 180, along = { x: Math.cos(r), y: Math.sin(r) }, across = { x: -Math.sin(r), y: Math.cos(r) };
  const A = ap([...m, 0, 0], along.x, along.y), C = ap([...m, 0, 0], across.x, across.y);
  close([A.x, A.y], [along.x * 1.5, along.y * 1.5]);
  close([C.x, C.y], [across.x / 1.5, across.y / 1.5]);
  close(stretchLinear(0, 45), [1, 0, 0, 1]);
});

test('the matrix and the SVG transform string are the same transform', () => {
  for (const [s, ang, r, k] of [[0, 0, 0, 1], [0.4, 0, 0, 1], [-0.3, 60, 25, 1.5], [1.2, -110, 200, 0.7]]) {
    const a = { x: 12, y: -7 };
    const m = layerAffine(30, 40, a, r, k, s, ang);
    close(transformAttrMatrix(layerTransformSvg(30, 40, a, r, k, s, ang)), m, 1e-9);
    // The CSS form describes the same stretch.
    if (s) close(transformAttrMatrix(stretchCss(s, ang).replace(/deg/g, '').replace(/,/g, ' ')).slice(0, 4), stretchLinear(s, ang), 1e-9);
  }
  // Without a stretch the string is exactly what the renderers wrote before.
  assert.equal(layerTransformSvg(1, 2, { x: 3, y: 4 }, 5, 6), 'translate(1 2) translate(3 4) rotate(5) scale(6) translate(-3 -4)');
  assert.equal(stretchSvg(0, 30), '');
});

test('the pivot does not move: stretch is applied round it, outside the rotation', () => {
  const a = { x: 50, y: 20 };
  const m = layerAffine(10, 5, a, 70, 1.3, 0.6, 15);
  close(Object.values(ap(m, a.x, a.y)), [a.x + 10, a.y + 5], 1e-9);
  // Spinning does not turn the squash: the stretch direction stays put in the parent.
  const sq = (rot: number) => { const k = layerAffine(0, 0, { x: 0, y: 0 }, rot, 1, -0.5, 0); const p = ap(k, 10, 0), q = ap(k, 0, 10); return [Math.hypot(p.x, p.y), Math.hypot(q.x, q.y)]; };
  // With rotation 90 the layer's own x axis points down, which is across the stretch.
  close(sq(0), [5, 20]); close(sq(90), [20, 5]);
});

test('the draw list, the still SVG and the animated SVG all draw a stretch', () => {
  const b = makeShape('ellipse', { x: 100, y: 100 }, { x: 160, y: 160 }, o, 'ball');
  b.base.stretch = -0.4; b.base.stretchAngle = 90;
  const [l] = drawList(proj([b]), 0).items as DrawLayer[];
  close(layerMatrix(l), layerAffine(l.x, l.y, b.anchor, 0, 1, -0.4, 90));
  assert.match(staticSvg(proj([b]), 0), /rotate\(90\) scale\(0\.6 1\.667\d?\) rotate\(-90\)/);
  assert.match(animatedSvg(proj([b])), /rotate\(90\) scale\(0\.6 1\.667\d?\) rotate\(-90\)/);
  // No stretch: nothing about it is written.
  const plain = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, o, 'r');
  assert.doesNotMatch(staticSvg(proj([plain]), 0) + animatedSvg(proj([plain])), /scale\([\d.]+[ ,][\d.]+\)/);
});

test('animated stretch: stops at the frames where a straight CSS blend would be off, few on holds', () => {
  const b = makeShape('ellipse', { x: 0, y: 0 }, { x: 50, y: 50 }, o, 'ball');
  upsertKey(b, 'stretch', 0, 0, 'linear'); upsertKey(b, 'stretch', 0.2, -0.5, 'easeOut'); upsertKey(b, 'stretch', 0.5, 0, 'linear');
  const svg = animatedSvg(proj([b]));
  const stops = (svg.match(/scale\([\d.]+,[\d.]+\)/g) ?? []).length;
  assert.ok(stops >= 4 && stops <= 18, `stops: ${stops}`); // 0.5 s of change at 30 fps, then one hold
  assert.match(svg, /transform-origin/);
  // At a frame the stop is exactly menagori's value.
  const p = resolveProps(b, 0.1);
  const sx = (1 + p.stretch!).toFixed(4).replace(/0+$/, '');
  assert.ok(svg.includes(`scale(${sx},`), `has ${sx}`);
});

test('moving the pivot keeps a stretched layer in place; parentToLocal inverts the layer', () => {
  const n = makeShape('rect', { x: 0, y: 0 }, { x: 80, y: 40 }, o, 'r');
  n.base.rotation = 30; n.base.stretch = 0.5; n.base.stretchAngle = 20;
  const before = layerAffine(n.base.x, n.base.y, n.anchor, 30, 1, 0.5, 20);
  const q = { x: 70, y: 35 };
  const P = ap(before, q.x, q.y);
  const back = parentToLocal(n, P, n.base.x, n.base.y, 30, 1, 0.5, 20);
  close([back.x, back.y], [q.x, q.y], 1e-9);
  movePivot(n, { x: 5, y: 33 }, 30, 1, 0.5, 20);
  const after = layerAffine(n.base.x, n.base.y, n.anchor, 30, 1, 0.5, 20);
  const P2 = ap(after, q.x, q.y);
  close([P2.x, P2.y], [P.x, P.y], 2e-3); // positions are rounded to 3 decimals
});

test('curve detail follows the most stretched direction', () => {
  assert.ok(Math.abs(maxAxisScale(stretchLinear(1, 30)) - 2) < 1e-9);
  assert.ok(Math.abs(maxAxisScale([0, 3, -3, 0]) - 3) < 1e-9);
  assert.ok(Math.abs(maxAxisScale(layerAffine(0, 0, { x: 0, y: 0 }, 40, 1.5, -0.5, 10)) - 3) < 1e-9);
});
