// Builds example 26-blend-shadow-blur-slant: overlapping circles that multiply like ink, a glow that
// screens, a card with a drop shadow that leans back and forth (animated slant), and a ball that
// comes into focus (animated blur).
// Run: npm run showcases:look

import { mkdirSync, writeFileSync } from 'node:fs';
import { serializeProject } from '../core/projectFile';
import { makeText, pathNode } from '../core/shapes';
import { rectPoints } from '../core/pathPoints';
import type { BlendMode, Project, SceneNode } from '../core/types';
import { defaultBase } from '../core/types';

const disc = (id: string, cx: number, cy: number, r: number, fill: string, blend?: BlendMode): SceneNode => ({
  id, name: id, type: 'ellipse', base: defaultBase({ fill, stroke: 'none' }), anchor: { x: cx, y: cy }, geom: { cx, cy, rx: r, ry: r }, tracks: {}, ...(blend ? { blend } : {}),
});

export function lookShowcase(): Project {
  const bg = pathNode('paper', rectPoints(0, 0, 800, 450), true, { fill: '#fdf6e3', stroke: 'none' });
  bg.id = 'paper';
  const inks = [disc('cyan', 150, 170, 80, '#22d3ee', 'multiply'), disc('magenta', 220, 170, 80, '#f472b6', 'multiply'), disc('yellow', 185, 235, 80, '#facc15', 'multiply')];
  const glow = disc('glow', 185, 200, 60, '#60a5fa', 'screen');
  const card = pathNode('card', rectPoints(380, 130, 180, 200, 18), true, { fill: '#ffffff', stroke: 'none' });
  card.id = 'card';
  card.anchor = { x: 470, y: 330 };
  card.shadow = { color: '#1c1917', x: 8, y: 12, blur: 18, opacity: 0.35 };
  card.tracks.skew = [
    { id: 'card-1', time: 0, value: -12, easing: 'easeInOut' },
    { id: 'card-2', time: 1.5, value: 12, easing: 'easeInOut' },
    { id: 'card-3', time: 3, value: -12, easing: 'linear' },
  ];
  const title = makeText({ x: 400, y: 190 }, 'title');
  title.id = 'title';
  Object.assign(title.geom, { text: 'Lean', fontSize: 40, fontWeight: 800 });
  title.base = defaultBase({ fill: '#1c1917' });
  title.tracks.skew = card.tracks.skew.map((k) => ({ ...k, id: `t-${k.id}` }));
  title.anchor = { x: 470, y: 330 };
  const ball = disc('ball', 680, 230, 50, '#f97316');
  ball.tracks.blur = [
    { id: 'ball-1', time: 0, value: 24, easing: 'easeInOut' },
    { id: 'ball-2', time: 1.5, value: 0, easing: 'easeInOut' },
    { id: 'ball-3', time: 3, value: 24, easing: 'linear' },
  ];
  return { format: 'menagori', version: 1, name: 'blend-shadow-blur-slant', mode: 'animated', width: 800, height: 450, fps: 30, duration: 3, background: '#fdf6e3', nodes: [bg, ...inks, glow, card, title, ball] };
}

if (process.argv[1]?.includes('makeLookShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/26-blend-shadow-blur-slant.menagori.json`, serializeProject(lookShowcase()));
  console.log(`${out}/26-blend-shadow-blur-slant.menagori.json`);
}
