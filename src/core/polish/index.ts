// The polish scripts, in the order the Polish tool lists them.

import type { PolishScript } from './types';
import { closeCorners, joinEnds, meetAtPoint } from './endScripts';
import { removeDuplicates } from './duplicates';
import { cleanUp, removeBeziers, roundCorners, sharpenCorners, straighten } from './pointScripts';
import { linesArcs, smooth } from './refitScripts';
import { hatchFills, plotOrder, removeHidden, singleStrokeText } from './plotScripts';
import { arcsToRadiusScript, radiusToArcsScript } from './arcScripts';
import { outlineStrokes } from './outlineScripts';
import { snapAngles } from './angleScripts';
import { mergePoints } from './mergeScripts';
import { addBridges, cutoutText } from './cutScripts';
import { PATTERN_SCRIPTS } from './patternScripts';
import { shatter, slice } from './shatterScripts';

export const POLISH_SCRIPTS: PolishScript[] = [
  closeCorners, meetAtPoint, mergePoints, joinEnds, removeDuplicates, cleanUp,
  smooth, linesArcs, straighten, snapAngles, removeBeziers, roundCorners, sharpenCorners, radiusToArcsScript, arcsToRadiusScript, outlineStrokes,
  // For plotters:
  hatchFills, removeHidden, singleStrokeText, plotOrder,
  // For cutters:
  cutoutText, addBridges,
  // Patterns (they make new shapes):
  ...PATTERN_SCRIPTS,
  // Break apart:
  shatter, slice,
];

/** The Polish menu's built-in groups (a user's layout starts as these: core/polish/recipes.ts). */
export const DEFAULT_GROUPS: { id: string; name: string; items: string[] }[] = [
  { id: 'tidy', name: 'Tidy up', items: [closeCorners, meetAtPoint, mergePoints, joinEnds, removeDuplicates, cleanUp].map((s) => s.id) },
  { id: 'lines', name: 'Lines and curves', items: [smooth, linesArcs, straighten, snapAngles, removeBeziers, roundCorners, sharpenCorners, radiusToArcsScript, arcsToRadiusScript, outlineStrokes].map((s) => s.id) },
  { id: 'plotter', name: 'For plotters', items: [hatchFills, removeHidden, singleStrokeText, plotOrder].map((s) => s.id) },
  { id: 'cutter', name: 'For cutters', items: [cutoutText, addBridges].map((s) => s.id) },
  { id: 'patterns', name: 'Patterns', items: PATTERN_SCRIPTS.map((s) => s.id) },
  { id: 'break', name: 'Break apart', items: [shatter.id, slice.id] },
  { id: 'recipes', name: 'My recipes', items: [] },
];

/** The scripts that prepare a drawing for a pen plotter (listed under "For plotters"). */
export const PLOTTER_SCRIPTS = new Set(['hatch', 'hidden', 'text', 'order']);

/** The scripts that prepare a drawing for a cutter (listed under "For cutters"). */
export const CUTTER_SCRIPTS = new Set(['cutout', 'bridges']);

let customScripts: PolishScript[] = [];
/** The user's custom scripts (set by the app when they load or change; see ui/customScripts.ts). */
export function setCustomScripts(list: PolishScript[]): void { customScripts = list; }
export const getCustomScripts = (): PolishScript[] => customScripts;

/** A built-in or custom script by id. */
export const polishScript = (id: string): PolishScript | undefined => POLISH_SCRIPTS.find((s) => s.id === id) ?? customScripts.find((s) => s.id === id);

export type { PolishScript, PolishInput, PolishResult, PolishTarget, Lasso, SettingSpec, TargetStyle } from './types';
export { settingValue } from './types';
