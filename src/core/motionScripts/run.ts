// Runs a motion script on a project: builds its input (each layer's tracks split exactly at the
// range's edges, so its keys inside the range can change without touching the motion outside),
// and writes the result back. Pure: returns a new project.

import { sortKeys } from '../interpolate';
import { splitNodeAt } from '../retime';
import { parentMatrix, worldPivot } from '../rigSpace';
import { lookupNode } from '../tree';
import type { Project, PropName, SceneNode } from '../types';
import type { MotionInput, MotionResult, MotionScript, MotionTarget } from './types';

/** Seconds: closer than this to an edge counts as on it. */
export const EDGE_EPS = 1e-4;

/** Every layer id in Layers panel order: top first (the project keeps layers back to front), a group before what is in it. */
function layerOrder(project: Project): Map<string, number> {
  const out = new Map<string, number>();
  const visit = (nodes: SceneNode[]) => { for (let i = nodes.length - 1; i >= 0; i--) { out.set(nodes[i].id, out.size); if (nodes[i].children) visit(nodes[i].children!); } };
  visit(project.nodes);
  return out;
}

/** The script's view of the layers `ids` over `range`. */
export function motionTargets(project: Project, ids: string[], range: { start: number; end: number }): MotionTarget[] {
  const order = layerOrder(project);
  const out: MotionTarget[] = [];
  for (const id of ids) {
    const n = lookupNode(project.nodes, id);
    if (!n) continue;
    const node: SceneNode = { ...structuredClone({ ...n, children: undefined }), children: n.children };
    splitNodeAt(node, range.start);
    splitNodeAt(node, range.end);
    out.push({ id, name: n.name, node, tracks: node.tracks, order: order.get(id) ?? 0, at: worldPivot(project.nodes, n, range.start), parent: parentMatrix(project.nodes, id, range.start) });
  }
  return out.sort((a, b) => a.order - b.order);
}

export interface MotionRun {
  project: Project;
  result: MotionResult;
  /** Layers whose tracks changed. */
  changed: string[];
}

/**
 * What `script` does to the layers `ids` over `range` with `values`, and which layers it changes
 * (a track set to what it already was is no change). Nothing is written.
 */
export function computeMotion(project: Project, script: MotionScript, ids: string[], range: { start: number; end: number }, values: Record<string, number | boolean | string>): { result: MotionResult; changed: string[] } {
  return keepChanges(project, script.run(motionInput(project, ids, range, values)));
}

/** A script's input: the layers `ids` over `range` (clamped to the animation, either way round). */
export function motionInput(project: Project, ids: string[], range: { start: number; end: number }, values: Record<string, number | boolean | string>): MotionInput {
  const start = Math.max(0, Math.min(range.start, range.end)), end = Math.min(project.duration, Math.max(range.start, range.end));
  return { range: { start, end }, fps: project.fps, duration: project.duration, targets: motionTargets(project, ids, { start, end }), values };
}

/** A result with only the tracks that really change (a track set to what it already was is no change), and the layers changed. */
export function keepChanges(project: Project, result: MotionResult): { result: MotionResult; changed: string[] } {
  const strip = (keys: unknown) => JSON.stringify((keys as { time: number; value: unknown; easing: string; bezier?: unknown; pathIn?: unknown; pathOut?: unknown }[] | undefined ?? []).map((k) => [Number(k.time.toFixed(6)), k.value, k.easing, k.bezier, k.pathIn, k.pathOut]));
  // Only tracks that change are written (an untouched track keeps everything, even its key ids).
  result.set = result.set.filter((s) => { const n = lookupNode(project.nodes, s.id); return !!n && strip(n.tracks[s.prop]) !== strip(s.keys); });
  const changed = [...new Set(result.set.map((s) => s.id))];
  if (!changed.length) delete result.duration;
  return { result, changed };
}

/** Runs `script` and returns the project it makes; the project given is not changed. */
export function runMotionScript(project: Project, script: MotionScript, ids: string[], range: { start: number; end: number }, values: Record<string, number | boolean | string>): MotionRun {
  const { result, changed } = computeMotion(project, script, ids, range, values);
  const next = structuredClone(project);
  writeResult(next, result);
  return { project: next, result, changed };
}

/** Writes a result into a project (mutates it): the tracks it sets, and a longer duration if needed. */
export function writeResult(project: Project, result: MotionResult): void {
  for (const s of result.set) {
    const n = lookupNode(project.nodes, s.id);
    if (!n) continue;
    const keys = s.keys.filter((k) => Number.isFinite(k.time)).map((k) => ({ ...k, time: Number(k.time.toFixed(6)) }));
    if (keys.length) n.tracks[s.prop as PropName] = sortKeys(keys);
    else delete n.tracks[s.prop as PropName];
  }
  if (result.duration && result.duration > project.duration + 1e-9) project.duration = Math.ceil(result.duration * 10 - 1e-6) / 10;
}
