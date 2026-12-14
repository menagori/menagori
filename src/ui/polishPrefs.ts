// The Polish menu's layout (groups, order, hidden scripts), what was used recently, the user's
// recipes and custom scripts.
// App-wide, saved on this device (localStorage: all are small; custom scripts are loaded here
// first so the layout never drops them). The logic is in core/polish/recipes.ts and validate.ts.

import { useSyncExternalStore } from 'react';
import { DEFAULT_GROUPS, POLISH_SCRIPTS, getCustomScripts, setCustomScripts } from '../core/polish';
import { setCustomMotionScripts } from '../core/motionScripts/index';
import type { MotionScript } from '../core/motionScripts/types';
import type { PolishScript, SettingSpec } from '../core/polish';
import type { AskSpec } from '../core/polish/types';
import { CUSTOM_PREFIX, checkCode, cleanParts, cleanSettings, scriptFromFile, scriptToFile } from '../core/polish/validate';
import { cleanAsks } from '../core/polish/asks';
import { describeInSandbox, forgetSandbox } from '../state/scriptSandbox';
import { activeLasso, onPolishRun, polishScope, polishValues, runPolish, runRecipe } from '../state/polish';
import { MAX_POLISH_TOOLS, addPolishTool, polishToolKey, removePolishToolsFor } from '../state/polishTools';
import { isRecipeId } from '../core/polish/recipes';
import { polishScript } from '../core/polish';
import { RECIPE_PREFIX, defaultLayout, fitLayout, fitRecent, moveItem, pushRecent, recipeFromFile, recipeToFile, setKnownRecipes } from '../core/polish/recipes';
import type { PolishLayout, PolishRecipe, RecipeStep } from '../core/polish/recipes';
import { newId } from '../core/ids';
import { setUi, showToast } from '../state/store';
import { scriptsChanged } from '../state/liveScripts';
import { downloadBlob } from './exporter';

const LAYOUT_KEY = 'menagori.ui.polishLayout.v1';
const RECIPES_KEY = 'menagori.polishRecipes.v1';
const SCRIPTS_KEY = 'menagori.polishScripts.v1';
const RECENT_KEY = 'menagori.ui.polishRecent.v1';
const OPEN_KEY = 'menagori.ui.polishOpenGroups.v1';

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
/** `parts`: how it takes shapes with holes or several parts (its `const parts`), read when it is saved. */
/** `kind`: 'motion' for a custom motion script (the Motion menu's My scripts); missing: a polish script. */
export interface StoredScript { id: string; name: string; tip: string; code: string; settings: SettingSpec[]; approved: boolean; imported?: boolean; parts?: 'each' | 'whole'; asks?: AskSpec[]; kind?: 'motion' }
const okScript = (x: unknown): x is StoredScript => { const s = x as StoredScript; return !!s && typeof s.id === 'string' && s.id.startsWith(CUSTOM_PREFIX) && typeof s.name === 'string' && typeof s.code === 'string'; };
let scripts: StoredScript[] = (load<unknown[]>(SCRIPTS_KEY) ?? []).filter(okScript).map((s) => ({ ...s, tip: s.tip ?? '', settings: cleanSettings(s.settings), approved: s.approved === true, parts: cleanParts(s.parts), asks: cleanAsks(s.asks) }));
const asPolishScript = (s: StoredScript): PolishScript => ({
  id: s.id, name: s.name, tip: s.tip, settings: s.settings, ...(s.parts ? { parts: s.parts } : {}), ...(s.asks?.length ? { asks: s.asks } : {}),
  run: () => { throw new Error('Custom scripts run in their sandbox (state/polish.ts runCustom).'); },
  custom: { code: s.code, approved: s.approved, ...(s.imported ? { imported: true } : {}) },
});
const asMotionScript = (s: StoredScript): MotionScript => ({
  id: s.id, name: s.name, tip: s.tip, settings: s.settings,
  run: () => { throw new Error('Custom motion scripts run in their sandbox (state/motion.ts).'); },
  custom: { code: s.code, approved: s.approved, ...(s.imported ? { imported: true } : {}) },
});
const isMotion = (s: StoredScript) => s.kind === 'motion';
/** Each kind's registry gets its own scripts. */
let motionSig = '';
function register(): void {
  setCustomScripts(scripts.filter((s) => !isMotion(s)).map(asPolishScript));
  const motion = scripts.filter(isMotion).map(asMotionScript);
  setCustomMotionScripts(motion);
  // Live scripts run again when a motion script's code or trust changes (or it comes or goes).
  const sig = JSON.stringify(motion.map((m) => [m.id, m.custom?.code, m.custom?.approved]));
  if (sig !== motionSig) { motionSig = sig; scriptsChanged(); }
}
register();
setKnownRecipes(recipes);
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
  register();
  setKnownRecipes(recipes);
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

