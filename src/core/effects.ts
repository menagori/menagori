// Effect clips: the keyframes a preset made, handled as one bar on the timeline.

import type { KeyRef } from './multiKey';
import { setBaseValue } from './keyframes';
import type { EffectClip, Keyframe, PropName, SceneNode } from './types';

/** The clip's keyframes that still exist. */
export function clipKeys(node: SceneNode, clip: EffectClip): { prop: PropName; key: Keyframe }[] {
  const out: { prop: PropName; key: Keyframe }[] = [];
  for (const { prop, keyId } of clip.keys) {
    const k = node.tracks[prop]?.find((x) => x.id === keyId);
    if (k) out.push({ prop, key: k });
  }
  return out;
}

/** Effects that still have at least one keyframe (deleting all of an effect's keys removes the effect). */
export function liveEffects(node: SceneNode): EffectClip[] {
  return (node.effects ?? []).filter((c) => clipKeys(node, c).length > 0);
}

export function clipRange(node: SceneNode, clip: EffectClip): [number, number] | null {
  const ks = clipKeys(node, clip);
  if (!ks.length) return null;
  return [Math.min(...ks.map((k) => k.key.time)), Math.max(...ks.map((k) => k.key.time))];
}

export function clipRefs(node: SceneNode, clip: EffectClip): KeyRef[] {
  return clipKeys(node, clip).map(({ prop, key }) => ({ nodeId: node.id, prop, keyId: key.id }));
}

/** Keyframes of a node that do not belong to any effect. */
export function looseKeyRange(node: SceneNode): [number, number] | null {
  const owned = new Set(liveEffects(node).flatMap((c) => c.keys.map((k) => k.keyId)));
  let lo = Infinity, hi = -Infinity;
  for (const keys of Object.values(node.tracks)) {
    for (const k of keys ?? []) {
      if (owned.has(k.id)) continue;
      lo = Math.min(lo, k.time); hi = Math.max(hi, k.time);
    }
  }
  return lo === Infinity ? null : [lo, hi];
}

/** Puts overlapping bars on separate lanes. Returns a lane index per item, in input order. */
export function assignLanes(ranges: [number, number][], gap = 0): number[] {
  const order = ranges.map((r, i) => ({ r, i })).sort((a, b) => a.r[0] - b.r[0]);
  const laneEnds: number[] = [];
  const lanes = new Array<number>(ranges.length);
  for (const { r, i } of order) {
    let lane = laneEnds.findIndex((end) => r[0] > end + gap);
    if (lane < 0) { lane = laneEnds.length; laneEnds.push(r[1]); } else laneEnds[lane] = r[1];
    lanes[i] = lane;
  }
  return lanes;
}

/**
 * Time-stretches keyframes around an anchor time: new = anchor + (old - anchor) × factor.
 * Works from the original copy so a drag stays exact.
 */
export function stretchKeys(target: SceneNode, original: SceneNode, refs: KeyRef[], anchor: number, factor: number): void {
  const byProp = new Map<PropName, Set<string>>();
  for (const r of refs) {
    if (!byProp.has(r.prop)) byProp.set(r.prop, new Set());
    byProp.get(r.prop)!.add(r.keyId);
  }
  for (const [prop, ids] of byProp) {
    const orig = original.tracks[prop];
    if (!orig) continue;
    target.tracks[prop] = orig
      .map((k) => (ids.has(k.id) ? { ...k, time: Number((anchor + (k.time - anchor) * factor).toFixed(6)) } : k))
      .sort((a, b) => a.time - b.time);
  }
}

/** Removes an effect and its keyframes. */
export function removeEffect(node: SceneNode, effectId: string): void {
  const clip = node.effects?.find((c) => c.id === effectId);
  if (!clip) return;
  for (const { prop, keyId } of clip.keys) {
    const keys = node.tracks[prop];
    if (!keys) continue;
    const gone = keys.find((k) => k.id === keyId);
    const next = keys.filter((k) => k.id !== keyId);
    if (next.length) node.tracks[prop] = next;
    else {
      delete node.tracks[prop];
      // Settle on the effect's end state so the layer does not jump.
      if (gone) setBaseValue(node, prop, gone.value);
    }
  }
  node.effects = node.effects!.filter((c) => c.id !== effectId);
}
