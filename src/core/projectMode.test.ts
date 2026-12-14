import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { flattenAt, hasAnimation, isStill, projectMode } from './projectMode';
import { parseProject, serializeProject } from './projectFile';
import { emptyProject } from './sample';
import { staticSvg } from './svgExport';
import { pathNode } from './shapes';
import { walk } from './tree';
import type { Project, SceneNode, Vec } from './types';
import { flatten, parsePathD } from './flatten';

const dir = new URL('../../examples/', import.meta.url).pathname;
const examples = readdirSync(dir).filter((f) => f.endsWith('.menagori.json')).map((f) => ({ f, p: parseProject(readFileSync(dir + f, 'utf8')) }));

/** The project without things that only exist in motion (smear echoes and trails). */
function withoutMotionOnly(p: Project): Project {
  const q = structuredClone(p);
  walk(q.nodes, (n: SceneNode) => { delete n.smear; });
  return q;
}

test('mode: a new project is a still; keys make an older file animated', () => {
  const p = emptyProject();
  assert.equal(projectMode(p), 'still');
  const line = pathNode('Line', [{ x: 0, y: 0 }, { x: 10, y: 0 }], false, { fill: 'none', stroke: '#000', strokeWidth: 2 });
  p.nodes.push(line);
  assert.equal(hasAnimation(p), false);
  line.tracks.x = [{ id: 'k', time: 0, value: 0, easing: 'linear' }];
  assert.equal(hasAnimation(p), true);
  // A file without a mode (older files): derived when opened.
  const opened = parseProject(serializeProject({ ...p, mode: undefined }));
  assert.equal(opened.mode, 'animated');
  // An explicit mode wins, both ways.
  assert.equal(parseProject(serializeProject({ ...p, mode: 'still' })).mode, 'still');
  assert.equal(parseProject(serializeProject({ ...emptyProject(), mode: 'animated' })).mode, 'animated');
});

test('mode: examples open as animated when anything in them moves, else as stills', () => {
  for (const { f, p } of examples) assert.equal(p.mode, hasAnimation(p) ? 'animated' : 'still', f);
  assert.ok(examples.filter(({ p }) => p.mode === 'animated').length >= 15);
});

/** Every path outline in an SVG, as polylines (to compare shapes, not how their data is written). */
const outlines = (svg: string) => [...svg.matchAll(/ d="([^"]*)"/g)].map((m) => flatten(parsePathD(m[1]), 0.05).map((pl) => pl.points));
/** Largest distance from a point of one outline to the other (both ways). */
function apart(a: Vec[][], b: Vec[][]): number {
  const ptsA = a.flat(), ptsB = b.flat();
  const near = (p: Vec, list: Vec[][]) => {
    let best = Infinity;
    for (const pl of list) for (let i = 0; i < Math.max(1, pl.length - 1); i++) {
      if (pl.length === 1) { best = Math.min(best, Math.hypot(pl[0].x - p.x, pl[0].y - p.y)); continue; }
      const s = pl[i], e = pl[i + 1], dx = e.x - s.x, dy = e.y - s.y, l2 = dx * dx + dy * dy;
      const u = l2 ? Math.max(0, Math.min(1, ((p.x - s.x) * dx + (p.y - s.y) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(s.x + u * dx - p.x, s.y + u * dy - p.y));
    }
    return best;
  };
  let worst = 0;
  for (const p of ptsA) worst = Math.max(worst, near(p, b));
  for (const p of ptsB) worst = Math.max(worst, near(p, a));
  return worst;
}
/** Same picture: the same markup apart from path data, and the same outlines. */
function samePicture(got: string, want: string, what: string) {
  // Path data is compared as outlines below; stroke width, dashes and stroke opacity on an unstroked path draw nothing.
  const markup = (svg: string) => svg.replace(/ d="[^"]*"/g, ' d=""').replace(/<[^>]*stroke="none"[^>]*>/g, (tag) => tag.replace(/ (stroke-width|stroke-dasharray|stroke-dashoffset|stroke-opacity|pathLength)="[^"]*"/g, ''));
  assert.equal(markup(got), markup(want), what);
  const g = outlines(got), w = outlines(want);
  assert.equal(g.length, w.length, what);
  // A quarter pixel: on a shape key the still keeps the drawn key, which the morph resamples slightly.
  g.forEach((o, i) => { const d = apart(o, w[i]); assert.ok(d < 0.25, `${what}: path ${i} is ${d.toFixed(3)} off`); });
}

test('make still: the still looks exactly like the animation at that moment (every example)', () => {
  for (const { f, p } of examples) {
    const expectedFrom = withoutMotionOnly(p);
    for (const t of [0, p.duration * 0.37, p.duration * 0.8]) {
      const flat = flattenAt(p, t);
      assert.ok(isStill(flat), f);
      assert.equal(hasAnimation(flat), false, `${f}: nothing moves any more`);
      assert.equal(flat.clips, undefined);
      assert.equal(flat.generators, undefined);
      // Drawn at any time, the still is the frame at t.
      const want = staticSvg(expectedFrom, t);
      samePicture(staticSvg(flat, 0), want, `${f} at ${t.toFixed(2)}s`);
      assert.equal(staticSvg(flat, p.duration * 0.9), staticSvg(flat, 0), `${f}: a still does not change over time`);
    }
  }
});

test('make still: survives saving and opening', () => {
  const { p } = examples[0];
  const flat = flattenAt(p, 0.5);
  const again = parseProject(serializeProject(flat));
  assert.equal(again.mode, 'still');
  assert.equal(staticSvg(again, 0), staticSvg(flat, 0));
});
