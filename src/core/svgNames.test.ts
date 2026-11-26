import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { IdBook, idMatchesLabel, importedName, isGeneratedId, layerName, nameMarkup, outerElement, styledClasses, svgIdFrom } from './svgNames';
import { animatedSvg, clipsSvg, staticSvg } from './svgExport';
import { parseProject } from './projectFile';
import { makeShape } from './shapes';
import { defaultBase } from './types';
import type { Project, SceneNode } from './types';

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

test('unique ids, in writing order; Velori-like ids kept apart', () => {
  const b = new IdBook();
  assert.deepEqual(['arm', 'arm', 'leg', 'arm', 'kfg-1', 'path12', ''].map((w) => b.take(w)), ['arm', 'arm_2', 'leg', 'arm_3', '_kfg-1', '_path12', '']);
  assert.ok(!isGeneratedId('_kfg-1') && !isGeneratedId('_path12'));
});

test('only named layers get attributes; data-name only when the id differs', () => {
  const b = new IdBook();
  assert.equal(layerName({ name: 'Rectangle 3' }, b), null);
  assert.deepEqual(layerName({ name: 'hero', named: true }, b), { id: 'hero', label: 'hero' });
  assert.deepEqual(layerName({ name: 'Left  arm', named: true }, b), { id: 'Left_arm', dataName: 'Left arm', label: 'Left arm' });
  assert.deepEqual(layerName({ name: 'hero', named: true }, b), { id: 'hero_2', dataName: 'hero', label: 'hero' });
  assert.deepEqual(layerName({ name: '★', named: true }, b), { dataName: '★', label: '★' });
});

test('names go on the one outer element, else on a group round the markup', () => {
  assert.deepEqual(outerElement('<g a="1"><path d="M0 0"/></g>'), { tag: 'g', openEnd: 9, selfClosing: false });
  assert.deepEqual(outerElement('<path d="M0 0"/>'), { tag: 'path', openEnd: 16, selfClosing: true });
  assert.equal(outerElement('<defs></defs><g></g>'), null);
  assert.equal(outerElement('<g></g><g></g>'), null);
  const a = { id: 'arm', dataName: 'Arm "L"', label: 'Arm "L"' };
  assert.equal(nameMarkup('<g class="c0"><path/></g>', a), '<g class="c0" id="arm" data-name="Arm &quot;L&quot;"><path/></g>');
  assert.equal(nameMarkup('<g><path/></g>', a, true), '<g id="arm" data-name="Arm &quot;L&quot;"><title>Arm &quot;L&quot;</title><path/></g>');
  assert.equal(nameMarkup('<path d="M0 0"/>', { id: 'x', label: 'x' }), '<path d="M0 0" id="x"/>');
  assert.equal(nameMarkup('<path d="M0 0"/>', { id: 'x', label: 'x' }, true), '<g id="x"><title>x</title><path d="M0 0"/></g>');
  assert.equal(nameMarkup('<defs/><g/>', { id: 'x', label: 'x' }), '<g id="x"><defs/><g/></g>');
  assert.equal(nameMarkup('<g id="kf-1"/>', { id: 'x', label: 'x' }), '<g id="x"><g id="kf-1"/></g>');
});

const examples = readdirSync('examples').filter((f) => f.endsWith('.velori.json')).sort();
const nameAll = (nodes: SceneNode[]) => nodes.forEach((n, i) => { n.name = i % 3 ? 'part' : `Part ${n.name}`; n.named = true; if (n.children) nameAll(n.children); });
const ids = (svg: string) => [...svg.matchAll(/<[a-zA-Z][^>]*?\sid="([^"]*)"/g)].map((m) => m[1]);

test('every example: names off writes no names; on, every id is unique and every named layer is in the file', () => {
  for (const f of examples) {
    const p = parseProject(readFileSync(`examples/${f}`, 'utf8'));
    assert.ok(!/data-name=/.test(animatedSvg(p)), f);
    nameAll(p.nodes);
    for (const svg of [animatedSvg(p, { names: 'ids' }), staticSvg(p, p.duration / 2, { names: 'ids' })]) {
      const all = ids(svg);
      assert.equal(new Set(all).size, all.length, `${f}: repeated id`);
      assert.ok(!/<[a-zA-Z][^>]*\sid="[^"]*"[^>]*\sid="/.test(svg), `${f}: two ids on one element`);
      assert.ok(all.some((id) => id === 'part' || id.startsWith('Part_')), `${f}: no names written`);
    }
  }
});

const art = (): Project => ({ format: 'velori', version: 1, name: 't', width: 200, height: 200, fps: 30, duration: 1, background: '#fff', nodes: [] });

test('named layers: not merged, titles on groups, masks named round the mask', () => {
  const p = art();
  const sq = (x: number, name: string) => makeShape('rect', { x, y: 0 }, { x: x + 20, y: 20 }, { fill: '#f00', stroke: 'none', strokeWidth: 0 } as never, name);
  const [a, b, ...more] = [sq(0, 'A'), sq(30, 'B'), sq(60, 'C'), sq(90, 'D'), sq(120, 'E')];
  a.named = true;
  const g: SceneNode = { id: 'grp', name: 'Fox head', named: true, type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [a, b, ...more] };
  p.nodes = [g];
  const paths = (svg: string) => (svg.match(/<path/g) ?? []).length;
  // Off: the red squares merge into one path.
  assert.equal(paths(animatedSvg(p)), 1);
  const on = animatedSvg(p, { names: 'ids' });
  assert.equal(paths(on), 2, 'the named square stays its own, the rest still merge');
  assert.match(on, /id="Fox_head" data-name="Fox head"><title>Fox head<\/title>/);
  assert.match(on, /id="A"/);
  assert.match(staticSvg(p, 0, { names: 'ids' }), /id="Fox_head" data-name="Fox head"><title>Fox head<\/title>/);
  // A masked named layer: the name holds the mask and the masked group.
  const m = makeShape('ellipse', { x: 0, y: 0 }, { x: 40, y: 40 }, { fill: '#000', stroke: 'none', strokeWidth: 0 } as never, 'M');
  b.mask = { id: m.id };
  b.named = true; b.name = 'Window';
  g.children = [m, a, b, ...more];
  for (const svg of [animatedSvg(p, { names: 'ids' }), staticSvg(p, 0, { names: 'ids' })]) assert.match(svg, /<g id="Window"><mask /);
  // Clips: one book for the file.
  const c = clipsSvg(p, [{ name: 'one', project: p, loop: true }, { name: 'two', project: p, loop: true }], { names: 'ids' });
  assert.ok(c.includes('id="Window"') && c.includes('id="Window_2"'));
});

