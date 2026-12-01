// Record in the Motion menu: the motion scripts, polish scripts and physics commands run while it
// is on become the steps of a motion recipe, with select steps between them where a step worked on
// other layers than the recipe would (core/motionRecipeFiles.ts `recordStep`).

import { newRecorder, recordStep } from '../core/motionRecipeFiles';
import type { MotionRecipeStep } from '../core/motionRecipes';
import { getState, setUi, showToast } from './store';

/** Starts recording, or stops and gives back the steps (null when it was starting). */
export function toggleMotionRecording(): MotionRecipeStep[] | null {
  const rec = getState().motionRecording;
  if (rec) { setUi({ motionRecording: null }); return rec.steps; }
  setUi({ motionRecording: newRecorder() });
  showToast('Recording: the motion scripts, polish scripts and physics you use now become steps. Press Stop in the Motion menu to save them as a recipe.');
  return null;
}

/** Called after a step ran on `ids` and made `made`: it joins the recording, if one is on. */
export function noteMotionStep(step: MotionRecipeStep, ids: string[], made: string[] = []): void {
  const s = getState();
  if (!s.motionRecording) return;
  const { rec, guessed } = recordStep(s.motionRecording, step, ids, made, s.project, s.time);
  setUi({ motionRecording: rec });
  if (guessed) showToast('Recorded. The layers for this step are a guess: check its Select step in Settings → Motion recipes.');
}
