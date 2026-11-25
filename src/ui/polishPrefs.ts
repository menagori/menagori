// The Polish menu's layout (groups, order, hidden scripts), what was used recently, the user's
// recipes and custom scripts.
// App-wide, saved on this device (localStorage: all are small; custom scripts are loaded here
// first so the layout never drops them). The logic is in core/polish/recipes.ts and validate.ts.

import { useSyncExternalStore } from 'react';
import { DEFAULT_GROUPS, POLISH_SCRIPTS, getCustomScripts, setCustomScripts } from '../core/polish';
import type { PolishScript, SettingSpec } from '../core/polish';
import { CUSTOM_PREFIX, checkCode, cleanSettings, scriptFromFile, scriptToFile } from '../core/polish/validate';
import { describeInSandbox, forgetSandbox } from '../state/scriptSandbox';
import { activeLasso, onPolishRun, polishScope, polishValues, runPolish, runRecipe } from '../state/polish';
import { MAX_POLISH_TOOLS, addPolishTool, polishToolKey, removePolishToolsFor } from '../state/polishTools';
import { isRecipeId } from '../core/polish/recipes';
import { polishScript } from '../core/polish';
import { RECIPE_PREFIX, defaultLayout, fitLayout, fitRecent, moveItem, pushRecent, recipeFromFile, recipeToFile } from '../core/polish/recipes';
import type { PolishLayout, PolishRecipe, RecipeStep } from '../core/polish/recipes';
import { newId } from '../core/ids';
import { setUi, showToast } from '../state/store';
import { downloadBlob } from './exporter';

const LAYOUT_KEY = 'velori.ui.polishLayout.v1';
const RECIPES_KEY = 'velori.polishRecipes.v1';
const SCRIPTS_KEY = 'velori.polishScripts.v1';
const RECENT_KEY = 'velori.ui.polishRecent.v1';
const OPEN_KEY = 'velori.ui.polishOpenGroups.v1';

const scriptIds = () => [...POLISH_SCRIPTS.map((s) => s.id), ...getCustomScripts().map((s) => s.id)];

