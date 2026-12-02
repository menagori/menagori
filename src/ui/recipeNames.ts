// Motion recipe steps in plain words (the Motion menu and Settings → Motion recipes).

import { motionScript } from '../core/motionScripts/index';
import { polishScript } from '../core/polish';
import { knownRecipe, isRecipeId } from '../core/polish/recipes';
import { FORCES } from '../core/physics/presets';
import type { MotionRecipe, MotionRecipeStep } from '../core/motionRecipes';

const SOURCE = { made: 'what was made', changed: 'what changed', start: 'the layers you started with' } as const;

/** One step in plain words. */
export function stepName(st: MotionRecipeStep): string {
  if (st.kind === 'select') return `Select ${st.part ? `${st.invert ? 'all but ' : ''}the ${st.part} part of ` : ''}${SOURCE[st.what]}`;
  if (st.kind === 'polish') return (isRecipeId(st.script) ? `Recipe: ${knownRecipe(st.script)?.name ?? 'missing'}` : polishScript(st.script)?.name ?? st.script) + (st.line === 'asked' ? ' (along your lines)' : '');
  if (st.kind === 'ask') {
    if (st.ask === 'settings') return `You choose: ${st.fields.map((f) => f.label ?? f.key).join(', ') || 'nothing yet'}`;
    const what = st.ask === 'point' ? (st.many ? 'You click one or more points' : 'You click a point') : st.ask === 'line' ? (st.many ? 'You draw one or more lines' : 'You draw a line') : 'You click layers';
    return st.key ? `${what} (“${st.key}”)` : what;
  }
  if (st.kind === 'physics') {
    if (st.op === 'body') return st.values?.start === 'never' ? 'Make solid' : st.stagger ? 'Make physical, one after another' : 'Make physical';
    if (st.op === 'force') return `Force point: ${FORCES.find((f) => f.id === st.preset)?.label ?? st.preset}${st.where === 'asked' ? ' (at your point)' : st.where && typeof st.where === 'object' && 'asked' in st.where ? ` (at “${st.where.asked}”)` : ''}`;
    const w = st.values;
    return `Physics: ${[w.backwards ? 'backwards' : '', w.gravity === 0 ? 'no gravity' : w.gravity !== undefined ? `gravity ${w.gravity}` : '', w.floor ? 'floor' : '', w.walls ? 'walls' : '', w.length ? `${w.length} s` : ''].filter(Boolean).join(', ') || 'world'}`;
  }
  return motionScript(st.script)?.name ?? st.script;
}

/** A recipe's steps in plain words: “Shatter → Burst”. */
export const stepNames = (r: MotionRecipe): string => r.steps.map(stepName).join(' → ');
