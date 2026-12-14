// Builds example 36-noodle-arms: smooth bends. A blob bounces on the spot (a 2 s loop) with two
// arms, each drawn as one rounded shape with four bones along it (Add bones). The left arm waves:
// its bones turn a little after one another, so the wave runs along it. The right arm only hangs:
// its bones are springy (Seamless, some Droop), so it flops with each bounce. No arm is cut into
// pieces, and the bends stay round.
// Run: npm run showcases:skin

import { mkdirSync, writeFileSync } from 'node:fs';
import '../core/springs';
import '../core/skin';
import { fromInputView, toInputView } from '../core/generators';
import { addBones } from '../core/skin';
import { DEFAULT_SPRING } from '../core/springs';
import { serializeProject } from '../core/projectFile';
import { pathNode } from '../core/shapes';
import { findNode } from '../core/tree';
import type { Keyframe, PathPoint, Project, SceneNode, Vec } from '../core/types';
import { defaultBase } from '../core/types';

const LOOP = 2;
const BODY = '#8b5cf6', ARM = '#a78bfa';

function ellipse(id: string, cx: number, cy: number, rx: number, ry: number, fill: string): SceneNode {
  return { id, name: id, type: 'ellipse', base: defaultBase({ fill, stroke: 'none' }), anchor: { x: cx, y: cy }, geom: { cx, cy, rx, ry }, tracks: {} };
}

/** A rounded arm from `a` to `b`, `w` wide: a capsule outline with points along its sides (so it can bend). */
function capsule(id: string, a: Vec, b: Vec, w: number): SceneNode {
  const len = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const at = (s: number, v: number): PathPoint => ({ x: Math.round((a.x + ux * s - uy * v) * 100) / 100, y: Math.round((a.y + uy * s + ux * v) * 100) / 100 });
  const r = w / 2;
  // Round ends: half circles of points (so the sides can be split without flattening them).
  const end = (s: number, from: number): PathPoint[] => Array.from({ length: 7 }, (_, i) => { const a = from + (Math.PI * (i + 1)) / 8; return at(s + r * Math.cos(a), r * Math.sin(a)); });
  const side = (s0: number, s1: number, v: number): PathPoint[] => { const k = Math.ceil(Math.abs(s1 - s0) / 9); return Array.from({ length: k + 1 }, (_, i) => at(s0 + ((s1 - s0) * i) / k, v)); };
  const pts: PathPoint[] = [...side(0, len, -r), ...end(len, -Math.PI / 2), ...side(len, 0, r), ...end(0, Math.PI / 2)];
  const n = pathNode(id, pts, true, { fill: ARM, stroke: 'none' });
  n.id = id;
  n.anchor = { x: a.x, y: a.y };
  return n;
}

const key = (id: string, time: number, value: number, easing: Keyframe['easing']): Keyframe => ({ id, time: Math.round(time * 1e4) / 1e4, value: Math.round(value * 100) / 100, easing });

export function skinShowcase(): Project {
  const W = 640, H = 400, CX = 320, CY = 250;
  const floor = pathNode('floor', [{ x: 0, y: 330 }, { x: W, y: 330 }, { x: W, y: H }, { x: 0, y: H }], true, { fill: '#e9d5ff', stroke: 'none' });
  floor.id = 'floor';
  const shadow = ellipse('shadow', CX, 332, 70, 8, '#c4b5fd');
  // The blob, its face and its arms, in one group that bounces.
  const left = capsule('left arm', { x: CX - 62, y: CY - 10 }, { x: CX - 200, y: CY - 90 }, 26);
  const right = capsule('right arm', { x: CX + 62, y: CY - 10 }, { x: CX + 140, y: CY + 110 }, 26);
  const blob: SceneNode = {
    id: 'blob', name: 'blob', type: 'group', base: defaultBase({}), anchor: { x: CX, y: 320 }, geom: {}, tracks: {},
    children: [left, right, ellipse('body', CX, CY, 75, 70, BODY), ellipse('eye left', CX - 22, CY - 18, 9, 12, '#fff'), ellipse('eye right', CX + 22, CY - 18, 9, 12, '#fff'), ellipse('pupil left', CX - 20, CY - 15, 4, 6, '#1e1b4b'), ellipse('pupil right', CX + 24, CY - 15, 4, 6, '#1e1b4b')],
  };
  // Bounce: up and down twice per loop, squashing a little at the bottom.
  blob.tracks.y = [key('by0', 0, 0, 'easeOut'), key('by1', 0.5, -45, 'easeIn'), key('by2', 1, 0, 'easeOut'), key('by3', 1.5, -45, 'easeIn'), key('by4', 2, 0, 'linear')];
  blob.tracks.stretch = [key('bs0', 0, -0.12, 'easeOut'), key('bs1', 0.15, 0, 'linear'), key('bs2', 0.85, 0, 'easeIn'), key('bs3', 1, -0.12, 'easeOut'), key('bs4', 1.15, 0, 'linear'), key('bs5', 1.85, 0, 'easeIn'), key('bs6', 2, -0.12, 'linear')];
  blob.tracks.stretchAngle = [key('ba0', 0, 90, 'linear')];

  let p: Project = {
    format: 'menagori', version: 1, name: 'noodle arms', mode: 'animated', width: W, height: H, fps: 30, duration: LOOP, background: '#faf5ff',
    nodes: [floor, shadow, blob],
  };
  const edit = (fn: (d: Project) => void) => { const d = structuredClone(p); toInputView(d); fn(d); fromInputView(d); p = d; };
  let waving: string[] = [], hanging: string[] = [];
  edit((d) => {
    // Soft bends (Softness 100 %): each bend spreads along the bones beside it, so the arms curve.
    const a = addBones(d, left.id, 4, 0, 1), b = addBones(d, right.id, 4, 0, 1);
    if ('error' in a || 'error' in b) throw new Error('add bones');
    waving = a.bones; hanging = b.bones;
  });
  edit((d) => {
    // The wave runs out along the arm: each bone turns like the one before, a little later.
    waving.forEach((id, k) => {
      const amp = k === 0 ? 18 : 24, lag = 0.14 * k, steps = 24;
      const keys: Keyframe[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = (LOOP * i) / steps;
        keys.push(key(`w${k}-${i}`, t, amp * Math.sin((2 * Math.PI * (t - lag)) / 1), 'linear'));
      }
      findNode(d.nodes, id)!.tracks.rotation = keys;
    });
    // The hanging arm: springy, seamless (the animation loops).
    for (const id of hanging) (d.generators ??= []).push({ id: `spring-${id}`, kind: 'spring', label: 'Springy', from: 0, to: LOOP, settings: { ...DEFAULT_SPRING, bone: id, stiffness: 0.3, wobble: 0.5, droop: 0.4, seamless: true } });
  });
  return p;
}

if (process.argv[1]?.includes('makeSkinShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/36-noodle-arms.menagori.json`, serializeProject(skinShowcase()));
  console.log(`${out}/36-noodle-arms.menagori.json`);
}
