// Polish tools: up to five scripts or recipes, each a tool of its own in the toolbar (⇧1 … ⇧5).
// Each takes one of five fixed tool ids (ptool1 … ptool5), so view settings, pen buttons and the
// quick menu treat them like any tool. Saved on this device (localStorage), like the Polish menu's
// layout. The Polish overlay draws their lasso and preview; state/polish.ts reads their scope and
// settings through polishScope() and polishValues().

import { useSyncExternalStore } from 'react';
import { getState, setUi } from './store';
import type { ToolId } from './store';
import type { PolishValues } from '../core/polish/recipes';
import { cleanIconPath, cleanIconSvg } from '../core/iconDraw';

export const POLISH_TOOL_IDS = ['ptool1', 'ptool2', 'ptool3', 'ptool4', 'ptool5'] as const;
export type PolishToolId = typeof POLISH_TOOL_IDS[number];
export const MAX_POLISH_TOOLS = POLISH_TOOL_IDS.length;
export type PolishToolScope = 'lasso' | 'selection' | 'all';

/** Icons a polish tool can have (names in ui/Icon's ICONS); 'letter' shows the name's first letter; 'drawn' its own drawing; 'svg' an SVG file's. */
export const POLISH_TOOL_ICONS = ['letter', 'toolPolish', 'pencilCurves', 'pencilLinesArcs', 'pencilRadius', 'combineJoin', 'combineCut', 'scissors', 'eraser', 'magnet', 'grid', 'shapeStar', 'toolStyle'] as const;
export type PolishToolIcon = typeof POLISH_TOOL_ICONS[number] | 'drawn' | 'svg';

export interface PolishTool {
  /** Its tool id. Stays with the tool when the order changes (pen buttons and view settings follow it). */
  id: PolishToolId;
  /** The script or recipe id it runs. */
  item: string;
  name: string;
  icon: PolishToolIcon;
  /** The icon drawn by the user (core/iconDraw.ts path data), kept when another icon is picked. */
  drawn?: string;
  /** An SVG file loaded as its icon (cleaned, core/iconDraw.ts cleanIconSvg), kept when another icon is picked. */
  svg?: string;
  scope: PolishToolScope;
  /** A script's own settings (copied when the tool was made; a recipe carries its own). */
  values: PolishValues;
}

const KEY = 'menagori.polishTools.v1';

export const isPolishTool = (t: ToolId | string | null | undefined): t is PolishToolId => (POLISH_TOOL_IDS as readonly string[]).includes(t ?? '');

function ok(x: unknown): x is PolishTool {
  const t = x as PolishTool;
  return !!t && isPolishTool(t.id) && typeof t.item === 'string' && typeof t.name === 'string';
}

function load(): PolishTool[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    return raw.filter(ok).filter((t) => !seen.has(t.id) && seen.add(t.id)).slice(0, MAX_POLISH_TOOLS).map((t) => ({
      ...t,
      drawn: cleanIconPath(t.drawn) ?? undefined,
      svg: cleanIconSvg(t.svg) ?? undefined,
      icon: t.icon === 'drawn' ? (cleanIconPath(t.drawn) ? 'drawn' : 'letter')
        : t.icon === 'svg' ? (cleanIconSvg(t.svg) ? 'svg' : 'letter')
        : (POLISH_TOOL_ICONS as readonly string[]).includes(t.icon) ? t.icon : 'letter',
      scope: t.scope === 'selection' || t.scope === 'all' ? t.scope : 'lasso',
      values: t.values && typeof t.values === 'object' ? t.values : {},
    }));
  } catch { return []; }
}

let tools: PolishTool[] = typeof localStorage === 'undefined' ? [] : load();
const listeners = new Set<() => void>();
function changed(next: PolishTool[]): void {
  tools = next;
  try { localStorage.setItem(KEY, JSON.stringify(tools)); } catch { /* storage unavailable */ }
  // A tool that is gone can't stay the current one.
  const cur = getState().tool;
  if (isPolishTool(cur) && !tools.some((t) => t.id === cur)) setUi({ tool: 'polish', polishMenu: false });
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The polish tools in toolbar order (⇧1 is the first). */
export const usePolishTools = () => useSyncExternalStore(subscribe, () => tools);
export const getPolishTools = (): PolishTool[] => tools;
export const polishToolById = (id: ToolId | string | null | undefined): PolishTool | undefined => tools.find((t) => t.id === id);
/** The polish tool in use, if the current tool is one. */
export const currentPolishTool = (): PolishTool | undefined => polishToolById(getState().tool);
/** Its key: ⇧1 … ⇧5 by place in the toolbar. */
export const polishToolKey = (id: PolishToolId): string => `⇧${tools.findIndex((t) => t.id === id) + 1}`;

/** Makes a tool (null when all five are taken). */
export function addPolishTool(item: string, name: string, values: PolishValues, scope: PolishToolScope = 'lasso'): PolishTool | null {
  const free = POLISH_TOOL_IDS.find((id) => !tools.some((t) => t.id === id));
  if (!free) return null;
  const tool: PolishTool = { id: free, item, name: name.trim().slice(0, 40) || 'Polish tool', icon: 'letter', scope, values: structuredClone(values) };
  changed([...tools, tool]);
  return tool;
}

export function updatePolishTool(id: PolishToolId, patch: Partial<Omit<PolishTool, 'id' | 'item'>>): void {
  changed(tools.map((t) => (t.id === id ? { ...t, ...patch, name: (patch.name ?? t.name).trim().slice(0, 40) || t.name } : t)));
}

export function removePolishTool(id: PolishToolId): void { changed(tools.filter((t) => t.id !== id)); }

/** Removes the tools that run `item` (when that script or recipe is deleted). */
export function removePolishToolsFor(item: string): void {
  if (tools.some((t) => t.item === item)) changed(tools.filter((t) => t.item !== item));
}

export function movePolishTool(id: PolishToolId, dir: -1 | 1): void {
  const i = tools.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= tools.length) return;
  const next = [...tools];
  [next[i], next[j]] = [next[j], next[i]];
  changed(next);
}
