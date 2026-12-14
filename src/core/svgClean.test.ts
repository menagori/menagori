import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { cleanSvg, describeClean, transformPath, writePath } from './svgClean';
import { animatedSvg, roundPathData, staticSvg } from './svgExport';
import { parseProject } from './projectFile';
import { makeShape } from './shapes';
import { parsePathD } from './flatten';
import { defaultBase } from './types';
import type { Project, SceneNode } from './types';
import type { Mat2D } from './drawList';

const ID: Mat2D = [1, 0, 0, 1, 0, 0];
const ends = (d: string) => parsePathD(d).flatMap((sp) => [sp.start, ...sp.segs.map((s) => s.d)]);
const near = (a: { x: number; y: number }[], b: { x: number; y: number }[], tol: number) =>
  a.length === b.length && a.every((p, i) => Math.abs(p.x - b[i].x) <= tol && Math.abs(p.y - b[i].y) <= tol);

test('path data: written short, read back the same', () => {
  const d = 'M10 10 L110 10 L110 60 H10 V10 Z M200.25 300.5 C210 310 220 310 230 300 Q240 290 250 300 A20 20 0 0 1 290 300 l-5 -5 z';
  const out = writePath(transformPath(d, ID), 2);
  assert.ok(out.length < d.length, out);
  assert.ok(near(ends(out), ends(d), 0.006), out);
  assert.match(out, /^M10 10H110V60H10V10z/);
  // Relative is picked when shorter, and minus signs need no space.
  assert.equal(writePath(transformPath('M1000 1000 L1001 1001 L1002 1000', ID), 1), 'M1000 1000l1 1 1-1');
  assert.equal(writePath(transformPath('M0 0 L0.5 0.25', ID), 2), 'M0 0 .5.25');
});

test('path data through a matrix: arcs stay arcs under turns, become curves under stretching', () => {
  const turn = (deg: number, s = 1): Mat2D => { const r = (deg * Math.PI) / 180; return [s * Math.cos(r), s * Math.sin(r), -s * Math.sin(r), s * Math.cos(r), 5, 7]; };
  const arc = 'M0 0 A10 5 30 0 1 20 0';
  const turned = transformPath(arc, turn(90, 2));
  assert.equal(turned[1].c, 'A');
  assert.deepEqual(turned[1].v.slice(0, 5).map((v) => Math.round(v * 1000) / 1000), [20, 10, 120, 0, 1]);
  const mirrored = transformPath(arc, [-1, 0, 0, 1, 0, 0]);
  assert.equal(mirrored[1].v[4], 0, 'a mirror flips the sweep');
  const stretched = transformPath(arc, [2, 0, 0, 1, 0, 0]);
  assert.ok(stretched.slice(1).every((k) => k.c === 'C'));
  // End points agree whichever way.
  const end = (cmds: typeof turned) => cmds[cmds.length - 1].v.slice(-2).map((v) => Math.round(v * 1000) / 1000);
  assert.deepEqual(end(turned), [5, 47]);
  assert.deepEqual(end(stretched), [40, 0]);
});

const art = (): Project => ({ format: 'menagori', version: 1, name: 't', width: 200, height: 200, fps: 30, duration: 1, background: '#fff', nodes: [] });
const opts = { fill: '#f00', stroke: '#000', strokeWidth: 2 } as never;

