import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listMarkup, maskPlan, usesMasks } from './masks';
import { animatedSvg, staticSvg } from './svgExport';
import { cloneWithNewIds } from './transformGeom';
import { pathNode, makeShape } from './shapes';
import { rectPoints } from './pathPoints';
import { emptyProject } from './sample';
import type { SceneNode } from './types';

const opts = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };

function pair(): [SceneNode, SceneNode] {
  const content = pathNode('content', rectPoints(0, 0, 200, 100), true, { fill: '#f00' });
  const shape = makeShape('ellipse', { x: 50, y: 0 }, { x: 150, y: 100 }, opts, 'circle');
  content.mask = { id: shape.id };
  return [content, shape];
}

test('mask plan: sources are not drawn, hidden masks do nothing, masks cannot be masked', () => {
  const [c, m] = pair();
  let plan = maskPlan([c, m]);
  assert.ok(plan.sources.has(m.id));
  assert.equal(plan.targets.get(c.id), m);
  m.hidden = true;
  plan = maskPlan([c, m]);
  assert.equal(plan.targets.size, 0);
  m.hidden = false;
  m.mask = { id: c.id }; // circular: the mask wins, nothing is masked twice
  plan = maskPlan([c, m]);
  assert.ok(!plan.targets.has(m.id));
  assert.equal(maskPlan([{ ...c, mask: { id: 'missing' } }]).targets.size, 0);
});

test('SVG exports wrap masked layers and leave the mask layer out of the drawing', () => {
  const [c, m] = pair();
  const p = emptyProject();
  p.nodes = [c, m];
  assert.ok(usesMasks(p.nodes));
  const svg = staticSvg(p, 0);
  assert.equal((svg.match(/<mask /g) ?? []).length, 1);
  assert.ok(svg.includes(`mask="url(#kfm-${c.id})"`));
  assert.ok(svg.includes('kf-mask-white') && svg.includes('<filter'));
  assert.equal((svg.match(/<ellipse/g) ?? []).length, 1); // only inside the mask
  c.mask = { id: m.id, invert: true };
  const inv = staticSvg(p, 0);
  assert.ok(inv.includes('url(#kf-mask-black)') && inv.includes('fill="#fff"'));
  const anim = animatedSvg(p);
  assert.ok(anim.includes('<mask '));
  assert.equal(listMarkup([m], () => 'X'), 'X'); // nothing masked: drawn normally
});

test('copies of a group keep masks pointing inside the copy', () => {
  const [c, m] = pair();
  const g: SceneNode = { ...pathNode('g', rectPoints(0, 0, 1, 1), true, {}), type: 'group', children: [c, m] };
  const copy = cloneWithNewIds(g);
  const [cc, cm] = copy.children!;
  assert.equal(cc.mask!.id, cm.id);
  assert.notEqual(cm.id, m.id);
});
