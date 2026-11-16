import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashKind, dashPreset, expandStrokeAlign, needsAlign, strokeStyleAttrs } from './strokes';
import { animatedSvg, staticSvg } from './svgExport';
import { pathNode } from './shapes';
import { rectPoints } from './pathPoints';
import { setPropValue, toggleKeyAt } from './keyframes';
import { emptyProject } from './sample';

test('dash presets follow the stroke width and are recognised again', () => {
  assert.deepEqual(dashPreset('dashed', 4).dash, [12, 8]);
  assert.equal(dashPreset('dotted', 4).cap, 'round');
  assert.equal(dashKind(dashPreset('dashdot', 3).dash, 3), 'dashdot');
  assert.equal(dashKind([5, 1, 1], 3), 'custom');
  assert.equal(dashKind(undefined, 3), 'solid');
});

test('stroke attributes: defaults round, dashes wait while "draw" animates', () => {
  assert.deepEqual(strokeStyleAttrs(undefined, { draw: 1, dashOffset: 0 }), { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const st = { dash: [6, 3], cap: 'butt' as const, join: 'miter' as const };
  const a = strokeStyleAttrs(st, { draw: 1, dashOffset: 4 });
  assert.equal(a['stroke-dasharray'], '6 3');
  assert.equal(a['stroke-dashoffset'], '4');
  assert.equal(a['stroke-linecap'], 'butt');
  assert.equal(strokeStyleAttrs(st, { draw: 0.5, dashOffset: 4 })['stroke-dasharray'], undefined);
});

test('inside / outside strokes become fill + doubled, masked stroke; open lines stay centred', () => {
  const n = pathNode('r', rectPoints(0, 0, 100, 100), true, { fill: '#f00', stroke: '#000', strokeWidth: 6 });
  n.base.x = 20; n.base.opacity = 0.5;
  n.strokeStyle = { align: 'inside' };
  setPropValue(n, 'strokeWidth', 0, 6); toggleKeyAt(n, 'strokeWidth', 0); setPropValue(n, 'strokeWidth', 1, 10);
  assert.ok(needsAlign(n));
  const g = expandStrokeAlign(n);
  assert.equal(g.type, 'group');
  assert.equal(g.id, n.id);
  assert.equal(g.base.x, 20);
  const [fill, stroke, clip] = g.children!;
  assert.equal(fill.base.stroke, 'none');
  assert.equal(fill.base.x, 0);
  assert.equal(stroke.base.fill, 'none');
  assert.equal(stroke.base.strokeWidth, 12);
  assert.deepEqual(stroke.tracks.strokeWidth!.map((k) => k.value), [12, 20]);
  assert.equal(stroke.mask!.id, clip.id);
  assert.equal(stroke.mask!.invert, undefined);
  n.strokeStyle = { align: 'outside' };
  assert.equal(expandStrokeAlign(n).children![1].mask!.invert, true);
  const line = pathNode('l', [{ x: 0, y: 0 }, { x: 10, y: 0 }], false, { stroke: '#000' });
  line.strokeStyle = { align: 'outside' };
  assert.equal(expandStrokeAlign(line), line);
});

test('exports carry stroke styles and inside strokes', () => {
  const n = pathNode('r', rectPoints(10, 10, 100, 100), true, { fill: '#f00', stroke: '#000', strokeWidth: 6 });
  n.strokeStyle = { dash: [8, 4], cap: 'butt', join: 'bevel', align: 'inside' };
  toggleKeyAt(n, 'dashOffset', 0); setPropValue(n, 'dashOffset', 2, 24);
  const p = emptyProject(); p.nodes = [n];
  const still = staticSvg(p, 1);
  assert.ok(still.includes('stroke-dasharray="8 4"') && still.includes('stroke-linejoin="bevel"') && still.includes('stroke-linecap="butt"'));
  assert.ok(still.includes('stroke-dashoffset="12"'));
  assert.ok(still.includes('<mask ') && still.includes('kf-mask-white') && still.includes('stroke-width="12"'));
  const anim = animatedSvg(p);
  assert.ok(anim.includes('stroke-dashoffset:24px'));
  assert.ok(anim.includes('<mask '));
});
