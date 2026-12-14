// Builds example 34-motion-scripts: the Motion tool's scripts (⇧Q), each on the same plain move
// so the difference shows. Row by row: as made (a plain ease in and out), Overshoot, On twos,
// Smooth motion (a shaky hand-made move made smooth), and Stagger (dots popping up one after
// another from the middle out). Made by running the scripts themselves (core/motionScripts).
// Run: npm run showcases:motion-scripts

import { mkdirSync, writeFileSync } from 'node:fs';
import { newId } from '../core/ids';
import { motionScript, motionValues } from '../core/motionScripts/index';
import { runMotionScript } from '../core/motionScripts/run';
import { serializeProject } from '../core/projectFile';
import { TEXT_FONTS, textCenter } from '../core/shapes';
import type { Keyframe, Project, SceneNode } from '../core/types';
import { defaultBase } from '../core/types';

const W = 800, H = 450;

function text(name: string, s: string, x: number, y: number): SceneNode {
  const geom: SceneNode['geom'] = { text: s, x, y, fontSize: 15, fontWeight: 600, fontFamily: TEXT_FONTS[0].css, textAnchor: 'start', letterSpacing: 0 };
  return { id: newId(), name, type: 'text', base: defaultBase({ fill: '#57534e' }), anchor: textCenter(geom), geom, tracks: {} };
}

function ball(id: string, cx: number, cy: number, r: number, fill: string): SceneNode {
  return { id, name: id, type: 'ellipse', base: defaultBase({ fill, stroke: 'none' }), anchor: { x: cx, y: cy }, geom: { cx, cy, rx: r, ry: r }, tracks: {} };
}

const key = (time: number, value: number, easing: Keyframe['easing'] = 'easeInOut'): Keyframe => ({ id: newId('k'), time, value, easing });

/** A slide from x 190 to 640 between 0.4 s and 1.6 s, resting until the end. */
const slide = (): Keyframe[] => [key(0.4, 0), key(1.6, 450, 'linear'), key(3.4, 450, 'linear')];

/** Runs a motion script on the layers `ids` over [start, end]. */
function apply(p: Project, script: string, ids: string[], start: number, end: number, values: Record<string, number | boolean | string> = {}): Project {
  const sc = motionScript(script)!;
  return runMotionScript(p, sc, ids, { start, end }, motionValues(sc, values)).project;
}

export function motionScriptsShowcase(): Project {
  const rows = ['As made', 'Overshoot', 'On twos', 'Smooth motion'];
  const colours = ['#a8a29e', '#f97316', '#8b5cf6', '#0ea5e9'];
  const nodes: SceneNode[] = [];
  rows.forEach((label, i) => {
    const y = 60 + i * 72;
    nodes.push(text(`Label ${label}`, label, 24, y + 5));
    const b = ball(`ball-${i}`, 190, y, 16, colours[i]);
    b.tracks.x = slide();
    if (label === 'Smooth motion') {
      // A shaky hand-made move: a key every 2 frames with a wobble.
      const keys: Keyframe[] = [];
      for (let f = 0; f <= 36; f++) {
        const u = f / 36, s = u * u * (3 - 2 * u);
        keys.push(key(0.4 + f / 30, 450 * s + (f > 0 && f < 36 ? (f % 2 ? 7 : -7) : 0), 'linear'));
        b.tracks.y = [...(b.tracks.y ?? []), key(0.4 + f / 30, f > 0 && f < 36 ? (f % 3 === 0 ? 5 : -4) : 0, 'linear')];
      }
      b.tracks.x = [...keys, key(3.4, 450, 'linear')];
      b.tracks.y!.push(key(3.4, 0, 'linear'));
    }
    nodes.push(b);
  });
  nodes.push(text('Label Stagger', 'Stagger', 24, 360 + 5));
  const dots: SceneNode[] = [];
  for (let i = 0; i < 9; i++) {
    const d = ball(`dot-${i}`, 190 + i * 56, 360, 14, '#22c55e');
    d.tracks.scale = [key(0.4, 0, 'backOut'), key(0.9, 1, 'linear'), key(3.4, 1, 'linear')];
    dots.push(d);
  }
  nodes.push(...dots);

  let p: Project = { format: 'menagori', version: 1, name: 'motion scripts', mode: 'animated', width: W, height: H, fps: 30, duration: 3.4, background: '#fafaf9', nodes };
  p = apply(p, 'overshoot', ['ball-1'], 0, 3.4, { amount: 14, bounces: 2, settle: 0.5 });
  p = apply(p, 'on-twos', ['ball-2'], 0.4, 1.6, { every: '3' });
  p = apply(p, 'smooth', ['ball-3'], 0.4, 1.6, { smoothing: 70 });
  p = apply(p, 'stagger', dots.map((d) => d.id), 0, 3.4, { gap: 0.08, order: 'out' });
  return p;
}

if (process.argv[1]?.includes('makeMotionScriptsShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/34-motion-scripts.menagori.json`, serializeProject(motionScriptsShowcase()));
  console.log(`${out}/34-motion-scripts.menagori.json`);
}
