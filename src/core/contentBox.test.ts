import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { contentBox, drawnBox, fitPlan } from './contentBox';
import { makeShape, makeText } from './shapes';
import { shiftPosition } from './transformGeom';
import { parseProject } from './projectFile';
import type { Project, SceneNode } from './types';

const art = (nodes: SceneNode[], mode: Project['mode'] = 'animated'): Project => ({ format: 'menagori', version: 1, name: 't', width: 400, height: 400, fps: 30, duration: 2, background: '#fff', nodes, mode });
const sq = (x0: number, y0: number, x1: number, y1: number) => {
  const n = makeShape('rect', { x: x0, y: y0 }, { x: x1, y: y1 }, {} as never, 'sq');
  n.base.fill = '#f00'; n.base.stroke = 'none';
  return n;
};
const close = (a: { x0: number; y0: number; x1: number; y1: number } | null, b: number[], tol = 0.01) => {
  assert.ok(a, 'a box');
  [a!.x0, a!.y0, a!.x1, a!.y1].forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tol, `${[a!.x0, a!.y0, a!.x1, a!.y1]} vs ${b}`));
};

test('a moving square: the box covers its whole path', () => {
  const s = sq(10, 10, 30, 30);
  s.tracks.x = [{ id: 'a', time: 0, value: 0, easing: 'linear' }, { id: 'b', time: 2, value: 200, easing: 'linear' }];
  close(contentBox(art([s])), [10, 10, 230, 30]);
  // A still picture: just what it shows.
  close(contentBox(art([sq(10, 10, 30, 30)], 'still')), [10, 10, 30, 30]);
});

test('strokes, caps, mitred corners, blur and shadows count', () => {
  const s = sq(10, 10, 30, 30);
  s.base.stroke = '#000'; s.base.strokeWidth = 10;
  close(drawnBox(art([s]), 0), [5, 5, 35, 35]);
  // A sharp (mitred) corner reaches further than half the width.
  const v = makeShape('line', { x: 100, y: 100 }, { x: 200, y: 100 }, {} as never, 'v');
  v.geom = { points: [{ x: 100, y: 200 }, { x: 150, y: 100 }, { x: 200, y: 200 }], closed: false };
  v.base.stroke = '#000'; v.base.strokeWidth = 10; v.base.fill = 'none';
  v.strokeStyle = { cap: 'butt', join: 'miter' };
  const top = drawnBox(art([v]), 0)!.y0;
  assert.ok(top < 100 - 5 - 1, `mitre tip above the stroke edge: ${top}`);
  const b = sq(10, 10, 30, 30);
  b.base.blur = 4;
  close(drawnBox(art([b]), 0), [4, 4, 36, 36]);
  const sh = sq(10, 10, 30, 30);
  sh.shadow = { color: '#000', x: 20, y: 0, blur: 0, opacity: 0.5 };
  close(drawnBox(art([sh]), 0), [10, 10, 50, 30]);
});

test('curves by their real extremes, not their handles; text by its letters', () => {
  const c = makeShape('line', { x: 0, y: 0 }, { x: 1, y: 1 }, {} as never, 'c');
  c.geom = { d: 'M0 100 C0 0 100 0 100 100' };
  c.base.fill = '#f00'; c.base.stroke = 'none';
  const b = drawnBox(art([c]), 0)!;
  assert.ok(Math.abs(b.y0 - 25) < 0.1, `top of the bulge at 25, not the handles' 0: ${b.y0}`);
  const t = makeText({ x: 100, y: 100 }, 't');
  t.geom.text = 'Hello'; t.geom.fontSize = 20; t.geom.x = 100; t.geom.y = 100; t.geom.textAnchor = 'start'; t.base.x = 0; t.base.y = 0;
  const tb = drawnBox(art([t]), 0)!;
  assert.ok(tb.x0 <= 100 && tb.x1 > 140 && tb.y0 < 85 && tb.y1 > 100, JSON.stringify(tb));
});

test('fit plan: whole pixels, margin, moved so the content starts at the margin', () => {
  const s = sq(50.4, 60.6, 150.2, 90.1);
  s.tracks.y = [{ id: 'a', time: 0, value: 0, easing: 'linear' }, { id: 'b', time: 2, value: 10, easing: 'linear' }];
  const p = art([s]);
  const plan = fitPlan(p, 8)!;
  assert.deepEqual(plan, { width: 101 + 16, height: 41 + 16, dx: -50 + 8, dy: -60 + 8 });
  // Moving everything (keys included) by the plan puts the content inside the new artboard.
  for (const n of p.nodes) shiftPosition(n, plan.dx, plan.dy);
  const after = contentBox(p)!;
  assert.ok(after.x0 >= 8 && after.y0 >= 8 && after.x1 <= plan.width - 8 && after.y1 <= plan.height - 8, JSON.stringify(after));
  // Tiny content: at least 16 px, centred.
  const tiny = fitPlan(art([sq(100, 100, 104, 104)]))!;
  assert.deepEqual([tiny.width, tiny.height, tiny.dx, tiny.dy], [16, 16, -100 + 6, -100 + 6]);
  assert.equal(fitPlan(art([])), null);
});

test('every example has a content box inside a sane range', () => {
  for (const f of readdirSync('examples').filter((x) => x.endsWith('.menagori.json'))) {
    const p = parseProject(readFileSync(`examples/${f}`, 'utf8'));
    const b = contentBox(p);
    assert.ok(b, f);
    assert.ok(b!.x1 - b!.x0 > 10 && b!.x1 - b!.x0 < 20000, `${f}: ${JSON.stringify(b)}`);
  }
});
