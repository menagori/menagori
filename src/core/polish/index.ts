// The polish scripts, in the order the Polish tool lists them.

import type { PolishScript } from './types';
import { closeCorners, joinEnds, meetAtPoint } from './endScripts';
import { removeDuplicates } from './duplicates';
import { cleanUp, removeBeziers, roundCorners, sharpenCorners, straighten } from './pointScripts';
import { linesArcs, smooth } from './refitScripts';

export const POLISH_SCRIPTS: PolishScript[] = [
  closeCorners, meetAtPoint, joinEnds, removeDuplicates, cleanUp,
  smooth, linesArcs, straighten, removeBeziers, roundCorners, sharpenCorners,
];

export const polishScript = (id: string): PolishScript | undefined => POLISH_SCRIPTS.find((s) => s.id === id);

export type { PolishScript, PolishInput, PolishResult, PolishTarget, Lasso, SettingSpec } from './types';
export { settingValue } from './types';
