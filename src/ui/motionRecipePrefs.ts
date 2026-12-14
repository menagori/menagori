// Your own motion recipes, saved on this device (localStorage `menagori.motionRecipes.v1`), told to
// core (`setMyMotionRecipes`) so the Motion menu and the runner find them. Add (from Record or
// History), duplicate a ready-made one, change, delete, share and import (.menagori-motion-recipe.json:
// custom polish scripts it uses come along and come in untrusted). See docs/motion-scripts.md → Recipes.

import { useSyncExternalStore } from 'react';
import { READY_MADE, setMyMotionRecipes } from '../core/motionRecipes';
import type { MotionRecipe, MotionRecipeStep } from '../core/motionRecipes';
import { MY_RECIPE_PREFIX, cleanMotionRecipe, motionRecipeFromFile, motionRecipeToFile } from '../core/motionRecipeFiles';
import type { SharedScript } from '../core/motionRecipeFiles';
import { CUSTOM_PREFIX } from '../core/polish/validate';
import { cleanPreviewSvg } from '../core/recipePreview';
import { newId } from '../core/ids';
import { showToast } from '../state/store';
import { downloadBlob } from './exporter';
import { getStoredScript, importSharedScript } from './polishPrefs';

const KEY = 'menagori.motionRecipes.v1';
const uid = () => newId('r');

function load(): MotionRecipe[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.map((r) => cleanMotionRecipe(r, uid)).filter((r): r is MotionRecipe => !!r) : [];
  } catch { return []; }
}

let mine: MotionRecipe[] = load();
setMyMotionRecipes(mine);
const listeners = new Set<() => void>();
function changed(): void {
  setMyMotionRecipes(mine);
  try { localStorage.setItem(KEY, JSON.stringify(mine)); } catch { /* storage unavailable */ }
  listeners.forEach((fn) => fn());
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useMyMotionRecipes = (): MotionRecipe[] => useSyncExternalStore(subscribe, () => mine);

/** A new recipe of your own (from Record, History or Duplicate). */
export function addMyRecipe(name: string, steps: MotionRecipeStep[], tip?: string): MotionRecipe {
  const r: MotionRecipe = { id: `${MY_RECIPE_PREFIX}${uid()}`, name: name.trim().slice(0, 60) || 'My recipe', ...(tip ? { tip } : {}), steps: structuredClone(steps) };
  mine = [...mine, r];
  changed();
  return r;
}

/**
 * Changes a recipe of your own. Name and tip are kept as typed (only shortened: trimming while
 * typing would eat spaces); steps are checked like stored ones.
 */
export function updateMyRecipe(id: string, patch: Partial<Omit<MotionRecipe, 'id'>>): void {
  mine = mine.map((r) => {
    if (r.id !== id) return r;
    const steps = patch.steps ? cleanMotionRecipe({ ...r, steps: patch.steps }, uid)?.steps ?? r.steps : r.steps;
    const name = patch.name !== undefined ? patch.name.slice(0, 60) : r.name;
    const tip = patch.tip !== undefined ? patch.tip.slice(0, 200) : r.tip;
    // The picture: a new one is checked; `preview: undefined` in the patch removes it.
    const preview = 'preview' in patch ? (patch.preview ? cleanPreviewSvg(patch.preview) ?? undefined : undefined) : r.preview;
    return { id, name, ...(tip ? { tip } : {}), steps, ...(preview ? { preview } : {}) };
  });
  changed();
}

export function deleteMyRecipe(id: string): void {
  mine = mine.filter((r) => r.id !== id);
  changed();
}

/** A copy of a recipe (ready-made or yours) to change. */
export function duplicateRecipe(r: MotionRecipe): MotionRecipe {
  const c = addMyRecipe(`${r.name} (my copy)`, r.steps, r.tip);
  if (r.preview) updateMyRecipe(c.id, { preview: r.preview });
  return c;
}

export const isReadyMade = (id: string): boolean => READY_MADE.some((r) => r.id === id);

/** Downloads a recipe as a .menagori-motion-recipe.json (with the code of your own polish and motion scripts it uses). */
export function exportMyRecipe(r: MotionRecipe): void {
  const scripts: SharedScript[] = [];
  for (const st of r.steps) {
    if ((st.kind !== 'polish' && st.kind !== 'motion' && st.kind !== undefined) || !('script' in st) || !st.script.startsWith(CUSTOM_PREFIX)) continue;
    const s = getStoredScript(st.script);
    if (s && !scripts.some((x) => x.id === s.id)) scripts.push({ id: s.id, name: s.name, tip: s.tip, code: s.code, ...(s.kind === 'motion' ? { kind: 'motion' as const } : {}) });
  }
  downloadBlob(new Blob([motionRecipeToFile(r, scripts)], { type: 'application/json' }), `${r.name.replace(/[^\w\- ]+/g, '').trim() || 'recipe'}.menagori-motion-recipe.json`);
}

/** Reads a .menagori-motion-recipe.json: the recipe is added; scripts it brings come in untrusted (run once you Trust them). */
export async function importMyRecipeFile(file: File): Promise<boolean> {
  let text = '';
  try { text = await file.text(); } catch { showToast(`Could not read ${file.name}.`, 'error'); return false; }
  const got = motionRecipeFromFile(text, uid);
  if (!got) { showToast(`${file.name} is not a menagori motion recipe.`, 'error'); return false; }
  // Each script gets an id here; the recipe's steps point to the new ids.
  const ids = new Map<string, string>();
  for (const s of got.scripts) ids.set(s.id, importSharedScript(s));
  const steps = got.recipe.steps.map((st) => ('script' in st && (st.kind === 'polish' || st.kind === 'motion' || st.kind === undefined) && ids.has(st.script) ? { ...st, script: ids.get(st.script)! } : st));
  mine = [...mine, { ...got.recipe, steps }];
  changed();
  showToast(`Recipe “${got.recipe.name}” is in the Motion menu under My recipes.${got.scripts.length ? ` It brought ${got.scripts.length} script${got.scripts.length === 1 ? '' : 's'}: read and Trust ${got.scripts.length === 1 ? 'it' : 'them'} in Settings (Polish scripts, or Motion scripts) before it runs.` : ''}`);
  return true;
}
