import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idMatchesLabel, importedName, isGeneratedId, styledClasses, svgIdFrom } from './svgNames';

test('a name as an SVG id', () => {
  assert.equal(svgIdFrom('Left arm'), 'Left_arm');
  assert.equal(svgIdFrom('Layer 1'), 'Layer_1');
  assert.equal(svgIdFrom('  a / b  '), 'a_b');
  assert.equal(svgIdFrom('3 stars'), '_3_stars');
  assert.equal(svgIdFrom('-x'), '_-x');
  assert.equal(svgIdFrom('Füchse'), 'Füchse');
  assert.equal(svgIdFrom('!!!'), '');
});

test('an id that is only the label cleaned up', () => {
  assert.ok(idMatchesLabel('Layer_1', 'Layer 1'));
  assert.ok(idMatchesLabel('arm_2', 'arm')); // unique suffix (Velori, Figma)
  assert.ok(idMatchesLabel('Layer_1_1_', 'Layer 1')); // Illustrator
  assert.ok(idMatchesLabel('Page-1-2', 'Page-1')); // Sketch
  assert.ok(!idMatchesLabel('arm-l', 'Left arm'));
  assert.ok(!idMatchesLabel('arms', 'arm'));
});

test('ids programs make up', () => {
  for (const id of ['path1234', 'g12', 'layer1', 'rect45-3', 'linearGradient9', '_x3C_Path_x3E_', 'kfg-abc', 'kfm-', 'g-nmf3k2a1b', 'k1b-nmf3k2a1b']) assert.ok(isGeneratedId(id), id);
  for (const id of ['arm', 'Layer_1', 'hero', 'path', 'paths1', 'logo2024']) assert.ok(!isGeneratedId(id), id);
});

test('classes the file styles itself', () => {
  const s = styledClasses('.st0{fill:red}.cls-1,.cls-2{stroke:#000}/* .note */ svg[data-clip="a.b"] .kfc0{display:none} .x{background:url(a.svg)}');
  assert.deepEqual([...s].sort(), ['cls-1', 'cls-2', 'kfc0', 'st0', 'x']);
});

test('imported names: label first, own id and classes kept in the name', () => {
  // Illustrator: the id is the label cleaned up, so the name stays plain.
  assert.equal(importedName({ id: 'Layer_1', label: 'Layer 1' }), 'Layer 1');
  // A developer's id and class.
  assert.equal(importedName({ id: 'arm-l', label: 'Left arm', className: 'limb' }), 'Left arm#arm-l.limb');
  // Inkscape: a label with a made-up id.
  assert.equal(importedName({ id: 'path1234', label: 'Arm' }), 'Arm');
  // Figma / Sketch: the id is the name.
  assert.equal(importedName({ id: 'Page-1' }), 'Page-1');
  // Made-up id and nothing else: no name.
  assert.equal(importedName({ id: 'path1234' }), null);
  assert.equal(importedName({}), null);
  // A group's <title> when nothing else names it.
  assert.equal(importedName({ id: 'g12', title: '  Fox  head ' }), 'Fox head');
  assert.equal(importedName({ label: 'Head', title: 'Ignored' }), 'Head');
  // Classes: styled ones, Velori's own and odd ones left out; no repeats.
  assert.equal(importedName({ label: 'Tail', className: 'st0 wag wag kfc 3d' }, new Set(['st0'])), 'Tail.wag');
  // Classes alone.
  assert.equal(importedName({ className: 'spin slow' }), '.spin.slow');
  // An id that can't be a token stays out (it could not be written back).
  assert.equal(importedName({ id: 'my arm', label: 'Arm' }), 'Arm');
});