/** Downloads a recipe as a .menagori-recipe.json file (script names and settings only). */
export function exportRecipe(r: PolishRecipe): void {
  downloadBlob(new Blob([recipeToFile(r)], { type: 'application/json' }), `${r.name.replace(/[^\w\- ]+/g, '').trim() || 'recipe'}.menagori-recipe.json`);
}

/** Reads a recipe file and adds it to My recipes. */
export async function importRecipeFile(file: File): Promise<void> {
  let text = '';
  try { text = await file.text(); } catch { showToast(`Could not read ${file.name}.`, 'error'); return; }
  const got = recipeFromFile(text, scriptIds(), `${RECIPE_PREFIX}${newId('r')}`);
  if (!got) { showToast(`${file.name} is not a menagori recipe.`, 'error'); return; }
  recipes = [...recipes, got.recipe];
  changed();
  const skipped = got.unknown.length ? ` Left out (this menagori doesn't have them): ${[...new Set(got.unknown)].join(', ')}.` : '';
  showToast(`Recipe “${got.recipe.name}” added to the Polish menu.${skipped}`);
}

// ---------- Custom scripts ----------

export const getStoredScript = (id: string): StoredScript | undefined => scripts.find((s) => s.id === id);

/** What a new script starts as: a working example to change. */
export const SCRIPT_TEMPLATE = `// A custom polish script. menagori calls run(input, h) and uses what it returns.
//
// INPUT
//   input.targets  the layers the lasso touches (or the selection, or the whole drawing):
//                  [{ id, kind, shape: { points: [{ x, y, in?, out? }], closed }, style: { fill, stroke, strokeWidth }, filled }]
//                  kind is 'text' for text layers (no points); in / out are curve handles.
//                  A shape with holes or several parts (a ring, the letter O) also has
//                  parts: [{ points, closed, hole? }] (shape is its first outside); you only get
//                  these when the script says how it takes them (const parts, below).
//   input.values   your settings (below), by key
//   input.lasso    the lasso: h.inside(input.lasso, p) says if p is in it
//   input.area     { x, y, width, height } round the lasso (or the selection, or the artboard)
//   input.unit     drawing units per screen pixel (a 'px' setting × unit = drawing units)
//   input.background  the artboard's colour
//   input.asked    the answers to your asks (below), by key
//
// RESULT: h.result() makes an empty one to fill in:
//   changed: [{ id, shape }]   new outlines for layers      removed: [id]   layers to delete
//   added:   [{ shape, style?, group?, from? }]  new shapes (h.draw adds one)   note: 'said after running'
//   A line needs 2 points or more, a closed shape 3. Either can have parts: [shape, …] in
//   place of shape: one layer with several parts or holes (holes run the other way round).
//
// ASKING: a script can ask for points, lines or layers before it runs, each under a name:
//   const asks = [
//     { key: 'from', ask: 'point', label: 'Start', text: 'Click where it starts' },
//     { key: 'cuts', ask: 'line', many: true, text: 'Drag where to cut; drag again for more' },
//     { key: 'keep', ask: 'layers', text: 'Click the shapes that stay', optional: true },
//   ];
//   run() gets the answers in input.asked: from: { x, y }, cuts: [[a, b], …], keep: ['id', …].
//   many: one or more (a list); optional: it can be skipped (then the key is missing). Layers
//   answers only hold layers the script works on. At most 8 asks.
//
// SHAPES WITH HOLES OR SEVERAL PARTS: left out unless you add one of these lines:
//   const parts = 'each';   run() gets every part as a shape of its own and menagori puts the
//                           layer back together (for scripts that tidy one outline at a time)
//   const parts = 'whole';  run() gets them whole, with parts (use h.pieces, h.split, h.clip)
//
// HELPERS (h.…)  p, a, b, c are points { x, y }; angles are in degrees (0 right, 90 down)
//  Points    dist(a, b)  add(a, b)  sub(a, b)  scale(a, k)  lerp(a, b, t)  len(a)  norm(a)
//            angle(a)  rotate(p, deg, c?)  polar(c, r, deg): the point r from c at deg
//            round(n, places?)
//  Shapes    circle(c, r, ry?)  rect(x, y, w, h)  polygon(c, r, sides, inner?): a star with inner
//            line(a, b)  toShape(points, closed): straight lines through points
//            flatten(shape, step?): points along a shape, following its curves
//            length(shape)  bounds(points): { x, y, width, height }  area(points)  centroid(points)
//            simplify(points, tol): fewer points   smooth(points, passes?, closed?): rounder corners
//            shrink(points, d): pulled in by d   cutOff(points, m, n): the part on the near side of a line
//  Where     region(input): where to make things: the closed shapes given (or the lasso if none)
//              → { inside(p), box, middle, polys, shapes }
//            inside(input.lasso, p)  edge(region, c, deg): how far the region's edge is from c
//            clipTo(region, points, toward): an outline cut to the region
//            circles(input): the circles given: [{ id, target, c, r }]   circleOf(shape): { c, r } or null
//  Making    grid(box, stepX, stepY?, stagger?): points with row, col   scatter(region, n, rnd): random points
//            voronoi(seeds, box): a cell outline round each seed
//            random(seed): rnd() gives 0…1, the same each run for the same seed (so Test matches Run)
//            colour(input, 'fill' | 'stroke'): the first shape's colour, or black
//            ink(input): a colour that shows on the shapes being filled   contrast(colour): black or white
//  Holes     pieces(target): [{ outer, holes }] as drawn (outlines as points)
//            split(pieces, m, n): the pieces on the near side of a line through m (n points away)
//            clip(pieces, convex, gap?): the pieces inside a convex outline (a cell, a tile)
//            pieceShape(piece): { shape, parts? } for changed / added
//  Result    result()   draw(out, shape, style?, group?, from?): adds a new shape; the same group puts
//            shapes in one new group; from: an id the shape looks like and sits with
//            drawPiece(out, piece, style?, group?, from?): adds a piece, its holes kept
//
// The Patterns in the Polish menu (Dot fill, Maze, Sunflower, Starburst, Stained glass, Gears) are
// written with these helpers, in 40 lines or fewer each.

const settings = [
  { key: 'gap', label: 'Spacing', kind: 'number', unit: 'len', min: 4, max: 100, default: 14,
    tip: 'How far apart the dots are: small packs them tight, large spreads them out' },
  { key: 'size', label: 'Dot size', kind: 'number', unit: 'len', min: 0.5, max: 40, default: 3,
    tip: 'The radius of each dot' },
  { key: 'wobble', label: 'Wobble', kind: 'toggle', default: false,
    tip: 'Off: a neat grid. On: each dot nudged a little at random' },
];

// Fills the shapes the lasso touches (or the lasso itself) with dots.
function run(input, h) {
  const out = h.result();
  const { gap, size, wobble } = input.values;
  const where = h.region(input);
  const rnd = h.random(1);
  const style = { fill: h.ink(input), stroke: 'none' };
  for (const p of h.grid(where.box, gap, gap, true)) {
    const c = wobble ? h.add(p, { x: (rnd() - 0.5) * gap / 2, y: (rnd() - 0.5) * gap / 2 }) : p;
    if (where.inside(c)) h.draw(out, h.circle(c, size), style, 'Dots');
  }
  out.note = 'Added ' + out.added.length + ' dots.';
  return out;
}
`;

