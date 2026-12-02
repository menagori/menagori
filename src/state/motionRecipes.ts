// Runs a motion recipe (core/motionRecipes.ts) from the Motion menu: on a copy of the project, on
// the Motion tool's layers and stretch of time, then one undo step. Polish steps run through
// state/polish.ts (custom scripts in their sandbox). Ask steps wait for the user
// (`EditorState.recipeAsk`, ui/RecipeAsk.tsx): what the steps before them made is shown for real
// as a gesture (like Grow / shrink), so Continue still ends in one undo step and Cancel puts
// everything back. See docs/motion-scripts.md → Recipes.

import { motionRecipe, runRecipeOn, usesPhysics } from '../core/motionRecipes';
import type { AskAnswer, AskRunner, MotionRecipe } from '../core/motionRecipes';
import { recipePreviewSvg, sampleProject, selectionProject } from '../core/recipePreview';
import { layerBoxes } from '../core/contentBox';
import { toInputView } from '../core/generators';
import type { Project } from '../core/types';
import { beginGesture, edit, getState, setPhase, setUi, showToast, undo } from './store';
import { motionScope } from './motion';
import { polishStepOn } from './polish';
import { ensurePhysics } from './physics';

let running = false;

/** Said when recipes can't run on the scope chosen (Whole animation). */
export const RECIPES_NEED_LAYERS = 'Recipes work on layers you choose: Selection (from the playhead) or a Range dragged in the timeline.';
let waiting: ((a: AskAnswer | null) => void) | null = null;

/** Answers the open ask step (null: cancel the recipe). */
export function answerRecipeAsk(answer: AskAnswer | null): void {
  const w = waiting;
  waiting = null;
  setUi({ recipeAsk: null });
  w?.(answer);
}

/** The answer so far, while the user works on it (settings typed in, the point, the line). */
export function draftRecipeAsk(patch: Partial<NonNullable<ReturnType<typeof getState>['recipeAsk']>>): void {
  const a = getState().recipeAsk;
  if (a) setUi({ recipeAsk: { ...a, ...patch } });
}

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
      if (req.ask === 'layers') setUi({ selectedIds: req.layers, selectedId: req.layers[req.layers.length - 1] ?? null });
      setUi({ recipeAsk: { recipe: recipe.name, req, values: {} } });
      const a = await new Promise<AskAnswer | null>((ok) => { waiting = ok; });
      if (a && changedMeanwhile()) { showToast(`${recipe.name}: the drawing changed while it waited. Run it again.`); return null; }
      return a;
    };
    // The user's own keys (generators write their results again after the edit).
    const copy = structuredClone(s.project);
    toInputView(copy);
    const r = await runRecipeOn(copy, recipe, scope, polishStepOn, ask);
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
    if (waiting) answerRecipeAsk(null);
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
