// Runs a motion recipe (core/motionRecipes.ts) from the Motion menu: on a copy of the project, on
// the Motion tool's layers and stretch of time, then one undo step. Polish steps run through
// state/polish.ts (custom scripts in their sandbox). Ask steps wait for the user
// (`EditorState.recipeAsk`, ui/RecipeAsk.tsx): what the steps before them made is shown for real
// as a gesture (like Grow / shrink), so Continue still ends in one undo step and Cancel puts
// everything back. See docs/motion-scripts.md → Recipes.

import { runMotionOn } from './motion';
import { motionRecipe, runRecipeOn, usesPhysics } from '../core/motionRecipes';
import type { AskRunner, MotionRecipe } from '../core/motionRecipes';
import { recipePreviewSvg, sampleProject, selectionProject } from '../core/recipePreview';
import { layerBoxes } from '../core/contentBox';
import { toInputView } from '../core/generators';
import type { Project } from '../core/types';
import { beginGesture, edit, getState, setPhase, setUi, showToast, undo } from './store';
import { motionScope } from './motion';
import { polishStepOn } from './polish';
import { ensurePhysics } from './physics';
import { answerRecipeAsk, askUser, asking } from './asking';

let running = false;

/** Said when recipes can't run on the scope chosen (Whole animation). */
export const RECIPES_NEED_LAYERS = 'Recipes work on layers you choose: Selection (from the playhead) or a Range dragged in the timeline.';
// The questions themselves: state/asking.ts (also used by polish scripts' asks).
export { answerRecipeAsk, draftRecipeAsk } from './asking';

/** Puts a recipe's copy into the editor's project (inside an edit). */
const putIn = (copy: Project) => (p: Project) => {
  p.nodes = structuredClone(copy.nodes); p.duration = copy.duration; p.mode = copy.mode;
  // Physics steps change the world (a generator) and may add a floor or walls (solid guides).
  if (copy.generators) p.generators = structuredClone(copy.generators); else delete p.generators;
  if (copy.guides) p.guides = structuredClone(copy.guides); else delete p.guides;
};

/** Runs a recipe: one undo step, then the layers it ended on are selected. */
export async function runMotionRecipe(id: string): Promise<void> {
  const recipe = motionRecipe(id);
  if (!recipe || running) return;
  const s = getState();
  const kind = s.toolOptions.motionScope ?? 'range';
  // Whole animation is every layer that already moves: never a still logo, and Shatter would cut them all.
  if (kind === 'all') { showToast(RECIPES_NEED_LAYERS); return; }
  const found = motionScope(s);
  if ('none' in found) { showToast(found.none); return; }
  // A range starts where it was dragged; the selection at the playhead (the animation grows if a step runs past its end).
  const scope = kind === 'range' ? found : { ids: found.ids, start: s.time, end: Math.max(found.end, s.time) };
  setUi({ motionMenu: null, motionPreview: null });
  running = true;
  const label = `Recipe: ${recipe.name}`;
  // In History: its steps, so they can go into a recipe of your own.
  const meta = { kind: 'motion' as const, steps: structuredClone(recipe.steps) };
  const physics = usesPhysics(recipe);
  // Shown while asking: a gesture (one undo step in the end), and what the project is now.
  let gesture = false, expected = s.project;
  const changedMeanwhile = () => getState().project !== expected || getState().time !== s.time;
  const giveUp = (msg?: string) => { if (gesture) undo(); if (msg) showToast(msg); };
  try {
    if (physics) await ensurePhysics();
    const ask: AskRunner = async (req, shown) => {
      if (changedMeanwhile()) return null;
      if (shown) {
        if (!gesture) { beginGesture(label, meta); gesture = true; }
        edit(putIn(shown), { history: false });
        expected = getState().project;
      }
      const a = await askUser(recipe.name, req);
      if (a && changedMeanwhile()) { showToast(`${recipe.name}: the drawing changed while it waited. Run it again.`); return null; }
      return a;
    };
    // The user's own keys (generators write their results again after the edit).
    const copy = structuredClone(s.project);
    toInputView(copy);
    const r = await runRecipeOn(copy, recipe, scope, polishStepOn, ask, runMotionOn);
    if (!r.ok) { giveUp(r.cancelled ? undefined : `${recipe.name}: ${r.error}`); return; }
    if (changedMeanwhile()) { giveUp(`${recipe.name}: the drawing changed while it ran. Run it again.`); return; }
    if (physics) {
      // The engine works the motion out when the edit goes in (it can take a moment with many pieces).
      showToast(`${recipe.name}: working out the physics…`);
      await new Promise((ok) => setTimeout(ok, 30));
      if (changedMeanwhile()) { giveUp(`${recipe.name}: the drawing changed while it ran. Run it again.`); return; }
    }
    if (gesture) edit(putIn(copy), { history: false });
    else edit(putIn(copy), { label, meta });
    if (r.animated) setPhase('animate');
    setUi({ selectedIds: r.layers, selectedId: r.layers[r.layers.length - 1] ?? null });
    const extra = [r.animated ? 'It is an animation now.' : '', r.longer ? `The animation is ${Math.round(r.longer * 10) / 10} s long now.` : ''].filter(Boolean).join(' ');
    showToast(`${recipe.name} done${r.notes.length ? `: ${r.notes.join(' ')}` : '.'}${extra ? ` ${extra}` : ''}${physics ? ' Press Play to see it; the pieces are physical, so Physics in Properties changes how they move.' : ''}`);
  } finally {
    running = false;
    if (asking()) answerRecipeAsk(null);
  }
}

/**
 * A preview picture for a recipe: run in memory on a copy of the selected layers (moved onto an
 * artboard just round them), or on the sample logo when nothing is selected, with fixed answers to
 * its ask steps. Nothing in the project changes.
 */
export async function makeRecipePreview(recipe: MotionRecipe): Promise<{ svg: string } | { error: string }> {
  if (usesPhysics(recipe)) await ensurePhysics();
  const s = getState();
  let project = sampleProject();
  if (s.selectedIds.length) {
    const boxes = layerBoxes(s.project, s.time);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of s.selectedIds) { const b = boxes.get(id); if (b) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); } }
    if (x0 <= x1) project = selectionProject(s.project, s.selectedIds, { x0, y0, x1, y1 });
  }
  return recipePreviewSvg(recipe, project, polishStepOn);
}