export type SaveScriptResult = { ok: true; id: string } | { ok: false; error: string; line?: number };

/**
 * Saves a script (new when `id` is missing): the code is checked and loaded in the sandbox to read
 * its settings. Saving your own code approves it to run.
 */
export async function saveCustomScript(draft: { id?: string; name: string; tip: string; code: string; kind?: 'motion' }): Promise<SaveScriptResult> {
  const bad = checkCode(draft.code);
  if (bad) return { ok: false, error: bad };
  const id = draft.id ?? `${CUSTOM_PREFIX}${newId('s')}`;
  const was = scripts.find((s) => s.id === id);
  const motion = (draft.kind ?? was?.kind) === 'motion';
  const d = await describeInSandbox(id, draft.code, 1500, motion ? 'motion' : 'polish');
  if (!d.ok) return { ok: false, error: d.error, line: d.line };
  if (!d.value.hasRun) return { ok: false, error: 'The script needs a function run(input, h).' };
  // Holes and asks are polish scripts' (a motion script works on keys, not outlines).
  const polishOnly = motion ? {} : { ...(cleanParts(d.value.parts) ? { parts: cleanParts(d.value.parts) } : {}), ...(cleanAsks(d.value.asks).length ? { asks: cleanAsks(d.value.asks) } : {}) };
  const entry: StoredScript = { id, name: draft.name.trim().slice(0, 60) || 'My script', tip: draft.tip.trim().slice(0, 200), code: draft.code, settings: cleanSettings(d.value.settings), approved: true, ...(was?.imported ? { imported: true } : {}), ...polishOnly, ...(motion ? { kind: 'motion' as const } : {}) };
  scripts = scripts.some((s) => s.id === id) ? scripts.map((s) => (s.id === id ? entry : s)) : [...scripts, entry];
  changed();
  return { ok: true, id };
}

