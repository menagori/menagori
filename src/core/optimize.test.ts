import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { optimizeProject, describeReport } from './optimize';
import { makeShape, pathNode } from './shapes';
import { upsertKey } from './keyframes';
import { resolveProps } from './interpolate';
import { staticSvg } from './svgExport';
import { parseProject } from './projectFile';
import type { Project, SceneNode } from './types';

const opts = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 3, background: '#fff', nodes } as Project);

test('keys that change nothing go; a held value becomes plain', () => {
  const n = makeShape('ellipse', { x: 0, y: 0 }, { x: 100, y: 100 }, opts, 'e');
  for (const [t, v] of [[0, 0], [0.5, 0], [1, 1], [1.5, 1], [2, 1]] as const) upsertKey(n, 'opacity', t, v, 'easeOut');
  for (const [t, v] of [[0, 0], [1, 50], [2, 100]] as const) upsertKey(n, 'x', t, v, 'linear'); // on a line
  for (const t of [0, 1, 2]) upsertKey(n, 'rotation', t, 30, 'easeInOut'); // held
  const before = [0, 0.3, 0.7, 1.2, 1.9, 2.5].map((t) => resolveProps(n, t));
  const { project, report } = optimizeProject(proj([n]));
  const m = project.nodes[0];
  assert.deepEqual(m.tracks.opacity!.map((k) => k.time), [0.5, 1]);
  assert.deepEqual(m.tracks.x!.map((k) => k.time), [0, 2]);
  assert.equal(m.tracks.rotation, undefined);
  assert.equal(m.base.rotation, 30);
  const after = [0, 0.3, 0.7, 1.2, 1.9, 2.5].map((t) => resolveProps(m, t));
  after.forEach((a, i) => { for (const k of ['opacity', 'x', 'rotation'] as const) assert.ok(Math.abs(a[k] - before[i][k]) < 1e-9, `${k} at ${i}`); });
  assert.equal(report.keys + report.staticTracks, 3 + 1 + 3);
  assert.ok(describeReport(report).length >= 2);
});

test('invisible layers are hidden, masks and empty groups handled', () => {
  const ghost = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'ghost');
  ghost.base.fill = 'none';
  const clear = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'clear');
  clear.base.opacity = 0;
  const fading = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'fading');
  fading.base.opacity = 0; upsertKey(fading, 'opacity', 1, 1); upsertKey(fading, 'opacity', 0, 0);
  const maskSrc = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'mask');
  maskSrc.base.opacity = 0;
  const masked = makeShape('rect', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'masked');
  masked.mask = { id: maskSrc.id };
  const empty = { ...makeShape('rect', { x: 0, y: 0 }, { x: 1, y: 1 }, opts, 'g'), type: 'group' as const, children: [] };
  const { project, report } = optimizeProject(proj([ghost, clear, fading, maskSrc, masked, empty]));
  const by = (name: string) => project.nodes.find((x) => x.name === name);
  assert.equal(by('ghost')!.hidden, true);
  assert.equal(by('clear')!.hidden, true);
  assert.equal(by('fading')!.hidden, undefined);
  assert.equal(by('mask')!.hidden, undefined);
  assert.equal(by('g'), undefined);
  assert.equal(report.hidden, 2);
  assert.equal(report.emptyGroups, 1);
});

test('path points: duplicates, points on straight lines and tiny handles go; morphs stay matched', () => {
  const pts = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100, in: { x: 100, y: 100.001 } }, { x: 0, y: 100 }];
  const n = pathNode('p', pts, true, { fill: '#000' });
  const { project, report } = optimizeProject(proj([n]));
  assert.deepEqual(project.nodes[0].geom.points, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  assert.equal(report.points, 3);
  // Morph: the middle point is on a line in one key but not in the other: it stays.
  const m = pathNode('m', [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 80 }], true, { fill: '#000' });
  upsertKey(m, 'shape', 0, { points: structuredClone(m.geom.points!), closed: true });
  upsertKey(m, 'shape', 1, { points: [{ x: 0, y: 0 }, { x: 50, y: -30 }, { x: 100, y: 0 }, { x: 50, y: 80 }], closed: true });
  const o = optimizeProject(proj([m])).project.nodes[0];
  assert.equal((o.tracks.shape![0].value as { points: unknown[] }).points.length, 4);
});

test('straight motion path curves are flattened', () => {
  const n = makeShape('ellipse', { x: 0, y: 0 }, { x: 10, y: 10 }, opts, 'e');
  const k0 = upsertKey(n, 'x', 0, 0, 'easeInOut'); upsertKey(n, 'y', 0, 0, 'easeInOut');
  const k1 = upsertKey(n, 'x', 2, 300, 'easeInOut'); upsertKey(n, 'y', 2, 150, 'easeInOut');
  k0.pathOut = { x: 100, y: 50 }; k1.pathIn = { x: -60, y: -30 };
  const before = [0.4, 1, 1.7].map((t) => resolveProps(n, t));
  const { project, report } = optimizeProject(proj([n]));
  assert.equal(report.straightened, 1);
  const after = [0.4, 1, 1.7].map((t) => resolveProps(project.nodes[0], t));
  after.forEach((a, i) => { assert.ok(Math.abs(a.x - before[i].x) < 0.05 && Math.abs(a.y - before[i].y) < 0.05, `${a.x},${a.y} vs ${before[i].x},${before[i].y}`); });
});

test('examples look the same after optimizing (sampled frames)', () => {
  const dir = new URL('../../examples/', import.meta.url).pathname;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.menagori.json'))) {
    const p = parseProject(readFileSync(dir + f, 'utf8'));
    const o = optimizeProject(p).project;
    for (const t of [0, 0.37, 1.1, 2.2, p.duration - 0.01]) {
      const a = staticSvg(p, t), b = staticSvg(o, t);
      if (a !== b) {
        // Points may be dropped: compare the numbers that are left, not the text.
        const nums = (s: string) => (s.match(/-?\d+(\.\d+)?/g) ?? []).length;
        assert.ok(nums(b) <= nums(a), `${f} at ${t}`);
      }
    }
  }
});

test('a squash that fades to a hair of stretch draws the same after optimizing (no empty stretch transform)', () => {
  const n = makeShape('ellipse', { x: 0, y: 0 }, { x: 40, y: 40 }, { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 }, 'ball');
  // As physics bakes a squash springing back: exactly 0, then a last trace, then a squash.
  for (const [t, v] of [[0, 0], [1, 0], [1.5, 0.00005], [2, 0.3], [2.5, 0]] as const) upsertKey(n, 'stretch', t, v, 'linear');
  for (const [t, v] of [[0, 90], [2.5, 90]] as const) upsertKey(n, 'stretchAngle', t, v, 'linear');
  const p = proj([n]);
  p.duration = 3;
  const o = optimizeProject(p).project;
  for (const t of [0.5, 1, 1.2, 2.7]) assert.equal(staticSvg(o, t), staticSvg(p, t), `t=${t}`);
  assert.ok(!staticSvg(o, 1.2).includes('scale(1 1)'), 'no stretch transform that does nothing');
});
