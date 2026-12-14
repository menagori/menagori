import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSiblings } from './mergeShapes';
import { makeShape, pathNode } from './shapes';
import { upsertKey } from './keyframes';
import { rectPoints, reversePoints } from './pathPoints';
import { animatedSvg } from './svgExport';
import type { Project, SceneNode } from './types';

const opts = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const sq = (x: number, y: number, fill = '#f00', name = 'sq') => { const n = pathNode(name, rectPoints(x, y, 20, 20), true, { fill }); return n; };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);

test('neighbours with the same paint merge; a different colour breaks the run', () => {
  const out = mergeSiblings([sq(0, 0), sq(30, 0), sq(60, 0, '#00f'), sq(90, 0), sq(120, 0)]);
  assert.equal(out.length, 3);
  assert.match(out[0].geom.d!, /^M.*Z.*M.*Z$/);
  assert.equal(out[1].base.fill, '#00f');
});

test('outlines go the same way round (overlaps stay filled)', () => {
  const a = sq(0, 0), b = sq(10, 10);
  b.geom.points = reversePoints(b.geom.points!);
  const d = mergeSiblings([a, b])[0].geom.d!;
  // Both squares written clockwise: the second starts at its first corner going right.
  const parts = d.split('M').filter(Boolean);
  const first = (s: string) => s.match(/-?[\d.]+/g)!.slice(0, 4).map(Number);
  const [x0, , x1] = first(parts[0]), [u0, , u1] = first(parts[1]);
  assert.ok(x1 > x0 && u1 > u0, d);
});

test('fill and stroke: overlapping members are not merged; transforms are written into the outline', () => {
  const a = sq(0, 0), b = sq(10, 10), c = sq(100, 100);
  for (const n of [a, b, c]) { n.base.stroke = '#000'; n.base.strokeWidth = 2; }
  const out = mergeSiblings([a, b, c]);
  assert.equal(out.length, 2); // a | b + c
  const r = sq(0, 0); r.base.x = 50; r.base.rotation = 90;
  const s2 = sq(200, 0);
  const m = mergeSiblings([r, s2]);
  assert.equal(m.length, 1);
  assert.equal(m[0].base.x, 0);
  assert.equal(m[0].base.rotation, 0);
});

test('same animation merges; masks, partial draw and see-through layers do not', () => {
  const dots = [0, 1, 2].map((i) => { const n = makeShape('ellipse', { x: i * 30, y: 0 }, { x: i * 30 + 20, y: 20 }, opts, `d${i}`); n.anchor = { x: 0, y: 0 }; upsertKey(n, 'y', 0, 0, 'easeOut'); upsertKey(n, 'y', 1, -40); return n; });
  const merged = mergeSiblings(dots);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].tracks.y!.length, 2);
  const svg = animatedSvg(proj(dots));
  assert.equal((svg.match(/<path/g) ?? []).length, 1);
  const half = sq(0, 0); half.base.opacity = 0.5;
  const drawn = sq(30, 0); drawn.base.draw = 0.5;
  const masked = sq(60, 0); const src = sq(60, 0, '#000', 'mask'); masked.mask = { id: src.id };
  assert.equal(mergeSiblings([half, sq(5, 5)]).length, 2);
  assert.equal(mergeSiblings([drawn, sq(5, 5)]).length, 2);
  assert.equal(mergeSiblings([src, masked, sq(90, 0)]).length, 3);
  // Turned off by the option.
  assert.equal((animatedSvg(proj([sq(0, 0), sq(30, 0)]), { merge: false }).match(/<path/g) ?? []).length, 2);
});