/** Lets an imported script run (after its code was shown). */
export async function approveCustomScript(id: string): Promise<SaveScriptResult> {
  const s = getStoredScript(id);
  if (!s) return { ok: false, error: 'That script is gone.' };
  return saveCustomScript({ id, name: s.name, tip: s.tip, code: s.code, ...(s.kind ? { kind: s.kind } : {}) });
}

export function deleteCustomScript(id: string): void {
  removePolishToolsFor(id);
  scripts = scripts.filter((s) => s.id !== id);
  forgetSandbox(id);
  changed();
}

export function exportCustomScript(s: StoredScript): void {
  downloadBlob(new Blob([scriptToFile(s)], { type: 'application/json' }), `${s.name.replace(/[^\w\- ]+/g, '').trim() || 'script'}.menagori-script.json`);
}

/** Reads a .menagori-script.json: added (not allowed to run yet) and opened in the editor, which shows the code and asks. */
export async function importScriptFile(file: File): Promise<void> {
  let text = '';
  try { text = await file.text(); } catch { showToast(`Could not read ${file.name}.`, 'error'); return; }
  const got = scriptFromFile(text);
  if (!got) { showToast(`${file.name} is not a menagori script.`, 'error'); return; }
  const entry: StoredScript = { id: `${CUSTOM_PREFIX}${newId('s')}`, name: got.name, tip: got.tip, code: got.code, settings: [], approved: false, imported: true, ...(got.kind ? { kind: got.kind } : {}) };
  scripts = [...scripts, entry];
  changed();
  setUi({ scriptEditor: entry.id, polishMenu: false, motionMenu: null });
}

/**
 * A custom script that came with a shared motion recipe: added as imported and not trusted (it
 * runs once the user reads it and presses Trust). Returns its id here.
 */
export function importSharedScript(s: { name: string; tip: string; code: string; kind?: 'motion' }): string {
  const entry: StoredScript = { id: `${CUSTOM_PREFIX}${newId('s')}`, name: s.name.slice(0, 60) || 'Imported script', tip: s.tip.slice(0, 200), code: s.code, settings: [], approved: false, imported: true, ...(s.kind === 'motion' ? { kind: 'motion' as const } : {}) };
  scripts = [...scripts, entry];
  changed();
  return entry.id;
}

/** A file from Import… in the Polish menu: a script or a recipe. */
export async function importPolishFile(file: File): Promise<void> {
  if (/\.menagori-script\.json$/i.test(file.name)) { await importScriptFile(file); return; }
  let tag = false;
  try { tag = /"menagori-script"\s*:/.test(await file.text()); } catch { /* read again below */ }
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