function load<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; }
}
function save(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

const okRecipe = (r: unknown): r is PolishRecipe => !!r && typeof (r as PolishRecipe).id === 'string' && (r as PolishRecipe).id.startsWith(RECIPE_PREFIX) && typeof (r as PolishRecipe).name === 'string' && Array.isArray((r as PolishRecipe).steps);
let recipes: PolishRecipe[] = (load<unknown[]>(RECIPES_KEY) ?? []).filter(okRecipe);

/** A custom script as stored. */
export interface StoredScript { id: string; name: string; tip: string; code: string; settings: SettingSpec[]; approved: boolean; imported?: boolean }
const okScript = (x: unknown): x is StoredScript => { const s = x as StoredScript; return !!s && typeof s.id === 'string' && s.id.startsWith(CUSTOM_PREFIX) && typeof s.name === 'string' && typeof s.code === 'string'; };
let scripts: StoredScript[] = (load<unknown[]>(SCRIPTS_KEY) ?? []).filter(okScript).map((s) => ({ ...s, tip: s.tip ?? '', settings: cleanSettings(s.settings), approved: s.approved === true }));
const asPolishScript = (s: StoredScript): PolishScript => ({
  id: s.id, name: s.name, tip: s.tip, settings: s.settings,
  run: () => { throw new Error('Custom scripts run in their sandbox (state/polish.ts runCustom).'); },
  custom: { code: s.code, approved: s.approved, ...(s.imported ? { imported: true } : {}) },
});
setCustomScripts(scripts.map(asPolishScript));
const storedLayout = load<PolishLayout>(LAYOUT_KEY);
let layout: PolishLayout = fit(storedLayout && Array.isArray(storedLayout.groups) && Array.isArray(storedLayout.hidden) ? storedLayout : defaultLayout(DEFAULT_GROUPS));

function fit(l: PolishLayout): PolishLayout {
  return fitLayout(l, DEFAULT_GROUPS, scriptIds(), recipes.map((r) => r.id));
}

/** The last scripts and recipes run (newest first) and whether the menu lists them on top. */
export interface PolishRecent { on: boolean; ids: string[] }
const storedRecent = load<PolishRecent>(RECENT_KEY);
let recent: PolishRecent = {
  on: storedRecent?.on !== false,
  ids: fitRecent(Array.isArray(storedRecent?.ids) ? storedRecent.ids.filter((x): x is string => typeof x === 'string') : [], [...scriptIds(), ...recipes.map((r) => r.id)]),
};

// The menu's open groups (null: the default, see openGroupIds). Groups that are gone just don't match.
const storedOpen = load<unknown>(OPEN_KEY);
let openGroups: string[] | null = Array.isArray(storedOpen) ? storedOpen.filter((x): x is string => typeof x === 'string') : null;

let snapshot = { layout, recipes, scripts, recent, openGroups };
const listeners = new Set<() => void>();
function changed(): void {
  setCustomScripts(scripts.map(asPolishScript));
  layout = fit(layout);
  recent = { ...recent, ids: fitRecent(recent.ids, [...scriptIds(), ...recipes.map((r) => r.id)]) };
  snapshot = { layout, recipes, scripts, recent, openGroups };
  save(LAYOUT_KEY, layout);
  save(RECENT_KEY, recent);
  if (openGroups) save(OPEN_KEY, openGroups);
  save(RECIPES_KEY, recipes);
  save(SCRIPTS_KEY, scripts);
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The layout (fitted to the scripts and recipes there are), the recipes and the custom scripts. */
export const usePolishPrefs = () => useSyncExternalStore(subscribe, () => snapshot);
export const getRecipe = (id: string): PolishRecipe | undefined => recipes.find((r) => r.id === id);

/** Which of the menu's groups are open (saved on this device). */
export function setOpenGroups(ids: string[]): void { openGroups = ids; changed(); }

/** Shows or hides the Recent group at the top of the Polish menu. */
export function setShowRecent(on: boolean): void { recent = { ...recent, on }; changed(); }
onPolishRun((id) => { recent = { ...recent, ids: pushRecent(recent.ids, id) }; changed(); });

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
  removePolishToolsFor(id);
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

// ---------- Custom scripts ----------

export const getStoredScript = (id: string): StoredScript | undefined => scripts.find((s) => s.id === id);

/** What a new script starts as: a working example to change. */
export const SCRIPT_TEMPLATE = `// A custom polish script. Velori calls run(input, h) with the lines the
// lasso (or selection, or whole drawing) touches and uses what it returns.
//   input.targets: [{ id, shape: { points: [{ x, y, in?, out? }], closed }, style, kind }]
//   input.values:  your settings below, by key
//   input.unit:    drawing units per screen pixel (settings in px are on screen)
//   input.lasso:   h.inside(input.lasso, point) says if a point is inside
//   input.area:    { x, y, width, height } round the lasso (or the selection, or the artboard)
//   h: dist, add, sub, scale, lerp, len, norm, angle, rotate, round, inside,
//      flatten(shape, step), length(shape), bounds(points), simplify(points, tol),
//      smooth(points, passes, closed), toShape(points, closed),
//      circle(centre, r), rect(x, y, w, h), polygon(centre, r, sides, inner?), result()
// Return { changed: [{ id, shape }], removed: [id], added: [{ shape, style?, from?, group? }], note? }.
//   added: new shapes. With from: id they look like that layer; without, use
//   style: { fill, stroke, strokeWidth }. The same group name puts them in one new group.
// A line needs 2 points or more, a closed shape 3; to delete a layer put its id in removed.

const settings = [
  { key: 'tol', label: 'Tolerance', kind: 'number', unit: 'px', min: 0.5, max: 20, step: 0.5, default: 3,
    tip: 'How far a line may move: small keeps detail, large makes it simpler' },
];

function run(input, h) {
  const out = h.result();
  const tol = input.values.tol * input.unit;
  for (const t of input.targets) {
    if (t.kind === 'text' || t.shape.points.length < 3) continue;
    const shape = h.toShape(h.simplify(h.flatten(t.shape, tol / 2), tol), t.shape.closed);
    // Too small to keep its form (or no change): leave it as it is.
    if (shape.points.length < (shape.closed ? 3 : 2) || shape.points.length >= t.shape.points.length) continue;
    out.changed.push({ id: t.id, shape });
  }
  out.note = 'Simplified ' + out.changed.length + ' lines.';
  return out;
}
`;

export type SaveScriptResult = { ok: true; id: string } | { ok: false; error: string; line?: number };

/**
 * Saves a script (new when `id` is missing): the code is checked and loaded in the sandbox to read
 * its settings. Saving your own code approves it to run.
 */
export async function saveCustomScript(draft: { id?: string; name: string; tip: string; code: string }): Promise<SaveScriptResult> {
  const bad = checkCode(draft.code);
  if (bad) return { ok: false, error: bad };
  const id = draft.id ?? `${CUSTOM_PREFIX}${newId('s')}`;
  const d = await describeInSandbox(id, draft.code);
  if (!d.ok) return { ok: false, error: d.error, line: d.line };
  if (!d.value.hasRun) return { ok: false, error: 'The script needs a function run(input, h).' };
  const was = scripts.find((s) => s.id === id);
  const entry: StoredScript = { id, name: draft.name.trim().slice(0, 60) || 'My script', tip: draft.tip.trim().slice(0, 200), code: draft.code, settings: cleanSettings(d.value.settings), approved: true, ...(was?.imported ? { imported: true } : {}) };
  scripts = scripts.some((s) => s.id === id) ? scripts.map((s) => (s.id === id ? entry : s)) : [...scripts, entry];
  changed();
  return { ok: true, id };
}

/** Lets an imported script run (after its code was shown). */
export async function approveCustomScript(id: string): Promise<SaveScriptResult> {
  const s = getStoredScript(id);
  if (!s) return { ok: false, error: 'That script is gone.' };
  return saveCustomScript({ id, name: s.name, tip: s.tip, code: s.code });
}

export function deleteCustomScript(id: string): void {
  removePolishToolsFor(id);
  scripts = scripts.filter((s) => s.id !== id);
  forgetSandbox(id);
  changed();
}

export function exportCustomScript(s: StoredScript): void {
  downloadBlob(new Blob([scriptToFile(s)], { type: 'application/json' }), `${s.name.replace(/[^\w\- ]+/g, '').trim() || 'script'}.velori-script.json`);
}

/** Reads a .velori-script.json: added (not allowed to run yet) and opened in the editor, which shows the code and asks. */
export async function importScriptFile(file: File): Promise<void> {
  let text = '';
  try { text = await file.text(); } catch { showToast(`Could not read ${file.name}.`, 'error'); return; }
  const got = scriptFromFile(text);
  if (!got) { showToast(`${file.name} is not a Velori script.`, 'error'); return; }
  const entry: StoredScript = { id: `${CUSTOM_PREFIX}${newId('s')}`, name: got.name, tip: got.tip, code: got.code, settings: [], approved: false, imported: true };
  scripts = [...scripts, entry];
  changed();
  setUi({ scriptEditor: entry.id, polishMenu: false });
}

/** A file from Import… in the Polish menu: a script or a recipe. */
export async function importPolishFile(file: File): Promise<void> {
  if (/\.velori-script\.json$/i.test(file.name)) { await importScriptFile(file); return; }
  let tag = false;
  try { tag = /"velori-script"\s*:/.test(await file.text()); } catch { /* read again below */ }
  await (tag ? importScriptFile(file) : importRecipeFile(file));
}

// ---------- Running by id, and polish tools ----------

/** Runs a script or recipe by id on the lasso / selection / whole drawing. */
export function runPolishItem(id: string): void {
  if (!activeLasso()) { showToast('Drag a lasso round what to polish first.'); return; }
  const r = isRecipeId(id) ? getRecipe(id) : undefined;
  if (r) runRecipe(r);
  else if (polishScript(id)) runPolish(id);
  else showToast('That script or recipe is gone.');
}

/** Whether a script or recipe can become a tool (not an untrusted import, not an empty recipe). */
export function canMakeTool(id: string): boolean {
  if (isRecipeId(id)) return !!getRecipe(id)?.steps.length;
  const sc = polishScript(id);
  return !!sc && (!sc.custom || sc.custom.approved);
}

/** Makes a script or recipe a tool of its own, with the settings and scope it has now. */
export function makePolishTool(id: string): void {
  const name = isRecipeId(id) ? getRecipe(id)?.name : polishScript(id)?.name;
  if (!name || !canMakeTool(id)) return;
  const t = addPolishTool(id, name, isRecipeId(id) ? {} : { ...polishValues(id) }, polishScope());
  if (!t) { showToast(`There are ${MAX_POLISH_TOOLS} polish tools already: remove one in Settings → Polish scripts.`, 'error'); return; }
  showToast(`“${t.name}” is a tool now (${polishToolKey(t.id)}), in the toolbar after Polish.`);
}
