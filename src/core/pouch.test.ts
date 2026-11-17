import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loopArea, pouchField, pouchLoops, pouchPathD, pouchSkin, POUCH_DEFAULTS, signedDistance, smin } from './pouch';
import type { PouchSettings, PouchShape, Pt } from './pouch';

const circle = (id: string, x: number, y: number, r: number, n = 48): PouchShape => ({ id, loops: [Array.from({ length: n }, (_, i) => ({ x: x + r * Math.cos((2 * Math.PI * i) / n), y: y + r * Math.sin((2 * Math.PI * i) / n) }))] });
const set = (o: Partial<PouchSettings> = {}): PouchSettings => ({ ...POUCH_DEFAULTS, ...o });
const pieces = (shapes: PouchShape[], o: PouchSettings) => { const f = pouchField(shapes, o)!; return pouchLoops(f, o.holes, 2); };
const outer = (ls: Pt[][]) => ls.filter((l) => loopArea(l) < 0);
/** Area covered (outlines count, holes take away: they wind the other way). */
const covered = (ls: Pt[][]) => -ls.reduce((s, l) => s + loopArea(l), 0);

test('distance and blending basics', () => {
  const c = circle('a', 0, 0, 10, 96).loops;
  assert.ok(Math.abs(signedDistance(c, 0, 0) + 10) < 0.1);
  assert.ok(Math.abs(signedDistance(c, 20, 0) - 10) < 0.1);
  assert.equal(smin(3, 5, 0), 3);
  assert.ok(smin(3, 3, 4) < 3, 'blending pulls below both: the bridge');
});

test('inside Reach every shape stays in the pouch (far ones by a thin tendril); past it, their own', () => {
  const o = set({ tension: 0.3, padding: 4 });
  assert.equal(pieces([circle('a', 0, 0, 20), circle('b', 50, 0, 20)], o).length, 1, 'bridged');
  assert.equal(pieces([circle('a', 0, 0, 20), circle('b', 200, 0, 20)], o).length, 1, 'no limit: a tendril holds it');
  const f = pouchField([circle('a', 0, 0, 20), circle('b', 200, 0, 20)], o)!;
  let width = 0;
  for (let y = -20; y <= 20; y += 0.25) if (f.at(100, y) <= 0) width += 0.25;
  assert.ok(width > 0 && width < 8, `a thin tendril (${width})`);
  assert.equal(pieces([circle('a', 0, 0, 20), circle('b', 200, 0, 20)], { ...o, anchor: 'a', reach: 120 }).length, 2, 'past Reach: apart');
});

test('reach: a shape past it lets go (a droplet with Skin, nothing with Clip); nothing pops', () => {
  const near = [circle('a', 0, 0, 20), circle('b', 50, 0, 15)];
  const o = set({ anchor: 'a', tension: 0.6, padding: 4, reach: 40, letGo: 30 });
  assert.equal(pieces(near, o).length, 2, 'past reach: its own droplet');
  assert.equal(pieces(near, { ...o, use: 'clip' }).length, 1, 'clip: it is not wrapped at all');
  assert.equal(pieces(near, { ...o, reach: 200 }).length, 1, 'in reach: bridged');
  // Moving out step by step: the skin's area changes smoothly (no jump bigger than a step's worth).
  let last = -1, worst = 0;
  for (let x = 40; x <= 120; x += 2) {
    const ls = pieces([circle('a', 0, 0, 20), circle('b', x, 0, 15)], { ...o, reach: 90, letGo: 40 });
    const a = covered(ls);
    if (last >= 0) worst = Math.max(worst, Math.abs(a - last) / last);
    last = a;
  }
  assert.ok(worst < 0.08, `largest change between steps: ${(worst * 100).toFixed(1)}%`);
});

test('tension: higher fills between shapes; 100% is close to the hull', () => {
  const tri = [circle('a', 0, 0, 12), circle('b', 80, 0, 12), circle('c', 40, 70, 12)];
  const area = (t: number) => covered(pieces(tri, set({ tension: t, padding: 0 })));
  const lo = area(0.1), mid = area(0.5), hi = area(1);
  assert.ok(lo < mid && mid < hi, `${lo} < ${mid} < ${hi}`);
  const hullArea = 0.5 * 80 * 70 + 12 * (80 + Math.hypot(40, 70) * 2) + Math.PI * 144;
  assert.ok(Math.abs(hi - hullArea) / hullArea < 0.1, `shrink-wrap ${hi} vs hull ${hullArea}`);
});

test('holes: a ring keeps its hole only when asked; holes run against their outline', () => {
  const ring = Array.from({ length: 10 }, (_, i) => circle(`r${i}`, 60 * Math.cos((2 * Math.PI * i) / 10), 60 * Math.sin((2 * Math.PI * i) / 10), 14));
  const o = set({ tension: 0.2, padding: 4 });
  const filled = pieces(ring, o), holed = pieces(ring, { ...o, holes: true });
  assert.equal(filled.length, 1);
  assert.equal(holed.length, 2);
  assert.equal(outer(holed).length, 1, 'one outline, one hole the other way round');
});

test('padding grows the skin; path data in both modes', () => {
  const s = [circle('a', 0, 0, 20)];
  const a0 = covered(pieces(s, set({ padding: 0 })));
  const a10 = covered(pieces(s, set({ padding: 10 })));
  assert.ok(Math.abs(a0 - Math.PI * 400) / (Math.PI * 400) < 0.03);
  assert.ok(Math.abs(a10 - Math.PI * 900) / (Math.PI * 900) < 0.03);
  const blob = pouchSkin(s, set())!.d, poly = pouchSkin(s, set({ mode: 'polygon', detail: 4 }))!.d;
  assert.match(blob, /^M[-\d.]+ [-\d.]+C/);
  assert.ok(!poly.includes('C') && (poly.match(/L/g) ?? []).length >= 6 && (poly.match(/L/g) ?? []).length < 40, poly);
  assert.equal(pouchPathD([], 'blob', 4, 1), '');
});
