// Burst: the layers fly out from their middle, turning and fading (pieces of a shattered logo, a
// handful of stars). Assemble plays it the other way: they fly in and land where they are. Only
// keyframes: the same result every time, no physics. Used by the ready-made motion recipes
// (core/motionRecipes.ts). See docs/motion-scripts.md.

import { newId } from '../ids';
import { positionAt, valueAt } from '../interpolate';
import type { Keyframe, PropName, SceneNode, Vec } from '../types';
import type { MotionResult, MotionScript, MotionTarget } from './types';
import { EDGE_EPS } from './run';
import { num, seeded } from './scripts';

/** The layer's own value of a property at t (its keys, else its resting value). */
function restAt(node: SceneNode, prop: 'x' | 'y' | 'rotation' | 'opacity', t: number): number {
  if (prop === 'x' || prop === 'y') return positionAt(node, t)[prop];
  const keys = node.tracks[prop];
  const base = (node.base[prop] as number | undefined) ?? (prop === 'opacity' ? 1 : 0);
  return keys?.length ? (valueAt(keys, t, base) as number) : base;
}

/** A move on the artboard as a move in the layer's parent (its own x and y). */
function toParent(t: MotionTarget, d: Vec): Vec {
  const [a, b, c, e] = t.parent;
  const det = a * e - b * c;
  if (Math.abs(det) < 1e-12) return d;
  return { x: (e * d.x - c * d.y) / det, y: (-b * d.x + a * d.y) / det };
}

const key = (time: number, value: number, easing: Keyframe['easing'] = 'linear'): Keyframe => ({ id: newId('k'), time, value, easing });

export const burst: MotionScript = {
  id: 'burst',
  name: 'Burst',
  tip: 'The layers fly out from their middle, turning and fading, like pieces of something that broke. Assemble plays it the other way: they fly in and land where they are',
  settings: [
    { key: 'distance', label: 'Distance', kind: 'number', unit: 'len', min: 10, max: 2000, step: 10, default: 300, tip: 'How far the pieces fly: short is a crack, long sends them off the screen' },
    { key: 'spin', label: 'Spin', kind: 'number', unit: '°', min: 0, max: 720, step: 5, default: 120, tip: 'How much each piece turns on the way (some one way, some the other): 0 keeps them straight' },
    { key: 'fade', label: 'Fade', kind: 'toggle', default: true, tip: 'On: the pieces fade out as they go (fade in when they assemble). Off: they stay solid' },
    { key: 'ripple', label: 'Ripple', kind: 'number', unit: '', min: 0, max: 100, default: 30, tip: 'How much later the outer pieces go than the middle ones: 0 all at once, 100 a wave from the middle out' },
    { key: 'length', label: 'Length', kind: 'number', unit: '', min: 0.2, max: 10, step: 0.1, default: 1.2, tip: 'Seconds from the start to the last piece gone (the animation gets longer if it has to)' },
    { key: 'assemble', label: 'Assemble', kind: 'toggle', default: false, tip: 'Played the other way: the pieces fly in from all round and land where they are' },
    { key: 'seed', label: 'Variation', kind: 'number', unit: '', min: 1, max: 999, default: 1, tip: 'Another number gives each piece another direction, distance and turn' },
  ],
  run({ range: { start }, targets, values }) {
    const set: MotionResult['set'] = [];
    if (!targets.length) return { set, note: 'Choose the layers to burst' };
    const len = Math.max(0.2, num(values, 'length', 1.2));
    const distance = num(values, 'distance', 300), spin = num(values, 'spin', 120), ripple = Math.max(0, Math.min(100, num(values, 'ripple', 30))) / 100;
    const fade = values.fade !== false, assemble = values.assemble === true;
    const rnd = seeded(num(values, 'seed', 1));
    // The middle: the middle of the box round every layer's pivot.
    const xs = targets.map((t) => t.at.x), ys = targets.map((t) => t.at.y);
    const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    const far = Math.max(1e-6, ...targets.map((t) => Math.hypot(t.at.x - mid.x, t.at.y - mid.y)));
    const end = start + len;
    for (const t of targets) {
      const off = { x: t.at.x - mid.x, y: t.at.y - mid.y }, d = Math.hypot(off.x, off.y);
      // Outwards (a piece right in the middle goes any way), turned a little and pushed a varied way.
      const angle = (d > 1e-6 ? Math.atan2(off.y, off.x) : rnd() * Math.PI * 2) + (rnd() - 0.5) * 0.6;
      const reach = distance * (0.7 + 0.6 * rnd()) * (0.6 + 0.4 * (d / far));
      const move = toParent(t, { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach });
      const turn = spin * (0.5 + rnd()) * (rnd() < 0.5 ? -1 : 1);
      // Middle pieces first; the rest follow with the ripple (never less than a third of the length to fly).
      const delay = ripple * (d / far) * len * 0.6;
      const go = start + delay;
      const rest = { x: restAt(t.node, 'x', start), y: restAt(t.node, 'y', start), rotation: restAt(t.node, 'rotation', start), opacity: restAt(t.node, 'opacity', start) };
      const away = { x: rest.x + move.x, y: rest.y + move.y, rotation: rest.rotation + turn, opacity: fade ? 0 : rest.opacity };
      const props: ('x' | 'y' | 'rotation' | 'opacity')[] = ['x', 'y', 'rotation', ...(fade ? ['opacity' as const] : [])];
      for (const prop of props) {
        const own = t.tracks[prop as PropName] ?? [];
        let keys: Keyframe[];
        if (!assemble) {
          // Kept before the start; from there: still until it goes, then out, fast at first.
          keys = own.filter((k) => k.time < start - EDGE_EPS);
          keys.push(key(start, rest[prop]));
          if (go > start + EDGE_EPS) keys.push(key(go, rest[prop], prop === 'opacity' ? 'easeIn' : 'easeOut'));
          else keys[keys.length - 1].easing = prop === 'opacity' ? 'easeIn' : 'easeOut';
          keys.push(key(end, away[prop]));
        } else {
          // Away (and hidden) at the start, landing softly where it is; kept after the end.
          const land = end - delay;
          keys = [key(start, away[prop], 'easeOut'), key(land, rest[prop])];
          if (land < end - EDGE_EPS) keys.push(key(end, rest[prop]));
          keys.push(...own.filter((k) => k.time > end + EDGE_EPS));
        }
        set.push({ id: t.id, prop: prop as PropName, keys });
      }
    }
    return { set, duration: end, note: `${targets.length} layer${targets.length === 1 ? '' : 's'} ${assemble ? 'assemble' : 'burst'} over ${Math.round(len * 10) / 10} s.` };
  },
};
