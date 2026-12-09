// The built-in motion scripts and the Motion menu's groups (docs/motion-scripts.md).

import { onTwos, overshoot, smoothMotion, stagger } from './scripts';
import { anticipation, arcs, desync, evenSpeed, exaggerate, fewerKeys, fixPops, mirrorMotion, movingHold, snapKeys, softenFlashing } from './more';
import { burst } from './burst';
import { walkCycle } from './walk';
import type { MotionScript } from './types';

export const MOTION_SCRIPTS: MotionScript[] = [
  smoothMotion, fixPops, snapKeys, evenSpeed, fewerKeys, softenFlashing,
  anticipation, overshoot, arcs, exaggerate, movingHold, onTwos,
  stagger, mirrorMotion, desync, burst, walkCycle,
];

/** The menu's groups, in order. */
export const MOTION_GROUPS: { id: string; name: string; items: string[] }[] = [
  { id: 'tidy', name: 'Tidy up', items: ['smooth', 'fix-pops', 'snap-frames', 'even-speed', 'fewer-keys', 'soften-flashing'] },
  { id: 'alive', name: 'Feel alive', items: ['anticipation', 'overshoot', 'arcs', 'exaggerate', 'moving-hold', 'on-twos', 'walk-cycle'] },
  { id: 'many', name: 'Many layers', items: ['stagger', 'mirror', 'desync', 'burst'] },
];

/** The menu's group for the user's own scripts (after the built-in groups). */
export const MY_MOTION_SCRIPTS = 'my-scripts';

let customScripts: MotionScript[] = [];
/** The user's custom motion scripts (set by ui/polishPrefs.ts when they load or change). */
export function setCustomMotionScripts(list: MotionScript[]): void { customScripts = list; }
export const getCustomMotionScripts = (): MotionScript[] => customScripts;

/** The menu's groups, My scripts included when there are any. */
export function motionGroups(): { id: string; name: string; items: string[] }[] {
  return customScripts.length ? [...MOTION_GROUPS, { id: MY_MOTION_SCRIPTS, name: 'My scripts', items: customScripts.map((s) => s.id) }] : MOTION_GROUPS;
}

/** A built-in or custom motion script by id. */
export const motionScript = (id: string): MotionScript | undefined => MOTION_SCRIPTS.find((s) => s.id === id) ?? customScripts.find((s) => s.id === id);

/** A setting's value: the stored one when it is valid, else the script's default. */
export function motionSettingValue(script: MotionScript, values: Record<string, unknown> | undefined, key: string): number | boolean | string {
  const spec = script.settings.find((s) => s.key === key);
  if (!spec) return 0;
  const v = values?.[key];
  if (spec.kind === 'number') return typeof v === 'number' && Number.isFinite(v) ? Math.min(spec.max, Math.max(spec.min, v)) : spec.default;
  if (spec.kind === 'toggle') return typeof v === 'boolean' ? v : spec.default;
  return typeof v === 'string' && spec.options.some((o) => o.value === v) ? v : spec.default;
}

/** All settings of a script, stored values over defaults. */
export function motionValues(script: MotionScript, values: Record<string, unknown> | undefined): Record<string, number | boolean | string> {
  return Object.fromEntries(script.settings.map((s) => [s.key, motionSettingValue(script, values, s.key)]));
}
