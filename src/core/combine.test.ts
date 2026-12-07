import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRegions, mergeRegions, ringArea } from './arrangement';
import { combinePieces, keptRegions, offsetOutline, offsetParts, ringsToPieces } from './combine';
import type { ShapeValue, Vec } from './types';

const rect = (x: number, y: number, w: number, h: number): Vec[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const shape = (pts: Vec[], closed = true): ShapeValue => ({ points: pts.map((p) => ({ ...p })), closed });
/** Total filled area of pieces (outsides minus holes). */
const area = (pieces: Vec[][][]) => pieces.reduce((t, rings) => t + Math.abs(ringArea(rings[0])) - rings.slice(1).reduce((h, r) => h + Math.abs(ringArea(r)), 0), 0);
const pieceArea = (regions: { area: number }[]) => regions.reduce((t, r) => t + Math.abs(r.area), 0);

// Two 100×100 squares overlapping by 50×100; a third far away overlaps neither.
const A = { id: 'a', ring: rect(0, 0, 100, 100) };
const B = { id: 'b', ring: rect(50, 0, 100, 100) };
const regions = buildRegions([A, B]);
const order = ['a', 'b'];

test('join: one piece covering both, with the top shape\'s look', () => {
  const p = combinePieces(regions, order, 'join');
  assert.equal(p.length, 1);
  assert.equal(p[0].from, 'b');
  assert.ok(Math.abs(pieceArea(p[0].regions) - 15000) < 1);
  assert.equal(mergeRegions(p[0].regions).length, 1);
});

test('cut away: the back shape without the front one, with the back shape\'s look', () => {
  const p = combinePieces(regions, order, 'cut');
  assert.equal(p.length, 1);
  assert.equal(p[0].from, 'a');
  assert.ok(Math.abs(pieceArea(p[0].regions) - 5000) < 1);
});

test('keep overlap and remove overlap', () => {
  const keep = combinePieces(regions, order, 'overlap');
  assert.ok(Math.abs(pieceArea(keep[0].regions) - 5000) < 1);
  const ex = combinePieces(regions, order, 'exclude');
  assert.ok(Math.abs(pieceArea(ex[0].regions) - 10000) < 1);
  assert.equal(ex[0].from, 'b');
});

test('keep overlap with three shapes needs all three; nothing left gives no pieces', () => {
  const C = { id: 'c', ring: rect(300, 0, 50, 50) };
  const r3 = buildRegions([A, B, C]);
  assert.deepEqual(combinePieces(r3, ['a', 'b', 'c'], 'overlap'), []);
});

test('split: every region its own piece, each with the topmost shape over it', () => {
  const p = combinePieces(regions, order, 'split');
  assert.equal(p.length, 3);
  const mid = p.find((x) => x.regions[0].members.length === 2)!;
  assert.equal(mid.from, 'b');
  assert.deepEqual(p.map((x) => x.from).sort(), ['a', 'b', 'b']);
});

test('the hover preview keeps the same regions the result is made of', () => {
  const kept = keptRegions(regions, order, 'cut');
  assert.equal(kept.size, 1);
  assert.deepEqual([...kept].map((i) => regions[i].members), [['a']]);
});

test('a ring cut out of a square becomes one piece with a hole', () => {
  const outer = { id: 'o', ring: rect(0, 0, 100, 100) };
  const inner = { id: 'i', ring: rect(25, 25, 50, 50) };
  const p = combinePieces(buildRegions([outer, inner]), ['o', 'i'], 'cut');
  const pieces = ringsToPieces(mergeRegions(p[0].regions));
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].length, 2);
  assert.ok(Math.abs(area(pieces) - 7500) < 1);
});

test('grow a square by 10 with sharp corners: a 120 square', () => {
  const pieces = offsetOutline(shape(rect(0, 0, 100, 100)), 10, 'sharp');
  assert.equal(pieces.length, 1);
  assert.ok(Math.abs(area(pieces) - 14400) < 5, String(area(pieces)));
});

