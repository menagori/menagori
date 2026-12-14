import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listSuggestions, suggestionSaving, layerBytes, measurableLayers, rectMorphPlan } from './suggest';
import { pathNode } from './shapes';
import { upsertKey } from './keyframes';
import { rectPoints } from './pathPoints';
import { resolveProps } from './interpolate';
import { parseProject } from './projectFile';
import { staticSvg } from './svgExport';
import type { Project, SceneNode, ShapeValue } from './types';

const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);

test('a rectangle morph that only grows becomes Width keys, pivot on the edge it grows from', () => {
  const n = pathNode('bar', rectPoints(50, 100, 10, 20, 4), true, { fill: '#000' });
  upsertKey(n, 'shape', 0, { points: rectPoints(50, 100, 10, 20, 4), closed: true }, 'easeOut');
  upsertKey(n, 'shape', 1.5, { points: rectPoints(50, 100, 300, 20, 4), closed: true }, 'linear');
  const p = proj([n]);
  assert.ok(rectMorphPlan(n));
  const s = listSuggestions(p).find((x) => x.kind === 'rectMorph')!;
  assert.ok(s?.fix);
  const saving = suggestionSaving(p, s)!;
  const widthAt = (t: number) => { const pts = (resolveProps(p.nodes[0], t).shape ?? { points: p.nodes[0].geom.points! }).points; return [Math.min(...pts.map((q) => q.x)), Math.max(...pts.map((q) => q.x))]; };
  const before = [0, 0.4, 0.9, 1.5].map(widthAt);
  s.fix!(p);
  const m = p.nodes[0];
  assert.equal(m.tracks.shape, undefined);
  assert.deepEqual(m.tracks.width!.map((k) => k.value), [10, 300]);
  assert.equal(m.tracks.width![0].easing, 'easeOut');
  assert.equal(m.tracks.height, undefined);
  assert.equal(m.anchor.x, 50);
  // Same box at every moment.
  [0, 0.4, 0.9, 1.5].forEach((t, i) => {
    const r = resolveProps(m, t);
    assert.ok(Math.abs(50 + r.width! - before[i][1]) < 0.02 && before[i][0] === 50, `t=${t}: ${r.width} vs ${before[i]}`);
    assert.match(staticSvg(p, t), /A4 4/); // round corners kept
  });
  assert.ok(saving > 0, `saves ${saving}`);
});

test('a morph that also moves is not offered', () => {
  const n = pathNode('bar', rectPoints(50, 100, 10, 20), true, { fill: '#000' });
  upsertKey(n, 'shape', 0, { points: rectPoints(50, 100, 10, 20), closed: true });
  upsertKey(n, 'shape', 1, { points: rectPoints(80, 100, 10, 20), closed: true });
  assert.equal(rectMorphPlan(n), null);
});

test('examples: brush draw-on gets the light mask suggestion, with a big saving', () => {
  const p = parseProject(readFileSync(new URL('../../examples/07-title-card.menagori.json', import.meta.url), 'utf8'));
  const list = listSuggestions(p);
  const s = list.find((x) => x.kind === 'maskDraw' && x.fix)!;
  assert.ok(s, list.map((x) => x.kind).join());
  const saving = suggestionSaving(p, s)!;
  assert.ok(saving > 50_000, `saving ${saving}`);
  const costs = measurableLayers(p).map((l) => layerBytes(p, l.id));
  assert.ok(costs.length > 3 && costs.some((c) => c > 50_000));
});

test('Width and Height at different times line up', () => {
  const n = pathNode('bar', rectPoints(0, 0, 100, 50), true, { fill: '#000' });
  upsertKey(n, 'width', 0, 100, 'linear'); upsertKey(n, 'width', 1, 200, 'linear');
  upsertKey(n, 'height', 0.5, 50, 'linear'); upsertKey(n, 'height', 2, 10, 'linear');
  const p = proj([n]);
  const s = listSuggestions(p).find((x) => x.kind === 'alignSize')!;
  const at = [0.25, 1.5].map((t) => resolveProps(n, t));
  s.fix!(p);
  const m = p.nodes[0];
  assert.deepEqual(m.tracks.width!.map((k) => k.time), [0, 0.5, 1, 2]);
  assert.deepEqual(m.tracks.height!.map((k) => k.time), [0, 0.5, 1, 2]);
  [0.25, 1.5].forEach((t, i) => { const r = resolveProps(m, t); assert.ok(Math.abs(r.width! - at[i].width!) < 1 && Math.abs(r.height! - at[i].height!) < 1); });
  assert.equal(listSuggestions(p).filter((x) => x.kind === 'alignSize').length, 0);
  void (null as unknown as ShapeValue);
});
