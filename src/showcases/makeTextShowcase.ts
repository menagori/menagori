// Builds example 25-text-on-path: text sliding along a wavy line (an animated Start %), and text
// round a circle that turns (the text follows its path as the path moves).
// Run: npm run showcases:text

import { mkdirSync, writeFileSync } from 'node:fs';
import { serializeProject } from '../core/projectFile';
import { makeText, pathNode } from '../core/shapes';
import type { PathPoint, Project, SceneNode } from '../core/types';
import { defaultBase } from '../core/types';

const P = (x: number, y: number, extra: Partial<PathPoint> = {}): PathPoint => ({ x, y, ...extra });

export function textShowcase(): Project {
  const wave = pathNode('wave', [
    P(60, 300, { out: P(160, 200) }), P(260, 300, { in: P(160, 400), out: P(360, 200) }), P(460, 300, { in: P(360, 400), out: P(560, 200) }), P(660, 300, { in: P(560, 400) }),
  ], false, { fill: 'none', stroke: '#cbd5e1', strokeWidth: 2 });
  wave.id = 'wave';
  wave.strokeStyle = { dash: [6, 6], cap: 'round' };
  const ride = makeText(P(0, 0), 'riding the wave');
  ride.id = 'ride';
  Object.assign(ride.geom, { text: 'Text that rides along a curve', fontSize: 30, fontWeight: 700, textAnchor: 'start', onPath: { id: 'wave' } });
  ride.base = defaultBase({ fill: '#0f766e' });
  ride.tracks.textStart = [
    { id: 'ride-1', time: 0, value: -40, easing: 'easeInOut' },
    { id: 'ride-2', time: 4, value: 100, easing: 'linear' },
  ];

  const ring: SceneNode = { id: 'ring', name: 'ring', type: 'ellipse', base: defaultBase({ fill: '#fef3c7', stroke: '#f59e0b', strokeWidth: 2 }), anchor: P(640, 120), geom: { cx: 640, cy: 120, rx: 70, ry: 70 }, tracks: {} };
  ring.tracks.rotation = [
    { id: 'ring-1', time: 0, value: 0, easing: 'linear' },
    { id: 'ring-2', time: 4, value: 360, easing: 'linear' },
  ];
  const round = makeText(P(0, 0), 'round the ring');
  round.id = 'round';
  Object.assign(round.geom, { text: 'ROUND AND ROUND · ', fontSize: 20, fontWeight: 700, letterSpacing: 2, textAnchor: 'start', onPath: { id: 'ring' } });
  round.base = defaultBase({ fill: '#b45309' });

  const title = makeText(P(60, 90), 'title');
  Object.assign(title.geom, { text: 'Text along a path', fontSize: 40, fontWeight: 800 });
  title.base = defaultBase({ fill: '#1c1917' });

  return { format: 'menagori', version: 1, name: 'text-on-path', mode: 'animated', width: 800, height: 450, fps: 30, duration: 4, background: '#f8fafc', nodes: [wave, ring, title, ride, round] };
}

if (process.argv[1]?.includes('makeTextShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/25-text-on-path.menagori.json`, serializeProject(textShowcase()));
  console.log(`${out}/25-text-on-path.menagori.json`);
}
