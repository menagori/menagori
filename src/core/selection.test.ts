import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invertIds, sameColorKey, sameLookIds, selectableIds } from './selection';
import { applyStyle, styleOf } from './style';
import { emptyGroup } from './groups';
import { resolveProps } from './interpolate';
import { pathNode } from './shapes';
import type { SceneNode } from './types';

const sq = (name: string, style: Partial<SceneNode['base']>) =>
  pathNode(name, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], true, style);

test('select all: visible, unlocked layers of the level only', () => {
  const a = sq('a', {}), b = { ...sq('b', {}), hidden: true }, c = { ...sq('c', {}), locked: true }, d = sq('d', {});
  assert.deepEqual(selectableIds([a, b, c, d]), [a.id, d.id]);
});

test('invert selection: skips the selected, hidden, locked and groups holding a selected layer', () => {
  const a = sq('a', {}), inner = sq('inner', {}), b = sq('b', {});
  const g = { ...emptyGroup('g', { x: 0, y: 0 }), children: [inner] };
  const hidden = { ...sq('h', {}), hidden: true };
  assert.deepEqual(invertIds([a, g, b, hidden], [a.id]), [g.id, b.id]);
  assert.deepEqual(invertIds([a, g, b], [inner.id]), [a.id, b.id]);
});

test('colours match however they are written', () => {
  assert.equal(sameColorKey(' #FFF '), '#ffffff');
  assert.equal(sameColorKey('#FfFfFf'), '#ffffff');
});

test('select same fill: finds layers inside groups, ignores hidden and locked ones', () => {
  const ref = sq('ref', { fill: '#F00' });
  const same = sq('same', { fill: '#ff0000' });
  const other = sq('other', { fill: '#00f' });
  const deep = sq('deep', { fill: '#ff0000' });
  const locked = { ...sq('locked', { fill: '#f00' }), locked: true };
  const g = { ...emptyGroup('g', { x: 0, y: 0 }), children: [deep, other] };
  const ids = sameLookIds([ref, same, g, locked], [ref], 0, 'fill');
  assert.deepEqual(ids.sort(), [ref.id, same.id, deep.id].sort());
});

test('select same stroke: colour and width must both match; no stroke selects nothing', () => {
  const ref = sq('ref', { stroke: '#000', strokeWidth: 2 });
  const same = sq('same', { stroke: '#000000', strokeWidth: 2 });
  const thicker = sq('thicker', { stroke: '#000', strokeWidth: 4 });
  assert.deepEqual(sameLookIds([ref, same, thicker], [ref], 0, 'stroke').sort(), [ref.id, same.id].sort());
  const bare = sq('bare', { stroke: 'none' });
  assert.deepEqual(sameLookIds([bare, same], [bare], 0, 'stroke'), []);
});

test('select same fill reads the colour at the playhead', () => {
  const ref = sq('ref', { fill: '#000' });
  ref.tracks.fill = [{ id: 'k1', time: 0, value: '#000000', easing: 'hold' }, { id: 'k2', time: 1, value: '#ff0000', easing: 'hold' }];
  const red = sq('red', { fill: '#f00' });
  assert.deepEqual(sameLookIds([ref, red], [ref], 0, 'fill'), [ref.id]);
  assert.deepEqual(sameLookIds([ref, red], [ref], 1, 'fill').sort(), [ref.id, red.id].sort());
});

test('copy style: colours, widths, stroke style and width profile go across; a group passes it in', () => {
  const src = sq('src', { fill: '#123456', stroke: '#abcdef', strokeWidth: 5, opacity: 0.5, fillOpacity: 0.8 });
  src.strokeStyle = { dash: [4, 2], cap: 'butt' };
  src.widthProfile = [{ at: 0, w: 1 }, { at: 1, w: 3 }];
  const style = styleOf(src, 0)!;
  const a = sq('a', {}), b = sq('b', {});
  b.strokeStyle = { join: 'bevel' };
  const g = { ...emptyGroup('g', { x: 0, y: 0 }), children: [a, b] };
  applyStyle(g, style, 0);
  for (const n of [a, b]) {
    const p = resolveProps(n, 0);
    assert.equal(p.fill, '#123456');
    assert.equal(p.stroke, '#abcdef');
    assert.equal(p.strokeWidth, 5);
    assert.equal(p.opacity, 0.5);
    assert.equal(p.fillOpacity, 0.8);
    assert.deepEqual(n.strokeStyle, { dash: [4, 2], cap: 'butt' });
    assert.deepEqual(n.widthProfile, [{ at: 0, w: 1 }, { at: 1, w: 3 }]);
  }
  // Changing the copy later does not change the pasted layers.
  style.strokeStyle!.dash!.push(9);
  assert.deepEqual(a.strokeStyle, { dash: [4, 2], cap: 'butt' });
});

