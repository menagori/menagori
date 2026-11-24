import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeChange } from './historyLabel';
import { emptyProject } from './sample';
import { emptyGroup } from './groups';
import { pathNode } from './shapes';
import type { Project } from './types';

const box = (name: string) => pathNode(name, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], true, { fill: '#ff0000', stroke: '#000000', strokeWidth: 1 });

function two(): { before: Project; after: Project } {
  const before = emptyProject();
  before.nodes.push(box('Box'), box('Star'));
  return { before, after: structuredClone(before) };
}

test('history names: moving, turning, recolouring one layer', () => {
  let { before, after } = two();
  after.nodes[0].base.x += 5;
  assert.equal(describeChange(before, after), 'Moved Box');
  ({ before, after } = two());
  after.nodes[1].base.rotation = 30;
  assert.equal(describeChange(before, after), 'Turned Star');
  ({ before, after } = two());
  after.nodes[0].base.fill = '#00ff00';
  after.nodes[1].base.stroke = '#00ff00';
  assert.equal(describeChange(before, after), 'Recoloured 2 layers');
});

test('history names: move and resize together is a transform; mixed changes are "Changed"', () => {
  let { before, after } = two();
  after.nodes[0].base.x += 5;
  after.nodes[0].base.scale = 2;
  assert.equal(describeChange(before, after), 'Transformed Box');
  ({ before, after } = two());
  after.nodes[0].base.x += 5;
  after.nodes[0].base.opacity = 0.5;
  assert.equal(describeChange(before, after), 'Changed Box');
});

test('history names: adding and deleting count the outermost layers', () => {
  let { before, after } = two();
  const g = emptyGroup('Group 1', { x: 0, y: 0 });
  g.children = [box('Inner'), box('Inner 2')];
  after.nodes.push(g);
  assert.equal(describeChange(before, after), 'Added Group 1');
  ({ before, after } = two());
  after.nodes = [];
  assert.equal(describeChange(before, after), 'Deleted 2 layers');
  ({ before, after } = two());
  after.nodes = [after.nodes[0], box('Copy')];
  assert.equal(describeChange(before, after), 'Deleted Star, added Copy');
});

test('history names: keys, outline, visibility, order, project settings', () => {
  let { before, after } = two();
  after.nodes[0].tracks.x = [{ id: 'k', time: 1, value: 3, easing: 'linear' }];
  assert.equal(describeChange(before, after), 'Changed keyframes of Box');
  ({ before, after } = two());
  after.nodes[0].geom.points![1].x = 20;
  assert.equal(describeChange(before, after), 'Edited the outline of Box');
  ({ before, after } = two());
  after.nodes[1].hidden = true;
  assert.equal(describeChange(before, after), 'Hid Star');
  ({ before, after } = two());
  after.nodes.reverse();
  assert.equal(describeChange(before, after), 'Rearranged layers');
  ({ before, after } = two());
  after.duration = 9;
  assert.equal(describeChange(before, after), 'Changed project settings');
  ({ before, after } = two());
  assert.equal(describeChange(before, after), 'No visible change');
});
