// Builds example 35-constraints: a walk where only the hips move forward and the legs swing, while
// pins keep each foot on the ground through its step (no foot slides). The figure carries a ball
// in its hand (Hold), winds up and throws it (Then throw: physics takes it from the release), and
// its head turns to watch it (Look at); its ponytail is springy (it bounces with each step and
// swings when the head turns). Everything is generators: the keys are made from them.
// Run: npm run showcases:constraints

import { mkdirSync, writeFileSync } from 'node:fs';
import '../core/constraints';
import '../core/springs';
import '../core/physics/generator';
import { runGenerators } from '../core/generators';
import { valueAt } from '../core/interpolate';
import { addBodies, save, settingsOf, worldOf } from '../core/physics/edit';
import { serializeProject } from '../core/projectFile';
import { pathNode } from '../core/shapes';
import type { Generator, Keyframe, PathPoint, Project, SceneNode, Vec } from '../core/types';
import { defaultBase } from '../core/types';

const P = (x: number, y: number): PathPoint => ({ x, y });
const SKIN = '#334155', FRONT = '#475569', BACK = '#94a3b8';

function ellipse(id: string, cx: number, cy: number, rx: number, ry: number, fill: string): SceneNode {
  return { id, name: id, type: 'ellipse', base: defaultBase({ fill, stroke: 'none' }), anchor: { x: cx, y: cy }, geom: { cx, cy, rx, ry }, tracks: {} };
}
function line(id: string, a: Vec, b: Vec, color: string, width: number): SceneNode {
  const n = pathNode(id, [P(a.x, a.y), P(b.x, b.y)], false, { fill: 'none', stroke: color, strokeWidth: width });
  n.id = id;
  n.strokeStyle = { cap: 'round' };
  return n;
}
/** A bone: a group turning round `pivot` (drawn in the figure's coordinates). */
function bone(id: string, pivot: Vec, children: SceneNode[]): SceneNode {
  return { id, name: id, type: 'group', base: defaultBase({}), anchor: pivot, geom: {}, tracks: {}, children };
}
const key = (id: string, time: number, value: number, easing: Keyframe['easing'] = 'easeInOut'): Keyframe => ({ id, time, value, easing });

const CYCLE = 1; // s: one step with each foot
const SPEED = 120; // px/s: how fast the hips move
const DURATION = 5;

/** A leg: thigh and shin (with the foot). Its walk: the thigh swings back to front, the knee lifts on the way. */
function leg(side: 'back' | 'front', phase: number): SceneNode {
  const c = side === 'front' ? FRONT : BACK;
  const shin = bone(`${side} shin`, { x: 0, y: 50 }, [line(`${side} lower leg`, { x: 0, y: 50 }, { x: 0, y: 98 }, c, 10), ellipse(`${side} foot`, 7, 101, 10, 4.5, c)]);
  const thigh = bone(`${side} leg`, { x: 0, y: 0 }, [line(`${side} upper leg`, { x: 0, y: 0 }, { x: 0, y: 50 }, c, 11), shin]);
  // Only the swings are keyed: while the foot is down, the pin turns the leg (these keys are its input there).
  const th: Keyframe[] = [], sh: Keyframe[] = [];
  for (let s = phase - CYCLE; s < DURATION + CYCLE; s += CYCLE) {
    const lift = s + CYCLE / 2; // the foot leaves the ground: the swing
    for (const [t, a, b] of [[s, -25, 15], [lift, 25, 20], [lift + 0.12, 14, 55], [lift + 0.28, -12, 50], [lift + 0.42, -28, 20], [s + CYCLE, -25, 15]] as [number, number, number][]) {
      if (t < -1e-9 || t > DURATION + 1e-9) continue;
      if (!th.some((k) => Math.abs(k.time - t) < 1e-6)) { th.push(key(`${side}-th-${th.length}`, t, a)); sh.push(key(`${side}-sh-${sh.length}`, t, b)); }
    }
  }
  thigh.tracks.rotation = th.sort((a, b) => a.time - b.time);
  shin.tracks.rotation = sh.sort((a, b) => a.time - b.time);
  thigh.base.rotation = -25; shin.base.rotation = 15;
  return thigh;
}