test('paste style keys an animated property at the playhead and leaves its other keys alone', () => {
  const src = sq('src', { fill: '#00ff00' });
  const n = sq('n', { fill: '#000' });
  n.tracks.fill = [{ id: 'k1', time: 0, value: '#000000', easing: 'linear' }, { id: 'k2', time: 2, value: '#ffffff', easing: 'linear' }];
  applyStyle(n, styleOf(src, 0)!, 1);
  assert.equal(n.tracks.fill!.length, 3);
  assert.equal(resolveProps(n, 1).fill, '#00ff00');
  assert.equal(resolveProps(n, 2).fill, '#ffffff');
  assert.equal(n.base.fill, '#000');
});

test('a source without a stroke style or width profile clears them on the target', () => {
  const src = sq('src', {});
  const n = sq('n', {});
  n.strokeStyle = { dash: [1, 1] };
  n.widthProfile = [{ at: 0, w: 2 }];
  n.widthDraw = 'mask';
  applyStyle(n, styleOf(src, 0)!, 0);
  assert.equal(n.strokeStyle, undefined);
  assert.equal(n.widthProfile, undefined);
  assert.equal(n.widthDraw, undefined);
});

test('an empty group has no style', () => {
  assert.equal(styleOf(emptyGroup('g', { x: 0, y: 0 }), 0), null);
});

test('copy style: only the chosen parts go across', () => {
  const src = sq('src', { fill: '#123456', stroke: '#abcdef', strokeWidth: 5, opacity: 0.5 });
  src.strokeStyle = { dash: [4, 2] };
  const n = sq('n', { fill: '#000000', stroke: '#000000', strokeWidth: 1, opacity: 1 });
  applyStyle(n, styleOf(src, 0)!, 0, ['fill']);
  const p = resolveProps(n, 0);
  assert.equal(p.fill, '#123456');
  assert.equal(p.stroke, '#000000');
  assert.equal(p.strokeWidth, 1);
  assert.equal(p.opacity, 1);
  assert.equal(n.strokeStyle, undefined);
  applyStyle(n, styleOf(src, 0)!, 0, ['stroke']);
  assert.equal(resolveProps(n, 0).stroke, '#abcdef');
  assert.equal(resolveProps(n, 0).strokeWidth, 5);
  assert.deepEqual(n.strokeStyle, { dash: [4, 2] });
});

test('copy style: effects (blend, shadow, blur) only when chosen, and none by default', () => {
  const src = sq('src', {});
  src.blend = 'multiply';
  src.shadow = { color: '#000000', x: 4, y: 6, blur: 8, opacity: 0.4 };
  src.base.blur = 3;
  const a = sq('a', {}), b = sq('b', {});
  applyStyle(a, styleOf(src, 0)!, 0);
  assert.equal(a.blend, undefined);
  assert.equal(a.shadow, undefined);
  assert.equal(resolveProps(a, 0).blur ?? 0, 0);
  applyStyle(b, styleOf(src, 0)!, 0, ['effects']);
  assert.equal(b.blend, 'multiply');
  assert.deepEqual(b.shadow, src.shadow);
  assert.notEqual(b.shadow, src.shadow);
  assert.equal(resolveProps(b, 0).blur, 3);
  // A source without effects clears them, and does not write a blur of 0 on a layer without one.
  const plain = sq('plain', {});
  applyStyle(b, styleOf(plain, 0)!, 0, ['effects']);
  assert.equal(b.blend, undefined);
  assert.equal(b.shadow, undefined);
  const c = sq('c', {});
  applyStyle(c, styleOf(plain, 0)!, 0, ['effects']);
  assert.equal(c.base.blur, undefined);
});
