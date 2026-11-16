// Moving whole animations in time: a layer, a group with everything inside it, or one property.

import type { PropName, SceneNode, Tracks } from './types';

/** Earliest and latest keyframe time. deep = include everything inside a group. */
export function keyRange(node: SceneNode, deep: boolean, prop?: PropName): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  const visit = (n: SceneNode) => {
    const lists = prop ? [n.tracks[prop]] : Object.values(n.tracks);
    for (const keys of lists) for (const k of keys ?? []) { lo = Math.min(lo, k.time); hi = Math.max(hi, k.time); }
    if (deep && !prop) n.children?.forEach(visit);
  };
  visit(node);
  return lo === Infinity ? null : [lo, hi];
}

/** Snaps a time offset to whole frames and keeps every key inside 0..duration. */
export function clampShift(dt: number, range: [number, number], duration: number, fps: number): number {
  const snapped = Math.round(dt * fps) / fps;
  return Math.min(duration - range[1], Math.max(-range[0], snapped));
}

function shiftTracks(tracks: Tracks, dt: number, prop?: PropName): Tracks {
  const out: Tracks = { ...tracks };
  for (const p of Object.keys(tracks) as PropName[]) {
    if (prop && p !== prop) continue;
    out[p] = tracks[p]!.map((k) => ({ ...k, time: Number((k.time + dt).toFixed(6)) }));
  }
  return out;
}

/**
 * Sets target's keyframes to original's keyframes moved by dt.
 * Working from the untouched original keeps a drag exact however long it runs.
 */
export function applyShift(target: SceneNode, original: SceneNode, dt: number, prop?: PropName): void {
  target.tracks = shiftTracks(original.tracks, dt, prop);
  if (prop || !original.children || !target.children) return;
  const byId = new Map(original.children.map((c) => [c.id, c]));
  for (const child of target.children) {
    const o = byId.get(child.id);
    if (o) applyShift(child, o, dt);
  }
}
