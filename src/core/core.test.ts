import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ease } from './easing';
import { lerpColor, normalizeColor, parseHex } from './color';
import { resolveProps, valueAt } from './interpolate';
import { applyPreset, PRESETS } from './presets';
import { moveKey, setPropValue, snapTime, toggleKeyAt, upsertKey } from './keyframes';
import { parseProject, serializeProject, withCurrentFormat } from './projectFile';
import { sampleProject } from './sample';
import { findNode, flattenForPanel } from './tree';
import type { Keyframe, SceneNode } from './types';
import { defaultBase } from './types';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

function node(): SceneNode {
  return { id: 'a', name: 'a', type: 'rect', base: defaultBase({ fill: '#000000' }), anchor: { x: 0, y: 0 }, geom: {}, tracks: {} };
}

test('easings start at 0 and end at 1', () => {
  for (const e of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'backOut'] as const) {
    near(ease(e, 0), 0);
    near(ease(e, 1), 1);
  }
  assert.ok(ease('backOut', 0.7) > 1, 'overshoot goes past 1');
  assert.equal(ease('hold', 0.99), 0);
});

test('valueAt holds before/after and interpolates between', () => {
  const keys: Keyframe[] = [
    { id: '1', time: 1, value: 10, easing: 'linear' },
    { id: '2', time: 2, value: 20, easing: 'linear' },
  ];
  assert.equal(valueAt(keys, 0, 0), 10);
  assert.equal(valueAt(keys, 3, 0), 20);
  near(valueAt(keys, 1.5, 0) as number, 15);
  assert.equal(valueAt([], 1, 7), 7);
});

