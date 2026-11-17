import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faceShade, lightDir } from './lighting';
import type { Mat2D } from '../core/drawList';

const I: Mat2D = [1, 0, 0, 1, 0, 0];
const L = { strength: 1, angle: 0, elevation: 45 };
const tri = (z: [number, number, number]) => [{ x: 0, y: 0, z: z[0] }, { x: 100, y: 0, z: z[1] }, { x: 0, y: 100, z: z[2] }];

test('light direction', () => {
  const d = lightDir({ strength: 1, angle: 90, elevation: 90 });
  assert.ok(Math.abs(d[2] - 1) < 1e-9);
  const top = lightDir({ strength: 1, angle: 0, elevation: 0 });
  assert.ok(top[1] < 0, 'from the top: towards smaller y');
});

test('flat faces and faces without heights keep their colour', () => {
  assert.equal(faceShade(tri([0, 0, 0]), I, L), null);
  const lifted = faceShade(tri([30, 30, 30]), I, L)!;
  assert.ok(Math.abs(lifted - 1) < 1e-9, 'level but raised: still flat');
  assert.equal(faceShade(tri([0, 0, 50]), I, { ...L, strength: 0 }), null);
});

test('faces turned towards the light are brighter, away darker, either winding', () => {
  // Light from the top: a face rising towards the bottom (z grows with y) faces up, to the light.
  const towards = faceShade(tri([0, 0, 60]), I, L)!;
  const away = faceShade(tri([60, 60, 0]), I, L)!;
  assert.ok(towards > 1 && away < 1, `${towards} ${away}`);
  const reversed = faceShade([...tri([0, 0, 60])].reverse(), I, L)!;
  assert.ok(Math.abs(reversed - towards) < 1e-9);
  const half = faceShade(tri([0, 0, 60]), I, { ...L, strength: 0.5 })!;
  assert.ok(Math.abs(half - (1 + (towards - 1) / 2)) < 1e-9);
});

test('heights scale with the drawing, so zooming does not change the shading', () => {
  const a = faceShade(tri([0, 20, 60]), I, L)!;
  const b = faceShade(tri([0, 20, 60]), [3, 0, 0, 3, 40, 10], L)!;
  assert.ok(Math.abs(a - b) < 1e-9);
});
