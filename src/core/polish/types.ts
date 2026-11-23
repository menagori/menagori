// Polish scripts: small clean-ups that run on what a lasso encloses (Polish tool, Q). Each script
// is pure: it gets the paths in artboard coordinates and returns what changes. See docs/polish.md.

import type { ShapeValue, Vec } from '../types';

/** A setting of a script, shown in the Polish bar and menu. Numbers in px are screen pixels. */
export type SettingSpec =
  | { key: string; label: string; kind: 'number'; unit: 'px' | '°' | ''; min: number; max: number; step?: number; default: number; tip: string }
  | { key: string; label: string; kind: 'toggle'; default: boolean; tip: string };

/** The lasso: areas added (drag, Shift-drag) and taken away (Alt-drag), in artboard units. */
export interface Lasso { add: Vec[][]; sub: Vec[][] }

/** A path the lasso touches, in artboard coordinates. */
export interface PolishTarget {
  id: string;
  shape: ShapeValue;
  /** Has a visible fill / stroke (Remove duplicates only looks at strokes without a fill). */
  filled: boolean;
  stroked: boolean;
  /** Paths with the same key look the same (Join ends only joins those). */
  styleKey: string;
  /** Stacking order: higher is in front. */
  order: number;
}

export interface PolishInput {
  lasso: Lasso;
  targets: PolishTarget[];
  values: Record<string, number | boolean>;
  /** Artboard units per screen pixel (settings in px are on screen). */
  unit: number;
}

export interface PolishResult {
  /** New outlines of existing paths (artboard coordinates). */
  changed: { id: string; shape: ShapeValue }[];
  /** Paths to delete. */
  removed: string[];
  /** New paths, each looking like the path `from`. */
  added: { from: string; shape: ShapeValue }[];
  /** Said after running (what happened, in plain words). */
  note?: string;
}

export interface PolishScript {
  id: string;
  name: string;
  /** What it does, in one sentence. */
  tip: string;
  settings: SettingSpec[];
  run(input: PolishInput): PolishResult;
}

export const emptyResult = (): PolishResult => ({ changed: [], removed: [], added: [] });

/** A setting's value, or its default. */
export function settingValue(script: PolishScript, values: Record<string, number | boolean>, key: string): number | boolean {
  const spec = script.settings.find((s) => s.key === key);
  const v = values[key];
  if (spec?.kind === 'number') return typeof v === 'number' && Number.isFinite(v) ? Math.min(spec.max, Math.max(spec.min, v)) : spec.default;
  if (spec?.kind === 'toggle') return typeof v === 'boolean' ? v : spec.default;
  return v ?? 0;
}