test('colours blend; none switches halfway', () => {
  assert.deepEqual(parseHex('#fff'), [255, 255, 255, 1]);
  assert.equal(lerpColor('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(lerpColor('none', '#ffffff', 0.4), 'none');
  assert.equal(lerpColor('none', '#ffffff', 0.6), '#ffffff');
  assert.equal(normalizeColor('rgb(255, 0, 0)', '#000'), '#ff0000');
  assert.equal(normalizeColor('Red', '#000'), '#ff0000');
  assert.equal(normalizeColor('url(#grad)', '#999999'), '#999999');
});

test('setPropValue changes base until animated, then auto-keys', () => {
  const n = node();
  setPropValue(n, 'x', 0.5, 40);
  assert.equal(n.base.x, 40);
  assert.equal(Boolean(n.tracks.x), false);
  toggleKeyAt(n, 'x', 0); // key current value (40) at 0
  setPropValue(n, 'x', 1, 100); // now auto-keys
  assert.equal(n.tracks.x?.length, 2);
  near(resolveProps(n, 0.5).x, 40 + (100 - 40) * ease('easeInOut', 0.5));
});

test('toggleKeyAt removes the key and keeps the value', () => {
  const n = node();
  upsertKey(n, 'opacity', 1, 0.25);
  toggleKeyAt(n, 'opacity', 1);
  assert.equal(n.tracks.opacity, undefined);
  assert.equal(n.base.opacity, 0.25);
});

test('moveKey keeps order and replaces a key it lands on', () => {
  const n = node();
  const a = upsertKey(n, 'x', 0, 0);
  upsertKey(n, 'x', 1, 10);
  upsertKey(n, 'x', 2, 20);
  moveKey(n, 'x', a.id, 2);
  assert.deepEqual(n.tracks.x?.map((k) => k.time), [1, 2]);
  assert.equal(n.tracks.x?.[1].value, 0);
});

test('snapTime snaps to frames inside the duration', () => {
  assert.equal(snapTime(0.51, 30, 3), 0.5);
  assert.equal(snapTime(-1, 30, 3), 0);
  assert.equal(snapTime(9, 30, 3), 3);
});

test('presets write plain keyframes', () => {
  const n = node();
  applyPreset(n, PRESETS.find((p) => p.id === 'fadeIn')!, 1, 3);
  assert.deepEqual(n.tracks.opacity?.map((k) => [k.time, k.value]), [[1, 0], [1.6, 1]]);
  // Re-applying at the same spot replaces instead of piling up.
  applyPreset(n, PRESETS.find((p) => p.id === 'fadeIn')!, 1, 3);
  assert.equal(n.tracks.opacity?.length, 2);
});

test('sample project round-trips through the file format', () => {
  const p = sampleProject();
  const back = parseProject(serializeProject(p));
  assert.equal(back.nodes.length, 2);
  const head = flattenForPanel(back).find((r) => r.node.name === 'fox-head');
  assert.ok(head);
  assert.ok(findNode(back.nodes, head!.node.id));
  near(resolveProps(head!.node, 0.6).draw, ease('easeOut', 0.5));
  assert.throws(() => parseProject('{"format":"other"}'), /not a Velori project/);
});

test('shifting moves a whole group animation and stays inside the timeline', async () => {
  const { applyShift, clampShift, keyRange } = await import('./shift');
  const p = sampleProject();
  const logo = p.nodes[0];
  const before = keyRange(logo, true)!;
  assert.deepEqual(before, [0, 1.65]);
  const dt = clampShift(5, before, p.duration, p.fps); // too far: clamped so the last key lands at 3s
  near(dt, 3 - 1.65);
  const target = structuredClone(logo);
  applyShift(target, logo, dt);
  const after = keyRange(target, true)!;
  near(after[0], dt);
  near(after[1], 3);
  // Only one property
  const head = structuredClone(logo.children![2]);
  head.tracks.opacity = [{ id: 'o', time: 0, value: 1, easing: 'linear' }];
  const moved = structuredClone(head);
  applyShift(moved, head, 0.5, 'draw');
  assert.deepEqual(moved.tracks.draw!.map((k) => k.time), [0.5, 1.7]);
  assert.equal(moved.tracks.opacity![0].time, 0);
});

test('several keyframes move, retime and delete together', async () => {
  const { moveKeysFrom, deleteKeys, allKeyRefs, setKeysEasing, liveRefs } = await import('./multiKey');
  const p = sampleProject();
  const refs = allKeyRefs(p.nodes).filter((r) => r.prop === 'opacity'); // ears + wordmark
  assert.equal(refs.length, 6);
  const target = structuredClone(p.nodes);
  moveKeysFrom(target, p.nodes, refs, 0.5);
  const wm = target[1];
  assert.deepEqual(wm.tracks.opacity!.map((k) => k.time), [2.1, 2.7]);
  assert.deepEqual(wm.tracks.y!.map((k) => k.time), [1.6, 2.3]); // untouched property
  setKeysEasing(target, refs, 'linear');
  assert.ok(wm.tracks.opacity!.every((k) => k.easing === 'linear'));
  deleteKeys(target, refs);
  assert.equal(wm.tracks.opacity, undefined);
  assert.equal(wm.base.opacity, 1);
  assert.equal(liveRefs(target, refs).length, 0);
});

test('project files keep guides and reference images, and drop broken entries', async () => {
  const { parseProject, serializeProject } = await import('./projectFile');
  const { emptyProject } = await import('./sample');
  const p = emptyProject();
  p.guides = [{ id: 'g1', axis: 'x', pos: 100 }, { id: 'g2', axis: 'z' as 'x', pos: 5 }];
  p.references = [
    { id: 'r1', name: 'sketch', src: 'data:image/png;base64,AAAA', x: 0, y: 0, width: 10, height: 10, opacity: 0.5, visible: true, locked: true },
    { id: 'r2', name: 'bad', src: 'x', x: 0, y: Number.NaN, width: 10, height: 10, opacity: 1, visible: true, locked: true },
  ];
  const back = parseProject(serializeProject(p));
  assert.deepEqual(back.guides, [{ id: 'g1', axis: 'x', pos: 100 }]);
  assert.deepEqual(back.references?.map((r) => r.id), ['r1']);
  const plain = parseProject(serializeProject(emptyProject()));
  assert.equal('guides' in plain, false);
});

test('export selection: only the picked layers, their groups and their masks stay', async () => {
  const { onlyLayers } = await import('./tree');
  const { emptyProject } = await import('./sample');
  const { pathNode } = await import('./shapes');
  const mk = (name: string) => pathNode(name, [{ x: 0, y: 0 }, { x: 10, y: 0 }], false, {});
  const a = mk('a'), b = mk('b'), m = mk('mask'), c = mk('c'), d = mk('d');
  b.mask = { id: m.id };
  const g = { ...mk('g'), type: 'group' as const, children: [c, d] };
  const p = { ...emptyProject(), nodes: [a, b, m, g] };
  const names = (list: typeof p.nodes): unknown[] => list.map((n) => (n.children ? [n.name, names(n.children)] : n.name));
  assert.deepEqual(names(onlyLayers(p, [b.id]).nodes), ['b', 'mask']);
  assert.deepEqual(names(onlyLayers(p, [d.id]).nodes), [['g', ['d']]]);
  assert.deepEqual(names(onlyLayers(p, [g.id, a.id]).nodes), ['a', ['g', ['c', 'd']]]);
});

test('flip: a layer mirrors about a line in its parent, position and rotation too', async () => {
  const { flipNode } = await import('./transformGeom');
  const { pathNode } = await import('./shapes');
  const n = pathNode('tri', [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 20 }], true, {});
  n.anchor = { x: 20, y: 10 };
  n.base.x = 100;
  n.base.rotation = 30;
  flipNode(n, 'h', 150); // the anchor sits at x = 120; mirrored about 150 it goes to 180
  assert.equal(n.anchor.x + n.base.x, 180);
  assert.equal(n.base.rotation, -30);
  assert.deepEqual(n.geom.points!.map((q) => q.x), [40, 0, 40]);
  assert.deepEqual(n.geom.points!.map((q) => q.y), [0, 0, 20]);
});

test('projects saved as Keyfox (before the rename) open as Velori projects', () => {
  const old = { format: 'keyfox', version: 1, name: 'old', width: 100, height: 80, fps: 30, duration: 2, background: '#fff', nodes: [] };
  assert.equal(parseProject(JSON.stringify(old)).format, 'velori');
  assert.equal(withCurrentFormat(old).format, 'velori');
  assert.throws(() => parseProject(JSON.stringify({ ...old, format: 'other' })), /not a Velori project/);
});

test('colours to hue / saturation / value and back', async () => {
  const { hexToHsv, hsvToHex } = await import('./color');
  assert.deepEqual(hexToHsv('#ff0000'), { h: 0, s: 1, v: 1 });
  assert.equal(hsvToHex(120, 1, 1), '#00ff00');
  assert.equal(hsvToHex(240, 0.5, 0.5), '#404080');
  for (const c of ['#123456', '#abcdef', '#ff8800', '#000000', '#ffffff', '#7f7f7f']) {
    const { h, s, v } = hexToHsv(c)!;
    assert.equal(hsvToHex(h, s, v), c);
  }
  assert.equal(hexToHsv('none'), null);
});
