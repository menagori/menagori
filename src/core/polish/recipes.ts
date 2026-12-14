// Polish menu layout and recipes. The layout puts scripts and recipes in named groups (built-in
// ones by default, renamed, reordered, added to by the user) and hides some; a recipe is a named
// list of scripts with their settings that runs as one step. Both are app-wide (ui/polishPrefs.ts).

export type PolishValues = Record<string, number | boolean | string>;
export interface RecipeStep { script: string; values: PolishValues }
export interface PolishRecipe { id: string; name: string; steps: RecipeStep[] }

export interface PolishGroup { id: string; name: string; items: string[]; collapsed?: boolean }
export interface PolishLayout { groups: PolishGroup[]; hidden: string[] }

/** Recipe ids start with this, so they never clash with script ids. */
export const RECIPE_PREFIX = 'recipe:';

/** The user's polish recipes (ui/polishPrefs.ts tells core), so a motion recipe can use one as a step. */
let known: PolishRecipe[] = [];
export function setKnownRecipes(list: PolishRecipe[]): void { known = list; }
export const knownRecipe = (id: string): PolishRecipe | undefined => known.find((r) => r.id === id);
export const knownRecipes = (): PolishRecipe[] => known;
export const isRecipeId = (id: string): boolean => id.startsWith(RECIPE_PREFIX);

/** Where recipes go when nothing else says: the group with this id (made again if it was deleted). */
export const RECIPES_GROUP = 'recipes';
/** Where custom scripts go when nothing else says (made again if it was deleted). */
export const SCRIPTS_GROUP = 'scripts';
const isCustom = (id: string) => id.startsWith('custom:');

export function defaultLayout(groups: PolishGroup[]): PolishLayout {
  return { groups: structuredClone(groups), hidden: [] };
}

/**
 * The layout fitted to what exists now: ids of scripts and recipes that are gone are dropped,
 * each one missing (a new built-in script, a new recipe) goes to its default group (recipes: My
 * recipes, custom scripts: My scripts), and an id is listed once. Groups keep their order and names.
 */
export function fitLayout(layout: PolishLayout, defaults: PolishGroup[], scriptIds: string[], recipeIds: string[]): PolishLayout {
  const known = new Set([...scriptIds, ...recipeIds]);
  const seen = new Set<string>();
  const groups: PolishGroup[] = layout.groups.map((g) => ({
    ...g,
    items: g.items.filter((id) => known.has(id) && !seen.has(id) && (seen.add(id), true)),
  }));
  const groupFor = (id: string): PolishGroup => {
    const home = isRecipeId(id) ? RECIPES_GROUP : isCustom(id) ? SCRIPTS_GROUP : defaults.find((d) => d.items.includes(id))?.id ?? RECIPES_GROUP;
    let g = groups.find((x) => x.id === home);
    if (!g) {
      const d = defaults.find((x) => x.id === home);
      g = { id: home, name: d?.name ?? (home === SCRIPTS_GROUP ? 'My scripts' : 'My recipes'), items: [] };
      groups.push(g);
    }
    return g;
  };
  for (const id of [...scriptIds, ...recipeIds]) if (!seen.has(id)) { groupFor(id).items.push(id); seen.add(id); }
  return { groups, hidden: layout.hidden.filter((id) => known.has(id)) };
}

/** Moves an item into group `to` at `index` (end when missing). */
export function moveItem(layout: PolishLayout, id: string, to: string, index?: number): PolishLayout {
  const groups = layout.groups.map((g) => ({ ...g, items: g.items.filter((x) => x !== id) }));
  const g = groups.find((x) => x.id === to);
  if (!g) return layout;
  g.items.splice(index === undefined ? g.items.length : Math.max(0, Math.min(index, g.items.length)), 0, id);
  return { ...layout, groups };
}

/** Moves an item one place up or down, into the neighbouring group at a group's edge. */
export function nudgeItem(layout: PolishLayout, id: string, dir: -1 | 1): PolishLayout {
  const gi = layout.groups.findIndex((g) => g.items.includes(id));
  if (gi < 0) return layout;
  const i = layout.groups[gi].items.indexOf(id);
  const j = i + dir;
  if (j >= 0 && j < layout.groups[gi].items.length) return moveItem(layout, id, layout.groups[gi].id, j);
  const next = layout.groups[gi + dir];
  if (!next) return layout;
  return moveItem(layout, id, next.id, dir < 0 ? next.items.length : 0);
}

