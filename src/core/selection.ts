// Which layers Select all, Invert selection and Select same pick. Pure: takes layers, returns ids.

import { resolveProps } from './interpolate';
import type { SceneNode } from './types';

const usable = (n: SceneNode) => !n.hidden && !n.locked;

/** Select all: every visible, unlocked layer of `level` (the artboard's layers, or an entered group's). */
export function selectableIds(level: SceneNode[]): string[] {
  return level.filter(usable).map((n) => n.id);
}

function contains(n: SceneNode, ids: Set<string>): boolean {
  return (n.children ?? []).some((c) => ids.has(c.id) || contains(c, ids));
}

/**
 * Invert selection: the visible, unlocked layers of `level` that are not selected. A group with
 * a selected layer inside it is left out too (selecting it would select that layer again).
 */
export function invertIds(level: SceneNode[], selected: string[]): string[] {
  const sel = new Set(selected);
  return level.filter((n) => usable(n) && !sel.has(n.id) && !contains(n, sel)).map((n) => n.id);
}

/** A colour written one way, so #FFF, #ffffff and ' #FFFFFF ' match. */
export function sameColorKey(c: string): string {
  const s = (c ?? '').trim().toLowerCase();
  const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}` : s;
}

const visible = (c: string) => !!c && c !== 'none' && c !== 'transparent';

/** The drawn layers (not groups) of `nodes` and everything inside them, skipping hidden and locked ones. */
function leaves(nodes: SceneNode[], out: SceneNode[] = []): SceneNode[] {
  for (const n of nodes) {
    if (!usable(n)) continue;
    if (n.type === 'group') leaves(n.children ?? [], out);
    else out.push(n);
  }
  return out;
}

/** What Select same compares: the fill colour, or the stroke colour and width. Null: it has none. */
function lookKey(n: SceneNode, t: number, what: 'fill' | 'stroke'): string | null {
  const p = resolveProps(n, t);
  if (what === 'fill') return visible(p.fill) ? sameColorKey(p.fill) : null;
  if (!visible(p.stroke) || !(p.strokeWidth > 0)) return null;
  return `${sameColorKey(p.stroke)} ${Math.round(p.strokeWidth * 100) / 100}`;
}

/**
 * Select same fill / stroke: the layers in `scope` (and inside its groups) that look like the
 * reference layers at time `t`. Groups among the references count by the layers inside them.
 * Empty when the references have no fill (or stroke) at all.
 */
export function sameLookIds(scope: SceneNode[], refs: SceneNode[], t: number, what: 'fill' | 'stroke'): string[] {
  const want = new Set(leaves(refs).map((n) => lookKey(n, t, what)).filter((k): k is string => k !== null));
  if (!want.size) return [];
  return leaves(scope).filter((n) => want.has(lookKey(n, t, what) ?? '')).map((n) => n.id);
}
