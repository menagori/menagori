// What each view shows: tools, Properties sections and a few buttons. Two rules:
//   1. A still never shows what needs a timeline (TIME_ONLY_*), whatever the Settings say.
//   2. Settings (per device, with presets) hide items per view: Draw (also used by stills) and
//      Animate. Hidden only means not shown: projects, lessons and other features keep working.
// Tools are different: a hidden tool keeps working (its key, ⌘K) and waits under More tools in
// the top bar (toolKept / toolUsable); the tool showcase (ui/ToolShowcase.tsx) sets them.
// While a lesson runs every section and item is shown, so no lesson step points at something
// hidden (tools need not be: a step rings the More tools button).
// See docs/editor-ui.md → View settings.

import { FOXPACK } from '../features';
import { useSyncExternalStore } from 'react';
import type { ToolId } from '../state/store';
import { getState, phaseOf, useEditor } from '../state/store';
import { isStill } from '../core/projectMode';
import { getLearn, useLearn } from '../learn/learnStore';

/** Tools that only make sense with a timeline (Pose writes rotation keys). */
export const TIME_ONLY_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['pose', 'motion', 'motiontool']);

/** Properties sections (their `Sec` ids) that only make sense with a timeline. */
export const TIME_ONLY_SECTIONS: ReadonlySet<string> = new Set([
  'p-animation', 'p-clips', 'timing', 'effects', 'motion', 'morph', 'smear', 'physics', 'force', 'joint', 'bend',
]);

/** Properties sections, as listed in Settings (id → name). */
export const SECTION_LABELS: Record<string, string> = {
  text: 'Text', transform: 'Transform', shape: 'Shape', fill: 'Fill', stroke: 'Stroke', appearance: 'Appearance',
  opacity: 'Opacity', shadow: 'Shadow and blur', mask: 'Mask', colors: 'Colours', heights: 'Heights', pouch: 'Pouch',
  timing: 'Timing', motion: 'Motion path', morph: 'Morph', smear: 'Smear', physics: 'Physics', force: 'Force point', joint: 'Joint', bend: 'Bend',
  effects: 'Applied effects', 'p-animation': 'Animation (project)', 'p-clips': 'Clips (project)',
  'p-artboard': 'Artboard (project)', 'p-style': 'Style defaults (project)', 'p-shortcuts': 'Shortcuts (project)',
};

/** Other things Settings can hide: id → name, and whether they need a timeline. */
export const OTHER_ITEMS: { key: string; label: string; needsTime: boolean; tip: string }[] = [
  { key: 'effectsPanel', label: 'Effects (one-click animations, under Layers)', needsTime: true, tip: 'Entrances, exits, loops' },
  // FoxPack is behind a feature flag (src/features.ts).
  ...(FOXPACK ? [{ key: 'foxpack', label: 'Use in FoxPack (top bar)', needsTime: false, tip: 'Send this project to a FoxPack scene' }] : []),
];

export type ViewName = 'draw' | 'animate';
export type PresetId = 'everything' | 'simple' | 'starter' | 'animator' | 'custom';
export interface ViewPrefs { preset: PresetId; hidden: Record<ViewName, string[]> }

/** Extend / Shorten is a mode of Point select: it is shown (and its key works) when Point select is. */
export const toolKey = (id: ToolId) => `tool:${id === 'extend' ? 'direct' : id}`;
export const secKey = (id: string) => `sec:${id}`;

const ALL_TOOLS: ToolId[] = ['select', 'direct', 'pen', 'extend', 'pencil', 'erase', 'fill', 'width', 'shape', 'text', 'builder', 'style', 'assistant', 'lowpoly', 'pose', 'polish', 'area', 'motion', 'motiontool'];
const SIMPLE_TOOLS = new Set<ToolId>(['select', 'direct', 'pen', 'extend', 'pencil', 'erase', 'fill', 'shape', 'text', 'builder', 'style', 'polish', 'area']);
const SIMPLE_SECTIONS = new Set(['text', 'transform', 'shape', 'fill', 'stroke', 'appearance', 'opacity', 'colors', 'p-artboard', 'p-style', 'p-shortcuts']);
/** Simple animation: what Animate leaves out (specialist tools and sections). */
const STARTER_HIDDEN_TOOLS: ToolId[] = ['width', 'lowpoly', 'pose', 'assistant', 'area'];
const STARTER_HIDDEN_SECTIONS = ['smear', 'physics', 'force', 'joint', 'bend', 'heights', 'pouch'];