export function setHidden(layout: PolishLayout, id: string, hidden: boolean): PolishLayout {
  const list = layout.hidden.filter((x) => x !== id);
  return { ...layout, hidden: hidden ? [...list, id] : list };
}

export function renameGroup(layout: PolishLayout, id: string, name: string): PolishLayout {
  return { ...layout, groups: layout.groups.map((g) => (g.id === id ? { ...g, name: name.trim() || g.name } : g)) };
}

export function addGroup(layout: PolishLayout, name: string, id: string): PolishLayout {
  return { ...layout, groups: [...layout.groups, { id, name, items: [] }] };
}

/** Removes a group; its items go to the group before it (or after it, for the first). Never the last group. */
export function removeGroup(layout: PolishLayout, id: string): PolishLayout {
  const i = layout.groups.findIndex((g) => g.id === id);
  if (i < 0 || layout.groups.length < 2) return layout;
  const into = layout.groups[i > 0 ? i - 1 : 1];
  const items = layout.groups[i].items;
  return { ...layout, groups: layout.groups.filter((g) => g.id !== id).map((g) => (g.id === into.id ? { ...g, items: [...g.items, ...items] } : g)) };
}

export function moveGroup(layout: PolishLayout, id: string, dir: -1 | 1): PolishLayout {
  const i = layout.groups.findIndex((g) => g.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= layout.groups.length) return layout;
  const groups = [...layout.groups];
  [groups[i], groups[j]] = [groups[j], groups[i]];
  return { ...layout, groups };
}

// ---------- Recently used ----------

/** How many scripts and recipes the menu's Recent group lists. */
export const RECENT_MAX = 5;

/** `id` first, without repeats, at most `max` long. */
export function pushRecent(recent: string[], id: string, max = RECENT_MAX): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, max);
}

/** Recent ids that still exist (scripts and recipes come and go), without repeats. */
export function fitRecent(recent: string[], ids: string[], max = RECENT_MAX): string[] {
  const live = new Set(ids);
  return [...new Set(recent)].filter((x) => live.has(x)).slice(0, max);
}

// ---------- The menu: open groups and search ----------

/**
 * The groups open in the menu: the ones the user opened (`stored`), or by default none when the
 * Recent group shows, else the first group that has something in it (`groups`, in order).
 */
export function openGroupIds(stored: string[] | null, groups: string[], recentShown: boolean): Set<string> {
  if (stored) return new Set(stored);
  return new Set(recentShown || !groups.length ? [] : [groups[0]]);
}

/** Lower case without accents, for matching what is typed in the menu's search. */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Whether a row matches the search: every word typed is in its name or its group's name. */
export function matchesSearch(query: string, name: string, groupName = ''): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hay = `${fold(name)} ${fold(groupName)}`;
  return words.every((w) => hay.includes(w));
}

// ---------- Recipe files ----------

const FILE_TAG = 'menagori-recipe';

/** A recipe as a file to share (only script ids and settings: no code). */
export function recipeToFile(r: PolishRecipe): string {
  return JSON.stringify({ [FILE_TAG]: 1, name: r.name, steps: r.steps }, null, 2);
}

/**
 * A recipe read from a file, with a new id. Steps whose script this menagori doesn't have are left
 * out and listed in `unknown`. Null when the text is not a recipe.
 */
export function recipeFromFile(text: string, scriptIds: string[], newId: string): { recipe: PolishRecipe; unknown: string[] } | null {
  try {
    const d = JSON.parse(text);
    if (!d || d[FILE_TAG] !== 1 || !Array.isArray(d.steps)) return null;
    const unknown: string[] = [];
    const steps: RecipeStep[] = [];
    for (const st of d.steps) {
      if (!st || typeof st.script !== 'string') continue;
      if (!scriptIds.includes(st.script)) { unknown.push(st.script); continue; }
      const values: PolishValues = {};
      if (st.values && typeof st.values === 'object') for (const [k, v] of Object.entries(st.values)) if (['number', 'boolean', 'string'].includes(typeof v)) values[k] = v as number | boolean | string;
      steps.push({ script: st.script, values });
    }
    return { recipe: { id: newId, name: typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 80) : 'Imported recipe', steps }, unknown };
  } catch {
    return null;
  }
}
