import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipProject, makeClip } from './clips';
import { cutRange, setLength } from './retime';
import { clipsSvg, animatedSvg } from './svgExport';
import { makeShape } from './shapes';
import { upsertKey } from './keyframes';
import { resolveProps } from './interpolate';
import type { Project, SceneNode } from './types';

const o = { cornerRadius: 0, sides: 6, starPoints: 5, innerRatio: 0.5 };
const proj = (nodes: SceneNode[], duration = 3): Project => ({ format: 'menagori', version: 1, name: 'p', width: 400, height: 300, fps: 30, duration, background: '#fff', nodes } as Project);
const ball = () => {
  const b = makeShape('ellipse', { x: 0, y: 0 }, { x: 20, y: 20 }, o, 'ball');
  for (const [t, v] of [[0, 0], [0.5, 10], [1, 0], [1.5, -80], [2, 0], [3, 0]] as const) upsertKey(b, 'y', t, v, 'easeInOut');
  upsertKey(b, 'rotation', 2, 0, 'linear'); upsertKey(b, 'rotation', 3, 360, 'linear');
  return b;
};

test('a clip plays on its own as the part of the timeline it covers', () => {
  const b = ball();
  const p = proj([b]);
  p.clips = [makeClip([], 1, 2, 'jump')];
  const c = clipProject(p, p.clips[0]);
  assert.equal(c.duration, 1);
  assert.equal(c.clips, undefined);
  for (const t of [0, 0.25, 0.5, 0.9]) assert.ok(Math.abs(resolveProps(c.nodes[0], t).y - resolveProps(b, t + 1).y) < 1e-6);
});

test('clips move with the timeline when it is stretched or cut', () => {
  const p = proj([ball()]);
  p.clips = [makeClip([], 0, 1, 'idle'), makeClip([], 1, 2, 'jump'), makeClip([], 2, 3, 'spin')];
  setLength(p, 6, true);
  assert.deepEqual(p.clips.map((c) => [c.from, c.to]), [[0, 2], [2, 4], [4, 6]]);
  cutRange(p, 2, 4); // the jump goes
  assert.deepEqual(p.clips.map((c) => [c.name, c.from, c.to]), [['idle', 0, 2], ['spin', 2, 4]]);
});

test('all clips in one SVG: separate names, the first shows, data-clip switches', () => {
  const b = ball();
  const p = proj([b]);
  p.clips = [makeClip([], 0, 1, 'idle'), makeClip([], 1, 2, 'jump')];
  const svg = clipsSvg(p, p.clips.map((c) => ({ name: c.name, project: clipProject(p, c), loop: true })));
  assert.match(svg, /<g class="kfc kfc0" data-name="idle">/);
  assert.match(svg, /svg:not\(\[data-clip\]\) \.kfc0,svg\[data-clip="idle"\] \.kfc0,svg\[data-clip="jump"\] \.kfc1\{display:inline\}/);
  assert.match(svg, /@keyframes k0a0/);
  assert.match(svg, /@keyframes k1a0/);
  assert.doesNotMatch(svg, /<script/, 'no SMIL: no script');
  assert.ok(svg.length < animatedSvg(p).length * 3);
});

test('clips are kept in the project file', async () => {
  const { parseProject, serializeProject } = await import('./projectFile');
  const p = proj([ball()]);
  p.clips = [makeClip([], 0, 1, 'idle')];
  assert.deepEqual(parseProject(serializeProject(p)).clips, p.clips);
});
