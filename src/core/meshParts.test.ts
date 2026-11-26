import { test } from 'node:test';
import assert from 'node:assert/strict';
import { facesInLasso, planPart } from './meshParts';
import type { Mesh } from './mesh';

// A body (square, two triangles) with a leg hanging from its bottom-right corner.
const mesh = (): Mesh => ({
  verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 140, y: 160 }, { x: 110, y: 170 }, { x: 60, y: 160 }],
  faces: [
    { v: [0, 1, 2], fill: '#a00' }, { v: [0, 2, 3], fill: '#a00' },
    { v: [2, 4, 5], fill: '#0a0' }, // leg: one shared corner (2)
    { v: [3, 2, 6], fill: '#00a' }, // flap: shares an edge (2 and 3)
  ],
});

test('a part on one shared corner hinges there and turns cleanly', () => {
  const p = planPart(mesh(), [2]);
  assert.deepEqual(p.shared, [2]);
  assert.deepEqual(p.hinge, { x: 100, y: 100 });
  assert.ok(p.clean);
  assert.equal(p.cap, null);
});

test('a part on an edge: hinge in the middle (or a chosen corner), a cap in the body colour', () => {
  const p = planPart(mesh(), [3]);
  assert.deepEqual(p.shared, [2, 3]);
  assert.deepEqual(p.hinge, { x: 50, y: 100 });
  assert.ok(!p.clean);
  assert.equal(p.cap!.fill, '#a00');
  // The cap is the flap itself near the joint: inside the disc, inside the flap (hidden at rest).
  const pts = p.cap!.polys.flat();
  assert.ok(pts.length >= 3);
  assert.ok(pts.every((q) => Math.hypot(q.x - 50, q.y - 100) <= 52.5 + 0.01), 'within the disc');
  assert.ok(pts.every((q) => q.y >= 100 - 0.01 && q.y <= 160 + 0.01), 'within the flap, never past the body\'s edge');
  assert.ok(pts.some((q) => Math.abs(q.x) < 0.01 && Math.abs(q.y - 100) < 0.01) && pts.some((q) => Math.abs(q.x - 100) < 0.01), 'reaches both shared corners');
  assert.deepEqual(planPart(mesh(), [3], 3).hinge, { x: 0, y: 100 });
  // Nothing shared: turns round its own middle.
  const loose = planPart({ ...mesh(), faces: [mesh().faces[0], { v: [4, 5, 6], fill: '#000' }] }, [1]);
  assert.deepEqual(loose.shared, []);
  assert.deepEqual(loose.hinge, { x: 103.33, y: 163.33 });
});

test('lasso picks faces by their middle', () => {
  assert.deepEqual(facesInLasso(mesh(), [{ x: 90, y: 120 }, { x: 160, y: 120 }, { x: 160, y: 200 }, { x: 90, y: 200 }]), [2]);
});

test('parts work with faces of more than three corners (a knife or a fill leaves them)', () => {
  // Two quads sharing the side x = 100.
  const m: Mesh = {
    verts: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 200, y: 0 }, { x: 200, y: 100 }],
    faces: [{ v: [0, 1, 2, 3], fill: '#a00' }, { v: [1, 4, 5, 2], fill: '#0a0' }],
  };
  const p = planPart(m, [1]);
  assert.deepEqual(p.shared, [1, 2]);
  assert.deepEqual(p.hinge, { x: 100, y: 50 });
  assert.equal(p.cap!.fill, '#a00');
  const pts = p.cap!.polys.flat();
  assert.ok(pts.length >= 3 && pts.every((q) => q.x >= 100 - 0.01 && q.x <= 200 + 0.01), 'the cap is inside the part');
});
