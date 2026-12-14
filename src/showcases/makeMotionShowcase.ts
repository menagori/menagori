// Builds example 33-motion-pencil: what the Motion pencil (⇧N) makes. A bee loops in, rests on a
// flower (a hold: the pen stood still) and flies off in a wave; three dots follow one path one
// after another. The motion comes from strokes with hand-drawn timing (speeding up, slowing
// down, a little wobble) run through the same code as the tool (core/motionSketch.ts).
// Run: npm run showcases:motion

import { mkdirSync, writeFileSync } from 'node:fs';
import { sketchKeys, sketchPath, writeSketch } from '../core/motionSketch';
import type { SketchOptions, SketchSample } from '../core/motionSketch';
import { serializeProject } from '../core/projectFile';
import { pathNode } from '../core/shapes';
import type { PathPoint, Project, SceneNode, Vec } from '../core/types';
import { defaultBase } from '../core/types';

const P = (x: number, y: number, extra: Partial<PathPoint> = {}): PathPoint => ({ x, y, ...extra });

function ellipse(id: string, cx: number, cy: number, rx: number, ry: number, fill: string, extra: Partial<SceneNode['base']> = {}): SceneNode {
  return { id, name: id, type: 'ellipse', base: defaultBase({ fill, stroke: 'none', ...extra }), anchor: { x: cx, y: cy }, geom: { cx, cy, rx, ry }, tracks: {} };
}

function group(id: string, at: Vec, children: SceneNode[]): SceneNode {
  return { id, name: id, type: 'group', base: defaultBase({ x: at.x, y: at.y }), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children };
}

/** A small seeded wobble, like a hand. */
function wobble(seed: number) {
  let s = seed;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  let a = 0, b = 0;
  return () => { a = a * 0.8 + r() * 0.6; b = b * 0.8 + r() * 0.6; return { x: a, y: b }; };
}

/** A stroke: `parts` drawn one after another, each over `dur` seconds with progress g(s), and pauses. */
type Part = { f: (u: number) => Vec; dur: number; g?: (s: number) => number } | { pause: number };
function stroke(parts: Part[], seed: number): SketchSample[] {
  const out: SketchSample[] = [];
  const w = wobble(seed);
  let t = 0, last: Vec | null = null;
  for (const part of parts) {
    if ('pause' in part) { t += part.pause; continue; }
    const n = Math.round(part.dur * 120);
    for (let i = last ? 1 : 0; i <= n; i++) {
      const u = (part.g ?? ((s: number) => s))(i / n), p = part.f(u), d = w();
      out.push({ x: p.x + d.x, y: p.y + d.y, t: t + i / 120 });
      last = p;
    }
    t += part.dur;
  }
  return out;
}

const easeInOut = (s: number) => s * s * (3 - 2 * s);
const easeOut = (s: number) => 1 - (1 - s) * (1 - s);
const easeIn = (s: number) => s * s;

const OPTS: SketchOptions = { tol: 3, unit: 1, speed: 1, timing: 'drawn', startOnMove: true };

function move(node: SceneNode, samples: SketchSample[], t0: number, opts: SketchOptions = OPTS): number {
  const path = sketchPath(samples, opts);
  const keys = sketchKeys(path, samples[0], { start: { x: node.base.x, y: node.base.y }, toParent: [1, 0, 0, 1] }, t0);
  const end = path[path.length - 1].t;
  writeSketch(node, keys, t0, t0 + end);
  return end;
}

export function motionShowcase(): Project {
  const W = 800, H = 450;
  const ground = pathNode('grass', [P(0, 360), P(260, 340, { radius: 200 }), P(560, 372), P(800, 350), P(800, 450), P(0, 450)], true, { fill: '#86efac', stroke: 'none' });
  ground.id = 'grass';
  const stem = pathNode('stem', [P(430, 352), P(432, 290)], false, { fill: 'none', stroke: '#16a34a', strokeWidth: 5 });
  stem.id = 'stem';
  const petals = [0, 72, 144, 216, 288].map((a, i) => {
    const r = (a * Math.PI) / 180;
    return ellipse(`petal ${i + 1}`, 432 + 16 * Math.cos(r), 278 + 16 * Math.sin(r), 13, 13, '#f472b6');
  });
  const middle = ellipse('flower middle', 432, 278, 10, 10, '#facc15');

  // The bee, drawn round its middle (0, 0).
  const bee = group('bee', { x: 90, y: 300 }, [
    ellipse('wing back', -4, -14, 10, 7, '#e0f2fe', { opacity: 0.85 }),
    ellipse('body', 0, 0, 17, 12, '#facc15'),
    Object.assign(pathNode('stripes', [P(-6, -11), P(-6, 11), P(2, 12), P(2, -12)], true, { fill: '#1f2937', stroke: 'none' }), { id: 'stripes' }),
    ellipse('wing front', 4, -15, 10, 7, '#f0f9ff', { opacity: 0.9 }),
    ellipse('eye', 11, -3, 2.5, 2.5, '#1f2937'),
  ]);
  bee.autoOrient = false;

  // In: a loop (slow start, fast through the loop, slowing onto the flower), a rest, then off in a wave.
  const loop = (u: number): Vec => {
    const a = u * 2 * Math.PI;
    // Ends on top of the flower (432, 252).
    return { x: 90 + 342 * u + 55 * Math.sin(a), y: 300 - 120 * Math.sin(Math.PI * u) - 55 * (1 - Math.cos(a)) - 48 * u };
  };
  const beeEnd = loop(1);
  const off = (u: number): Vec => ({ x: beeEnd.x + 380 * u, y: beeEnd.y - 230 * u + 26 * Math.sin(u * 5 * Math.PI) });
  const beeStroke = stroke([
    { f: loop, dur: 2.2, g: easeInOut },
    { pause: 0.9 },
    { f: off, dur: 1.6, g: easeIn },
  ], 7);
  const beeEndT = move(bee, beeStroke, 0);

  // Three dots, one after another along one wave (each starts 0.25 s after the one before).
  const dots = ['#f97316', '#a855f7', '#0ea5e9'].map((c, i) => ellipse(`dot ${i + 1}`, 0, 0, 9, 9, c));
  dots.forEach((d) => { d.base.x = 60; d.base.y = 410; });
  const wave = (u: number): Vec => ({ x: 60 + 680 * u, y: 410 - 22 * Math.sin(u * 4 * Math.PI) });
  const dotStroke = stroke([{ f: wave, dur: 2.4, g: easeOut }], 3);
  let dotsEnd = 0;
  dots.forEach((d, i) => {
    const t0 = 0.4 + i * 0.25;
    const end = move(d, dotStroke, t0);
    // Waiting on the start until its turn.
    d.tracks.x!.unshift({ id: `${d.id}-wait-x`, time: 0, value: 60, easing: 'linear' });
    d.tracks.y!.unshift({ id: `${d.id}-wait-y`, time: 0, value: 410, easing: 'linear' });
    d.id = `dot-${i + 1}`;
    dotsEnd = Math.max(dotsEnd, t0 + end);
  });

  const duration = Number((Math.ceil(Math.max(beeEndT, dotsEnd) * 10) / 10 + 0.4).toFixed(1));
  return {
    format: 'menagori', version: 1, name: 'motion pencil', mode: 'animated', width: W, height: H, fps: 30, duration, background: '#e0f2fe',
    nodes: [ground, stem, ...petals, middle, ...dots, bee],
  };
}

if (process.argv[1]?.includes('makeMotionShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/33-motion-pencil.menagori.json`, serializeProject(motionShowcase()));
  console.log(`${out}/33-motion-pencil.menagori.json`);
}
