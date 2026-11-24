import { ease } from './easing';
import { lerpColor } from './color';
import { isGradient, lerpGradient } from './gradient';
import type { BaseProps, Keyframe, PropName, PropValue, SceneNode } from './types';
import { ALL_PROPS, defaultBase } from './types';
import { morphAt } from './morph';
import { lerpPathData } from './pathData';
import { staticBox } from './size';
import { curvedPositionAt, curvedSegments, travelAngle } from './motion';

/** Value of one track at time t. Before the first key it holds the first value, after the last it holds the last. */
export function valueAt(keys: Keyframe[] | undefined, t: number, fallback: PropValue): PropValue {
  if (!keys || keys.length === 0) return fallback;
  if (typeof keys[0].value === 'object') return morphAt(keys, t);
  if (t <= keys[0].time) return keys[0].value;
  const last = keys[keys.length - 1];
  if (t >= last.time) return last.value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.time && t <= b.time) {
      const span = b.time - a.time;
      const p = span <= 0 ? 1 : ease(a.easing, (t - a.time) / span, a.bezier);
      if (typeof a.value === 'number' && typeof b.value === 'number') return a.value + (b.value - a.value) * p;
      if (isGradient(String(a.value)) || isGradient(String(b.value))) return lerpGradient(String(a.value), String(b.value), p);
      if (typeof a.value === 'string' && !a.value.startsWith('#') && /^\s*[mM]/.test(a.value)) return lerpPathData(a.value, String(b.value), p);
      return lerpColor(String(a.value), String(b.value), p);
    }
  }
  return last.value;
}

/** Every property of a node resolved at time t. */
export function resolveProps(node: SceneNode, t: number): BaseProps {
  // Older projects may miss newer properties: fill them with defaults.
  const out = { ...defaultBase(), ...node.base } as BaseProps;
  const box = staticBox(node);
  if (box) { out.width = node.base.width ?? box.w; out.height = node.base.height ?? box.h; }
  for (const prop of ALL_PROPS) {
    const keys = node.tracks[prop];
    if (prop === 'shape') {
      if (keys?.length) out.shape = morphAt(keys, t);
      continue;
    }
    if (keys && keys.length) {
      (out as unknown as Record<PropName, PropValue>)[prop] = valueAt(keys, t, (out as unknown as Record<PropName, PropValue>)[prop]);
    }
  }
  // Motion path: curved stretches of X/Y, and turning along the path.
  if (node.tracks.x?.length && node.tracks.y?.length) {
    const c = curvedPositionAt(node, t);
    if (c) { out.x = c.x; out.y = c.y; }
  }
  if (node.autoOrient && (node.tracks.x?.length || node.tracks.y?.length)) {
    out.rotation += travelAngle((u) => positionAt(node, u), t, motionEnd(node));
  }
  return out;
}

/** Position (X, Y) at time t, following the motion path. */
export function positionAt(node: SceneNode, t: number): { x: number; y: number } {
  const c = node.tracks.x?.length && node.tracks.y?.length ? curvedPositionAt(node, t) : null;
  if (c) return c;
  return { x: valueAt(node.tracks.x, t, node.base.x) as number, y: valueAt(node.tracks.y, t, node.base.y) as number };
}

/** Last moment X or Y changes (auto-orient looks no further). */
function motionEnd(node: SceneNode): number {
  const last = (k?: { time: number }[]) => (k?.length ? k[k.length - 1].time : 0);
  return Math.max(last(node.tracks.x), last(node.tracks.y), 0) + 1;
}

export { curvedSegments };

export function sortKeys(keys: Keyframe[]): Keyframe[] {
  return [...keys].sort((a, b) => a.time - b.time);
}

/** Time range covered by all keyframes of a node, or null if it has none. */
export function keySpan(node: SceneNode): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const keys of Object.values(node.tracks)) {
    for (const k of keys ?? []) {
      lo = Math.min(lo, k.time);
      hi = Math.max(hi, k.time);
    }
  }
  return lo === Infinity ? null : [lo, hi];
}

export function animatedProps(node: SceneNode): PropName[] {
  return ALL_PROPS.filter((p) => (node.tracks[p]?.length ?? 0) > 0);
}

/**
 * For exports that only know straight keyframe-to-keyframe motion (CSS): the same layer with
 * curved motion and auto-orient written out as one X / Y / rotation keyframe per frame.
 */
export function bakeMotion(node: SceneNode, fps: number, duration: number): SceneNode {
  const orient = !!node.autoOrient && !!(node.tracks.x?.length || node.tracks.y?.length);
  if (!orient && !curvedSegments(node).length) return node;
  const copy: SceneNode = { ...node, tracks: { ...node.tracks }, autoOrient: false };
  const frames = Math.max(1, Math.round(duration * fps));
  const xs: Keyframe[] = [], ys: Keyframe[] = [], rs: Keyframe[] = [];
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  for (let f = 0; f <= frames; f++) {
    const t = Math.min(duration, f / fps);
    const p = resolveProps(node, t);
    xs.push({ id: `bx${f}`, time: r4(t), value: r4(p.x), easing: 'linear' });
    ys.push({ id: `by${f}`, time: r4(t), value: r4(p.y), easing: 'linear' });
    if (orient) {
      // Keep turning the short way round: no full spin when the angle wraps past ±180°.
      let r = p.rotation;
      const prev = rs.length ? (rs[rs.length - 1].value as number) : r;
      while (r - prev > 180) r -= 360;
      while (r - prev < -180) r += 360;
      rs.push({ id: `br${f}`, time: r4(t), value: r4(r), easing: 'linear' });
    }
  }
  copy.tracks.x = xs;
  copy.tracks.y = ys;
  if (orient) copy.tracks.rotation = rs;
  return copy;
}

/** Properties as the user set them: rotation without the auto-orient turn (for editing fields). */
export function ownProps(node: SceneNode, t: number): BaseProps {
  return node.autoOrient ? resolveProps({ ...node, autoOrient: false }, t) : resolveProps(node, t);
}
