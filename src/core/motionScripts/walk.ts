// Walk cycle: a side-on walk for a figure made with Make rig (docs/motion-scripts.md → The scripts).
//
// It works on the selected rigs (the figure's outermost group). Its limbs are the chains of bones
// hanging down from a hub (a bone with several bones in it): the two whose tops are lowest are the
// legs, the next two the arms (a head or a tail points up or sideways and is left alone). Each leg
// swings from the hip, its knee bends while it swings forward; each arm swings against the leg on
// its side, its elbow bending a little as it comes forward; the figure bobs down as its feet
// land, twice a step; with *Moves along* it also walks forward a stride a step.
//
// Everything is added to the motion already there (keys on frames, then only the keys needed),
// over a whole number of cycles in the range. When the range is the whole animation it loops
// seamlessly; otherwise it eases in and out over a quarter of a cycle at each edge, so the
// motion before and after stays as it was without a jump.

import { lookupNode } from '../tree';
import { bonesOf, rigPose } from '../rig';
import { splitNodeAt } from '../retime';
import { valueAt } from '../interpolate';
import { fewerInside } from './validate';
import { EDGE_EPS } from './run';
import { frames, num, str } from './scripts';
import type { Keyframe, Project, PropName, SceneNode, Vec } from '../types';
import type { MotionResult, MotionScript, MotionTarget } from './types';

export interface Limbs { legs: string[][]; arms: string[][] }

/** A rig on its own as a project (for its bones' places), at the range's start. */
const alone = (node: SceneNode, fps: number, duration: number): Project => ({ format: 'menagori', version: 1, name: '', width: 1, height: 1, fps, duration, background: '#fff', nodes: [node] } as Project);

/**
 * The legs and arms of a rig (each a chain of bone ids, top first), ordered from the back of the
 * figure to the front by where their tops are. Chains are the bones hanging from a hub down to
 * the end of the line (a bone with one bone in it continues the chain).
 */
export function findLimbs(root: SceneNode, t: number, fps = 30, duration = 1): Limbs {
  const bones = bonesOf([root]);
  if (!bones.size) return { legs: [], arms: [] };
  const pose = rigPose(alone(root, fps, duration), bones, t);
  const hub = (id: string) => (bones.get(id)?.children.length ?? 0) >= 2;
  const chains: { ids: string[]; top: Vec; down: number }[] = [];
  for (const b of bones.values()) {
    if (!b.parent || !hub(b.parent)) continue;
    const ids = [b.id];
    for (let c = bones.get(b.id)!; c.children.length === 1; c = bones.get(c.children[0])!) ids.push(c.children[0]);
    const top = pose.get(b.id)?.pivot, end = pose.get(ids[ids.length - 1]);
    const tip = end?.tip ?? end?.pivot;
    if (!top || !tip) continue;
    const len = Math.hypot(tip.x - top.x, tip.y - top.y);
    if (len < 1e-6) continue;
    chains.push({ ids, top, down: (tip.y - top.y) / len });
  }
  // Hanging down (within about 50° of straight down), lowest tops first.
  const hanging = chains.filter((c) => c.down > 0.64).sort((a, b) => b.top.y - a.top.y);
  const byX = (list: typeof hanging) => [...list].sort((a, b) => a.top.x - b.top.x).map((c) => c.ids);
  return { legs: byX(hanging.slice(0, 2)), arms: byX(hanging.slice(2, 4)) };
}

/** Rotation keys for a bone with `offset(t)` added inside the range (its own motion kept outside). */
function addTo(node: SceneNode, prop: PropName, start: number, end: number, times: number[], offset: (t: number) => number, fps: number): Keyframe[] {
  const n: SceneNode = { ...structuredClone({ ...node, children: undefined }) };
  splitNodeAt(n, start);
  splitNodeAt(n, end);
  const own = n.tracks[prop] ?? [];
  const base = (n.base as unknown as Record<string, number>)[prop] ?? 0;
  const at = (t: number) => (own.length ? (valueAt(own, t, base) as number) : base);
  const inside: Keyframe[] = times.map((t, i) => ({ id: `walk-${prop}-${i}`, time: Number(t.toFixed(6)), value: at(t) + offset(t), easing: 'linear' }));
  const keys = [...own.filter((k) => k.time < start - EDGE_EPS), ...inside, ...own.filter((k) => k.time > end + EDGE_EPS)].map((k) => ({ ...k }));
  return fewerInside(keys, prop, fps, { start, end });
}

