// The Polish menu's layout (groups, order, hidden scripts) and the user's recipes. App-wide, saved
// on this device (localStorage: both are small). The logic is in core/polish/recipes.ts.

import { useSyncExternalStore } from 'react';
import { DEFAULT_GROUPS, POLISH_SCRIPTS } from '../core/polish';
import { RECIPE_PREFIX, defaultLayout, fitLayout, moveItem, recipeFromFile, recipeToFile } from '../core/polish/recipes';
import type { PolishLayout, PolishRecipe, RecipeStep } from '../core/polish/recipes';
import { newId } from '../core/ids';
import { showToast } from '../state/store';
import { downloadBlob } from './exporter';

const LAYOUT_KEY = 'velori.ui.polishLayout.v1';
const RECIPES_KEY = 'velori.polishRecipes.v1';

const scriptIds = () => POLISH_SCRIPTS.map((s) => s.id);

function load<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; }
}
function save(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

const okRecipe = (r: unknown): r is PolishRecipe => !!r && typeof (r as PolishRecipe).id === 'string' && (r as PolishRecipe).id.startsWith(RECIPE_PREFIX) && typeof (r as PolishRecipe).name === 'string' && Array.isArray((r as PolishRecipe).steps);
let recipes: PolishRecipe[] = (load<unknown[]>(RECIPES_KEY) ?? []).filter(okRecipe);
const storedLayout = load<PolishLayout>(LAYOUT_KEY);
let layout: PolishLayout = fit(storedLayout && Array.isArray(storedLayout.groups) && Array.isArray(storedLayout.hidden) ? storedLayout : defaultLayout(DEFAULT_GROUPS));

function fit(l: PolishLayout): PolishLayout {
  return fitLayout(l, DEFAULT_GROUPS, scriptIds(), recipes.map((r) => r.id));
}

let snapshot = { layout, recipes };
const listeners = new Set<() => void>();
function changed(): void {
  layout = fit(layout);
  snapshot = { layout, recipes };
  save(LAYOUT_KEY, layout);
  save(RECIPES_KEY, recipes);
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The layout (fitted to the scripts and recipes there are) and the recipes. */
export const usePolishPrefs = () => useSyncExternalStore(subscribe, () => snapshot);
export const getRecipe = (id: string): PolishRecipe | undefined => recipes.find((r) => r.id === id);

export function setPolishLayout(next: PolishLayout): void { layout = next; changed(); }
export function resetPolishLayout(): void { layout = defaultLayout(DEFAULT_GROUPS); changed(); }

/** Saves a new recipe (into My recipes, or `group`) and returns it. */
export function addRecipe(name: string, steps: RecipeStep[], group?: string): PolishRecipe {
  const r: PolishRecipe = { id: `${RECIPE_PREFIX}${newId('r')}`, name: name.trim() || 'Recipe', steps: structuredClone(steps) };
  recipes = [...recipes, r];
  layout = fit(layout);
  if (group) layout = moveItem(layout, r.id, group);
  changed();
  return r;
}

export function updateRecipe(id: string, patch: Partial<Omit<PolishRecipe, 'id'>>): void {
  recipes = recipes.map((r) => (r.id === id ? { ...r, ...patch, name: (patch.name ?? r.name).trim() || r.name } : r));
  changed();
}

export function deleteRecipe(id: string): void {
  recipes = recipes.filter((r) => r.id !== id);
  changed();
}

/** Downloads a recipe as a .velori-recipe.json file (script names and settings only). */
export function exportRecipe(r: PolishRecipe): void {
  downloadBlob(new Blob([recipeToFile(r)], { type: 'application/json' }), `${r.name.replace(/[^\w\- ]+/g, '').trim() || 'recipe'}.velori-recipe.json`);
}

/** Reads a recipe file and adds it to My recipes. */
export async function importRecipeFile(file: File): Promise<void> {
  let text = '';
  try { text = await file.text(); } catch { showToast(`Could not read ${file.name}.`, 'error'); return; }
  const got = recipeFromFile(text, scriptIds(), `${RECIPE_PREFIX}${newId('r')}`);
  if (!got) { showToast(`${file.name} is not a Velori recipe.`, 'error'); return; }
  recipes = [...recipes, got.recipe];
  changed();
  const skipped = got.unknown.length ? ` Left out (this Velori doesn't have them): ${[...new Set(got.unknown)].join(', ')}.` : '';
  showToast(`Recipe “${got.recipe.name}” added to the Polish menu.${skipped}`);
}
