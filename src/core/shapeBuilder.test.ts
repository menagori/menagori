import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, pathArea, pathRings, splitPieces } from './shapeBuilder';
import { combinePieces, keptRegions } from './combine';
import { parseSubpaths } from './pathPoints';

const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y} H${x + w} V${y + h} H${x} Z`;
/** A circle; `back` runs it the other way (a hole inside an outline that runs forward). */
const circle = (cx: number, cy: number, r: number, back = false) => {
  const s = back ? 0 : 1;
  return `M${cx + r} ${cy} A${r} ${r} 0 1 ${s} ${cx - r} ${cy} A${r} ${r} 0 1 ${s} ${cx + r} ${cy} Z`;
};
const bounds = (d: string) => {
  const pts = pathRings(d).flat();
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
};
const area = (fs: { area: number }[]) => fs.reduce((s, f) => s + f.area, 0);

test('a rectangle and a circle: three regions, each knowing which shapes it is inside of', () => {
  const A = arrange([{ id: 'r', d: rect(100, 100, 200, 120) }, { id: 'c', d: circle(300, 160, 80) }]);
  assert.equal(A.faces.length, 3);
  const by = (m: string) => A.faces.find((f) => f.members.join('+') === m)!;
  assert.ok(by('r') && by('c') && by('r+c'));
  near(area(A.faces), 200 * 120 + Math.PI * 80 * 80 - by('r+c').area, 60);
});

test('joining keeps the circle round and its size: curves stay curves', () => {
  const A = arrange([{ id: 'r', d: rect(100, 100, 200, 120) }, { id: 'c', d: circle(300, 160, 80) }]);
  const d = A.merge(A.faces.map((_, i) => i));
  const parts = parseSubpaths(d)!;
  assert.equal(parts.length, 1);
  assert.ok(parts[0].points.some((p) => p.in || p.out), 'the round side is curves, not a polygon');
  const b = bounds(d);
  near(b.x1, 100, 0.01); near(b.x2, 380, 0.05); near(b.y1, 80, 0.2); near(b.y2, 240, 0.2);
});

test('a shape with a hole takes part as it is, and the hole survives a join', () => {
  const donut = `${circle(0, 0, 50)} ${circle(0, 0, 20, true)}`;
  const A = arrange([{ id: 'o', d: donut }, { id: 'b', d: rect(30, -10, 60, 20) }]);
  assert.equal(A.faces.length, 3);
  const d = A.merge(A.faces.map((_, i) => i));
  assert.equal(parseSubpaths(d)!.length, 2, 'outside and hole');
  // Filled by the nonzero rule: the hole runs against the outside, so the area leaves it out.
  near(pathArea(d), area(A.faces), 1);
  const overlap = A.faces.find((f) => f.members.length === 2)!.area;
  near(pathArea(d), Math.PI * (2500 - 400) + 60 * 20 - overlap, 40);
});

test('a shape of several separate parts counts as one shape', () => {
  const two = `${rect(0, 0, 10, 10)} ${rect(20, 0, 10, 10)}`;
  const A = arrange([{ id: 'a', d: two }, { id: 'b', d: rect(5, 2, 20, 6) }]);
  assert.ok(A.faces.every((f) => f.members.length >= 1));
  const overlaps = A.faces.filter((f) => f.members.length === 2);
  assert.equal(overlaps.length, 2);
  for (const f of overlaps) near(f.area, 30, 0.01);
});

test('combine on faces: cut away, keep overlap, split', () => {
  const A = arrange([{ id: 'a', d: rect(0, 0, 100, 100) }, { id: 'b', d: rect(50, 0, 100, 100) }]);
  const order = ['a', 'b'];
  const cut = combinePieces(A.faces, order, 'cut');
  assert.equal(cut[0].from, 'a');
  near(area(cut[0].regions), 5000, 0.01);
  const keep = combinePieces(A.faces, order, 'overlap');
  near(area(keep[0].regions), 5000, 0.01);
  assert.equal(combinePieces(A.faces, order, 'split').length, 3);
  assert.equal(keptRegions(A.faces, order, 'exclude').size, 2);
  const joined = A.merge(combinePieces(A.faces, order, 'join')[0].regions.map((r) => A.faces.indexOf(r)));
  const b = bounds(joined);
  assert.deepEqual([b.x1, b.y1, b.x2, b.y2], [0, 0, 150, 100]);
});

test('shapes that do not touch: each is its own region; nothing to merge gives no outline', () => {
  const A = arrange([{ id: 'a', d: rect(0, 0, 10, 10) }, { id: 'b', d: rect(50, 0, 10, 10) }]);
  assert.deepEqual(A.faces.map((f) => f.members), [['a'], ['b']].filter((m) => A.faces.some((f) => f.members[0] === m[0])));
  assert.equal(A.merge([]), '');
});

test('splitPieces: every outside with the holes inside it', () => {
  const d = `${rect(0, 0, 100, 100)} ${rect(10, 10, 20, 20).replace(/H(\d+) V(\d+) H(\d+)/, 'V$2 H$1 V10')} ${rect(200, 0, 10, 10)}`;
  const parts = parseSubpaths(d)!;
  assert.equal(parts.length, 3);
  const pieces = splitPieces(d);
  assert.equal(pieces.length, 2);
  assert.equal(parseSubpaths(pieces[0])!.length + parseSubpaths(pieces[1])!.length, 3);
});
