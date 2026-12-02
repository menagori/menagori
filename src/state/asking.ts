// Asking the user something in the middle of a run: a motion recipe's ask steps and polish
// scripts' named asks (core/polish/asks.ts). One question at a time in `EditorState.recipeAsk`,
// drawn by ui/RecipeAsk.tsx (the panel and the layer over the canvas); `askUser` waits for the
// answer, `answerRecipeAsk` gives it (null: cancelled).

import type { AskAnswer, AskRequest } from '../core/motionRecipes';
import { getState, setUi } from './store';

let waiting: ((a: AskAnswer | null) => void) | null = null;

/** Shows a question under `title` and waits for its answer (null: cancelled). A question still open is cancelled first. */
export function askUser(title: string, req: AskRequest): Promise<AskAnswer | null> {
  if (waiting) answerRecipeAsk(null);
  // A layers ask starts with the layers being worked on chosen.
  setUi({ recipeAsk: { recipe: title, req, values: {}, ...(req.ask === 'layers' ? { layers: [...req.layers] } : {}) } });
  return new Promise((ok) => { waiting = ok; });
}

/** Answers the open question (null: cancel). */
export function answerRecipeAsk(answer: AskAnswer | null): void {
  const w = waiting;
  waiting = null;
  setUi({ recipeAsk: null });
  w?.(answer);
}

/** The answer so far, while the user works on it (settings typed in, points, lines, layers). */
export function draftRecipeAsk(patch: Partial<NonNullable<ReturnType<typeof getState>['recipeAsk']>>): void {
  const a = getState().recipeAsk;
  if (a) setUi({ recipeAsk: { ...a, ...patch } });
}

/** True while a question waits. */
export const asking = (): boolean => !!waiting;
