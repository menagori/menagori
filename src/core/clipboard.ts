// Copying keyframes and pasting them at the playhead.

import { newId } from './ids';
import { sortKeys } from './interpolate';
import { TIME_EPS } from './keyframes';
import type { KeyRef } from './multiKey';
import { findNode } from './tree';
import type { Keyframe, PropName, SceneNode } from './types';

export interface CopiedKey {
  nodeId: string;
  prop: PropName;
  /** Seconds after the earliest copied key. */
  offset: number;
  key: Omit<Keyframe, 'id' | 'time'>;
}

export function copyKeys(nodes: SceneNode[], refs: KeyRef[]): CopiedKey[] {
  const found: { r: KeyRef; k: Keyframe }[] = [];
  for (const r of refs) {
    const k = findNode(nodes, r.nodeId)?.tracks[r.prop]?.find((x) => x.id === r.keyId);
    if (k) found.push({ r, k });
  }
  if (!found.length) return [];
  const t0 = Math.min(...found.map((f) => f.k.time));
  return found.map(({ r, k }) => ({
    nodeId: r.nodeId,
    prop: r.prop,
    offset: Number((k.time - t0).toFixed(6)),
    key: { value: structuredClone(k.value), easing: k.easing, ...(k.bezier ? { bezier: [...k.bezier] as Keyframe['bezier'] } : {}) },
  }));
}

/**
 * Pastes at time t. With a target layer, everything lands on that layer;
 * otherwise each key goes back to the layer it came from. Returns refs to the new keys.
 */
export function pasteKeys(nodes: SceneNode[], copied: CopiedKey[], t: number, duration: number, targetId?: string): KeyRef[] {
  const out: KeyRef[] = [];
  for (const c of copied) {
    const nodeId = targetId ?? c.nodeId;
    const node = findNode(nodes, nodeId);
    if (!node) continue;
    const time = Math.min(duration, Number((t + c.offset).toFixed(6)));
    const keys = (node.tracks[c.prop] ?? []).filter((k) => Math.abs(k.time - time) >= TIME_EPS);
    const k: Keyframe = { id: newId('k'), time, ...c.key, value: structuredClone(c.key.value) };
    node.tracks[c.prop] = sortKeys([...keys, k]);
    out.push({ nodeId, prop: c.prop, keyId: k.id });
  }
  return out;
}
