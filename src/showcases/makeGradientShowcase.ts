// Builds example 24-gradients: a sky that goes from day to sunset and back (an animated linear
// gradient whose keys have different stop counts), a setting sun with a radial gradient, a glow
// that fades out through stop opacity, and hills with fixed gradients.
// Run: npm run showcases:gradients

import { mkdirSync, writeFileSync } from 'node:fs';
import { formatGradient } from '../core/gradient';
import type { Gradient } from '../core/gradient';
import { serializeProject } from '../core/projectFile';
import { pathNode } from '../core/shapes';
import type { PathPoint, Project, SceneNode } from '../core/types';
import { defaultBase } from '../core/types';

const P = (x: number, y: number, extra: Partial<PathPoint> = {}): PathPoint => ({ x, y, ...extra });
const G = (g: Gradient) => formatGradient(g);
const stop = (at: number, color: string, opacity = 1) => ({ at, color, opacity });

function circle(name: string, cx: number, cy: number, r: number, gradient: string, fill: string): SceneNode {
  return { id: name.replace(/\s+/g, '-'), name, type: 'ellipse', base: defaultBase({ fill, stroke: 'none', fillGradient: gradient }), anchor: { x: cx, y: cy }, geom: { cx, cy, rx: r, ry: r }, tracks: {} };
}

export function gradientShowcase(): Project {
  const W = 800, H = 450;
  const day = G({ kind: 'linear', a: P(0, 0), b: P(0, 330), stops: [stop(0, '#38bdf8'), stop(1, '#e0f2fe')] });
  const sunset = G({ kind: 'linear', a: P(0, 0), b: P(0, 330), stops: [stop(0, '#1e3a8a'), stop(0.55, '#f97316'), stop(1, '#fde68a')] });
  const sky = pathNode('sky', [P(0, 0), P(W, 0), P(W, H), P(0, H)], true, { fill: '#7dd3fc', stroke: 'none', fillGradient: day });
  sky.id = 'sky';
  sky.tracks.fillGradient = [
    { id: 'sky-1', time: 0, value: day, easing: 'easeInOut' },
    { id: 'sky-2', time: 2, value: sunset, easing: 'easeInOut' },
    { id: 'sky-3', time: 4, value: day, easing: 'linear' },
  ];

  const glow = circle('glow', 560, 210, 170, G({ kind: 'radial', a: P(560, 210), b: P(730, 210), stops: [stop(0, '#fde68a', 0.7), stop(1, '#fde68a', 0)] }), '#fde68a');
  const sun = circle('sun', 560, 210, 52, G({ kind: 'radial', a: P(545, 195), b: P(612, 195), stops: [stop(0, '#fffbeb'), stop(0.5, '#fcd34d'), stop(1, '#f59e0b')] }), '#fcd34d');
  for (const n of [glow, sun]) {
    n.tracks.y = [
      { id: `${n.id}-y1`, time: 0, value: 0, easing: 'easeInOut' },
      { id: `${n.id}-y2`, time: 2, value: 110, easing: 'easeInOut' },
      { id: `${n.id}-y3`, time: 4, value: 0, easing: 'linear' },
    ];
  }

  const far = pathNode('far hills', [P(0, 330), P(140, 270, { radius: 90 }), P(330, 320), P(520, 262, { radius: 110 }), P(800, 310), P(800, 450), P(0, 450)], true,
    { fill: '#4d7c5f', stroke: 'none', fillGradient: G({ kind: 'linear', a: P(0, 262), b: P(0, 450), stops: [stop(0, '#6b9e7d'), stop(1, '#2f5d43')] }) });
  const near = pathNode('near hills', [P(0, 380), P(260, 330, { radius: 160 }), P(560, 392), P(800, 350), P(800, 450), P(0, 450)], true,
    { fill: '#3f6b4f', stroke: 'none', fillGradient: G({ kind: 'linear', a: P(0, 330), b: P(300, 450), stops: [stop(0, '#5a8f63'), stop(1, '#1f3d2b')] }) });

  return { format: 'menagori', version: 1, name: 'gradients', mode: 'animated', width: W, height: H, fps: 30, duration: 4, background: '#e0f2fe', nodes: [sky, glow, sun, far, near] };
}

if (process.argv[1]?.includes('makeGradientShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/24-gradients.menagori.json`, serializeProject(gradientShowcase()));
  console.log(`${out}/24-gradients.menagori.json`);
}
