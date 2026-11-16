import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRegions, mergeRegions } from './arrangement';

const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
const sortM = (r: { members: string[] }) => r.members.slice().sort().join('+');

test('two overlapping squares make three regions', () => {
  const regions = buildRegions([{ id: 'a', ring: sq(0, 0, 100) }, { id: 'b', ring: sq(50, 50, 100) }]);
  assert.equal(regions.length, 3);
  const byM = Object.fromEntries(regions.map((r) => [sortM(r), Math.round(Math.abs(r.area))]));
  assert.deepEqual(byM, { a: 7500, 'a+b': 2500, b: 7500 });
});

test('merging all regions gives the union outline', () => {
  const regions = buildRegions([{ id: 'a', ring: sq(0, 0, 100) }, { id: 'b', ring: sq(50, 50, 100) }]);
  const rings = mergeRegions(regions);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 8, 'an L-shaped union outline has 8 corners');
});

test('shared edges and touching squares', () => {
  // Side by side, sharing an edge: two regions; merged they become one rectangle with 4 corners.
  const regions = buildRegions([{ id: 'a', ring: sq(0, 0, 100) }, { id: 'b', ring: sq(100, 0, 100) }]);
  assert.equal(regions.length, 2);
  const merged = mergeRegions(regions);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].length, 4);
});

test('a shape inside another makes a hole in the outer region', () => {
  const regions = buildRegions([{ id: 'big', ring: sq(0, 0, 300) }, { id: 'small', ring: sq(100, 100, 50) }]);
  assert.equal(regions.length, 2);
  const outer = regions.find((r) => sortM(r) === 'big')!;
  assert.equal(outer.rings.length, 2, 'outer region has a hole');
  assert.equal(Math.round(Math.abs(outer.area)), 90000 - 2500);
  // Removing the inner region and keeping the outer: a frame with a hole
  const frame = mergeRegions([outer]);
  assert.equal(frame.length, 2);
});

test('three overlapping circles (flattened) make seven regions', () => {
  const circle = (cx: number, cy: number, r: number) => Array.from({ length: 64 }, (_, i) => ({ x: cx + r * Math.cos((i / 64) * 2 * Math.PI), y: cy + r * Math.sin((i / 64) * 2 * Math.PI) }));
  const regions = buildRegions([{ id: 'a', ring: circle(100, 100, 60) }, { id: 'b', ring: circle(160, 100, 60) }, { id: 'c', ring: circle(130, 150, 60) }]);
  assert.equal(regions.length, 7);
  assert.deepEqual([...new Set(regions.map(sortM))].sort(), ['a', 'a+b', 'a+b+c', 'a+c', 'b', 'b+c', 'c']);
});
