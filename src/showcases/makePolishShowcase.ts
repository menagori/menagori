// Builds examples/22-sketch-to-polish: a still pencil sketch of a little house with the mistakes
// the Polish tool (Q) fixes: corners that don't meet, a T that stops short, a line drawn twice,
// a wobbly line, a speck, two halves of a line that only touch, and curves that should be straight.
// Run: npm run showcases:polish

import { mkdirSync, writeFileSync } from 'node:fs';
import { serializeProject } from '../core/projectFile';
import { pathNode } from '../core/shapes';
import type { PathPoint, Project, SceneNode } from '../core/types';

const P = (x: number, y: number, extra: Partial<PathPoint> = {}): PathPoint => ({ x, y, ...extra });
const ink = (name: string, points: PathPoint[], closed = false, width = 3): SceneNode =>
  pathNode(name, points, closed, { fill: 'none', stroke: '#292524', strokeWidth: width });
/** A slightly shaky straight line from a to b (a hand-drawn stroke). */
const shaky = (name: string, a: PathPoint, b: PathPoint, n = 9, amp = 1.6, seed = 1): SceneNode => {
  const pts: PathPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const wob = i === 0 || i === n ? 0 : Math.sin((i + seed) * 2.3) * amp;
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    pts.push(P(Math.round((a.x + dx * t - (dy / l) * wob) * 100) / 100, Math.round((a.y + dy * t + (dx / l) * wob) * 100) / 100));
  }
  return ink(name, pts);
};

export function polishShowcase(): Project {
  const nodes: SceneNode[] = [
    // Walls: the corners stop short of each other (Close corners).
    ink('wall left', [P(240, 196), P(240, 352)]),
    ink('floor', [P(248, 360), P(480, 360)]),
    ink('wall right', [P(488, 352), P(488, 204)]),
    // Roof: two strokes whose tips almost meet (Meet at one point / Close corners).
    ink('roof left', [P(232, 204), P(357, 110)]),
    ink('roof right', [P(371, 111), P(496, 198)]),
    // Door: its top line stops short of the posts (Close corners: T).
    ink('door left', [P(330, 360), P(330, 284)]),
    ink('door right', [P(390, 360), P(390, 284)]),
    ink('door top', [P(334, 279), P(386, 279)]),
    // The ridge line drawn twice, a little apart (Remove duplicates).
    ink('ridge', [P(292, 158), P(432, 158)]),
    ink('ridge again', [P(300, 159.5), P(420, 158.8)]),
    // A wobbly window sill (Straighten / Smooth).
    shaky('sill', P(410, 300), P(470, 300), 10, 1.8),
    // A window drawn with soft, rounded corners (Sharpen corners) and curvy sides (Remove Béziers).
    ink('window', [
      P(410, 240, { radius: 6 }), P(470, 240, { radius: 6 }),
      P(470, 290, { radius: 6, in: P(476, 272) }), P(410, 290, { radius: 6 }),
    ], true),
    // A speck (Clean up).
    ink('speck', [P(560, 120), P(561.5, 121)]),
    // The ground: two halves that only touch (Join ends).
    shaky('ground left', P(120, 380), P(400, 381), 12, 1.2, 3),
    shaky('ground right', P(400.8, 381), P(680, 379), 12, 1.2, 7),
  ];
  return { format: 'keyfox', version: 1, name: 'sketch-to-polish', mode: 'still', width: 800, height: 450, fps: 30, duration: 3, background: '#fbf8f3', nodes };
}

if (process.argv[1]?.includes('makePolishShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/22-sketch-to-polish.keyfox.json`, serializeProject(polishShowcase()));
  console.log(`${out}/22-sketch-to-polish.keyfox.json`);
}
