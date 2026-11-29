// The built-in motion scripts and the Motion menu's groups (docs/motion-scripts.md).

import { onTwos, overshoot, smoothMotion, stagger } from './scripts';
import type { MotionScript } from './types';

export const MOTION_SCRIPTS: MotionScript[] = [smoothMotion, overshoot, onTwos, stagger];

/** The menu's groups, in order. */
export const MOTION_GROUPS: { id: string; name: string; items: string[] }[] = [
  { id: 'tidy', name: 'Tidy up', items: ['smooth'] },
  { id: 'alive', name: 'Feel alive', items: ['overshoot', 'on-twos'] },
  { id: 'many', name: 'Many layers', items: ['stagger'] },
];

export const motionScript = (id: string): MotionScript | undefined => MOTION_SCRIPTS.find((s) => s.id === id);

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
