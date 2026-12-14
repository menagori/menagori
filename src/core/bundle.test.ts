import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBundle, parseBundle, planImport, serializeBundle } from './bundle';
import { newInstance, newScene } from './scene';
import type { Project } from './types';

const proj = (name: string, extra = {}): Project => ({ format: 'menagori', version: 1, name, width: 100, height: 100, fps: 30, duration: 1, background: '#fff', nodes: [], ...extra });

test('a bundle carries the scene and only the assets it uses, without tracing pictures', () => {
  const s = newScene('Forest');
  const tree = proj('tree', { references: [{ id: 'r', src: 'data:x', x: 0, y: 0, width: 1, height: 1 }] });
  s.instances.push(newInstance(s, tree, 'tree'), newInstance(s, tree, 'tree'));
  const b = makeBundle(s, new Map([['tree', tree], ['unused', proj('other')]]));
  assert.deepEqual(Object.keys(b.assets), ['tree']);
  assert.deepEqual(b.assets.tree.references, []);
  const back = parseBundle(serializeBundle(b));
  assert.equal(back.scene.name, 'Forest');
  assert.equal(back.assets.tree.name, 'tree');
  assert.throws(() => parseBundle('{"format":"menagori"}'), /not a FoxPack file/);
  assert.throws(() => parseBundle('nope'), /not valid JSON/);
});

test('opening: new assets are added, identical ones reused, changed ones come in as copies; nothing is overwritten', () => {
  const s = newScene('Forest');
  const tree = proj('tree'), rock = proj('rock'), bird = proj('bird');
  s.instances.push(newInstance(s, tree, 'tree'), newInstance(s, rock, 'rock'), newInstance(s, bird, 'bird'));
  const b = parseBundle(serializeBundle(makeBundle(s, new Map([['tree', tree], ['rock', rock], ['bird', bird]]))));
  const library: Record<string, Project> = { tree: proj('tree'), rock: proj('rock', { duration: 5 }) };
  let n = 0;
  const plan = planImport(b, (id) => library[id], (id) => id === s.id, (p) => `${p}new${++n}`);
  assert.deepEqual(plan.save.map(([id]) => id).sort(), ['bird', 'pnew1']);
  assert.deepEqual(plan.copies, ['rock']);
  assert.deepEqual(plan.scene.instances.map((i) => i.asset), ['tree', 'pnew1', 'bird']);
  assert.equal(plan.scene.id, 'snew2', 'the scene was already there: opened as a new one');
  assert.equal(b.scene.instances[1].asset, 'rock', 'the bundle itself is untouched');
});
