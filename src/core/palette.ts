// The colours a project uses, and replacing one colour everywhere at once.

import { parseHex, toHex } from './color';
import { formatGradient, parseGradient } from './gradient';
import type { PropName, Project, SceneNode } from './types';

const COLOR_PROPS: PropName[] = ['fill', 'stroke'];

/** One spelling per colour: lower-case #rrggbb (or #rrggbbaa); null for "none" and non-colours. */
export function colorKey(c: string | undefined | null): string | null {
  if (!c) return null;
  const rgba = parseHex(c);
  return rgba ? toHex(rgba) : null;
}

export interface ColorUse {
  color: string;
  /** Places it is used: static fills / strokes and keyframes. */
  uses: number;
  /** Layers using it. */
  layers: number;
}

/** Layers in scope: the given ids and everything inside them, or the whole project. */
function scopeNodes(project: Project, ids?: string[]): SceneNode[] {
  const out: SceneNode[] = [];
  const all = (list: SceneNode[]) => list.forEach((n) => { out.push(n); if (n.children) all(n.children); });
  if (!ids) { all(project.nodes); return out; }
  const want = new Set(ids);
  const find = (list: SceneNode[]) => list.forEach((n) => { if (want.has(n.id)) all([n]); else if (n.children) find(n.children); });
  find(project.nodes);
  return [...new Set(out)];
}

/** Where a layer draws a colour (groups don't paint). */
const paints = (n: SceneNode) => n.type !== 'group';

/** Colours used (most used first). The background counts when looking at the whole project. */
export function usedColors(project: Project, ids?: string[]): ColorUse[] {
  const map = new Map<string, { uses: number; layers: Set<string> }>();
  const add = (c: string | undefined, layer: string) => {
    const k = colorKey(c);
    if (!k) return;
    const e = map.get(k) ?? { uses: 0, layers: new Set<string>() };
    e.uses++; e.layers.add(layer);
    map.set(k, e);
  };
  for (const n of scopeNodes(project, ids)) {
    if (!paints(n)) continue;
    for (const p of COLOR_PROPS) {
      const keys = n.tracks[p];
      if (keys?.length) keys.forEach((k) => add(k.value as string, n.id));
      else add(n.base[p] as string, n.id);
    }
    // Gradient stops count as colours too.
    const grads = n.tracks.fillGradient?.length ? n.tracks.fillGradient.map((k) => String(k.value)) : [n.base.fillGradient];
    for (const g of grads) parseGradient(g)?.stops.forEach((st) => add(st.color, n.id));
  }
  if (!ids) add(project.background, '(background)');
  return [...map.entries()].map(([color, e]) => ({ color, uses: e.uses, layers: e.layers.size })).sort((a, b) => b.uses - a.uses || a.color.localeCompare(b.color));
}

/**
 * Replaces a colour everywhere in scope: fills, strokes and their keyframes (and the background
 * for the whole project). Returns how many places changed.
 */
export function replaceColor(project: Project, from: string, to: string, ids?: string[]): number {
  const k = colorKey(from);
  const target = to.trim().toLowerCase();
  if (!k || !target) return 0;
  let count = 0;
  const swap = (c: string | undefined) => (colorKey(c) === k ? (count++, target) : c);
  for (const n of scopeNodes(project, ids)) {
    if (!paints(n)) continue;
    for (const p of COLOR_PROPS) {
      const before = count;
      const v = swap(n.base[p] as string);
      // The static value only counts when it is drawn (no keyframes), but keep it in step anyway.
      if (n.tracks[p]?.length) count = before;
      (n.base as unknown as Record<string, unknown>)[p] = v;
      n.tracks[p]?.forEach((key) => { key.value = swap(key.value as string) as string; });
    }
    // Gradient stops (fixed and keyed).
    const swapStops = (v: string | undefined) => {
      const g = parseGradient(v);
      if (!g || !parseHex(target)) return v;
      let hit = false;
      const stops = g.stops.map((st) => (colorKey(st.color) === k ? (hit = true, { ...st, color: target }) : st));
      if (!hit) return v;
      count++;
      return formatGradient({ ...g, stops });
    };
    if (n.base.fillGradient) n.base.fillGradient = swapStops(n.base.fillGradient);
    n.tracks.fillGradient?.forEach((key) => { key.value = swapStops(String(key.value)) as string; });
  }
  if (!ids && colorKey(project.background) === k) { project.background = target; count++; }
  return count;
}
