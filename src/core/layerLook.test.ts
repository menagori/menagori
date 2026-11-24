import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layerAffine, layerTransformSvg } from './stretch';
import { drawList, transformAttrMatrix } from './drawList';
import type { DrawItem } from './drawList';
import { animatedSvg, staticSvg, exportCheck } from './svgExport';
import { lottieAnimation } from './lottie';
import { emptyProject } from './sample';
import { pathNode } from './shapes';
import type { Project, SceneNode } from './types';

const close = (a: number[], b: number[], tol = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${a} vs ${b}`));

test('slant: the matrix leans the layer along its own x, round its pivot, with or without turn and stretch', () => {
  const m = layerAffine(0, 0, { x: 0, y: 0 }, 0, 1, 0, 0, 45);
  close([...m], [1, 0, 1, 1, 0, 0]); // skewX(45°): x moves by y
  for (const [r, k, s, ang, sk] of [[30, 1.5, 0, 0, 20], [-40, 0.8, 0.3, 15, -25], [0, 1, -0.4, 90, 60]]) {
    const a = { x: 12, y: -7 };
    close(transformAttrMatrix(layerTransformSvg(30, 40, a, r, k, s, ang, String, sk)), layerAffine(30, 40, a, r, k, s, ang, sk), 1e-6);
  }
  // The pivot stays put.
  const p = layerAffine(0, 0, { x: 10, y: 20 }, 0, 1, 0, 0, 30);
  close([p[0] * 10 + p[2] * 20 + p[4], p[1] * 10 + p[3] * 20 + p[5]], [10, 20], 1e-9);
});

function project(): { p: Project; n: SceneNode } {
  const p = emptyProject();
  p.duration = 2;
  const n = pathNode('sq', [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }], true, { fill: '#ff0000', stroke: 'none' });
  n.base.skew = 20;
  n.base.blur = 6;
  n.shadow = { color: '#000000', x: 3, y: 4, blur: 8, opacity: 0.5 };
  n.blend = 'multiply';
  p.nodes = [n];
  return { p, n };
}

test('the draw list carries slant, blend and shadow on the layer, and blur round its content', () => {
  const { p } = project();
  const layer = drawList(p, 0).items[0] as Extract<DrawItem, { kind: 'layer' }>;
  assert.equal(layer.kind, 'layer');
  assert.equal(layer.skew, 20);
  assert.equal(layer.blend, 'multiply');
  assert.equal(layer.shadow?.opacity, 0.5);
  assert.equal(layer.body[0].kind, 'blur');
  assert.equal((layer.body[0] as { radius: number }).radius, 6);
});

test('static SVG: blur and shadow filters, blend mode and skew', () => {
  const { p } = project();
  const svg = staticSvg(p, 0);
  assert.match(svg, /<feGaussianBlur stdDeviation="3"/);
  assert.match(svg, /<feDropShadow dx="3" dy="4" stdDeviation="4" flood-color="#000000" flood-opacity="0.5"\/>/);
  assert.match(svg, /mix-blend-mode:multiply/);
  assert.match(svg, /skewX\(20\)/);
});

test('animated SVG: keyed blur plays with SMIL, keyed slant with CSS; shadow and blend around the layer', () => {
  const { p, n } = project();
  n.tracks.blur = [{ id: 'a', time: 0, value: 0, easing: 'linear' }, { id: 'b', time: 2, value: 10, easing: 'linear' }];
  n.tracks.skew = [{ id: 'c', time: 0, value: 0, easing: 'linear' }, { id: 'd', time: 2, value: 30, easing: 'linear' }];
  const svg = animatedSvg(p);
  assert.match(svg, /<animate attributeName="stdDeviation"[^>]*values="0;5"/);
  assert.match(svg, /skewX\(30deg\)/);
  assert.match(svg, /feDropShadow/);
  assert.match(svg, /mix-blend-mode:multiply/);
});

test('Lottie: slant as skew (its sign the other way); blur, shadow and blend are noted as left out', () => {
  const { p } = project();
  const json = JSON.stringify(lottieAnimation(p).json);
  assert.match(json, /"sk":\{"a":0,"k":-20\}/);
  assert.ok(exportCheck(p, 'lottie').some((s) => /Blur, shadows and blend modes/.test(s)));
});