test('shapes: moved or scaled rectangles stay rectangles; turned ones become paths; uneven strokes keep a matrix', () => {
  const p = art();
  const r = makeShape('rect', { x: 10, y: 10 }, { x: 50, y: 30 }, opts, 'R');
  r.base.x = 5; r.base.scale = 2; r.base.stroke = '#000'; r.base.strokeWidth = 2;
  p.nodes = [r];
  let out = cleanSvg(p, 0).svg;
  assert.ok(!out.includes('transform'), out);
  assert.match(out, /<path d="|<rect /);
  r.base.rotation = 30;
  out = cleanSvg(p, 0).svg;
  assert.ok(!out.includes('transform') && out.includes('<path'), out);
  assert.match(out, /stroke-width="4"/, 'the stroke grows with the scale');
  r.base.rotation = 0; r.base.stretch = 0.3;
  const c = cleanSvg(p, 0);
  assert.equal(c.report.strokes, 1);
  assert.match(c.svg, /<(path|rect) transform="matrix\(/);
  assert.match(describeClean(c.report), /1 stretched stroke/);
});

test('groups stay groups, wrappers and invisible things go, names land on what is left', () => {
  const p = art();
  const a = makeShape('ellipse', { x: 0, y: 0 }, { x: 20, y: 20 }, opts, 'A');
  const hidden = makeShape('rect', { x: 0, y: 0 }, { x: 20, y: 20 }, opts, 'H');
  hidden.base.opacity = 0;
  const empty: SceneNode = { id: 'e', name: 'Empty', type: 'group', base: defaultBase(), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [] };
  const g: SceneNode = { id: 'g', name: 'Head', named: true, type: 'group', base: { ...defaultBase(), x: 30, opacity: 0.5 }, anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [a, hidden, empty] };
  p.nodes = [g];
  const out = cleanSvg(p, 0, { names: 'ids' }).svg;
  assert.match(out, /<g opacity="0.5" id="Head"><title>Head<\/title><ellipse cx="40"/);
  assert.equal((out.match(/<g/g) ?? []).length, 1);
  assert.ok(!/opacity="0"|<g><\/g>/.test(out));
});

const examples = readdirSync('examples').filter((f) => f.endsWith('.menagori.json')).sort();

test('every example: no transforms but the counted ones, no empty groups, every def used and every link found', () => {
  for (const f of examples) {
    const p = parseProject(readFileSync(`examples/${f}`, 'utf8'));
    for (const t of [0, p.duration / 2]) {
      const { svg, report } = cleanSvg(p, t);
      const transforms = (svg.match(/ transform="/g) ?? []).length;
      assert.ok(transforms <= report.strokes + report.text + report.effects, `${f}: ${transforms} transforms`);
      assert.ok(!/<g[^>]*><\/g>|<g[^>]*\/>/.test(svg), `${f}: empty group`);
      const defs = [...svg.matchAll(/<(?:linearGradient|radialGradient|filter|mask) id="([^"]+)"/g)].map((m) => m[1]);
      const used = new Set([...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]));
      for (const id of used) assert.ok(defs.includes(id), `${f}: missing ${id}`);
      for (const id of defs) assert.ok(used.has(id), `${f}: unused ${id}`);
      assert.equal(new Set(defs).size, defs.length, `${f}: a def written twice`);
      assert.ok(svg.length < staticSvg(p, t).length, `${f}: not smaller`);
    }
  }
});

test('final rounding keeps compact path data readable', () => {
  assert.equal(roundPathData('<path d="M6.3.34 6.3-.04l.06.5"/>', 1), '<path d="M6.3.3 6.3 0l.1.5"/>');
  // Ordinary data is rounded as before.
  assert.equal(roundPathData('<path d="M1.234 -0.04 L5 0.25"/>', 1), '<path d="M1.2 0 L5 0.3"/>');
});

test('animated SVG: layers that never change are written clean, moving ones keep their animation', () => {
  const p = art();
  const still = makeShape('rect', { x: 10, y: 10 }, { x: 50, y: 30 }, opts, 'Still');
  still.base.rotation = 30; still.base.x = 20;
  const moving = makeShape('ellipse', { x: 0, y: 0 }, { x: 20, y: 20 }, opts, 'Moving');
  moving.tracks.x = [{ id: 'k1', time: 0, value: 0, easing: 'linear' }, { id: 'k2', time: 1, value: 50, easing: 'linear' }];
  p.nodes = [still, moving];
  const plain = animatedSvg(p), clean = animatedSvg(p, { clean: true });
  assert.match(plain, /rotate\(30/);
  assert.ok(!/rotate\(30/.test(clean), 'the still layer has no transform');
  assert.ok(clean.includes('@keyframes'), 'the moving layer still moves');
  assert.ok(clean.length < plain.length);
  // Off: exactly as before.
  assert.equal(animatedSvg(p, { clean: false }), plain);
  // With names: the still layer's name is on its clean element.
  still.named = true;
  assert.match(animatedSvg(p, { clean: true, names: 'ids' }), /<path d="[^"]+"[^>]* id="Still"/);
});