export function constraintsShowcase(): Project {
  const W = 900, H = 450, FLOOR = 400, HIP_Y = 300, X0 = 90;
  const ground = pathNode('ground', [P(0, FLOOR), P(W, FLOOR), P(W, H), P(0, H)], true, { fill: '#bbf7d0', stroke: 'none' });
  ground.id = 'ground';

  const backLeg = leg('back', CYCLE / 2), frontLeg = leg('front', 0);
  const torso = line('torso', { x: 0, y: 0 }, { x: 0, y: -72 }, SKIN, 13);
  // A ponytail of three bones at the back of the head: springy, so it bounces with each step and
  // swings when the head turns (Phase 5: springy parts).
  const HAIR = '#92400e';
  const tip = bone('ponytail 3', { x: -33, y: -68 }, [line('ponytail end', { x: -33, y: -68 }, { x: -36, y: -54 }, HAIR, 6), ellipse('ponytail tip', -36, -52, 4, 5, HAIR)]);
  const mid = bone('ponytail 2', { x: -25, y: -84 }, [line('ponytail middle', { x: -25, y: -84 }, { x: -33, y: -68 }, HAIR, 8), tip]);
  const ponytail = bone('ponytail 1', { x: -13, y: -100 }, [line('ponytail top', { x: -13, y: -100 }, { x: -25, y: -84 }, HAIR, 9), mid]);
  const head = bone('head', { x: 0, y: -76 }, [
    ponytail,
    ellipse('face', 0, -94, 17, 17, '#fcd34d'),
    ellipse('eye', 9, -97, 2.5, 2.5, '#1f2937'),
    line('nose', { x: 16, y: -93 }, { x: 20, y: -90 }, '#b45309', 3),
  ]);
  const arm = bone('arm', { x: 0, y: -64 }, [line('upper arm', { x: 0, y: -64 }, { x: 0, y: -14 }, FRONT, 9), ellipse('hand', 0, -10, 6, 6, '#fcd34d')]);
  // Carries the ball low and forward, winds up behind, throws forward and up.
  arm.tracks.rotation = [key('a0', 0, -20), key('a1', 2.1, -25), key('a2', 2.5, 80), key('a3', 3.2, -130, 'easeOut'), key('a4', 3.7, -70), key('a5', 4.2, -20)];
  // Let go when the hand swings forward and up (the arm at −45°: the hand ahead of the shoulder, rising).
  let release = 2.6;
  for (let t = 2.5; t < 3.2; t += 1 / 240) if ((valueAt(arm.tracks.rotation, t, 0) as number) <= -45) { release = Math.round(t * 1000) / 1000; break; }
  const figure: SceneNode = { id: 'figure', name: 'figure', type: 'group', base: defaultBase({ x: X0, y: HIP_Y }), anchor: { x: 0, y: 0 }, geom: {}, tracks: {}, children: [backLeg, torso, head, frontLeg, arm] };
  figure.tracks.x = [key('fx0', 0, X0, 'linear'), key('fx1', DURATION, X0 + SPEED * DURATION, 'linear')];
  // A little bob: lowest as a foot lands (every half step), highest in between.
  figure.tracks.y = [];
  for (let t = 0, i = 0; t <= DURATION + 1e-9; t += CYCLE / 4, i++) figure.tracks.y.push(key(`fy${i}`, t, HIP_Y + (i % 2 === 0 ? 3 : 0)));

  // The ball, in the hand at the start (the hand at −20° round the shoulder).
  const r = (-20 * Math.PI) / 180, hx = X0 - 54 * Math.sin(r), hy = HIP_Y - 64 + 54 * Math.cos(r);
  const ball = ellipse('ball', hx + 6, hy - 4, 9, 9, '#ef4444');

  const p: Project = {
    format: 'menagori', version: 1, name: 'constraints', mode: 'animated', width: W, height: H, fps: 30, duration: DURATION, background: '#e0f2fe',
    nodes: [ground, figure, ball],
    guides: [{ id: 'floor', axis: 'y', pos: FLOOR, solid: true }, { id: 'wall', axis: 'x', pos: W - 4, solid: true }],
  };

  const gens: Generator[] = [];
  // Pins: each foot stays on the ground for its half of every step.
  for (const [side, phase] of [['front', 0], ['back', CYCLE / 2]] as const) {
    for (let s = phase; s < DURATION - 0.05; s += CYCLE) {
      gens.push({ id: `pin-${side}-${gens.length}`, kind: 'pin', label: 'Stays on the spot', from: s, to: Math.min(DURATION, s + CYCLE / 2), settings: { bone: `${side} shin`, blend: 4 } });
    }
  }
  gens.push({ id: 'hold-ball', kind: 'hold', label: 'Moves with hand', from: 0, to: release, settings: { layer: ball.id, target: 'hand', throw: true } });
  // From the release (the ball ahead of it then), within what a neck allows.
  gens.push({ id: 'look-ball', kind: 'lookAt', label: 'Keeps facing ball', from: release, to: DURATION, settings: { layer: 'head', target: ball.id, offset: 0, strength: 0.8, blend: 6 } });
  head.joint = { min: -50, max: 35 };
  for (const b of ['ponytail 1', 'ponytail 2', 'ponytail 3']) gens.push({ id: `spring-${b.replace(' ', '-')}`, kind: 'spring', label: 'Springy', from: 0, to: DURATION, settings: { bone: b, stiffness: 0.35, wobble: 0.45, droop: 0.6, seamless: false } });
  p.generators = gens;
  // Then throw: physics takes the ball at the release.
  addBodies(p, [ball.id], release, false);
  const world = worldOf(p), s = settingsOf(world);
  s.bodies = s.bodies.map((b) => ({ ...b, at: release, fromMotion: true, bounciness: 0.55, squash: 0.35 }));
  save(world, s);
  runGenerators(p);
  return p;
}

if (process.argv[1]?.includes('makeConstraintsShowcase')) {
  const out = process.argv[2] ?? 'examples';
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/35-constraints.menagori.json`, serializeProject(constraintsShowcase()));
  console.log(`${out}/35-constraints.menagori.json`);
}
