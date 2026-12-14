import { test } from 'node:test';
import assert from 'node:assert/strict';
import { echoTime, trailD, trailNodesAt, trailFrames } from './smear';
import { makeShape, pathNode } from './shapes';
import { upsertKey } from './keyframes';
import { rectPoints } from './pathPoints';
import { animatedSvg, staticSvg } from './svgExport';
import type { Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[]): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration: 2, background: '#fff', nodes } as Project);
const xs = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number).filter((_, i) => i % 2 === 0);
const mover = (smear: SceneNode['smear']) => {
  const n = makeShape('ellipse', { x: 0, y: 100 }, { x: 40, y: 140 }, o, 'ball');
  n.smear = smear;
  upsertKey(n, 'x', 0, 0, 'linear'); upsertKey(n, 'y', 0, 0, 'linear');
  upsertKey(n, 'x', 1, 300, 'linear'); upsertKey(n, 'y', 1, 0, 'linear');
  return n;
};

test('a trail reaches back by the distance travelled, only while moving', () => {
  const n = mover({ length: 3, count: 0 });
  const d = trailD(n, [], 0.5, 30)!;
  // 300 px/s, 3 frames = 30 px behind the ball (which spans 0…40 in its own coordinates).
  assert.ok(Math.abs(Math.min(...xs(d)) - -30) < 1, String(Math.min(...xs(d))));
  assert.ok(Math.abs(Math.max(...xs(d)) - 40) < 0.5);
  assert.equal(trailD(n, [], 1.5, 30), null); // standing still
  assert.equal(trailNodesAt([n], 1.5, 30)[0], n);
});

test('streaks: separate ones return to the shape between them, a blob does not', () => {
  const depth = (sep: number) => {
    const d = trailD(mover({ length: 3, count: 3, separation: sep }), [], 0.5, 30)!;
    // Along the middle line between two streaks (y ≈ 113 and 127 for three cells of a 40 px ball).
    const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    let best = Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) if (Math.abs(nums[i + 1] - 113.3) < 1.2) best = Math.min(best, nums[i]);
    return best;
  };
  assert.ok(depth(1) > -8, `separate: ${depth(1)}`);
  assert.ok(depth(0) < -20, `blob: ${depth(0)}`);
});

test('a turn smears more the further from the pivot; group motion counts', () => {
  const bar = pathNode('bar', rectPoints(0, -5, 100, 10), true, { fill: '#000' });
  bar.anchor = { x: 0, y: 0 }; bar.smear = { length: 2, count: 0 };
  upsertKey(bar, 'rotation', 0, 0, 'linear'); upsertKey(bar, 'rotation', 1, 180, 'linear');
  const d = trailD(bar, [], 0.5, 30)!;
  const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const reach = (from: number, to: number) => { let m = 0; for (let i = 0; i + 1 < nums.length; i += 2) if (nums[i] >= from && nums[i] <= to) m = Math.max(m, -nums[i + 1] - 5); return m; };
  assert.ok(reach(80, 100) > reach(10, 30) + 5, `${reach(80, 100)} vs ${reach(10, 30)}`);
  // A still shape inside a moving group smears too.
  const still = makeShape('ellipse', { x: 0, y: 0 }, { x: 40, y: 40 }, o, 'c'); still.smear = { length: 3, count: 0 };
  const g = { ...makeShape('ellipse', { x: 0, y: 0 }, { x: 1, y: 1 }, o, 'g'), type: 'group' as const, geom: {}, children: [still] };
  upsertKey(g, 'x', 0, 0, 'linear'); upsertKey(g, 'y', 0, 0, 'linear'); upsertKey(g, 'x', 1, 300, 'linear'); upsertKey(g, 'y', 1, 0, 'linear');
  assert.ok(trailD(still, [g], 0.5, 30));
  assert.equal(trailD(still, [], 0.5, 30), null);
});

test('exports: trail frames only when it smears; echoes are delayed copies sharing the animation', () => {
  const n = mover({ length: 3, count: 3 });
  assert.ok(trailFrames([n], 30, 2)[0].geom.dFrames);
  const svg = animatedSvg(proj([n]));
  assert.match(svg, /calcMode="discrete"/);
  assert.ok(svg.includes('<path')); // the ellipse is written as a path while it smears
  const e = mover({ echoes: 2, echoGap: 2 });
  const out = animatedSvg(proj([e]));
  assert.equal((out.match(/<ellipse/g) ?? []).length, 3);
  assert.equal((out.match(/@keyframes/g) ?? []).length, 1);
  assert.match(out, /linear 0\.067s infinite/);
  assert.match(out, /linear 0\.133s infinite/);
  assert.match(out, /opacity="0\.25"/);
  // Still frame: copies at the earlier places.
  const st = staticSvg(proj([e]), 0.5);
  assert.equal((st.match(/<ellipse/g) ?? []).length, 3);
  assert.match(st, /translate\(110 0\)/);
});

test('an uneven or inside stroke only blocks the trail when the stroke is drawn', async () => {
  const { trailBlock, hasTrail } = await import('./smear');
  const n = mover({ length: 3, count: 0 });
  n.widthProfile = [{ t: 0, w: 1 }, { t: 1, w: 0.2 }] as never;
  n.strokeStyle = { align: 'inside' };
  n.base.stroke = 'none';
  assert.equal(trailBlock(n, 0.5), null);
  assert.ok(hasTrail(n) && trailD(n, [], 0.5, 30));
  assert.match(staticSvg(proj([n]), 0.5), /<path d="M[^"]*Z"/);
  n.base.stroke = '#000000';
  assert.equal(trailBlock(n, 0.5), 'width');
  delete n.widthProfile;
  assert.equal(trailBlock(n, 0.5), 'align');
});

test('turning on the spot along a motion path (nothing trails) does not break the trail', () => {
  const n = mover({ length: 3, count: 3 });
  n.autoOrient = true;
  n.tracks.x![0].pathOut = { x: -25, y: -44 };
  n.tracks.x![1].pathIn = { x: 48, y: 40 };
  for (let f = 0; f <= 45; f++) assert.doesNotMatch(staticSvg(proj([n]), f / 30), /NaN/);
});

test('echo times: whole-frame gaps land on whole frames (reusable), fractional gaps stay exact', () => {
  const nd = { smear: { echoes: 3 } } as unknown as SceneNode;
  assert.equal(echoTime(nd, 1.01, 1, 30), Math.round((1.01 - 2 / 30) * 30) / 30);
  assert.equal(echoTime(nd, 0.02, 2, 30), 0);
  const frac = { smear: { echoes: 3, echoGap: 1.5 } } as unknown as SceneNode;
  assert.ok(Math.abs(echoTime(frac, 1, 1, 30) - (1 - 1.5 / 30)) < 1e-12);
});