test('grow with round corners: the corners are quarter circles', () => {
  const pieces = offsetOutline(shape(rect(0, 0, 100, 100)), 10, 'round');
  const want = 10000 + 4 * 100 * 10 + Math.PI * 100;
  assert.ok(Math.abs(area(pieces) - want) < 15, `${area(pieces)} vs ${want}`);
});

test('shrink a square by 10: an 80 square, whichever way the outline runs', () => {
  for (const pts of [rect(0, 0, 100, 100), rect(0, 0, 100, 100).reverse()]) {
    const pieces = offsetOutline(shape(pts), -10, 'sharp');
    assert.equal(pieces.length, 1);
    assert.ok(Math.abs(area(pieces) - 6400) < 5, String(area(pieces)));
  }
});

test('shrinking a dumbbell past its neck splits it in two; too far and it vanishes', () => {
  // Two 100×100 squares joined by a 100 long, 10 high neck.
  const pts: Vec[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 45 }, { x: 200, y: 45 }, { x: 200, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 55 }, { x: 100, y: 55 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const two = offsetOutline(shape(pts), -10, 'sharp');
  assert.equal(two.length, 2);
  // Each piece is an 80×80 square plus a small mitred bump where the neck was.
  assert.ok(area(two) > 2 * 6400 - 20 && area(two) < 2 * 6400 + 250, String(area(two)));
  assert.deepEqual(offsetOutline(shape(pts), -60, 'sharp'), []);
});

test('an open line grows into a band; shrinking it does nothing', () => {
  const line = shape([{ x: 0, y: 0 }, { x: 100, y: 0 }], false);
  const band = offsetOutline(line, 5, 'sharp');
  assert.equal(band.length, 1);
  assert.ok(Math.abs(area(band) - 110 * 10) < 5, String(area(band)));
  assert.deepEqual(offsetOutline(line, -5, 'sharp'), []);
});

test('offsetParts: a filled open outline grows as an area (pencil drawings have no Z)', () => {
  const open = shape(rect(0, 0, 100, 100), false);
  const pieces = offsetParts([open], 10, 'sharp', true);
  assert.equal(pieces.length, 1);
  assert.ok(Math.abs(area(pieces) - 120 * 120) < 50, `area ${area(pieces)}`);
  // Without a fill it stays a line: a band around it, and a shrink does nothing.
  assert.ok(area(offsetParts([open], 10, 'sharp', false)) < 120 * 120 - 50);
  assert.equal(offsetParts([open], -10, 'sharp', false).length, 0);
  assert.equal(area(offsetParts([open], -10, 'sharp', true)) > 0, true);
});

test('offsetParts: several parts grow each, and join where they meet', () => {
  const pieces = offsetParts([shape(rect(0, 0, 100, 100)), shape(rect(115, 0, 100, 100))], 10, 'sharp', true);
  assert.equal(pieces.length, 1, 'the 15px gap closes');
  assert.ok(Math.abs(area(pieces) - 235 * 120) < 100, `area ${area(pieces)}`);
  const apart = offsetParts([shape(rect(0, 0, 100, 100)), shape(rect(300, 0, 100, 100))], 10, 'sharp', true);
  assert.equal(apart.length, 2);
});

test('offsetParts: a hole shrinks as the shape grows, and grows as it shrinks', () => {
  const hole = shape(rect(40, 40, 120, 120).reverse());
  const outer = shape(rect(0, 0, 200, 200));
  const grown = offsetParts([outer, hole], 10, 'sharp', true);
  assert.equal(grown.length, 1);
  assert.equal(grown[0].length, 2, 'outside and hole');
  assert.ok(Math.abs(area(grown) - (220 * 220 - 100 * 100)) < 100, `area ${area(grown)}`);
  const shrunk = offsetParts([outer, hole], -10, 'sharp', true);
  assert.ok(Math.abs(area(shrunk) - (180 * 180 - 140 * 140)) < 100, `area ${area(shrunk)}`);
  // Growing by more than half the hole fills it in.
  const filledIn = offsetParts([outer, hole], 70, 'sharp', true);
  assert.equal(filledIn[0].length, 1);
});
