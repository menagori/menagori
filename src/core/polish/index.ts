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

export const POLISH_SCRIPTS: PolishScript[] = [
  closeCorners, meetAtPoint, mergePoints, joinEnds, removeDuplicates, cleanUp,
  smooth, linesArcs, straighten, snapAngles, removeBeziers, roundCorners, sharpenCorners, radiusToArcsScript, arcsToRadiusScript, outlineStrokes,
  // For plotters:
  hatchFills, removeHidden, singleStrokeText, plotOrder,
  // For cutters:
  cutoutText, addBridges,
];

/** The scripts that prepare a drawing for a pen plotter (listed under "For plotters"). */
export const PLOTTER_SCRIPTS = new Set(['hatch', 'hidden', 'text', 'order']);

/** The scripts that prepare a drawing for a cutter (listed under "For cutters"). */
export const CUTTER_SCRIPTS = new Set(['cutout', 'bridges']);

export const polishScript = (id: string): PolishScript | undefined => POLISH_SCRIPTS.find((s) => s.id === id);

export type { PolishScript, PolishInput, PolishResult, PolishTarget, Lasso, SettingSpec, TargetStyle } from './types';
export { settingValue } from './types';
