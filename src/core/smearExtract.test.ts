import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractSmear } from './smearExtract';
import { linesAt, trailD } from './smear';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { resolveProps } from './interpolate';
import { parsePathData } from './pathPoints';
import type { Project, SceneNode, Smear } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);
const mover = (smear: Smear) => {
  const n = makeShape('ellipse', { x: 0, y: 100 }, { x: 40, y: 140 }, o, 'ball');
  n.smear = smear; n.base.fill = '#f97316';
  upsertKey(n, 'x', 0, 0, 'linear'); upsertKey(n, 'y', 0, 0, 'linear');
  upsertKey(n, 'x', 1, 300, 'linear'); upsertKey(n, 'y', 1, 0, 'linear');
  return n;
};

test('motion lines become a group of line layers that draw the same lines, and the shape stops drawing them', () => {
  const n = mover({ lines: { count: 3, length: 3 }, echoes: 2 });
  const before = structuredClone(n);
  const p = proj([n]);
  const ids = extractSmear(p, n.id, 'lines');
  assert.equal(ids.length, 1);
  assert.equal(p.nodes[0].type, 'group');
  assert.equal(p.nodes[1], n);
  assert.equal(n.smear?.lines, undefined);
  assert.equal(n.smear?.echoes, 2, 'other smear parts stay');
  const layers = p.nodes[0].children!;
  assert.equal(layers.length, 3);
  for (const t of [0.3, 0.5, 0.8]) {
    const want = linesAt(before, [], t, 30);
    for (const l of want) {
      const m = layers[l.index];
      const r = resolveProps(m, t);
      assert.ok(r.opacity > 0.99, 'shown');
      assert.equal(r.x, resolveProps(before, t).x, 'moves with the ball');
      const got = r.shape!.points;
      assert.ok(Math.abs(got[0].x - l.points[0].x) < 0.02 && Math.abs(got[got.length - 1].y - l.points[l.points.length - 1].y) < 0.02);
    }
  }
  assert.equal(resolveProps(layers[0], 1.5).opacity, 0, 'hidden while standing still');
});

test('the trail becomes a layer behind the shape with the drawn-out outline per frame', () => {
  const n = mover({ length: 3, count: 0 });
  const before = structuredClone(n);
  const p = proj([n]);
  extractSmear(p, n.id, 'trail');
  assert.equal(n.smear, undefined, 'nothing left: smear removed');
  const tr = p.nodes[0];
  assert.equal(tr.base.fill, '#f97316');
  const want = parsePathData(trailD(before, [], 0.5, 30)!)!;
  const got = resolveProps(tr, 0.5).shape!;
  const box = (pts: { x: number; y: number }[]) => [Math.min(...pts.map((q) => q.x)), Math.max(...pts.map((q) => q.x)), Math.min(...pts.map((q) => q.y)), Math.max(...pts.map((q) => q.y))];
  box(got.points).forEach((v, i) => assert.ok(Math.abs(v - box(want.points)[i]) < 0.05, `same outline: ${box(got.points)} vs ${box(want.points)}`));
  assert.equal(resolveProps(tr, 0).opacity, 0);
  assert.equal(resolveProps(tr, 0.5).opacity, 1);
});

test('echoes become copies playing later and fainter', () => {
  const n = mover({ echoes: 2, echoGap: 3 });
  const before = structuredClone(n);
  const p = proj([n]);
  extractSmear(p, n.id, 'echoes');
  assert.deepEqual(p.nodes.map((x) => x.name), ['ball echo 2', 'ball echo 1', 'ball']);
  const e1 = p.nodes[1];
  assert.ok(Math.abs(resolveProps(e1, 0.6).x - resolveProps(before, 0.5).x) < 1e-6, '3 frames late');
  assert.equal(e1.base.opacity, 0.5);
  assert.notEqual(e1.id, n.id);
  assert.notEqual(e1.tracks.x![0].id, n.tracks.x![0].id);
});