export const walkCycle: MotionScript = {
  id: 'walk-cycle',
  name: 'Walk cycle',
  tip: 'A figure made with Make rig walks: legs swing and bend, arms swing against them, the body bobs',
  settings: [
    { key: 'speed', label: 'Steps', kind: 'number', unit: '', min: 0.5, max: 6, step: 0.5, default: 2, tip: 'Steps a second: 1 strolls, 2 walks, 4 hurries' },
    { key: 'swing', label: 'Stride', kind: 'number', unit: '°', min: 5, max: 45, default: 25, tip: 'How far each leg swings from the hip: small shuffles, large strides' },
    { key: 'arms', label: 'Arm swing', kind: 'number', unit: '°', min: 0, max: 45, default: 20, tip: 'How far the arms swing: 0 keeps them still' },
    { key: 'bounce', label: 'Bounce', kind: 'number', unit: 'px', min: 0, max: 30, default: 4, tip: 'How far the body dips as each foot lands: 0 glides' },
    { key: 'faces', label: 'Walks to the', kind: 'choice', default: 'right', tip: 'Which way the figure faces', options: [{ value: 'right', label: 'Right' }, { value: 'left', label: 'Left' }] },
    { key: 'along', label: 'Moves along', kind: 'toggle', default: false, tip: 'On: it walks forward a stride a step. Off: it walks on the spot (for a scrolling background or a loop)' },
  ],
  run({ range: { start, end }, fps, duration, targets, values }) {
    const steps = num(values, 'speed', 2), A = num(values, 'swing', 25), Aa = num(values, 'arms', 20), B = num(values, 'bounce', 4);
    const dir = str(values, 'faces', 'right') === 'left' ? -1 : 1;
    const along = values.along === true;
    const span = end - start;
    const set: MotionResult['set'] = [];
    if (span < 2 / fps) return { set, note: 'Mark a longer stretch of time.' };
    // A whole number of cycles (two steps each) in the range.
    const cycles = Math.max(1, Math.round((span * steps) / 2));
    const cycle = span / cycles;
    const whole = start <= EDGE_EPS && end >= duration - EDGE_EPS;
    const ramp = cycle / 4;
    const env = (t: number) => {
      if (whole) return 1;
      const u = Math.min(1, (t - start) / ramp, (end - t) / ramp);
      return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
    };
    const times = frames(start, end, fps);
    const phase = (t: number) => (2 * Math.PI * (t - start)) / cycle;
    const rad = Math.PI / 180;
    let walked = 0;
    const rigs: MotionTarget[] = targets.filter((t) => t.node.type === 'group' && bonesOf([t.node]).size > 1);
    for (const r of rigs) {
      const limbs = findLimbs(r.node, start, fps, duration);
      if (limbs.legs.length < 2) continue;
      walked++;
      const node = (id: string) => (id === r.id ? r.node : lookupNode(r.node.children ?? [], id)!);
      const rot = (id: string, offset: (t: number) => number) => set.push({ id, prop: 'rotation', keys: addTo(node(id), 'rotation', start, end, times, (t) => env(t) * offset(t), fps) });
      // Legs: the first in its stride at the start, the other half a cycle later. Facing right, a
      // leg swings forward with a negative turn, and its knee bends back with a positive one.
      let legLen = 0;
      limbs.legs.forEach((chain, i) => {
        const off = i * Math.PI;
        rot(chain[0], (t) => -dir * A * Math.sin(phase(t) + off));
        if (chain[1]) rot(chain[1], (t) => dir * 1.6 * A * Math.max(0, Math.cos(phase(t) + off)));
        if (chain[2]) rot(chain[2], (t) => -dir * 0.4 * A * Math.max(0, Math.cos(phase(t) + off)));
        const pose = rigPose(alone(r.node, fps, duration), bonesOf([r.node]), start);
        const top = pose.get(chain[0])?.pivot, last = pose.get(chain[chain.length - 1]);
        const tip = last?.tip ?? last?.pivot;
        if (top && tip) legLen = Math.max(legLen, Math.hypot(tip.x - top.x, tip.y - top.y));
      });
      // Arms swing against the leg on their side; elbows bend as they come forward.
      limbs.arms.forEach((chain, i) => {
        const off = (i + 1) * Math.PI;
        rot(chain[0], (t) => -dir * Aa * Math.sin(phase(t) + off));
        if (chain[1]) rot(chain[1], (t) => -dir * 0.8 * Aa * Math.max(0, Math.sin(phase(t) + off)));
      });
      // The body: down as each foot lands (twice a cycle), forward a stride a step (in the rig's
      // parent's space: forward on the artboard is along its x axis). Keys after the range move
      // along with it, so it doesn't jump back.
      const stride = 2 * legLen * Math.sin(A * rad);
      const [a, b, c, d] = r.parent, det = a * d - b * c || 1;
      const per = along ? dir * stride * steps : 0; // px a second on the artboard
      const lx = (d * per) / det, ly = (-b * per) / det;
      const body = (prop: PropName, extra: (t: number) => number, later: number) => {
        const own = r.tracks[prop] ?? [], base = (r.node.base as unknown as Record<string, number>)[prop] ?? 0;
        const at = (t: number) => (own.length ? (valueAt(own, t, base) as number) : base);
        const inside: Keyframe[] = times.map((t, i) => ({ id: `walk-${prop}-${i}`, time: Number(t.toFixed(6)), value: at(t) + extra(t), easing: 'linear' }));
        const keys = [...own.filter((k) => k.time < start - EDGE_EPS), ...inside, ...own.filter((k) => k.time > end + EDGE_EPS).map((k) => ({ ...k, value: (k.value as number) + later }))];
        set.push({ id: r.id, prop, keys: fewerInside(keys.map((k) => ({ ...k })), prop, fps, { start, end }) });
      };
      if (B > 0 || Math.abs(ly) > 1e-9) body('y', (t) => env(t) * B * Math.pow(Math.sin(phase(t)), 2) + ly * (t - start), ly * span);
      if (Math.abs(lx) > 1e-9) body('x', (t) => lx * (t - start), lx * span);
    }
    if (!walked) return { set: [], note: 'Select a whole figure made with Make rig (its outermost group): it needs two legs hanging from its hips.' };
    return { set, note: `Walk cycle: ${cycles} cycle${cycles === 1 ? '' : 's'} of two steps${along ? ', moving along' : ' on the spot'}.` };
  },
};

