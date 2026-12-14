import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawList, pouchShapes } from './drawList';
import { staticSvg } from './svgExport';
import { POUCH_DEFAULTS } from './pouch';
import { pathNode } from './shapes';
import { defaultBase } from './types';
import type { DrawItem, DrawLayer } from './drawList';
import type { Project, SceneNode } from './types';

const ellipseNode = (name: string, cx: number, cy: number, r: number, _r2: number, style: Partial<SceneNode['base']>) => pathNode(name, Array.from({ length: 24 }, (_, i) => ({ x: cx + r * Math.cos((2 * Math.PI * i) / 24), y: cy + r * Math.sin((2 * Math.PI * i) / 24) })), true, style);
const rectNode = (name: string, x: number, y: number, w: number, h: number, style: Partial<SceneNode['base']>) => pathNode(name, [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true, style);
const project = (use: 'skin' | 'clip' | 'both', reach: number | null = null): Project => {
  const a = ellipseNode('Body', 300, 200, 50, 50, { fill: '#7f77dd' });
  const b = ellipseNode('Drop', 420, 200, 15, 15, { fill: '#7f77dd' });
  const box = rectNode('Box', 180, 260, 60, 40, { fill: '#afa9ec', stroke: '#534ab7', strokeWidth: 4 });
  const g: SceneNode = { id: 'pg', name: 'Pouch', type: 'group', base: defaultBase(), anchor: { x: 300, y: 200 }, geom: {}, tracks: {}, children: [a, b, box], pouch: { ...POUCH_DEFAULTS, use, anchor: a.id, reach } };
  return { format: 'menagori', version: 1, name: 'p', width: 600, height: 400, fps: 30, duration: 1, background: '#fff', nodes: [g] };
};
const find = (items: DrawItem[], kind: string): DrawItem[] => items.flatMap((i) => (i.kind === kind ? [i] : 'body' in i ? find((i as DrawLayer).body, kind) : []));

test('a pouch group draws its skin behind its children (and clips them when asked)', () => {
  const p = project('skin');
  const shapes = pouchShapes(p.nodes[0], 0, 30);
  assert.equal(shapes.length, 3);
  assert.ok(shapes[2].grow === 2, 'the box’s stroke counts');
  const g = drawList(p, 0).items[0] as DrawLayer;
  assert.equal(g.body[0].kind, 'shape', 'the skin first: behind');
  assert.equal((g.body[0] as { node: SceneNode }).node.name, 'Pouch skin');
  assert.equal(g.body.length, 4);
  const svg = staticSvg(p, 0);
  assert.match(svg, /fill="#e1f5ee"/);
  assert.equal(find(drawList(project('clip'), 0).items, 'masked').length, 1);
  const both = (drawList(project('both'), 0).items[0] as DrawLayer).body;
  assert.deepEqual(both.map((i) => i.kind), ['shape', 'masked']);
});

test('clip: a shape past Reach is masked out; with Skin it keeps a droplet', () => {
  const skinD = (use: 'skin' | 'clip') => ((drawList(project(use, 80), 0).items[0] as DrawLayer).body.find((i) => i.kind === 'shape' || i.kind === 'masked')! as { node?: SceneNode; mask?: DrawItem[] });
  const s = skinD('skin').node!.geom.d!;
  const c = (skinD('clip').mask![0] as { node: SceneNode }).node.geom.d!;
  assert.ok((s.match(/M/g) ?? []).length > (c.match(/M/g) ?? []).length, `skin pieces ${(s.match(/M/g) ?? []).length}, clip pieces ${(c.match(/M/g) ?? []).length}`);
});

test('animated SVG: the skin per frame (stepped), once when still; clip as a clip path', async () => {
  const { animatedSvg } = await import('./svgExport');
  const p = project('skin');
  const still = animatedSvg(p, { loop: true });
  assert.equal((still.match(/attributeName="d"/g) ?? []).length, 0, 'nothing moves: written once');
  assert.match(still, /<path d="M[^"]+" fill="#e1f5ee"/);
  const drop = p.nodes[0].children![1];
  drop.tracks.x = [{ id: 'k0', time: 0, value: 0, easing: 'linear' }, { id: 'k1', time: 1, value: 120, easing: 'linear' }];
  p.nodes[0].pouch!.reach = 150;
  const moving = animatedSvg(p, { loop: true });
  assert.equal((moving.match(/attributeName="d"/g) ?? []).length, 1);
  p.nodes[0].pouch!.use = 'both';
  const both = animatedSvg(p, { loop: true });
  assert.match(both, /<clipPath id="kfp-[^"]+"><path d="M[^"]+"><animate attributeName="d"/);
  assert.match(both, /<g clip-path="url\(#kfp-/);
});
