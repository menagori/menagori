import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPouch } from './pouchExtract';
import { drawList, pouchSkinD } from './drawList';
import type { DrawItem } from './drawList';
import { POUCH_DEFAULTS } from './pouch';
import { pathNode } from './shapes';
import { upsertKey } from './keyframes';
import { resolveProps } from './interpolate';
import { parsePathData, pointsToD } from './pathPoints';
import { defaultBase } from './types';
import type { Project, SceneNode } from './types';

const circle = (name: string, cx: number, cy: number, r: number) => pathNode(name, Array.from({ length: 24 }, (_, i) => ({ x: cx + r * Math.cos((2 * Math.PI * i) / 24), y: cy + r * Math.sin((2 * Math.PI * i) / 24) })), true, { fill: '#7f77dd' });
function project(use: 'skin' | 'clip' | 'both', holes = false): Project {
  const a = circle('Body', 300, 200, 50);
  const b = circle('Drop', 380, 200, 15);
  // The drop pulls away and comes back: the skin changes every frame.
  upsertKey(b, 'x', 0, 0, 'easeInOut'); upsertKey(b, 'x', 0.5, 60, 'easeInOut'); upsertKey(b, 'x', 1, 0, 'easeInOut');
  const g: SceneNode = { id: 'pg', name: 'Pouch', type: 'group', base: defaultBase(), anchor: { x: 300, y: 200 }, geom: {}, tracks: {}, children: [a, b], pouch: { ...POUCH_DEFAULTS, use, holes, fill: '#e1f5ee', stroke: '#0f6e56', strokeWidth: 2 } };
  return { format: 'menagori', version: 1, name: 'p', width: 600, height: 400, fps: 30, duration: 1, background: '#fff', nodes: [g] };
}
const frames = [0, 0.2, 0.5, 0.8, 1];
/** Farthest any point of one outline is from the other outline (both ways): 0 = the same shape. */
function apart(a: { x: number; y: number }[], b: { x: number; y: number }[]): number {
  const toPoly = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const u = poly[i], v = poly[(i + 1) % poly.length], dx = v.x - u.x, dy = v.y - u.y, l2 = dx * dx + dy * dy || 1e-12;
      const t = Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / l2));
      best = Math.min(best, Math.hypot(u.x + dx * t - p.x, u.y + dy * t - p.y));
    }
    return best;
  };
  return Math.max(...a.map((p) => toPoly(p, b)), ...b.map((p) => toPoly(p, a)));
}

test('skin: becomes a layer behind the shapes, its outline every frame the skin the pouch drew', () => {
  const p = project('skin');
  const before = frames.map((t) => pouchSkinD(p.nodes[0], t, p.fps, 1.6));
  const ids = extractPouch(p, 'pg')!;
  const g = p.nodes[0];
  assert.equal(ids.length, 1);
  assert.equal(g.pouch, undefined, 'the pouch is gone');
  const skin = g.children![0];
  assert.equal(skin.id, ids[0]);
  assert.equal(skin.name, 'Pouch skin');
  assert.equal(skin.base.fill, '#e1f5ee'); assert.equal(skin.base.stroke, '#0f6e56'); assert.equal(skin.base.strokeWidth, 2);
  assert.ok((skin.tracks.shape?.length ?? 0) > 3, 'keyed over time (editable outline)');
  assert.ok(skin.tracks.shape!.every((k) => k.easing === 'hold'));
  frames.forEach((t, i) => {
    const sh = resolveProps(skin, t).shape ?? { points: skin.geom.points!, closed: true };
    // The same outline (the morph code may start it elsewhere or add points along it).
    const d = apart(parsePathData(pointsToD(sh.points, true))!.points, parsePathData(before[i])!.points);
    assert.ok(d < 1, `frame at ${t}: ${d.toFixed(2)} px apart`);
  });
  // Drawn behind the two shapes (first in drawing order).
  const body = (drawList(p, 0).items[0] as { body: DrawItem[] }).body;
  assert.equal((body[0] as { id: string }).id, skin.id);
});

test('clip: the shapes are masked by the skin layer (not drawn); both: a drawn skin as well', () => {
  const p = project('clip');
  const ids = extractPouch(p, 'pg')!;
  const g = p.nodes[0];
  assert.equal(ids.length, 1);
  const mask = g.children!.find((c) => c.id === ids[0])!;
  assert.equal(mask.name, 'Pouch mask');
  for (const c of g.children!.filter((c) => c !== mask)) assert.deepEqual(c.mask, { id: mask.id });
  const q = project('both');
  const two = extractPouch(q, 'pg')!;
  assert.equal(two.length, 2);
  const names = q.nodes[0].children!.map((c) => c.name);
  assert.deepEqual(names.slice(0, 2), ['Pouch skin', 'Pouch mask']);
});

test('nothing to extract: no pouch, or a pouch that never draws a skin', () => {
  const p = project('skin');
  p.nodes[0].children = [];
  assert.equal(extractPouch(p, 'pg'), null);
  assert.equal(extractPouch(project('skin'), 'nope'), null);
});
