// Working with several selected keyframes at once.

import type { EasingName, PropName, SceneNode } from './types';
import { findNode, walk } from './tree';
import { setBaseValue, TIME_EPS } from './keyframes';

export interface KeyRef {
  nodeId: string;
  prop: PropName;
  keyId: string;
}

export function sameKey(a: KeyRef, b: KeyRef): boolean {
  return a.keyId === b.keyId && a.nodeId === b.nodeId && a.prop === b.prop;
}

/** Drops references to keyframes that no longer exist (after undo, delete…). */
export function liveRefs(nodes: SceneNode[], refs: KeyRef[]): KeyRef[] {
  return refs.filter((r) => findNode(nodes, r.nodeId)?.tracks[r.prop]?.some((k) => k.id === r.keyId));
}

export function allKeyRefs(nodes: SceneNode[], onlyNodeId?: string): KeyRef[] {
  const out: KeyRef[] = [];
  walk(nodes, (n) => {
    if (onlyNodeId && n.id !== onlyNodeId) return;
    for (const [prop, keys] of Object.entries(n.tracks) as [PropName, { id: string }[]][]) {
      for (const k of keys ?? []) out.push({ nodeId: n.id, prop, keyId: k.id });
    }
  });
  return out;
}

export function timesOf(nodes: SceneNode[], refs: KeyRef[]): number[] {
  const out: number[] = [];
  for (const r of refs) {
    const k = findNode(nodes, r.nodeId)?.tracks[r.prop]?.find((x) => x.id === r.keyId);
    if (k) out.push(k.time);
  }
  return out;
}

/**
 * Moves the selected keyframes by dt, starting from an untouched copy of the scene.
 * A moved key that lands on an unselected key of the same property replaces it.
 */
export function moveKeysFrom(target: SceneNode[], original: SceneNode[], refs: KeyRef[], dt: number): void {
  retimeKeysFrom(target, original, refs, (t) => t + dt);
}

/**
 * Stretches (factor > 1) or squeezes the selected keyframes around `anchor`, starting from an
 * untouched copy (their spacing stays in proportion). Keys of several layers at once.
 */
export function scaleKeysFrom(target: SceneNode[], original: SceneNode[], refs: KeyRef[], anchor: number, factor: number): void {
  retimeKeysFrom(target, original, refs, (t) => anchor + (t - anchor) * factor);
}

function retimeKeysFrom(target: SceneNode[], original: SceneNode[], refs: KeyRef[], map: (t: number) => number): void {
  const groups = new Map<string, { nodeId: string; prop: PropName; ids: Set<string> }>();
  for (const r of refs) {
    const id = `${r.nodeId}\u0000${r.prop}`;
    if (!groups.has(id)) groups.set(id, { nodeId: r.nodeId, prop: r.prop, ids: new Set() });
    groups.get(id)!.ids.add(r.keyId);
  }
  for (const { nodeId, prop, ids } of groups.values()) {
    const orig = findNode(original, nodeId)?.tracks[prop];
    const node = findNode(target, nodeId);
    if (!orig || !node) continue;
    const moved = orig.filter((k) => ids.has(k.id)).map((k) => ({ ...k, time: Math.max(0, Number(map(k.time).toFixed(6))) }));
    const kept = orig.filter((k) => !ids.has(k.id) && !moved.some((m) => Math.abs(m.time - k.time) < TIME_EPS));
    node.tracks[prop] = [...kept, ...moved].sort((a, b) => a.time - b.time);
  }
}

export function deleteKeys(nodes: SceneNode[], refs: KeyRef[]): void {
  for (const r of refs) {
    const n = findNode(nodes, r.nodeId);
    const keys = n?.tracks[r.prop];
    if (!n || !keys) continue;
    const next = keys.filter((k) => k.id !== r.keyId);
    if (next.length) n.tracks[r.prop] = next;
    else {
      // Keep the last value so the layer does not jump when its only keyframe goes.
      const last = keys.find((k) => k.id === r.keyId);
      if (last) setBaseValue(n, r.prop, last.value);
      delete n.tracks[r.prop];
    }
  }
}

export function setKeysEasing(nodes: SceneNode[], refs: KeyRef[], easing: EasingName): void {
  for (const r of refs) {
    const k = findNode(nodes, r.nodeId)?.tracks[r.prop]?.find((x) => x.id === r.keyId);
    if (k) k.easing = easing;
  }
}