/** The presets: what each view hides. Use in FoxPack is off in Draw in all of them. */
export const PRESETS: Record<Exclude<PresetId, 'custom'>, { label: string; tip: string; hidden: Record<ViewName, string[]> }> = {
  everything: {
    label: 'Everything',
    tip: 'Every tool and section in both views',
    hidden: { draw: ['foxpack'], animate: [] },
  },
  simple: {
    label: 'Simple drawing',
    tip: 'Draw gives buttons to the basic drawing tools only (the rest wait under More tools) and shows the basic sections; Animate shows everything',
    hidden: {
      draw: [
        ...ALL_TOOLS.filter((t) => !SIMPLE_TOOLS.has(t)).map(toolKey),
        ...Object.keys(SECTION_LABELS).filter((s) => !SIMPLE_SECTIONS.has(s)).map(secKey),
        'effectsPanel', 'foxpack',
      ],
      animate: [],
    },
  },
  starter: {
    label: 'Simple animation',
    tip: 'Draw gives buttons to the basic drawing tools; Animate adds effects, keyframes and the Motion tools, with rigs, physics, pouches and other specialist tools out of the way',
    hidden: {
      draw: [
        ...ALL_TOOLS.filter((t) => !SIMPLE_TOOLS.has(t)).map(toolKey),
        ...Object.keys(SECTION_LABELS).filter((s) => !SIMPLE_SECTIONS.has(s)).map(secKey),
        'effectsPanel', 'foxpack',
      ],
      animate: [...STARTER_HIDDEN_TOOLS.map(toolKey), ...STARTER_HIDDEN_SECTIONS.map(secKey)],
    },
  },
  animator: {
    label: 'Animator',
    tip: 'Draw keeps every drawing tool but no animation sections (the animation tools wait under More tools); Animate shows everything',
    hidden: { draw: [...[...TIME_ONLY_SECTIONS].map(secKey), toolKey('pose'), toolKey('motion'), toolKey('motiontool'), 'effectsPanel', 'foxpack'], animate: [] },
  },
};

// ---------- Stored settings ----------

const KEY = 'menagori.ui.views.v1';
const fromPreset = (id: Exclude<PresetId, 'custom'>): ViewPrefs => ({ preset: id, hidden: { draw: [...PRESETS[id].hidden.draw], animate: [...PRESETS[id].hidden.animate] } });
let prefs: ViewPrefs = fromPreset('everything');
try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  if (raw && typeof raw === 'object' && raw.hidden) {
    prefs = {
      preset: ['everything', 'simple', 'starter', 'animator', 'custom'].includes(raw.preset) ? raw.preset : 'custom',
      hidden: { draw: Array.isArray(raw.hidden.draw) ? raw.hidden.draw : [], animate: Array.isArray(raw.hidden.animate) ? raw.hidden.animate : [] },
    };
  }
} catch { /* defaults */ }
const listeners = new Set<() => void>();
function setPrefs(next: ViewPrefs) {
  prefs = next;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useViewPrefs = (): ViewPrefs => useSyncExternalStore(subscribe, () => prefs);
export const getViewPrefs = (): ViewPrefs => prefs;

export function applyPreset(id: Exclude<PresetId, 'custom'>): void { setPrefs(fromPreset(id)); }
/** Shows or hides one item in one view (the preset becomes Custom). */
export function setItemShown(view: ViewName, key: string, shown: boolean): void {
  const list = prefs.hidden[view].filter((k) => k !== key);
  if (!shown) list.push(key);
  setPrefs({ preset: 'custom', hidden: { ...prefs.hidden, [view]: list } });
}

// ---------- Is it shown? ----------

const needsTime = (key: string) =>
  (key.startsWith('tool:') && TIME_ONLY_TOOLS.has(key.slice(5) as ToolId))
  || (key.startsWith('sec:') && TIME_ONLY_SECTIONS.has(key.slice(4)))
  || OTHER_ITEMS.some((o) => o.key === key && o.needsTime);

/** Whether an item is shown now: stills never show time-only items; Settings hide per view; lessons show all. */
export function itemShown(key: string, s = getState(), p = prefs, lesson = !!getLearn().active): boolean {
  const still = isStill(s.project);
  if (still && needsTime(key)) return false;
  if (lesson) return true;
  return !p.hidden[still ? 'draw' : phaseOf(s)].includes(key);
}
/** A tool can be used now (its key, the toolbar, ⌘K): only time-only tools on a still can't. */
export const toolUsable = (id: ToolId, s = getState()) => !(isStill(s.project) && TIME_ONLY_TOOLS.has(id === 'extend' ? 'direct' : id));
/** A tool has a button of its own in this view (else it is under More tools). Lessons don't change it. */
export function toolKept(id: ToolId, s = getState(), p = prefs): boolean {
  if (!toolUsable(id, s)) return false;
  return !p.hidden[isStill(s.project) ? 'draw' : phaseOf(s)].includes(toolKey(id));
}

/** React: whether an item is shown now (re-renders when the view, project, settings or a lesson change). */
export function useShown(key: string): boolean {
  const s = useEditor();
  const p = useViewPrefs();
  const lesson = !!useLearn().active;
  return itemShown(key, s, p, lesson);
}

/** True while the open project is a still. */
export const useStill = (): boolean => isStill(useEditor().project);
