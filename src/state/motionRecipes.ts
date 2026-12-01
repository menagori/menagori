// Runs a motion recipe (core/motionRecipes.ts) from the Motion menu: on a copy of the project, on
// the Motion tool's layers and stretch of time, then one undo step. Polish steps run through
// state/polish.ts (custom scripts in their sandbox). See docs/motion-scripts.md → Recipes.

import { motionRecipe, runRecipeOn, usesPhysics } from '../core/motionRecipes';
import { toInputView } from '../core/generators';
import { edit, getState, setPhase, setUi, showToast } from './store';
import { motionScope } from './motion';
import { polishStepOn } from './polish';
import { ensurePhysics } from './physics';

let running = false;

/** Runs a recipe: one undo step, then the layers it ended on are selected. */
export async function runMotionRecipe(id: string): Promise<void> {
  const recipe = motionRecipe(id);
  if (!recipe || running) return;
  const s = getState();
  const scope = motionScope(s);
  if ('none' in scope) { showToast(scope.none); return; }
  setUi({ motionMenu: null, motionPreview: null });
  running = true;
  try {
    // The user's own keys (generators write their results again after the edit).
    const copy = structuredClone(s.project);
    toInputView(copy);
    const r = await runRecipeOn(copy, recipe, scope, polishStepOn);
    if (!r.ok) { showToast(`${recipe.name}: ${r.error}`); return; }
    if (getState().project !== s.project || getState().time !== s.time) { showToast(`${recipe.name}: the drawing changed while it ran. Run it again.`); return; }
    const physics = usesPhysics(recipe);
    if (physics) {
      // The engine works the motion out when the edit goes in (it can take a moment with many pieces).
      showToast(`${recipe.name}: working out the physics…`);
      await ensurePhysics();
      await new Promise((ok) => setTimeout(ok, 30));
      if (getState().project !== s.project) { showToast(`${recipe.name}: the drawing changed while it ran. Run it again.`); return; }
    }
    edit((p) => {
      p.nodes = copy.nodes; p.duration = copy.duration; p.mode = copy.mode;
      // Physics steps change the world (a generator) and may add a floor or walls (solid guides).
      if (copy.generators) p.generators = copy.generators; else delete p.generators;
      if (copy.guides) p.guides = copy.guides; else delete p.guides;
    }, { label: `Recipe: ${recipe.name}` });
    if (r.animated) setPhase('animate');
    setUi({ selectedIds: r.layers, selectedId: r.layers[r.layers.length - 1] ?? null });
    const extra = [r.animated ? 'It is an animation now.' : '', r.longer ? `The animation is ${Math.round(r.longer * 10) / 10} s long now.` : ''].filter(Boolean).join(' ');
    showToast(`${recipe.name} done${r.notes.length ? `: ${r.notes.join(' ')}` : '.'}${extra ? ` ${extra}` : ''}${physics ? ' Press Play to see it; the pieces are physical, so Physics in Properties changes how they move.' : ''}`);
  } finally {
    running = false;
  }
}
