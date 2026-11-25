import { newId } from './ids';
import { resolveProps, sortKeys } from './interpolate';
import { setStaticSize } from './size';
import type { EasingName, Keyframe, PropName, PropValue, SceneNode, ShapeValue } from './types';

/** Two keyframe times closer than this count as the same moment. */
export const TIME_EPS = 1e-4;

export function snapTime(t: number, fps: number, duration: number): number {
  const snapped = Math.round(t * fps) / fps;
  return Math.min(duration, Math.max(0, Number(snapped.toFixed(6))));
}

export function keyAt(keys: Keyframe[] | undefined, t: number): Keyframe | undefined {
  return keys?.find((k) => Math.abs(k.time - t) < TIME_EPS);
}

/** Adds or replaces the keyframe of `prop` at time t. Mutates the node. */
export function upsertKey(node: SceneNode, prop: PropName, t: number, value: PropValue, easing?: EasingName): Keyframe {
  const keys = node.tracks[prop] ?? [];
  const existing = keyAt(keys, t);
  if (existing) {
    existing.value = value;
    if (easing) existing.easing = easing;
    return existing;
  }
  const k: Keyframe = { id: newId('k'), time: t, value, easing: easing ?? 'easeInOut' };
  node.tracks[prop] = sortKeys([...keys, k]);
  return k;
}

export function removeKey(node: SceneNode, prop: PropName, keyId: string): void {
  const keys = node.tracks[prop];
  if (!keys) return;
  const next = keys.filter((k) => k.id !== keyId);
  if (next.length) node.tracks[prop] = next;
  else delete node.tracks[prop];
}

/**
 * Sets a property the way an animator expects:
 * if the property is already animated, it keys the value at time t (auto-key);
 * otherwise it changes the static base value.
 */
export function setPropValue(node: SceneNode, prop: PropName, t: number, value: PropValue): void {
  if (node.tracks[prop]?.length) upsertKey(node, prop, t, value);
  else setBaseValue(node, prop, value);
}

/** The layer's static value of a property (the outline itself for 'shape'). */
export function setBaseValue(node: SceneNode, prop: PropName, value: PropValue): void {
  if (prop === 'shape') {
    const v = value as ShapeValue;
    node.geom.points = structuredClone(v.points);
    node.geom.closed = v.closed;
    delete node.geom.d;
    return;
  }
  if (prop === 'width' || prop === 'height') {
    const v = Math.max(0, Number(value));
    setStaticSize(node, prop === 'width' ? v : undefined, prop === 'height' ? v : undefined);
    return;
  }
  (node.base as unknown as Record<PropName, PropValue>)[prop] = value;
}

/** Current static outline of a layer, for keying it. */
export function currentShape(node: SceneNode): ShapeValue | null {
  return node.geom.points ? { points: structuredClone(node.geom.points), closed: !!node.geom.closed } : null;
}

/** Keyframe toggle: removes the key at t if there is one, else keys the current value. */
export function toggleKeyAt(node: SceneNode, prop: PropName, t: number): void {
  const existing = keyAt(node.tracks[prop], t);
  if (existing) {
    removeKey(node, prop, existing.id);
    // Keep the property where it was so removing the last key does not make it jump.
    if (!node.tracks[prop]) setBaseValue(node, prop, existing.value);
    return;
  }
  if (prop === 'shape') {
    const cur = resolveProps(node, t).shape ?? currentShape(node);
    if (cur) upsertKey(node, prop, t, structuredClone(cur), 'easeInOut');
    return;
  }
  // Stretch is missing on layers that never had one: it is 0 then.
  const current = (resolveProps(node, t)[prop] ?? (prop === 'stretch' || prop === 'stretchAngle' ? 0 : undefined)) as PropValue;
  upsertKey(node, prop, t, current);
}

export function moveKey(node: SceneNode, prop: PropName, keyId: string, t: number): void {
  const keys = node.tracks[prop];
  if (!keys) return;
  const k = keys.find((x) => x.id === keyId);
  if (!k) return;
  // Moving onto another key replaces it.
  const clash = keys.find((x) => x.id !== keyId && Math.abs(x.time - t) < TIME_EPS);
  k.time = t;
  node.tracks[prop] = sortKeys(clash ? keys.filter((x) => x.id !== clash.id) : keys);
}

/** The outline at time t: the morph if the shape is animated, otherwise the static points. */
export function shapeAt(node: SceneNode, t: number): ShapeValue | null {
  if (node.tracks.shape?.length) return resolveProps(node, t).shape ?? null;
  return currentShape(node);
}

/**
 * Edits the outline as it is at time t. If the shape is animated, the edit goes into the shape
 * keyframe at t (one is added from the current morph if needed); otherwise it changes the points.
 */
export function withShapeAt(node: SceneNode, t: number, fn: (s: ShapeValue) => void): void {
  const keys = node.tracks.shape;
  if (keys?.length) {
    let k = keyAt(keys, t);
    if (!k) k = upsertKey(node, 'shape', t, structuredClone(resolveProps(node, t).shape!), 'easeInOut');
    else k.value = structuredClone(k.value as ShapeValue);
    fn(k.value as ShapeValue);
    return;
  }
  const s: ShapeValue = { points: node.geom.points ?? [], closed: !!node.geom.closed };
  fn(s);
  node.geom.points = s.points;
  node.geom.closed = s.closed;
  delete node.geom.d; // the points win now: imported path data they came from goes
}
